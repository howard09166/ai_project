/**
 * achievements.js
 * 職責：成就感的「累積層」—— 連續記帳天數、守住預算的類別數、徽章判定與解鎖。
 * 徽章解鎖後透過 Store 存到 Firestore（users/{uid}/achievements/{id}），已解鎖的不會重複解鎖。
 */
const Achievements = (() => {
  const STREAK_MILESTONES = [3, 7, 30];

  const DEFS = [
    { id: 'first_expense', icon: '🌱', name: '記帳新手', desc: '完成第一筆記帳' },
    { id: 'streak_3', icon: '🔥', name: '三日不間斷', desc: '連續記帳 3 天' },
    { id: 'streak_7', icon: '💪', name: '堅持者', desc: '連續記帳 7 天' },
    { id: 'streak_30', icon: '🏆', name: '記帳達人', desc: '連續記帳 30 天' },
    { id: 'records_100', icon: '📒', name: '百筆紀錄', desc: '累計記帳 100 筆' },
    { id: 'budget_saver', icon: '💰', name: '省錢達人', desc: '有一個已結束月份的總支出在可花費金額內' },
    { id: 'category_guard', icon: '🛡️', name: '預算守門員', desc: '單一已結束月份有 15 個以上類別守住預算' },
  ];
  const DEF_MAP = new Map(DEFS.map((d) => [d.id, d]));

  /* ---------- 計算 ---------- */
  function expenseDates() { return new Set(Store.listExpenses().map((e) => e.date)); }

  /** 目前連續記帳天數：今天還沒記帳時，從昨天開始往回算（今天結束前都不算中斷） */
  function currentStreak(dates = expenseDates()) {
    let d = Utils.today();
    if (!dates.has(d)) d = Utils.addDays(d, -1);
    let n = 0;
    while (dates.has(d)) {
      n += 1;
      d = Utils.addDays(d, -1);
    }
    return n;
  }

  function longestStreak(dates = expenseDates()) {
    let best = 0;
    let run = 0;
    let prev = null;
    [...dates].sort().forEach((d) => {
      run = prev && Utils.addDays(prev, 1) === d ? run + 1 : 1;
      best = Math.max(best, run);
      prev = d;
    });
    return best;
  }

  function nextMilestone(streak) {
    return STREAK_MILESTONES.find((m) => m > streak) || null;
  }

  /** 某月實際未超過預算的類別數（只計算有編列預算的類別） */
  function keptCategories(month = Utils.currentMonth()) {
    const b = Budget.getForMonth(month);
    if (!b) return { kept: 0, total: 0 };
    const spent = Budget.spentByCategory(month);
    let kept = 0;
    let total = 0;
    Categories.all().forEach((c) => {
      const cb = Budget.categoryBudget(b, c.id);
      if (cb <= 0) return;
      total += 1;
      if ((spent[c.id] || 0) <= cb) kept += 1;
    });
    return { kept, total };
  }

  /** 有支出紀錄的已結束月份 */
  function endedMonthsWithData() {
    const now = Utils.currentMonth();
    return [...new Set(Store.listExpenses().map((e) => Utils.monthOf(e.date)))].filter((m) => m < now);
  }

  function qualified() {
    const expenses = Store.listExpenses();
    const ids = [];
    if (!expenses.length) return ids;
    ids.push('first_expense');
    const longest = longestStreak(new Set(expenses.map((e) => e.date)));
    STREAK_MILESTONES.forEach((m) => { if (longest >= m) ids.push(`streak_${m}`); });
    if (expenses.length >= 100) ids.push('records_100');
    const ended = endedMonthsWithData();
    if (ended.some((m) => {
      const b = Budget.getForMonth(m);
      return b && Budget.spendable(b) > 0 && Budget.monthTotal(m) <= Budget.spendable(b);
    })) ids.push('budget_saver');
    if (ended.some((m) => keptCategories(m).kept >= 15)) ids.push('category_guard');
    return ids;
  }

  /* ---------- 解鎖 ---------- */
  let checking = false;
  function check({ silent = false } = {}) {
    if (checking || !Store.isReady()) return; // 雲端資料尚未載入前不判定，避免覆蓋原本的解鎖時間
    checking = true;
    try {
      const newly = Store.unlockAchievements(qualified());
      if (newly.length && !silent) {
        UI.toast(`🎉 解鎖徽章：${newly.map((id) => DEF_MAP.get(id).name).join('、')}`, 'success', 4500);
      }
    } finally {
      checking = false;
    }
  }

  function unlockedList() {
    const unlocked = Store.getAchievements();
    return DEFS.filter((d) => unlocked[d.id]).map((d) => ({ ...d, unlockedAt: unlocked[d.id].unlockedAt }));
  }

  /** 徽章 HTML；onlyUnlocked 為 true 時只列出已解鎖的 */
  function badgesHtml({ onlyUnlocked = false } = {}) {
    const unlocked = Store.getAchievements();
    const list = DEFS.filter((d) => !onlyUnlocked || unlocked[d.id]);
    if (!list.length) return '<p class="muted small">還沒有徽章，持續記帳就能解鎖！</p>';
    return `<div class="badges">${list.map((d) => {
      const on = Boolean(unlocked[d.id]);
      return `<div class="badge ${on ? '' : 'locked'}" title="${Utils.escapeHtml(d.desc)}${on ? '' : '（尚未解鎖）'}">
        <span class="badge-icon" aria-hidden="true">${d.icon}</span>
        <span class="badge-name">${d.name}</span>
        <span class="small">${on ? '已解鎖' : d.desc}</span>
      </div>`;
    }).join('')}</div>`;
  }

  return {
    DEFS, currentStreak, longestStreak, nextMilestone, keptCategories,
    check, unlockedList, badgesHtml,
  };
})();
