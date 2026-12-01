/**
 * meal-budget.js
 * 職責：剩餘可花金額與每餐警告 —— 餐別定義、每餐可用金額計算、平均每餐價格（中位數）、
 * 首頁的每餐預算卡片與警告，以及設定頁的「每日餐數 / 計算範圍」。
 *
 * 計算規則（所有金額四捨五入到整數元顯示）：
 *   剩餘餐費   = 計算範圍內的本月預算 − 本月該範圍已花費（可為負數）
 *   剩餘天數   = 本月最後一天 − 今天 + 1（含今天）
 *   今日已記錄餐數 = 今天「食品與飲料」且 mealType 不為空的紀錄筆數
 *   剩餘餐數   = max(0, 剩餘天數 × 每日餐數 − 今日已記錄餐數)
 *   每餐可用   = 剩餘餐費 ÷ 剩餘餐數（剩餘餐數為 0 時不計算）
 *   平均每餐價格 = 最近 30 天 mealType 不為空的紀錄金額「中位數」；少於 5 筆時視為資料不足
 *
 * 月報的圓餅圖與超支分析不使用這裡的任何數字。
 */
const MealBudget = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = Utils.escapeHtml;

  const MEAL_TYPES = Object.freeze({ breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '點心' });
  const MEAL_CATEGORY = 'food_drink';
  const MIN_SAMPLES = 5;
  const SAMPLE_DAYS = 30;
  const SCOPE_LABELS = Object.freeze({ food: '食品與飲料剩餘預算', all: '全部剩餘生活費' });

  function isValidMealType(v) { return Object.prototype.hasOwnProperty.call(MEAL_TYPES, v); }
  function mealLabel(v) { return MEAL_TYPES[v] || ''; }

  function getSettings() {
    const s = Store.getProfile().mealSettings || {};
    return {
      mealsPerDay: Number.isInteger(s.mealsPerDay) && s.mealsPerDay >= 1 && s.mealsPerDay <= 5 ? s.mealsPerDay : 3,
      scope: s.scope === 'all' ? 'all' : 'food',
    };
  }

  /** 中位數（偶數筆取中間兩值的平均），四捨五入到整數 */
  function median(values) {
    const v = [...values].sort((a, b) => a - b);
    if (!v.length) return null;
    const mid = Math.floor(v.length / 2);
    const m = v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
    return Math.round(m);
  }

  /** 平均每餐價格：最近 30 天（含今天）有餐別的紀錄；樣本不足回傳 null */
  function averageMealPrice(today = Utils.today()) {
    const start = Utils.addDays(today, -(SAMPLE_DAYS - 1));
    const samples = Store.listExpenses({ start, end: today })
      .filter((e) => isValidMealType(e.mealType))
      .map((e) => Number(e.amount));
    return { samples: samples.length, average: samples.length >= MIN_SAMPLES ? median(samples) : null };
  }

  /**
   * 純計算（方便測試）：輸入剩餘餐費、剩餘天數、每日餐數、今日餐數、平均價格，回傳顯示用結果。
   * level：'danger'（紅色警告）、'info'（一般資訊）、'notice'（中性提示）
   */
  function evaluate({ remaining, daysLeft, mealsPerDay, mealsToday, average }) {
    const remainingMeals = Math.max(0, daysLeft * mealsPerDay - mealsToday);
    const perMeal = remainingMeals > 0 ? remaining / remainingMeals : null;
    const r = Math.round(remaining);
    const out = { remaining: r, remainingMeals, perMeal: perMeal === null ? null : Math.round(perMeal), average, level: 'info', message: '' };
    if (remaining <= 0) {
      out.level = 'danger';
      out.message = '本月餐費已用完';
    } else if (remainingMeals === 0) {
      out.level = 'notice';
      out.message = '今日餐數已完成，剩餘金額可於明日使用';
    } else if (average === null) {
      out.level = 'info';
      out.message = '資料不足，尚無法判斷';
    } else if (out.perMeal < average) {
      out.level = 'danger';
      out.message = `目前每餐可用約 ${out.perMeal} 元，低於你的平均每餐 ${average} 元，建議留意`;
    } else {
      out.level = 'info';
      out.message = `目前每餐可用約 ${out.perMeal} 元，不低於你的平均每餐 ${average} 元`;
    }
    return out;
  }

  /** 以目前資料計算本月狀態；沒有預算時回傳 { hasBudget: false } */
  function compute(today = Utils.today()) {
    const month = Utils.monthOf(today);
    const settings = getSettings();
    const status = Budget.scopeStatus(month, settings.scope);
    if (!status.hasBudget) return { hasBudget: false, settings };
    const daysLeft = Utils.daysInMonth(month) - Number(today.slice(8)) + 1;
    const mealsToday = Store.listExpenses({ start: today, end: today })
      .filter((e) => e.categoryId === MEAL_CATEGORY && isValidMealType(e.mealType)).length;
    const avg = averageMealPrice(today);
    return {
      hasBudget: true,
      settings,
      daysLeft,
      mealsToday,
      samples: avg.samples,
      ...evaluate({ remaining: status.remaining, daysLeft, mealsPerDay: settings.mealsPerDay, mealsToday, average: avg.average }),
    };
  }

  /* ---------- 首頁 ---------- */
  function renderHome() {
    const card = $('home-meal');
    const alert = $('home-meal-alert');
    const r = compute();
    if (!r.hasBudget) {
      alert.hidden = true;
      card.innerHTML = `
        <h2>每餐可用金額</h2>
        <p class="empty">設定月預算後，會依「${esc(SCOPE_LABELS[r.settings.scope])}」計算每餐可用金額。</p>
        <button type="button" class="btn btn-text" data-nav="settings">前往設定 →</button>`;
      return;
    }
    // 紅色警告放在首頁最上方
    alert.hidden = r.level !== 'danger';
    alert.textContent = r.level === 'danger' ? `⚠ ${r.message}` : '';
    const perMealText = r.perMeal === null ? '—' : Utils.formatMoney(r.perMeal);
    const avgText = r.average === null ? '資料不足，尚無法判斷' : `${Utils.formatMoney(r.average)}（最近 30 天中位數）`;
    card.innerHTML = `
      <h2>每餐可用金額</h2>
      <div class="summary-grid meal-grid">
        <div class="summary-item"><span>剩餘餐費</span><strong class="${r.remaining <= 0 ? 'text-danger' : ''}">${Utils.formatMoney(r.remaining)}</strong></div>
        <div class="summary-item"><span>剩餘餐數</span><strong>${r.remainingMeals} 餐</strong></div>
        <div class="summary-item"><span>每餐可用</span><strong class="${r.level === 'danger' && r.perMeal !== null ? 'text-danger' : ''}">${perMealText}</strong></div>
      </div>
      <p class="muted small">平均每餐：${esc(avgText)}</p>
      <p class="meal-msg meal-${r.level}" role="status">${esc(r.message)}</p>
      <p class="muted small">計算範圍：${esc(SCOPE_LABELS[r.settings.scope])}・每日 ${r.settings.mealsPerDay} 餐・本月剩 ${r.daysLeft} 天（含今天）・今天已記 ${r.mealsToday} 餐</p>`;
  }

  /* ---------- 設定頁 ---------- */
  function renderSettings() {
    const s = getSettings();
    if (document.activeElement !== $('meals-per-day')) $('meals-per-day').value = String(s.mealsPerDay);
    $('meal-scope').value = s.scope;
  }

  function save() {
    const card = $('meal-card');
    const raw = $('meals-per-day').value.trim();
    const n = Number(raw);
    const msg = !/^\d+$/.test(raw) || n < 1 || n > 5 ? '每日餐數請輸入 1 到 5 的整數' : '';
    UI.setFieldError(card, 'mealsPerDay', msg);
    if (msg) { $('meals-per-day').focus(); return; }
    const scope = $('meal-scope').value === 'all' ? 'all' : 'food';
    Store.setProfile({ mealSettings: { mealsPerDay: n, scope } });
    UI.toast('已儲存每餐預算設定', 'success');
  }

  function init() {
    $('meal-save').addEventListener('click', save);
  }

  return {
    MEAL_TYPES, MEAL_CATEGORY, SCOPE_LABELS,
    init, isValidMealType, mealLabel, getSettings, median, averageMealPrice, evaluate, compute,
    renderHome, renderSettings,
  };
})();
