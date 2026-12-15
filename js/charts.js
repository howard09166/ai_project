/**
 * charts.js
 * 職責：封裝 Chart.js 圓餅圖的建立與更新（統計頁、月報、分享卡片共用）。
 * 一律設定 responsive: true 與 maintainAspectRatio: false，並由外層 .chart-box 固定高度。
 */
const Charts = (() => {
  function available() { return typeof Chart !== 'undefined'; }

  /** 甜甜圈中間的文字（第一行大字、其餘小字） */
  const centerText = {
    id: 'centerText',
    afterDraw(chart, args, o) {
      if (!o || !o.lines || !o.lines.length) return;
      const { ctx, chartArea } = chart;
      const x = (chartArea.left + chartArea.right) / 2;
      const y = (chartArea.top + chartArea.bottom) / 2;
      const size = Math.max(12, Math.min(chartArea.right - chartArea.left, chartArea.bottom - chartArea.top) / 9);
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const family = getComputedStyle(document.body).fontFamily;
      const total = o.lines.length;
      o.lines.forEach((line, i) => {
        const big = i === 0;
        ctx.font = `${big ? 700 : 500} ${big ? size : size * 0.62}px ${family}`;
        ctx.fillStyle = big ? '#1f2a2e' : '#64748b';
        ctx.fillText(line, x, y + (i - (total - 1) / 2) * size * 0.95);
      });
      ctx.restore();
    },
  };

  /**
   * 在 canvas 上繪製甜甜圈圖（圓餅圖）；若該 canvas 已有圖表會先銷毀再重畫。
   * @param {HTMLCanvasElement} canvas
   * @param {{labels:string[], data:number[], colors:string[]}} dataset
   * @param {{hideAmount?:boolean, legend?:boolean, animation?:boolean, responsive?:boolean, center?:string[]}} opts
   *   center：顯示在甜甜圈中間的文字（第一行大字）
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
      type: 'doughnut',
      data: {
        labels,
        datasets: [{ data, backgroundColor: colors, borderColor: '#ffffff', borderWidth: 3, borderRadius: 6, hoverOffset: 10 }],
      },
      plugins: [centerText],
      options: {
        responsive: opts.responsive !== false,
        maintainAspectRatio: false,
        cutout: '58%',
        animation: opts.animation === false ? false : { duration: 700, animateRotate: true },
        plugins: {
          centerText: { lines: opts.center || [] },
          legend: {
            display: opts.legend !== false,
            position: 'bottom',
            labels: { boxWidth: 12, padding: 10, font: { size: 12 }, usePointStyle: true, pointStyle: 'circle' },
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
