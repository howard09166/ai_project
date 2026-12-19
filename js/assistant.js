/**
 * assistant.js
 * 職責：AI 助理頁 —— 用對話的方式詢問花費、取得省錢建議。
 *
 * ⚠️ 不呼叫任何 AI 模型或付費 API：助理在瀏覽器裡用規則 + 語意比對（assistant-kb.js）理解問題，再計算記帳資料回答，
 *    資料不會傳到外部服務。能回答的問題類型：
 *    花了多少（可指定期間、類別、品項）、哪一類花最多、還能花多少、與上一期比較、
 *    平均、次數、每餐預算、願望清單、省錢建議。聽不懂時會列出可以怎麼問。
 *    深入分析（整體健檢、為什麼變多、月底預估、單一品項習慣、存錢計畫）由 insights.js 計算，
 *    這裡負責判斷問題與排版；每份分析都附「我怎麼算的」，說明用了哪些資料與算法。
 *    使用者可以說「我不想少喝手搖飲」讓助理記住偏好，之後的建議不會再列入。
 *    假設情境：「如果我買了 2000 元的東西，下週要怎麼調整？」「如果每週多花 300 呢？」
 *    該不該買：「我該不該買 3000 的耳機？」用假設情境的計算給出判斷。
 *    理財常識與 App 使用說明（外食怎麼省、分期好嗎、怎麼分帳…）由 assistant-kb.js 的知識庫回答。
 *    對話記憶：「那上個月呢？」「詳細一點」會接著上一題回答；每個回答下方附建議追問。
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
    ['prefsReset', /(重設|清除|忘記|取消|刪除).{0,4}(偏好|記住|記得|目標)/],
    ['prefsShow', /(你記得|記住了?什麼|我的偏好|有哪些偏好)/],
    ['keep', /(不想|不要|不會|別|不打算|不用)(再)?(被)?(建議我?|叫我|要我)?(少|減少|戒|省|砍|停)/],
    ['plan', /(存|省)[^\d零〇一二兩三四五六七八九十百千萬]{0,4}[\d零〇一二兩三四五六七八九十百千萬][\d,零〇一二兩三四五六七八九十百千萬]*\s*(元|塊)?/],
    ['help', /(你會|可以問|能問|能做什麼|會做什麼|怎麼用|說明|幫助|help)/i],
    ['why', /(為什麼|為何|原因|怎麼會|怎麼這麼|怎麼那麼)/],
    ['forecast', /(月底|預測|預估|會不會超|會超支|撐得到|撐到)/],
    ['analyze', /(分析|診斷|健檢|檢查一下|看看我的|整體|狀況|習慣|報告|規劃)/],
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
  /**
   * 數字：阿拉伯數字（可有逗號、千 / 萬 / k）或中文數字。
   * 後面接「杯、次、個…」的是數量，不是金額；中文數字至少 10 才當金額（避免「一下」「一點」）。
   * @returns {{amount:number, count:number}} 第一個金額與第一個數量（沒有時為 NaN）
   */
  const COUNT_UNIT = /^\s*(杯|次|個|件|份|天|日|週|周|小時|堂|瓶|包|張|頓|餐|月|年|號|點|趟|雙|台|支)/;
  function parseNumbers(t) {
    const found = [];
    const ar = /(\d[\d,]*(?:\.\d+)?)\s*(萬|千|[kK])?/g;
    let m;
    while ((m = ar.exec(t))) {
      let n = Number(m[1].replace(/,/g, ''));
      if (m[2] === '萬') n *= 10000;
      else if (m[2]) n *= 1000;
      found.push({ index: m.index, n, isCount: !m[2] && COUNT_UNIT.test(t.slice(m.index + m[0].length)), cn: false });
    }
    const cn = /[零〇一二兩三四五六七八九十百千萬]+/g;
    while ((m = cn.exec(t))) {
      const n = Voice.chineseToNumber(m[0]);
      if (isFinite(n)) found.push({ index: m.index, n, isCount: COUNT_UNIT.test(t.slice(m.index + m[0].length)), cn: true });
    }
    found.sort((x, y) => x.index - y.index);
    const money = found.find((x) => !x.isCount && x.n > 0 && (!x.cn || x.n >= 10));
    const count = found.find((x) => x.isCount && x.n > 0);
    return { amount: money ? money.n : NaN, count: count ? count.n : NaN };
  }
  const parseAmount = (t) => parseNumbers(t).amount;
  /** 每天 / 每週 / 每月（要出現在金額前面附近才算） */
  function parseRecurring(t) {
    const m = t.match(/每\s*(天|日|週|周|個?禮拜|星期|個?月)/);
    if (!m) return null;
    if (/天|日/.test(m[1])) return 'day';
    if (/月/.test(m[1])) return 'month';
    return 'week';
  }
  const WHATIF_RE = /(如果|假如|要是|假設|萬一|打算|想要?買|若是?)/;
  const WHATIF_SPENT_RE = /(買了|花了|多花|刷了|付了).{0,12}(調整|怎麼辦|怎麼花|要怎麼|影響|還夠|夠不夠)/;
  function isWhatIf(t) {
    if (/(多存|存下|存到|想存|要存)/.test(t)) return false; // 那是存錢計畫
    const nums = parseNumbers(t);
    if (WHATIF_RE.test(t)) return nums.amount > 0 || nums.count > 0 || /(調整|怎麼辦|影響)/.test(t);
    return WHATIF_SPENT_RE.test(t) && nums.amount > 0;
  }

  /* ---------- 語意路由：規則 + 範例問法（和知識庫一起比對） ---------- */
  // 每個資料類問題的「範例問法」；比對時：相似度 + 關鍵字規則命中的加分
  const EXAMPLES = {
    greet: ['你好', '哈囉', '嗨', '早安', '安安'],
    prefsReset: ['重設偏好', '忘記我的偏好'], prefsShow: ['你記得什麼', '我的偏好有哪些'],
    keep: ['我不想少喝手搖飲', '不要叫我少吃宵夜'], plan: ['我想每月多存 2000', '幫我省 1000 元'],
    help: ['你會做什麼', '可以問你什麼', '怎麼用這個助理', '有哪些功能'],
    why: ['為什麼這個月花比較多', '為什麼花這麼多', '花費變多的原因', '怎麼會花這麼多'],
    forecast: ['月底會花多少', '會不會超支', '撐得到月底嗎', '預估這個月總共會花多少'],
    analyze: ['幫我分析我的花費', '看看我的消費狀況', '花費健檢', '幫我檢查一下這個月'],
    advice: ['給我省錢建議', '我要怎麼省錢', '怎麼少花一點', '有什麼省錢的方法', '幫我省一點錢'],
    meal: ['每餐還能花多少', '一餐可以花多少', '餐費還剩多少'],
    remaining: ['還能花多少', '預算還剩多少', '交通預算還剩多少', '錢還夠嗎'],
    compare: ['跟上個月比呢', '比上週多還是少', '和上個月相比'],
    wish: ['願望清單有什麼', '冷靜期結束了嗎', '我省下多少錢'],
    top: ['哪一類花最多', '花最多的是什麼', '支出排行', '前三名是什麼'],
    average: ['平均一天花多少', '午餐平均多少錢'],
    count: ['這個月喝了幾次手搖飲', '記了幾筆', '吃了幾次早餐'],
    total: ['這個月花了多少', '上週花了多少', '今天花了多少錢', '總共花多少'],
  };
  const BUY_RE = /(該不該|要不要|可不可以|能不能|值不值得|適不適合|可以)\s*買|買.{0,14}(好嗎|可以嗎|划算嗎|值得嗎|適合嗎)/;
  const ROUTES = [
    ...INTENTS.map(([id, re], i) => ({ id, re, ex: EXAMPLES[id] || [], bonus: 0.3 + (INTENTS.length - i) * 0.004 })),
    ...AssistantKB.ENTRIES.map((e) => ({ id: e.id, re: e.kw, ex: e.ex, bonus: 0.3, kb: e })),
  ];
  const PERIOD_WORD = /(最近|近|過去)\s*[\d零〇一二兩三四五六七八九十]+\s*(天|日)|昨天|昨日|今天|今日|上週|上周|上禮拜|上星期|這週|本週|這周|本周|這禮拜|這星期|上個?月|今年|這一年|這個月|本月/;
  const ACCEPT = 0.3;
  // 問的是「自己的數字」（花多少、幾次、分析…）時，優先用記帳資料回答，而不是一般常識
  const DATA_Q = /(花了|花多少|多少錢|幾次|幾筆|平均|還剩|剩多少|排行|最多|分析|報告)/;
  const HOW_Q = /(怎麼|如何|建議|為什麼|該不該|要不要|好嗎)/;
  let routeIndex = null;
  /** 依相似度排序所有可能的主題（分數 = 範例問法相似度 + 關鍵字加分；問自己的數字時一般常識減分） */
  function rankRoutes(t, hasFilter = false) {
    const askData = DATA_Q.test(t) || (hasFilter && PERIOD_WORD.test(t)); // 「上個月的飲料」也是問數字
    if (!routeIndex) routeIndex = AssistantKB.createIndex(ROUTES);
    const sim = new Map(routeIndex.rank(t).map((x) => [x.route, x.score]));
    const kbPenalty = askData && !HOW_Q.test(t) ? (hasFilter ? 0.4 : 0.2) : 0;
    return ROUTES.map((route) => ({ route, score: (sim.get(route) || 0) + (route.re && route.re.test(t) ? route.bonus : 0) - (route.kb ? kbPenalty : 0) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
  }

  const MORE_RE = /^(再)?(詳細|仔細|具體)(一點|說明)?|^(多|再多)說一點|^還有(呢|嗎|其他的?嗎?)|^然後呢|^舉個?例子?|^更多/;
  const FOLLOW_RE = /^(那|那麼|那如果|換成|改成|如果是|那換)/;
  const REUSABLE = ['total', 'top', 'average', 'count', 'compare', 'remaining'];
  let last = null; // 上一題：{ id, kb, period, f } —— 讓「那上個月呢？」「詳細一點」可以接著回答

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

  /* =========================================================
     三之二、深入分析（計算在 insights.js）
     ========================================================= */
  const TONE_ICON = { good: '🌱', watch: '👀', info: '💡' };
  const section = (title, inner) => `<h4>${title}</h4>${inner}`;
  const report = (inner) => `<div class="ai-report">${inner}</div>`;
  const whyBox = (notes) => `<details class="ai-why"><summary>我怎麼算的</summary><ul>${notes.map((n) => `<li>${n}</li>`).join('')}</ul></details>`;
  const findingsHtml = (list) => `<ul class="ai-findings">${list.map((f) => `<li><span aria-hidden="true">${TONE_ICON[f.tone]}</span><span>${f.text}</span></li>`).join('')}</ul>`;
  function actionsHtml(list) {
    return `<ol class="ai-actions">${list.map((a) => `<li><strong>${a.title}</strong><span>${a.how}</span>`
      + `<span class="ai-save">${a.thisMonth ? '本月' : '每月'}約可少花 ${money(a.monthly)}</span>`
      + (a.worth && a.worth.length ? `<span class="muted small">${a.worth.join('・')}</span>` : '')
      + '</li>').join('')}</ol>`;
  }
  const lowDataNote = (r) => (r.lowData ? p('<span class="muted small">目前記帳的天數還不多，以下結果僅供參考；多記幾天會越來越準。</span>') : '');

  /** 一句話結論 */
  function leadText(r) {
    const fc = r.fc;
    if (fc.hasBudget) {
      if (fc.spent >= fc.spendable) return `本月已花 ${money(fc.spent)}，已經超過可花費 ${money(fc.spendable)}；剩下的日子以必要支出為主，下面是最有效的調整方向。`;
      if (fc.gap > 0) return `照你現在的節奏，月底預估花 ${money(fc.projected)}，會比可花費多約 ${money(fc.gap)}${fc.runOut ? `，大約 ${Utils.formatDate(fc.runOut)} 會用完` : ''}。`;
      return `照你現在的節奏，月底預估花 ${money(fc.projected)}，在可花費 ${money(fc.spendable)} 之內，還有約 ${money(-fc.gap)} 的空間。`;
    }
    if (fc.usualMonth) {
      const d = fc.projected - fc.usualMonth;
      return `照你現在的節奏，月底預估花 ${money(fc.projected)}，${Math.abs(d) < fc.usualMonth * 0.05 ? '跟你平常一個月差不多' : `比你平常一個月（約 ${money(fc.usualMonth)}）${d > 0 ? '多' : '少'} ${money(Math.abs(d))}`}。`;
    }
    return `照你現在的節奏，月底預估花 ${money(fc.projected)}。`;
  }

  function savingsGoalText(r) {
    const fc = r.fc;
    const lines = [];
    if (r.lowData) return ''; // 資料太少時，不推算能存多少
    if (fc.hasBudget && fc.savingsGoal > 0) {
      lines.push(fc.projectedSavings >= fc.savingsGoal
        ? `照這個預估，本月可以存到約 ${money(fc.projectedSavings)}，有達到你的儲蓄目標 ${money(fc.savingsGoal)}。`
        : `照這個預估，本月大約能存 ${money(Math.max(0, fc.projectedSavings))}，離儲蓄目標 ${money(fc.savingsGoal)} 還差 ${money(fc.savingsGoal - Math.max(0, fc.projectedSavings))}。`);
    }
    if (r.prefs.goal && r.topSum > 0) {
      lines.push(`你說想每月多存 ${money(r.prefs.goal)}：上面的建議全部做到約 ${money(r.topSum)}，達成 ${Utils.formatPercent(Math.min(1, r.topSum / r.prefs.goal))}。${r.topSum < r.prefs.goal ? '可以問我「我想每月多存 ' + Math.round(r.prefs.goal) + '」看完整計畫。' : ''}`);
    }
    return lines.map(p).join('');
  }

  function answerAnalyze() {
    const r = Insights.analyze();
    if (r.empty) return p('目前還沒有記帳資料。先記幾天，我就能幫你分析。');
    const fc = r.fc;
    let forecastHtml = p(`本月到今天已花 ${money(fc.spent)}；月底預估 <strong>${money(fc.projected)}</strong>${fc.margin >= 50 ? `（大約落在 ${money(fc.low)}～${money(fc.high)}）` : ''}。`);
    if (fc.hasBudget && fc.spent < fc.spendable) forecastHtml += p(`要守住可花費 ${money(fc.spendable)}，接下來平均每天 ${money(Math.max(0, fc.perDayLeft))} 以內就可以。`);
    forecastHtml += savingsGoalText(r);
    let html = p(`<strong>${leadText(r)}</strong>`) + lowDataNote(r)
      + section('📈 月底預估', forecastHtml)
      + section('🔍 我注意到的事', r.findings.length ? findingsHtml(r.findings) : p('目前的花費很平穩，沒有特別突出的地方。'));
    if (r.actions.length) {
      html += section(`💡 最值得先做的 ${r.actions.length} 件事`, actionsHtml(r.actions)
        + (r.actions.length > 1 ? p(`全部做到，這個月約可少花 <strong>${money(r.topSum)}</strong>。`) : ''));
    } else {
      html += section('💡 建議', p('依你的資料，目前沒有明顯可以省的彈性支出，維持現在的節奏就很好。'));
    }
    if (r.tips.length) html += ul(r.tips.map(esc));
    html += whyBox(r.notes);
    html += p('<span class="muted small">想看某一項，可以問「手搖飲分析」「為什麼這個月花比較多？」；不想被建議減少的，可以說「我不想少喝手搖飲」。</span>');
    return report(html);
  }

  function answerAdviceDeep() {
    const r = Insights.analyze();
    if (r.empty) return p('目前還沒有記帳資料。先記幾天，我就能依你的花費給建議。');
    let html = p(`<strong>${leadText(r)}</strong>`) + lowDataNote(r);
    if (r.actions.length) {
      html += p('依你自己的習慣，最有效的是：') + actionsHtml(r.actions);
      if (r.actions.length > 1) html += p(`全部做到，這個月約可少花 <strong>${money(r.topSum)}</strong>。`);
    } else {
      html += p('依你的資料，目前沒有明顯可以省的彈性支出，維持現在的節奏就很好。');
    }
    const watch = r.findings.find((f) => f.tone === 'watch');
    const good = r.findings.find((f) => f.tone === 'good');
    if (watch) html += p(`👀 ${watch.text}`);
    if (good) html += p(`🌱 ${good.text}`);
    html += savingsGoalText(r);
    if (r.tips.length) html += ul(r.tips.map(esc));
    html += whyBox(r.notes) + p('<span class="muted small">想看完整健檢可以說「幫我分析」。</span>');
    return report(html);
  }

  function answerForecast() {
    const r = Insights.analyze();
    if (r.empty) return p('目前還沒有記帳資料，沒辦法預估。');
    const fc = r.fc;
    let html = p(`<strong>${leadText(r)}</strong>`) + lowDataNote(r);
    if (fc.margin >= 50) html += p(`可能的範圍：${money(fc.low)}～${money(fc.high)}（依你每天花費的起伏估算）。`);
    if (r.pattern) html += p(`剩下 ${fc.restDays} 天裡有 ${fc.weekendDays} 天是週末；你平日一天約 ${money(r.pattern.weekday)}、週末約 ${money(r.pattern.weekend)}。`);
    if (fc.lumpy) html += p(`另外預留了${fc.lumpyCats.map((c) => `「${esc(Categories.get(c).name)}」`).join('、')}這個月還沒出現、但平常會有的 ${money(fc.lumpy)}。`);
    if (fc.hasBudget && fc.spent < fc.spendable) html += p(`想守住可花費 ${money(fc.spendable)}：接下來平均每天 <strong>${money(Math.max(0, fc.perDayLeft))}</strong> 以內。`);
    html += savingsGoalText(r);
    if (fc.hasBudget && fc.gap > 0 && r.actions.length) html += p(`最有效的一步：${r.actions[0].title}（每月約可少花 ${money(r.actions[0].monthly)}）。`);
    return report(html + whyBox(r.notes));
  }

  function answerWhy(period) {
    const prev = period.prev;
    const x = Insights.explainChange(period, prev);
    if (!x.a && !x.b) return p(`${esc(period.label)}和${esc(prev.label)}都沒有紀錄。`);
    let html = p(`${esc(period.label)}（${rangeText(period)}）花了 ${money(x.a)}，${esc(prev.label)}（${rangeText(prev)}）花了 ${money(x.b)}。`);
    if (Math.abs(x.diff) < Math.max(100, x.b * 0.05)) {
      html += p('兩段期間差不多，沒有明顯變多或變少。');
      if (x.mixed.length) html += p('各類別有增有減，變化最大的是：') + ul(x.mixed);
      return report(html);
    }
    html += p(`<strong>${x.diff > 0 ? '多了' : '少了'} ${money(Math.abs(x.diff))}${x.b > 0 ? `（${x.diff > 0 ? '+' : '-'}${Utils.formatPercent(Math.abs(x.diff) / x.b)}）` : ''}</strong>，筆數 ${x.countB} → ${x.countA}。主要原因：`);
    html += ul(x.lines);
    if (x.oneOff) html += p(x.oneOff);
    if (x.overall) html += p(x.overall);
    html += whyBox([
      `把兩段期間的支出依類別相減，取變化最大的 ${x.lines.length} 類；每一類再找出變化最大的品項。`,
      '「次數」與「單價」的判斷：次數的影響 =（次數差）× 原本的平均單價；單價的影響 =（單價差）× 現在的次數，取影響較大的那一個。',
      '單筆金額占增加金額四成以上時，會特別標出來，因為一次性的支出不太代表習慣改變。',
    ]);
    return report(html);
  }

  function answerItemReport(name) {
    const r = Insights.itemReport(name);
    if (!r) return p(`最近 90 天沒有「${esc(name)}」的紀錄。`);
    let html = p(`<strong>「${esc(name)}」最近 ${r.days} 天買了 ${r.count} 次，共 ${money(r.total)}。</strong>`);
    const facts = [
      `平均一次 ${money(r.avg)}（最便宜 ${money(r.min)}、最貴 ${money(r.max)}）`,
      `每週約 ${r.perWeek.toFixed(1)} 次，一個月約 ${money(r.monthly)}，一年約 ${money(r.monthly * 12)}`,
    ];
    if (r.topDay) facts.push(`${r.topDay}最常買`);
    if (r.prev30 !== null) facts.push(`最近 30 天 ${r.last30} 次，再之前的 30 天 ${r.prev30} 次${r.last30 === r.prev30 ? '，很穩定' : `，${r.last30 > r.prev30 ? '變多' : '變少'}了`}`);
    const min = WorkEquivalent.minutesFor(r.monthly);
    if (min) facts.push(`每月花費約等於打工 ${WorkEquivalent.formatMinutes(min)}`);
    html += ul(facts.map(esc));
    if (r.essential) {
      html += p('這屬於三餐或必要支出，我不會建議你減少；如果想省，可以比較不同店家的價格。');
    } else if (r.kept) {
      html += p('你說過不想減少這一項，所以我不會建議你少買 🙂');
    } else if (r.monthlyCount >= 2) {
      const cut = Math.max(1, Math.round(r.monthlyCount * 0.3));
      let tip = `如果想調整：每月少買 ${cut} 次（約 ${Math.round(r.monthlyCount)} → ${Math.max(0, Math.round(r.monthlyCount) - cut)} 次），一個月約可少花 ${money(cut * r.avg)}`;
      if (r.p25 <= r.avg * 0.85 && r.avg - r.p25 >= 8) tip += `；或每次選你買過的較便宜選項（約 ${money(r.p25)}）`;
      html += p(`${esc(tip)}。`);
    }
    return report(html + whyBox([`取最近 ${r.days} 天（最多 90 天）品項名稱完全相同的紀錄。`, '一個月 = 30.4 天；「較便宜的選項」是你這項支出金額由低到高排在前 25% 的價格。']));
  }

  function answerPlan(t) {
    const m = t.match(/(存|省)[^\d零〇一二兩三四五六七八九十百千萬]{0,4}([\d零〇一二兩三四五六七八九十百千萬][\d,零〇一二兩三四五六七八九十百千萬]*)/);
    const target = m ? parseNumber(m[2].replace(/,/g, '')) : NaN;
    if (!(target >= 100 && target <= 1000000)) return null; // 「省一點」之類不是金額，改給一般建議
    Insights.setGoal(target);
    if (!Store.listExpenses().length) return p(`好，我記住你想每月多存 ${money(target)}。目前還沒有記帳資料，先記一兩週，我就能依你的花費排出計畫。`);
    const r = Insights.savingsPlan(target);
    let html = p(`<strong>想每月多存 ${money(target)}，可以這樣做（不動到三餐與必要支出）：</strong>`) + lowDataNote(r);
    if (!r.plan.length) {
      html += p('依你最近 30 天的資料，彈性支出不多，很難再從花費裡省出來；比較實際的是增加收入或調整目標。');
    } else {
      html += `<ol class="ai-actions">${r.plan.map((x) => `<li><span>${x.text}</span><span class="ai-save">每月約 ${money(x.save)}</span></li>`).join('')}</ol>`;
      html += p(`合計每月約 <strong>${money(r.planned)}</strong>${r.planned >= target ? '，可以達成目標 🎉' : ''}。${r.worth.length ? `（${r.worth.join('・')}）` : ''}`);
    }
    if (r.short > 0 && r.plan.length) {
      html += p(`誠實地說：以你現在的花費結構，不動到三餐與必要支出，大約只能多省 ${money(r.planned)}，還差 ${money(r.short)}。${r.shortHours ? `差的部分約等於每月多打工 ${r.shortHours} 小時；` : ''}也可以先把目標設成 ${money(Math.floor(r.planned / 100) * 100)}，做到再往上加。`);
    }
    html += p('<span class="muted small">我記住這個目標了，之後的分析會告訴你進度。說「重設偏好」可以取消。</span>');
    return report(html + whyBox([
      '候選項目：最近 30 天常買的小額品項（最多減少四成）＋其他彈性支出的類別（最多減少兩成五）。',
      '依「可以省的空間」由大到小分配，直到達到目標；品項以「每月少買幾次」表示，比較容易做到。',
      '三餐、交通、帳單、醫療、教育、日用雜貨、家庭、工作、車與捐款不列入；你說不想減少的項目也不列入。',
    ]));
  }

  function answerWhatIf(t, f) {
    const nums = parseNumbers(t);
    let amount = nums.amount;
    let countText = '';
    // 「多喝 3 杯手搖飲」：沒說金額時，用你平常的單價估算
    if (!(amount > 0) && nums.count > 0 && f.item) {
      const avg = Insights.itemAvgPrice(f.item);
      if (avg) { amount = Math.round(nums.count * avg); countText = `（${nums.count} 次 × 你平常的 ${money(avg)}）`; }
    }
    if (!(amount > 0 && amount <= 10000000)) return p('大概多少錢呢？例如「如果我買了 2000 元的衣服，下週要怎麼調整？」或「如果每週多花 300 會怎樣？」');
    if (!Store.listExpenses().length) return p('目前還沒有記帳資料，我還不知道你平常怎麼花。先記一兩週，我就能幫你模擬。');
    const recurring = parseRecurring(t);
    const bought = /(買了|剛買|已經買|剛剛買|刷了|付了|花了)/.test(t) && !/(如果|假如|要是|假設|萬一|打算)/.test(t);
    // 品項記過的話，用它的類別看類別預算
    const itemCat = f.item ? (Store.listExpenses().find((e) => e.itemName === f.item) || {}).categoryId : '';
    const r = Insights.whatIf({ amount, recurring, categoryId: itemCat || f.categoryId, item: f.item });
    const fc = r.fc;
    const what = f.item ? `「${esc(f.item)}」` : f.categoryId ? `「${esc(Categories.get(f.categoryId).name)}」類的東西` : '';
    const UNIT = { day: '每天', week: '每週', month: '每月' };
    let html = '';

    // 1. 結論
    if (recurring) {
      html += p(`<strong>如果${UNIT[recurring]}多花 ${money(amount)}${countText}${what ? `${countText ? '' : ' '}在${what}` : ''}：一個月約多 ${money(r.monthlyExtra)}，一年約 ${money(r.monthlyExtra * 12)}。</strong>`);
      html += p(`本月剩下的日子會多花約 ${money(r.thisMonthExtra)}，月底預估從 ${money(fc.projected)} 變成 <strong>${money(r.newProjected)}</strong>。`);
    } else {
      const head = bought
        ? `${what ? `買了${what}，` : ''}花了 ${money(amount)}${countText}`
        : `如果花 ${money(amount)}${countText}${what ? `${countText ? '' : ' '}買${what}` : ''}`;
      html += p(`<strong>${head}：月底預估從 ${money(fc.projected)} 變成 ${money(r.newProjected)}。</strong>`);
    }
    html += lowDataNote(r);

    const range = `${Utils.formatDate(r.nextWeek.start)}～${Utils.formatDate(r.nextWeek.end)}`;
    if (r.need === null) {
      html += p('還沒有設定月預算，也還沒有完整的月份可以比較，所以只能算出影響金額。設定月預算後，我就能告訴你下週要怎麼調整。');
    } else if (r.need <= 0) {
      html += p(`仍在${r.refLabel} ${money(r.reference)} 之內，還有約 ${money(-r.need)} 的空間，<strong>下週不用特別調整</strong> 👍`);
      if (r.usualWeek !== null) {
        const tight = -r.need < r.usualWeek * 0.3;
        html += section(`📅 下週（${range}）`, p(`${tight ? '空間不多了，' : ''}維持你平常的節奏就好：一週約 ${money(r.usualWeek)}（平日一天約 ${money(r.pattern.weekday)}、週末一天約 ${money(r.pattern.weekend)}）。`));
      }
    } else if (!r.plan) {
      html += p(`會比${r.refLabel}多約 ${money(r.need)}。記帳天數還太少，還算不出你平常一週怎麼花；多記幾天就能排出下週的調整方式。`);
    } else {
      const pl = r.plan;
      html += p(`會比${r.refLabel} ${money(r.reference)} 多約 <strong>${money(r.need)}</strong>，需要調整一下。`);
      let week = '';
      if (!pl.feasible) {
        const canCover = r.maxWeekCut * pl.weeks;
        week += p(`這筆比較大：就算每週把彈性支出少花到上限（約 ${money(r.maxWeekCut)}），到月底也只能補回約 ${money(canCover)}，還差 ${money(r.need - canCover)}。`);
        if (!pl.weeksNeeded) week += p('你平常的彈性支出很少，很難從花費裡補回來；如果還沒買，建議先存一陣子再買。');
        else if (bought) week += p(`照下面的方式調整，連同下個月一起補，大約 ${pl.weeksNeeded} 週可以補回來。`);
        else week += p(`<strong>如果還沒買</strong>：比較實際的是先存再買，照下面的方式每週省下來，大約 ${pl.weeksNeeded} 週就夠了。<strong>如果已經買了</strong>：照下面的方式調整，連同下個月一起補，大約 ${pl.weeksNeeded} 週可以補回來。`);
        week += p(`下週一週 <strong>${money(pl.weekBudget)}</strong> 以內（平常約 ${money(r.usualWeek)}）。`);
      } else if (pl.weeks === 1) {
        week += p(`下週一週花 <strong>${money(pl.weekBudget)}</strong> 以內就能補回來（你平常一週約 ${money(r.usualWeek)}，少花 ${money(pl.weekCut)}）。`);
      } else {
        week += p(`一週補回來太辛苦，建議分 <strong>${pl.weeks} 週</strong>，每週少花約 ${money(pl.weekCut)}；下週一週 <strong>${money(pl.weekBudget)}</strong> 以內（平常約 ${money(r.usualWeek)}）。`);
      }
      week += p(`換成每天：平日一天 ${money(pl.weekdayCap)} 以內、週末一天 ${money(pl.weekendCap)} 以內。`);
      if (pl.cuts.length) {
        week += p('可以從這些地方少花：') + `<ol class="ai-actions">${pl.cuts.map((c) => `<li><span>${c.text}</span><span class="ai-save">下週約少花 ${money(c.save)}</span></li>`).join('')}</ol>`;
        const restCut = Math.min(pl.weekCut, r.maxWeekCut) - pl.covered;
        if (restCut > 20) week += p(`其餘約 ${money(restCut)} 從其他零星的彈性支出省。`);
      }
      week += p('三餐、交通這些必要支出照常就好，不需要省。');
      if (pl.crossesMonth) week += p('<span class="muted small">下週已經是下個月了，這裡的調整等於從下個月的預算裡補回來。</span>');
      html += section(`📅 下週怎麼調整（${range}）`, week);
    }

    // 2. 其他影響
    const more = [];
    if (r.category) {
      more.push(r.category.after >= 0
        ? `「${esc(r.category.name)}」本月預算 ${money(r.category.budget)}，算進這筆之後還剩 ${money(r.category.after)}。`
        : `「${esc(r.category.name)}」本月預算 ${money(r.category.budget)}，算進這筆之後會超出 ${money(-r.category.after)}，可以從其他類別挪一點過來。`);
    }
    if (r.savingsGoal > 0 && r.savingsAfter !== null && !r.lowData) {
      if (r.savingsAfter >= r.savingsGoal) more.push(`本月預估還能存約 ${money(r.savingsAfter)}，仍達到儲蓄目標 ${money(r.savingsGoal)}。`);
      else if (r.savingsAfter >= 0) more.push(`本月預估只能存約 ${money(r.savingsAfter)}，離儲蓄目標 ${money(r.savingsGoal)} 差 ${money(r.savingsGoal - r.savingsAfter)}${r.plan && r.plan.feasible ? '；照上面的方式調整就能補回來' : ''}。`);
      else more.push(`本月預估的支出會比收入多 ${money(-r.savingsAfter)}，這個月存不到錢，需要動用之前的存款。`);
    }
    if (r.work) more.push(`${money(amount)} 約等於打工 ${r.work}。`);
    if (r.wish && !bought) more.push('如果還沒買：可以先放進「願望清單」冷靜 24 小時，隔天還想要再買。');
    if (bought) more.push('別忘了把這筆記下來；記帳之後，月底預估就會自動包含它。');
    if (more.length) html += section('🔎 其他影響', ul(more));

    // 3. 每月固定多花：長期怎麼省回來
    if (r.offset) {
      const o = r.offset;
      let long = '';
      if (!o.plan.length) {
        long = p('你最近的彈性支出不多，很難從其他地方省回來；比較實際的是確認這筆是不是真的需要，或增加收入。');
      } else {
        long = p(`想讓這筆不影響存錢，每月要從別的地方省 ${money(r.monthlyExtra)}，可以這樣做：`)
          + `<ol class="ai-actions">${o.plan.map((x) => `<li><span>${x.text}</span><span class="ai-save">每月約 ${money(x.save)}</span></li>`).join('')}</ol>`;
        if (o.short > 0) long += p(`這樣合計約 ${money(o.planned)}，還差 ${money(o.short)}；可以考慮把這筆新支出的金額或次數降低一點。`);
      }
      html += section('🔁 長期來說', long);
    }

    const notes = [
      `月底預估的算法同「月底會花多少？」：已花 + 剩下的平日 / 週末 × 你的平均 + 帳單 / 訂閱還沒扣的平常金額，再加上這筆${recurring ? `（${UNIT[recurring]} ${money(amount)}，本月剩下的日子約 ${money(r.thisMonthExtra)}）` : ''}。`,
      r.usualWeek !== null ? `你平常一週約 ${money(r.usualWeek)}，其中三餐與必要支出約 ${money(r.essWeek)}，能調整的彈性支出約 ${money(r.flexWeek)}；一週最多建議少花彈性支出的六成（${money(r.maxWeekCut)}），超過就分幾週。` : '記帳天數不夠，還算不出平常一週怎麼花。',
      '每天的上限是把下週預算依你平日 / 週末的比例分配。',
      '如果這筆已經記帳了，月底預估已經包含它，直接問「月底會花多少？」就好。',
    ];
    return report(html + whyBox(notes));
  }

  function answerKeep(f) {
    if (!f.item && !f.categoryId) return p('想保留哪一項呢？例如「我不想少喝手搖飲」或「不要建議我減少娛樂」。');
    Insights.keep(f);
    const name = f.item || Categories.get(f.categoryId).name;
    return p(`好，我記住了：之後的建議不會要你減少「${esc(name)}」。`) + p('<span class="muted small">偏好只存在這台裝置；說「重設偏好」可以取消。</span>');
  }

  function answerPrefs() {
    const pr = Insights.loadPrefs();
    const names = [...pr.keepItems, ...pr.keepCats.map((c) => Categories.get(c).name)];
    if (!names.length && !pr.goal) return p('目前沒有記住任何偏好。你可以說「我不想少喝手搖飲」或「我想每月多存 2000」。');
    const items = [];
    if (names.length) items.push(`不建議減少：${names.map((n) => `「${n}」`).join('、')}`);
    if (pr.goal) items.push(`每月想多存：${money(pr.goal)}`);
    return p('我記得的偏好：') + ul(items.map(esc)) + p('<span class="muted small">說「重設偏好」可以全部清除。</span>');
  }

  function helpHtml() {
    const group = (title, list) => `<h4>${title}</h4>` + ul(list.map(esc));
    return `<div class="ai-report">${p('什麼都可以問，下面是一些例子：')}`
      + group('📊 我的花費', ['這個月花了多少？／飲料上週花多少？', '哪一類花最多？跟上個月比呢？', '今天還能花多少？每餐還能花多少？', '月底會花多少？為什麼這個月花比較多？'])
      + group('🧠 分析與建議', ['幫我分析我的花費／給我省錢建議', '我的消費習慣是什麼？', '手搖飲分析', '我想每月多存 2000'])
      + group('🔮 假設與決定', ['如果我買了 2000 元的東西，下週要怎麼調整？', '如果每週多喝 3 杯手搖飲會怎樣？', '我該不該買 3000 的耳機？'])
      + group('💡 理財常識', ['外食怎麼省？飲料怎麼少喝？', '怎麼存錢？緊急預備金要存多少？', '分期付款好嗎？信用卡要注意什麼？', '怎麼增加收入？詐騙怎麼分辨？'])
      + group('📱 App 使用', ['怎麼記帳？怎麼用語音記帳？', '怎麼跟室友分帳？怎麼備份資料？'])
      + p('<span class="muted small">也可以接著問「那上個月呢？」「詳細一點」。我在你的瀏覽器裡計算，不會把資料傳到外部 AI 服務。</span>')
      + '</div>';
  }

  /** 「該不該買」：用假設情境的計算給出判斷依據 */
  function answerShouldBuy(t, f) {
    const { amount } = parseNumbers(t);
    const checklist = ul([
      '這個月會用到幾次？用一次平均多少錢？',
      '有沒有已經有的東西可以替代？',
      '如果下週才買，還會這麼想要嗎？（可以先放進願望清單冷靜 24 小時）',
      '買了之後，其他想做的事（聚餐、出遊）會不會受影響？',
    ]);
    if (!(amount > 0)) return p('可以先問自己這幾個問題：') + checklist + p('告訴我大概多少錢（例如「我該不該買 3000 的耳機」），我可以幫你算對這個月的影響。');
    const r = Insights.whatIf({ amount, categoryId: f.categoryId, item: f.item });
    const lines = [];
    let verdict;
    if (r.need === null) {
      verdict = `還沒有設定預算，我沒辦法判斷 ${money(amount)} 對這個月的影響。`;
    } else if (r.need <= 0) {
      verdict = `✅ 以這個月來說買得起：算進這筆後月底預估 ${money(r.newProjected)}，還在${r.refLabel} ${money(r.reference)} 之內（剩約 ${money(-r.need)}）。`;
    } else if (r.plan && r.plan.feasible) {
      verdict = `🤔 有點緊：買了之後月底預估會超出約 ${money(r.need)}，接下來${r.plan.weeks > 1 ? ` ${r.plan.weeks} 週每週` : '一週'}要少花約 ${money(r.plan.weekCut)} 才補得回來。`;
    } else {
      verdict = `⏳ 建議先存再買：買了之後月底預估會超出約 ${money(r.need)}，這個月很難補回來${r.plan && r.plan.weeksNeeded ? `；每週存一點，大約 ${r.plan.weeksNeeded} 週可以存到` : ''}。`;
    }
    lines.push(verdict);
    if (r.savingsGoal > 0 && r.savingsAfter !== null) {
      lines.push(r.savingsAfter >= r.savingsGoal
        ? `儲蓄目標 ${money(r.savingsGoal)} 還是能達成。`
        : `這個月的儲蓄會變成約 ${money(Math.max(0, r.savingsAfter))}，比目標 ${money(r.savingsGoal)} 少。`);
    }
    if (r.work) lines.push(`${money(amount)} 大約是打工 ${r.work}。`);
    return report(p(`<strong>關於這筆 ${money(amount)}：</strong>`) + ul(lines) + section('🧠 買之前可以想想', checklist)
      + whyBox(['用你目前的月底預估加上這筆金額，和可花費比較。', '「補不回來」是指就算把彈性支出減到六成，到月底也不夠。']));
  }

  // 每一類回答之後建議的追問
  const FOLLOW = {
    total: ['跟上個月比呢？', '哪一類花最多？', '今天還能花多少？'],
    top: ['為什麼這個月花比較多？', '給我省錢建議'],
    remaining: ['今天還能花多少？', '月底會花多少？'],
    compare: ['為什麼這個月花比較多？', '給我省錢建議'],
    average: ['給我省錢建議'], count: ['給我省錢建議'],
    meal: ['吃飯怎麼省？', '今天還能花多少？'],
    wish: ['願望清單怎麼用？'],
    analyze: ['月底會花多少？', '我的消費習慣是什麼？', '我想每月多存 2000'],
    advice: ['我的消費習慣是什麼？', '我想每月多存 2000'],
    forecast: ['為什麼這個月花比較多？', '今天還能花多少？'],
    why: ['給我省錢建議', '月底會花多少？'],
    whatif: ['今天還能花多少？', '我想每月多存 2000'],
    buy: ['願望清單怎麼用？', '一直衝動購物怎麼辦？'],
    plan: ['月底會花多少？'], greet: [], help: [],
  };
  function followHtml(list, asked) {
    const items = [...new Set(list)].filter((q) => q && q.replace(/[？?]/g, '') !== asked.replace(/[？?]/g, '')).slice(0, 3);
    if (!items.length) return '';
    return `<div class="ai-follow"><span class="muted small">你也可以問：</span>${items.map((q) => `<button type="button" class="chip" data-ask="${esc(q)}">${esc(q)}</button>`).join('')}</div>`;
  }

  /** 資料類問題的回答 */
  function answerData(id, t, period, f, item) {
    switch (id) {
      case 'greet': return p(`你好！${greetLine()}`) + p('想問花費、預算、省錢、存錢，或是「該不該買」都可以。');
      case 'whatif': return answerWhatIf(t, f);
      case 'buy': return answerShouldBuy(t, f);
      case 'prefsReset': Insights.resetPrefs(); return p('好，已經清除所有偏好與存錢目標。');
      case 'prefsShow': return answerPrefs();
      case 'keep': return answerKeep(f);
      case 'plan': return answerPlan(t) || answerAdviceDeep();
      case 'help': return helpHtml();
      case 'why': return answerWhy(period);
      case 'forecast': return answerForecast();
      case 'analyze': return item ? answerItemReport(item) : answerAnalyze();
      case 'advice': return item ? answerItemReport(item) : answerAdviceDeep();
      case 'remaining': return answerRemaining(f);
      case 'compare': return answerCompare(period, f);
      case 'meal': return answerMeal();
      case 'wish': return answerWish();
      case 'top': return answerTop(period, f);
      case 'average': return answerAverage(period, f);
      case 'count': return answerCount(period, f);
      default: return answerTotal(period, f);
    }
  }

  /**
   * 回答一個問題（回傳 HTML）。流程：
   * 1. 接續上一題（「詳細一點」「那上個月呢？」）
   * 2. 明確的句型：該不該買、假設情境、偏好、存錢計畫
   * 3. 語意比對：資料類問題與知識庫主題一起排名，取最接近的；太接近時另外建議第二名
   * 4. 都不像時：列出最接近的幾個問題讓使用者選
   */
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
    const hasPeriod = PERIOD_WORD.test(t);
    let period = detectPeriod(periodText);
    const item = detectItem(t);
    const categoryId = item ? '' : Voice.matchCategory(t);
    let f = { item, categoryId };
    const D = AssistantKB.snapshot();
    const done = (id, html, follow = [], kb = null) => {
      last = { id, kb, period, f };
      return html + followHtml(follow, t);
    };

    // 1) 接續上一題
    if (last && MORE_RE.test(t)) {
      if (last.kb) return done(last.id, AssistantKB.render(last.kb, D, { more: true }), last.kb.follow, last.kb);
      return done('analyze', answerAnalyze(), FOLLOW.analyze);
    }
    const asksHow = /(怎麼|如何|建議|為什麼|省|該不該|要不要)/.test(t);
    if (last && REUSABLE.includes(last.id) && FOLLOW_RE.test(t) && !asksHow && (hasPeriod || item || categoryId)) {
      if (!hasPeriod) period = last.period;
      if (!item && !categoryId && !/全部|總共|整體/.test(t)) f = last.f;
      return done(last.id, answerData(last.id, t, period, f, f.item), FOLLOW[last.id]);
    }

    // 2) 明確的句型（「要不要買股票」這類有專門主題的，交給知識庫）
    const ranked = rankRoutes(t, Boolean(item || categoryId));
    const best = ranked[0];
    const strongKb = best && best.route.kb && best.score >= 1;
    if (BUY_RE.test(t) && (parseAmount(t) > 0 || !strongKb)) return done('buy', answerShouldBuy(t, f), FOLLOW.buy);
    if (isWhatIf(t)) return done('whatif', answerWhatIf(t, f), FOLLOW.whatif);
    const fixed = INTENTS.slice(1, 5).find(([, re]) => re.test(t)); // prefsReset / prefsShow / keep / plan
    if (fixed) return done(fixed[0], answerData(fixed[0], t, period, f, item), FOLLOW[fixed[0]] || []);

    // 「上個月的飲料」「今天的交通」：有期間 + 類別 / 品項、沒有其他問法 → 直接查花了多少
    const intentHit = ROUTES.some((r) => !r.kb && r.re && r.re.test(t));
    if ((item || categoryId) && hasPeriod && !intentHit && !HOW_Q.test(t)) return done('total', answerTotal(period, f), FOLLOW.total);

    // 3) 語意比對
    if (best && best.score >= ACCEPT) {
      const second = ranked.find((x) => x.route !== best.route && x.score >= ACCEPT && best.score - x.score < 0.06);
      const extra = second ? [second.route.ex[0]] : [];
      if (best.route.kb) {
        const kb = best.route.kb;
        return done(kb.id, AssistantKB.render(kb, D), [...extra, ...kb.follow], kb);
      }
      const id = best.route.id;
      if (id === 'why' && !hasPeriod && last && last.period) period = last.period;
      return done(id, answerData(id, t, period, f, item), [...extra, ...(FOLLOW[id] || [])]);
    }
    if (item || categoryId) return done('total', answerTotal(period, f), FOLLOW.total);

    // 4) 不確定
    last = null;
    const near = ranked.slice(0, 3).map((x) => x.route.ex[0]);
    if (AssistantKB.OFF_TOPIC.test(t)) {
      return p('這題超出我的專長了 😅 我是記帳小幫手，最會回答花費、預算、省錢、存錢和這個 App 怎麼用。')
        + followHtml(['幫我分析我的花費', '今天還能花多少？', '怎麼存錢？'], t);
    }
    return p('我不太確定你想問的是什麼，你是想問下面這些嗎？也可以換個說法，或說「你會做什麼」看看我能回答哪些問題。')
      + followHtml(near.length ? near : ['幫我分析我的花費', '今天還能花多少？', '你會做什麼？'], t);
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
    const top = byItem(Store.listExpenses({ start: `${month}-01`, end: Utils.today() })
      .filter((e) => !e.mealType && !Insights.ESSENTIAL.includes(e.categoryId)))[0];
    const list = ['幫我分析我的花費', '今天還能花多少？', '如果我買了 2000 元的東西，下週要怎麼調整？', '我該不該買 3000 的耳機？', '月底會花多少？', '外食怎麼省？', '我的消費習慣是什麼？', '你會做什麼？'];
    if (top) list.splice(5, 0, `${top.name}分析`);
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
    document.querySelectorAll('[data-assistant-input]').forEach((input) => { input.value = ''; });
    if (!html.includes('ai-report')) { push('bot', html); return; }
    // 深入分析：先顯示「分析中」再換成結果
    push('bot', '<span class="typing" aria-label="分析中"><i></i><i></i><i></i></span> 正在看你的記帳資料…');
    const msg = messages[messages.length - 1];
    setTimeout(() => { msg.html = html; renderLog(); }, 450);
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
      const chip = e.target.closest('[data-assistant-suggest] [data-ask], .ai-follow [data-ask]');
      if (chip) ask(chip.dataset.ask);
    });
    $('assistant-fab').addEventListener('click', () => setPop($('assistant-pop').hidden));
    $('assistant-pop-close').addEventListener('click', () => setPop(false));
    $('assistant-pop').addEventListener('click', (e) => { if (e.target.closest('[data-nav]')) setPop(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('assistant-pop').hidden) setPop(false); });
    window.addEventListener('hashchange', () => setPop(false));
    $('assistant-mic').addEventListener('click', listen);
    $('assistant-clear').addEventListener('click', () => { messages.length = 0; last = null; greet(); });
  }

  /** 依今天的資料產生一句開場 */
  function greetLine() {
    const D = AssistantKB.snapshot();
    if (!D.hasData) return '先記幾筆帳，我就能幫你分析花費、預估月底。';
    const today = D.todaySpent > 0 ? `今天到目前花了 ${money(D.todaySpent)}` : '今天還沒有記帳';
    if (!D.hasBudget) return `${today}。`;
    if (D.remaining <= 0) return `${today}，這個月的可花費已經用完了。`;
    return `${today}，這個月還剩 ${money(D.remaining)}，平均每天約 ${money(D.remaining / D.daysLeft)}。`;
  }

  function greet() {
    push('bot', p(`嗨！我是記帳小幫手 🤖 ${greetLine()}`)
      + p('花費、預算、省錢、存錢、該不該買、App 怎麼用，都可以直接問我。'));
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

  /** 除錯用：列出最接近的三個主題與分數 */
  const rank = (t) => rankRoutes(String(t || ''), Boolean(detectItem(t) || Voice.matchCategory(t))).slice(0, 3).map((x) => `${x.route.id}:${x.score.toFixed(2)}`).join(' ');
  return { init, render, answer, detectPeriod, rank };
})();
