/**
 * insights.js
 * 職責：深入分析記帳資料（純計算，不碰畫面），給 AI 助理使用。
 *
 * ⚠️ 全部在瀏覽器裡用規則與基本統計計算，不呼叫任何 AI 模型或外部服務。
 *
 * 「客製化」指的是：所有比較都拿「你自己過去的習慣」當基準，而不是一般人的平均。
 *   - 平常：最近最多 3 個完整月份「同一段日期」的平均（例如今天 15 號，就比各月 1～15 號）
 *   - 月底預估：已花 + 剩下的平日 × 你的平日平均 + 剩下的週末 × 你的週末平均
 *              + 帳單 / 訂閱這類一個月一次的支出還沒出現的部分；並用每日波動估一個範圍
 *   - 原因拆解：哪些類別、品項造成差異，是「次數變多」還是「單價變高」，或只是一筆一次性的大額支出
 *   - 習慣型小額支出、週末效應、大額支出、固定訂閱、比平常省的地方
 *   - 建議依「每月可以少花多少」排序；三餐與必要支出不列入，使用者說不想減少的項目也不列入
 *   - 假設情境：「如果我買了 2000 元的東西」「如果每週多花 300」→ 月底預估怎麼變、下週要怎麼調整
 *
 * 回傳物件中的 text / title / how 等字串已經過 HTML 跳脫（品項名稱用 Utils.escapeHtml），可直接放進畫面。
 * 使用者偏好（不想被建議減少的品項 / 類別、每月想多存的金額）存在這台裝置的 localStorage。
 */
const Insights = (() => {
  const PREF_KEY = 'sbk:assistantPrefs';
  /** 必要支出：不建議減少（捐款屬於個人價值選擇，也不建議） */
  const ESSENTIAL = ['transport', 'bills', 'health', 'education', 'grocery', 'family', 'work', 'car', 'donation'];
  /** 一個月一次、時間點不固定的支出：不放進每日平均，改用月平均補足 */
  const LUMPY = ['bills', 'subscription'];
  const MEAL_NAMES = ['早餐', '午餐', '晚餐', '早午餐', '宵夜'];
  const DAYS_PER_MONTH = 30.4;
  const WEEKDAY_NAMES = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];

  const esc = Utils.escapeHtml;
  const money = (n) => Utils.formatMoney(Math.round(n));
  const q = (name) => `「${esc(name)}」`;
  const catName = (id) => q(Categories.get(id).name);
  const sum = (arr) => Utils.round2(Utils.sum(arr));
  const total = (list) => sum(list.map((e) => e.amount));
  const mean = (a) => (a.length ? Utils.sum(a) / a.length : 0);
  const isMeal = (e) => Boolean(e.mealType) || MEAL_NAMES.includes(e.itemName);
  const isFlexible = (e) => !isMeal(e) && !ESSENTIAL.includes(e.categoryId);
  const isWeekend = (d) => { const w = Utils.parseDate(d).getDay(); return w === 0 || w === 6; };
  const daysBetween = (a, b) => Math.round((Utils.parseDate(b) - Utils.parseDate(a)) / 86400000) + 1;
  const round50 = (n) => Math.max(50, Math.round(n / 50) * 50);
  const pct = (a, b) => (b > 0 ? Utils.formatPercent(a / b) : '—');

  function quantile(values, p) {
    if (!values.length) return 0;
    const s = [...values].sort((a, b) => a - b);
    const pos = (s.length - 1) * p;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
  }
  function stdev(values) {
    if (values.length < 2) return 0;
    const m = mean(values);
    return Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1));
  }
  function groupBy(list, key) {
    const m = new Map();
    list.forEach((e) => {
      const k = key(e);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(e);
    });
    return m;
  }

  /* =========================================================
     偏好（只存在這台裝置）
     ========================================================= */
  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
      return {
        keepItems: Array.isArray(p.keepItems) ? p.keepItems.filter((x) => typeof x === 'string') : [],
        keepCats: Array.isArray(p.keepCats) ? p.keepCats.filter((x) => Categories.isValid(x)) : [],
        goal: Number(p.goal) > 0 ? Number(p.goal) : null,
      };
    } catch (err) {
      return { keepItems: [], keepCats: [], goal: null };
    }
  }
  function savePrefs(p) {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch (err) { /* 無法儲存時只影響這次 */ }
  }
  function keep({ item, categoryId }) {
    const p = loadPrefs();
    if (item && !p.keepItems.includes(item)) p.keepItems.push(item);
    if (!item && categoryId && !p.keepCats.includes(categoryId)) p.keepCats.push(categoryId);
    savePrefs(p);
    return p;
  }
  function setGoal(amount) {
    const p = loadPrefs();
    p.goal = amount > 0 ? Math.round(amount) : null;
    savePrefs(p);
    return p;
  }
  function resetPrefs() { savePrefs({ keepItems: [], keepCats: [], goal: null }); }
  const isKept = (prefs, x) => prefs.keepItems.includes(x.name || x.itemName) || prefs.keepCats.includes(x.categoryId);

  /* =========================================================
     基本資料
     ========================================================= */
  function context() {
    const today = Utils.today();
    const month = Utils.currentMonth();
    const all = Store.listExpenses();
    const first = all.reduce((m, e) => (e.date < m ? e.date : m), today);
    return {
      today, month, all, first,
      day: Number(today.slice(8)),
      dim: Utils.daysInMonth(month),
      recordDays: new Set(all.map((e) => e.date)).size,
      monthList: Store.listExpenses({ start: `${month}-01`, end: today }),
    };
  }

  function sameSpan(m, day) {
    const d = Math.min(day, Utils.daysInMonth(m));
    return { start: `${m}-01`, end: `${m}-${String(d).padStart(2, '0')}` };
  }

  /** 「平常」：最近最多 3 個完整月份（那個月 5 號以前就開始記帳才算） */
  function baseline(ctx) {
    const months = [];
    for (let i = 1; i <= 3; i += 1) {
      const m = Utils.addMonths(ctx.month, -i);
      if (ctx.first <= `${m}-05`) months.push(m);
    }
    const n = months.length || 1;
    const catFull = {};
    const catSpan = {};
    const itemSpan = {};
    let fullTotal = 0;
    let spanTotal = 0;
    months.forEach((m) => {
      const full = Store.listExpenses(Utils.monthRange(m));
      const span = Store.listExpenses(sameSpan(m, ctx.day));
      full.forEach((e) => { catFull[e.categoryId] = (catFull[e.categoryId] || 0) + e.amount / n; });
      span.forEach((e) => {
        catSpan[e.categoryId] = (catSpan[e.categoryId] || 0) + e.amount / n;
        const it = itemSpan[e.itemName] || (itemSpan[e.itemName] = { amount: 0, count: 0 });
        it.amount += e.amount / n;
        it.count += 1 / n;
      });
      fullTotal += total(full) / n;
      spanTotal += total(span) / n;
    });
    return { months, catFull, catSpan, itemSpan, fullTotal, spanTotal };
  }

  /** 每日花費模式：最近 8 週（到昨天），不含帳單 / 訂閱與特別大的單筆 */
  function dailyPattern(ctx) {
    const end = Utils.addDays(ctx.today, -1);
    let start = Utils.addDays(ctx.today, -56);
    if (start < ctx.first) start = ctx.first;
    if (end < start) return null;
    const list = Store.listExpenses({ start, end }).filter((e) => !LUMPY.includes(e.categoryId));
    const cut = Math.max(1000, quantile(list.map((e) => e.amount), 0.5) * 8);
    const perDay = new Map();
    for (let d = start; d <= end; d = Utils.addDays(d, 1)) perDay.set(d, 0);
    list.filter((e) => e.amount < cut).forEach((e) => perDay.set(e.date, perDay.get(e.date) + e.amount));
    const wk = [];
    const we = [];
    perDay.forEach((v, d) => (isWeekend(d) ? we : wk).push(v));
    const weekday = wk.length ? mean(wk) : mean(we);
    const weekend = we.length ? mean(we) : weekday;
    // 週末多出來的部分主要來自哪一類
    const catDiff = {};
    list.filter((e) => e.amount < cut).forEach((e) => {
      const w = isWeekend(e.date);
      catDiff[e.categoryId] = (catDiff[e.categoryId] || 0) + (w ? e.amount / (we.length || 1) : -e.amount / (wk.length || 1));
    });
    const weekendCat = Object.entries(catDiff).sort((a, b) => b[1] - a[1])[0];
    return {
      start, end, cut, weekday, weekend,
      days: perDay.size, weekdayCount: wk.length, weekendCount: we.length,
      sd: stdev([...perDay.values()]),
      weekendCat: weekendCat && weekendCat[1] > 0 ? weekendCat[0] : null,
    };
  }

  /* =========================================================
     月底預估
     ========================================================= */
  function forecast(ctx, pattern, base) {
    const spent = total(ctx.monthList);
    let rest = 0;
    let restDays = 0;
    let weekendDays = 0;
    for (let d = Utils.addDays(ctx.today, 1); d.slice(0, 7) === ctx.month; d = Utils.addDays(d, 1)) {
      const we = isWeekend(d);
      if (pattern) rest += we ? pattern.weekend : pattern.weekday;
      restDays += 1;
      if (we) weekendDays += 1;
    }
    let lumpy = 0;
    const lumpyCats = [];
    if (base.months.length) {
      LUMPY.forEach((cat) => {
        const now = total(ctx.monthList.filter((e) => e.categoryId === cat));
        const missing = (base.catFull[cat] || 0) - now;
        if (missing >= 1) { lumpy += missing; lumpyCats.push(cat); }
      });
    }
    const projected = spent + rest + lumpy;
    const margin = pattern ? pattern.sd * Math.sqrt(restDays) : 0;
    const r = {
      spent, projected, restDays, weekendDays, lumpy, lumpyCats,
      low: Math.max(spent, projected - margin), high: projected + margin, margin,
      usualMonth: base.months.length ? base.fullTotal : null,
      hasBudget: false,
    };
    const b = Budget.getForMonth(ctx.month);
    if (b) {
      r.hasBudget = true;
      r.spendable = Budget.spendable(b);
      r.income = b.totalIncome;
      r.savingsGoal = b.savingsGoal;
      r.gap = projected - r.spendable;
      r.perDayLeft = (r.spendable - spent) / (restDays + 1); // 含今天
      r.projectedSavings = b.totalIncome - projected;
      if (r.gap > 0 && pattern) {
        let acc = spent;
        for (let d = Utils.addDays(ctx.today, 1); d.slice(0, 7) === ctx.month; d = Utils.addDays(d, 1)) {
          acc += isWeekend(d) ? pattern.weekend : pattern.weekday;
          if (acc > r.spendable) { r.runOut = d; break; }
        }
      }
    }
    return r;
  }

  /* =========================================================
     差異拆解：哪些類別 / 品項，次數還是單價
     ========================================================= */
  function aggregate(list, key, scale = 1) {
    const m = new Map();
    list.forEach((e) => {
      const k = key(e);
      const x = m.get(k) || { amount: 0, count: 0 };
      x.amount += e.amount / scale;
      x.count += 1 / scale;
      m.set(k, x);
    });
    return m;
  }
  function diffs(cur, prev) {
    const keys = new Set([...cur.keys(), ...prev.keys()]);
    return [...keys].map((k) => {
      const a = cur.get(k) || { amount: 0, count: 0 };
      const b = prev.get(k) || { amount: 0, count: 0 };
      return { key: k, cur: a, prev: b, diff: a.amount - b.amount };
    }).sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff));
  }
  const fmtCount = (n) => (Number.isInteger(n) ? `${n}` : n.toFixed(1));
  /** 一個品項的變化是「次數」還是「單價」造成的 */
  function effectOf(d) {
    const { cur, prev } = d;
    if (prev.count < 0.5) return { kind: 'new', text: '之前幾乎沒有這項支出' };
    if (cur.count === 0) return { kind: 'gone', text: '這段期間沒有買' };
    const pa = prev.amount / prev.count;
    const ca = cur.amount / cur.count;
    const countEffect = (cur.count - prev.count) * pa;
    const priceEffect = (ca - pa) * cur.count;
    if (Math.abs(countEffect) >= Math.abs(priceEffect)) {
      return { kind: 'count', countEffect, priceEffect, text: `次數${cur.count > prev.count ? '變多' : '變少'}（${fmtCount(Math.round(prev.count * 10) / 10)} → ${cur.count} 次）` };
    }
    return { kind: 'price', countEffect, priceEffect, text: `單價${ca > pa ? '變高' : '變低'}（平均 ${money(pa)} → ${money(ca)}）` };
  }

  /** 為什麼變多 / 變少：cur、prev 為 {start, end, label} */
  function explainChange(curRange, prevRange) {
    const cur = Store.listExpenses(curRange);
    const prev = Store.listExpenses(prevRange);
    const a = total(cur);
    const b = total(prev);
    const diff = a - b;
    const allCats = diffs(aggregate(cur, (e) => e.categoryId), aggregate(prev, (e) => e.categoryId)).filter((d) => Math.abs(d.diff) >= 1);
    const sameSign = allCats.filter((d) => Math.sign(d.diff) === Math.sign(diff || 1));
    const sameSum = Math.abs(sum(sameSign.map((d) => d.diff))) || 1;
    const itemKey = (e) => `${e.categoryId}|${e.itemName}`;
    const items = diffs(aggregate(cur, itemKey), aggregate(prev, itemKey));
    const describe = (c, withShare) => {
      const top = items.find((d) => d.key.startsWith(`${c.key}|`) && Math.sign(d.diff) === Math.sign(c.diff));
      let text = `${catName(c.key)}${c.diff > 0 ? '多了' : '少了'} ${money(Math.abs(c.diff))}`;
      if (withShare) text += `（占所有${diff > 0 ? '增加' : '減少'}的 ${Utils.formatPercent(Math.abs(c.diff) / sameSum)}）`;
      if (top) text += `，主要是${q(top.key.split('|')[1])}：${effectOf(top).text}`;
      return text;
    };
    const lines = sameSign.slice(0, 3).map((c) => describe(c, true));
    const mixed = allCats.slice(0, 3).map((c) => describe(c, false));
    // 整體是次數還是單價：每個品項的「次數影響 + 單價影響」剛好等於它的差額，加總就是整體差額
    let countSum = 0;
    let priceSum = 0;
    items.forEach((d) => {
      const ef = effectOf(d);
      if (ef.kind === 'count' || ef.kind === 'price') { countSum += ef.countEffect; priceSum += ef.priceEffect; } else { countSum += d.diff; }
    });
    let overall = '';
    if (Math.abs(diff) >= 100) {
      const byCount = Math.abs(countSum) >= Math.abs(priceSum);
      const main = byCount ? countSum : priceSum;
      if (Math.sign(main) === Math.sign(diff)) {
        overall = byCount
          ? `整體來看，主要是「買的次數」${diff > 0 ? '變多（包含新出現的支出）' : '變少'}，不是東西變貴或變便宜。`
          : `整體來看，主要是「單價」${diff > 0 ? '變高' : '變低'}，買的次數差不多。`;
      }
    }
    // 一次性大額支出
    let oneOff = '';
    if (diff > 0) {
      const big = [...cur].sort((x, y) => y.amount - x.amount)[0];
      if (big && big.amount >= 500 && big.amount >= diff * 0.4) {
        oneOff = `其中${q(big.itemName)}一筆 ${money(big.amount)}（${Utils.formatDate(big.date)}）就占了增加金額的 ${Utils.formatPercent(Math.min(1, big.amount / diff))}；如果是一次性的支出，就不太代表習慣改變。`;
      }
    }
    return { a, b, diff, countA: cur.length, countB: prev.length, lines, mixed, overall, oneOff };
  }

  /* =========================================================
     習慣型小額支出
     ========================================================= */
  function windowDays(ctx, n = 30) { return Math.max(1, Math.min(n, daysBetween(ctx.first, ctx.today))); }

  function habitItems(ctx) {
    const days = windowDays(ctx);
    const start = Utils.addDays(ctx.today, -(days - 1));
    const list = Store.listExpenses({ start, end: ctx.today }).filter(isFlexible);
    const prevList = Store.listExpenses({ start: Utils.addDays(start, -30), end: Utils.addDays(start, -1) });
    const flexTotal = total(list);
    const out = [];
    groupBy(list, (e) => e.itemName).forEach((g, name) => {
      if (g.length < 4) return;
      const amounts = g.map((e) => e.amount);
      const avg = mean(amounts);
      if (avg > 400) return; // 習慣型指的是小額、常常買的東西
      const monthlyCount = (g.length / days) * DAYS_PER_MONTH;
      const prevCount = prevList.filter((e) => e.itemName === name).length;
      const wd = groupBy(g, (e) => Utils.parseDate(e.date).getDay());
      const topDay = [...wd.entries()].sort((a, b) => b[1].length - a[1].length)[0];
      out.push({
        name, categoryId: g[0].categoryId, count: g.length, avg, p25: quantile(amounts, 0.25),
        min: Math.min(...amounts), max: Math.max(...amounts),
        perWeek: (g.length / days) * 7, monthlyCount, monthly: avg * monthlyCount,
        share: flexTotal > 0 ? total(g) / flexTotal : 0,
        prevCount: days >= 30 && daysBetween(ctx.first, ctx.today) >= 60 ? prevCount : null,
        topDay: topDay && topDay[1].length >= Math.max(2, g.length * 0.3) ? WEEKDAY_NAMES[topDay[0]] : null,
      });
    });
    return out.sort((a, b) => b.monthly - a.monthly);
  }

  /** 固定訂閱：連續 2 個月以上、一個月一次、金額穩定 */
  function subscriptions(ctx) {
    const start = `${Utils.addMonths(ctx.month, -3)}-01`;
    const list = Store.listExpenses({ start, end: ctx.today }).filter((e) => e.categoryId === 'subscription');
    const out = [];
    groupBy(list, (e) => e.itemName).forEach((g, name) => {
      const months = groupBy(g, (e) => e.date.slice(0, 7));
      if (months.size < 2 || [...months.values()].some((x) => x.length > 1)) return;
      const mid = quantile(g.map((e) => e.amount), 0.5);
      if (g.some((e) => Math.abs(e.amount - mid) > mid * 0.15)) return;
      out.push({ name, amount: mid });
    });
    return out.sort((a, b) => a.amount - b.amount);
  }

  /* =========================================================
     換算：打工時間、願望清單
     ========================================================= */
  function equivalents(monthly, withWish = true) {
    const out = [`一年約 ${money(monthly * 12)}`];
    const min = WorkEquivalent.minutesFor(monthly);
    if (min) out.push(`每月約等於打工 ${WorkEquivalent.formatMinutes(min)}`);
    const wish = Store.listWishes().filter((w) => w.status === 'cooling' || w.status === 'due')
      .sort((a, b) => a.price - b.price)[0];
    if (withWish && wish && monthly > 0) {
      const months = Math.ceil(wish.price / monthly);
      if (months <= 24) out.push(`${months} 個月就能存到願望清單裡的${q(wish.name)}`);
    }
    return out;
  }

  /* =========================================================
     整體健檢
     ========================================================= */
  function analyze() {
    const ctx = context();
    if (!ctx.all.length) return { empty: true };
    const prefs = loadPrefs();
    const base = baseline(ctx);
    const pattern = dailyPattern(ctx);
    const fc = forecast(ctx, pattern, base);
    const findings = []; // { tone: 'good' | 'watch' | 'info', score, text }
    const actions = []; // { title, how, monthly }
    const tips = []; // 沒有金額、但值得一提的做法
    const kept = [];

    // 1. 跟你平常同一段日期比：每一類
    if (base.months.length) {
      const curCat = aggregate(ctx.monthList, (e) => e.categoryId);
      const curItem = aggregate(ctx.monthList, (e) => e.itemName);
      const baseCat = new Map(Object.entries(base.catSpan).map(([k, v]) => [k, { amount: v, count: 0 }]));
      diffs(curCat, baseCat).forEach((d) => {
        const usual = d.prev.amount;
        if (LUMPY.includes(d.key)) return; // 帳單、訂閱只是扣款日期不同
        if (Math.abs(d.diff) < Math.max(300, usual * 0.3)) return;
        if (d.diff > 0) {
          const itemD = diffs(
            new Map([...curItem].filter(([k]) => ctx.monthList.some((e) => e.itemName === k && e.categoryId === d.key))),
            new Map(Object.entries(base.itemSpan).map(([k, v]) => [k, v])),
          ).filter((x) => x.diff > 0 && ctx.monthList.some((e) => e.itemName === x.key && e.categoryId === d.key))[0];
          let text = `${catName(d.key)}本月到今天花了 ${money(d.cur.amount)}，你平常同一段時間約 ${money(usual)}，多了 ${money(d.diff)}${usual > 0 ? `（+${pct(d.diff, usual)}）` : ''}。`;
          if (itemD) text += `主要是${q(itemD.key)}：${effectOf(itemD).text}。`;
          findings.push({ tone: 'watch', score: d.diff, text });
          // 接下來回到平常的節奏
          const usualPerDay = (base.catFull[d.key] || 0) / DAYS_PER_MONTH;
          const curPerDay = d.cur.amount / ctx.day;
          const save = (curPerDay - usualPerDay) * fc.restDays;
          const cat = Categories.get(d.key);
          if (ESSENTIAL.includes(d.key)) return;
          if (prefs.keepCats.includes(d.key)) { kept.push(cat.name); return; }
          if (save >= 100) {
            actions.push({
              key: `cat:${d.key}`, monthly: save,
              title: `剩下 ${fc.restDays} 天，讓${catName(d.key)}回到你平常的節奏`,
              how: `你平常一天約花 ${money(usualPerDay)} 在這一類，這個月目前是一天 ${money(curPerDay)}。剩下的日子回到平常的節奏，本月可以少花約 ${money(save)}。`,
            });
          }
        } else {
          findings.push({ tone: 'good', score: -d.diff * 0.8, text: `${catName(d.key)}本月到今天 ${money(d.cur.amount)}，比你平常同一段時間少了 ${money(-d.diff)}，做得很好。` });
        }
      });
    }

    // 2. 習慣型小額支出
    const habits = habitItems(ctx);
    habits.slice(0, 2).forEach((h, i) => {
      let text = `${q(h.name)}是你${i === 0 ? '最固定' : '另一個固定'}的小習慣：每週約 ${h.perWeek.toFixed(1)} 次、平均 ${money(h.avg)}，一個月約 ${money(h.monthly)}（占彈性支出的 ${Utils.formatPercent(h.share)}）。`;
      if (h.topDay) text += `${h.topDay}最常買。`;
      if (h.prevCount !== null && h.prevCount >= 2 && Math.abs(h.count - h.prevCount) >= Math.max(2, h.prevCount * 0.25)) {
        text += `比再之前的 30 天${h.count > h.prevCount ? '多' : '少'}了 ${Math.abs(h.count - h.prevCount)} 次。`;
      }
      findings.push({ tone: 'info', score: h.monthly * 0.6, text });
    });
    habits.forEach((h) => {
      if (isKept(prefs, h)) { kept.push(h.name); return; }
      const cut = Math.max(1, Math.round(h.monthlyCount * 0.3));
      const save = cut * h.avg;
      if (save < 80) return;
      let how = `你一個月大約買 ${Math.round(h.monthlyCount)} 次，改成 ${Math.max(0, Math.round(h.monthlyCount) - cut)} 次就好，不用完全戒掉。`;
      if (h.topDay) how += `可以先從最常買的${h.topDay}開始。`;
      if (h.p25 <= h.avg * 0.85 && h.avg - h.p25 >= 8) {
        how += `另外，你買過比較便宜的選擇（約 ${money(h.p25)}），每次都選它的話一個月還能再省約 ${money((h.avg - h.p25) * (h.monthlyCount - cut))}。`;
      }
      actions.push({ key: `item:${h.name}`, monthly: save, title: `${q(h.name)}每月少買 ${cut} 次`, how });
    });

    // 3. 週末效應
    if (pattern && pattern.weekdayCount >= 8 && pattern.weekendCount >= 4
      && pattern.weekend >= pattern.weekday * 1.4 && pattern.weekend - pattern.weekday >= 100) {
      let text = `你週末一天平均花 ${money(pattern.weekend)}，平日是 ${money(pattern.weekday)}（約 ${(pattern.weekend / Math.max(1, pattern.weekday)).toFixed(1)} 倍）。`;
      if (pattern.weekendCat) text += `多出來的主要是${catName(pattern.weekendCat)}。`;
      findings.push({ tone: 'info', score: (pattern.weekend - pattern.weekday) * 4, text });
      const cap = round50(pattern.weekday * 1.3);
      const save = (pattern.weekend - cap) * 8.7;
      if (save >= 100 && !(pattern.weekendCat && prefs.keepCats.includes(pattern.weekendCat))) {
        actions.push({
          key: 'weekend', monthly: save,
          title: `週末給自己一天 ${money(cap)} 的上限`,
          how: `比你平日多一點、但比現在的週末少。照這樣一個月約有 8～9 個週末日，可以少花約 ${money(save)}。`,
        });
      }
    }

    // 4. 大額支出（最近 30 天）
    const days = windowDays(ctx);
    const recentFlex = Store.listExpenses({ start: Utils.addDays(ctx.today, -(days - 1)), end: ctx.today }).filter(isFlexible);
    const bigCut = Math.max(800, quantile(recentFlex.map((e) => e.amount), 0.5) * 6);
    const bigs = recentFlex.filter((e) => e.amount >= bigCut).sort((a, b) => b.amount - a.amount);
    if (bigs.length) {
      findings.push({
        tone: 'info', score: total(bigs) * 0.4,
        text: `最近 ${days} 天有 ${bigs.length} 筆比較大的彈性支出：${bigs.slice(0, 3).map((e) => `${q(e.itemName)} ${money(e.amount)}`).join('、')}，合計占這段期間彈性支出的 ${pct(total(bigs), total(recentFlex))}。`,
      });
      tips.push('超過 NT$ 800 的東西，可以先放進願望清單冷靜 24 小時，隔天還想要再買。');
    }

    // 5. 小額累積
    const small = recentFlex.filter((e) => e.amount <= 100);
    if (small.length >= 20) {
      findings.push({ tone: 'info', score: total(small) * 0.3, text: `NT$ 100 以下的彈性小額消費，最近 ${days} 天有 ${small.length} 筆、合計 ${money(total(small))}；一筆一筆不明顯，加起來不少。` });
    }

    // 6. 固定訂閱
    const subs = subscriptions(ctx);
    if (subs.length) {
      const m = sum(subs.map((s) => s.amount));
      findings.push({ tone: 'info', score: m * 0.5, text: `你有 ${subs.length} 個固定訂閱（${subs.map((s) => q(s.name)).join('、')}），每月約 ${money(m)}，一年約 ${money(m * 12)}。` });
      const cheapest = subs.find((s) => !isKept(prefs, { name: s.name, categoryId: 'subscription' }));
      if (cheapest && subs.length >= 2) {
        actions.push({
          key: `sub:${cheapest.name}`, monthly: cheapest.amount,
          title: '檢查訂閱是不是都還常用',
          how: `如果其中一個最近很少用（例如${q(cheapest.name)}），先暫停，一年可以省 ${money(cheapest.amount * 12)}；需要時再訂回來就好。`,
        });
      }
    }

    // 7. 每餐預算
    const meal = MealBudget.compute();
    if (meal.hasBudget && meal.level === 'danger') {
      findings.push({ tone: 'watch', score: 800, text: `${esc(meal.message)}。三餐不建議省，比較適合從上面的彈性支出調整。` });
    }

    findings.sort((a, b) => b.score - a.score);
    // 好消息至少放一則
    const good = findings.find((f) => f.tone === 'good');
    const shown = findings.slice(0, 5);
    if (good && !shown.includes(good)) shown[shown.length - 1] = good;

    actions.sort((a, b) => b.monthly - a.monthly);
    // 「回到平常的節奏」只影響本月，不換算成一年
    const top = actions.slice(0, 3).map((a, i) => ({
      ...a, thisMonth: a.key.startsWith('cat:'), worth: a.key.startsWith('cat:') ? [] : equivalents(a.monthly, i === 0),
    }));
    const topSum = sum(top.map((a) => a.monthly));

    const notes = [
      `看了 ${ctx.recordDays} 天、${ctx.all.length} 筆紀錄（${Utils.formatDate(ctx.first)}～${Utils.formatDate(ctx.today)}）。`,
      base.months.length
        ? `「平常」是 ${base.months.map(Utils.formatMonth).join('、')} 同一段日期（1～${ctx.day} 號）的平均，所以比的是你自己的習慣。`
        : '還沒有完整的月份可以當「平常」（要在某個月 5 號以前就開始記帳），所以這次先不比較類別。',
      pattern
        ? `月底預估 = 已花 ${money(fc.spent)} + 剩下的平日 ${fc.restDays - fc.weekendDays} 天 × ${money(pattern.weekday)} + 週末 ${fc.weekendDays} 天 × ${money(pattern.weekend)}${fc.lumpy ? ` + 帳單 / 訂閱還沒扣的平常金額 ${money(fc.lumpy)}` : ''}。平日 / 週末平均取最近 ${pattern.days} 天，不含帳單、訂閱與 ${money(pattern.cut)} 以上的單筆；範圍依每天花費的起伏估算。`
        : '記帳天數還太少，月底預估只用目前已花的金額。',
      '三餐、交通、帳單、醫療、教育、日用雜貨、家庭、工作、車與捐款視為必要支出，不會建議你減少。',
      '建議的金額是「減少大約三成次數」或「回到你平常的節奏」這類做得到的幅度，不是要你完全不花。',
    ];
    if (kept.length || prefs.keepItems.length || prefs.keepCats.length) {
      const names = [...new Set([...prefs.keepItems, ...prefs.keepCats.map((c) => Categories.get(c).name)])];
      notes.push(`依你的偏好，${names.map(q).join('、')}不列入建議。`);
    }

    return {
      empty: false, ctx, base, pattern, fc, prefs,
      findings: shown, actions: top, allActions: actions, tips, topSum,
      lowData: ctx.recordDays < 10,
      notes,
    };
  }

  /* =========================================================
     單一品項分析
     ========================================================= */
  function itemReport(name) {
    const ctx = context();
    let start = Utils.addDays(ctx.today, -89);
    if (start < ctx.first) start = ctx.first;
    const list = Store.listExpenses({ start, end: ctx.today }).filter((e) => e.itemName === name);
    if (!list.length) return null;
    const days = daysBetween(start, ctx.today);
    const amounts = list.map((e) => e.amount);
    const last30 = list.filter((e) => e.date > Utils.addDays(ctx.today, -30)).length;
    const prev30 = list.filter((e) => e.date <= Utils.addDays(ctx.today, -30) && e.date > Utils.addDays(ctx.today, -60)).length;
    const wd = [...groupBy(list, (e) => Utils.parseDate(e.date).getDay()).entries()].sort((a, b) => b[1].length - a[1].length);
    const monthly = (total(list) / days) * DAYS_PER_MONTH;
    const e0 = list[0];
    const prefs = loadPrefs();
    return {
      name, categoryId: e0.categoryId, days, count: list.length, total: total(list),
      avg: mean(amounts), min: Math.min(...amounts), max: Math.max(...amounts), p25: quantile(amounts, 0.25),
      perWeek: (list.length / days) * 7, monthlyCount: (list.length / days) * DAYS_PER_MONTH, monthly,
      last30, prev30: days >= 60 ? prev30 : null,
      topDay: wd[0] && wd[0][1].length >= Math.max(2, list.length * 0.3) ? WEEKDAY_NAMES[wd[0][0]] : null,
      essential: isMeal(e0) || ESSENTIAL.includes(e0.categoryId),
      kept: isKept(prefs, { name, categoryId: e0.categoryId }),
      worth: equivalents(monthly),
    };
  }

  /* =========================================================
     存錢計畫：每月想多存 target 元
     ========================================================= */
  function savingsPlan(target, exclude = []) {
    const ctx = context();
    const prefs = loadPrefs();
    const habits = habitItems(ctx).filter((h) => !isKept(prefs, h) && !exclude.includes(h.name));
    const cands = habits.map((h) => ({
      kind: 'item', name: h.name, categoryId: h.categoryId, monthly: h.monthly, avg: h.avg,
      monthlyCount: h.monthlyCount, capacity: h.monthly * 0.4,
    }));
    const days = windowDays(ctx);
    const habitNames = new Set(habits.map((h) => h.name));
    const rest = Store.listExpenses({ start: Utils.addDays(ctx.today, -(days - 1)), end: ctx.today })
      .filter((e) => isFlexible(e) && !habitNames.has(e.itemName) && !isKept(prefs, e) && !exclude.includes(e.itemName));
    groupBy(rest, (e) => e.categoryId).forEach((g, cat) => {
      if (LUMPY.includes(cat)) return; // 訂閱是「取消哪一個」的問題，不適合「少花一點」
      const monthly = (total(g) / days) * DAYS_PER_MONTH;
      if (monthly >= 300) cands.push({ kind: 'category', categoryId: cat, monthly, capacity: monthly * 0.25 });
    });
    cands.sort((a, b) => b.capacity - a.capacity);
    const capacity = sum(cands.map((c) => c.capacity));
    const plan = [];
    let left = target;
    cands.forEach((c) => {
      if (left <= 0) return;
      if (c.kind === 'item') {
        const maxTimes = Math.max(1, Math.floor(c.monthlyCount * 0.5));
        const times = Math.min(maxTimes, Math.max(1, Math.round(Math.min(c.capacity, left) / c.avg)));
        const save = times * c.avg;
        plan.push({
          save,
          text: `${q(c.name)}：每月從約 ${Math.round(c.monthlyCount)} 次減到 ${Math.max(0, Math.round(c.monthlyCount) - times)} 次（平均一次 ${money(c.avg)}）`,
        });
        left -= save;
      } else {
        const save = round50(Math.min(c.capacity, left));
        plan.push({ save, text: `${catName(c.categoryId)}其他支出：每月控制在 ${money(round50(c.monthly - save))} 以內（最近約 ${money(c.monthly)}）` });
        left -= save;
      }
    });
    const planned = sum(plan.map((x) => x.save));
    const short = Math.max(0, target - planned);
    const wage = WorkEquivalent.getWage();
    const b = Budget.getForMonth(ctx.month);
    return {
      target, plan, planned, capacity, short,
      shortHours: short > 0 && wage ? Math.ceil(short / wage) : null,
      savingsGoal: b ? b.savingsGoal : null,
      lowData: ctx.recordDays < 10,
      worth: equivalents(Math.min(planned, target)),
    };
  }

  /* =========================================================
     假設情境：「如果我買了 2000 元的東西，下週要怎麼調整？」
     ========================================================= */
  /** 三餐與必要支出每天平均（下週至少要留這些） */
  function essentialDaily(pattern) {
    if (!pattern) return 0;
    const list = Store.listExpenses({ start: pattern.start, end: pattern.end })
      .filter((e) => !LUMPY.includes(e.categoryId) && e.amount < pattern.cut && !isFlexible(e));
    return total(list) / pattern.days;
  }

  /** 把一週要少花的金額分配到常買的小東西與彈性類別（暫時性的調整，幅度可以比長期計畫大一點） */
  function weeklyCuts(ctx, weekCut, prefs, exclude = []) {
    const habits = habitItems(ctx).filter((h) => !isKept(prefs, h) && h.perWeek >= 1 && !exclude.includes(h.name));
    const cands = habits.map((h) => ({
      kind: 'item', name: h.name, avg: h.avg, perWeek: h.perWeek, capacity: h.avg * h.perWeek * 0.6,
    }));
    const days = windowDays(ctx);
    const habitNames = new Set(habits.map((h) => h.name));
    const rest = Store.listExpenses({ start: Utils.addDays(ctx.today, -(days - 1)), end: ctx.today })
      .filter((e) => isFlexible(e) && !habitNames.has(e.itemName) && !isKept(prefs, e) && !LUMPY.includes(e.categoryId) && !exclude.includes(e.itemName));
    groupBy(rest, (e) => e.categoryId).forEach((g, cat) => {
      const weekly = (total(g) / days) * 7;
      if (weekly >= 60) cands.push({ kind: 'category', categoryId: cat, weekly, capacity: weekly * 0.5 });
    });
    cands.sort((a, b) => b.capacity - a.capacity);
    const cuts = [];
    let left = weekCut;
    cands.forEach((c) => {
      if (left <= 5) return;
      if (c.kind === 'item') {
        const usual = Math.round(c.perWeek);
        const maxTimes = Math.max(1, Math.floor(usual * 0.6));
        const times = Math.min(maxTimes, Math.max(1, Math.round(Math.min(c.capacity, left) / c.avg)));
        const save = times * c.avg;
        cuts.push({ save, text: `${q(c.name)}：下週從平常約 ${usual} 次減到 ${Math.max(0, usual - times)} 次（一次約 ${money(c.avg)}）` });
        left -= save;
      } else {
        const cap = Math.max(0, Math.round((c.weekly - Math.min(c.capacity, left)) / 10) * 10);
        const save = c.weekly - cap;
        cuts.push({ save, text: `${catName(c.categoryId)}：下週控制在 ${money(cap)} 以內（平常一週約 ${money(c.weekly)}）` });
        left -= save;
      }
    });
    return { cuts, covered: sum(cuts.map((x) => x.save)), capacity: sum(cands.map((c) => c.capacity)) };
  }

  /**
   * @param {{amount:number, recurring?:null|'day'|'week'|'month', categoryId?:string}} input
   *   recurring 為 null 表示一次性支出；day / week / month 表示每天 / 每週 / 每月都多花 amount
   */
  function whatIf({ amount, recurring = null, categoryId = '', item = '' }) {
    const exclude = item ? [item] : [];
    const ctx = context();
    const prefs = loadPrefs();
    const base = baseline(ctx);
    const pattern = dailyPattern(ctx);
    const fc = forecast(ctx, pattern, base);

    // 本月會多花多少（每天 / 每週的從今天起算）
    let thisMonthExtra = amount;
    if (recurring === 'day') thisMonthExtra = amount * (fc.restDays + 1);
    if (recurring === 'week') thisMonthExtra = amount * Math.max(1, Math.round((fc.restDays + 1) / 7));
    const monthlyExtra = recurring === 'day' ? amount * DAYS_PER_MONTH : recurring === 'week' ? amount * (DAYS_PER_MONTH / 7) : recurring === 'month' ? amount : 0;

    const reference = fc.hasBudget ? fc.spendable : fc.usualMonth;
    const newProjected = fc.projected + thisMonthExtra;
    const need = reference ? newProjected - reference : null;

    // 下週的平常花費與最少要留的必要支出
    const nextWeek = Utils.weekRange(Utils.addDays(ctx.today, 7));
    const usualWeek = pattern ? pattern.weekday * 5 + pattern.weekend * 2 : null;
    const essWeek = essentialDaily(pattern) * 7;
    const flexWeek = usualWeek !== null ? Math.max(0, usualWeek - essWeek) : 0;
    const maxWeekCut = flexWeek * 0.6;
    const weeksLeft = Math.max(1, Math.round(fc.restDays / 7));

    let plan = null;
    if (need !== null && need > 0 && pattern) {
      // 一週補不回來就分幾週（最多到月底；月底很近時最多 2 週）
      const maxWeeks = Math.max(2, weeksLeft);
      let weeks = 1;
      while (weeks < maxWeeks && need / weeks > maxWeekCut) weeks += 1;
      const weekCut = need / weeks;
      const doable = Math.min(weekCut, maxWeekCut);
      const factor = usualWeek > 0 ? Math.max(0, (usualWeek - doable) / usualWeek) : 1;
      plan = {
        weeks, weekCut, feasible: weekCut <= maxWeekCut + 1,
        weeksNeeded: maxWeekCut >= 1 ? Math.ceil(need / maxWeekCut) : null,
        weekBudget: Math.max(essWeek, usualWeek - doable),
        weekdayCap: Math.round((pattern.weekday * factor) / 10) * 10,
        weekendCap: Math.round((pattern.weekend * factor) / 10) * 10,
        ...weeklyCuts(ctx, doable, prefs, recurring ? exclude : []),
        crossesMonth: nextWeek.start.slice(0, 7) !== ctx.month,
      };
    }

    // 類別預算
    let category = null;
    if (categoryId && fc.hasBudget) {
      const st = Budget.categoryStatus(ctx.month, categoryId);
      if (st.hasBudget) category = { name: Categories.get(categoryId).name, budget: st.budget, before: st.remaining, after: st.remaining - thisMonthExtra };
    }

    // 長期：每月固定多花時，從哪裡省回來
    const offset = recurring ? savingsPlan(monthlyExtra, exclude) : null;
    const wish = !recurring && amount >= 800;
    const minutes = WorkEquivalent.minutesFor(amount);

    return {
      amount, recurring, thisMonthExtra, monthlyExtra, fc, pattern, reference,
      refLabel: fc.hasBudget ? '可花費' : '你平常一個月',
      newProjected, need, nextWeek, usualWeek, essWeek, flexWeek, maxWeekCut, plan, category, offset,
      savingsAfter: fc.hasBudget ? fc.income - newProjected : null,
      savingsGoal: fc.hasBudget ? fc.savingsGoal : null,
      work: minutes ? WorkEquivalent.formatMinutes(minutes) : null,
      wish, lowData: ctx.recordDays < 10,
    };
  }

  /** 某個品項最近 90 天的平均單價（沒有紀錄回傳 null） */
  function itemAvgPrice(name) {
    const today = Utils.today();
    const list = Store.listExpenses({ start: Utils.addDays(today, -89), end: today }).filter((e) => e.itemName === name);
    return list.length ? mean(list.map((e) => e.amount)) : null;
  }

  return {
    analyze, explainChange, itemReport, savingsPlan, whatIf, itemAvgPrice,
    loadPrefs, keep, setGoal, resetPrefs,
    ESSENTIAL, quantile,
  };
})();
