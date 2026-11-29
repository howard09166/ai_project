/**
 * charts.js
 * 職責：封裝 Chart.js 圓餅圖的建立與更新（統計頁、月報、分享卡片共用）。
 * 一律設定 responsive: true 與 maintainAspectRatio: false，並由外層 .chart-box 固定高度。
 */
const Charts = (() => {
  function available() { return typeof Chart !== 'undefined'; }

  /**
   * 在 canvas 上繪製圓餅圖；若該 canvas 已有圖表會先銷毀再重畫。
   * @param {HTMLCanvasElement} canvas
   * @param {{labels:string[], data:number[], colors:string[]}} dataset
   * @param {{hideAmount?:boolean, legend?:boolean, animation?:boolean, responsive?:boolean}} opts
   */
  function pie(canvas, { labels, data, colors }, opts = {}) {
    if (!canvas) return null;
    if (!available()) {
      const box = canvas.parentElement;
      if (box && !box.querySelector('.chart-fallback')) {
        const p = document.createElement('p');
        p.className = 'empty chart-fallback';
        p.textContent = '圖表元件載入失敗（需要網路連線才能顯示圓餅圖）';
        box.appendChild(p);
      }
      return null;
    }
    const existing = Chart.getChart(canvas);
    if (existing) existing.destroy();

    return new Chart(canvas, {
      type: 'pie',
      data: {
        labels,
        datasets: [{ data, backgroundColor: colors, borderColor: '#ffffff', borderWidth: 2 }],
      },
      options: {
        responsive: opts.responsive !== false,
        maintainAspectRatio: false,
        animation: opts.animation === false ? false : { duration: 400 },
        plugins: {
          legend: {
            display: opts.legend !== false,
            position: 'bottom',
            labels: { boxWidth: 12, padding: 10, font: { size: 12 } },
            // Chart.js 預設即支援點擊圖例隱藏 / 顯示該類別
          },
          tooltip: {
            callbacks: {
              label(ctx) {
                const values = ctx.dataset.data;
                const total = values.reduce((a, b) => a + b, 0) || 1;
                const pct = Utils.formatPercent(ctx.parsed / total, 1);
                return opts.hideAmount ? `${ctx.label}：${pct}` : `${ctx.label}：${pct}（${Utils.formatMoney(ctx.parsed)}）`;
              },
            },
          },
        },
      },
    });
  }

  /** 由 { categoryId: 金額 } 產生圓餅圖資料（只保留大於 0 的類別，依金額排序） */
  function fromCategoryTotals(totals) {
    const rows = Categories.all()
      .map((c) => ({ c, v: Utils.round2(totals[c.id] || 0) }))
      .filter((r) => r.v > 0)
      .sort((a, b) => b.v - a.v);
    return {
      labels: rows.map((r) => r.c.name),
      data: rows.map((r) => r.v),
      colors: rows.map((r) => r.c.color),
    };
  }

  return { available, pie, fromCategoryTotals };
})();
