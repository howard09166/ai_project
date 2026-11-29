/**
 * pairing.js
 * 職責：QR Code 手機配對。
 *
 * 電腦端：產生 8 碼配對碼 → 寫入 pairings/{code}（uid、createdAt、expiresAt = 5 分鐘後、used = false）
 *        → 以 qrcode.js 顯示 QR（內容為 index.html?pair=配對碼，不含個人資料）→ 倒數計時。
 * 手機端：開啟網址 → 讀取配對碼並驗證（存在、未過期、未使用）→
 *        建立 users/{uid}/devices/{手機的 authUid}（讓安全規則允許手機讀寫）→
 *        將配對碼標記為 used = true → 之後以電腦端的 uid 讀寫資料，直接進入記帳頁。
 */
const Pairing = (() => {
  const $ = (id) => document.getElementById(id);
  const TTL_MS = 5 * 60 * 1000;
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去除易混淆的 I、O、0、1
  const CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;

  let timer = null;
  let unsubscribe = null;
  let current = null; // { code, expiresAt }

  /* ---------- 共用 ---------- */
  function getCodeFromUrl() {
    const code = new URLSearchParams(location.search).get('pair');
    return code ? code.trim().toUpperCase() : null;
  }
  function clearUrl() {
    history.replaceState(null, '', `${location.pathname}#expense`);
  }
  function buildUrl(code) {
    return `${location.origin}${location.pathname}?pair=${encodeURIComponent(code)}`;
  }

  /* ---------- 手機端：兌換配對碼 ---------- */
  async function redeem(rawCode) {
    const code = String(rawCode || '').toUpperCase();
    const fail = (message) => ({ ok: false, message });
    if (!CODE_RE.test(code)) return fail('配對碼格式不正確，請重新掃描電腦上的 QR Code。');
    const db = Auth.getDb();
    if (!db) {
      return fail(Auth.isConfigured()
        ? '目前無法連線，無法完成配對。請確認網路後重新掃描。'
        : '此網站尚未完成 Firebase 設定，暫時無法使用手機配對。');
    }
    const expiredMsg = '配對碼已過期或已被使用，請在電腦上按「重新產生」後再掃描一次。';
    const ref = db.doc(`pairings/${code}`);
    let snap;
    try {
      snap = await Utils.withTimeout(ref.get(), 10000);
    } catch (err) {
      // 安全規則只允許讀取「未過期且未使用」的配對碼，因此過期 / 已使用會得到 permission-denied
      if (err && err.code === 'permission-denied') return fail(expiredMsg);
      return fail(UI.errorMessage(err));
    }
    if (!snap.exists) return fail('找不到這個配對碼，請在電腦上重新產生。');
    const data = snap.data();
    if (data.used || !data.expiresAt || data.expiresAt.toMillis() <= Date.now()) return fail(expiredMsg);

    const myUid = Auth.getAuthUid();
    if (data.uid === myUid) return { ok: true, message: '這台裝置本來就是同一個帳號，不需要配對。', same: true };

    try {
      await Utils.withTimeout(db.doc(`users/${data.uid}/devices/${myUid}`).set({
        code,
        pairedAt: firebase.firestore.FieldValue.serverTimestamp(),
      }), 10000);
      await Utils.withTimeout(ref.update({ used: true }), 10000);
    } catch (err) {
      console.error(err);
      if (err && err.code === 'permission-denied') return fail(expiredMsg);
      return fail(UI.errorMessage(err));
    }
    Auth.setPairedUid(data.uid);
    return { ok: true, message: '配對成功！現在手機與電腦共用同一份記帳資料。' };
  }

  function showRedeemResult(result) {
    if (!result) return;
    if (result.ok) {
      UI.toast(result.message, 'success', 4500);
    } else {
      UI.info('無法完成配對', `<p>${Utils.escapeHtml(result.message)}</p><p class="muted small">你仍然可以先在這台手機上記帳，資料會存在這台裝置的帳號中。</p>`);
    }
  }

  /* ---------- 電腦端：產生配對碼 ---------- */
  function init() {
    $('pairing-start').addEventListener('click', (e) => UI.withButtonLoading(e.currentTarget, create, '產生中…'));
    $('pairing-regen').addEventListener('click', (e) => UI.withButtonLoading(e.currentTarget, create, '產生中…'));
    $('pairing-close').addEventListener('click', closePanel);
    $('pairing-unpair').addEventListener('click', unpair);
  }

  function generateCode() {
    return Utils.randomId(8, ALPHABET);
  }

  async function create() {
    const db = Auth.getDb();
    if (!db) {
      UI.toast(Auth.isConfigured() ? '目前無法連線，請確認網路後再試' : '需要先在 firebase-config.js 填入 Firebase 設定，才能使用手機配對（見 README）', 'warn', 5000);
      return;
    }
    if (typeof QRCode === 'undefined') {
      UI.toast('QR Code 元件載入失敗，請確認網路後重新整理', 'error');
      return;
    }
    stopWatching();
    const code = generateCode();
    const now = Date.now();
    const expiresAt = now + TTL_MS;
    await Utils.withTimeout(db.doc(`pairings/${code}`).set({
      uid: Auth.getDataUid(),
      createdAt: firebase.firestore.Timestamp.fromMillis(now),
      expiresAt: firebase.firestore.Timestamp.fromMillis(expiresAt),
      used: false,
    }), 10000);
    current = { code, expiresAt };

    const qrBox = $('pairing-qr');
    qrBox.innerHTML = '';
    // eslint-disable-next-line no-new
    new QRCode(qrBox, { text: buildUrl(code), width: 200, height: 200, correctLevel: QRCode.CorrectLevel.M });
    qrBox.hidden = false;
    $('pairing-code').textContent = code;
    $('pairing-message').hidden = true;
    $('pairing-regen').hidden = true;
    $('pairing-panel').hidden = false;
    tick();
    timer = setInterval(tick, 1000);
    watchUsed(db, code);
  }

  function tick() {
    if (!current) return;
    const left = current.expiresAt - Date.now();
    if (left <= 0) {
      expire('配對碼已過期，請按「重新產生」取得新的 QR Code。');
      return;
    }
    const m = Math.floor(left / 60000);
    const s = Math.floor((left % 60000) / 1000);
    $('pairing-countdown').textContent = `請用手機相機掃描，剩餘 ${m}:${String(s).padStart(2, '0')}`;
  }

  /** 監聽配對碼：被使用後安全規則不再允許讀取，監聽會收到 permission-denied，代表手機已完成配對 */
  function watchUsed(db, code) {
    unsubscribe = db.doc(`pairings/${code}`).onSnapshot(
      (snap) => {
        if (snap.exists && snap.data().used) finish('📱 手機已完成配對！手機上新增的紀錄會同步到這裡。');
      },
      (err) => {
        if (current && current.code === code && current.expiresAt > Date.now() && err.code === 'permission-denied') {
          finish('📱 手機已完成配對！手機上新增的紀錄會同步到這裡。');
        }
      },
    );
  }

  function finish(message) {
    stopWatching();
    current = null;
    $('pairing-qr').innerHTML = '';
    $('pairing-qr').hidden = true;
    $('pairing-countdown').textContent = '';
    $('pairing-message').textContent = message;
    $('pairing-message').hidden = false;
    $('pairing-regen').hidden = false;
    $('pairing-regen').textContent = '再配對一台';
    Store.flush();
  }

  function expire(message) {
    stopWatching();
    current = null;
    $('pairing-qr').innerHTML = '';
    $('pairing-qr').hidden = true;
    $('pairing-countdown').textContent = '';
    $('pairing-message').textContent = message;
    $('pairing-message').hidden = false;
    $('pairing-regen').hidden = false;
    $('pairing-regen').textContent = '重新產生';
  }

  function stopWatching() {
    if (timer) clearInterval(timer);
    timer = null;
    if (unsubscribe) unsubscribe();
    unsubscribe = null;
  }

  function closePanel() {
    stopWatching();
    current = null;
    $('pairing-panel').hidden = true;
  }

  async function unpair() {
    const ok = await UI.confirm({
      title: '解除配對',
      message: '解除後，這台裝置會改回使用自己的帳號，看不到電腦端的資料（電腦端資料不會被刪除）。確定要解除嗎？',
      confirmText: '解除配對',
    });
    if (!ok) return;
    Auth.clearPairing();
    await App.reloadData();
    UI.toast('已解除配對', 'success');
  }

  /** 設定頁的配對狀態文字 */
  function renderStatus() {
    const status = $('pairing-status');
    if (!Auth.isConfigured()) {
      status.textContent = '⚠️ 尚未設定 Firebase（本機模式），手機配對需要先完成 README 中的 Firebase 設定。';
    } else if (Auth.isPaired()) {
      status.textContent = '✅ 這台裝置已與另一台裝置配對，正在共用同一份資料。';
    } else {
      status.textContent = '';
    }
    $('pairing-unpair').hidden = !Auth.isPaired();
  }

  return { init, getCodeFromUrl, clearUrl, redeem, showRedeemResult, renderStatus };
})();
