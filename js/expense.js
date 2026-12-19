/**
 * expense.js
 * 職責：快速記帳頁 —— 金額鍵盤、類別 / 品項選擇、常用品項、送出驗證，
 * 以及紀錄的編輯與刪除（首頁、統計頁的「✎ / 🗑」按鈕也由這裡處理）。
 *
 * 最快流程：輸入金額 → 點類別（自動帶入最常用品項）→ 記一筆。
 */
const Expense = (() => {
  const $ = (id) => document.getElementById(id);
  const MAX_FREQUENT = 4;
  const MAX_CHIPS = 6;
  // 品項名稱看起來像一句話（語音辨識整句帶入）時，不放進快速選項
  const SENTENCE_RE = /[，。,.!?！？、]|所以|然後|因為|決定|總共|包含|只去|花費|一個|了/;
  /** 適合當快速選項的品項：2～8 個字、不是一句話 */
  function isTidyItem(name) {
    const len = Utils.charLength(String(name || '').trim());
    return len >= 2 && len <= 8 && !SENTENCE_RE.test(name);
  }
  // 選了這些品項時自動帶入餐別
  const MEAL_OF_ITEM = { 早餐: 'breakfast', 午餐: 'lunch', 晚餐: 'dinner', 宵夜: 'snack', 點心: 'snack' };

  let selectedCat = null;
  let editingId = null;
  let itemAuto = true; // 品項欄位是否為系統自動帶入（使用者手動輸入後為 false）
  let itemOwner = null; // 目前品項是在哪個類別下選的（null = 尚未選類別時輸入）
  let selectedMeal = '';       // 餐別（只有食品與飲料可選）
  let invoiceFromScan = false; // 發票號碼是否由「掃描發票」帶入（決定 source 為 scan 或 manual）
  let submitting = false;

  /* ---------- 初始化 ---------- */
  function init() {
    renderCategoryGrid();
    resetForm();

    $('keypad').addEventListener('click', onKeypad);
    $('amount-input').addEventListener('input', () => UI.setFieldError($('expense-form'), 'amount', ''));
    $('category-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cat]');
      if (btn) selectCategory(btn.dataset.cat);
    });
    $('item-chips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-item]');
      if (!chip) return;
      // 再點一次已選的品項 = 取消（品項是選填）
      const off = $('item-input').value.trim() === chip.dataset.item;
      $('item-input').value = off ? '' : chip.dataset.item;
      itemAuto = false;
      syncMealFromItem();
      highlightChip();
      UI.setFieldError($('expense-form'), 'itemName', '');
    });
    $('item-input').addEventListener('input', () => {
      itemAuto = false;
      itemOwner = selectedCat;
      syncMealFromItem();
      highlightChip();
      UI.setFieldError($('expense-form'), 'itemName', '');
    });
    $('meal-chips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-meal]');
      if (!chip) return;
      setMeal(selectedMeal === chip.dataset.meal ? '' : chip.dataset.meal); // 再點一次取消
    });
    $('invoice-input').addEventListener('input', () => {
      invoiceFromScan = false;
      $('invoice-source-hint').textContent = '';
      UI.setFieldError($('expense-form'), 'invoiceNumber', '');
    });
    $('invoice-scan').addEventListener('click', openScanDialog);
    $('expense-form').addEventListener('submit', onSubmit);
    $('expense-cancel-edit').addEventListener('click', () => {
      resetForm();
      UI.toast('已取消編輯');
    });

    // 全站的編輯 / 刪除按鈕
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action="edit-expense"], [data-action="delete-expense"]');
      if (!btn) return;
      if (btn.dataset.action === 'edit-expense') edit(btn.dataset.id);
      else remove(btn.dataset.id);
    });
  }

  function render() {
    $('date-input').max = Utils.today();
    if (selectedCat) renderItemChips();
    Home.renderRecent(); // 記帳頁下方顯示最近紀錄
  }

  /* ---------- 金額鍵盤 ---------- */
  function onKeypad(e) {
    const btn = e.target.closest('[data-key]');
    if (!btn) return;
    const input = $('amount-input');
    const key = btn.dataset.key;
    let v = input.value.trim();
    if (key === 'back') {
      v = v.slice(0, -1);
    } else if (key === '.') {
      if (v.includes('.')) return;
      v = (v || '0') + '.';
    } else {
      const [, dec] = v.split('.');
      if (dec !== undefined && dec.length >= 2) return; // 最多兩位小數
      if (v.replace('.', '').length >= 9) return;
      v = v === '0' ? key : v + key;
    }
    input.value = v;
    UI.setFieldError($('expense-form'), 'amount', '');
  }

  /* ---------- 類別與品項 ---------- */
  function renderCategoryGrid() {
    $('category-grid').innerHTML = Categories.all().map((c) => `
      <button type="button" class="cat-btn" role="radio" aria-checked="false" data-cat="${c.id}" title="${Utils.escapeHtml(c.description)}">
        <img src="${c.icon}" alt="" width="30" height="30">
        <span>${c.name}</span>
      </button>`).join('');
  }

  function frequentItems(categoryId) {
    return Object.entries(Store.getItemFrequency(categoryId))
      .filter(([name]) => isTidyItem(name))
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }

  function selectCategory(categoryId, { autoItem = true } = {}) {
    if (!Categories.isValid(categoryId)) return;
    selectedCat = categoryId;
    $('category-grid').querySelectorAll('[data-cat]').forEach((b) => {
      b.setAttribute('aria-checked', String(b.dataset.cat === categoryId));
    });
    const c = Categories.get(categoryId);
    $('category-hint').textContent = `${c.name}：${c.description}`;
    // 餐別只適用於食品與飲料
    $('meal-row').hidden = categoryId !== MealBudget.MEAL_CATEGORY;
    if (categoryId !== MealBudget.MEAL_CATEGORY) setMeal('');
    UI.setFieldError($('expense-form'), 'categoryId', '');

    // 品項是自動帶入的、空白的、或屬於「另一個類別」時，改帶新類別最常用的品項；
    // 若是使用者在選類別前就先打好的品項，則保留。
    const belongsToOther = itemOwner !== null && itemOwner !== categoryId;
    if (autoItem && (itemAuto || belongsToOther || !$('item-input').value.trim())) {
      const top = frequentItems(categoryId)[0];
      $('item-input').value = top ? top.name : '';
      itemAuto = true;
    }
    itemOwner = categoryId;
    syncMealFromItem();
    renderItemChips();
  }

  function renderItemChips() {
    if (!selectedCat) { $('item-chips').innerHTML = ''; return; }
    const freq = frequentItems(selectedCat).slice(0, MAX_FREQUENT);
    const names = new Set(freq.map((f) => f.name));
    const suggestions = Categories.get(selectedCat).items.filter((n) => !names.has(n));
    const chips = [...freq.map((f) => f.name), ...suggestions].slice(0, MAX_CHIPS)
      .map((n) => `<button type="button" class="chip" data-item="${Utils.escapeHtml(n)}">${Utils.escapeHtml(n)}</button>`);
    $('item-chips').innerHTML = chips.join('');
    highlightChip();
  }

  function setMeal(meal) {
    selectedMeal = MealBudget.isValidMealType(meal) ? meal : '';
    $('meal-chips').querySelectorAll('[data-meal]').forEach((b) => {
      const on = b.dataset.meal === selectedMeal;
      b.setAttribute('aria-checked', String(on));
      b.classList.toggle('active', on);
    });
    UI.setFieldError($('expense-form'), 'mealType', '');
  }

  /** 品項是早餐 / 午餐 / 晚餐 / 宵夜時自動帶入餐別（只在食品與飲料） */
  function syncMealFromItem() {
    if (selectedCat !== MealBudget.MEAL_CATEGORY) return;
    const meal = MEAL_OF_ITEM[$('item-input').value.trim()];
    if (meal) setMeal(meal);
  }

  function highlightChip() {
    const v = $('item-input').value.trim();
    $('item-chips').querySelectorAll('[data-item]').forEach((c) => c.classList.toggle('active', c.dataset.item === v));
  }

  /* ---------- 送出 ---------- */
  function readForm() {
    return {
      amount: $('amount-input').value.trim(),
      date: $('date-input').value,
      categoryId: selectedCat,
      itemName: $('item-input').value.trim(),
      note: $('note-input').value.trim(),
      storeName: $('store-input').value.trim(),
      invoiceNumber: $('invoice-input').value,
      mealType: selectedCat === MealBudget.MEAL_CATEGORY ? selectedMeal : '',
    };
  }

  /* ---------- 掃描發票（本週先以手動輸入發票號碼替代 QR 解析） ---------- */
  function openScanDialog() {
    const body = document.createElement('div');
    body.innerHTML = `
      <p>用相機掃描發票 QR Code 的功能即將推出。目前請先輸入發票上的發票號碼（2 個英文字母加 8 位數字）。</p>
      <label for="scan-invoice-input" class="label">發票號碼</label>
      <input id="scan-invoice-input" data-field="scanInvoice" class="input mono" type="text" placeholder="AB12345678" autocomplete="off" autocapitalize="characters" maxlength="14">
      <p class="field-error" data-error-for="scanInvoice"></p>`;
    const input = body.querySelector('input');
    input.value = $('invoice-input').value;
    let dialog = null;
    const apply = () => {
      const msg = Utils.normalizeInvoice(input.value) ? Validation.invoiceNumber(input.value) : '請輸入發票號碼';
      UI.setFieldError(body, 'scanInvoice', msg || '');
      if (msg) { input.focus(); return; }
      $('invoice-input').value = Utils.normalizeInvoice(input.value);
      openMore();
      invoiceFromScan = true;
      $('invoice-source-hint').textContent = '來源：掃描發票';
      UI.setFieldError($('expense-form'), 'invoiceNumber', '');
      dialog.close();
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); apply(); }
    });
    dialog = UI.modal({
      title: '掃描發票',
      body,
      actions: [
        { label: '取消', className: 'btn', onClick: (close) => close() },
        { label: '帶入發票號碼', className: 'btn btn-primary', onClick: () => apply() },
      ],
    });
    setTimeout(() => input.focus(), 30);
  }

  async function onSubmit(e) {
    e.preventDefault();
    if (submitting) return;
    const form = $('expense-form');
    const data = readForm();
    // 品項是選填：沒填就用類別名稱
    const itemBlank = !data.itemName;
    if (itemBlank && Categories.isValid(data.categoryId)) data.itemName = Categories.get(data.categoryId).name;
    const { valid, errors } = Validation.expense(data);
    if (!valid) {
      if (['date', 'note', 'storeName', 'invoiceNumber', 'mealType'].some((k) => errors[k])) openMore();
      UI.showFieldErrors(form, errors);
      UI.toast(Object.values(errors)[0], 'warn');
      const first = form.querySelector('[aria-invalid="true"]');
      if (first) first.focus();
      return;
    }
    UI.clearFieldErrors(form);

    const old = editingId ? Store.getExpense(editingId) : null;
    const invoiceNumber = Utils.normalizeInvoice(data.invoiceNumber);
    // 編輯時保留原本的來源（語音、匯入的紀錄改了金額仍算語音、匯入）；
    // 只有用「掃描發票」帶入號碼時才標為 scan
    let source = invoiceFromScan ? 'scan' : 'manual';
    if (old && InvoiceDedupe.isValidSource(old.source) && !invoiceFromScan) source = old.source;
    const record = {
      date: data.date,
      amount: Utils.round2(Number(data.amount.replace(/,/g, ''))),
      categoryId: data.categoryId,
      itemName: data.itemName,
      note: data.note,
      storeName: data.storeName,
      invoiceNumber,
      source,
      mealType: data.mealType,
      paymentMethod: null, // 預留欄位
    };
    // 編輯時保留原本的參照（分帳、願望清單）
    if (old && old.splitBillId) record.splitBillId = old.splitBillId;
    if (old && old.wishId) record.wishId = old.wishId;

    // 重複入帳檢查：發票號碼重複會阻止儲存；手動新增且沒有發票號碼時，另檢查同日同金額同店家
    submitting = true;
    let ok = false;
    try {
      ok = await InvoiceDedupe.guard(record, { excludeId: editingId, checkSimilar: !editingId });
    } finally {
      submitting = false;
    }
    if (!ok) {
      if (invoiceNumber) { openMore(); UI.setFieldError(form, 'invoiceNumber', '這個發票號碼已經入帳過了'); }
      return;
    }

    const wasEditing = Boolean(editingId);
    if (wasEditing) {
      Store.updateExpense(editingId, record);
    } else {
      Store.addExpense(record);
      if (!itemBlank) Store.incrementItem(record.categoryId, record.itemName);
    }
    showBanner(record, wasEditing);

    if (wasEditing) {
      resetForm();
    } else {
      // 保留類別與品項，方便連續記同一類；金額與備註清空
      $('amount-input').value = '';
      $('note-input').value = '';
      clearInvoiceFields();
      $('date-input').value = Utils.today();
      renderItemChips();
      if (window.matchMedia('(min-width: 768px)').matches) $('amount-input').focus();
    }
  }

  /** 送出後在頂部顯示該類別本月剩餘預算 */
  function showBanner(record, wasEditing) {
    const banner = $('expense-banner');
    const c = Categories.get(record.categoryId);
    const month = Utils.monthOf(record.date);
    const monthLabel = month === Utils.currentMonth() ? '本月' : Utils.formatMonth(month);
    const s = Budget.categoryStatus(month, record.categoryId);
    const prefix = wasEditing ? '✅ 已更新' : `✅ 已記錄 ${record.itemName} ${Utils.formatMoney(record.amount)}`;
    let text;
    let notice = false;
    if (!s.hasBudget) {
      text = `${prefix}。「${c.name}」${monthLabel}尚未編列預算，可到「設定」調整分配比例。`;
      notice = true;
    } else if (s.remaining >= 0) {
      const used = Utils.formatPercent(s.spent / s.budget);
      text = `${prefix}。「${c.name}」${monthLabel}剩餘 ${Utils.formatMoney(s.remaining)}（已用 ${used}）`;
    } else {
      text = `${prefix}。「${c.name}」${monthLabel}已超出預算 ${Utils.formatMoney(-s.remaining)}，接下來可以多留意這個類別 🙂`;
      notice = true;
    }
    banner.textContent = text;
    banner.classList.toggle('notice-banner', notice);
    banner.hidden = false;
  }

  /* ---------- 重設 / 預填 / 編輯 / 刪除 ---------- */
  /** 「更多選項」（日期、備註、店家、發票）預設收起，有內容或有錯誤時展開 */
  function openMore() { $('expense-more').open = true; }

  function clearInvoiceFields() {
    $('store-input').value = '';
    $('invoice-input').value = '';
    $('invoice-source-hint').textContent = '';
    invoiceFromScan = false;
  }

  function resetForm() {
    editingId = null;
    selectedCat = null;
    itemAuto = true;
    itemOwner = null;
    $('amount-input').value = '';
    $('item-input').value = '';
    $('note-input').value = '';
    clearInvoiceFields();
    $('date-input').value = Utils.today();
    $('date-input').max = Utils.today();
    $('category-hint').textContent = '';
    $('item-chips').innerHTML = '';
    $('category-grid').querySelectorAll('[data-cat]').forEach((b) => b.setAttribute('aria-checked', 'false'));
    $('meal-row').hidden = true;
    setMeal('');
    $('expense-mode').hidden = true;
    $('expense-submit').textContent = '記一筆';
    UI.clearFieldErrors($('expense-form'));
  }

  /** 從首頁快速入口帶入類別與品項 */
  function prefill({ categoryId, itemName }) {
    if (editingId) resetForm();
    Nav.go('expense');
    selectCategory(categoryId, { autoItem: false });
    if (itemName) {
      $('item-input').value = itemName;
      itemAuto = false;
      highlightChip();
    }
    setTimeout(() => $('amount-input').focus(), 50);
  }

  function edit(id) {
    const e = Store.getExpense(id);
    if (!e) { UI.toast('找不到這筆紀錄，可能已被刪除', 'warn'); return; }
    Nav.go('expense');
    resetForm();
    editingId = id;
    $('amount-input').value = String(e.amount);
    $('date-input').value = e.date;
    $('note-input').value = e.note || '';
    $('store-input').value = e.storeName || '';
    $('invoice-input').value = e.invoiceNumber || '';
    $('invoice-source-hint').textContent = `來源：${InvoiceDedupe.sourceLabel(e.source)}`;
    $('item-input').value = e.itemName;
    itemAuto = false;
    selectCategory(e.categoryId, { autoItem: false });
    setMeal(e.mealType || '');
    const mealShown = e.mealType && MEAL_OF_ITEM[e.itemName] !== e.mealType;
    if (e.date !== Utils.today() || e.note || e.storeName || e.invoiceNumber || mealShown) openMore();
    $('expense-mode').hidden = false;
    $('expense-submit').textContent = '儲存修改';
    $('expense-banner').hidden = true;
  }

  async function remove(id) {
    const e = Store.getExpense(id);
    if (!e) return;
    const ok = await UI.confirm({
      title: '刪除紀錄',
      message: `確定要刪除「${e.itemName} ${Utils.formatMoney(e.amount)}」（${e.date}）嗎？`,
      confirmText: '刪除',
    });
    if (!ok) return;
    Store.deleteExpense(id);
    if (editingId === id) resetForm();
    UI.toast('已刪除這筆紀錄', 'success');
  }

  return { init, render, prefill, edit, resetForm };
})();
