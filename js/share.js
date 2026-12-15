/**
 * share.js
 * 職責：成就感的「分享層」—— 產生月報卡片（圓餅圖、摘要、徽章），
 * 以 html2canvas 轉成 PNG 下載，或在支援的裝置上用 Web Share API 分享。
 * 卡片「不顯示任何金額」，只顯示比例與進步幅度，保護隱私。
 */
const Share = (() => {
  const esc = Utils.escapeHtml;

  function pct(r) { return `${Math.round(Math.abs(r) * 100)}%`; }

  /** 卡片上的重點（只有比例與天數，不含任何金額） */
  function summaryLines(r) {
    const lines = [];
    if (r.budget && r.spendable > 0) lines.push({ emoji: '📊', text: `用了可花費金額的 ${Utils.formatPercent(r.total / r.spendable)}` });
    if (r.budget) lines.push({ emoji: '🛡️', text: `${r.keptRows.length} / ${r.budgetedCount} 個類別守住預算` });
    if (r.improvements[0]) {
      lines.push({ emoji: '🚀', text: `進步最多：${Report.improvementText(r.improvements[0])}` });
    } else if (r.goodThings[0]) {
      lines.push({ emoji: '👍', text: r.goodThings[0] });
    }
    const top = Object.entries(r.byCat).sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (top.length && r.total > 0) {
      lines.push({ emoji: '🍩', text: `前三大：${top.map(([id, v]) => `${Categories.get(id).name} ${Utils.formatPercent(v / r.total)}`).join('、')}` });
    }
    lines.push({ emoji: '🗓️', text: `本月記帳 ${r.recordDays} 天` });
    return lines;
  }

  const CONFETTI = [
    ['8%', '6%', '#f59e0b'], ['86%', '4%', '#ec4899'], ['18%', '30%', '#3b82f6'], ['92%', '26%', '#10b981'],
    ['4%', '52%', '#a855f7'], ['94%', '58%', '#f43f5e'], ['10%', '84%', '#14b8a6'], ['88%', '88%', '#f2a541'],
  ];

  function buildCard(r) {
    const card = document.createElement('div');
    card.className = 'share-card';
    card.id = 'share-card';
    const title = Report.monthTitle(r);
    card.innerHTML = `
      ${CONFETTI.map(([x, y, c], i) => `<span class="confetti ${i % 2 ? 'is-round' : ''}" style="left:${x};top:${y};background:${c}" aria-hidden="true"></span>`).join('')}
      <div class="share-top">
        <span class="share-logo" aria-hidden="true">📒</span>
        <div>
          <div class="share-kicker">大學生記帳本</div>
          <h3>${Utils.formatMonth(r.month)} 記帳戰報</h3>
        </div>
      </div>
      <div class="share-title">${title.emoji} 本月稱號：<strong>${esc(title.text)}</strong></div>
      <div class="share-chart"><canvas width="440" height="440" aria-hidden="true"></canvas></div>
      <div class="share-stats">${summaryLines(r).map((l) => `<div class="share-stat"><span aria-hidden="true">${l.emoji}</span><span>${esc(l.text)}</span></div>`).join('')}</div>
      <div class="share-badges-title">🏅 已獲得的徽章</div>
      ${Achievements.badgesHtml({ onlyUnlocked: true })}
      <div class="share-foot">✨ 卡片不含任何金額，放心分享 ✨</div>`;
    return card;
  }

  /** 把卡片上的圖表 canvas 轉為 <img>，讓 html2canvas 擷取更穩定 */
  function drawChart(card, r) {
    const canvas = card.querySelector('canvas');
    const chart = Charts.pie(canvas, Charts.fromCategoryTotals(r.byCat), {
      hideAmount: true, legend: false, animation: false, responsive: false,
      center: [`${Number(r.month.slice(5))} 月`, '支出比例'],
    });
    const holder = card.querySelector('.share-chart');
    if (!chart) {
      holder.innerHTML = '<p class="empty small">（圖表需要網路才能顯示）</p>';
      return;
    }
    const img = new Image();
    img.alt = '各類別支出佔比圓餅圖';
    img.src = chart.toBase64Image('image/png', 1);
    chart.destroy();
    holder.innerHTML = '';
    holder.appendChild(img);
  }

  async function toBlob(card) {
    if (typeof html2canvas === 'undefined') {
      throw Object.assign(new Error('html2canvas missing'), { userMessage: '圖片產生元件載入失敗，請確認網路連線後重新整理' });
    }
    const canvas = await html2canvas(card, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
    return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'));
  }

  function open(month) {
    const r = Report.compute(month);
    if (!r.expenseCount) {
      UI.toast('這個月份沒有紀錄，無法產生卡片', 'warn');
      return;
    }
    const card = buildCard(r);
    const wrap = document.createElement('div');
    wrap.appendChild(card);
    const filename = `記帳月報-${month}.png`;
    const canShareFiles = typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
      && typeof File === 'function' && navigator.canShare({ files: [new File([''], 'test.png', { type: 'image/png' })] });

    const actions = [
      { label: '關閉', className: 'btn', onClick: (close) => close() },
      {
        label: '下載圖片',
        className: 'btn btn-primary',
        onClick: (close, btn) => UI.withButtonLoading(btn, async () => {
          Utils.downloadBlob(await toBlob(card), filename);
          UI.toast('圖片已下載', 'success');
        }, '產生中…'),
      },
    ];
    if (canShareFiles) {
      actions.splice(1, 0, {
        label: '分享',
        className: 'btn',
        onClick: (close, btn) => UI.withButtonLoading(btn, async () => {
          const file = new File([await toBlob(card)], filename, { type: 'image/png' });
          try {
            await navigator.share({ files: [file], title: '我的記帳月報', text: `${Utils.formatMonth(month)} 記帳月報` });
          } catch (err) {
            if (err && err.name !== 'AbortError') throw err; // 使用者取消分享不算錯誤
          }
        }, '準備中…'),
      });
    }
    UI.modal({ title: '分享月報卡片', body: wrap, actions });
    drawChart(card, r);
  }

  return { open };
})();
