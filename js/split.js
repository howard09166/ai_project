/**
 * split.js
 * 職責：室友分帳頁面（進階版功能，閘門：roommateSplit）—— 建立群組、管理成員、記錄共同支出、
 * 顯示餘額與結算建議、把自己的分攤金額計入個人支出。
 * 計算邏輯在 split-settle.js；資料讀寫在 storage.js。
 *
 * 本週只實作「管理員（群組建立者）」的操作；成員可以只有名字（虛擬成員）。
 * 結算建議只是建議，系統不處理任何實際付款。
 */
const Split = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = Utils.escapeHtml;
  const MAX_NAME = 20;
  const DEFAULT_PERSONAL_CATEGORY = 'bills';
  const LS_CURRENT = 'sbk:splitCurrentGroup';

  let currentId = null;     // 目前顯示的群組
  let creating = false;     // 是否顯示「建立群組」表單
  let splitType = 'equal';  // 帳單表單的分攤方式
  let bound = false;

  /* ---------- 小工具 ---------- */
  const myUid = () => Store.getUid();
  const activeIds = (g) => (g.memberIds || []).filter((id) => g.members && g.members[id]);
  const nameOf = (g, id) => (g.members && g.members[id] ? g.members[id].name : '已移除的成員');
  const myMemberId = (g) => activeIds(g).find((id) => g.members[id].linkedUid === myUid()) || null;
  const isAdmin = (g) => g.createdBy === myUid();
  const newMemberId = () => `m_${Utils.randomId(8)}`;
  const normName = (s) => String(s || '').trim().toLowerCase();

  function getCurrent() {
    const groups = Store.listSplitGroups();
    if (!groups.length) return null;
    let g = currentId ? Store.getSplitGroup(currentId) : null;
    if (!g) {
      let saved = null;
      try { saved = localStorage.getItem(LS_CURRENT); } catch (err) { /* 忽略 */ }
      g = (saved && Store.getSplitGroup(saved)) || groups[0];
      currentId = g.id;
    }
    return g;
  }
  function setCurrent(id) {
    currentId = id;
    try { localStorage.setItem(LS_CURRENT, id); } catch (err) { /* 忽略 */ }
  }

  function computeBalances(g) {
    const bills = Store.listSplitBills(g.id);
    return SplitSettle.balances(activeIds(g), bills);
  }

  function balanceText(v) {
    if (v > 0) return `應收 ${Utils.formatMoney(v)}`;
    if (v < 0) return `應付 ${Utils.formatMoney(-v)}`;
    return '已結清';
  }

  /* ---------- 畫面骨架 ---------- */
  function render(reason) {
    if (!Subscription.hasFeature('roommateSplit')) return; // 由 Nav 守門改顯示付費牆
    bindOnce();
    const page = $('page-roommate');
    const g = getCurrent();
    const groups = Store.listSplitGroups();
    // 只有切換進來或群組改變時才重畫整頁，避免資料同步時清掉正在輸入的表單
    const needSkeleton = reason === 'nav' || !page.dataset.groupId || page.dataset.groupId !== String(g ? g.id : '')
      || page.dataset.groupCount !== String(groups.length) || page.dataset.creating !== String(creating || !g);
    if (needSkeleton) renderSkeleton(g, groups);
    if (g && !(creating)) renderDynamic(g);
  }

  function renderSkeleton(g, groups) {
    const page = $('page-roommate');
    const showCreate = creating || !g;
    page.dataset.groupId = g ? g.id : '';
    page.dataset.groupCount = String(groups.length);
    page.dataset.creating = String(showCreate);
    page.innerHTML = `
      <div class="card split-top">
        ${groups.length ? `
          <div class="form-row-inline">
            <label for="split-group-select" class="label inline">群組</label>
            <select id="split-group-select" class="input input-auto">
              ${groups.map((x) => `<option value="${esc(x.id)}" ${g && x.id === g.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
            </select>
            <button type="button" class="btn" id="split-new-group" ${showCreate ? 'hidden' : ''}>＋ 建立新群組</button>
          </div>` : ''}
        <p class="muted small">記錄室友之間的共同支出，系統會算出每個人的餘額與最少轉帳的結算建議。結算結果只是建議，系統不會處理任何實際付款。</p>
      </div>
      ${showCreate ? createFormHtml(groups.length > 0) : `
        <div class="grid grid-2 split-grid">
          <article class="card" id="split-balances"></article>
          <article class="card" id="split-members"></article>
          <article class="card span-2" id="split-bill-card">${billFormHtml(g)}</article>
          <article class="card span-2" id="split-bills"></article>
        </div>`}`;
    if (showCreate) {
      addCreateRow(''); addCreateRow(''); addCreateRow('');
    } else {
      splitType = 'equal';
      syncBillForm(g);
    }
  }

  function renderDynamic(g) {
    renderBalances(g);
    renderMembers(g);
    renderBills(g);
  }

  /* ---------- 建立群組 ---------- */
  function createFormHtml(canCancel) {
    return `
      <article class="card" id="split-create">
        <h2>建立分帳群組</h2>
        <label for="split-create-name" class="label">群組名稱</label>
        <input id="split-create-name" data-field="groupName" class="input" type="text" maxlength="${MAX_NAME}" placeholder="例如：307 室友">
        <p class="field-error" data-error-for="groupName"></p>
        <div class="label">成員（至少 2 位，名字不可重複）</div>
        <p class="muted small">成員可以只有名字。請在代表你自己的那一位選「這是我」，才能把你的分攤金額計入個人記帳。</p>
        <div id="split-create-members" class="split-member-rows"></div>
        <p class="field-error" data-error-for="members"></p>
        <div class="btn-row">
          <button type="button" class="btn" id="split-create-add">＋ 再加一位</button>
        </div>
        <div class="btn-row">
          ${canCancel ? '<button type="button" class="btn" id="split-create-cancel">取消</button>' : ''}
          <button type="button" class="btn btn-primary" id="split-create-save">建立群組</button>
        </div>
      </article>`;
  }

  function addCreateRow(value) {
    const box = $('split-create-members');
    const idx = box.children.length;
    const row = document.createElement('div');
    row.className = 'split-member-row';
    row.innerHTML = `
      <input class="input" type="text" maxlength="${MAX_NAME}" placeholder="成員 ${idx + 1} 的名字" aria-label="成員 ${idx + 1} 的名字" data-member-name>
      <label class="switch-row split-me"><input type="radio" name="split-me" ${idx === 0 ? 'checked' : ''}> 這是我</label>
      <button type="button" class="icon-btn" data-remove-row aria-label="移除這一列">×</button>`;
    row.querySelector('input').value = value;
    box.appendChild(row);
  }

  function saveCreate() {
    const card = $('split-create');
    const name = $('split-create-name').value.trim();
    const rows = [...card.querySelectorAll('.split-member-row')];
    const entries = rows.map((r) => ({ name: r.querySelector('[data-member-name]').value.trim(), me: r.querySelector('input[type=radio]').checked }))
      .filter((m) => m.name);
    const errors = {};
    if (!name) errors.groupName = '請輸入群組名稱';
    const names = entries.map((m) => normName(m.name));
    const dup = names.find((n, i) => names.indexOf(n) !== i);
    if (entries.length < 2) errors.members = '至少需要 2 位成員';
    else if (dup) errors.members = `成員名字「${entries[names.indexOf(dup)].name}」重複了，請改用不同的名字`;
    UI.showFieldErrors(card, errors);
    if (Object.keys(errors).length) return;

    const memberIds = [];
    const members = {};
    entries.forEach((m) => {
      const id = newMemberId();
      memberIds.push(id);
      members[id] = { name: m.name, linkedUid: m.me ? myUid() : null };
    });
    const id = Store.saveSplitGroup(null, { name, memberIds, members });
    creating = false;
    setCurrent(id);
    UI.toast(`已建立群組「${name}」`, 'success');
    render('nav');
  }

  /* ---------- 成員 ---------- */
  function renderMembers(g) {
    const { balances } = computeBalances(g);
    const admin = isAdmin(g);
    $('split-members').innerHTML = `
      <h2>成員 <small class="muted">${activeIds(g).length} 人</small></h2>
      <ul class="split-list">${activeIds(g).map((id) => `
        <li>
          <span>${esc(nameOf(g, id))}${g.members[id].linkedUid === myUid() ? ' <span class="tag tag-ok">你</span>' : ''}</span>
          <span class="muted small">${balanceText(balances[id] || 0)}</span>
          ${admin ? `<button type="button" class="icon-btn" data-remove-member="${esc(id)}" aria-label="移除 ${esc(nameOf(g, id))}">×</button>` : ''}
        </li>`).join('')}</ul>
      <p id="split-member-msg" class="notice small" role="status" hidden></p>
      ${admin ? `
        <label for="split-add-member" class="label">新增成員</label>
        <div class="input-with-btn">
          <input id="split-add-member" data-field="newMember" class="input" type="text" maxlength="${MAX_NAME}" placeholder="名字">
          <button type="button" class="btn" id="split-add-member-btn">加入</button>
        </div>
        <p class="field-error" data-error-for="newMember"></p>` : '<p class="muted small">只有群組建立者可以管理成員。</p>'}`;
  }

  function addMember(g) {
    const card = $('split-members');
    const name = $('split-add-member').value.trim();
    let msg = '';
    if (!name) msg = '請輸入成員名字';
    else if (activeIds(g).some((id) => normName(g.members[id].name) === normName(name))) msg = `已經有一位叫「${name}」的成員`;
    UI.setFieldError(card, 'newMember', msg);
    if (msg) return;
    const id = newMemberId();
    Store.saveSplitGroup(g.id, {
      name: g.name,
      memberIds: [...g.memberIds, id],
      members: { ...g.members, [id]: { name, linkedUid: null } },
    });
    UI.toast(`已加入成員「${name}」`, 'success');
    render('nav');
  }

  function removeMember(g, memberId) {
    const showMsg = (text) => { const el = $('split-member-msg'); el.textContent = text; el.hidden = false; };
    const { balances } = computeBalances(g);
    const bal = balances[memberId] || 0;
    if (bal !== 0) {
      showMsg(`「${nameOf(g, memberId)}」還有未結算金額（${balanceText(bal)}），結清後才能移除。`);
      return;
    }
    if (activeIds(g).length <= 2) {
      showMsg('群組至少需要 2 位成員，無法再移除。');
      return;
    }
    UI.confirm({
      title: '移除成員',
      message: `確定要移除「${nameOf(g, memberId)}」嗎？過去的帳單紀錄會保留。`,
      confirmText: '移除',
    }).then((ok) => {
      if (!ok) return;
      // 從 memberIds 移除；members 也移除，但過去帳單仍以「已移除的成員」顯示
      const members = { ...g.members };
      const removedName = members[memberId] ? members[memberId].name : '';
      delete members[memberId];
      Store.saveSplitGroup(g.id, { name: g.name, memberIds: g.memberIds.filter((id) => id !== memberId), members });
      UI.toast(`已移除「${removedName}」`, 'success');
      render('nav');
    });
  }

  /* ---------- 餘額與結算建議 ---------- */
  function renderBalances(g) {
    const { balances, sum } = computeBalances(g);
    const result = SplitSettle.settle(balances, g.memberIds);
    // 已移除的成員只有在仍有餘額時才列出（正常情況下移除前必須結清）
    const ids = Object.keys(balances).filter((id) => activeIds(g).includes(id) || balances[id] !== 0);
    $('split-balances').innerHTML = `
      <h2>餘額與結算建議</h2>
      <ul class="split-list">${ids.map((id) => `
        <li><span>${esc(nameOf(g, id))}</span>
          <strong class="${balances[id] > 0 ? 'bal-pos' : balances[id] < 0 ? 'bal-neg' : 'muted'}">${balanceText(balances[id])}</strong></li>`).join('')}</ul>
      ${!result.ok
        ? `<p class="alert-danger" role="alert">${esc(result.error)}</p>`
        : result.transfers.length
          ? `<h3>建議的轉帳方式（共 ${result.transfers.length} 筆）</h3>
             <ol class="split-transfers">${result.transfers.map((t) => `
               <li>
                 <span>${esc(nameOf(g, t.from))} 轉 ${t.amount.toLocaleString('zh-TW')} 元給 ${esc(nameOf(g, t.to))}</span>
                 ${isAdmin(g) ? `<button type="button" class="btn btn-sm" data-settle-from="${esc(t.from)}" data-settle-to="${esc(t.to)}" data-settle-amount="${t.amount}">標記已轉帳</button>` : ''}
               </li>`).join('')}</ol>
             <p class="muted small">只是建議，系統不會處理付款。實際轉帳後按「標記已轉帳」，會記一筆結算紀錄讓餘額歸零。</p>`
          : '<p class="muted">大家都已結清 🙂</p>'}
      <p class="muted small">餘額 = 已付金額合計 − 應分攤金額合計（目前總和 ${sum} 元）。</p>`;
  }

  async function markSettled(g, from, to, amount) {
    const ok = await UI.confirm({
      title: '標記已轉帳',
      message: `確定「${nameOf(g, from)}」已轉 ${amount} 元給「${nameOf(g, to)}」嗎？\n系統只會記一筆結算紀錄，不會處理任何付款。`,
      confirmText: '標記已轉帳',
    });
    if (!ok) return;
    Store.addSplitBill(g.id, {
      title: `結算：${nameOf(g, from)} → ${nameOf(g, to)}`,
      amount, payerId: from, date: Utils.today(), splitType: 'custom', shares: { [to]: amount }, settlement: true,
    });
    UI.toast('已記錄結算', 'success');
  }

  /* ---------- 記錄共同支出 ---------- */
  function billFormHtml(g) {
    return `
      <h2>記錄共同支出</h2>
      <form id="split-bill-form" novalidate>
        <div class="form-row">
          <div class="form-field">
            <label for="bill-title" class="label">項目名稱</label>
            <input id="bill-title" data-field="title" class="input" type="text" maxlength="30" placeholder="例如：12 月電費" autocomplete="off">
            <p class="field-error" data-error-for="title"></p>
          </div>
          <div class="form-field">
            <label for="bill-amount" class="label">金額（整數元）</label>
            <input id="bill-amount" data-field="amount" class="input" type="text" inputmode="numeric" placeholder="例如 900" autocomplete="off">
            <p class="field-error" data-error-for="amount"></p>
          </div>
          <div class="form-field">
            <label for="bill-payer" class="label">付款人</label>
            <select id="bill-payer" data-field="payerId" class="input"></select>
            <p class="field-error" data-error-for="payerId"></p>
          </div>
          <div class="form-field">
            <label for="bill-date" class="label">日期</label>
            <input id="bill-date" data-field="date" class="input" type="date">
            <p class="field-error" data-error-for="date"></p>
          </div>
        </div>
        <div class="label">分攤方式</div>
        <div class="segmented" role="group" aria-label="分攤方式">
          <button type="button" class="seg-btn" data-split-type="equal">平分</button>
          <button type="button" class="seg-btn" data-split-type="custom">自訂</button>
        </div>
        <div id="bill-shares" class="bill-shares"></div>
        <p id="bill-remaining" class="hint" role="status"></p>
        <p class="field-error" data-error-for="shares"></p>
        <div id="bill-personal"></div>
        <div class="btn-row">
          <button type="submit" class="btn btn-primary">儲存這筆共同支出</button>
        </div>
      </form>`;
  }

  /** 依成員與分攤方式更新表單（付款人選單、分攤欄位、個人記帳選項） */
  function syncBillForm(g) {
    const ids = activeIds(g);
    const payer = $('bill-payer');
    const prevPayer = payer.value;
    payer.innerHTML = ids.map((id) => `<option value="${esc(id)}">${esc(nameOf(g, id))}</option>`).join('');
    payer.value = ids.includes(prevPayer) ? prevPayer : (myMemberId(g) || ids[0]);
    const date = $('bill-date');
    date.max = Utils.today();
    if (!date.value) date.value = Utils.today();
    document.querySelectorAll('#split-bill-form [data-split-type]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.splitType === splitType));
    });
    const me = myMemberId(g);
    $('bill-personal').innerHTML = me ? `
      <label class="switch-row" for="bill-include-me">
        <input type="checkbox" id="bill-include-me">
        <span>把我（${esc(nameOf(g, me))}）的分攤金額計入個人支出</span>
      </label>
      <div class="form-row-inline" id="bill-personal-cat-row" hidden>
        <label for="bill-personal-cat" class="label inline">個人支出類別</label>
        <select id="bill-personal-cat" class="input input-auto">
          ${Categories.all().map((c) => `<option value="${c.id}" ${c.id === DEFAULT_PERSONAL_CATEGORY ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
        </select>
      </div>
      <p class="muted small">只會記入你的分攤金額，不會把整筆共同支出算進個人支出。</p>` : '';
    renderShares(g);
  }

  function readAmount() {
    const raw = $('bill-amount').value.trim().replace(/,/g, '');
    return /^\d+$/.test(raw) ? Number(raw) : NaN;
  }

  function renderShares(g) {
    const ids = activeIds(g);
    const amount = readAmount();
    const box = $('bill-shares');
    if (splitType === 'equal') {
      if (!(amount > 0)) {
        box.innerHTML = `<p class="muted small">輸入金額後，會顯示 ${ids.length} 位成員各自的分攤金額。</p>`;
        $('bill-remaining').textContent = '';
        return;
      }
      const { shares } = SplitSettle.equalShares(amount, ids);
      box.innerHTML = `
        <ul class="split-list">${ids.map((id) => `<li><span>${esc(nameOf(g, id))}</span><strong>${shares[id]} 元</strong></li>`).join('')}</ul>`;
      $('bill-remaining').textContent = SplitSettle.equalExplanation(amount, ids, (id) => nameOf(g, id));
      return;
    }
    // 自訂：保留已輸入的值
    const prev = {};
    box.querySelectorAll('[data-share-id]').forEach((el) => { prev[el.dataset.shareId] = el.value; });
    box.innerHTML = `<div class="share-inputs">${ids.map((id) => `
      <label class="share-input">
        <span>${esc(nameOf(g, id))}</span>
        <input class="input" type="text" inputmode="numeric" data-share-id="${esc(id)}" value="${esc(prev[id] || '')}" placeholder="0" aria-label="${esc(nameOf(g, id))} 分攤金額">
      </label>`).join('')}</div>`;
    updateRemaining();
  }

  function readCustomShares() {
    const shares = {};
    let bad = false;
    document.querySelectorAll('#bill-shares [data-share-id]').forEach((el) => {
      const raw = el.value.trim();
      if (raw === '') { shares[el.dataset.shareId] = 0; return; }
      if (!/^\d+$/.test(raw)) { bad = true; shares[el.dataset.shareId] = NaN; return; }
      shares[el.dataset.shareId] = Number(raw);
    });
    return { shares, bad };
  }

  function updateRemaining() {
    if (splitType !== 'custom') return;
    const amount = readAmount();
    const { shares, bad } = readCustomShares();
    const el = $('bill-remaining');
    if (bad) { el.textContent = '分攤金額只能輸入整數'; el.className = 'hint remaining-off'; return; }
    const total = Object.values(shares).reduce((s, v) => s + v, 0);
    if (!(amount > 0)) { el.textContent = `已分配 ${total} 元（請先輸入總額）`; el.className = 'hint'; return; }
    const left = amount - total;
    el.textContent = left === 0 ? `已全部分配完（${total} / ${amount} 元）`
      : left > 0 ? `尚未分配 ${left} 元（${total} / ${amount} 元）` : `超出總額 ${-left} 元（${total} / ${amount} 元）`;
    el.className = `hint ${left === 0 ? 'remaining-ok' : 'remaining-off'}`;
  }

  function submitBill(g) {
    const form = $('split-bill-form');
    const ids = activeIds(g);
    const amount = readAmount();
    let shares;
    if (splitType === 'equal') shares = amount > 0 ? SplitSettle.equalShares(amount, ids).shares : {};
    else shares = readCustomShares().shares;
    const bill = {
      title: $('bill-title').value.trim(),
      amount,
      payerId: $('bill-payer').value,
      date: $('bill-date').value,
      splitType,
      shares,
    };
    const { valid, errors } = SplitSettle.validateBill(bill, ids, Utils.today());
    if (!valid) {
      UI.showFieldErrors(form, errors);
      UI.toast(Object.values(errors)[0], 'warn', 4000);
      return;
    }
    UI.clearFieldErrors(form);

    let personal = null;
    const include = $('bill-include-me');
    const me = myMemberId(g);
    if (include && include.checked && me) {
      const myShare = bill.shares[me] || 0;
      if (myShare > 0) personal = personalExpense(g, bill, myShare, $('bill-personal-cat').value);
    }
    Store.addSplitBill(g.id, bill, personal);
    UI.toast(personal ? `已儲存，並把你的 ${personal.amount} 元計入個人支出` : '已儲存共同支出', 'success');
    // 清空表單（保留付款人與分攤方式）
    $('bill-title').value = '';
    $('bill-amount').value = '';
    $('bill-date').value = Utils.today();
    if (include) { include.checked = false; $('bill-personal-cat-row').hidden = true; }
    renderShares(g);
  }

  function personalExpense(g, bill, myShare, categoryId) {
    return {
      date: bill.date,
      amount: myShare,
      categoryId: Categories.isValid(categoryId) ? categoryId : DEFAULT_PERSONAL_CATEGORY,
      itemName: Array.from(bill.title).slice(0, 30).join(''),
      note: Array.from(`分帳：${g.name}`).slice(0, 100).join(''),
      storeName: '',
      invoiceNumber: '',
      source: 'split',
      mealType: '',
      paymentMethod: null,
    };
  }

  /* ---------- 帳單列表 ---------- */
  function renderBills(g) {
    const bills = Store.listSplitBills(g.id).reverse();
    const me = myMemberId(g);
    const included = new Set(Store.listExpenses().filter((e) => e.splitBillId).map((e) => e.splitBillId));
    $('split-bills').innerHTML = `
      <h2>共同支出紀錄 <small class="muted">${bills.length} 筆</small></h2>
      ${bills.length ? `<ul class="bill-list">${bills.map((b) => {
        const shareText = Object.entries(b.shares || {}).filter(([, v]) => v > 0)
          .map(([id, v]) => `${esc(nameOf(g, id))} ${v}`).join('、');
        const myShare = me ? (b.shares || {})[me] || 0 : 0;
        let personal = '';
        if (!b.settlement && me && myShare > 0) {
          personal = included.has(b.id)
            ? '<span class="tag tag-ok">已計入個人支出</span>'
            : `<button type="button" class="btn btn-sm" data-include-bill="${esc(b.id)}">把我的 ${myShare} 元計入個人支出</button>`;
        }
        return `
          <li class="${b.settlement ? 'is-settlement' : ''}">
            <div class="bill-line">
              <strong>${esc(b.title)}</strong>
              <strong>${Utils.formatMoney(b.amount)}</strong>
            </div>
            <div class="muted small">${esc(b.date)} · ${esc(nameOf(g, b.payerId))} 付款 · ${b.settlement ? '結算紀錄' : b.splitType === 'equal' ? '平分' : '自訂'}</div>
            <div class="small">分攤：${shareText || '—'}</div>
            <div class="bill-actions">
              ${personal}
              ${isAdmin(g) ? `<button type="button" class="btn btn-sm btn-text" data-delete-bill="${esc(b.id)}">刪除</button>` : ''}
            </div>
          </li>`;
      }).join('')}</ul>` : '<p class="empty">還沒有共同支出。用上方表單記第一筆吧！</p>'}`;
  }

  function includeLater(g, billId) {
    const b = Store.getSplitBill(billId);
    const me = myMemberId(g);
    if (!b || !me) return;
    if (Store.listExpenses().some((e) => e.splitBillId === billId)) { UI.toast('這筆已經計入個人支出了', 'info'); return; }
    const myShare = (b.shares || {})[me] || 0;
    if (!(myShare > 0)) return;
    const body = document.createElement('div');
    body.innerHTML = `
      <p>會新增一筆 ${myShare} 元的個人支出（${esc(b.date)}・${esc(b.title)}），來源標示為「分帳」。</p>
      <label for="include-cat" class="label">個人支出類別</label>
      <select id="include-cat" class="input">${Categories.all().map((c) => `<option value="${c.id}" ${c.id === DEFAULT_PERSONAL_CATEGORY ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;
    UI.modal({
      title: '計入個人支出',
      body,
      actions: [
        { label: '取消', className: 'btn', onClick: (close) => close() },
        {
          label: '計入', className: 'btn btn-primary', onClick: (close) => {
            if (!Store.listExpenses().some((e) => e.splitBillId === billId)) {
              Store.addExpense({ ...personalExpense(g, b, myShare, body.querySelector('select').value), splitBillId: billId });
              UI.toast(`已把 ${myShare} 元計入個人支出`, 'success');
            }
            close();
          },
        },
      ],
    });
  }

  async function deleteBill(billId) {
    const b = Store.getSplitBill(billId);
    if (!b) return;
    const linked = Store.listExpenses().some((e) => e.splitBillId === billId);
    const ok = await UI.confirm({
      title: '刪除共同支出',
      message: `確定要刪除「${b.title}」（${b.amount} 元）嗎？${linked ? '\n個人支出中對應的那筆分攤紀錄也會一起刪除。' : ''}`,
      confirmText: '刪除',
    });
    if (!ok) return;
    Store.deleteSplitBill(billId);
    UI.toast('已刪除', 'success');
  }

  /* ---------- 事件 ---------- */
  function bindOnce() {
    if (bound) return;
    bound = true;
    const page = $('page-roommate');
    page.addEventListener('change', (e) => {
      const g = getCurrent();
      if (e.target.id === 'split-group-select') { setCurrent(e.target.value); creating = false; render('nav'); return; }
      if (e.target.id === 'bill-include-me') { $('bill-personal-cat-row').hidden = !e.target.checked; return; }
      if (e.target.name === 'split-me') return;
      if (g && e.target.id === 'bill-payer') UI.setFieldError($('split-bill-form'), 'payerId', '');
    });
    page.addEventListener('input', (e) => {
      const g = getCurrent();
      if (!g) return;
      if (e.target.id === 'bill-amount') { UI.setFieldError($('split-bill-form'), 'amount', ''); renderShares(g); }
      if (e.target.dataset.shareId) { UI.setFieldError($('split-bill-form'), 'shares', ''); updateRemaining(); }
      if (e.target.dataset.field && e.target.closest('#split-bill-form')) UI.setFieldError($('split-bill-form'), e.target.dataset.field, '');
    });
    page.addEventListener('submit', (e) => {
      if (e.target.id !== 'split-bill-form') return;
      e.preventDefault();
      const g = getCurrent();
      if (g) submitBill(g);
    });
    page.addEventListener('click', (e) => {
      const t = e.target;
      const g = getCurrent();
      if (t.id === 'split-new-group') { creating = true; render('nav'); return; }
      if (t.id === 'split-create-cancel') { creating = false; render('nav'); return; }
      if (t.id === 'split-create-add') { addCreateRow(''); return; }
      if (t.id === 'split-create-save') { saveCreate(); return; }
      if (t.closest('[data-remove-row]')) {
        const rows = $('split-create-members').children;
        if (rows.length > 2) t.closest('.split-member-row').remove();
        else UI.setFieldError($('split-create'), 'members', '至少需要 2 位成員');
        return;
      }
      if (!g) return;
      const typeBtn = t.closest('[data-split-type]');
      if (typeBtn) { splitType = typeBtn.dataset.splitType; syncBillForm(g); UI.setFieldError($('split-bill-form'), 'shares', ''); return; }
      if (t.id === 'split-add-member-btn') { addMember(g); return; }
      const rm = t.closest('[data-remove-member]');
      if (rm) { removeMember(g, rm.dataset.removeMember); return; }
      const st = t.closest('[data-settle-from]');
      if (st) { markSettled(g, st.dataset.settleFrom, st.dataset.settleTo, Number(st.dataset.settleAmount)); return; }
      const inc = t.closest('[data-include-bill]');
      if (inc) { includeLater(g, inc.dataset.includeBill); return; }
      const del = t.closest('[data-delete-bill]');
      if (del) deleteBill(del.dataset.deleteBill);
    });
    page.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.id === 'split-add-member') { e.preventDefault(); const g = getCurrent(); if (g) addMember(g); }
    });
  }

  return { render };
})();
