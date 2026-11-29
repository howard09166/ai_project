/**
 * categories.js
 * 職責：定義 18 個支出類別（id、名稱、圖標路徑、說明、圖表顏色、建議品項）與預設預算比例。
 *
 * 圖標路徑一律由類別 id 推得：icons/categories/{id}.svg
 * 想換成自己的圖片時，只要用「同檔名」覆蓋 icons/categories/ 內的檔案即可，不需要改程式。
 * （若要改用 .png，只需修改下方 ICON_EXT 一處。）
 */
const Categories = (() => {
  const ICON_DIR = 'icons/categories/';
  const ICON_EXT = '.svg';

  // 順序即為畫面顯示順序；defaultPct 合計為 100
  const RAW = [
    { id: 'food_drink', name: '食品與飲料', description: '外食與飲品（餐廳、便當、手搖飲、咖啡）', color: '#f59e0b', defaultPct: 30,
      items: ['早餐', '午餐', '晚餐', '手搖飲', '咖啡', '宵夜'] },
    { id: 'shopping', name: '購物', description: '衣服、3C、網購等非日用品', color: '#ec4899', defaultPct: 6,
      items: ['衣服', '網購', '3C 用品', '鞋子'] },
    { id: 'transport', name: '交通', description: '日常通勤（公車、捷運、計程車、YouBike）', color: '#3b82f6', defaultPct: 6,
      items: ['捷運', '公車', '計程車', 'YouBike', '火車'] },
    { id: 'family', name: '家庭', description: '家用分攤、給家人的費用', color: '#8b5cf6', defaultPct: 2,
      items: ['家用分攤', '孝親費'] },
    { id: 'bills', name: '帳單與費用', description: '房租、水電、電信、網路等固定費用', color: '#64748b', defaultPct: 12,
      items: ['房租', '電信費', '水電費', '網路費'] },
    { id: 'entertainment', name: '娛樂', description: '電影、遊戲、KTV、聚會活動', color: '#f43f5e', defaultPct: 6,
      items: ['電影', '聚會', '遊戲', 'KTV'] },
    { id: 'car', name: '車', description: '汽機車相關（油費、停車費、保養）', color: '#0ea5e9', defaultPct: 3,
      items: ['機車加油', '停車費', '保養'] },
    { id: 'travel', name: '出行', description: '旅遊相關（機票、住宿、行李）', color: '#14b8a6', defaultPct: 3,
      items: ['住宿', '車票', '機票', '景點門票'] },
    { id: 'personal', name: '個人', description: '美髮、保養品、個人用品', color: '#a855f7', defaultPct: 4,
      items: ['剪髮', '保養品', '個人用品'] },
    { id: 'health', name: '健康醫療', description: '看診、藥品、保健食品', color: '#22c55e', defaultPct: 3,
      items: ['看診', '藥品', '保健食品'] },
    { id: 'education', name: '教育', description: '課本、文具、影印、課程', color: '#6366f1', defaultPct: 6,
      items: ['課本', '文具', '影印', '線上課程'] },
    { id: 'grocery', name: '雜貨', description: '超市採買與日用品（衛生紙、洗衣精）', color: '#84cc16', defaultPct: 6,
      items: ['超市採買', '衛生用品', '日用品'] },
    { id: 'gift', name: '禮物', description: '送禮、紅包、請客', color: '#fb7185', defaultPct: 2,
      items: ['生日禮物', '紅包', '請客'] },
    { id: 'sports', name: '運動愛好', description: '健身、球類、興趣嗜好', color: '#10b981', defaultPct: 2,
      items: ['健身房', '球場', '興趣用品'] },
    { id: 'work', name: '工作', description: '打工或實習相關的支出', color: '#78716c', defaultPct: 1,
      items: ['工作用品', '制服'] },
    { id: 'subscription', name: '訂閱', description: '串流影音、音樂、App、雲端空間等定期扣款', color: '#0891b2', defaultPct: 3,
      items: ['Netflix', 'Spotify', 'YouTube Premium', '雲端空間'] },
    { id: 'donation', name: '捐款', description: '公益捐款、奉獻', color: '#d97706', defaultPct: 1,
      items: ['公益捐款'] },
    { id: 'other', name: '其他', description: '暫時無法歸類的支出', color: '#94a3b8', defaultPct: 4,
      items: ['其他雜支'] },
  ];

  const LIST = Object.freeze(RAW.map((c) => Object.freeze({
    ...c,
    icon: `${ICON_DIR}${c.id}${ICON_EXT}`,
    items: Object.freeze([...c.items]),
  })));
  const MAP = new Map(LIST.map((c) => [c.id, c]));

  function all() { return LIST; }
  function ids() { return LIST.map((c) => c.id); }
  function get(id) { return MAP.get(id) || MAP.get('other'); }
  function isValid(id) { return MAP.has(id); }
  function iconPath(id) { return get(id).icon; }
  /** 預設分配比例（0～1，合計為 1） */
  function defaultAllocations() {
    const out = {};
    LIST.forEach((c) => { out[c.id] = c.defaultPct / 100; });
    return out;
  }

  return { all, ids, get, isValid, iconPath, defaultAllocations };
})();
