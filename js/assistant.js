/**
 * assistant.js
 * 職責：AI 助理頁 —— 用對話的方式詢問花費、取得省錢建議。
 *
 * ⚠️ 不呼叫任何 AI 模型或付費 API：助理在瀏覽器裡用規則（關鍵字判斷意圖 + 計算記帳資料）回答，
 *    資料不會傳到外部服務。能回答的問題類型：
 *    花了多少（可指定期間、類別、品項）、哪一類花最多、還能花多少、與上一期比較、
 *    平均、次數、每餐預算、願望清單、省錢建議。聽不懂時會列出可以怎麼問。
 * 語氣保持中性：只陳述數字與可行的做法，不責備。
 *
 * 畫面有兩個入口、共用同一段對話：導覽列的「AI 助理」頁，以及首頁右下角的小頭像（迷你對話框）。
 */
const Assistant = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = Utils.escapeHtml;
  const money = (n) => Utils.formatMoney(Math.round(n));
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const MAX_MESSAGES = 60;
  const messages = []; // { role: 'user' | 'bot', html }
  let listening = null;

  /* =========================================================
     一、理解問題：期間、類別、品項、意圖
     ========================================================= */
  function parseNumber(s) {
    if (/^\d+$/.test(s)) return Number(s);
    const n = Voice.chineseToNumber(s);
    return isFinite(n) ? n : NaN;
  }

  /** 期間：今天、昨天、本週、上週、本月、上個月、最近 N 天、今年；沒提到就是本月 */
  function detectPeriod(t) {
    const today = Utils.today();
    const month = Utils.currentMonth();
    const day = Number(today.slice(8));
    const lastN = t.match(/(?:最近|近|過去)\s*([\d零〇一二兩三四五六七八九十]+)\s*(?:天|日)/);
    if (lastN) {
      const n = Math.min(Math.max(parseNumber(lastN[1]) || 7, 1), 366);
      const start = Utils.addDays(today, -(n - 1));
      return { start, end: today, label: `最近 ${n} 天`, prev: { start: Utils.addDays(start, -n), end: Utils.addDays(start, -1), label: `再之前的 ${n} 天` } };
    }
    if (/昨天|昨日/.test(t)) {
      const y = Utils.addDays(today, -1);
      return { start: y, end: y, label: '昨天', prev: { start: Utils.addDays(y, -1), end: Utils.addDays(y, -1), label: '前天' } };
    }
    if (/今天|今日/.test(t)) {
      const y = Utils.addDays(today, -1);
      return { start: today, end: today, label: '今天', prev: { start: y, end: y, label: '昨天' } };
    }
    if (/上週|上周|上禮拜|上星期/.test(t)) {
      const w = Utils.weekRange(Utils.addDays(today, -7));
      const pw = Utils.weekRange(Utils.addDays(today, -14));
      return { ...w, label: '上週', prev: { ...pw, label: '上上週' } };
    }
    if (/這週|本週|這周|本周|這禮拜|這星期|這個禮拜/.test(t)) {
      const w = Utils.weekRange(today);
      const offset = (Utils.parseDate(today).getDay() + 6) % 7;
      return { start: w.start, end: today, label: '本週', prev: { start: Utils.addDays(w.start, -7), end: Utils.addDays(w.start, -7 + offset), label: '上週同期' } };
    }
    if (/上個月|上月/.test(t)) {
      const m = Utils.addMonths(month, -1);
      const pm = Utils.addMonths(month, -2);
      return { ...Utils.monthRange(m), label: Utils.formatMonth(m), prev: { ...Utils.monthRange(pm), label: Utils.formatMonth(pm) } };
    }
    if (/今年|這一年/.test(t)) {
      const y = today.slice(0, 4);
      return { start: `${y}-01-01`, end: today, label: `${y} 年`, prev: { start: `${Number(y) - 1}-01-01`, end: `${Number(y) - 1}${today.slice(4)}`, label: '去年同期' } };
    }
    // 預設：本月到今天；比較對象是上個月的同一段日期
    const pm = Utils.addMonths(month, -1);
    const pDays = Math.min(day, Utils.daysInMonth(pm));
    return {
      start: `${month}-01`, end: today, label: '本月', isMonth: true,
      prev: { start: `${pm}-01`, end: `${pm}-${String(pDays).padStart(2, '0')}`, label: '上個月同期' },
    };
  }

  /** 品項：比對記帳紀錄裡出現過的品項名稱（取最長的） */
  function detectItem(t) {
    const names = new Set(Store.listExpenses().map((e) => e.itemName).filter((n) => n && Array.from(n).length >= 2));
    let best = '';
    names.forEach((n) => { if (t.includes(n) && n.length > best.length) best = n; });
    return best;
  }

  const INTENTS = [
    ['greet', /^(你好|哈囉|嗨|hi|hello|安安)/i],
    ['help', /(你會|可以問|能問|能做什麼|會做什麼|怎麼用|說明|幫助|help)/i],
    ['advice', /(建議|省錢|怎麼省|如何省|諮詢|該怎麼|怎麼辦|節省|控制|少花|理財)/],
    ['meal', /(每餐|餐費|一餐)/],
    ['remaining', /(還能花|還可以花|剩多少|剩下|剩餘|還剩|預算還有|夠不夠|夠用)/],
    ['compare', /(比較|比上|跟上|和上|相比|差多少|增加|減少|變多|變少)/],
    ['wish', /(願望|省下|冷靜期)/],
    ['top', /(最多|哪一類|哪類|哪個類別|排行|前三|前五|前幾|主要花|大宗)/],
    ['average', /(平均)/],
    ['count', /(幾次|幾筆|次數|多少次|多少筆)/],
    ['total', /(花了|花多少|總共|支出|多少錢|開銷|消費|花費|用了多少)/],
  ];
  function detectIntent(t, hasFilter) {
    for (const [name, re] of INTENTS) if (re.test(t)) return name;
    return hasFilter ? 'total' : 'unknown';
  }

  /* =========================================================
     二、計算
     ========================================================= */
  function listIn(range, filter) {
    return Store.listExpenses(range).filter((e) => (!filter.categoryId || e.categoryId === filter.categoryId)
      && (!filter.item || e.itemName === filter.item));
  }
  const sumOf = (list) => Utils.round2(Utils.sum(list.map((e) => e.amount)));
  const rangeText = (r) => (r.start === r.end ? Utils.formatDate(r.start) : `${Utils.formatDate(r.start)}～${Utils.formatDate(r.end)}`);
  function filterName(f) {
    if (f.item) return `「${f.item}」`;
    if (f.categoryId) return `「${Categories.get(f.categoryId).name}」`;
    return '';
  }
  function byCategory(list) {
    const m = {};
    list.forEach((e) => { m[e.categoryId] = Utils.round2((m[e.categoryId] || 0) + e.amount); });
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  }
  function byItem(list) {
    const m = new Map();
    list.forEach((e) => {
      const cur = m.get(e.itemName) || { name: e.itemName, total: 0, count: 0 };
      cur.total = Utils.round2(cur.total + e.amount);
      cur.count += 1;
      m.set(e.itemName, cur);
    });
    return [...m.values()].sort((a, b) => b.total - a.total);
  }
  const p = (text) => `<p>${text}</p>`;
  const ul = (items) => `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>`;

  /* =========================================================
     三、回答
     ========================================================= */
  function answerTotal(period, f) {
    const list = listIn(period, f);
    const name = filterName(f);
    if (!list.length) return p(`${esc(period.label)}（${rangeText(period)}）${name ? `沒有${esc(name)}的紀錄` : '還沒有記帳紀錄'}。`);
    let html = p(`${esc(period.label)}（${rangeText(period)}）${esc(name)}共花了 <strong>${money(sumOf(list))}</strong>，${list.length} 筆。`);
    if (!f.categoryId && !f.item) {
      html += p('花最多的類別：') + ul(byCategory(list).slice(0, 3).map(([id, v]) => `${esc(Categories.get(id).name)} ${money(v)}`));
    } else if (!f.item) {
      html += p('主要品項：') + ul(byItem(list).slice(0, 3).map((x) => `${esc(x.name)} ${money(x.total)}（${x.count} 次）`));
    }
    return html;
  }

  function answerTop(period, f) {
    const list = listIn(period, f);
    if (!list.length) return p(`${esc(period.label)}還沒有紀錄。`);
    const total = sumOf(list);
    const cats = byCategory(list).slice(0, 5);
    let html = p(`${esc(period.label)}（${rangeText(period)}）支出排行：`);
    if (!f.categoryId && !f.item) {
      html += ul(cats.map(([id, v], i) => `${i + 1}. ${esc(Categories.get(id).name)} ${money(v)}（${Utils.formatPercent(v / total)}）`));
    }
    html += p('花最多的品項：') + ul(byItem(list).slice(0, 3).map((x) => `${esc(x.name)} ${money(x.total)}（${x.count} 次）`));
    return html;
  }

  function answerRemaining(f) {
    const month = Utils.currentMonth();
    const b = Budget.getForMonth(month);
    if (!b) return p('還沒有設定月預算。到「設定 → 月預算設定」填入生活費與儲蓄目標後，我就能算出還能花多少。');
    const daysLeft = Utils.daysInMonth(month) - Number(Utils.today().slice(8)) + 1;
    if (f.categoryId) {
      const s = Budget.categoryStatus(month, f.categoryId);
      const name = Categories.get(f.categoryId).name;
      if (!s.hasBudget) return p(`「${esc(name)}」本月沒有分配預算，目前已花 ${money(s.spent)}。`);
      return s.remaining >= 0
        ? p(`「${esc(name)}」本月預算 ${money(s.budget)}，已花 ${money(s.spent)}，還剩 <strong>${money(s.remaining)}</strong>；本月還有 ${daysLeft} 天，平均每天約 ${money(s.remaining / daysLeft)}。`)
        : p(`「${esc(name)}」本月預算 ${money(s.budget)}，已花 ${money(s.spent)}，超出 ${money(-s.remaining)}。`);
    }
    const spendable = Budget.spendable(b);
    const spent = Budget.monthTotal(month);
    const remaining = spendable - spent;
    return remaining >= 0
      ? p(`本月可花費 ${money(spendable)}，已花 ${money(spent)}，還剩 <strong>${money(remaining)}</strong>。本月還有 ${daysLeft} 天（含今天），平均每天約可花 ${money(remaining / daysLeft)}。`)
      : p(`本月可花費 ${money(spendable)}，已花 ${money(spent)}，超出 ${money(-remaining)}。接下來可以先放緩非必要的支出。`);
  }

  function answerCompare(period, f) {
    const cur = listIn(period, f);
    const prev = listIn(period.prev, f);
    const a = sumOf(cur);
    const b = sumOf(prev);
    const name = filterName(f);
    let html = p(`${esc(period.label)}（${rangeText(period)}）${esc(name)}花了 ${money(a)}；${esc(period.prev.label)}（${rangeText(period.prev)}）花了 ${money(b)}。`);
    if (b > 0) {
      const diff = a - b;
      html += p(diff === 0 ? '兩段期間一樣多。'
        : `${diff > 0 ? '增加' : '減少'}了 <strong>${money(Math.abs(diff))}</strong>（${Utils.formatPercent(Math.abs(diff) / b)}）。`);
    }
    if (!f.categoryId && !f.item && (cur.length || prev.length)) {
      const m = {};
      cur.forEach((e) => { m[e.categoryId] = (m[e.categoryId] || 0) + e.amount; });
      prev.forEach((e) => { m[e.categoryId] = (m[e.categoryId] || 0) - e.amount; });
      const changes = Object.entries(m).filter(([, v]) => Math.abs(v) >= 1).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 3);
      if (changes.length) {
        html += p('變化最大的類別：') + ul(changes.map(([id, v]) => `${esc(Categories.get(id).name)} ${v > 0 ? '多了' : '少了'} ${money(Math.abs(v))}`));
      }
    }
    return html;
  }

  function answerAverage(period, f) {
    const list = listIn(period, f);
    if (!list.length) return p(`${esc(period.label)}沒有可以計算的紀錄。`);
    if (f.item || f.categoryId) {
      return p(`${esc(period.label)}${esc(filterName(f))}平均每筆 <strong>${money(sumOf(list) / list.length)}</strong>（${list.length} 筆，共 ${money(sumOf(list))}）。`);
    }
    const days = Math.round((Utils.parseDate(period.end) - Utils.parseDate(period.start)) / 86400000) + 1;
    return p(`${esc(period.label)}（${days} 天）平均每天花 <strong>${money(sumOf(list) / days)}</strong>，平均每筆 ${money(sumOf(list) / list.length)}。`);
  }

  function answerCount(period, f) {
    const list = listIn(period, f);
    return p(`${esc(period.label)}（${rangeText(period)}）${esc(filterName(f))}共有 <strong>${list.length}</strong> 筆紀錄${list.length ? `，合計 ${money(sumOf(list))}` : ''}。`);
  }

  function answerMeal() {
    const r = MealBudget.compute();
    if (!r.hasBudget) return p('還沒有設定月預算，無法計算每餐可用金額。');
    let html = p(`剩餘餐費 ${money(r.remaining)}，剩下 ${r.remainingMeals} 餐，每餐可用約 <strong>${r.perMeal === null ? '—' : money(r.perMeal)}</strong>。`);
    html += p(r.average === null ? '平均每餐價格：資料不足，尚無法判斷。' : `你最近 30 天的平均每餐（中位數）是 ${money(r.average)}。`);
    if (r.message) html += p(esc(r.message));
    return html;
  }

  function answerWish() {
    const all = Store.listWishes();
    const saved = Number(Store.getProfile().savedTotal) || 0;
    const cooling = all.filter((w) => w.status === 'cooling').length;
    const due = all.filter((w) => w.status === 'due');
    let html = p(`願望清單目前已省下 <strong>${money(saved)}</strong>；冷靜中 ${cooling} 項。`);
    if (due.length) html += p(`有 ${due.length} 個願望的冷靜期結束了：${due.map((w) => `「${esc(w.name)}」`).join('、')}，可以到願望清單決定要不要買。`);
    return html;
  }

  /** 省錢建議：依實際資料產生，最多 4 點 */
  function answerAdvice() {
    const today = Utils.today();
    const month = Utils.currentMonth();
    const day = Number(today.slice(8));
    const daysInMonth = Utils.daysInMonth(month);
    const tips = [];
    const b = Budget.getForMonth(month);
    const monthList = Store.listExpenses({ start: `${month}-01`, end: today });
    if (!Store.listExpenses().length) return p('目前還沒有記帳資料。先記幾天，我就能依你的花費給建議。');

    // 1. 整月速度
    if (b) {
      const spendable = Budget.spendable(b);
      const spent = sumOf(monthList);
      const projected = (spent / day) * daysInMonth;
      const left = daysInMonth - day + 1;
      if (projected > spendable && spendable > spent) {
        tips.push(`照目前的速度，本月預估會花 ${money(projected)}，比可花費 ${money(spendable)} 多約 ${money(projected - spendable)}。接下來平均每天控制在 ${money((spendable - spent) / left)} 以內，就能守住本月預算。`);
      } else if (spent >= spendable) {
        tips.push(`本月已花 ${money(spent)}，超過可花費 ${money(spendable)}。剩下 ${left} 天可以先以必要支出為主。`);
      } else {
        tips.push(`照目前的速度，本月預估花 ${money(projected)}，在可花費 ${money(spendable)} 之內，維持下去就可以。`);
      }
      // 2. 類別進度比月份進度快
      const ratioOfMonth = day / daysInMonth;
      const fast = Categories.all()
        .map((c) => ({ c, s: Budget.categoryStatus(month, c.id) }))
        .filter(({ s }) => s.hasBudget && s.spent / s.budget > Math.max(ratioOfMonth * 1.25, ratioOfMonth + 0.15))
        .sort((x, y) => y.s.spent / y.s.budget - x.s.spent / x.s.budget)
        .slice(0, 2);
      fast.forEach(({ c, s }) => {
        tips.push(`「${c.name}」已用掉本月預算的 ${Utils.formatPercent(s.spent / s.budget)}，但這個月才過了 ${Utils.formatPercent(ratioOfMonth)}，可以多留意這一類。`);
      });
    } else {
      tips.push('還沒有設定月預算。設定後我可以幫你看每一類的進度，提早發現容易超支的地方。');
    }

    // 3. 常買的小額品項（三餐與交通、帳單等必要支出不列入）
    const ESSENTIAL = ['transport', 'bills', 'health', 'education', 'grocery', 'family', 'work'];
    const MEAL_NAMES = ['早餐', '午餐', '晚餐', '早午餐'];
    const recent = Store.listExpenses({ start: Utils.addDays(today, -29), end: today })
      .filter((e) => !e.mealType && !MEAL_NAMES.includes(e.itemName) && !ESSENTIAL.includes(e.categoryId));
    const frequent = byItem(recent).filter((x) => x.count >= 6 && x.total / x.count <= 300)
      .sort((x, y) => y.total - x.total)[0];
    if (frequent) {
      const avg = frequent.total / frequent.count;
      tips.push(`最近 30 天「${frequent.name}」買了 ${frequent.count} 次，共 ${money(frequent.total)}。如果每週少買 2 次，一個月大約可以省 ${money(avg * 8)}。`);
    }

    // 4. 訂閱
    const subs = monthList.filter((e) => e.categoryId === 'subscription');
    if (subs.length) {
      const names = [...new Set(subs.map((e) => e.itemName))];
      tips.push(`本月訂閱共 ${money(sumOf(subs))}（${names.join('、')}），可以檢查是不是每一個都還常用。`);
    }

    // 5. 每餐預算
    const meal = MealBudget.compute();
    if (meal.hasBudget && meal.level === 'danger') tips.push(meal.message);

    // 6. 願望清單
    const due = Store.listWishes().filter((w) => w.status === 'due').length;
    if (due) tips.push(`有 ${due} 個願望的冷靜期結束了，決定前可以先看看本月還剩多少預算。`);

    return p('依你的記帳資料，我整理了幾點：') + ul(tips.slice(0, 4).map(esc));
  }

  function helpHtml() {
    return p('你可以這樣問我：') + ul([
      '這個月花了多少？／上週花了多少？',
      '飲料這個月花多少？（可以指定類別或品項）',
      '哪一類花最多？',
      '還能花多少？／交通預算還剩多少？',
      '跟上個月比呢？',
      '午餐平均多少錢？',
      '每餐還能花多少？',
      '給我省錢建議',
    ].map(esc)) + p('<span class="muted small">我在你的瀏覽器裡用規則分析記帳資料，不會把資料傳到外部 AI 服務，所以只能回答跟記帳有關的問題。</span>');
  }

  function answer(question) {
    const t = String(question || '').trim();
    if (!t) return helpHtml();
    // 「跟上個月比」的「上個月」是比較對象，不是要查的期間：改查本期（本月 / 本週 / 今天）
    const compareTarget = t.match(/(跟|和|比|與|相較於?|對比)\s*(上個?月|上週|上周|上禮拜|上星期|昨天)/);
    let periodText = t;
    if (compareTarget) {
      const map = { 昨天: '今天', 上週: '本週', 上周: '本週', 上禮拜: '本週', 上星期: '本週' };
      periodText = t.replace(compareTarget[0], ` ${map[compareTarget[2]] || '本月'} `);
    }
    const period = detectPeriod(periodText);
    const item = detectItem(t);
    const categoryId = item ? '' : Voice.matchCategory(t);
    const f = { item, categoryId };
    switch (detectIntent(t, Boolean(item || categoryId))) {
      case 'greet': return p('你好！我可以幫你查花費、看預算，也可以給省錢建議。') + helpHtml();
      case 'help': return helpHtml();
      case 'advice': return answerAdvice();
      case 'remaining': return answerRemaining(f);
      case 'compare': return answerCompare(period, f);
      case 'meal': return answerMeal();
      case 'wish': return answerWish();
      case 'top': return answerTop(period, f);
      case 'average': return answerAverage(period, f);
      case 'count': return answerCount(period, f);
      case 'total': return answerTotal(period, f);
      default: return p('這個問題我還不太會回答。') + helpHtml();
    }
  }

  /* =========================================================
     四、畫面
     ========================================================= */
  function push(role, html) {
    messages.push({ role, html });
    while (messages.length > MAX_MESSAGES) messages.shift();
    renderLog();
  }

  function renderLog() {
    const html = messages.map((m) => `<div class="chat-msg chat-${m.role}"><div class="chat-bubble">${m.html}</div></div>`).join('');
    document.querySelectorAll('[data-assistant-log]').forEach((log) => {
      log.innerHTML = html;
      log.scrollTop = log.scrollHeight;
    });
  }

  function suggestions() {
    const month = Utils.currentMonth();
    const top = byItem(Store.listExpenses({ start: `${month}-01`, end: Utils.today() }))[0];
    const list = ['這個月花了多少？', '哪一類花最多？', '還能花多少？', '跟上個月比呢？', '給我省錢建議'];
    if (top) list.splice(3, 0, `${top.name}這個月花多少？`);
    return list;
  }

  function renderSuggestions() {
    const html = suggestions().map((q) => `<button type="button" class="chip" data-ask="${esc(q)}">${esc(q)}</button>`).join('');
    document.querySelectorAll('[data-assistant-suggest]').forEach((box) => { box.innerHTML = html; });
  }

  function ask(q) {
    const text = String(q || '').trim();
    if (!text) return;
    push('user', esc(text));
    let html;
    try {
      html = answer(text);
    } catch (err) {
      console.error(err);
      html = p('計算時發生錯誤，請換個說法再問一次。');
    }
    push('bot', html);
    document.querySelectorAll('[data-assistant-input]').forEach((input) => { input.value = ''; });
  }

  /* ---------- 首頁右下角的小頭像與迷你對話框 ---------- */
  function setPop(open) {
    $('assistant-pop').hidden = !open;
    $('assistant-fab').setAttribute('aria-expanded', String(open));
    $('assistant-fab').classList.toggle('is-open', open);
    if (open) {
      if (!messages.length) greet();
      renderSuggestions();
      renderLog();
      setTimeout(() => $('assistant-pop-input').focus(), 30);
    }
  }

  /* ---------- 用說的問 ---------- */
  function micSupported() { return Boolean(Recognition) && window.isSecureContext; }
  function listen() {
    if (listening) { listening.stop(); return; }
    if (!micSupported()) { UI.toast('此瀏覽器不支援語音輸入，請改用打字', 'warn'); return; }
    const r = new Recognition();
    r.lang = 'zh-TW';
    r.continuous = false;
    r.interimResults = false;
    r.onresult = (e) => {
      const t = e.results && e.results[0] && e.results[0][0] ? e.results[0][0].transcript : '';
      if (t.trim()) ask(t);
    };
    r.onerror = (e) => { if (e.error !== 'aborted' && e.error !== 'no-speech') UI.toast('語音辨識失敗，請改用打字', 'warn'); };
    r.onend = () => { listening = null; $('assistant-mic').setAttribute('aria-pressed', 'false'); $('assistant-mic').classList.remove('is-listening'); };
    listening = r;
    $('assistant-mic').setAttribute('aria-pressed', 'true');
    $('assistant-mic').classList.add('is-listening');
    try { r.start(); } catch (err) { listening = null; }
  }

  function init() {
    document.addEventListener('submit', (e) => {
      const form = e.target.closest('[data-assistant-form]');
      if (!form) return;
      e.preventDefault();
      ask(form.querySelector('[data-assistant-input]').value);
    });
    document.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-assistant-suggest] [data-ask]');
      if (chip) ask(chip.dataset.ask);
    });
    $('assistant-fab').addEventListener('click', () => setPop($('assistant-pop').hidden));
    $('assistant-pop-close').addEventListener('click', () => setPop(false));
    $('assistant-pop').addEventListener('click', (e) => { if (e.target.closest('[data-nav]')) setPop(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('assistant-pop').hidden) setPop(false); });
    window.addEventListener('hashchange', () => setPop(false));
    $('assistant-mic').addEventListener('click', listen);
    $('assistant-clear').addEventListener('click', () => { messages.length = 0; greet(); });
  }

  function greet() {
    push('bot', p('嗨！我是記帳助理。可以問我花了多少、哪一類花最多、還能花多少，或請我給省錢建議。'));
  }

  function render(reason) {
    if (!messages.length) greet();
    renderSuggestions();
    $('assistant-mic').hidden = !micSupported();
    if (reason === 'nav') {
      renderLog();
      if (window.matchMedia('(min-width: 768px)').matches) $('assistant-input').focus();
    }
  }

  return { init, render, answer, detectPeriod };
})();
