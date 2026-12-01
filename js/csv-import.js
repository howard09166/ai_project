/**
 * csv-import.js
 * 職責：手動匯入對帳單 CSV —— 讀檔（UTF-8 / Big5）、解析欄位（日期、金額、說明）、
 * 顯示預覽讓使用者逐筆選擇類別，確認後入帳。
 *
 * 支援：有 / 無標題列、逗號 / 分號 / Tab 分隔、引號內含逗號、
 *       日期 yyyy-mm-dd、yyyy/m/d、民國年 113/1/5、金額含千分位或 NT$。
 */
const CsvImport = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = Utils.escapeHtml;
  const MAX_ROWS = 1000;
  const HEADER_ALIASES = {
    date: ['日期', '交易日期', '交易日', '記帳日', 'date', '日期時間'],
    amount: ['金額', '支出', '支出金額', '提款', '交易金額', 'amount', '消費金額'],
    desc: ['說明', '摘要', '描述', '備註', '交易說明', '明細', 'description', 'memo', '商家'],
    invoice: ['發票號碼', '發票', 'invoice'], // 選填欄位
  };
  let rows = []; // 解析後的資料

  function init() {
    $('csv-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = ''; // 允許重新選擇同一個檔案
      if (!file) return;
      UI.showLoading('解析 CSV 中…');
      try {
        await handleFile(file);
      } catch (err) {
        console.error(err);
        showError('讀取檔案時發生錯誤，請確認檔案是否為 CSV 格式');
      } finally {
        UI.hideLoading();
      }
    });
    $('csv-preview').addEventListener('change', onPreviewChange);
    $('csv-preview').addEventListener('click', (e) => {
      if (e.target.id === 'csv-confirm') confirmImport(e.target);
      if (e.target.id === 'csv-cancel') reset();
    });
  }

  function showError(msg) {
    UI.setFieldError($('csv-card'), 'csv', msg);
    if (msg) UI.toast(msg, 'warn', 4500);
  }

  function reset() {
    rows = [];
    $('csv-preview').innerHTML = '';
    showError('');
  }

  /* ---------- 讀檔與解析 ---------- */
  async function handleFile(file) {
    reset();
    if (!/\.csv$/i.test(file.name) && file.type !== 'text/csv') {
      showError('請選擇副檔名為 .csv 的檔案');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      showError('檔案太大（上限 2MB），請分批匯入');
      return;
    }
    const encoding = $('csv-encoding').value;
    let text = await Utils.readFileAsText(file, encoding);
    text = text.replace(/^﻿/, ''); // 去除 UTF-8 BOM
    if (text.includes('�')) {
      showError(encoding === 'utf-8'
        ? '檔案內容出現亂碼，可能不是 UTF-8 編碼。請把「檔案編碼」改成 Big5 再選一次檔案，或在 Excel 另存為「CSV UTF-8」。'
        : '檔案內容出現亂碼，請把「檔案編碼」改成 UTF-8 再試一次。');
      return;
    }
    const table = parseCsv(text).filter((r) => r.some((c) => c.trim() !== ''));
    if (!table.length) {
      showError('檔案是空的，沒有可以匯入的資料');
      return;
    }
    const mapping = detectColumns(table[0]);
    if (mapping.error) {
      showError(mapping.error);
      return;
    }
    const dataRows = mapping.hasHeader ? table.slice(1) : table;
    if (!dataRows.length) {
      showError('只有標題列，沒有資料列');
      return;
    }
    if (dataRows.length > MAX_ROWS) {
      showError(`一次最多匯入 ${MAX_ROWS} 筆，請分批匯入（目前 ${dataRows.length} 筆）`);
      return;
    }
    rows = dataRows.map((cells, i) => toRow(cells, mapping, i + (mapping.hasHeader ? 2 : 1)));
    markDuplicateInvoices();
    renderPreview();
  }

  /** 發票號碼已入帳（或同一檔案內重複）的列，標示為有問題並略過 */
  function markDuplicateInvoices() {
    const candidates = rows.filter((r) => !r.errors.length);
    const { rejected } = InvoiceDedupe.filterBatch(candidates);
    rejected.forEach(({ record, reason }) => {
      record.errors.push(reason);
      record.include = false;
    });
  }

  /** 解析 CSV 文字（處理引號、跳脫引號、CRLF）。自動判斷分隔符號 */
  function parseCsv(text) {
    const firstLine = text.split(/\r?\n/)[0] || '';
    const delim = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const out = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cell += '"'; i += 1; } else inQuotes = false;
        } else cell += ch;
      } else if (ch === '"') inQuotes = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i += 1;
        row.push(cell); out.push(row); row = []; cell = '';
      } else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); out.push(row); }
    return out;
  }

  function detectColumns(header) {
    const norm = header.map((h) => h.trim().toLowerCase());
    const find = (aliases) => norm.findIndex((h) => aliases.some((a) => h === a.toLowerCase() || h.includes(a.toLowerCase())));
    const idx = {
      date: find(HEADER_ALIASES.date), amount: find(HEADER_ALIASES.amount),
      desc: find(HEADER_ALIASES.desc), invoice: find(HEADER_ALIASES.invoice),
    };
    const matched = Object.values(idx).filter((v) => v >= 0).length;
    if (matched === 0) {
      // 沒有標題列：預設依序為 日期、金額、說明
      if (header.length < 2) return { error: '找不到欄位：每一列至少需要「日期、金額」兩個欄位，並以逗號分隔' };
      return { hasHeader: false, date: 0, amount: 1, desc: header.length > 2 ? 2 : -1, invoice: -1 };
    }
    const missing = [];
    if (idx.date < 0) missing.push('日期');
    if (idx.amount < 0) missing.push('金額');
    if (missing.length) return { error: `標題列中找不到「${missing.join('、')}」欄位。請確認欄位名稱為：日期、金額、說明` };
    return { hasHeader: true, ...idx };
  }

  function parseDateCell(raw) {
    const s = String(raw || '').trim().split(/[\sT]/)[0];
    const m = s.match(/^(\d{2,4})[-/.](\d{1,2})[-/.](\d{1,2})$/) || s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (!m) return null;
    let y = Number(m[1]);
    if (y < 1911) y += 1911; // 民國年
    const str = `${y}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    return Utils.isValidDateStr(str) ? str : null;
  }

  function parseAmountCell(raw) {
    let s = String(raw || '').trim().replace(/NT\$|\$|元|,|\s/gi, '');
    let negative = false;
    if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
    if (s.startsWith('-')) { negative = true; s = s.slice(1); }
    if (!/^\d+(\.\d+)?$/.test(s)) return { value: null, negative };
    return { value: Utils.round2(Number(s)), negative };
  }

  function toRow(cells, map, lineNo) {
    const dateRaw = cells[map.date] ?? '';
    const amountRaw = cells[map.amount] ?? '';
    const desc = map.desc >= 0 ? String(cells[map.desc] ?? '').trim() : '';
    const errors = [];
    const date = parseDateCell(dateRaw);
    if (!date) errors.push(`日期「${dateRaw}」無法辨識`);
    const amt = parseAmountCell(amountRaw);
    if (amt.value === null) errors.push(`金額「${amountRaw}」不是數字`);
    const itemName = Array.from(desc || '匯入項目').slice(0, 30).join('');
    const invoiceNumber = map.invoice >= 0 ? Utils.normalizeInvoice(cells[map.invoice]) : '';
    const row = {
      lineNo, date, amount: amt.value, negative: amt.negative, desc, itemName, invoiceNumber,
      note: Array.from(desc).slice(0, 100).join(''),
      categoryId: '', include: true, errors,
    };
    if (!errors.length) {
      const v = Validation.expense({
        amount: String(row.amount), date: row.date, categoryId: 'other', itemName: row.itemName, note: row.note, invoiceNumber,
      });
      Object.values(v.errors).forEach((msg) => errors.push(msg));
    }
    row.include = errors.length === 0;
    return row;
  }

  /* ---------- 預覽 ---------- */
  function categoryOptions(selected) {
    return `<option value="">請選擇類別</option>${Categories.all().map((c) => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${c.name}</option>`).join('')}`;
  }

  function renderPreview() {
    const valid = rows.filter((r) => !r.errors.length).length;
    const invalid = rows.length - valid;
    const negatives = rows.filter((r) => r.negative && !r.errors.length).length;
    $('csv-preview').innerHTML = `
      <p>共讀取 <strong>${rows.length}</strong> 筆，可匯入 <strong>${valid}</strong> 筆${invalid ? `，<span class="change-up">${invalid} 筆有問題（已自動略過）</span>` : ''}。</p>
      ${negatives ? `<p class="muted small">有 ${negatives} 筆金額為負數（通常代表支出），已自動轉為正數。</p>` : ''}
      <div class="csv-toolbar">
        <label for="csv-bulk-cat" class="label inline">勾選的項目全部設為</label>
        <select id="csv-bulk-cat" class="input input-auto">${categoryOptions('')}</select>
      </div>
      <div class="table-wrap">
        <table class="csv-table">
          <thead><tr><th>匯入</th><th>列</th><th>日期</th><th>金額</th><th>說明（品項）</th><th>類別</th></tr></thead>
          <tbody>${rows.map((r, i) => `
            <tr class="${r.errors.length ? 'invalid' : ''}">
              <td><input type="checkbox" data-row="${i}" data-role="include" ${r.include ? 'checked' : ''} ${r.errors.length ? 'disabled' : ''} aria-label="匯入第 ${r.lineNo} 列"></td>
              <td>${r.lineNo}</td>
              <td>${esc(r.date || '—')}</td>
              <td class="num">${r.amount !== null ? Utils.formatMoney(r.amount) : '—'}</td>
              <td>${esc(r.itemName)}${r.invoiceNumber ? `<div class="small muted mono">發票 ${esc(r.invoiceNumber)}</div>` : ''}${r.errors.length ? `<div class="small">⚠ ${esc(r.errors.join('；'))}</div>` : ''}</td>
              <td>${r.errors.length ? '' : `<select class="input input-sm" data-row="${i}" data-role="cat" aria-label="第 ${r.lineNo} 列類別">${categoryOptions(r.categoryId)}</select>`}</td>
            </tr>`).join('')}</tbody>
        </table>
      </div>
      <p id="csv-status" class="hint"></p>
      <div class="btn-row">
        <button type="button" id="csv-cancel" class="btn">取消</button>
        <button type="button" id="csv-confirm" class="btn btn-primary">確認匯入</button>
      </div>`;
    updateStatus();
  }

  function onPreviewChange(e) {
    const el = e.target;
    if (el.id === 'csv-bulk-cat') {
      if (!el.value) return;
      rows.forEach((r, i) => {
        if (r.include && !r.errors.length) {
          r.categoryId = el.value;
          const sel = $('csv-preview').querySelector(`select[data-row="${i}"]`);
          if (sel) sel.value = el.value;
        }
      });
    } else if (el.dataset.role === 'include') {
      rows[Number(el.dataset.row)].include = el.checked;
    } else if (el.dataset.role === 'cat') {
      rows[Number(el.dataset.row)].categoryId = el.value;
    }
    updateStatus();
  }

  function updateStatus() {
    const chosen = rows.filter((r) => r.include && !r.errors.length);
    const noCat = chosen.filter((r) => !r.categoryId).length;
    const el = $('csv-status');
    if (el) el.textContent = `已勾選 ${chosen.length} 筆${noCat ? `，其中 ${noCat} 筆尚未選擇類別` : '，都已選好類別'}`;
  }

  function confirmImport(btn) {
    const chosen = rows.filter((r) => r.include && !r.errors.length);
    if (!chosen.length) { showError('沒有勾選任何可匯入的資料'); return; }
    const noCat = chosen.filter((r) => !Categories.isValid(r.categoryId));
    if (noCat.length) {
      showError(`還有 ${noCat.length} 筆沒有選擇類別（例如第 ${noCat[0].lineNo} 列），請選擇後再匯入`);
      return;
    }
    UI.withButtonLoading(btn, async () => {
      // 入帳前再檢查一次發票重複（預覽期間可能已從其他入口記過）
      const { accepted, rejected } = InvoiceDedupe.filterBatch(chosen.map((r) => ({
        date: r.date, amount: r.amount, categoryId: r.categoryId,
        itemName: r.itemName, note: r.note, storeName: '',
        invoiceNumber: r.invoiceNumber || '', source: 'import', paymentMethod: null,
      })));
      if (accepted.length) Store.addExpenses(accepted);
      reset();
      if (rejected.length) {
        UI.info('部分資料未匯入', `<p>已匯入 ${accepted.length} 筆。另有 ${rejected.length} 筆因發票號碼重複而略過：</p>
          <ul>${rejected.map(({ record, reason }) => `<li>${esc(record.itemName)}（${esc(record.invoiceNumber)}）：${esc(reason)}</li>`).join('')}</ul>`);
      } else {
        UI.toast(`已匯入 ${accepted.length} 筆紀錄`, 'success');
      }
    }, '匯入中…');
  }

  return { init, parseCsv };
})();
