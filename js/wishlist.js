/**
 * wishlist.js
 * 職責：願望清單與冷靜期 —— 新增願望、冷靜期倒數、到期提醒、「買了 / 不買了」、首頁的「已省下」。
 *
 * 狀態流程：
 *   cooling（冷靜中，可刪除，不計入支出）
 *     └─ 時間到 dueAt → due（顯示「還要買嗎？」）
 *          ├─ 買了   → bought：建立一筆支出（source = "wish"、wishId 參照），同一願望只會建立一次
 *          └─ 不買了 → dropped：users/{uid}.savedTotal 增加 price
 * 刪除冷靜中的願望不影響任何統計。
 */
const Wishlist = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = Utils.escapeHtml;
  const COOLDOWNS = [24, 72];
  const HOUR = 3600 * 1000;
  const STATUS_LABELS = Object.freeze({ cooling: '冷靜中', due: '等你決定', bought: '買了', dropped: '不買了' });
  let cooldown = 24;
  const notified = new Set(); // 本次開啟期間已提示過到期的願望

  /* ---------- 狀態 ---------- */
  /** 冷靜期已結束但仍是 cooling 的願望改為 due；回傳本次改變的願望 */
  function tick(now = Date.now()) {
    const changed = Store.listWishes().filter((w) => w.status === 'cooling' && Number(w.dueAt) <= now);
    changed.forEach((w) => Store.updateWish(w.id, { status: 'due' }));
    // 站內提醒：網頁開著時冷靜期結束，跳出提示（沿用 Reminder 的橫幅顯示待決定的願望）
    Store.listWishes().filter((w) => w.status === 'due' && !notified.has(w.id)).forEach((w) => {
      notified.add(w.id);
      if (changed.some((c) => c.id === w.id)) UI.toast(`「${w.name}」的冷靜期結束了，還要買嗎？`, 'info', 6000);
    });
    if (Nav.getCurrent() === 'wishlist') renderLists();
    return changed;
  }

  function dueItems() { return Store.listWishes().filter((w) => w.status === 'due'); }

  function remainingText(dueAt, now = Date.now()) {
    const ms = Number(dueAt) - now;
    if (ms <= 0) return '冷靜期已結束';
    const totalMin = Math.ceil(ms / 60000);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h === 0) return `還剩 ${m} 分鐘`;
    return m ? `還剩 ${h} 小時 ${m} 分鐘` : `還剩 ${h} 小時`;
  }

  /* ---------- 新增 ---------- */
  function validate({ name, price, categoryId, cooldownHours }) {
    const errors = {};
    const n = String(name || '').trim();
    if (!n) errors.name = '請輸入品名';
    else if (Utils.charLength(n) > 30) errors.name = `品名最多 30 字（目前 ${Utils.charLength(n)} 字）`;
    if (!/^\d+$/.test(String(price)) || Number(price) <= 0) errors.price = '金額請輸入大於 0 的整數';
    else if (Number(price) > 10000000) errors.price = '金額太大了，請確認是否輸入正確';
    if (!Categories.isValid(categoryId)) errors.categoryId = '請選擇類別';
    if (!COOLDOWNS.includes(Number(cooldownHours))) errors.cooldownHours = '冷靜期請選 24 或 72 小時';
    return { valid: Object.keys(errors).length === 0, errors };
  }

  function add() {
    const form = $('wish-form');
    const data = {
      name: $('wish-name').value.trim(),
      price: $('wish-price').value.trim().replace(/,/g, ''),
      categoryId: $('wish-category').value,
      cooldownHours: cooldown,
    };
    const { valid, errors } = validate(data);
    if (!valid) {
      UI.showFieldErrors(form, errors);
      const first = form.querySelector('[aria-invalid="true"]');
      if (first) first.focus();
      return;
    }
    UI.clearFieldErrors(form);
    const now = Date.now();
    Store.addWish({
      name: data.name,
      price: Number(data.price),
      categoryId: data.categoryId,
      cooldownHours: cooldown,
      addedAt: now,
      dueAt: now + cooldown * HOUR,
      status: 'cooling',
    });
    $('wish-name').value = '';
    $('wish-price').value = '';
    UI.toast(`已加入願望清單，${cooldown} 小時後再決定要不要買`, 'success');
  }

  /* ---------- 買了 / 不買了 / 刪除 ---------- */
  async function buy(id) {
    const w = Store.getWish(id);
    if (!w || w.status !== 'due') return;
    const expense = {
      date: Utils.today(),
      amount: w.price,
      categoryId: w.categoryId,
      itemName: w.name,
      note: '願望清單',
      storeName: '',
      invoiceNumber: '',
      source: 'wish',
      mealType: '',
      paymentMethod: null,
    };
    if (!(await InvoiceDedupe.guard(expense))) return;
    Store.buyWish(id, expense); // 已有對應支出時不會重複建立
    UI.toast(`已記錄一筆支出：${w.name} ${Utils.formatMoney(w.price)}`, 'success');
  }

  function drop(id) {
    const w = Store.getWish(id);
    if (!w || w.status !== 'due') return;
    Store.dropWish(id);
    UI.toast(`已省下 ${Utils.formatMoney(w.price)}`, 'success');
  }

  async function remove(id) {
    const w = Store.getWish(id);
    if (!w || w.status !== 'cooling') return;
    const ok = await UI.confirm({ title: '刪除願望', message: `確定要刪除「${w.name}」嗎？刪除後不會計入任何統計。`, confirmText: '刪除' });
    if (!ok) return;
    Store.deleteWish(id);
    UI.toast('已刪除', 'success');
  }

  /* ---------- 畫面 ---------- */
  function savedTotal() { return Number(Store.getProfile().savedTotal) || 0; }

  function wishLine(w) {
    const c = Categories.get(w.categoryId);
    return `
      <div class="bill-line"><strong>${esc(w.name)}</strong><strong>${Utils.formatMoney(w.price)}</strong></div>
      <div class="muted small">${esc(c.name)} · 冷靜期 ${w.cooldownHours} 小時</div>`;
  }

  function renderLists() {
    const all = Store.listWishes();
    const due = all.filter((w) => w.status === 'due');
    const cooling = all.filter((w) => w.status === 'cooling').sort((a, b) => a.dueAt - b.dueAt);
    const done = all.filter((w) => w.status === 'bought' || w.status === 'dropped');
    $('wish-saved').innerHTML = `已省下 <strong>${Utils.formatMoney(savedTotal())}</strong>`;
    $('wish-due').innerHTML = due.length ? `
      <h2>還要買嗎？</h2>
      <ul class="bill-list">${due.map((w) => `
        <li class="wish-due-item">
          ${wishLine(w)}
          <p class="small">冷靜期結束了，還要買嗎？</p>
          <div class="btn-row">
            <button type="button" class="btn btn-primary" data-wish-buy="${esc(w.id)}">買了</button>
            <button type="button" class="btn" data-wish-drop="${esc(w.id)}">不買了</button>
          </div>
        </li>`).join('')}</ul>` : '';
    $('wish-due').hidden = !due.length;
    $('wish-cooling').innerHTML = `
      <h2>冷靜中 <small class="muted">${cooling.length} 項</small></h2>
      ${cooling.length ? `<ul class="bill-list">${cooling.map((w) => `
        <li>
          ${wishLine(w)}
          <div class="bill-actions">
            <span class="tag tag-notice">⏳ ${esc(remainingText(w.dueAt))}</span>
            <button type="button" class="btn btn-sm btn-text" data-wish-delete="${esc(w.id)}">刪除</button>
          </div>
        </li>`).join('')}</ul>` : '<p class="empty">目前沒有冷靜中的願望。想買東西時先加進來，給自己一點時間再決定。</p>'}`;
    $('wish-history').innerHTML = `
      <h2>已決定 <small class="muted">${done.length} 項</small></h2>
      ${done.length ? `<ul class="bill-list">${done.map((w) => `
        <li>${wishLine(w)}<div class="bill-actions"><span class="tag ${w.status === 'dropped' ? 'tag-ok' : ''}">${STATUS_LABELS[w.status]}</span></div></li>`).join('')}</ul>`
        : '<p class="empty">還沒有已決定的願望</p>'}`;
  }

  function render() {
    $('wish-category').innerHTML = Categories.all().map((c) => `<option value="${c.id}" ${c.id === ($('wish-category').value || 'shopping') ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    syncCooldownButtons();
    tick();
    renderLists();
  }

  function syncCooldownButtons() {
    document.querySelectorAll('#wish-form [data-cooldown]').forEach((b) => {
      b.setAttribute('aria-pressed', String(Number(b.dataset.cooldown) === cooldown));
    });
  }

  /** 首頁卡片 */
  function renderHome() {
    if (!$('home-wish')) return; // 首頁已不放願望清單卡片（已省下顯示在願望清單頁）
    const all = Store.listWishes();
    const cooling = all.filter((w) => w.status === 'cooling').length;
    const due = all.filter((w) => w.status === 'due').length;
    $('home-wish').innerHTML = `
      <h2>願望清單</h2>
      <p class="saved-line">已省下 <strong>${Utils.formatMoney(savedTotal())}</strong></p>
      <p class="muted small">冷靜中 ${cooling} 項${due ? `・<strong>${due} 項等你決定</strong>` : ''}</p>
      <button type="button" class="btn ${due ? 'btn-primary' : ''}" data-nav="wishlist">${due ? '查看到期的願望' : '打開願望清單'}</button>`;
  }

  function init() {
    $('wish-form').addEventListener('submit', (e) => { e.preventDefault(); add(); });
    $('wish-form').addEventListener('click', (e) => {
      const b = e.target.closest('[data-cooldown]');
      if (b) { cooldown = Number(b.dataset.cooldown); syncCooldownButtons(); }
    });
    $('wish-form').addEventListener('input', (e) => {
      if (e.target.dataset.field) UI.setFieldError($('wish-form'), e.target.dataset.field, '');
    });
    $('page-wishlist').addEventListener('click', (e) => {
      const buyBtn = e.target.closest('[data-wish-buy]');
      if (buyBtn) { buy(buyBtn.dataset.wishBuy); return; }
      const dropBtn = e.target.closest('[data-wish-drop]');
      if (dropBtn) { drop(dropBtn.dataset.wishDrop); return; }
      const delBtn = e.target.closest('[data-wish-delete]');
      if (delBtn) remove(delBtn.dataset.wishDelete);
    });
  }

  return { init, render, renderHome, tick, dueItems, remainingText, validate, STATUS_LABELS };
})();
