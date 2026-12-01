/**
 * roommate.js
 * 職責：「室友分帳」頁面（進階版功能，本週僅為佔位畫面）。
 * 不實作任何分帳計算或金流；進入權限由 subscription.js 的頁面守門控制。
 */
const Roommate = (() => {
  function render() {
    document.getElementById('page-roommate').innerHTML = `
      <article class="card coming-soon">
        <div class="big-emoji" aria-hidden="true">🏠</div>
        <h2>室友分帳・即將推出</h2>
        <p>和室友一起付的房租、水電、日用品，未來可以在這裡記錄並自動算出每個人該付多少。本頁目前只是畫面預覽，不會進行任何計算或收付款。</p>
        <h3>預計功能</h3>
        <ul>
          <li><strong>共同費用建立</strong>：新增一筆由某位室友先付的共同支出，例如房租、水電、網路費或一起買的日用品。</li>
          <li><strong>分攤方式</strong>：可選擇平均分攤、依比例分攤，或指定每個人的金額。</li>
          <li><strong>結算提醒</strong>：月底整理出「誰該給誰多少」，並提醒還沒結清的款項。</li>
        </ul>
        <div class="btn-row" style="justify-content:center">
          <button type="button" class="btn btn-primary" data-nav="settings">返回設定</button>
        </div>
      </article>`;
  }
  return { render };
})();
