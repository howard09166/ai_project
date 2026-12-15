/**
 * layout.js
 * 職責：讓介面更精簡的版面控制（不改任何功能）——
 *   - 電腦版側欄可收起成只有圖示的窄欄（記住使用者的選擇）
 *   - 手機版底部只留主要頁面，其他頁面放在「更多」抽屜
 *   - 設定頁的卡片可以收合，預設只展開「月預算設定」（記住每張卡片的狀態）
 *   - 側欄的頁面可以用滑鼠拖曳調整順序（鍵盤：Alt + ↑ / ↓）；手機底部顯示排在最前面的 4 個
 */
const Layout = (() => {
  const $ = (id) => document.getElementById(id);
  const KEY_NAV = 'sbk:navCollapsed';
  const KEY_CARDS = 'sbk:collapsedCards';
  const KEY_ORDER = 'sbk:navOrder';
  const PRIMARY_COUNT = 4; // 手機底部導覽列顯示的頁面數（其餘放在「更多」）
  let defaultOrder = [];
  let dragging = null;
  const DEFAULT_OPEN = ['budget-card'];
  let cardState = {};

  function load(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch (err) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* 忽略 */ }
  }
  const isDesktop = () => window.matchMedia('(min-width: 768px)').matches;

  /* ---------- 電腦版：收起側欄 ---------- */
  function setCollapsed(on) {
    document.body.classList.toggle('nav-collapsed', on);
    const btn = $('nav-collapse');
    btn.textContent = on ? '»' : '«';
    btn.setAttribute('aria-expanded', String(!on));
    btn.setAttribute('aria-label', on ? '展開側欄' : '收起側欄');
    btn.title = on ? '展開側欄' : '收起側欄';
    save(KEY_NAV, on);
  }

  /* ---------- 手機版：「更多」抽屜 ---------- */
  function setDrawer(open) {
    document.body.classList.toggle('drawer-open', open);
    $('nav-backdrop').hidden = !open;
    $('nav-more').setAttribute('aria-expanded', String(open));
    $('nav-more').querySelector('.nav-label').textContent = open ? '收起' : '更多';
  }

  /* ---------- 側欄順序：拖曳調整 ---------- */
  const navItems = () => [...$('app-nav').querySelectorAll('.nav-item[data-nav]')];
  const currentOrder = () => navItems().map((b) => b.dataset.nav);

  function applyOrder(order) {
    const nav = $('app-nav');
    const anchor = nav.querySelector('.nav-foot');
    const byKey = new Map(navItems().map((b) => [b.dataset.nav, b]));
    // 已知的依儲存順序排；新加入的頁面（舊的儲存順序裡沒有）放在原本的位置之後
    const keys = [...order.filter((k) => byKey.has(k)), ...defaultOrder.filter((k) => !order.includes(k))];
    keys.forEach((k) => nav.insertBefore(byKey.get(k), anchor));
    navItems().forEach((b, i) => b.classList.toggle('nav-secondary', i >= PRIMARY_COUNT));
    $('nav-reset').hidden = currentOrder().join() === defaultOrder.join();
  }
  function saveOrder() {
    save(KEY_ORDER, currentOrder());
    applyOrder(currentOrder());
  }
  function clearDropMarks() {
    navItems().forEach((b) => b.classList.remove('drop-before', 'drop-after'));
  }

  /** 依游標位置找出要放在哪個項目的前面或後面 */
  function dropTarget(x, y) {
    const horizontal = !isDesktop() && !document.body.classList.contains('drawer-open');
    for (const b of navItems()) {
      if (b === dragging || b.offsetParent === null) continue;
      const r = b.getBoundingClientRect();
      const inside = horizontal ? (x >= r.left && x <= r.right) : (y >= r.top && y <= r.bottom);
      if (inside) return { el: b, before: horizontal ? x < r.left + r.width / 2 : y < r.top + r.height / 2 };
    }
    return null;
  }

  function bindDrag() {
    // 用 pointer 事件實作，滑鼠與觸控都能用（瀏覽器對 <button> 的原生拖放支援不一致）
    const nav = $('app-nav');
    let start = null; // { item, x, y, id }
    let suppressClick = false;
    nav.addEventListener('pointerdown', (e) => {
      const item = e.target.closest('.nav-item[data-nav]');
      if (!item || e.button !== 0) return;
      start = { item, x: e.clientX, y: e.clientY, id: e.pointerId };
    });
    nav.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      if (!dragging) {
        // 移動超過 8px 才算拖曳，避免影響一般點擊
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 8) return;
        dragging = start.item;
        dragging.classList.add('dragging');
        document.body.classList.add('nav-sorting');
        try { nav.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
      }
      e.preventDefault();
      clearDropMarks();
      const t = dropTarget(e.clientX, e.clientY);
      if (t) t.el.classList.add(t.before ? 'drop-before' : 'drop-after');
    });
    const finish = (e, cancelled) => {
      if (!start || e.pointerId !== start.id) return;
      if (dragging) {
        const t = cancelled ? null : nav.querySelector('.drop-before, .drop-after');
        if (t) {
          if (t.classList.contains('drop-before')) t.before(dragging);
          else t.after(dragging);
          saveOrder();
        }
        dragging.classList.remove('dragging');
        document.body.classList.remove('nav-sorting');
        clearDropMarks();
        dragging = null;
        suppressClick = true; // 拖曳結束時不要順便切換頁面
        setTimeout(() => { suppressClick = false; }, 0);
      }
      start = null;
    };
    nav.addEventListener('pointerup', (e) => finish(e, false));
    nav.addEventListener('pointercancel', (e) => finish(e, true));
    nav.addEventListener('click', (e) => {
      if (suppressClick) { e.stopPropagation(); e.preventDefault(); suppressClick = false; }
    }, true);
    nav.addEventListener('dragstart', (e) => e.preventDefault()); // 不使用原生拖放
    // 鍵盤也可以調整：Alt + ↑ / ↓
    nav.addEventListener('keydown', (e) => {
      const item = e.target.closest('.nav-item[data-nav]');
      if (!item || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const items = navItems();
      const i = items.indexOf(item);
      if (e.key === 'ArrowUp' && i > 0) items[i - 1].before(item);
      if (e.key === 'ArrowDown' && i < items.length - 1) items[i + 1].after(item);
      saveOrder();
      item.focus();
    });
    $('nav-reset').addEventListener('click', () => {
      try { localStorage.removeItem(KEY_ORDER); } catch (err) { /* 忽略 */ }
      applyOrder(defaultOrder);
      UI.toast('已恢復預設順序', 'success');
    });
  }

  /* ---------- 設定頁：卡片收合 ---------- */
  function isCollapsed(id) {
    return Object.prototype.hasOwnProperty.call(cardState, id) ? cardState[id] : !DEFAULT_OPEN.includes(id);
  }
  function applyCard(card) {
    const collapsed = isCollapsed(card.id);
    card.classList.add('collapsible');
    card.classList.toggle('is-collapsed', collapsed);
    const h = card.querySelector(':scope > h2');
    if (h) {
      h.setAttribute('role', 'button');
      h.setAttribute('tabindex', '0');
      h.setAttribute('aria-expanded', String(!collapsed));
    }
  }
  /** 設定頁每次重畫後呼叫（部分卡片的標題是動態產生的） */
  function decorateSettings() {
    document.querySelectorAll('#page-settings .grid > .card[id]').forEach(applyCard);
  }
  function toggleCard(card) {
    cardState[card.id] = !card.classList.contains('is-collapsed');
    save(KEY_CARDS, cardState);
    applyCard(card);
  }
  /** 讓其他模組可以直接展開某張卡片 */
  function openCard(id) {
    const card = $(id);
    if (!card) return;
    cardState[id] = false;
    save(KEY_CARDS, cardState);
    applyCard(card);
  }

  function init() {
    cardState = load(KEY_CARDS, {});
    defaultOrder = currentOrder();
    applyOrder(load(KEY_ORDER, defaultOrder));
    bindDrag();
    setCollapsed(Boolean(load(KEY_NAV, false)));
    $('nav-collapse').addEventListener('click', () => setCollapsed(!document.body.classList.contains('nav-collapsed')));
    $('nav-more').addEventListener('click', () => setDrawer(!document.body.classList.contains('drawer-open')));
    $('nav-backdrop').addEventListener('click', () => setDrawer(false));
    // 在抽屜裡點了頁面就關閉抽屜
    $('app-nav').addEventListener('click', (e) => { if (e.target.closest('[data-nav]')) setDrawer(false); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && document.body.classList.contains('drawer-open')) setDrawer(false);
    });
    window.addEventListener('resize', Utils.debounce(() => { if (isDesktop()) setDrawer(false); }, 150));

    document.addEventListener('click', (e) => {
      const h = e.target.closest('#page-settings .card.collapsible > h2');
      if (h) toggleCard(h.parentElement);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const h = e.target.closest && e.target.closest('#page-settings .card.collapsible > h2');
      if (h) { e.preventDefault(); toggleCard(h.parentElement); }
    });
  }

  return { init, decorateSettings, openCard, setDrawer };
})();
