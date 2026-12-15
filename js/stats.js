/**
 * stats.js
 * 職責：統計頁 —— 期間篩選（本週 / 本月 / 自訂）、各類別金額與佔比、
 * 品項排行榜 Top 5、類別明細展開、Chart.js 圓餅圖。
 */
const Stats = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = Utils.escapeHtml;
  let period = 'month';
  let custom = null;            // { start, end }
  const expanded = new Set();   // 已展開明細的類別

  function init() {
    document.querySelectorAll('#page-stats [data-period]').forEach((btn) => {
      btn.addEventListener('click', () => {
        period = btn.dataset.period;
        $('stats-custom').hidden = period !== 'custom';
        if (period === 'custom') {
          const m = Utils.monthRange(Utils.currentMonth());
          if (!$('stats-start').value) $('stats-start').value = m.start;
          if (!$('stats-end').value) $('stats-end').value = Utils.today();
          if (!custom) return syncButtons(); // 等使用者按「套用」
        }
        render();
      });
    });
    $('stats-apply').addEventListener('click', applyCustom);
    $('stats-categories').addEventListener('click', (e) => {
      const head = e.target.closest('[data-toggle-cat]');
      if (!head) return;
      const id = head.dataset.toggleCat;
      if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
      const open = expanded.has(id);
      head.setAttribute('aria-expanded', String(open));
      document.getElementById(`stat-detail-${id}`).hidden = !open;
    });
  }

  function applyCustom() {
    const start = $('stats-start').value;
    const end = $('stats-end').value;
    const root = $('page-stats');
    let msg = '';
    if (!Utils.isValidDateStr(start) || !Utils.isValidDateStr(end)) msg = '請選擇開始與結束日期';
    else if (start > end) msg = '開始日期不可晚於結束日期';
    UI.setFieldError(root, 'range', msg);
    if (msg) return;
    custom = { start, end };
    render();
  }

  function getRange() {
    if (period === 'week') return Utils.weekRange(Utils.today());
    if (period === 'custom' && custom) return custom;
    return Utils.monthRange(Utils.currentMonth());
  }

  function syncButtons() {
    document.querySelectorAll('#page-stats [data-period]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.period === period));
    });
  }

  function render() {
    syncButtons();
    const { start, end } = getRange();
    const list = Store.listExpenses({ start, end });
    const total = Utils.round2(Utils.sum(list.map((e) => e.amount)));
    const label = period === 'week' ? '本週' : period === 'custom' && custom ? '自訂期間' : '本月';
    $('stats-range-label').textContent = `${label}：${start} ～ ${end}`;
    $('stats-summary').textContent = list.length
      ? `共 ${list.length} 筆，總支出 ${Utils.formatMoney(total)}`
      : '';

    // 依類別彙總
    const byCat = {};
    list.forEach((e) => {
      if (!byCat[e.categoryId]) byCat[e.categoryId] = { total: 0, records: [] };
      byCat[e.categoryId].total = Utils.round2(byCat[e.categoryId].total + e.amount);
      byCat[e.categoryId].records.push(e);
    });

    renderChart(byCat, list.length === 0);
    renderTopItems(list, total);
    renderCategories(byCat, total);
    renderInvoices();
  }

  /** 已入帳發票：列出所有含發票號碼的紀錄與來源標籤 */
  function renderInvoices() {
    const list = Store.listExpenses().filter((e) => e.invoiceNumber);
    if (!list.length) {
      $('stats-invoices').innerHTML = '<p class="empty">還沒有含發票號碼的紀錄。記帳時填寫「發票號碼」或使用「掃描發票」後會列在這裡。</p>';
      return;
    }
    $('stats-invoices').innerHTML = `
      <p class="muted small">共 ${list.length} 張發票，同一個發票號碼只能入帳一次。</p>
      <ul class="invoice-list">${list.map((e) => `
        <li>
          <div class="invoice-line">
            <span class="mono invoice-no">${esc(e.invoiceNumber)}</span>
            <span class="source-tag source-${esc(e.source || 'manual')}">${esc(InvoiceDedupe.sourceLabel(e.source))}</span>
          </div>
          <div class="invoice-line">
            <span class="muted small">${esc([e.date, e.itemName, e.storeName].filter(Boolean).join(' · '))}</span>
            <strong>${Utils.formatMoney(e.amount)}</strong>
          </div>
        </li>`).join('')}</ul>`;
  }

  function renderChart(byCat, empty) {
    const canvas = $('stats-chart');
    $('stats-chart-empty').hidden = !empty;
    canvas.parentElement.hidden = empty;
    if (empty) return;
    const totals = {};
    Object.entries(byCat).forEach(([id, v]) => { totals[id] = v.total; });
    const sum = Utils.round2(Object.values(totals).reduce((a, b) => a + b, 0));
    Charts.pie(canvas, Charts.fromCategoryTotals(totals), { center: [Utils.formatMoney(sum), '總支出'] });
  }

  function renderTopItems(list, total) {
    const map = new Map();
    list.forEach((e) => {
      const k = `${e.categoryId}|${e.itemName}`;
      const cur = map.get(k) || { categoryId: e.categoryId, itemName: e.itemName, amount: 0, count: 0 };
      cur.amount = Utils.round2(cur.amount + e.amount);
      cur.count += 1;
      map.set(k, cur);
    });
    const top = [...map.values()].sort((a, b) => b.amount - a.amount || b.count - a.count).slice(0, 5);
    $('stats-top-items').innerHTML = top.length
      ? top.map((t) => `
        <li>
          <div>
            <div><strong>${esc(t.itemName)}</strong></div>
            <div class="muted small">${esc(Categories.get(t.categoryId).name)} · ${t.count} 次</div>
          </div>
          <div style="text-align:right"><strong>${Utils.formatMoney(t.amount)}</strong>
            <div class="muted small">${Utils.formatPercent(total ? t.amount / total : 0, 1)}</div></div>
        </li>`).join('')
      : '<li class="empty" style="display:block">這段期間沒有紀錄</li>';
  }

  function renderCategories(byCat, total) {
    const rows = Categories.all()
      .filter((c) => byCat[c.id])
      .sort((a, b) => byCat[b.id].total - byCat[a.id].total);
    if (!rows.length) {
      $('stats-categories').innerHTML = '<p class="empty">這段期間沒有紀錄，去記一筆吧！</p>';
      return;
    }
    $('stats-categories').innerHTML = rows.map((c) => {
      const v = byCat[c.id];
      const ratio = total ? v.total / total : 0;
      const open = expanded.has(c.id);
      return `
        <div class="stat-cat">
          <button type="button" class="stat-cat-head" data-toggle-cat="${c.id}" aria-expanded="${open}" aria-controls="stat-detail-${c.id}">
            <img src="${c.icon}" alt="" width="32" height="32">
            <span><span class="color-dot" style="background:${c.color}"></span><strong>${c.name}</strong>
              <span class="muted small">${v.records.length} 筆</span></span>
            <span><strong>${Utils.formatMoney(v.total)}</strong> <span class="muted small">${Utils.formatPercent(ratio, 1)}</span></span>
            <span class="chev" aria-hidden="true">›</span>
            <span class="progress"><span style="width:${ratio * 100}%;background:${c.color}"></span></span>
          </button>
          <div id="stat-detail-${c.id}" class="stat-cat-detail" ${open ? '' : 'hidden'}>
            <ul class="record-list">${v.records.map(UI.recordItemHtml).join('')}</ul>
          </div>
        </div>`;
    }).join('');
  }

  return { init, render };
})();
