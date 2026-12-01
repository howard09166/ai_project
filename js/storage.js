/**
 * storage.js
 * 職責：資料層。所有讀寫都先進入記憶體與 localStorage（離線也能用），
 * 再透過「待同步佇列」批次寫入 Firestore；恢復連線後自動補傳。
 *
 * Firestore 路徑：
 *   users/{uid}                         createdAt, lastActiveAt,
 *                                       plan, reminderTime, reminderEnabled, voiceAnnounce（使用者設定，見 PROFILE_DEFAULTS）
 *   users/{uid}/budgets/{yyyy-mm}       totalIncome, savingsGoal, allocations
 *   users/{uid}/expenses/{expenseId}    date, amount, categoryId, itemName, note, paymentMethod, createdAt,
 *                                       invoiceNumber（可為空字串）, source（scan / manual / voice / import）, storeName（可為空）
 *   users/{uid}/achievements/{id}       unlockedAt
 *   users/{uid}/itemFrequency/{catId}   items
 *
 * 本機以毫秒數字保存時間；寫入 Firestore 時轉成 Timestamp，讀回時再轉回數字。
 */
const Store = (() => {
  const COLLECTIONS = ['budgets', 'expenses', 'achievements', 'itemFrequency'];
  const TIME_FIELDS = ['createdAt', 'unlockedAt'];
  const LS_PREFIX = 'sbk';
  const BATCH_SIZE = 400; // Firestore 單一 batch 上限 500
  // 存在 users/{uid} 文件上的使用者設定（本機以 state.profile 保存）
  const PROFILE_DEFAULTS = Object.freeze({
    plan: 'free',            // 訂閱方案（subscription.js）
    reminderTime: '21:00',   // 每日提醒時間（reminder.js）
    reminderEnabled: true,   // 是否顯示每日提醒
    voiceAnnounce: true,     // 入帳後是否語音播報（voice.js）
  });
  const PROFILE_KEYS = Object.keys(PROFILE_DEFAULTS);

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
    return { budgets: {}, expenses: {}, achievements: {}, itemFrequency: {}, profile: {} };
  }
  /** 只保留認得的設定欄位 */
  function pickProfile(obj) {
    const out = {};
    if (obj && typeof obj === 'object') {
      PROFILE_KEYS.forEach((k) => {
        if (obj[k] !== undefined && typeof obj[k] === typeof PROFILE_DEFAULTS[k]) out[k] = obj[k];
      });
    }
    return out;
  }
  function normalizeState(s) {
    const out = emptyState();
    if (s && typeof s === 'object') {
      COLLECTIONS.forEach((c) => {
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
    ]), 15000);
    // 尚未同步的本機變更優先
    queue.forEach((op) => {
      if (op.type === 'profile') remote.profile = { ...remote.profile, ...op.data };
      else if (op.type === 'set') remote[op.col][op.id] = op.data;
      else delete remote[op.col][op.id];
    });
    state = remote;
    saveLocal();
    setStatus(queue.length ? 'syncing' : 'synced');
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
          const ref = db.doc(`users/${uid}/${op.col}/${op.id}`);
          if (op.type === 'set') batch.set(ref, toRemote(op.data));
          else batch.delete(ref);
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
  function setDoc(col, id, data) {
    state[col][id] = data;
    queueOp({ type: 'set', col, id, data });
  }
  function deleteDoc(col, id) {
    delete state[col][id];
    queueOp({ type: 'delete', col, id });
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
  /** 一次新增多筆（CSV 匯入用），並累計常用品項；只存檔與通知一次 */
  function addExpenses(list) {
    const now = Date.now();
    const freq = {};
    list.forEach((data, i) => {
      setDoc('expenses', Utils.randomId(20), { ...data, createdAt: now + i });
      const items = (freq[data.categoryId] = freq[data.categoryId] || getItemFrequency(data.categoryId));
      items[data.itemName] = (items[data.itemName] || 0) + 1;
    });
    Object.entries(freq).forEach(([categoryId, items]) => setDoc('itemFrequency', categoryId, { items }));
    commit();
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
    getItemFrequency, getAllItemFrequency, incrementItem,
    getAchievements, unlockAchievements,
    exportAll, replaceAll,
    getUid, isReady, pendingCount, getStatus,
  };
})();
