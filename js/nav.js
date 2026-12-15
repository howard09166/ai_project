/**
 * nav.js
 * 職責：單頁式頁面切換（以網址 #hash 記錄目前頁面，不重新載入）。
 * 各頁模組透過 Nav.register(頁面, render) 註冊；render(reason) 的 reason 為
 *   'nav'  ：剛切換到此頁
 *   'data' ：資料有變動，需要更新畫面
 * 需要權限的頁面可用 Nav.setGuard(頁面, fn) 加上守門：fn 回傳另一個頁面名稱時，改顯示該頁（例如付費牆）。
 */
const Nav = (() => {
  const PAGES = ['home', 'expense', 'voice', 'assistant', 'stats', 'budget', 'report', 'settings', 'bank', 'roommate', 'paywall', 'wishlist'];
  const handlers = {};
  const guards = {};
  let current = null;

  function register(page, render) { handlers[page] = render; }
  function setGuard(page, fn) { guards[page] = fn; }

  function pageFromHash() {
    const p = location.hash.replace('#', '');
    return PAGES.includes(p) ? p : 'home';
  }

  function show(page) {
    if (!PAGES.includes(page)) page = 'home';
    const redirect = guards[page] ? guards[page]() : null;
    if (redirect && PAGES.includes(redirect)) page = redirect;
    current = page;
    document.body.dataset.page = page; // 讓 CSS 知道目前頁面（例如 AI 助理小頭像只在首頁顯示）
    let title = '';
    document.querySelectorAll('.page').forEach((sec) => {
      const active = sec.id === `page-${page}`;
      sec.hidden = !active;
      if (active) title = sec.dataset.title || '';
    });
    const section = document.getElementById(`page-${page}`);
    const navKey = (section && section.dataset.navParent) || page;
    document.querySelectorAll('.nav-item').forEach((btn) => {
      if (btn.dataset.nav === navKey) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    document.getElementById('page-title').textContent = title;
    document.title = `${title}｜大學生記帳本`;
    window.scrollTo(0, 0);
    render('nav');
  }

  function render(reason) {
    const fn = handlers[current];
    if (!fn) return;
    try { fn(reason); } catch (err) {
      console.error(err);
      UI.toast('畫面更新時發生錯誤，請重新整理頁面', 'error');
    }
  }

  /** 切換頁面 */
  function go(page) {
    if (location.hash !== `#${page}`) location.hash = page; // 會觸發 hashchange → show
    else show(page);
  }

  function init() {
    document.addEventListener('click', (e) => {
      const target = e.target.closest('[data-nav]');
      if (!target) return;
      e.preventDefault();
      go(target.dataset.nav);
    });
    window.addEventListener('hashchange', () => show(pageFromHash()));
  }

  /** 首次顯示 */
  function start(initialPage) {
    if (initialPage && location.hash !== `#${initialPage}`) {
      history.replaceState(null, '', `${location.pathname}${location.search}#${initialPage}`);
    }
    show(initialPage || pageFromHash());
  }

  function refresh() { render('data'); }
  function getCurrent() { return current; }

  return { register, setGuard, init, start, go, refresh, getCurrent };
})();
