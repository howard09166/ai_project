/**
 * settings.js
 * 職責：設定頁的組裝 —— 預算表單、方案、提醒、語音播報、配對狀態、帳號與同步資訊。
 * （各功能的邏輯分別在 budget.js、subscription.js、reminder.js、voice.js、pairing.js、
 *   csv-import.js、backup.js、demo-data.js）
 */
const Settings = (() => {
  const $ = (id) => document.getElementById(id);

  function init() {
    $('account-card').addEventListener('click', (e) => {
      if (e.target.id === 'sync-now') {
        UI.withButtonLoading(e.target, () => Store.flush(), '同步中…');
      }
    });
  }

  function render(reason) {
    // 資料變動時，若使用者正在編輯預算就不覆蓋表單
    if (reason === 'nav' || !Budget.isDirty()) Budget.renderForm();
    Subscription.renderSettingsCard();
    WorkEquivalent.renderSettings();
    MealBudget.renderSettings();
    Reminder.renderSettings();
    Voice.renderSettings();
    Pairing.renderStatus();
    renderAccount();
    Layout.decorateSettings(); // 設定卡片可收合，讓設定頁更精簡
  }

  function renderAccount() {
    const mode = Auth.getMode();
    const modeText = {
      local: '本機模式（尚未設定 Firebase，資料只存在這台裝置）',
      firebase: '雲端同步（Firebase 匿名登入）',
      'firebase-offline': '離線中（恢復連線後自動同步）',
    }[mode];
    const uid = Store.getUid() || '';
    const short = uid.length > 12 ? `${uid.slice(0, 6)}…${uid.slice(-4)}` : uid;
    const counts = Store.exportAll();
    $('account-card').innerHTML = `
      <h2>👤 帳號與同步</h2>
      <dl class="kv">
        <dt>模式</dt><dd>${modeText}</dd>
        <dt>使用者 ID</dt><dd class="mono" title="${Utils.escapeHtml(uid)}">${Utils.escapeHtml(short)}</dd>
        <dt>紀錄數</dt><dd>${Object.keys(counts.expenses).length} 筆</dd>
        <dt>待同步</dt><dd>${Store.pendingCount()} 筆</dd>
      </dl>
      ${mode !== 'local' ? '<div class="btn-row"><button type="button" id="sync-now" class="btn">立即同步</button></div>' : ''}`;
  }

  return { init, render };
})();
