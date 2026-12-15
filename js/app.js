/**
 * app.js
 * 職責：程式進入點 —— 依序初始化各模組、登入、處理配對網址、載入資料、註冊頁面。
 */
const App = (() => {
  /** 資料變動時：更新目前頁面並檢查徽章（合併短時間內的多次變動） */
  const onDataChange = Utils.debounce(() => {
    Nav.refresh();
    Achievements.check();
    Reminder.update();
  }, 80);

  function registerPages() {
    Nav.register('home', Home.render);
    Nav.register('expense', Expense.render);
    Nav.register('voice', Voice.render);
    Nav.register('assistant', Assistant.render);
    Nav.register('budget', Home.renderBudgetPage);
    Nav.register('stats', Stats.render);
    Nav.register('report', Report.render);
    Nav.register('settings', Settings.render);
    Nav.register('bank', Bank.render);
    Nav.register('roommate', Split.render);
    Nav.register('wishlist', Wishlist.render);
    Nav.register('paywall', Subscription.renderPaywall);
    // 室友分帳屬於進階版：沒有權限時改顯示付費牆
    Nav.setGuard('roommate', Subscription.guardPage('roommateSplit'));
  }

  async function start() {
    Nav.init();
    Layout.init();
    registerPages();
    [Expense, Voice, Stats, Report, Budget, Pairing, CsvImport, Backup, DemoData, Subscription, Reminder,
      WorkEquivalent, MealBudget, Wishlist, Assistant, Settings]
      .forEach((m) => m.init());
    Store.onStatus(UI.renderSyncStatus);
    Store.onChange(onDataChange);

    const pairCode = Pairing.getCodeFromUrl();
    let pairResult = null;
    UI.showLoading(pairCode ? '正在與電腦配對…' : '正在準備你的記帳本…');
    try {
      await Auth.init();
      if (pairCode) pairResult = await Pairing.redeem(pairCode);
    } catch (err) {
      console.error(err);
      UI.toast(UI.errorMessage(err), 'error', 4500);
    } finally {
      UI.hideLoading();
    }

    // 本機資料會立即載入；雲端資料在背景拉取，完成後自動更新畫面
    Store.init(Auth.getDataUid(), Auth.getDb(), Auth.isRemoteCapable());

    if (pairCode) {
      Pairing.clearUrl();
      Nav.start('expense'); // 手機掃描後直接進入記帳頁
      Pairing.showRedeemResult(pairResult);
    } else {
      Nav.start();
    }
    Reminder.start(); // 今天沒有紀錄時顯示提醒橫幅，並定時檢查是否要發通知

    window.addEventListener('online', async () => {
      if (await Auth.retry()) Store.attachRemote(Auth.getDb());
    });
  }

  /** 切換使用者（例如解除配對）後重新載入資料 */
  async function reloadData() {
    await Store.init(Auth.getDataUid(), Auth.getDb(), Auth.isRemoteCapable());
    Nav.refresh();
  }

  document.addEventListener('DOMContentLoaded', start);

  return { reloadData };
})();
