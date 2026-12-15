/**
 * storage.js
 * 職責：資料層。所有讀寫都先進入記憶體與 localStorage（離線也能用），
 * 再透過「待同步佇列」批次寫入 Firestore；恢復連線後自動補傳。
 *
 * Firestore 路徑：
 *   users/{uid}                         createdAt, lastActiveAt,
 *                                       plan, reminderTime, reminderEnabled, voiceAnnounce,
 *                                       hourlyWage, mealSettings, savedTotal（使用者設定，見 PROFILE_DEFAULTS）
 *   users/{uid}/budgets/{yyyy-mm}       totalIncome, savingsGoal, allocations
 *   users/{uid}/expenses/{expenseId}    date, amount, categoryId, itemName, note, paymentMethod, createdAt,
 *                                       invoiceNumber（可為空字串）, source（scan / manual / voice / import / split / wish）,
 *                                       storeName（可為空）, mealType（可為空）, splitBillId / wishId（參照，可省略）
 *   users/{uid}/achievements/{id}       unlockedAt
 *   users/{uid}/itemFrequency/{catId}   items
 *   users/{uid}/wishlist/{wishId}       name, price, categoryId, cooldownHours, addedAt, dueAt, status
 *   splitGroups/{groupId}               name, memberIds, members, createdBy, createdAt（室友分帳，最上層集合）
 *   splitGroups/{groupId}/bills/{id}    title, amount, payerId, date, splitType, shares, createdAt
 *
 * 室友分帳的資料不在 users/{uid} 底下：本機以 state.splitGroups / state.splitBills 保存，
 * 同步時以 createdBy == uid 查詢自己建立的群組。帳單在本機多存一個 groupId 欄位，寫入 Firestore 前移除。
 *
 * 本機以毫秒數字保存時間；寫入 Firestore 時轉成 Timestamp，讀回時再轉回數字。
 */
const Store = (() => {
  const COLLECTIONS = ['budgets', 'expenses', 'achievements', 'itemFrequency', 'wishlist'];
  const SPLIT_COLLECTIONS = ['splitGroups', 'splitBills'];
  const TIME_FIELDS = ['createdAt', 'unlockedAt', 'addedAt', 'dueAt'];
  const LS_PREFIX = 'sbk';
  const BATCH_SIZE = 400; // Firestore 單一 batch 上限 500
  // 存在 users/{uid} 文件上的使用者設定（本機以 state.profile 保存）
  const PROFILE_DEFAULTS = Object.freeze({
    plan: 'free',            // 訂閱方案（subscription.js）
    reminderTime: '21:00',   // 每日提醒時間（reminder.js）
    reminderEnabled: true,   // 是否顯示每日提醒
    voiceAnnounce: true,     // 入帳後是否語音播報（voice.js）
    hourlyWage: null,        // 時薪（work-equivalent.js），null = 未設定
    mealSettings: Object.freeze({ mealsPerDay: 3, scope: 'food' }), // 每餐預算（meal-budget.js）
    savedTotal: 0,           // 願望清單「已省下」累計金額（wishlist.js）
  });
  const PROFILE_KEYS = Object.keys(PROFILE_DEFAULTS);
  // 每個設定欄位接受的值
  const PROFILE_VALID = {
    plan: (v) => typeof v === 'string',
    reminderTime: (v) => typeof v === 'string',
    reminderEnabled: (v) => typeof v === 'boolean',
    voiceAnnounce: (v) => typeof v === 'boolean',
    hourlyWage: (v) => v === null || (typeof v === 'number' && v > 0 && isFinite(v)),
    mealSettings: (v) => Boolean(v) && typeof v === 'object'
      && Number.isInteger(v.mealsPerDay) && v.mealsPerDay >= 1 && v.mealsPerDay <= 5
      && (v.scope === 'food' || v.scope === 'all'),
    savedTotal: (v) => Number.isInteger(v) && v >= 0,
  };

  let uid = null;
  let db = null;
  let remoteCapable = false; // 是否有設定 Firebase（有的話才需要佇列）
  let ready = false;         // 啟動時的雲端拉取是否已結束（成功或失敗）
  let pulled = false;        // 是否已成功從雲端拉取過資料
  let state = emptyState();
  let queue = [];
  let syncing = false;
  let status = 'local';
  let lastOfflineNotice = 0;
  const listeners = new Set();
  const statusListeners = new Set();

  function emptyState() {
    return {
      budgets: {}, expenses: {}, achievements: {}, itemFrequency: {}, wishlist: {}, profile: {},
      splitGroups: {}, splitBills: {},
    };
  }
  /** 只保留認得的設定欄位 */
  function pickProfile(obj) {
    const out = {};
    if (obj && typeof obj === 'object') {
      PROFILE_KEYS.forEach((k) => {
        if (obj[k] !== undefined && PROFILE_VALID[k](obj[k])) {
          out[k] = obj[k] && typeof obj[k] === 'object' ? { ...obj[k] } : obj[k];
        }
      });
    }
    return out;
  }
  function normalizeState(s) {
    const out = emptyState();
    if (s && typeof s === 'object') {
      [...COLLECTIONS, ...SPLIT_COLLECTIONS].forEach((c) => {
        if (s[c] && typeof s[c] === 'object' && !Array.isArray(s[c])) out[c] = { ...s[c] };
      });
      out.profile = pickProfile(s.profile);
    }
    return out;
  }
  const key = (name) => `${LS_PREFIX}:${uid}:${name}`;

  /* ---------- 本機 ---------- */
  function saveLocal() {
    try {
      localStorage.setItem(key('state'), JSON.stringify(state));
      localStorage.setItem(key('queue'), JSON.stringify(queue));
    } catch (err) {
      console.error(err);
      UI.toast('本機儲存空間不足，部分資料可能未保存', 'error', 5000);
    }
  }
  function loadLocal() {
    try {
      state = normalizeState(JSON.parse(localStorage.getItem(key('state')) || 'null'));
      const q = JSON.parse(localStorage.getItem(key('queue')) || '[]');
      queue = Array.isArray(q) ? q : [];
    } catch (err) {
      console.warn('本機資料損毀，改用空白資料', err);
      state = emptyState();
      queue = [];
    }
  }

  /* ---------- 事件 ---------- */
  function emit() {
    listeners.forEach((fn) => {
      try { fn(); } catch (err) { console.error(err); }
    });
  }
  function setStatus(s) {
    status = s;
    statusListeners.forEach((fn) => fn(status, queue.length));
  }
  function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  function onStatus(fn) { statusListeners.add(fn); fn(status, queue.length); return () => statusListeners.delete(fn); }

  /* ---------- 初始化 ---------- */
  /**
   * @param {string} newUid 資料所屬的使用者 ID（配對後為電腦端的 uid）
   * @param {object|null} firestore Firestore 實例；null 表示目前無法連雲端
   * @param {boolean} capable 是否有設定 Firebase
   */
  async function init(newUid, firestore, capable) {
    uid = newUid;
    db = firestore || null;
    remoteCapable = Boolean(capable);
    ready = !db; // 沒有雲端時，本機資料即為最終資料
    pulled = false;
    syncing = false;
    loadLocal();
    if (!remoteCapable) queue = [];
    setStatus(!remoteCapable ? 'local' : db ? 'syncing' : 'offline');
    emit();
    if (db) {
      touchUser();
      await syncRemote();
      ready = true;
      emit();
    }
  }

  /** 先拉雲端資料（若還沒成功拉過），再上傳待同步佇列 */
  async function syncRemote() {
    if (!db) return;
    if (!pulled) {
      try {
        await pullRemote();
        pulled = true;
        emit();
      } catch (err) {
        handleSyncError(err);
        return;
      }
    }
    await flush();
  }

  /** 原本因離線無法登入，恢復連線後接上 Firestore */
  async function attachRemote(firestore) {
    if (!firestore || db) return;
    db = firestore;
    remoteCapable = true;
    await init(uid, firestore, true);
  }

  async function pullRemote() {
    if (!db) return;
    if (!navigator.onLine) throw Object.assign(new Error('offline'), { code: 'unavailable' });
    setStatus('syncing');
    const remote = emptyState();
    const offlineErr = () => Object.assign(new Error('fromCache'), { code: 'unavailable' });
    await Utils.withTimeout(Promise.all([
      ...COLLECTIONS.map(async (col) => {
        const snap = await db.collection(`users/${uid}/${col}`).get();
        // 離線時 Firestore 可能回傳空的快取結果，不能拿來覆蓋本機資料
        if (snap.metadata.fromCache) throw offlineErr();
        snap.forEach((doc) => { remote[col][doc.id] = fromRemote(doc.data()); });
      }),
      (async () => {
        const snap = await db.doc(`users/${uid}`).get();
        if (snap.metadata.fromCache) throw offlineErr();
        remote.profile = pickProfile(snap.exists ? snap.data() : null);
      })(),
      pullSplit(remote, offlineErr),
    ]), 15000);
    // 尚未同步的本機變更優先
    queue.forEach((op) => {
      if (op.type === 'profile') remote.profile = { ...remote.profile, ...op.data };
      else if (op.type === 'set' && op.col === 'splitBills') remote.splitBills[op.id] = { ...op.data };
      else if (op.type === 'set') remote[op.col][op.id] = op.data;
      else delete remote[op.col][op.id];
    });
    state = remote;
    saveLocal();
    setStatus(queue.length ? 'syncing' : 'synced');
  }

  /**
   * 拉取自己建立的分帳群組與帳單。安全規則尚未更新（permission-denied）時保留本機資料，
   * 不影響其他資料的同步。
   */
  async function pullSplit(remote, offlineErr) {
    try {
      const groups = await db.collection('splitGroups').where('createdBy', '==', uid).get();
      if (groups.metadata.fromCache) throw offlineErr();
      await Promise.all(groups.docs.map(async (g) => {
        remote.splitGroups[g.id] = fromRemote(g.data());
        const bills = await db.collection(`splitGroups/${g.id}/bills`).get();
        bills.forEach((b) => { remote.splitBills[b.id] = { ...fromRemote(b.data()), groupId: g.id }; });
      }));
    } catch (err) {
      if (err && err.code === 'permission-denied') {
        console.warn('無法讀取分帳群組，請確認 Firestore 安全規則已更新（見 README）', err);
        remote.splitGroups = { ...state.splitGroups };
        remote.splitBills = { ...state.splitBills };
        return;
      }
      throw err;
    }
  }

  async function touchUser() {
    if (!db) return;
    try {
      const ref = db.doc(`users/${uid}`);
      const snap = await Utils.withTimeout(ref.get(), 10000);
      const ts = firebase.firestore.FieldValue.serverTimestamp();
      await Utils.withTimeout(
        ref.set(snap.exists ? { lastActiveAt: ts } : { createdAt: ts, lastActiveAt: ts }, { merge: true }),
        10000,
      );
    } catch (err) {
      console.warn('更新 lastActiveAt 失敗', err);
    }
  }

  /* ---------- 同步 ---------- */
  function toRemote(data) {
    const out = { ...data };
    TIME_FIELDS.forEach((f) => {
      if (typeof out[f] === 'number') out[f] = firebase.firestore.Timestamp.fromMillis(out[f]);
    });
    return out;
  }
  function fromRemote(data) {
    const out = { ...data };
    TIME_FIELDS.forEach((f) => {
      if (out[f] && typeof out[f].toMillis === 'function') out[f] = out[f].toMillis();
    });
    return out;
  }

  function notifyOffline() {
    const now = Date.now();
    if (now - lastOfflineNotice > 15000) {
      lastOfflineNotice = now;
      UI.toast('目前無法連線，資料已暫存於本機', 'warn', 4000);
    }
  }

  function handleSyncError(err) {
    console.warn('同步失敗', err);
    if (err && err.code === 'permission-denied') {
      setStatus('error');
      UI.toast('同步失敗：沒有權限，請確認 Firestore 安全規則（見 README）', 'error', 6000);
      return;
    }
    setStatus('offline');
    if (queue.length) notifyOffline();
  }

  async function flush() {
    if (!remoteCapable) return;
    if (!db) { setStatus('offline'); if (queue.length) notifyOffline(); return; }
    if (syncing) return;
    if (!queue.length) { if (ready) setStatus('synced'); return; }
    if (!navigator.onLine) { setStatus('offline'); notifyOffline(); return; }

    syncing = true;
    setStatus('syncing');
    try {
      while (queue.length) {
        const chunk = queue.slice(0, BATCH_SIZE);
        const batch = db.batch();
        chunk.forEach((op) => {
          if (op.type === 'profile') {
            batch.set(db.doc(`users/${uid}`), { ...op.data }, { merge: true });
            return;
          }
          const ref = db.doc(op.path || `users/${uid}/${op.col}/${op.id}`);
          if (op.type === 'set') {
            const data = toRemote(op.data);
            delete data.groupId; // 帳單的 groupId 只存在本機
            batch.set(ref, data);
          } else {
            batch.delete(ref);
          }
        });
        await Utils.withTimeout(batch.commit(), 15000);
        // 同步期間若同一份文件又被修改，新的 op 會是不同物件，因此只移除已送出的
        queue = queue.filter((q) => !chunk.includes(q));
        saveLocal();
      }
      setStatus('synced');
    } catch (err) {
      handleSyncError(err);
    } finally {
      syncing = false;
    }
  }
  const scheduleFlush = Utils.debounce(flush, 300);

  /* ---------- 寫入 ---------- */
  function queueOp(op) {
    if (!remoteCapable) return;
    queue = queue.filter((q) => !(q.col === op.col && q.id === op.id));
    queue.push(op);
  }
  function commit() {
    saveLocal();
    emit();
    if (remoteCapable) {
      setStatus(db && navigator.onLine ? 'syncing' : 'offline');
      scheduleFlush();
    }
  }
  /** 分帳資料在 Firestore 的實際路徑（其他集合使用預設的 users/{uid}/集合/id） */
  function remotePath(col, id, data) {
    if (col === 'splitGroups') return `splitGroups/${id}`;
    if (col === 'splitBills') return `splitGroups/${data.groupId}/bills/${id}`;
    return undefined;
  }
  function setDoc(col, id, data) {
    state[col][id] = data;
    queueOp({ type: 'set', col, id, data, path: remotePath(col, id, data) });
  }
  function deleteDoc(col, id) {
    const old = state[col][id];
    delete state[col][id];
    queueOp({ type: 'delete', col, id, path: old ? remotePath(col, id, old) : undefined });
  }

  /* ---------- 使用者設定（users/{uid} 文件） ---------- */
  function getProfile() { return { ...PROFILE_DEFAULTS, ...state.profile }; }
  /** 更新部分設定欄位，例如 setProfile({ plan: 'student' }) */
  function setProfile(fields) {
    const changes = pickProfile(fields);
    if (!Object.keys(changes).length) return;
    state.profile = { ...state.profile, ...changes };
    // 佇列中只保留一筆設定變更，內容為目前全部的自訂設定（以 merge 寫入）
    queueOp({ type: 'profile', col: '_profile', id: '_profile', data: { ...state.profile } });
    commit();
  }

  /* ---------- 預算 ---------- */
  function getBudgets() { return state.budgets; }
  function setBudget(month, data) {
    setDoc('budgets', month, {
      totalIncome: Number(data.totalIncome),
      savingsGoal: Number(data.savingsGoal || 0),
      allocations: { ...data.allocations },
    });
    commit();
  }

  /* ---------- 支出 ---------- */
  function addExpense(data) {
    const id = Utils.randomId(20);
    setDoc('expenses', id, { ...data, createdAt: Date.now() });
    commit();
    return id;
  }
  /** 一次新增多筆（CSV 匯入、語音整天描述用），並累計常用品項；只存檔與通知一次。回傳新紀錄的 id */
  function addExpenses(list) {
    const now = Date.now();
    const freq = {};
    const ids = [];
    list.forEach((data, i) => {
      const id = Utils.randomId(20);
      ids.push(id);
      setDoc('expenses', id, { ...data, createdAt: now + i });
      const items = (freq[data.categoryId] = freq[data.categoryId] || getItemFrequency(data.categoryId));
      items[data.itemName] = (items[data.itemName] || 0) + 1;
    });
    Object.entries(freq).forEach(([categoryId, items]) => setDoc('itemFrequency', categoryId, { items }));
    commit();
    return ids;
  }
  function updateExpense(id, data) {
    const old = state.expenses[id];
    setDoc('expenses', id, { ...data, createdAt: old ? old.createdAt : Date.now() });
    commit();
  }
  function deleteExpense(id) {
    deleteDoc('expenses', id);
    commit();
  }
  function getExpense(id) {
    const e = state.expenses[id];
    return e ? { id, ...e } : null;
  }
  /** 依日期區間列出支出（含 start、end），新到舊排序 */
  function listExpenses({ start, end } = {}) {
    const out = [];
    Object.entries(state.expenses).forEach(([id, e]) => {
      if (start && e.date < start) return;
      if (end && e.date > end) return;
      out.push({ id, ...e });
    });
    return out.sort((a, b) => (b.date === a.date ? (b.createdAt || 0) - (a.createdAt || 0) : (b.date > a.date ? 1 : -1)));
  }

  /**
   * 向 Firestore 查詢是否已有相同發票號碼（多裝置同時記帳時，補本機資料的不足）。
   * 回傳符合的紀錄陣列；未設定 Firebase、離線或查詢失敗時回傳 null（呼叫端改用本機資料）。
   */
  async function queryInvoiceRemote(invoiceNumber) {
    if (!db || !navigator.onLine || !invoiceNumber) return null;
    try {
      const snap = await Utils.withTimeout(
        db.collection(`users/${uid}/expenses`).where('invoiceNumber', '==', invoiceNumber).limit(5).get(),
        5000,
      );
      if (snap.metadata.fromCache) return null;
      const out = [];
      snap.forEach((doc) => out.push({ id: doc.id, ...fromRemote(doc.data()) }));
      return out;
    } catch (err) {
      console.warn('查詢發票號碼失敗，改用本機資料', err);
      return null;
    }
  }

  /* ---------- 願望清單 ---------- */
  function listWishes() {
    return Object.entries(state.wishlist).map(([id, w]) => ({ id, ...w }))
      .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  }
  function getWish(id) { return state.wishlist[id] ? { id, ...state.wishlist[id] } : null; }
  function addWish(data) {
    const id = Utils.randomId(20);
    setDoc('wishlist', id, { ...data });
    commit();
    return id;
  }
  function updateWish(id, fields) {
    if (!state.wishlist[id]) return;
    setDoc('wishlist', id, { ...state.wishlist[id], ...fields });
    commit();
  }
  function deleteWish(id) {
    deleteDoc('wishlist', id);
    commit();
  }
  /**
   * 「買了」：願望改為 bought，並建立一筆支出（同一次存檔，避免只完成一半）。
   * 已經有對應支出時不再新增。回傳支出 id。
   */
  function buyWish(id, expense) {
    const w = state.wishlist[id];
    if (!w) return null;
    const existing = Object.entries(state.expenses).find(([, e]) => e.wishId === id);
    let expenseId = existing ? existing[0] : null;
    if (!expenseId) {
      expenseId = Utils.randomId(20);
      setDoc('expenses', expenseId, { ...expense, wishId: id, createdAt: Date.now() });
    }
    setDoc('wishlist', id, { ...w, status: 'bought' });
    commit();
    return expenseId;
  }
  /** 「不買了」：願望改為 dropped，savedTotal 增加 price（同一次存檔） */
  function dropWish(id) {
    const w = state.wishlist[id];
    if (!w || w.status === 'dropped' || w.status === 'bought') return;
    setDoc('wishlist', id, { ...w, status: 'dropped' });
    state.profile = { ...state.profile, savedTotal: (getProfile().savedTotal || 0) + Math.round(w.price) };
    queueOp({ type: 'profile', col: '_profile', id: '_profile', data: { ...state.profile } });
    commit();
  }

  /* ---------- 室友分帳 ---------- */
  function listSplitGroups() {
    return Object.entries(state.splitGroups).map(([id, g]) => ({ id, ...g }))
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }
  function getSplitGroup(id) { return state.splitGroups[id] ? { id, ...state.splitGroups[id] } : null; }
  /** 新增或更新群組（id 為 null 時新增），回傳 id */
  function saveSplitGroup(id, data) {
    const gid = id || Utils.randomId(20);
    const old = state.splitGroups[gid];
    setDoc('splitGroups', gid, { ...data, createdBy: old ? old.createdBy : uid, createdAt: old ? old.createdAt : Date.now() });
    commit();
    return gid;
  }
  function listSplitBills(groupId) {
    return Object.entries(state.splitBills)
      .filter(([, b]) => b.groupId === groupId)
      .map(([id, b]) => ({ id, ...b }))
      .sort((a, b) => (a.date === b.date ? (a.createdAt || 0) - (b.createdAt || 0) : (a.date > b.date ? 1 : -1)));
  }
  function getSplitBill(id) { return state.splitBills[id] ? { id, ...state.splitBills[id] } : null; }
  /**
   * 新增帳單；personalExpense 不為 null 時，同時建立一筆個人支出（source = split）。
   * 回傳帳單 id。
   */
  function addSplitBill(groupId, data, personalExpense = null) {
    const id = Utils.randomId(20);
    setDoc('splitBills', id, { ...data, groupId, createdAt: Date.now() });
    if (personalExpense) setDoc('expenses', Utils.randomId(20), { ...personalExpense, splitBillId: id, createdAt: Date.now() });
    commit();
    return id;
  }
  /** 刪除帳單，並一併刪除參照這筆帳單的個人支出 */
  function deleteSplitBill(id) {
    Object.entries(state.expenses).forEach(([eid, e]) => { if (e.splitBillId === id) deleteDoc('expenses', eid); });
    deleteDoc('splitBills', id);
    commit();
  }

  /* ---------- 常用品項 ---------- */
  function getItemFrequency(categoryId) {
    const doc = state.itemFrequency[categoryId];
    return doc && doc.items ? { ...doc.items } : {};
  }
  function getAllItemFrequency() { return state.itemFrequency; }
  function incrementItem(categoryId, itemName) {
    const items = getItemFrequency(categoryId);
    items[itemName] = (items[itemName] || 0) + 1;
    setDoc('itemFrequency', categoryId, { items });
    commit();
  }

  /* ---------- 成就 ---------- */
  function getAchievements() { return state.achievements; }
  /** 解鎖多個徽章；已解鎖的會略過（不重複解鎖）。回傳本次新解鎖的 id */
  function unlockAchievements(ids) {
    const newly = ids.filter((id) => !state.achievements[id]);
    if (!newly.length) return [];
    const now = Date.now();
    newly.forEach((id) => setDoc('achievements', id, { unlockedAt: now }));
    commit();
    return newly;
  }

  /* ---------- 整批匯入 / 匯出 ---------- */
  function exportAll() { return JSON.parse(JSON.stringify(state)); }
  /** 以新資料完整取代目前資料（雲端多出的文件也會刪除） */
  function replaceAll(data) {
    const next = normalizeState(data);
    // 分帳群組屬於最上層集合，匯入備份或示範資料時保留目前的群組
    next.splitGroups = { ...state.splitGroups };
    next.splitBills = { ...state.splitBills };
    // 匯入的資料沒有設定時，保留目前的方案與提醒設定
    next.profile = { ...state.profile, ...next.profile };
    if (Object.keys(next.profile).length) {
      queueOp({ type: 'profile', col: '_profile', id: '_profile', data: { ...next.profile } });
    }
    COLLECTIONS.forEach((col) => {
      Object.keys(state[col]).forEach((id) => {
        if (!(id in next[col])) queueOp({ type: 'delete', col, id });
      });
      Object.entries(next[col]).forEach(([id, d]) => queueOp({ type: 'set', col, id, data: d }));
    });
    state = next;
    commit();
  }

  /* ---------- 狀態 ---------- */
  function getUid() { return uid; }
  function isReady() { return ready; }
  function pendingCount() { return queue.length; }
  function getStatus() { return status; }

  window.addEventListener('online', () => { if (db) syncRemote(); });
  window.addEventListener('offline', () => { if (remoteCapable) setStatus('offline'); });

  return {
    init, attachRemote, flush, onChange, onStatus,
    getProfile, setProfile,
    getBudgets, setBudget,
    addExpense, addExpenses, updateExpense, deleteExpense, getExpense, listExpenses, queryInvoiceRemote,
    listWishes, getWish, addWish, updateWish, deleteWish, buyWish, dropWish,
    listSplitGroups, getSplitGroup, saveSplitGroup, listSplitBills, getSplitBill, addSplitBill, deleteSplitBill,
    getItemFrequency, getAllItemFrequency, incrementItem,
    getAchievements, unlockAchievements,
    exportAll, replaceAll,
    getUid, isReady, pendingCount, getStatus,
  };
})();
