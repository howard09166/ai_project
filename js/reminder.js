/**
 * reminder.js
 * 職責：每日記帳提醒（站內版）。
 *   - 提醒時間存在 users/{uid}.reminderTime（預設 21:00），可在設定中關閉（reminderEnabled）。
 *   - 開啟網頁時，若今天還沒有任何紀錄，在頁面上方顯示「今天還沒記帳喔」橫幅（可關閉）。
 *   - 使用者按下「允許瀏覽器通知」並同意後，到了提醒時間且網頁開著時，發出一次瀏覽器通知。
 *   - 願望清單的冷靜期結束時（網頁開著），同樣以頁面上方的橫幅提醒「還要買嗎？」。
 *   - 不會在頁面載入時自動要求通知權限；也不實作 Web Push（網頁關閉時無法提醒）。
 */
const Reminder = (() => {
  const $ = (id) => document.getElementById(id);
  const CHECK_INTERVAL = 30 * 1000;
  const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
  let timer = null;

  const dismissKey = () => `sbk:reminderDismissed:${Utils.today()}`;
  const notifiedKey = () => `sbk:${Store.getUid()}:reminderNotified`;

  function safeGet(storage, key) { try { return storage.getItem(key); } catch (err) { return null; } }
  function safeSet(storage, key, value) { try { storage.setItem(key, value); } catch (err) { /* 無法儲存時忽略 */ } }

  function hasRecordToday() {
    const today = Utils.today();
    return Store.listExpenses({ start: today, end: today }).length > 0;
  }

  /* ---------- 站內橫幅 ---------- */
  function update() {
    const banner = $('reminder-banner');
    if (!banner) return;
    const { reminderEnabled } = Store.getProfile();
    // 雲端資料還沒載入完成前先不顯示，避免「其實今天有記過」卻閃一下提醒
    const show = reminderEnabled && Store.isReady() && !hasRecordToday()
      && safeGet(sessionStorage, dismissKey()) !== '1';
    banner.hidden = !show;
    updateWishBanner();
  }

  /* ---------- 願望清單到期橫幅 ---------- */
  const wishDismissKey = 'sbk:wishBannerDismissed';
  function updateWishBanner() {
    const banner = $('wish-banner');
    if (!banner || typeof Wishlist === 'undefined') return;
    const due = Store.isReady() ? Wishlist.dueItems() : [];
    const ids = due.map((w) => w.id).sort().join(',');
    // 關閉後，同一組到期願望在這次開啟期間不再顯示；有新的到期願望時會再出現
    const show = due.length > 0 && safeGet(sessionStorage, wishDismissKey) !== ids && Nav.getCurrent() !== 'wishlist';
    banner.hidden = !show;
    if (show) {
      $('wish-banner-text').textContent = due.length === 1
        ? `⏰「${due[0].name}」的冷靜期結束了，還要買嗎？`
        : `⏰ 有 ${due.length} 個願望的冷靜期結束了，還要買嗎？`;
    }
  }
  function dismissWish() {
    const ids = Wishlist.dueItems().map((w) => w.id).sort().join(',');
    safeSet(sessionStorage, wishDismissKey, ids);
    $('wish-banner').hidden = true;
  }

  function dismiss() {
    safeSet(sessionStorage, dismissKey(), '1'); // 只在這次開啟期間隱藏，下次開網頁仍會提醒
    $('reminder-banner').hidden = true;
  }

  /* ---------- 瀏覽器通知 ---------- */
  function notificationSupported() { return 'Notification' in window; }

  function permissionText() {
    if (!notificationSupported()) return { text: '此瀏覽器不支援通知，仍會在網頁上方顯示提醒。', canAsk: false };
    if (!window.isSecureContext) return { text: '瀏覽器通知只能在 HTTPS 或 localhost 網址下使用。', canAsk: false };
    switch (Notification.permission) {
      case 'granted': return { text: '已允許瀏覽器通知：到了提醒時間且網頁開著時，會跳出通知。', canAsk: false };
      case 'denied': return { text: '瀏覽器通知已被封鎖。若要開啟，請到瀏覽器的網站設定中允許通知。', canAsk: false };
      default: return { text: '尚未允許瀏覽器通知，目前只會在網頁上方顯示提醒。', canAsk: true };
    }
  }

  async function requestPermission(btn) {
    if (!notificationSupported()) return;
    await UI.withButtonLoading(btn, async () => {
      const result = await Notification.requestPermission();
      if (result === 'granted') UI.toast('已允許瀏覽器通知', 'success');
      else UI.toast('沒有取得通知權限，仍會在網頁上方顯示提醒', 'info', 4000);
    }, '等待瀏覽器回應…');
    renderSettings();
  }

  function isTimeReached(reminderTime) {
    const m = String(reminderTime).match(TIME_RE);
    if (!m) return false;
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes() >= Number(m[1]) * 60 + Number(m[2]);
  }

  function checkNotify() {
    if (typeof Wishlist !== 'undefined' && Store.isReady()) Wishlist.tick(); // 冷靜期到期 → due
    update();
    const { reminderEnabled, reminderTime } = Store.getProfile();
    if (!reminderEnabled || !Store.isReady() || hasRecordToday()) return;
    if (!notificationSupported() || Notification.permission !== 'granted') return;
    if (!isTimeReached(reminderTime)) return;
    if (safeGet(localStorage, notifiedKey()) === Utils.today()) return; // 每天最多一次
    safeSet(localStorage, notifiedKey(), Utils.today());
    try {
      const n = new Notification('大學生記帳本', { body: '今天還沒記帳喔，花 3 秒記一筆吧！', tag: 'daily-reminder' });
      n.onclick = () => { window.focus(); Nav.go('expense'); n.close(); };
    } catch (err) {
      // 部分手機瀏覽器只允許透過 Service Worker 發通知，改用頁面內提示
      console.warn('無法顯示瀏覽器通知', err);
      UI.toast('今天還沒記帳喔，花 3 秒記一筆吧！', 'info', 6000);
    }
  }

  function start() {
    update();
    if (timer) clearInterval(timer);
    timer = setInterval(checkNotify, CHECK_INTERVAL);
    checkNotify();
  }

  /* ---------- 設定頁 ---------- */
  function renderSettings() {
    const { reminderEnabled, reminderTime } = Store.getProfile();
    $('reminder-enabled').checked = Boolean(reminderEnabled);
    if (document.activeElement !== $('reminder-time')) $('reminder-time').value = reminderTime;
    $('reminder-time').disabled = !reminderEnabled;
    const p = permissionText();
    $('notify-status').textContent = p.text;
    $('notify-permission').hidden = !p.canAsk || !reminderEnabled;
  }

  function saveTime() {
    const value = $('reminder-time').value;
    const card = $('reminder-card');
    if (!TIME_RE.test(value)) {
      UI.setFieldError(card, 'reminderTime', '請輸入正確的時間，例如 21:00');
      return;
    }
    UI.setFieldError(card, 'reminderTime', '');
    if (value === Store.getProfile().reminderTime) return;
    Store.setProfile({ reminderTime: value });
    try { localStorage.removeItem(notifiedKey()); } catch (err) { /* 忽略 */ }
    UI.toast(`提醒時間已改為 ${value}`, 'success');
  }

  function init() {
    $('reminder-dismiss').addEventListener('click', dismiss);
    $('wish-banner-dismiss').addEventListener('click', dismissWish);
    window.addEventListener('hashchange', () => setTimeout(updateWishBanner, 0));
    $('reminder-enabled').addEventListener('change', (e) => {
      Store.setProfile({ reminderEnabled: e.target.checked });
      UI.toast(e.target.checked ? '已開啟每日提醒' : '已關閉每日提醒', 'success');
    });
    $('reminder-time').addEventListener('change', saveTime);
    // 通知權限只在使用者按下按鈕時才請求
    $('notify-permission').addEventListener('click', (e) => requestPermission(e.currentTarget));
  }

  return { init, start, update, renderSettings };
})();
