/**
 * work-equivalent.js
 * 職責：打工時間換算 —— 把支出金額換成「約等於打工幾分鐘」，以及設定頁的時薪欄位。
 *
 *   分鐘數 = 金額 ÷ 時薪 × 60，四捨五入到整數分鐘；超過 60 分鐘改用「X 小時 Y 分鐘」。
 *   時薪存在 users/{uid}.hourlyWage；未設定（null）時整個功能隱藏。
 *   只陳述換算結果，不做任何評價。
 */
const WorkEquivalent = (() => {
  const $ = (id) => document.getElementById(id);
  const MAX_WAGE = 100000;

  function getWage() {
    const w = Store.getProfile().hourlyWage;
    return typeof w === 'number' && w > 0 ? w : null;
  }
  function isEnabled() { return getWage() !== null; }

  /** 金額 → 分鐘數（整數）；未設定時薪時回傳 null */
  function minutesFor(amount, wage = getWage()) {
    if (!wage || !(Number(amount) > 0)) return null;
    return Math.round((Number(amount) / wage) * 60);
  }

  /** 分鐘數 → 「22 分鐘」或「1 小時 5 分鐘」 */
  function formatMinutes(minutes) {
    if (minutes < 1) return '不到 1 分鐘';
    if (minutes <= 60) return `${minutes} 分鐘`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? `${h} 小時 ${m} 分鐘` : `${h} 小時`;
  }

  /** 明細上顯示的文字；未設定時薪時回傳空字串 */
  function label(amount) {
    const minutes = minutesFor(amount);
    if (minutes === null) return '';
    if (minutes < 1) return '約等於打工不到 1 分鐘';
    return minutes > 60 ? `約 ${formatMinutes(minutes)}打工時間` : `約等於打工 ${formatMinutes(minutes)}`;
  }

  /* ---------- 設定頁 ---------- */
  function renderSettings() {
    const input = $('wage-input');
    if (document.activeElement !== input) input.value = getWage() === null ? '' : String(getWage());
    const wage = getWage();
    $('wage-status').textContent = wage === null
      ? '尚未設定時薪，明細不會顯示打工時間換算。'
      : `目前時薪 NT$ ${wage.toLocaleString('zh-TW')}，例如 NT$ 65 ${label(65)}。`;
    $('wage-clear').hidden = wage === null;
  }

  function save() {
    const card = $('wage-card');
    const raw = $('wage-input').value.trim();
    const n = Number(raw);
    let msg = '';
    if (!raw) msg = '請輸入時薪，例如 190';
    else if (!isFinite(n)) msg = '時薪只能輸入數字';
    else if (n <= 0) msg = '時薪必須大於 0';
    else if (n > MAX_WAGE) msg = '時薪太大了，請確認是否輸入正確';
    else if (!/^\d+(\.\d{1,2})?$/.test(raw)) msg = '時薪最多只能有兩位小數';
    UI.setFieldError(card, 'hourlyWage', msg);
    if (msg) { $('wage-input').focus(); return; }
    Store.setProfile({ hourlyWage: Utils.round2(n) });
    UI.toast('已儲存時薪', 'success');
  }

  function clear() {
    Store.setProfile({ hourlyWage: null });
    $('wage-input').value = '';
    UI.setFieldError($('wage-card'), 'hourlyWage', '');
    UI.toast('已清除時薪，明細不再顯示打工時間換算', 'info');
  }

  function init() {
    $('wage-save').addEventListener('click', save);
    $('wage-clear').addEventListener('click', clear);
    $('wage-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  }

  return { init, renderSettings, getWage, isEnabled, minutesFor, formatMinutes, label };
})();
