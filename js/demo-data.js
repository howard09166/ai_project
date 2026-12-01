/**
 * demo-data.js
 * 職責：產生示範資料（前兩個完整月份 + 本月到今天，約兩個多月），方便展示所有功能。
 * 使用固定亂數種子，每次產生的內容相同。資料設計上：
 *   - 上個月手搖飲變多 → 「食品與飲料」超支，可展示超支分析與下月提醒
 *   - 上個月計程車變少 → 「交通」比前一個月明顯進步，可展示比較層
 *   - 每天都有紀錄 → 可展示連續記帳天數與徽章
 */
const DemoData = (() => {
  function mulberry32(seed) {
    let s = seed;
    return () => {
      s = (s + 0x6D2B79F5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function generate() {
    const rand = mulberry32(20261128);
    const between = (min, max) => Math.round(min + rand() * (max - min));
    const pick = (arr) => arr[Math.floor(rand() * arr.length)];
    const thisMonth = Utils.currentMonth();
    const lastMonth = Utils.addMonths(thisMonth, -1);
    const firstMonth = Utils.addMonths(thisMonth, -2);
    const profile = {
      [firstMonth]: { drink: 0.3, taxi: 0.12, shopping: 0.05 },
      [lastMonth]: { drink: 0.9, taxi: 0.03, shopping: 0.03 },
      [thisMonth]: { drink: 0.45, taxi: 0.05, shopping: 0.04 },
    };

    const expenses = {};
    const freq = {};
    let seq = 0;
    // 超市與購物的紀錄附上發票號碼（來源標為「掃描」），用來展示「已入帳發票」清單。
    // 號碼由流水號推得、不使用亂數，避免改變其他示範資料的內容。
    const WITH_INVOICE = { 超市採買: '全聯', 衣服: 'UNIQLO', '3C 用品': '燦坤' };
    // 三餐標記餐別，用來展示「平均每餐價格」
    const MEALS = { 早餐: 'breakfast', 午餐: 'lunch', 晚餐: 'dinner' };
    const add = (date, categoryId, itemName, amount, note = '') => {
      seq += 1;
      const id = `demo-${date.replace(/-/g, '')}-${String(seq).padStart(4, '0')}`;
      const createdAt = Utils.parseDate(date).getTime() + (8 + (seq % 13)) * 3600000;
      const store = WITH_INVOICE[itemName] || '';
      const invoiceNumber = store ? `DM${String(10000000 + seq * 7919).slice(-8)}` : '';
      expenses[id] = {
        date, amount, categoryId, itemName, note, paymentMethod: null, createdAt,
        storeName: store, invoiceNumber, source: store ? 'scan' : 'manual',
        mealType: MEALS[itemName] || '',
      };
      freq[categoryId] = freq[categoryId] || {};
      freq[categoryId][itemName] = (freq[categoryId][itemName] || 0) + 1;
    };

    const end = Utils.today();
    for (let d = `${firstMonth}-01`; d <= end; d = Utils.addDays(d, 1)) {
      const month = Utils.monthOf(d);
      const p = profile[month];
      const day = Number(d.slice(8));
      const dow = Utils.parseDate(d).getDay();
      const weekend = dow === 0 || dow === 6;
      const before = seq;

      if (rand() < 0.55) add(d, 'food_drink', '早餐', between(30, 55));
      if (rand() < 0.85) add(d, 'food_drink', '午餐', between(65, 100));
      if (rand() < 0.7) add(d, 'food_drink', '晚餐', between(70, 115));
      if (rand() < p.drink) add(d, 'food_drink', '手搖飲', between(50, 75), pick(['', '半糖少冰', '珍奶']));
      if (rand() < 0.08) add(d, 'food_drink', '咖啡', between(45, 90));
      if (!weekend && rand() < 0.8) add(d, 'transport', '捷運', between(20, 40));
      if (rand() < p.taxi) add(d, 'transport', '計程車', between(150, 260), '趕早八');
      if (rand() < 0.14) add(d, 'grocery', '超市採買', between(150, 300));
      if (rand() < 0.08) add(d, 'grocery', '衛生用品', between(60, 150));
      if (rand() < p.shopping) add(d, 'shopping', pick(['衣服', '網購', '3C 用品']), between(300, 900));
      if (weekend && rand() < 0.25) add(d, 'entertainment', pick(['電影', '聚會', 'KTV']), between(250, 450));
      if (rand() < 0.08) add(d, 'car', '機車加油', between(120, 180));
      if (rand() < 0.1) add(d, 'education', pick(['影印', '文具']), between(20, 90));
      if (rand() < 0.08) add(d, 'sports', '健身房', 100);
      if (rand() < 0.02) add(d, 'health', pick(['看診', '藥品']), between(100, 200));
      if (rand() < 0.03) add(d, 'other', '其他雜支', between(50, 200));
      if (rand() < 0.02) add(d, 'personal', '保養品', between(250, 450));
      if (day === 3) add(d, 'subscription', 'Netflix', 270);
      if (day === 10) add(d, 'subscription', 'Spotify', 149);
      if (day === 5) add(d, 'bills', '電信費', 499);
      if (day === 15) add(d, 'bills', '水電費', between(450, 700));
      if (day === 12) add(d, 'personal', '剪髮', 350);
      if (day === 20) add(d, 'family', '家用分攤', 350);
      if (day === 18) add(d, 'donation', '公益捐款', 100);
      if (day === 25 && month === lastMonth) add(d, 'gift', '生日禮物', 600, '室友生日');
      if (day === 8 && month === firstMonth) add(d, 'education', '課本', 650, '統計學原文書');
      if (seq === before) add(d, 'food_drink', '午餐', between(70, 110));
    }

    const itemFrequency = {};
    Object.entries(freq).forEach(([c, items]) => { itemFrequency[c] = { items }; });
    return {
      budgets: {
        [firstMonth]: { totalIncome: 22000, savingsGoal: 3000, allocations: Categories.defaultAllocations() },
      },
      expenses,
      achievements: {},
      itemFrequency,
      wishlist: demoWishes(),
    };
  }

  /** 示範願望：一個冷靜中、一個已到期（等你決定）；不建立任何支出，不影響其他示範數字 */
  function demoWishes() {
    const now = Date.now();
    const H = 3600 * 1000;
    return {
      'demo-wish-1': { name: '藍牙耳機', price: 1290, categoryId: 'shopping', cooldownHours: 72, addedAt: now - 20 * H, dueAt: now + 52 * H, status: 'cooling' },
      'demo-wish-2': { name: '桌遊', price: 890, categoryId: 'entertainment', cooldownHours: 24, addedAt: now - 30 * H, dueAt: now - 6 * H, status: 'cooling' },
    };
  }

  function init() {
    document.getElementById('demo-load').addEventListener('click', load);
  }

  async function load() {
    const ok = await UI.confirm({
      title: '載入示範資料',
      message: '將產生約兩個多月的示範紀錄與預算（生活費 NT$ 22,000、儲蓄 NT$ 3,000），並「取代」目前所有資料。\n建議先匯出備份。確定要載入嗎？',
      confirmText: '載入示範資料',
    });
    if (!ok) return;
    UI.showLoading('產生示範資料中…');
    try {
      const data = generate();
      Store.replaceAll(data);
      UI.toast(`已載入 ${Object.keys(data.expenses).length} 筆示範紀錄`, 'success');
      Nav.go('home');
    } catch (err) {
      console.error(err);
      UI.toast(UI.errorMessage(err), 'error');
    } finally {
      UI.hideLoading();
    }
  }

  return { init, generate };
})();
