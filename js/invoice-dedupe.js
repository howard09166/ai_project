/**
 * invoice-dedupe.js
 * 職責：載具 / 發票的重複入帳防護。所有新增入口（手動、語音、掃描、匯入）都呼叫這裡，
 * 檢查邏輯不分散在各頁面。
 *
 *   1. 帶有發票號碼的紀錄：同一個發票號碼只能入帳一次，重複時阻止儲存。
 *   2. 手動記帳且沒有發票號碼：若已有「同日、同金額、同店家」的紀錄，跳出確認視窗讓使用者決定。
 *      （店家欄位空白時，以品項名稱代替店家比對。）
 *
 * 所有提示都使用頁面內的對話框（UI.modal / UI.confirm），不使用 alert()。
 */
const InvoiceDedupe = (() => {
  const esc = Utils.escapeHtml;
  const SOURCES = Object.freeze(['scan', 'manual', 'voice', 'import', 'split', 'wish']);
  const SOURCE_LABELS = Object.freeze({ scan: '掃描', manual: '手動', voice: '語音', import: '匯入', split: '分帳', wish: '願望清單' });

  const normalize = Utils.normalizeInvoice;
  /** 驗證發票號碼格式；空白視為「沒有發票號碼」而通過。回傳錯誤訊息或 null */
  const validateFormat = (value) => Validation.invoiceNumber(value);

  function isValidSource(source) { return SOURCES.includes(source); }
  function sourceLabel(source) { return SOURCE_LABELS[source] || SOURCE_LABELS.manual; }

  /** 找出同一發票號碼的既有紀錄（先查本機；有連上 Firestore 時再向雲端確認） */
  async function findByInvoice(invoiceNumber, excludeId = null) {
    const n = normalize(invoiceNumber);
    if (!n) return null;
    const local = Store.listExpenses().find((e) => e.id !== excludeId && normalize(e.invoiceNumber) === n);
    if (local) return local;
    const remote = await Store.queryInvoiceRemote(n);
    return (remote || []).find((e) => e.id !== excludeId) || null;
  }

  /** 同日、同金額、同店家（店家空白時比對品項）的紀錄 */
  function findSimilar(record, excludeId = null) {
    const key = (e) => String((e.storeName || '').trim() || (e.itemName || '').trim()).toLowerCase();
    const target = key(record);
    if (!target) return [];
    return Store.listExpenses({ start: record.date, end: record.date })
      .filter((e) => e.id !== excludeId && Number(e.amount) === Number(record.amount) && key(e) === target);
  }

  function duplicateMessage(existing) {
    return `此發票已於 ${existing.date} 記錄`;
  }

  /** 顯示「發票重複」的頁面內對話框 */
  function showDuplicate(invoiceNumber, existing) {
    const c = Categories.get(existing.categoryId);
    UI.info('發票已入帳', `
      <p><strong>${esc(duplicateMessage(existing))}</strong>，為避免重複記帳，這筆不會儲存。</p>
      <dl class="kv">
        <dt>發票號碼</dt><dd class="mono">${esc(normalize(invoiceNumber))}</dd>
        <dt>原紀錄</dt><dd>${esc(existing.itemName)} · ${esc(c.name)} · ${Utils.formatMoney(existing.amount)}</dd>
        <dt>來源</dt><dd>${esc(sourceLabel(existing.source))}</dd>
      </dl>`);
  }

  /**
   * 儲存單筆紀錄前的檢查（手動、語音、掃描共用）。
   * @param {object} record          準備儲存的紀錄（含 date、amount、itemName、invoiceNumber、storeName）
   * @param {object} [opts]
   * @param {string} [opts.excludeId]     編輯既有紀錄時，排除自己
   * @param {boolean} [opts.checkSimilar] 沒有發票號碼時，是否檢查同日同金額同店家（手動記帳用）
   * @returns {Promise<boolean>} true = 可以儲存
   */
  async function guard(record, { excludeId = null, checkSimilar = false } = {}) {
    const invoice = normalize(record.invoiceNumber);
    if (invoice) {
      const existing = await findByInvoice(invoice, excludeId);
      if (existing) {
        showDuplicate(invoice, existing);
        return false;
      }
      return true;
    }
    if (!checkSimilar) return true;
    const similar = findSimilar(record, excludeId);
    if (!similar.length) return true;
    const s = similar[0];
    const who = (record.storeName || '').trim() ? `店家「${record.storeName.trim()}」` : `品項「${record.itemName}」`;
    return UI.confirm({
      title: '可能重複記帳',
      message: `${s.date} 已經有一筆${who}、${Utils.formatMoney(s.amount)} 的紀錄${similar.length > 1 ? `（共 ${similar.length} 筆）` : ''}。\n如果是另一筆消費，可以按「仍要新增」。`,
      confirmText: '仍要新增',
      cancelText: '先不要',
    });
  }

  /**
   * 整批匯入前的檢查（CSV 匯入用）：排除與既有紀錄、或與同批其他列重複的發票號碼。
   * @param {Array<object>} records
   * @returns {{ accepted: object[], rejected: Array<{ record: object, reason: string }> }}
   */
  function filterBatch(records) {
    const seen = new Map();
    Store.listExpenses().forEach((e) => {
      const n = normalize(e.invoiceNumber);
      if (n && !seen.has(n)) seen.set(n, { date: e.date, inBatch: false });
    });
    const accepted = [];
    const rejected = [];
    records.forEach((r) => {
      const n = normalize(r.invoiceNumber);
      if (n && seen.has(n)) {
        const s = seen.get(n);
        const reason = s.inBatch ? '與這次匯入的另一筆資料發票號碼重複' : `此發票已於 ${s.date} 記錄`;
        rejected.push({ record: r, reason });
        return;
      }
      if (n) seen.set(n, { date: r.date, inBatch: true });
      accepted.push({ ...r, invoiceNumber: n });
    });
    return { accepted, rejected };
  }

  return {
    SOURCES, normalize, validateFormat, isValidSource, sourceLabel,
    findByInvoice, findSimilar, duplicateMessage, guard, filterBatch,
  };
})();
