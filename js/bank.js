/**
 * bank.js
 * 職責：「連結銀行帳戶」的即將推出頁面（介面保留）。
 * ⚠️ 刻意不實作任何銀行 API 呼叫，也沒有任何帳號 / 密碼輸入欄位。
 */
const Bank = (() => {
  function render() {
    document.getElementById('page-bank').innerHTML = `
      <article class="card coming-soon">
        <div class="big-emoji" aria-hidden="true">🏦</div>
        <h2>即將推出</h2>
        <p>自動連結銀行帳戶的功能還在規劃中。為了你的資料安全，正式推出前<strong>不會</strong>要求你輸入任何銀行帳號或密碼。</p>
        <h3>目前可以使用的替代方式</h3>
        <ul>
          <li><strong>手動匯入對帳單（可使用）</strong>：從網路銀行下載交易明細 CSV，到「設定 → 匯入對帳單」上傳，逐筆選擇類別後入帳。</li>
          <li><strong>電子發票載具（規劃中）</strong>：未來可綁定手機條碼載具，自動帶入消費明細。</li>
        </ul>
        <div class="btn-row" style="justify-content:center">
          <button type="button" class="btn btn-primary" data-nav="settings">返回設定</button>
        </div>
      </article>`;
  }
  return { render };
})();
