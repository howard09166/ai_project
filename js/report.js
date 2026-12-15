/**
 * report.js
 * 職責：月底報告 —— 圓餅圖、預算 / 實際比較、超支分析、下月提醒（規則產生），
 * 以及成就感的「比較層」：與上月比較、列出做得好的類別（至少一項）。
 * 語氣保持中立：超支時說「下次可以怎麼做」，不使用紅字或扣分式文字。
 *
 * 注意：compute() 的圓餅圖與超支分析只使用該月的支出紀錄與預算，
 * 「已省下」（願望清單）與「剩餘餐費」（每餐預算）都不納入計算，只在最後以獨立區塊顯示。
 */
const Report = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = Utils.escapeHtml;
  let selectedMonth = null;

  function init() {
    $('report-month').addEventListener('change', (e) => {
      selectedMonth = e.target.value;
      renderContent();
    });
    $('report-share').addEventListener('click', () => {
      if (selectedMonth) Share.open(selectedMonth);
    });
  }

  /** 可選擇的已結束月份：最近 12 個月 + 更早但有資料的月份（新到舊） */
  function availableMonths() {
    const last = Utils.addMonths(Utils.currentMonth(), -1);
    const set = new Set();
    for (let i = 0; i < 12; i += 1) set.add(Utils.addMonths(last, -i));
    Store.listExpenses().forEach((e) => {
      const m = Utils.monthOf(e.date);
      if (m <= last) set.add(m);
    });
    return [...set].sort().reverse();
  }

  /* ---------- 計算（分享卡片也會使用） ---------- */
  function compute(month) {
    const budget = Budget.getForMonth(month);
    const spendable = Budget.spendable(budget);
    const byCat = Budget.spentByCategory(month);
    const prevMonth = Utils.addMonths(month, -1);
    const prevByCat = Budget.spentByCategory(prevMonth);
    const expenses = Store.listExpenses(Utils.monthRange(month));
    const total = Utils.round2(Utils.sum(Object.values(byCat)));
    const prevTotal = Utils.round2(Utils.sum(Object.values(prevByCat)));
    const recordDays = new Set(expenses.map((e) => e.date)).size;

    const rows = Categories.all().map((c) => {
      const b = Budget.categoryBudget(budget, c.id);
      const a = byCat[c.id] || 0;
      return { cat: c, budget: b, actual: a, diff: Utils.round2(b - a), rate: b > 0 ? a / b : null };
    });

    const over = budget
      ? rows.filter((r) => r.actual > r.budget)
        .map((r) => ({ ...r, overPct: r.budget > 0 ? (r.actual - r.budget) / r.budget : null }))
        .sort((x, y) => (y.overPct ?? -1) - (x.overPct ?? -1) || (y.actual - x.actual))
      : [];
    const keptRows = budget ? rows.filter((r) => r.budget > 0 && r.actual <= r.budget) : [];
    const budgetedCount = rows.filter((r) => r.budget > 0).length;

    const comparisons = Categories.all()
      .map((c) => {
        const cur = byCat[c.id] || 0;
        const prev = prevByCat[c.id] || 0;
        return { cat: c, cur, prev, change: prev > 0 ? (cur - prev) / prev : null };
      })
      .filter((x) => x.cur > 0 || x.prev > 0);
    // 進步最多：依「少花的金額」排序（避免金額很小的類別因百分比大而排在前面）
    const improvements = comparisons
      .filter((x) => x.change !== null && x.change < -0.005)
      .sort((x, y) => (y.prev - y.cur) - (x.prev - x.cur));

    // 品項統計（下月提醒用）
    const itemsByCat = {};
    expenses.forEach((e) => {
      const m = (itemsByCat[e.categoryId] = itemsByCat[e.categoryId] || {});
      m[e.itemName] = m[e.itemName] || { amount: 0, count: 0 };
      m[e.itemName].amount += e.amount;
      m[e.itemName].count += 1;
    });

    const result = {
      month, prevMonth, budget, spendable, byCat, prevByCat, total, prevTotal, recordDays,
      expenseCount: expenses.length, rows, over, keptRows, budgetedCount, comparisons, improvements, itemsByCat,
    };
    result.goodThings = buildGoodThings(result);
    result.tip = buildTip(result);
    return result;
  }

  /** 本月稱號：只用正向、中性的說法（顯示在月報與分享卡片） */
  function monthTitle(r) {
    if (r.budget && r.budgetedCount && r.keptRows.length / r.budgetedCount >= 0.8) return { emoji: '🛡️', text: '預算守門員' };
    if (r.improvements && r.improvements.length) return { emoji: '🚀', text: '進步之星' };
    if (r.recordDays >= 25) return { emoji: '🔥', text: '記帳達人' };
    return { emoji: '🌱', text: '認真記帳的你' };
  }

  function pct(r) { return `${Math.round(Math.abs(r) * 100)}%`; }

  function improvementText(x) {
    return x.cur === 0 ? `${x.cat.name}這個月完全沒有花費（上月有）` : `${x.cat.name}比上月少 ${pct(x.change)}`;
  }

  /** 做得好的地方：保證至少一項 */
  function buildGoodThings(r) {
    const good = [];
    if (r.prevTotal > 0 && r.total > 0 && r.total < r.prevTotal) {
      good.push(`整體支出比上月少 ${pct((r.total - r.prevTotal) / r.prevTotal)}`);
    }
    r.improvements.slice(0, 3).forEach((x) => good.push(improvementText(x)));
    if (good.length < 2 && r.keptRows.length) {
      r.keptRows
        .filter((x) => x.actual > 0)
        .sort((a, b) => (a.rate ?? 0) - (b.rate ?? 0))
        .slice(0, 2)
        .forEach((x) => good.push(`${x.cat.name}守住了預算（只用了 ${Utils.formatPercent(x.rate)}）`));
    }
    if (r.budget && r.keptRows.length && good.length < 3) {
      good.push(`共有 ${r.keptRows.length} 個類別守住預算`);
    }
    if (!good.length && r.recordDays > 0) good.push(`這個月有 ${r.recordDays} 天記帳，持續記錄就是掌握花費的第一步`);
    if (!good.length) good.push('願意打開月報回顧，就是理財的好開始');
    return good;
  }

  /** 下月提醒：針對超支比例最高的類別，以規則產生一個具體建議 */
  function buildTip(r) {
    if (!r.budget) return '這個月份沒有設定預算，到「設定」填好生活費與分配比例後，下個月就能看到完整的比較與建議。';
    if (!r.expenseCount) return '這個月沒有記帳紀錄，下個月試著每天花 3 秒記一筆，月報就會更有參考價值。';
    // 超支最多 = 超出金額最多的類別
    const target = [...r.over].sort((a, b) => (b.actual - b.budget) - (a.actual - a.budget))[0];
    if (!target) {
      const saved = Utils.round2(r.spendable - r.total);
      return saved > 0
        ? `所有類別都在預算內！下月可以試著把省下來的 ${Utils.formatMoney(saved)} 轉入儲蓄，或提高儲蓄目標一點點。`
        : '所有類別都在預算內，下月繼續保持目前的節奏就很好。';
    }
    const name = target.cat.name;
    const items = Object.entries(r.itemsByCat[target.cat.id] || {}).sort((a, b) => b[1].amount - a[1].amount);
    const topItem = items[0];
    let itemHint = '';
    if (topItem) {
      itemHint = topItem[1].count >= 4
        ? `這個月花最多的是「${topItem[0]}」（${topItem[1].count} 次），可以從這一項開始，例如每週少一次。`
        : `這個月花最多的是「${topItem[0]}」，下次購買前可以先放進願望清單，隔幾天再決定要不要買。`;
    }
    if (target.overPct === null) {
      return `「${name}」這個月沒有編列預算。下月可以到設定頁分配一些比例給它（例如 ${Math.max(1, Math.round(target.actual / Math.max(r.spendable, 1) * 100))}%），預算會更貼近實際。${itemHint}`;
    }
    const needCut = (target.actual - target.budget) / target.actual;
    const cut = Math.min(30, Math.max(5, Math.ceil((needCut * 100) / 5) * 5));
    let text = `下月可以試著把「${name}」的花費減少約 ${cut}%，就${needCut * 100 > cut ? '更接近' : '能回到'}預算內。${itemHint}`;
    if (needCut * 100 > 30) text += '如果這是必要支出，也可以到設定頁把它的分配比例調高一些，讓預算更貼近實際。';
    return text;
  }

  /* ---------- 畫面 ---------- */
  function render(reason) {
    Home.renderAchievements(Utils.currentMonth()); // 月報頁上方顯示成就
    const months = availableMonths();
    if (!selectedMonth || !months.includes(selectedMonth)) selectedMonth = months[0];
    $('report-month').innerHTML = months.map((m) => `<option value="${m}" ${m === selectedMonth ? 'selected' : ''}>${Utils.formatMonth(m)}</option>`).join('');
    if (reason === 'data' || reason === 'nav' || !reason) renderContent();
  }

  function renderContent() {
    const r = compute(selectedMonth);
    const box = $('report-content');
    if (!r.expenseCount) {
      box.innerHTML = `<article class="card"><p class="empty">${Utils.formatMonth(r.month)}沒有記帳紀錄。<br>可以到「設定」載入示範資料看看月報的樣子。</p></article>`;
      return;
    }
    const kept = r.keptRows.length;
    const title = monthTitle(r);
    box.innerHTML = `
      <div class="grid grid-2">
        <article class="card span-2 report-hero">
          <div class="report-hero-head">
            <span class="report-hero-emoji" aria-hidden="true">${title.emoji}</span>
            <div>
              <h2>${Utils.formatMonth(r.month)} 月報</h2>
              <p class="title-badge">本月稱號：${esc(title.text)}</p>
            </div>
          </div>
          <div class="summary-grid fun-stats">
            <div class="summary-item"><span>💸 總支出</span><strong>${Utils.formatMoney(r.total)}</strong></div>
            <div class="summary-item"><span>👛 可花費金額</span><strong>${r.budget ? Utils.formatMoney(r.spendable) : '未設定'}</strong></div>
            <div class="summary-item"><span>📈 預算使用率</span><strong>${r.budget && r.spendable ? Utils.formatPercent(r.total / r.spendable) : '—'}</strong></div>
            <div class="summary-item"><span>🛡️ 守住預算的類別</span><strong>${r.budget ? `${kept} / ${r.budgetedCount}` : '—'}</strong></div>
          </div>
        </article>

        <article class="card">
          <h2>各類別佔比 🍩</h2>
          <div class="chart-box"><canvas id="report-chart" role="img" aria-label="${Utils.formatMonth(r.month)}各類別支出佔比"></canvas></div>
        </article>

        <article class="card">
          <h2>做得好的地方 🌟</h2>
          <ul class="good-list">${r.goodThings.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>
          <h3 style="margin-top:16px">與上月（${Utils.formatMonth(r.prevMonth)}）比較</h3>
          ${comparisonHtml(r)}
        </article>

        <article class="card span-2">
          <h2>預算與實際比較 📊</h2>
          ${r.budget ? tableHtml(r) : '<p class="muted">這個月份沒有設定預算，因此只顯示實際支出。</p>'}
        </article>

        <article class="card">
          <h2>超支分析 🔍</h2>
          ${overHtml(r)}
        </article>

        <article class="card">
          <h2>下月提醒</h2>
          <div class="tip-box">💡 ${esc(r.tip)}</div>
        </article>

        ${extrasHtml()}
      </div>`;
    Charts.pie(document.getElementById('report-chart'), Charts.fromCategoryTotals(r.byCat), {
      center: [`${Number(r.month.slice(5))} 月`, `${r.recordDays} 天記帳`],
    });
  }

  /** 獨立區塊：願望清單「已省下」累計（不納入上方任何計算） */
  function extrasHtml() {
    const saved = Number(Store.getProfile().savedTotal) || 0;
    if (!saved) return '';
    return `
        <article class="card span-2">
          <h2>其他紀錄 <small class="muted">不納入上方的預算比較與超支分析</small></h2>
          <p>願望清單累計已省下 <strong>${Utils.formatMoney(saved)}</strong>（所有月份合計）</p>
        </article>`;
  }

  function comparisonHtml(r) {
    if (r.prevTotal <= 0) return '<p class="muted small">上個月沒有紀錄，下個月就能看到比較囉。</p>';
    const list = [...r.comparisons].sort((a, b) => (a.change ?? 99) - (b.change ?? 99));
    return `<ul class="change-list">${list.map((x) => {
      let cls = 'muted';
      let text = '持平';
      if (x.change === null) text = '本月新增';
      else if (x.change < -0.005) { cls = 'change-down'; text = `↓ ${pct(x.change)}`; }
      else if (x.change > 0.005) { cls = 'change-up'; text = `↑ ${pct(x.change)}`; }
      return `<li><span>${x.cat.name}</span><span class="${cls}">${text}</span></li>`;
    }).join('')}</ul>`;
  }

  function tableHtml(r) {
    const rows = r.rows.filter((x) => x.budget > 0 || x.actual > 0);
    return `
      <div class="table-wrap">
        <table class="budget-table">
          <thead><tr><th>類別</th><th>預算</th><th>實際</th><th>差額</th><th>達成率</th></tr></thead>
          <tbody>${rows.map((x) => {
            const within = x.actual <= x.budget;
            const diffText = within ? `剩 ${Utils.formatMoney(x.diff)}` : `多 ${Utils.formatMoney(-x.diff)}`;
            return `<tr>
              <td><span class="color-dot" style="background:${x.cat.color}"></span>${x.cat.name}</td>
              <td>${Utils.formatMoney(x.budget)}</td>
              <td>${Utils.formatMoney(x.actual)}</td>
              <td>${diffText}</td>
              <td><span class="tag ${within ? 'tag-ok' : 'tag-notice'}">${x.rate === null ? '未編列' : Utils.formatPercent(x.rate)}</span></td>
            </tr>`;
          }).join('')}</tbody>
        </table>
      </div>
      <p class="muted small" style="margin-top:8px">達成率 = 實際 ÷ 預算；100% 以內代表守住預算。</p>`;
  }

  function overHtml(r) {
    if (!r.budget) return '<p class="muted">沒有預算可以比較。</p>';
    if (!r.over.length) return '<p>🎉 這個月所有類別都在預算內，做得很好！</p>';
    return `<ul class="bullet-list">${r.over.map((x) => (x.overPct === null
      ? `<li>「${x.cat.name}」未編列預算，本月花了 ${Utils.formatMoney(x.actual)}</li>`
      : `<li>「${x.cat.name}」超出預算 ${pct(x.overPct)}（多 ${Utils.formatMoney(x.actual - x.budget)}）</li>`)).join('')}</ul>
      <p class="muted small">超出一點很正常，下月提醒裡有一個可以馬上試試的小調整。</p>`;
  }

  return { init, render, compute, availableMonths, improvementText, monthTitle };
})();
