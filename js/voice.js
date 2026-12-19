/**
 * voice.js
 * 職責：語音記帳 —— 語音辨識（Web Speech API）、文字解析（規則方式）、確認畫面、
 * 入帳後的語音播報（Web Speech Synthesis API）與消費力判斷。
 *
 * ⚠️ 不呼叫任何付費 API 或 AI 模型：
 *   - 辨識只用瀏覽器內建的 SpeechRecognition / webkitSpeechRecognition。
 *   - 解析只用正規表示式與關鍵字對應；判斷不出來的欄位一律留空，由使用者補填，不猜測。
 *   - 「一筆一筆記」模式：解析結果先顯示在確認畫面，使用者按「確認入帳」後才寫入資料。
 *   - 「描述一整天」模式：一段話拆成多筆花費，判斷得出金額與類別的自動入帳，
 *     每一筆都可以復原；判斷不出來的列出來讓使用者補記，不猜測。
 */
const Voice = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = Utils.escapeHtml;
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;

  /* =========================================================
     一、文字解析（規則方式）
     ========================================================= */

  /** 類別關鍵字（比對時取「最長」的關鍵字，例如「飯店」優先於「飯」） */
  const KEYWORDS = {
    food_drink: ['早餐', '午餐', '晚餐', '宵夜', '消夜', '早午餐', '下午茶', '點心', '咖啡', '拿鐵', '飲料', '手搖', '手搖飲',
      '珍奶', '奶茶', '紅茶', '綠茶', '果汁', '便當', '自助餐', '學餐', '麵', '拉麵', '飯', '炒飯', '滷肉飯', '火鍋', '雞排',
      '鹹酥雞', '滷味', '小吃', '水餃', '餐', '三明治', '蛋餅', '漢堡', '吐司', '豆漿', '牛肉麵', '披薩', '壽司', '麥當勞', '肯德基', '摩斯', '星巴克', '路易莎', 'uber eats', 'foodpanda', '外送'],
    transport: ['捷運', '公車', '客運', '計程車', '小黃', 'uber', '高鐵', '火車', '台鐵', 'youbike', '腳踏車', '悠遊卡', '車資', '車費'],
    entertainment: ['電影', '遊戲', '電玩', 'ktv', '唱歌', '演唱會', '展覽', '桌遊', '密室', '漫畫', '聚會', '夜唱', '遊樂園'],
    shopping: ['衣服', '褲子', '外套', '鞋子', '鞋', '包包', '網購', '蝦皮', '耳機', '手機殼', '充電線', '筆電', '3c'],
    family: ['孝親', '孝親費', '家用', '家人', '爸媽'],
    bills: ['房租', '水費', '電費', '水電', '水電費', '電話費', '電信', '電信費', '手機費', '網路費', '瓦斯', '管理費', '帳單'],
    car: ['加油', '油錢', '停車', '停車費', '保養', '機車', '汽車', '洗車', '罰單'],
    travel: ['機票', '住宿', '飯店', '旅館', '民宿', '旅遊', '旅行', '門票', '行李'],
    personal: ['剪髮', '剪頭髮', '理髮', '美髮', '保養品', '化妝品', '洗髮精', '洗面乳', '牙刷'],
    health: ['看醫生', '看診', '掛號', '診所', '醫院', '藥', '藥局', '維他命', '保健食品', '牙醫'],
    education: ['課本', '書', '買書', '文具', '影印', '列印', '補習', '學費', '課程', '講義', '原文書'],
    grocery: ['超市', '全聯', '家樂福', '好市多', '量販', '衛生紙', '洗衣精', '日用品', '雜貨', '採買'],
    gift: ['禮物', '紅包', '請客', '送禮', '生日禮物'],
    sports: ['健身', '健身房', '羽球', '籃球', '游泳', '運動', '瑜珈', '球場'],
    work: ['打工', '實習', '制服', '工作用品'],
    subscription: ['訂閱', 'netflix', 'spotify', 'youtube', 'icloud', '雲端空間', '會員費'],
    donation: ['捐款', '捐錢', '奉獻', '公益'],
  };

  const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const CN_UNITS = { 十: 10, 百: 100, 千: 1000 };
  const NUMBER_RE = /\d+(?:\.\d{1,2})?|[零〇一二兩三四五六七八九十百千萬]+/g;
  const CURRENCY_RE = /^\s*(?:塊錢|元整|元|塊|圓|塊錢|dollars?|nt)/i;
  // 數字後面接這些量詞時，代表數量而不是金額（例如「兩杯」「一個」）
  const MEASURE_RE = /^\s*(?:杯|個|份|張|次|本|件|顆|碗|瓶|包|支|條|盒|雙|台|位|人|天|點|號|月|年|日|分|小時|樣|罐|串|片|趟|站|公里|折)/;
  const DATE_WORDS = [
    { re: /今天|今日/g, offset: 0 },
    { re: /昨天|昨日/g, offset: -1 },
    { re: /前天/g, offset: -2 },
  ];
  // 句首 / 句尾常見的贅字（只在開頭、結尾移除，避免誤刪品項中的字）
  const LEADING = ['幫我記', '記一筆', '幫我', '我今天', '我剛剛', '我', '剛剛', '剛才', '總共', '一共', '花了', '花', '付了', '付',
    '買了', '買', '吃了', '吃', '喝了', '喝', '搭了', '搭', '坐了', '坐', '去了', '去', '看了', '看', '用了', '用', '了', '的',
    '然後', '接著', '之後', '後來', '再來', '還有', '另外', '最後', '又', '再', '還', '就', '也', '先', '有'];
  const TRAILING = ['總共', '一共', '大概', '左右', '差不多', '花了', '付了', '元整', '塊錢', '元', '塊', '錢', '了', '的',
    '喔', '啊', '吧', '耶', '呢', '囉', '回家', '回宿舍', '去學校', '上課', '上班'];
  // 句中的時段與同行者（「中午跟朋友吃拉麵」→ 拉麵）；時段也用來推測餐別
  const TIME_WORDS = [
    { re: /早上|早晨|一早/g, meal: 'breakfast' },
    { re: /中午/g, meal: 'lunch' },
    { re: /晚上|傍晚/g, meal: 'dinner' },
    { re: /下午|半夜|深夜|宵夜時/g, meal: '' },
  ];
  const COMPANION_RE = /(跟|和|與|陪)(朋友|同學|室友|家人|爸媽|男友|女友|男朋友|女朋友|同事|社團)(們)?(一起)?|一起/g;

  /** 中文數字轉數字：一百二 → 120、兩百三十 → 230、一千五 → 1500、一萬二 → 12000、一百零五 → 105 */
  function chineseToNumber(str) {
    const s = String(str);
    if (!/^[零〇一二兩三四五六七八九十百千萬]+$/.test(s)) return NaN;
    // 沒有單位字、只有數字（例如「一二零」）：逐字讀
    if (!/[十百千萬]/.test(s)) return Number([...s].map((c) => CN_DIGITS[c]).join(''));

    const parseSection = (part, defaultUnitForTail) => {
      let total = 0;
      let num = 0;
      let lastUnit = 0;
      let zero = false;
      for (const ch of part) {
        if (ch in CN_DIGITS) {
          if (CN_DIGITS[ch] === 0) zero = true;
          num = CN_DIGITS[ch];
        } else if (ch in CN_UNITS) {
          const u = CN_UNITS[ch];
          total += (num || (u === 10 ? 1 : 0)) * u; // 「十五」的十前面沒有數字，視為一十
          num = 0;
          lastUnit = u;
          zero = false;
        } else {
          return NaN;
        }
      }
      if (num) {
        // 口語省略：「一百二」= 一百二十、「一千五」= 一千五百；有「零」時不省略（一百零五）
        if (lastUnit >= 100 && !zero) total += num * (lastUnit / 10);
        else if (!lastUnit && defaultUnitForTail) total += num * defaultUnitForTail;
        else total += num;
      }
      return total;
    };

    const parts = s.split('萬');
    if (parts.length > 2) return NaN;
    if (parts.length === 2) {
      const high = parts[0] ? parseSection(parts[0]) : 1;
      // 「一萬二」= 一萬二千
      const low = parts[1] ? parseSection(parts[1], 1000) : 0;
      return high * 10000 + low;
    }
    return parseSection(s);
  }

  function normalizeText(text) {
    return String(text ?? '')
      .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
      .replace(/(\d),(?=\d{3})/g, '$1')
      .replace(/[$＄]|NT\$|新台幣|台幣/gi, '')
      .trim();
  }

  /** 找出金額：回傳 { value, start, end }，找不到時回傳 null（不猜測） */
  function findAmount(text) {
    const candidates = [];
    let m;
    NUMBER_RE.lastIndex = 0;
    while ((m = NUMBER_RE.exec(text))) {
      const raw = m[0];
      const start = m.index;
      let end = start + raw.length;
      const after = text.slice(end);
      const before = text.slice(0, start);
      if (MEASURE_RE.test(after) || /第\s*$/.test(before)) continue;
      const isArabic = /^\d/.test(raw);
      const value = isArabic ? Number(raw) : chineseToNumber(raw);
      if (!isFinite(value) || value <= 0) continue;
      const unit = after.match(CURRENCY_RE);
      if (unit) end += unit[0].length;
      const atEnd = /^[\s，。,.!！?？喔啊吧耶呢囉了]*$/.test(text.slice(end));
      const strongChinese = !isArabic && (/[十百千萬]/.test(raw) || raw.length >= 2);
      // 單一個中文數字、後面沒有「元」也不在句尾（例如「三明治」的三）：不當成金額
      if (!isArabic && !strongChinese && !unit && !atEnd) continue;
      const score = (unit ? 3 : 0) + (atEnd ? 2 : 0) + (isArabic || strongChinese ? 1 : 0);
      candidates.push({ value, start, end, score });
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => b.score - a.score || b.start - a.start);
    const best = candidates[0];
    return { ...best, value: Utils.round2(best.value) };
  }

  /** 找出類別：取最長的關鍵字；最長的關鍵字分屬不同類別時視為無法判斷 */
  function findCategory(text) {
    const lower = text.toLowerCase();
    const matches = [];
    Object.entries(KEYWORDS).forEach(([categoryId, words]) => {
      words.forEach((w) => {
        const idx = lower.indexOf(w.toLowerCase());
        if (idx >= 0) matches.push({ categoryId, word: text.substr(idx, w.length), length: w.length, idx, isName: false });
      });
    });
    // 直接說出類別名稱（例如「娛樂」「交通」）也算
    Categories.all().forEach((c) => {
      if (c.name.length < 2) return; // 「車」太短，容易誤判
      const idx = text.indexOf(c.name);
      if (idx >= 0) matches.push({ categoryId: c.id, word: c.name, length: c.name.length, idx, isName: true });
    });
    if (!matches.length) return null;
    const maxLen = Math.max(...matches.map((x) => x.length));
    const top = matches.filter((x) => x.length === maxLen);
    if (new Set(top.map((x) => x.categoryId)).size > 1) return null;
    const best = top.sort((a, b) => a.idx - b.idx)[0];
    const keyword = matches.filter((x) => x.categoryId === best.categoryId && !x.isName).sort((a, b) => b.length - a.length)[0];
    return {
      categoryId: best.categoryId,
      keyword: keyword ? keyword.word : '',
      names: matches.filter((x) => x.isName).map((x) => x.word),
    };
  }

  /** 餐別：句中出現「早餐、午餐、晚餐」時自動帶入（早午餐算午餐） */
  function findMealType(text) {
    const t = String(text || '');
    if (t.includes('早午餐')) return 'lunch';
    if (t.includes('早餐')) return 'breakfast';
    if (t.includes('午餐')) return 'lunch';
    if (t.includes('晚餐')) return 'dinner';
    return '';
  }

  function stripEdges(s) {
    let out = s.replace(/[\s，。,.!！?？、]+/g, ' ').trim();
    let changed = true;
    while (changed && out) {
      changed = false;
      for (const w of LEADING) {
        if (out.startsWith(w) && out.length > w.length) { out = out.slice(w.length).trim(); changed = true; break; }
      }
      for (const w of TRAILING) {
        if (out.endsWith(w) && out.length > w.length) { out = out.slice(0, -w.length).trim(); changed = true; break; }
      }
    }
    return out.replace(/\s+/g, ' ').trim();
  }

  /**
   * 解析一句話。無法判斷的欄位留空。
   * @returns {{ date: string, amount: number|null, categoryId: string, itemName: string, missing: string[] }}
   */
  function parse(input, opts = {}) {
    let text = normalizeText(input);
    // 日期：今天 / 昨天 / 前天；沒提到就是今天（整段描述時由 parseDay 傳入整段的日期）
    let date = opts.defaultDate || Utils.today();
    DATE_WORDS.forEach(({ re, offset }) => {
      if (re.test(text)) date = Utils.addDays(Utils.today(), offset);
      re.lastIndex = 0;
      text = text.replace(re, ' ');
    });

    // 時段（早上 / 中午 / 晚上）只用來推測餐別，同行者不算品項
    let timeMeal = '';
    TIME_WORDS.forEach(({ re, meal }) => {
      if (re.test(text) && !timeMeal) timeMeal = meal;
      re.lastIndex = 0;
      text = text.replace(re, ' ');
    });
    text = text.replace(COMPANION_RE, ' ');

    const amount = findAmount(text);
    let rest = amount ? `${text.slice(0, amount.start)} ${text.slice(amount.end)}` : text;

    const cat = findCategory(rest);
    if (cat) cat.names.forEach((n) => { rest = rest.split(n).join(' '); }); // 移除類別名稱
    let itemName = stripEdges(rest);
    if (LEADING.includes(itemName) || TRAILING.includes(itemName)) itemName = '';
    if (!itemName && cat && cat.keyword) itemName = cat.keyword;
    // 剩下的是一整句話（例如「所以決定不吃早餐只去便利商店買了一個」）時，改用比對到的關鍵字
    if (cat && cat.keyword && Utils.charLength(itemName) > 10) itemName = cat.keyword;
    itemName = Array.from(itemName).slice(0, 30).join('');

    const result = {
      date,
      amount: amount ? amount.value : null,
      categoryId: cat ? cat.categoryId : '',
      itemName,
      mealType: findMealType(input) || timeMeal,
    };
    // 說了早餐 / 午餐 / 晚餐但判斷不出類別時，類別視為食品與飲料（只靠時段推測的不算）
    if (findMealType(input) && !result.categoryId) result.categoryId = 'food_drink';
    if (result.categoryId !== 'food_drink') result.mealType = '';
    result.missing = ['amount', 'categoryId', 'itemName'].filter((k) => result[k] === null || result[k] === '');
    return result;
  }

  /** 依序列出句中所有「明確的」金額（有單位、阿拉伯數字或多字中文數字），用來切分整段描述 */
  function findAmounts(text) {
    const out = [];
    let m;
    NUMBER_RE.lastIndex = 0;
    while ((m = NUMBER_RE.exec(text))) {
      const raw = m[0];
      const start = m.index;
      let end = start + raw.length;
      const after = text.slice(end);
      if (MEASURE_RE.test(after) || /第\s*$/.test(text.slice(0, start))) continue;
      const isArabic = /^\d/.test(raw);
      const value = isArabic ? Number(raw) : chineseToNumber(raw);
      if (!isFinite(value) || value <= 0) continue;
      const unit = after.match(CURRENCY_RE);
      if (unit) end += unit[0].length;
      if (!isArabic && !unit && !(/[十百千萬]/.test(raw) || raw.length >= 2)) continue;
      out.push({ start, end });
    }
    return out;
  }

  /**
   * 解析一整段描述（例如「早上吃蛋餅三十五，中午跟朋友吃拉麵一百八，然後搭捷運二十五」），拆成多筆。
   * 切分依據：標點、「然後 / 接著…」、時段詞（早上 / 中午 / 晚上…），以及同一段裡有好幾個金額時的金額位置。
   * @returns {Array<{ segment: string, parsed: object }>} 每一段與它的解析結果（parse 的格式）
   */
  function parseDay(input) {
    let text = normalizeText(input);
    // 整段的日期（例如開頭說「昨天」）套用到每一段；個別段落有自己的日期詞時以段落為準
    let defaultDate = Utils.today();
    for (const { re, offset } of DATE_WORDS) {
      re.lastIndex = 0;
      if (re.test(text)) { defaultDate = Utils.addDays(Utils.today(), offset); re.lastIndex = 0; break; }
      re.lastIndex = 0;
    }
    text = text
      .replace(/(然後|接著|之後|後來|再來|還有|另外|最後|接下來)/g, '\n')
      .replace(/(早上|早晨|中午|下午|傍晚|晚上|半夜|深夜)/g, '\n$1');
    const parts = text.split(/[\n，。,.!！?？；;、]+/).map((x) => x.trim()).filter(Boolean);
    const segments = [];
    parts.forEach((part) => {
      const amts = findAmounts(part);
      if (amts.length <= 1) { segments.push(part); return; }
      // 同一段有多個金額：在每個金額後面切開（最後一個金額之後的字併入最後一段）
      let from = 0;
      amts.forEach((a, i) => {
        const to = i === amts.length - 1 ? part.length : a.end;
        segments.push(part.slice(from, to).trim());
        from = to;
      });
    });
    return segments.filter((seg) => seg.replace(/[\s]/g, '').length > 0)
      .map((segment) => ({ segment, parsed: parse(segment, { defaultDate }) }))
      // 有金額的片段一律列出；沒有金額的只在像是消費時列出（例如「買了衛生紙」），
      // 單純描述活動的片段（「今天天氣很好」「去圖書館讀書」）不列出
      .filter(({ segment, parsed }) => parsed.amount !== null
        || (parsed.categoryId && /買|吃|喝|搭|坐|繳|付|花|訂|儲值|加油|看電影/.test(segment)));
  }

  /** 給 AI 助理使用：從一句話找出類別 id（找不到時回傳 ''） */
  function matchCategory(text) {
    const c = findCategory(normalizeText(text));
    return c ? c.categoryId : '';
  }

  /* =========================================================
     二、語音播報與消費力判斷
     ========================================================= */
  function canSpeak() { return 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function'; }

  function speak(text) {
    if (!canSpeak()) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-TW';
      const voices = window.speechSynthesis.getVoices();
      const voice = voices.find((v) => /zh[-_]TW/i.test(v.lang)) || voices.find((v) => /^zh/i.test(v.lang));
      if (voice) u.voice = voice;
      window.speechSynthesis.speak(u);
    } catch (err) {
      console.warn('語音播報失敗', err);
    }
  }

  const fmtNum = (n) => Math.round(n).toLocaleString('zh-TW');

  /**
   * 入帳後的結果說明（語氣保持中性，只陳述數字）。
   * 消費力判斷：這筆金額 ÷ 記帳前該類別的剩餘預算。
   */
  function buildAnnouncement(record) {
    const c = Categories.get(record.categoryId);
    const month = Utils.monthOf(record.date);
    const label = month === Utils.currentMonth() ? '本月' : `${Number(month.slice(5))} 月`;
    const s = Budget.categoryStatus(month, record.categoryId);
    let text = `已記錄${record.itemName} ${fmtNum(record.amount)} 元`;
    if (!s.hasBudget) return `${text}。${label}${c.name}尚未設定預算。`;

    const before = s.remaining + record.amount; // 記這筆之前的剩餘預算
    if (s.remaining >= 0) {
      const ratio = before > 0 ? record.amount / before : 0;
      text += `，${label}${c.name}剩餘預算約 ${fmtNum(s.remaining)} 元。`;
      text += ratio < 0.01 ? '這筆不到記帳前剩餘預算的 1%' : `這筆約佔記帳前剩餘預算的 ${Math.round(ratio * 100)}%`;
      if (ratio >= 0.3) text += '，比例較高，可以留意接下來的支出';
      return `${text}。`;
    }
    if (before > 0) return `${text}，${label}${c.name}預算已用完，目前超出約 ${fmtNum(-s.remaining)} 元。`;
    return `${text}，${label}${c.name}目前超出預算約 ${fmtNum(-s.remaining)} 元。`;
  }

  /* =========================================================
     三、語音辨識與畫面
     ========================================================= */
  let recognition = null;
  let micState = 'idle'; // idle | listening | processing
  let gotResult = false;
  let hadError = false;
  let inputMode = 'voice'; // 目前確認畫面的資料來自 voice（說的）或 text（打字的）
  let confirming = false;
  let saving = false;
  const MODE_KEY = 'sbk:voiceMode';
  let mode = 'single';        // single = 一筆一筆記（確認後入帳）；day = 描述一整天（自動入帳）
  let dayFinal = '';          // 整天模式累積的辨識文字
  let dayInputMode = 'voice'; // 整天模式這次的來源：voice（說的）或 text（打字的）
  let daySkipped = [];        // 整天模式判斷不出來、等待補記的片段
  let fixingIndex = -1;       // 正在補記第幾個片段（-1 = 不是補記）
  try { if (localStorage.getItem(MODE_KEY) === 'day') mode = 'day'; } catch (err) { /* 忽略 */ }

  const MIC_LABELS = {
    idle: '按一下開始說話',
    listening: '聆聽中…（說完會自動停止，或再按一下）',
    processing: '處理中…',
  };
  const DAY_MIC_LABELS = {
    idle: '按一下開始描述今天',
    listening: '聆聽中…說完按一下結束',
    processing: '分析中…',
  };
  const MODE_HINTS = {
    single: '一次說一句，例如「午餐一百二」、「昨天搭捷運 35 元」。解析後先確認，再入帳。',
    day: '說出今天做了什麼，例如「早上吃蛋餅三十五，中午跟朋友吃拉麵一百八，然後搭捷運二十五」。聽得出金額與類別的花費會自動記帳，每一筆都可以復原。',
  };

  const ERROR_MESSAGES = {
    'not-allowed': '麥克風權限被拒絕。請在瀏覽器網址列左側的網站設定中允許使用麥克風，或改用下方的文字輸入。',
    'service-not-allowed': '瀏覽器不允許使用語音辨識服務。請確認網址為 HTTPS，或改用下方的文字輸入。',
    'no-speech': '沒有聽到聲音，請再按一次並靠近麥克風說話。',
    'audio-capture': '找不到麥克風，請確認裝置已連接麥克風。',
    network: '語音辨識需要網路連線，請確認網路後再試，或改用下方的文字輸入。',
    'language-not-supported': '這個瀏覽器不支援中文（台灣）語音辨識，請改用下方的文字輸入。',
  };

  function isSupported() { return Boolean(Recognition); }

  function setMicState(state) {
    micState = state;
    const btn = $('voice-mic');
    btn.dataset.state = state;
    btn.setAttribute('aria-pressed', String(state === 'listening'));
    $('voice-mic-label').textContent = (mode === 'day' ? DAY_MIC_LABELS : MIC_LABELS)[state];
    btn.disabled = state === 'processing';
  }

  function setStatus(text, type = '') {
    const el = $('voice-status');
    el.textContent = text || '';
    el.className = `voice-status${type ? ` voice-status-${type}` : ''}`;
  }

  function renderSupport() {
    const box = $('voice-unsupported');
    if (!isSupported()) {
      box.textContent = '此瀏覽器不支援語音輸入，請使用 Chrome 或 Edge，或改用手動輸入。';
      box.hidden = false;
      $('voice-mic').hidden = true;
      return;
    }
    if (!window.isSecureContext) {
      box.textContent = '語音輸入只能在 HTTPS 或 localhost 網址下使用。目前的網址不符合，請改用手動輸入。';
      box.hidden = false;
      $('voice-mic').hidden = true;
      return;
    }
    box.hidden = true;
    $('voice-mic').hidden = false;
  }

  function renderQuota() {
    const q = Subscription.voiceQuota();
    $('voice-quota').textContent = q.unlimited
      ? `目前方案：${Subscription.getPlan().name}，語音記帳不限次數`
      : `免費版：今天已語音記帳 ${q.used} / ${q.limit} 筆`;
  }

  function startListening() {
    if (micState === 'listening') { recognition && recognition.stop(); return; }
    if (micState !== 'idle' || confirming) return;
    if (!isSupported() || !window.isSecureContext) { renderSupport(); return; }
    if (Subscription.voiceQuota().remaining <= 0) { Subscription.openPaywall('voiceUnlimited'); return; }

    gotResult = false;
    hadError = false;
    setStatus('');
    $('voice-result').hidden = true;
    recognition = new Recognition();
    recognition.lang = 'zh-TW';
    recognition.maxAlternatives = 1;
    recognition.onstart = () => setMicState('listening');
    if (mode === 'day') {
      startDayListening();
      return;
    }
    recognition.continuous = false;      // 一筆模式：每次只辨識一句話
    recognition.interimResults = false;
    recognition.onaudioend = () => { if (!gotResult && !hadError) setMicState('processing'); };
    recognition.onresult = (e) => {
      gotResult = true;
      setMicState('processing');
      const transcript = e.results && e.results[0] && e.results[0][0] ? e.results[0][0].transcript : '';
      if (!transcript.trim()) {
        setStatus('沒有辨識到內容，請再試一次或改用文字輸入。', 'warn');
        return;
      }
      showConfirm(transcript, 'voice');
    };
    recognition.onerror = (e) => {
      hadError = true;
      if (e.error === 'aborted') return;
      setStatus(ERROR_MESSAGES[e.error] || '語音辨識失敗，請再試一次，或改用下方的文字輸入。', 'warn');
    };
    recognition.onend = () => {
      if (!gotResult && !hadError) setStatus('沒有辨識到內容，請再試一次或改用文字輸入。', 'warn');
      setMicState('idle');
      recognition = null;
    };
    try {
      recognition.start();
    } catch (err) {
      console.warn(err);
      setStatus('無法啟動語音辨識，請重新整理頁面後再試。', 'warn');
      setMicState('idle');
    }
  }

  /** 整天模式：連續辨識，邊說邊顯示文字，結束後一次分析 */
  function startDayListening() {
    dayFinal = '';
    $('voice-live').textContent = '';
    $('voice-live').hidden = false;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        const r = e.results[i];
        const t = r && r[0] ? r[0].transcript : '';
        if (r.isFinal) dayFinal += `${t}，`;
        else interim += t;
      }
      gotResult = Boolean(dayFinal.trim());
      $('voice-live').textContent = dayFinal + interim;
    };
    recognition.onerror = (e) => {
      if (e.error === 'aborted' || e.error === 'no-speech') return;
      hadError = true;
      setStatus(ERROR_MESSAGES[e.error] || '語音辨識失敗，請再試一次，或改用下方的文字輸入。', 'warn');
    };
    recognition.onend = () => {
      recognition = null;
      $('voice-live').hidden = true;
      setMicState('idle');
      if (dayFinal.trim()) processDay(dayFinal, 'voice');
      else if (!hadError) setStatus('沒有辨識到內容，請再試一次或改用文字輸入。', 'warn');
    };
    try {
      recognition.start();
    } catch (err) {
      console.warn(err);
      setStatus('無法啟動語音辨識，請重新整理頁面後再試。', 'warn');
      setMicState('idle');
    }
  }

  function parseTypedText() {
    const value = $('voice-text').value.trim();
    if (!value) {
      UI.setFieldError($('voice-input-card'), 'voiceText', mode === 'day'
        ? '請先輸入一段話，例如：早上蛋餅三十五，中午拉麵一百八'
        : '請先輸入一句話，例如：午餐一百二');
      $('voice-text').focus();
      return;
    }
    UI.setFieldError($('voice-input-card'), 'voiceText', '');
    if (mode === 'day') processDay(value, 'text');
    else showConfirm(value, 'text');
  }

  /* ---------- 模式切換 ---------- */
  function setMode(next) {
    if (micState !== 'idle' || confirming) return;
    mode = next === 'day' ? 'day' : 'single';
    try { localStorage.setItem(MODE_KEY, mode); } catch (err) { /* 忽略 */ }
    document.querySelectorAll('[data-voice-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.voiceMode === mode)));
    $('voice-mode-hint').textContent = MODE_HINTS[mode];
    $('voice-text-label').textContent = mode === 'day' ? '或直接輸入一段話' : '或直接輸入一句話';
    $('voice-text').placeholder = mode === 'day' ? '例如：早上蛋餅三十五，中午拉麵一百八，晚上搭捷運二十五' : '例如：午餐一百二';
    $('voice-text').rows = mode === 'day' ? 3 : 1;
    $('voice-parse').textContent = mode === 'day' ? '分析並記帳' : '解析';
    setMicState('idle');
  }

  /* ---------- 整天模式：自動記帳 ---------- */
  const SKIP_REASONS = {
    amount: '沒有說到金額',
    categoryId: '判斷不出類別',
    itemName: '判斷不出品項',
  };

  async function processDay(text, inputFrom) {
    dayInputMode = inputFrom;
    const items = parseDay(text);
    if (!items.length) {
      setStatus('沒有找到花費。試著說出品項和金額，例如「午餐一百二」。', 'warn');
      return;
    }
    const quota = Subscription.voiceQuota();
    let left = inputFrom === 'voice' ? quota.remaining : Infinity;
    const records = [];
    daySkipped = [];
    items.forEach(({ segment, parsed }) => {
      const missing = parsed.missing.filter((k) => k !== 'itemName' || !parsed.categoryId);
      if (missing.length) { daySkipped.push({ segment, reason: missing.map((k) => SKIP_REASONS[k]).join('、') }); return; }
      const v = Validation.expense({
        amount: String(parsed.amount), date: parsed.date, categoryId: parsed.categoryId,
        itemName: parsed.itemName || Categories.get(parsed.categoryId).name, note: '', mealType: parsed.mealType,
      });
      if (!v.valid) { daySkipped.push({ segment, reason: Object.values(v.errors)[0] }); return; }
      if (left <= 0) { daySkipped.push({ segment, reason: '超過免費版今天的語音記帳筆數' }); return; }
      left -= 1;
      records.push({
        date: parsed.date,
        amount: parsed.amount,
        categoryId: parsed.categoryId,
        itemName: parsed.itemName || Categories.get(parsed.categoryId).name,
        note: '',
        storeName: '',
        invoiceNumber: '',
        source: inputFrom === 'voice' ? 'voice' : 'manual',
        mealType: parsed.mealType || '',
        paymentMethod: null,
      });
    });
    const ids = records.length ? Store.addExpenses(records) : [];
    renderDayResult(text, records.map((r, i) => ({ ...r, id: ids[i] })));
    $('voice-text').value = '';
    const total = Utils.round2(Utils.sum(records.map((r) => r.amount)));
    if (Store.getProfile().voiceAnnounce && records.length) {
      speak(`已記錄 ${records.length} 筆，共 ${fmtNum(total)} 元${daySkipped.length ? `，另有 ${daySkipped.length} 筆需要補記` : ''}。`);
    }
  }

  function renderDayResult(text, saved) {
    const total = Utils.round2(Utils.sum(saved.map((r) => r.amount)));
    $('voice-day-title').textContent = saved.length
      ? `✅ 已自動記錄 ${saved.length} 筆，共 ${Utils.formatMoney(total)}`
      : '沒有可以自動記錄的花費';
    $('voice-day-heard').textContent = text.replace(/，$/, '');
    $('voice-day-list').innerHTML = saved.map((r) => {
      const c = Categories.get(r.categoryId);
      const meal = MealBudget.mealLabel(r.mealType);
      return `
        <li data-day-row="${esc(r.id)}">
          <div class="bill-line"><strong>${esc(r.itemName)}</strong><strong>${Utils.formatMoney(r.amount)}</strong></div>
          <div class="bill-actions">
            <span class="muted small">${esc([Utils.formatDate(r.date), c.name, meal].filter(Boolean).join(' · '))}</span>
            <button type="button" class="btn btn-sm btn-text" data-day-undo="${esc(r.id)}">復原</button>
          </div>
        </li>`;
    }).join('');
    renderDaySkipped();
    $('voice-day-undo-all').hidden = !saved.length;
    $('voice-input-card').hidden = true;
    $('voice-day-card').hidden = false;
    setStatus('');
  }

  function renderDaySkipped() {
    $('voice-day-skipped').innerHTML = daySkipped.length ? `
      <h3>需要補記（${daySkipped.length}）</h3>
      <ul class="bill-list">${daySkipped.map((x, i) => `
        <li class="${x.fixed ? 'is-settlement' : ''}">
          <div class="bill-line"><span>「${esc(x.segment)}」</span></div>
          <div class="bill-actions">
            <span class="muted small">${esc(x.fixed ? '已補記' : x.reason)}</span>
            ${x.fixed ? '' : `<button type="button" class="btn btn-sm" data-day-fix="${i}">補記</button>`}
          </div>
        </li>`).join('')}</ul>` : '';
  }

  function undoDay(id) {
    const row = document.querySelector(`[data-day-row="${CSS.escape(id)}"]`);
    if (!Store.getExpense(id)) return;
    Store.deleteExpense(id);
    if (row) {
      row.classList.add('is-settlement');
      const btn = row.querySelector('[data-day-undo]');
      if (btn) btn.replaceWith(Object.assign(document.createElement('span'), { className: 'muted small', textContent: '已復原' }));
    }
  }

  function closeDay() {
    $('voice-day-card').hidden = true;
    $('voice-input-card').hidden = false;
    daySkipped = [];
  }

  /* ---------- 確認畫面 ---------- */
  function categoryOptions(selected) {
    return `<option value="">請選擇類別</option>${Categories.all().map((c) => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}`;
  }

  function showConfirm(text, mode) {
    const r = parse(text);
    inputMode = mode;
    confirming = true;
    $('voice-heard').textContent = text;
    $('voice-date').value = r.date;
    $('voice-date').max = Utils.today();
    $('voice-amount').value = r.amount === null ? '' : String(r.amount);
    $('voice-category').innerHTML = categoryOptions(r.categoryId);
    $('voice-item').value = r.itemName;
    $('voice-meal').value = r.mealType || '';
    syncMealField();
    const form = $('voice-form');
    UI.clearFieldErrors(form);
    const labels = { amount: '金額', categoryId: '類別', itemName: '品項' };
    form.querySelectorAll('[data-field]').forEach((el) => el.classList.toggle('needs-input', r.missing.includes(el.dataset.field)));
    $('voice-missing').textContent = r.missing.length
      ? `無法判斷：${r.missing.map((k) => labels[k]).join('、')}，請補填後再入帳。`
      : '';
    $('voice-input-card').hidden = true;
    $('voice-day-card').hidden = true;
    $('voice-confirm-card').hidden = false;
    $('voice-result').hidden = true;
    setStatus('');
    setMicState('idle');
    const firstMissing = r.missing.length ? form.querySelector(`[data-field="${r.missing[0]}"]`) : $('voice-confirm');
    setTimeout(() => firstMissing && firstMissing.focus(), 30);
  }

  /** 確認畫面：類別為食品與飲料時才顯示餐別 */
  function syncMealField() {
    const isFood = $('voice-category').value === MealBudget.MEAL_CATEGORY;
    $('voice-meal-field').hidden = !isFood;
    if (!isFood) $('voice-meal').value = '';
  }

  function closeConfirm() {
    confirming = false;
    $('voice-form').reset();
    UI.clearFieldErrors($('voice-form'));
    $('voice-confirm-card').hidden = true;
    if (fixingIndex >= 0) {
      // 從整天模式的「補記」進來：回到結果卡片
      fixingIndex = -1;
      $('voice-day-card').hidden = false;
      renderDaySkipped();
    } else {
      $('voice-input-card').hidden = false;
    }
  }

  function cancelConfirm() {
    closeConfirm(); // 不保留任何資料
    $('voice-text').value = '';
    setStatus('已取消，這筆沒有入帳。');
  }

  async function submitConfirm(e) {
    e.preventDefault();
    if (saving) return;
    const form = $('voice-form');
    const data = {
      date: $('voice-date').value,
      amount: $('voice-amount').value.trim(),
      categoryId: $('voice-category').value,
      itemName: $('voice-item').value.trim() || (Categories.isValid($('voice-category').value) ? Categories.get($('voice-category').value).name : ''),
      note: '',
      mealType: $('voice-category').value === MealBudget.MEAL_CATEGORY ? $('voice-meal').value : '',
    };
    const { valid, errors } = Validation.expense(data);
    if (!valid) {
      UI.showFieldErrors(form, errors);
      const first = form.querySelector('[aria-invalid="true"]');
      if (first) first.focus();
      return;
    }
    UI.clearFieldErrors(form);
    if (inputMode === 'voice' && Subscription.voiceQuota().remaining <= 0) {
      Subscription.openPaywall('voiceUnlimited');
      return;
    }
    const record = {
      date: data.date,
      amount: Utils.round2(Number(data.amount.replace(/,/g, ''))),
      categoryId: data.categoryId,
      itemName: data.itemName,
      note: '',
      storeName: '',
      invoiceNumber: '',
      source: inputMode === 'voice' ? 'voice' : 'manual',
      mealType: data.mealType,
      paymentMethod: null,
    };
    saving = true;
    try {
      if (!(await InvoiceDedupe.guard(record))) return;
      Store.addExpense(record);
      Store.incrementItem(record.categoryId, record.itemName);
    } finally {
      saving = false;
    }
    const message = buildAnnouncement(record);
    if (fixingIndex >= 0 && daySkipped[fixingIndex]) daySkipped[fixingIndex].fixed = true;
    const wasFixing = fixingIndex >= 0;
    closeConfirm();
    if (wasFixing) {
      UI.toast(`✅ ${message}`, 'success', 4000);
      if (Store.getProfile().voiceAnnounce) speak(message);
      return;
    }
    $('voice-text').value = '';
    $('voice-result-text').textContent = `✅ ${message}`;
    $('voice-result').hidden = false;
    setStatus('');
    if (Store.getProfile().voiceAnnounce) speak(message);
  }

  /* ---------- 設定頁：語音播報開關 ---------- */
  function renderSettings() {
    const toggle = $('voice-announce-toggle');
    toggle.checked = Boolean(Store.getProfile().voiceAnnounce);
    $('voice-announce-hint').textContent = canSpeak()
      ? '使用瀏覽器內建的語音播報，播報內容只有金額與剩餘預算。'
      : '此瀏覽器不支援語音播報，入帳結果只會以文字顯示。';
  }

  function init() {
    $('voice-mic').addEventListener('click', startListening);
    document.querySelectorAll('[data-voice-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.voiceMode)));
    $('voice-day-card').addEventListener('click', (e) => {
      const undo = e.target.closest('[data-day-undo]');
      if (undo) { undoDay(undo.dataset.dayUndo); return; }
      const fix = e.target.closest('[data-day-fix]');
      if (fix) {
        fixingIndex = Number(fix.dataset.dayFix);
        showConfirm(daySkipped[fixingIndex].segment, dayInputMode);
      }
    });
    $('voice-day-undo-all').addEventListener('click', () => {
      document.querySelectorAll('[data-day-undo]').forEach((b) => undoDay(b.dataset.dayUndo));
      UI.toast('已復原這次自動記錄的花費', 'success');
    });
    $('voice-day-done').addEventListener('click', closeDay);
    $('voice-parse').addEventListener('click', parseTypedText);
    $('voice-text').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); parseTypedText(); }
    });
    $('voice-form').addEventListener('submit', submitConfirm);
    $('voice-cancel').addEventListener('click', cancelConfirm);
    $('voice-category').addEventListener('change', syncMealField);
    $('voice-again').addEventListener('click', () => { $('voice-result').hidden = true; startListening(); });
    $('voice-form').addEventListener('input', (e) => {
      const field = e.target.dataset.field;
      if (field) { UI.setFieldError($('voice-form'), field, ''); e.target.classList.remove('needs-input'); }
    });
    $('voice-announce-toggle').addEventListener('change', (e) => {
      Store.setProfile({ voiceAnnounce: e.target.checked });
      UI.toast(e.target.checked ? '已開啟語音播報' : '已關閉語音播報', 'success');
    });
    // 部分瀏覽器的語音清單是非同步載入
    if (canSpeak()) window.speechSynthesis.getVoices();
    renderSupport();
    setMode(mode);
  }

  function render(reason) {
    renderSupport();
    renderQuota();
    if (reason === 'nav' && !confirming) $('voice-result').hidden = true;
  }

  /** 離開語音頁時停止收音 */
  window.addEventListener('hashchange', () => {
    if (recognition && location.hash !== '#voice') recognition.abort();
  });

  return { init, render, renderSettings, parse, parseDay, matchCategory, chineseToNumber, buildAnnouncement, isSupported, speak };
})();
