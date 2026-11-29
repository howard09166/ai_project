/**
 * auth.js
 * 職責：初始化 Firebase、匿名登入，並決定「資料所屬的使用者 ID」。
 *
 * - authUid：此裝置匿名登入得到的 uid
 * - dataUid：實際讀寫資料用的 uid。平常等於 authUid；
 *            手機與電腦配對後，手機的 dataUid 會改成電腦端的 uid（共用同一份資料）。
 * - 若 firebase-config.js 仍是佔位符，就以「本機模式」執行（只用 localStorage）。
 */
const Auth = (() => {
  const LS_LOCAL_UID = 'sbk:localUid';
  const LS_PAIRED_UID = 'sbk:pairedUid';
  const LS_LAST_AUTH_UID = 'sbk:lastAuthUid';

  let mode = 'local'; // 'local' | 'firebase' | 'firebase-offline'
  let db = null;
  let authUid = null;
  let firestoreInstance = null;

  function isConfigured() {
    return typeof firebaseConfig === 'object' && firebaseConfig !== null
      && typeof firebaseConfig.apiKey === 'string' && firebaseConfig.apiKey.length > 0
      && !firebaseConfig.apiKey.startsWith('YOUR_')
      && typeof firebase !== 'undefined';
  }

  function localUid() {
    let id = localStorage.getItem(LS_LOCAL_UID);
    if (!id) {
      id = `local-${Utils.randomId(12)}`;
      localStorage.setItem(LS_LOCAL_UID, id);
    }
    return id;
  }

  function waitForUser() {
    return new Promise((resolve, reject) => {
      const unsubscribe = firebase.auth().onAuthStateChanged(async (user) => {
        unsubscribe();
        try {
          if (user) resolve(user);
          else resolve((await firebase.auth().signInAnonymously()).user);
        } catch (err) {
          reject(err);
        }
      }, reject);
    });
  }

  async function init() {
    if (!isConfigured()) {
      mode = 'local';
      authUid = localUid();
      return;
    }
    try {
      if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
      if (!firestoreInstance) {
        firestoreInstance = firebase.firestore();
        try { firestoreInstance.settings({ ignoreUndefinedProperties: true }); } catch (e) { /* 已設定過 */ }
      }
      const user = await Utils.withTimeout(waitForUser(), 12000);
      authUid = user.uid;
      localStorage.setItem(LS_LAST_AUTH_UID, authUid);
      db = firestoreInstance;
      mode = 'firebase';
    } catch (err) {
      console.warn('Firebase 登入失敗', err);
      db = null;
      const last = localStorage.getItem(LS_LAST_AUTH_UID);
      if (last) {
        authUid = last;
        mode = 'firebase-offline';
      } else {
        authUid = localUid();
        mode = 'local';
      }
      UI.toast(UI.errorMessage(err), 'warn', 5000);
    }
  }

  /** 離線啟動後恢復連線時重試登入 */
  async function retry() {
    if (mode !== 'firebase-offline') return false;
    await init();
    return mode === 'firebase';
  }

  function getDb() { return db; }
  function getMode() { return mode; }
  function getAuthUid() { return authUid; }
  function isRemoteCapable() { return mode !== 'local'; }
  function getDataUid() {
    const paired = localStorage.getItem(LS_PAIRED_UID);
    return mode !== 'local' && paired ? paired : authUid;
  }
  function isPaired() {
    const paired = localStorage.getItem(LS_PAIRED_UID);
    return Boolean(paired && paired !== authUid);
  }
  function setPairedUid(uid) { localStorage.setItem(LS_PAIRED_UID, uid); }
  function clearPairing() { localStorage.removeItem(LS_PAIRED_UID); }

  return {
    init, retry, isConfigured, getDb, getMode, getAuthUid, getDataUid,
    isRemoteCapable, isPaired, setPairedUid, clearPairing,
  };
})();
