/**
 * home.js
 * 職責：摘要卡片。首頁只放三張：本月剩餘預算、今日摘要、快速記帳；
 * 其他卡片放在更相關的頁面，由各頁呼叫這裡的函式畫出：
 *   最近紀錄 → 記帳頁（renderRecent）、本月類別預算 → 預算頁（renderCategories）、
 *   我的成就 → 月報與成就頁（renderAchievements）、每餐可用金額 → 預算頁（MealBudget.renderHome）。
 */
const Home = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = Utils.escapeHtml;
  let bound = false;

  function bindOnce() {
    if (bound) return;
    bound = true;
    $('home-quick').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-quick-cat]');
      if (chip) Expense.prefill({ categoryId: chip.dataset.quickCat, itemName: chip.dataset.quickItem });
    });
  }

  function render() {
    bindOnce();
    const month = Utils.currentMonth();
    renderBudget(month);
    renderToday();
    renderQuick();
    MealBudget.renderHome(); // 首頁上方的每餐紅色提醒（卡片本身在預算頁）
  }

  /** 預算頁：本月類別預算 + 每餐可用金額 */
  function renderBudgetPage() {
    renderCategories(Utils.currentMonth());
    MealBudget.renderHome();
  }

  function renderBudget(month) {
    const b = Budget.getForMonth(month);
    const spent = Budget.monthTotal(month);
    if (!b) {
      $('home-budget').innerHTML = `
        <h2>本月剩餘預算 💰</h2>
        <p>還沒有設定月預算。設定每月生活費與儲蓄目標後，就能看到每天還可以花多少。</p>
        <p class="muted">本月目前已花 ${Utils.formatMoney(spent)}</p>
        <button type="button" class="btn btn-light" data-nav="settings">設定月預算</button>`;
      return;
    }
    const canSpend = Budget.spendable(b);
    const remaining = Utils.round2(canSpend - spent);
    const ratio = canSpend > 0 ? spent / canSpend : 0;
    const todayDay = Number(Utils.today().slice(8));
    const daysLeft = Utils.daysInMonth(month) - todayDay + 1;
    const perDay = remaining > 0 ? remaining / daysLeft : 0;
    // 小豬跟著花費進度走；和「月份過了多少」比較，給一句輕鬆的狀態
    const monthRatio = todayDay / Utils.daysInMonth(month);
    const mood = ratio > 1 ? '🙈 超出一點點，下半場慢慢來'
      : ratio > monthRatio + 0.1 ? '🐢 花得比日子快一點，放慢腳步'
        : '🌱 進度剛剛好，繼續保持';
    const pos = Math.min(ratio, 1) * 100;
    $('home-budget').innerHTML = `
      <h2>本月剩餘預算 💰</h2>
      <div class="big-number">${Utils.formatMoney(remaining >= 0 ? remaining : 0)}</div>
      <div class="pig-track">
        <div class="progress ${ratio > 1 ? 'over' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pos)}" aria-label="本月預算已使用 ${Math.round(ratio * 100)}%">
          <span style="width:${pos}%"></span>
        </div>
        <span class="pig" style="left:${pos}%" aria-hidden="true">🐷</span>
      </div>
      <p class="budget-mood">${mood}</p>
      <p class="muted" style="margin-top:8px">已花 ${Utils.formatMoney(spent)} / 可花費 ${Utils.formatMoney(canSpend)}（${Utils.formatPercent(ratio)}）</p>
      ${remaining >= 0
        ? `<p>本月還有 ${daysLeft} 天，平均每天可花 <strong>${Utils.formatMoney(Math.floor(perDay))}</strong></p>`
        : `<p>本月支出比可花費金額多了 ${Utils.formatMoney(-remaining)}，接下來可以先放緩非必要的支出。</p>`}`;
  }

  function renderToday() {
    const today = Utils.today();
    const list = Store.listExpenses({ start: today, end: today });
    const total = Utils.sum(list.map((e) => e.amount));
    $('home-today').innerHTML = `
      <h2>今日摘要 ☀️</h2>
      <div class="summary-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">
        <div class="summary-item"><span>今日支出</span><strong>${Utils.formatMoney(total)}</strong></div>
        <div class="summary-item"><span>筆數</span><strong>${list.length} 筆</strong></div>
      </div>
      ${list.length
        ? `<ul class="record-list" style="margin-top:8px">${list.slice(0, 5).map(UI.recordItemHtml).join('')}</ul>`
        : '<p class="empty">今天還沒有記帳，花 3 秒記一筆吧！</p>'}`;
  }

  function renderQuick() {
    // 跨類別取最常用的品項
    const all = [];
    Object.entries(Store.getAllItemFrequency()).forEach(([categoryId, doc]) => {
      if (!Categories.isValid(categoryId)) return;
      Object.entries((doc && doc.items) || {}).forEach(([name, count]) => all.push({ categoryId, name, count }));
    });
    all.sort((a, b) => b.count - a.count);
    const chips = all.slice(0, 6).map((f) => `
      <button type="button" class="chip frequent" data-quick-cat="${f.categoryId}" data-quick-item="${esc(f.name)}">
        <img src="${Categories.get(f.categoryId).icon}" alt="" width="22" height="22">${esc(f.name)}<small>${esc(Categories.get(f.categoryId).name)}</small>
      </button>`).join('');
    $('home-quick').innerHTML = `
      <h2>快速記帳 ⚡</h2>
      <button type="button" class="btn btn-primary btn-lg btn-block" data-nav="expense">＋ 記一筆</button>
      ${chips ? `<p class="muted small" style="margin:12px 0 6px">常用品項（點一下直接帶入）</p><div class="chips quick-chips">${chips}</div>` : '<p class="muted small" style="margin-top:12px">記過的品項會出現在這裡，下次一點就能帶入。</p>'}`;
  }

  function renderRecent() {
    const list = Store.listExpenses().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 5);
    $('home-recent').innerHTML = `
      <h2>最近紀錄 🧾</h2>
      ${list.length ? `<ul class="record-list">${list.map(UI.recordItemHtml).join('')}</ul>` : '<p class="empty">尚無紀錄</p>'}
      <button type="button" class="btn btn-text" data-nav="stats">查看全部統計 →</button>`;
  }

  function renderCategories(month) {
    const b = Budget.getForMonth(month);
    const spent = Budget.spentByCategory(month);
    const rows = Categories.all()
      .map((c) => ({ c, budget: Budget.categoryBudget(b, c.id), spent: spent[c.id] || 0 }))
      .filter((r) => r.spent > 0 || r.budget > 0)
      .sort((a, b2) => b2.spent - a.spent)
      .slice(0, 6);
    if (!rows.length) {
      $('home-categories').innerHTML = '<h2>本月類別預算 📦</h2><p class="empty">設定預算或開始記帳後會顯示</p>';
      return;
    }
    $('home-categories').innerHTML = `
      <h2>本月類別預算 📦</h2>
      <ul class="cat-status">${rows.map((r) => {
        const ratio = r.budget > 0 ? r.spent / r.budget : (r.spent > 0 ? 1.01 : 0);
        const meta = r.budget > 0
          ? (r.spent <= r.budget ? `剩 ${Utils.formatMoney(r.budget - r.spent)}` : `超出 ${Utils.formatMoney(r.spent - r.budget)}`)
          : `已花 ${Utils.formatMoney(r.spent)}`;
        return `<li>
          <img src="${r.c.icon}" alt="" width="28" height="28">
          <span>${r.c.name}</span>
          <span class="meta">${meta}</span>
          <div class="progress ${ratio > 1 ? 'over' : ''}"><span style="width:${Math.min(ratio, 1) * 100}%"></span></div>
        </li>`;
      }).join('')}</ul>`;
  }

  function renderAchievements(month) {
    const streak = Achievements.currentStreak();
    const next = Achievements.nextMilestone(streak);
    const { kept, total } = Achievements.keptCategories(month);
    $('home-achievements').innerHTML = `
      <h2>我的成就 🏅</h2>
      <div class="streak">
        <div class="streak-item"><span class="muted small">連續記帳</span><strong>🔥 ${streak} 天</strong>
          <span class="small muted">${next ? `再 ${next - streak} 天達成 ${next} 天里程碑` : '已達成所有里程碑！'}</span></div>
        <div class="streak-item"><span class="muted small">本月守住預算</span><strong>🛡️ ${kept} / ${total}</strong>
          <span class="small muted">個類別</span></div>
      </div>
      ${Achievements.badgesHtml()}`;
  }

  return { render, renderRecent, renderCategories, renderAchievements, renderBudgetPage };
})();
