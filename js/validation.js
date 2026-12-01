/**
 * validation.js
 * 職責：所有輸入資料的驗證規則。每個函式回傳「中文錯誤訊息」或 null（通過）。
 */
const Validation = (() => {
  const AMOUNT_RE = /^\d+(\.\d{1,2})?$/;
  const MAX_AMOUNT = 10000000;

  function amount(value) {
    const s = String(value ?? '').trim().replace(/,/g, '');
    if (!s) return '請輸入金額';
    if (/^-/.test(s)) return '金額不可為負數，請輸入大於 0 的數字';
    if (!/^\d*\.?\d*$/.test(s) || s === '.') return '金額只能輸入數字';
    if (/\.\d{3,}$/.test(s)) return '金額最多只能有兩位小數';
    if (!AMOUNT_RE.test(s)) return '金額格式不正確';
    const n = Number(s);
    if (n <= 0) return '金額必須大於 0';
    if (n > MAX_AMOUNT) return '金額太大了，請確認是否輸入正確';
    return null;
  }

  function date(value) {
    if (!value) return '請選擇日期';
    if (!Utils.isValidDateStr(value)) return '日期格式不正確';
    if (value > Utils.today()) return '日期不可為未來日期';
    return null;
  }

  function category(value) {
    if (!value) return '請選擇類別';
    if (!Categories.isValid(value)) return '類別不正確，請重新選擇';
    return null;
  }

  function itemName(value) {
    const s = String(value ?? '').trim();
    if (!s) return '請輸入品項名稱';
    if (Utils.charLength(s) > 30) return `品項名稱最多 30 字（目前 ${Utils.charLength(s)} 字）`;
    return null;
  }

  function note(value) {
    const len = Utils.charLength(String(value ?? '').trim());
    if (len > 100) return `備註最多 100 字（目前 ${len} 字）`;
    return null;
  }

  /** 發票號碼（選填）：台灣統一發票為 2 個英文字母 + 8 位數字 */
  function invoiceNumber(value) {
    const s = Utils.normalizeInvoice(value);
    if (!s) return null;
    if (!/^[A-Z]{2}\d{8}$/.test(s)) return '發票號碼格式為 2 個英文字母加 8 位數字，例如 AB12345678';
    return null;
  }

  /** 店家（選填） */
  function storeName(value) {
    const len = Utils.charLength(String(value ?? '').trim());
    if (len > 30) return `店家名稱最多 30 字（目前 ${len} 字）`;
    return null;
  }

  /** 餐別（選填）：只有「食品與飲料」可以選 */
  function mealType(value, categoryId) {
    if (!value) return null;
    if (!['breakfast', 'lunch', 'dinner', 'snack'].includes(value)) return '餐別不正確，請重新選擇';
    if (categoryId !== 'food_drink') return '只有「食品與飲料」可以選擇餐別';
    return null;
  }

  /** 驗證一筆支出，回傳 { valid, errors: { 欄位: 訊息 } } */
  function expense(data) {
    const errors = {};
    const checks = {
      amount: amount(data.amount),
      date: date(data.date),
      categoryId: category(data.categoryId),
      itemName: itemName(data.itemName),
      note: note(data.note),
      invoiceNumber: invoiceNumber(data.invoiceNumber),
      storeName: storeName(data.storeName),
      mealType: mealType(data.mealType, data.categoryId),
    };
    Object.entries(checks).forEach(([k, msg]) => { if (msg) errors[k] = msg; });
    return { valid: Object.keys(errors).length === 0, errors };
  }

  /** 驗證月預算金額 */
  function budget({ totalIncome, savingsGoal }) {
    const errors = {};
    const income = Number(totalIncome);
    const savings = Number(savingsGoal || 0);
    if (totalIncome === '' || totalIncome === null || !isFinite(income)) errors.totalIncome = '請輸入每月生活費總額';
    else if (income <= 0) errors.totalIncome = '生活費總額必須大於 0';
    else if (income > MAX_AMOUNT) errors.totalIncome = '金額太大了，請確認是否輸入正確';
    if (!isFinite(savings) || savings < 0) errors.savingsGoal = '儲蓄目標不可為負數';
    else if (!errors.totalIncome && savings >= income) errors.savingsGoal = '儲蓄目標需小於生活費總額，才會有可花費金額';
    return { valid: Object.keys(errors).length === 0, errors };
  }

  /** 驗證分配比例（輸入為百分比數字），合計需為 100% */
  function allocationPercents(pcts) {
    let total = 0;
    for (const [id, v] of Object.entries(pcts)) {
      if (!Categories.isValid(id)) return { valid: false, total, message: '分配比例中有不存在的類別' };
      if (!isFinite(v) || v < 0) return { valid: false, total, message: `「${Categories.get(id).name}」的比例不可為負數或空白` };
      total += v;
    }
    total = Math.round(total * 10) / 10;
    if (Math.abs(total - 100) > 0.05) {
      const diff = Math.round((100 - total) * 10) / 10;
      const hint = diff > 0 ? `還差 ${diff}%` : `多了 ${-diff}%`;
      return { valid: false, total, message: `分配比例合計為 ${total}%，需要剛好 100% 才能儲存（${hint}）` };
    }
    return { valid: true, total, message: '' };
  }

  return { amount, date, category, itemName, note, invoiceNumber, storeName, mealType, expense, budget, allocationPercents };
})();
