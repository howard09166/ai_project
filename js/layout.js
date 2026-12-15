/**
 * layout.js
 * 職責：讓介面更精簡的版面控制（不改任何功能）——
 *   - 電腦版側欄可收起成只有圖示的窄欄（記住使用者的選擇）
 *   - 手機版底部只留主要頁面，其他頁面放在「更多」抽屜
 *   - 設定頁的卡片可以收合，預設只展開「月預算設定」（記住每張卡片的狀態）
 */
const Layout = (() => {
  const $ = (id) => document.getElementById(id);
  const KEY_NAV = 'sbk:navCollapsed';
  const KEY_CARDS = 'sbk:collapsedCards';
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
