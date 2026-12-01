/**
 * backup.js
 * 職責：JSON 備份的匯出與匯入（還原）。
 * 匯出內容：預算、支出紀錄、徽章、常用品項、願望清單、使用者設定（另含分帳群組，僅供參考）。
 * 匯入時還原上述資料（分帳群組保留目前的資料不覆蓋）。匯入前會顯示確認對話框。
 */
const Backup = (() => {
  const $ = (id) => document.getElementById(id);
  const APP_ID = 'student-budget-book';
  const VERSION = 1;

  function init() {
    $('backup-export').addEventListener('click', exportJson);
    $('backup-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) await importJson(file);
    });
  }

  function exportJson() {
    const data = Store.exportAll();
    const payload = { app: APP_ID, version: VERSION, exportedAt: new Date().toISOString(), ...data };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    Utils.downloadBlob(blob, `記帳備份-${Utils.today()}.json`);
    UI.toast(`已匯出 ${Object.keys(data.expenses).length} 筆紀錄`, 'success');
  }

  /** 檢查備份格式，回傳 { data } 或 { error } */
  function validate(obj) {
    if (!obj || typeof obj !== 'object') return { error: '檔案內容不是有效的備份格式' };
    if (obj.app && obj.app !== APP_ID) return { error: '這不是本記帳本匯出的備份檔' };
    const pick = (k) => (obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k]) ? obj[k] : {});
    const data = {
      budgets: pick('budgets'), expenses: {}, achievements: pick('achievements'), itemFrequency: pick('itemFrequency'),
      wishlist: {}, profile: pick('profile'),
    };
    if (!obj.expenses && !obj.budgets) return { error: '備份檔中找不到紀錄或預算資料' };

    let skipped = 0;
    Object.entries(pick('expenses')).forEach(([id, e]) => {
      const v = e && Validation.expense({
        amount: String(e.amount), date: e.date, categoryId: e.categoryId, itemName: e.itemName, note: e.note || '',
        invoiceNumber: e.invoiceNumber || '', storeName: e.storeName || '', mealType: e.mealType || '',
      });
      if (!v || !v.valid || !/^[\w-]{1,64}$/.test(id)) { skipped += 1; return; }
      data.expenses[id] = {
        date: e.date, amount: Number(e.amount), categoryId: e.categoryId, itemName: String(e.itemName).trim(),
        note: String(e.note || ''), paymentMethod: e.paymentMethod ?? null, createdAt: Number(e.createdAt) || Date.now(),
        invoiceNumber: Utils.normalizeInvoice(e.invoiceNumber), storeName: String(e.storeName || '').trim(),
        source: InvoiceDedupe.isValidSource(e.source) ? e.source : 'manual',
        mealType: e.mealType || '',
      };
      if (typeof e.splitBillId === 'string') data.expenses[id].splitBillId = e.splitBillId;
      if (typeof e.wishId === 'string') data.expenses[id].wishId = e.wishId;
    });
    Object.entries(pick('wishlist')).forEach(([id, w]) => {
      const v = w && Wishlist.validate({ name: w.name, price: String(w.price), categoryId: w.categoryId, cooldownHours: w.cooldownHours });
      if (!v || !v.valid || !/^[\w-]{1,64}$/.test(id) || !Wishlist.STATUS_LABELS[w.status]) return;
      data.wishlist[id] = {
        name: String(w.name).trim(), price: Number(w.price), categoryId: w.categoryId, cooldownHours: Number(w.cooldownHours),
        addedAt: Number(w.addedAt) || Date.now(), dueAt: Number(w.dueAt) || Date.now(), status: w.status,
      };
    });
    Object.keys(data.budgets).forEach((m) => { if (!/^\d{4}-\d{2}$/.test(m)) delete data.budgets[m]; });
    return { data, skipped };
  }

  async function importJson(file) {
    let obj;
    try {
      obj = JSON.parse((await Utils.readFileAsText(file, 'utf-8')).replace(/^﻿/, ''));
    } catch (err) {
      UI.toast('無法讀取這個檔案，請確認是 JSON 備份檔', 'warn', 4500);
      return;
    }
    const { data, error, skipped } = validate(obj);
    if (error) { UI.toast(error, 'warn', 4500); return; }

    const counts = `紀錄 ${Object.keys(data.expenses).length} 筆、預算 ${Object.keys(data.budgets).length} 個月份、徽章 ${Object.keys(data.achievements).length} 個`;
    const ok = await UI.confirm({
      title: '還原備份',
      message: `備份內容：${counts}${skipped ? `\n（另有 ${skipped} 筆格式不正確，將略過）` : ''}\n\n還原後會「取代」目前所有資料，且無法復原。建議先匯出目前資料備份。確定要還原嗎？`,
      confirmText: '確定還原',
    });
    if (!ok) return;
    UI.showLoading('還原資料中…');
    try {
      Store.replaceAll(data);
      UI.toast('資料已還原', 'success');
    } catch (err) {
      console.error(err);
      UI.toast(UI.errorMessage(err), 'error');
    } finally {
      UI.hideLoading();
    }
  }

  return { init };
})();
