/**
 * budget.js
 * 職責：月預算的計算（可花費金額、各類別預算、剩餘金額）與設定頁的預算表單。
 *
 * 規則：預算以月份 (yyyy-mm) 為單位儲存。某月份沒有自己的預算文件時，
 * 沿用「之前最近一個月份」的設定；因此在本月修改預算只會影響本月與之後的月份，
 * 過去月份的預算文件不會被改動。
 */
const Budget = (() => {
  const $ = (id) => document.getElementById(id);
  let dirty = false;          // 表單是否有尚未儲存的修改
  let draftPcts = {};         // 表單中的百分比

  /* ---------- 計算 ---------- */
  function normalize(b) {
    const allocations = {};
    Categories.ids().forEach((id) => { allocations[id] = Number((b.allocations || {})[id]) || 0; });
    return { totalIncome: Number(b.totalIncome) || 0, savingsGoal: Number(b.savingsGoal) || 0, allocations };
  }

  /** 取得某月份適用的預算；完全沒有設定時回傳 null */
  function getForMonth(month) {
    const budgets = Store.getBudgets();
    if (budgets[month]) return { ...normalize(budgets[month]), sourceMonth: month };
    const earlier = Object.keys(budgets).filter((m) => m < month).sort();
    if (!earlier.length) return null;
    const src = earlier[earlier.length - 1];
    return { ...normalize(budgets[src]), sourceMonth: src };
  }

  function spendable(b) { return b ? Math.max(0, b.totalIncome - b.savingsGoal) : 0; }
  function categoryBudget(b, categoryId) {
    return b ? Utils.round2(spendable(b) * (b.allocations[categoryId] || 0)) : 0;
  }
  function spentByCategory(month) {
    const out = {};
    Store.listExpenses(Utils.monthRange(month)).forEach((e) => {
      out[e.categoryId] = Utils.round2((out[e.categoryId] || 0) + Number(e.amount));
    });
    return out;
  }
  function monthTotal(month) { return Utils.round2(Utils.sum(Object.values(spentByCategory(month)))); }

  /**
   * 依「計算範圍」取得某月的預算與已花費（每餐預算使用）。
   * @param {'food'|'all'} scope food = 食品與飲料的類別預算；all = 全部可花費生活費
   * @returns {{ hasBudget: boolean, budget: number, spent: number, remaining: number }}
   */
  function scopeStatus(month, scope) {
    const b = getForMonth(month);
    if (scope === 'all') {
      const budget = spendable(b);
      const spent = monthTotal(month);
      return { hasBudget: Boolean(b) && budget > 0, budget, spent, remaining: Utils.round2(budget - spent) };
    }
    return categoryStatus(month, 'food_drink');
  }

  /** 某類別某月的預算狀態 */
  function categoryStatus(month, categoryId) {
    const b = getForMonth(month);
    const budget = categoryBudget(b, categoryId);
    const spent = spentByCategory(month)[categoryId] || 0;
    return { hasBudget: Boolean(b) && budget > 0, budget, spent, remaining: Utils.round2(budget - spent) };
  }

  /* ---------- 設定表單 ---------- */
  function init() {
    $('budget-income').addEventListener('input', onInput);
    $('budget-savings').addEventListener('input', onInput);
    $('budget-alloc-list').addEventListener('input', (e) => {
      const input = e.target.closest('input[data-cat]');
      if (!input) return;
      draftPcts[input.dataset.cat] = input.value === '' ? NaN : Number(input.value);
      onInput();
    });
    $('budget-reset').addEventListener('click', () => {
      draftPcts = toPcts(Categories.defaultAllocations());
      fillAllocInputs();
      onInput();
      UI.toast('已恢復預設比例，記得按「儲存預算」', 'info');
    });
    $('budget-save').addEventListener('click', save);
  }

  function toPcts(allocations) {
    const out = {};
    Categories.ids().forEach((id) => { out[id] = Math.round((allocations[id] || 0) * 1000) / 10; });
    return out;
  }

  function isDirty() { return dirty; }

  /** 以本月適用的預算重新填入表單 */
  function renderForm() {
    const month = Utils.currentMonth();
    const b = getForMonth(month);
    $('budget-income').value = b ? b.totalIncome : '';
    $('budget-savings').value = b ? b.savingsGoal : '';
    draftPcts = toPcts(b ? b.allocations : Categories.defaultAllocations());

    let effective = `修改後從 ${Utils.formatMonth(month)} 起生效，過去月份的預算不會改變。`;
    if (!b) effective = `尚未設定預算。${effective}`;
    else if (b.sourceMonth !== month) effective = `目前沿用 ${Utils.formatMonth(b.sourceMonth)} 的設定。${effective}`;
    $('budget-effective').textContent = effective;

    $('budget-alloc-list').innerHTML = Categories.all().map((c) => `
      <div class="alloc-row">
        <img src="${c.icon}" alt="" width="28" height="28">
        <label class="alloc-name" for="alloc-${c.id}">${c.name}<small>${Utils.escapeHtml(c.description)}</small></label>
        <span class="pct"><input id="alloc-${c.id}" class="input input-sm" type="number" inputmode="decimal" min="0" max="100" step="0.1" data-cat="${c.id}">%</span>
        <span class="alloc-amount" data-amount-for="${c.id}"></span>
      </div>`).join('');
    fillAllocInputs();
    UI.clearFieldErrors($('budget-card'));
    dirty = false;
    updateSummary();
  }

  function fillAllocInputs() {
    $('budget-alloc-list').querySelectorAll('input[data-cat]').forEach((input) => {
      input.value = draftPcts[input.dataset.cat];
    });
  }

  function onInput() {
    dirty = true;
    updateSummary();
  }

  function updateSummary() {
    const income = Number($('budget-income').value) || 0;
    const savings = Number($('budget-savings').value) || 0;
    const canSpend = Math.max(0, income - savings);
    $('budget-spendable').textContent = Utils.formatMoney(canSpend);
    Categories.ids().forEach((id) => {
      const el = document.querySelector(`[data-amount-for="${id}"]`);
      const pct = draftPcts[id];
      if (el) el.textContent = isFinite(pct) ? Utils.formatMoney(Math.round(canSpend * pct / 100)) : '—';
    });
    const result = Validation.allocationPercents(draftPcts);
    const totalEl = $('budget-total');
    totalEl.textContent = `合計 ${isFinite(result.total) ? result.total : '—'}%`;
    totalEl.classList.toggle('off', !result.valid);
    UI.setFieldError($('budget-card'), 'allocations', result.valid ? '' : result.message);
  }

  function save() {
    const card = $('budget-card');
    const totalIncome = $('budget-income').value;
    const savingsGoal = $('budget-savings').value || 0;
    const money = Validation.budget({ totalIncome, savingsGoal });
    const alloc = Validation.allocationPercents(draftPcts);
    UI.clearFieldErrors(card);
    const errors = { ...money.errors };
    if (!alloc.valid) errors.allocations = alloc.message;
    if (Object.keys(errors).length) {
      UI.showFieldErrors(card, errors);
      UI.toast(Object.values(errors)[0], 'warn', 4500);
      return;
    }
    const allocations = {};
    Categories.ids().forEach((id) => { allocations[id] = Math.round((draftPcts[id] || 0) * 10) / 1000; });
    const month = Utils.currentMonth();
    Store.setBudget(month, {
      totalIncome: Utils.round2(Number(totalIncome)),
      savingsGoal: Utils.round2(Number(savingsGoal)),
      allocations,
    });
    dirty = false;
    renderForm();
    UI.toast(`預算已儲存，${Utils.formatMonth(month)} 起生效`, 'success');
  }

  return {
    init, renderForm, isDirty,
    getForMonth, spendable, categoryBudget, spentByCategory, monthTotal, categoryStatus, scopeStatus,
  };
})();
