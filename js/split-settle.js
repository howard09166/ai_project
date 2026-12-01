/**
 * split-settle.js
 * 職責：室友分帳的純計算（不讀寫資料、不碰畫面），方便單獨測試。
 *   - equalShares：平分（無法整除時，餘數依成員順序每人加 1 元）
 *   - validateBill：帳單驗證（金額、付款人、分攤對象、分攤加總）
 *   - balances：每位成員餘額 = 已付合計 − 應分攤合計（正數應收、負數應付、0 已結清）
 *   - settle：最少轉帳結算建議（貪婪法：每次讓應收最多與應付最多的人互相抵銷）
 * 所有金額都是整數元。
 */
const SplitSettle = (() => {
  const isPosInt = (n) => Number.isInteger(n) && n > 0;

  /**
   * 平分金額。100 元給 3 人 → [34, 33, 33]
   * @returns {{ shares: Object<string, number>, base: number, remainder: number, extraIds: string[] }}
   */
  function equalShares(amount, memberIds) {
    const n = memberIds.length;
    const base = Math.floor(amount / n);
    const remainder = amount - base * n;
    const shares = {};
    memberIds.forEach((id, i) => { shares[id] = base + (i < remainder ? 1 : 0); });
    return { shares, base, remainder, extraIds: memberIds.slice(0, remainder) };
  }

  /** 平分說明文字 */
  function equalExplanation(amount, memberIds, nameOf) {
    const { base, remainder, extraIds } = equalShares(amount, memberIds);
    if (!remainder) return `${amount} 元由 ${memberIds.length} 人平分，每人 ${base} 元。`;
    return `${amount} 元無法被 ${memberIds.length} 人整除，每人先分 ${base} 元，剩下的 ${remainder} 元依成員順序每人多分 1 元（${extraIds.map(nameOf).join('、')}）。`;
  }

  /**
   * 驗證帳單。回傳 { valid, errors: { 欄位: 訊息 } }
   * @param {object} bill   { title, amount, payerId, date, splitType, shares }
   * @param {string[]} memberIds 目前的群組成員
   */
  function validateBill(bill, memberIds, today) {
    const errors = {};
    const title = String(bill.title ?? '').trim();
    if (!title) errors.title = '請輸入項目名稱';
    else if (Array.from(title).length > 30) errors.title = '項目名稱最多 30 字';
    if (!isPosInt(bill.amount)) errors.amount = '金額請輸入大於 0 的整數';
    if (!memberIds.includes(bill.payerId)) errors.payerId = '付款人必須是群組成員';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(bill.date || ''))) errors.date = '請選擇日期';
    else if (bill.date > today) errors.date = '日期不可為未來日期';
    if (bill.splitType !== 'equal' && bill.splitType !== 'custom') errors.splitType = '請選擇分攤方式';
    const shares = bill.shares || {};
    const ids = Object.keys(shares);
    if (!ids.length) errors.shares = '至少要有一位成員分攤';
    else if (ids.some((id) => !memberIds.includes(id))) errors.shares = '分攤對象必須是群組成員';
    else if (ids.some((id) => !Number.isInteger(shares[id]) || shares[id] < 0)) errors.shares = '分攤金額必須是 0 以上的整數';
    else if (!errors.amount) {
      const total = ids.reduce((s, id) => s + shares[id], 0);
      if (total !== bill.amount) {
        const diff = bill.amount - total;
        errors.shares = `分攤金額合計 ${total} 元，與總額 ${bill.amount} 元不符（${diff > 0 ? `還有 ${diff} 元未分配` : `多分配了 ${-diff} 元`}）`;
      }
    }
    return { valid: Object.keys(errors).length === 0, errors };
  }

  /**
   * 計算餘額。memberIds 為要列出的成員（已移除的成員若仍有餘額也會出現在結果中）。
   * @returns {{ balances: Object<string, number>, paid: Object, owed: Object, sum: number }}
   */
  function balances(memberIds, bills) {
    const paid = {};
    const owed = {};
    memberIds.forEach((id) => { paid[id] = 0; owed[id] = 0; });
    bills.forEach((b) => {
      paid[b.payerId] = (paid[b.payerId] || 0) + Number(b.amount);
      owed[b.payerId] = owed[b.payerId] || 0;
      Object.entries(b.shares || {}).forEach(([id, v]) => {
        owed[id] = (owed[id] || 0) + Number(v);
        paid[id] = paid[id] || 0;
      });
    });
    const result = {};
    Object.keys(paid).forEach((id) => { result[id] = paid[id] - owed[id]; });
    const sum = Object.values(result).reduce((s, v) => s + v, 0);
    return { balances: result, paid, owed, sum };
  }

  /**
   * 最少轉帳結算建議。
   * @param {Object<string, number>} bal 成員 id → 餘額（整數，總和必須為 0）
   * @param {string[]} order 排序相同金額時的成員順序
   * @returns {{ ok: boolean, error?: string, transfers: Array<{ from: string, to: string, amount: number }> }}
   */
  function settle(bal, order = Object.keys(bal)) {
    const values = Object.values(bal);
    if (values.some((v) => !Number.isInteger(v))) return { ok: false, error: '餘額出現非整數金額，無法產生結算建議', transfers: [] };
    const sum = values.reduce((s, v) => s + v, 0);
    if (sum !== 0) {
      return { ok: false, error: `餘額總和為 ${sum} 元（應為 0），資料可能有誤，無法產生結算建議。請檢查各筆帳單的分攤金額。`, transfers: [] };
    }
    const rank = (id) => { const i = order.indexOf(id); return i < 0 ? order.length : i; };
    const byAmount = (a, b) => b.amount - a.amount || rank(a.id) - rank(b.id);
    const receivers = Object.entries(bal).filter(([, v]) => v > 0).map(([id, v]) => ({ id, amount: v }));
    const payers = Object.entries(bal).filter(([, v]) => v < 0).map(([id, v]) => ({ id, amount: -v }));
    const transfers = [];
    while (receivers.length && payers.length) {
      receivers.sort(byAmount);
      payers.sort(byAmount);
      const r = receivers[0];
      const p = payers[0];
      const amount = Math.min(r.amount, p.amount);
      transfers.push({ from: p.id, to: r.id, amount });
      r.amount -= amount;
      p.amount -= amount;
      if (r.amount === 0) receivers.shift();
      if (p.amount === 0) payers.shift();
    }
    return { ok: true, transfers };
  }

  return { equalShares, equalExplanation, validateBill, balances, settle };
})();
