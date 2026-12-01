/**
 * utils.js
 * 職責：純工具函式（日期計算、金額 / 百分比格式化、字串處理、ID 產生、檔案下載）。
 * 不讀寫資料，也不負責任何頁面的畫面。
 */
const Utils = (() => {
  const pad = (n) => String(n).padStart(2, '0');

  /** Date 物件 → 'yyyy-mm-dd'（本地時區） */
  function toDateStr(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function today() { return toDateStr(new Date()); }
  function parseDate(str) {
    const [y, m, d] = String(str).split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function isValidDateStr(str) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(str))) return false;
    return toDateStr(parseDate(str)) === str;
  }
  function addDays(str, n) {
    const d = parseDate(str);
    d.setDate(d.getDate() + n);
    return toDateStr(d);
  }
  function monthOf(dateStr) { return String(dateStr).slice(0, 7); }
  function currentMonth() { return monthOf(today()); }
  function addMonths(month, n) {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + n, 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  }
  function daysInMonth(month) {
    const [y, m] = month.split('-').map(Number);
    return new Date(y, m, 0).getDate();
  }
  function monthRange(month) {
    return { start: `${month}-01`, end: `${month}-${pad(daysInMonth(month))}` };
  }
  /** 以週一為一週開始 */
  function weekRange(dateStr) {
    const offset = (parseDate(dateStr).getDay() + 6) % 7;
    const start = addDays(dateStr, -offset);
    return { start, end: addDays(start, 6) };
  }
  function formatMonth(month) {
    const [y, m] = month.split('-');
    return `${y} 年 ${Number(m)} 月`;
  }
  function formatDate(dateStr) {
    const [, m, d] = String(dateStr).split('-');
    return `${Number(m)}/${Number(d)}`;
  }
  function formatMoney(n) {
    const v = Number(n) || 0;
    const sign = v < 0 ? '-' : '';
    return `${sign}NT$ ${Math.abs(v).toLocaleString('zh-TW', { maximumFractionDigits: 2 })}`;
  }
  function formatPercent(ratio, digits = 0) {
    if (ratio === null || ratio === undefined || !isFinite(ratio)) return '—';
    return `${(ratio * 100).toFixed(digits)}%`;
  }
  function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }
  function sum(arr) { return arr.reduce((a, b) => a + (Number(b) || 0), 0); }
  /** 以「字」計算長度（中文、emoji 都算一個字） */
  function charLength(s) { return Array.from(String(s ?? '')).length; }
  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }
  /** 發票號碼統一格式：全形轉半形、去掉空白與連字號、轉大寫 */
  function normalizeInvoice(value) {
    return String(value ?? '')
      .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
      .replace(/[\s-]/g, '')
      .toUpperCase();
  }
  function randomId(len = 20, alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789') {
    const arr = new Uint32Array(len);
    crypto.getRandomValues(arr);
    return Array.from(arr, (x) => alphabet[x % alphabet.length]).join('');
  }
  function debounce(fn, wait = 100) {
    let t = null;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), wait);
    };
  }
  /** 為 Promise 加上逾時；逾時會丟出 code = 'timeout' 的錯誤 */
  function withTimeout(promise, ms, message = '連線逾時') {
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(message), { code: 'timeout' })), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function readFileAsText(file, encoding = 'utf-8') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('無法讀取檔案'));
      reader.readAsText(file, encoding);
    });
  }

  return {
    toDateStr, today, parseDate, isValidDateStr, addDays, monthOf, currentMonth, addMonths,
    daysInMonth, monthRange, weekRange, formatMonth, formatDate, formatMoney, formatPercent,
    round2, sum, charLength, escapeHtml, normalizeInvoice, randomId, debounce, withTimeout, downloadBlob, readFileAsText,
  };
})();
