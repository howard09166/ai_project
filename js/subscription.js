/**
 * subscription.js
 * 職責：訂閱方案設定與功能開關（feature gating）、付費牆頁面、設定頁的「方案」區塊。
 *
 * ⚠️ 只做介面與方案切換，不實作任何真實金流：
 *   - 「升級」按鈕只顯示「付款功能即將推出」，不會變更方案。
 *   - 目前方案存在 Firestore 的 users/{uid}.plan（預設 free），本機模式存在 localStorage。
 *   - 「切換測試方案」為開發用功能，正式版需移除（把 DEV_PLAN_SWITCHER 改成 false 並刪掉相關程式）。
 */
const Subscription = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = Utils.escapeHtml;

  /** 開發用：顯示「切換測試方案」下拉選單。正式版需移除 */
  const DEV_PLAN_SWITCHER = true;
  /** 免費版每天可用的語音記帳筆數 */
  const FREE_VOICE_DAILY_LIMIT = 5;

  /** 功能名稱（顯示在方案比較表） */
  const FEATURE_LABELS = Object.freeze({
    voiceUnlimited: `語音記帳不限次數（免費版每天 ${FREE_VOICE_DAILY_LIMIT} 筆）`,
    reportAdvanced: '進階月報分析',
    roommateSplit: '室友分帳',
    adFree: '無廣告',
  });

  /**
   * 方案設定。price 為顯示用字串，目前數字只是佔位。
   * 依序由低到高，requiredPlan() 會找出「最低」可使用某功能的方案。
   */
  const PLANS = Object.freeze([
    {
      id: 'free', name: '免費版', price: 'NT$ 0',
      features: { voiceUnlimited: false, reportAdvanced: false, roommateSplit: false, adFree: false },
    },
    {
      id: 'student', name: '學生方案', price: 'NT$ 39 / 月（價格待確認）',
      features: { voiceUnlimited: true, reportAdvanced: true, roommateSplit: false, adFree: true },
    },
    {
      id: 'premium', name: '進階版', price: 'NT$ 79 / 月（價格待確認）',
      features: { voiceUnlimited: true, reportAdvanced: true, roommateSplit: true, adFree: true },
    },
  ].map((p) => Object.freeze({ ...p, features: Object.freeze(p.features) })));
  const PLAN_MAP = new Map(PLANS.map((p) => [p.id, p]));

  let paywallFeature = null; // 付費牆要說明的功能（null = 一般的方案比較）

  /* ---------- 查詢 ---------- */
  function getPlan() { return PLAN_MAP.get(Store.getProfile().plan) || PLAN_MAP.get('free'); }
  function getPlanById(id) { return PLAN_MAP.get(id) || null; }
  /** 目前方案是否可使用某功能 */
  function hasFeature(featureName) { return Boolean(getPlan().features[featureName]); }
  /** 最低可使用某功能的方案 */
  function requiredPlan(featureName) { return PLANS.find((p) => p.features[featureName]) || null; }
  function featureLabel(featureName) { return FEATURE_LABELS[featureName] || featureName; }

  /** 今天的語音記帳額度 */
  function voiceQuota() {
    const today = Utils.today();
    const used = Store.listExpenses({ start: today, end: today }).filter((e) => e.source === 'voice').length;
    if (hasFeature('voiceUnlimited')) return { unlimited: true, used, limit: Infinity, remaining: Infinity };
    return { unlimited: false, used, limit: FREE_VOICE_DAILY_LIMIT, remaining: Math.max(0, FREE_VOICE_DAILY_LIMIT - used) };
  }

  /* ---------- 功能閘門 ---------- */
  /** 可使用就回傳 true；否則開啟付費牆並回傳 false */
  function requireFeature(featureName) {
    if (hasFeature(featureName)) return true;
    openPaywall(featureName);
    return false;
  }
  function openPaywall(featureName = null) {
    paywallFeature = featureName;
    Nav.go('paywall');
  }
  /** 給 Nav 用的頁面守門：沒有權限時改顯示付費牆 */
  function guardPage(featureName) {
    return () => {
      if (hasFeature(featureName)) return null;
      paywallFeature = featureName;
      return 'paywall';
    };
  }

  /* ---------- 付費牆頁面 ---------- */
  function compareTableHtml(current) {
    const features = Object.keys(FEATURE_LABELS);
    return `
      <div class="table-wrap">
        <table class="plan-table">
          <thead>
            <tr><th scope="col">功能</th>${PLANS.map((p) => `
              <th scope="col" class="${p.id === current.id ? 'is-current' : ''}">
                ${esc(p.name)}${p.id === current.id ? '<div class="tag tag-ok">目前方案</div>' : ''}
              </th>`).join('')}</tr>
          </thead>
          <tbody>
            <tr><th scope="row">價格</th>${PLANS.map((p) => `<td class="${p.id === current.id ? 'is-current' : ''}">${esc(p.price)}</td>`).join('')}</tr>
            ${features.map((f) => `
              <tr class="${f === paywallFeature ? 'is-highlight' : ''}"><th scope="row">${esc(featureLabel(f))}</th>${PLANS.map((p) => `
                <td class="${p.id === current.id ? 'is-current' : ''}">${p.features[f] ? '<span aria-label="包含">✓</span>' : '<span class="muted" aria-label="不包含">—</span>'}</td>`).join('')}</tr>`).join('')}
            <tr><th scope="row"></th>${PLANS.map((p, i) => {
              const currentIdx = PLANS.indexOf(current);
              const btn = i > currentIdx
                ? `<button type="button" class="btn btn-primary btn-block" data-upgrade="${p.id}">升級</button>`
                : '';
              return `<td class="${p.id === current.id ? 'is-current' : ''}">${btn}</td>`;
            }).join('')}</tr>
          </tbody>
        </table>
      </div>`;
  }

  function renderPaywall() {
    const current = getPlan();
    const need = paywallFeature ? requiredPlan(paywallFeature) : null;
    const heading = need
      ? `此功能屬於「${esc(need.name)}」方案`
      : '方案比較';
    const lead = need
      ? `「${esc(featureLabel(paywallFeature))}」需要「${esc(need.name)}」以上的方案。你目前使用的是「${esc(current.name)}」。`
      : `你目前使用的是「${esc(current.name)}」。`;
    $('page-paywall').innerHTML = `
      <article class="card paywall">
        <div class="big-emoji" aria-hidden="true">🔒</div>
        <h2>${heading}</h2>
        <p>${lead}</p>
        ${compareTableHtml(current)}
        <p class="muted small">價格待確認。付款功能尚未開放，目前不會收取任何費用。</p>
        <p id="paywall-message" class="notice" role="status" hidden></p>
        <div class="btn-row" style="justify-content:center">
          <button type="button" class="btn" data-nav="settings">返回設定</button>
        </div>
      </article>`;
  }

  /* ---------- 設定頁「方案」區塊 ---------- */
  function renderSettingsCard() {
    const current = getPlan();
    const features = Object.keys(FEATURE_LABELS);
    $('plan-card').innerHTML = `
      <h2>⭐ 方案</h2>
      <p>目前方案：<strong>${esc(current.name)}</strong> <span class="muted small">${esc(current.price)}</span></p>
      <ul class="plan-features">${features.map((f) => `
        <li class="${current.features[f] ? '' : 'muted'}">${current.features[f] ? '✓' : '—'} ${esc(featureLabel(f))}</li>`).join('')}</ul>
      <div class="btn-row">
        <button type="button" class="btn btn-primary" data-open-paywall>查看方案比較</button>
        <button type="button" class="btn" data-nav="roommate">🏠 室友分帳</button>
      </div>
      ${DEV_PLAN_SWITCHER ? `
        <div class="dev-box">
          <label for="dev-plan-select" class="label"><span class="dev-badge">開發用</span> 切換測試方案</label>
          <select id="dev-plan-select" class="input">
            ${PLANS.map((p) => `<option value="${p.id}" ${p.id === current.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
          <p class="muted small">僅供展示各方案的差異，正式版需移除。</p>
        </div>` : ''}`;
  }

  function init() {
    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-open-paywall]')) { openPaywall(null); return; }
      const up = e.target.closest('[data-upgrade]');
      if (up) {
        // 不實作金流，也不變更方案
        const msg = $('paywall-message');
        if (msg) { msg.textContent = '付款功能即將推出，目前無法升級。'; msg.hidden = false; }
        UI.toast('付款功能即將推出', 'info');
      }
    });
    document.addEventListener('change', (e) => {
      if (e.target.id !== 'dev-plan-select' || !DEV_PLAN_SWITCHER) return;
      const plan = getPlanById(e.target.value);
      if (!plan) return;
      Store.setProfile({ plan: plan.id });
      UI.toast(`已切換為測試方案：${plan.name}（開發用）`, 'success');
    });
  }

  return {
    PLANS, FEATURE_LABELS, FREE_VOICE_DAILY_LIMIT,
    init, getPlan, getPlanById, hasFeature, requiredPlan, featureLabel, voiceQuota,
    requireFeature, openPaywall, guardPage, renderPaywall, renderSettingsCard,
  };
})();
