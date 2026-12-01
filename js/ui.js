/**
 * ui.js
 * 職責：共用的畫面元件 —— 提示訊息（toast）、loading 遮罩、按鈕 loading、
 * 欄位錯誤顯示、對話框（modal / confirm）、同步狀態、紀錄列表項目。
 * 全程不使用 alert() / confirm()。
 */
const UI = (() => {
  let loadingCount = 0;
  const esc = Utils.escapeHtml;

  /* ---------- Toast ---------- */
  function toast(message, type = 'info', duration = 3200) {
    const box = document.getElementById('toast-container');
    if (!box) return;
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.textContent = message;
    box.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, duration);
  }

  /* ---------- Loading ---------- */
  function showLoading(text = '處理中…') {
    loadingCount += 1;
    document.getElementById('loading-text').textContent = text;
    document.getElementById('loading-overlay').hidden = false;
  }
  function hideLoading() {
    loadingCount = Math.max(0, loadingCount - 1);
    if (loadingCount === 0) document.getElementById('loading-overlay').hidden = true;
  }

  /** 將錯誤轉成給使用者看的中文訊息 */
  function errorMessage(err) {
    const code = err && err.code;
    if (!navigator.onLine || code === 'unavailable' || code === 'timeout' || code === 'auth/network-request-failed') {
      return '目前無法連線，資料已暫存於本機';
    }
    if (code === 'permission-denied') return '沒有權限執行此操作，請確認 Firestore 安全規則';
    if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
      return '尚未啟用匿名登入，請到 Firebase 主控台啟用（見 README）';
    }
    return (err && err.userMessage) || '發生錯誤，請稍後再試';
  }

  /** 按鈕進入 loading 狀態，執行完自動恢復；錯誤統一以 toast 顯示 */
  async function withButtonLoading(btn, fn, loadingText = '處理中…') {
    if (btn && btn.disabled) return undefined;
    const original = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.classList.add('is-loading');
      btn.textContent = loadingText;
    }
    try {
      return await fn();
    } catch (err) {
      console.error(err);
      toast(errorMessage(err), 'error', 4500);
      return undefined;
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.classList.remove('is-loading');
        btn.innerHTML = original;
      }
    }
  }

  /* ---------- 欄位錯誤 ---------- */
  function clearFieldErrors(root) {
    root.querySelectorAll('[data-error-for]').forEach((el) => {
      el.textContent = '';
      el.classList.remove('show');
    });
    root.querySelectorAll('[aria-invalid="true"]').forEach((el) => el.removeAttribute('aria-invalid'));
  }
  function showFieldErrors(root, errors) {
    clearFieldErrors(root);
    Object.entries(errors).forEach(([field, msg]) => setFieldError(root, field, msg));
  }
  function setFieldError(root, field, msg) {
    const el = root.querySelector(`[data-error-for="${field}"]`);
    if (el) {
      el.textContent = msg || '';
      el.classList.toggle('show', Boolean(msg));
    }
    const input = root.querySelector(`[data-field="${field}"]`);
    if (input) {
      if (msg) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  }

  /* ---------- 對話框 ---------- */
  /**
   * @param {object} opts
   * @param {string} opts.title
   * @param {string|Node} opts.body  HTML 字串或 DOM 節點
   * @param {Array<{label:string, className?:string, onClick:(close:Function)=>void}>} opts.actions
   * @param {Function} [opts.onClose]
   */
  function modal({ title, body, actions = [], onClose }) {
    const root = document.getElementById('modal-root');
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    const titleId = `modal-title-${Utils.randomId(6)}`;
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
        <div class="modal-header">
          <h2 id="${titleId}">${esc(title)}</h2>
          <button type="button" class="icon-btn modal-close" aria-label="關閉">×</button>
        </div>
        <div class="modal-body"></div>
        <div class="modal-actions"></div>
      </div>`;
    const bodyEl = backdrop.querySelector('.modal-body');
    if (typeof body === 'string') bodyEl.innerHTML = body;
    else if (body) bodyEl.appendChild(body);

    let closed = false;
    const prevFocus = document.activeElement;
    const close = () => {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      if (onClose) onClose();
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };

    const actionsEl = backdrop.querySelector('.modal-actions');
    actions.forEach((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = a.className || 'btn';
      b.textContent = a.label;
      b.addEventListener('click', () => a.onClick(close, b));
      actionsEl.appendChild(b);
    });
    backdrop.querySelector('.modal-close').addEventListener('click', close);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    document.addEventListener('keydown', onKey);
    root.appendChild(backdrop);
    const focusTarget = actionsEl.querySelector('.btn-primary') || backdrop.querySelector('.modal-close');
    focusTarget.focus();
    return { close, el: backdrop.querySelector('.modal'), body: bodyEl, actions: actionsEl };
  }

  /** 取代 window.confirm 的確認對話框，回傳 Promise<boolean> */
  function confirm({ title = '請確認', message, confirmText = '確定', cancelText = '取消' }) {
    return new Promise((resolve) => {
      let answered = false;
      const answer = (v, close) => { answered = true; close(); resolve(v); };
      modal({
        title,
        body: `<p>${esc(message).replace(/\n/g, '<br>')}</p>`,
        actions: [
          { label: cancelText, className: 'btn', onClick: (close) => answer(false, close) },
          { label: confirmText, className: 'btn btn-primary', onClick: (close) => answer(true, close) },
        ],
        onClose: () => { if (!answered) resolve(false); },
      });
    });
  }

  /** 純資訊對話框 */
  function info(title, html) {
    return modal({ title, body: html, actions: [{ label: '知道了', className: 'btn btn-primary', onClick: (close) => close() }] });
  }

  /* ---------- 同步狀態 ---------- */
  const STATUS_TEXT = {
    local: '本機模式',
    syncing: '同步中…',
    synced: '已同步',
    offline: '離線暫存',
    error: '同步失敗',
  };
  function renderSyncStatus(status, pending) {
    const el = document.getElementById('sync-status');
    if (!el) return;
    el.dataset.status = status;
    let text = STATUS_TEXT[status] || status;
    if ((status === 'offline' || status === 'error') && pending > 0) text += `（${pending} 筆待同步）`;
    el.textContent = text;
    el.title = status === 'local'
      ? '尚未設定 Firebase，資料只存在這台裝置'
      : '資料會先存在本機，連線時自動同步到雲端';
  }

  /* ---------- 紀錄列表項目（首頁、統計共用） ---------- */
  function recordItemHtml(e) {
    const c = Categories.get(e.categoryId);
    const meal = typeof MealBudget !== 'undefined' ? MealBudget.mealLabel(e.mealType) : '';
    const sub = [Utils.formatDate(e.date), c.name, meal, e.note].filter(Boolean).map(esc).join(' · ');
    const work = typeof WorkEquivalent !== 'undefined' ? WorkEquivalent.label(e.amount) : '';
    return `
      <li class="record">
        <img class="record-icon" src="${esc(c.icon)}" alt="" width="36" height="36" loading="lazy">
        <div class="record-main">
          <div class="record-title">${esc(e.itemName)}</div>
          <div class="record-sub">${sub}</div>
          ${work ? `<div class="record-work">${esc(work)}</div>` : ''}
        </div>
        <div class="record-amount">${Utils.formatMoney(e.amount)}</div>
        <div class="record-actions">
          <button type="button" class="icon-btn" data-action="edit-expense" data-id="${esc(e.id)}" aria-label="編輯 ${esc(e.itemName)}">✎</button>
          <button type="button" class="icon-btn" data-action="delete-expense" data-id="${esc(e.id)}" aria-label="刪除 ${esc(e.itemName)}">🗑</button>
        </div>
      </li>`;
  }

  return {
    toast, showLoading, hideLoading, errorMessage, withButtonLoading,
    clearFieldErrors, showFieldErrors, setFieldError,
    modal, confirm, info, renderSyncStatus, recordItemHtml,
  };
})();
