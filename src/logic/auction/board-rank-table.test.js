import { describe, it, expect } from 'vitest';
import {
  normalizeStockCode,
  resolveStockCode,
  isMainForRank,
  isMainForSelection,
  compareBoardRows,
  buildBoardRankTable,
  selectRange30Leaders,
  selectRange30LeadersByCoarse,
  selectRange20Leaders,
  assignBoardRanks,
  mergeBoardDisplayRows
} from './board-rank-table.js';

// ── 用户口径锚点（2026-12-16 / 12-17 / 12-18，30日涨幅竞价口径，主板编号）────────────────
// 12-16: 市龙一 东方海洋 98.18；峨眉山Ａ #11 → 康力源(301287 非主板，原位不占号) → 二六三 #12 → … → 大连热电 #15
// 12-17: 市龙一 东方海洋 85.04；首开股份 #14
// 12-18: 市龙一 电科网安 95.84；常山北明 #4（30天补位）、二六三 #5、北特科技 #6、国光电器 #10、电科芯片 #11；
//        非主板两只 康力源(301287)、思特奇(300608) 原位不占号
//        ★ [RANGE30-TWO-STAGE 2026-12-19] 用户原话「12月18日第五名（30日涨幅竞价口径）是二六三」——
//          第 4 行 常山北明 来自 30 日补位两级筛选（粗筛前 20 把 西安饮食 截掉），⛔ 别按全池直排把它删掉。
const G16 = [
  ['东方海洋', 98.18, '002086'], ['华胜天成', 88.28, '600410'], ['常山北明', 85.53, '000158'],
  ['华东重机', 79.91, '002685'], ['荣联科技', 65.68, '002642'], ['西安饮食', 62.30, '000721'],
  ['铁流股份', 61.95, '603926'], ['电科网安', 61.85, '002268'], ['好当家', 61.42, '600467'],
  ['华翔股份', 56.20, '603112'], ['峨眉山Ａ', 52.77, '000888'], ['康力源', 51.86, '301287'],
  ['二六三', 34.97, '002467'], ['浙大网新', 31.89, '600797'], ['华新精科', 29.60, '603370'],
  ['大连热电', 28.37, '600719'], ['长虹美菱', 28.01, '000521'], ['福达股份', 27.14, '603166'],
  ['快克智能', 26.76, '603203'], ['宏柏新材', 20.23, '605366'], ['首开股份', 19.62, '600376'],
  ['诚邦股份', 18.55, '603316'], ['冰山冷热', 17.65, '000530'], ['电子城', 14.78, '600658'],
  ['华东数控', 14.59, '002248'], ['设计总院', 13.44, '603357'], ['利仁科技', 13.06, '001259'],
  ['东信和平', 12.98, '002017'], ['百傲化学', 11.60, '603360'], ['陕西金叶', 11.27, '000812'],
  ['云鼎科技', 9.78, '000409'], ['杭州热电', 8.93, '605011'], ['南宁百货', 8.71, '600712'],
  ['华电辽能', 8.65, '600396'], ['杭钢股份', 8.51, '600126'], ['鑫科材料', 8.02, '600255'],
  ['望变电气', 7.07, '603191'], ['银宝山新', 6.70, '002786'], ['会稽山', 4.88, '601579'],
  ['顺控发展', 4.54, '003039'], ['桂林旅游', 4.31, '000978'], ['卧龙新能', 3.33, '600173'],
  ['中旗新材', 3.09, '001212'], ['九安医疗', 2.73, '002432'], ['富奥股份', 2.71, '000030'],
  ['西藏旅游', 2.60, '600749'], ['兰石重装', 2.53, '603169'], ['中恒电气', 1.78, '002364'],
  ['航锦科技', 0.39, '000818'], ['海马汽车', -0.62, '000572'], ['一鸣食品', -5.92, '605179'],
  ['劲旅环境', -7.05, '001230'], ['百洋股份', -38.94, '002696']
];
const G17 = [
  ['东方海洋', 85.04, '002086'], ['华胜天成', 83.72, '600410'], ['铁流股份', 72.64, '603926'],
  ['电科网安', 66.41, '002268'], ['康力源', 58.84, '301287'], ['新疆火炬', 50.19, '603080'],
  ['二六三', 48.07, '002467'], ['北特科技', 41.87, '603009'], ['天创股份', 35.61, '603608'],
  ['西安饮食', 34.30, '000721'], ['浙大网新', 33.53, '600797'], ['华新精科', 32.84, '603370'],
  ['峨眉山Ａ', 31.96, '000888'], ['电科芯片', 26.97, '600877'], ['首开股份', 26.91, '600376'],
  ['快克智能', 26.84, '603203'], ['福达股份', 26.37, '603166'], ['东信和平', 21.18, '002017'],
  ['云鼎科技', 17.82, '000409'], ['冰山冷热', 17.37, '000530'], ['国光电器', 17.18, '002045'],
  ['航锦科技', 14.02, '000818'], ['诚邦股份', 13.17, '603316'], ['设计总院', 12.87, '603357'],
  ['电子城', 12.58, '600658'], ['兆威机电', 12.37, '003021'], ['华东数控', 11.51, '002248'],
  ['杭钢股份', 9.87, '600126'], ['中旗新材', 8.59, '001212'], ['大连热电', 8.40, '600719'],
  ['陕西金叶', 7.24, '000812'], ['富奥股份', 4.86, '000030'], ['九安医疗', 4.58, '002432'],
  ['望变电气', 4.05, '603191'], ['杭州热电', 2.78, '605011'], ['中恒电气', 2.27, '002364'],
  ['顺控发展', 2.01, '003039'], ['广宇集团', 1.99, '002133'], ['海马汽车', -3.92, '000572'],
  ['桂林旅游', -4.45, '000978'], ['一鸣食品', -4.57, '605179'], ['利仁科技', -5.08, '001259'],
  ['南宁百货', -5.66, '600712'], ['劲旅环境', -6.47, '001230'], ['华电辽能', -11.00, '600396'],
  ['百洋股份', -40.25, '002696']
];
const G18 = [
  ['电科网安', 95.84, '002268'], ['铁流股份', 74.50, '603926'], ['新疆火炬', 67.09, '603080'],
  ['常山北明', 63.91, '000158'],
  ['二六三', 60.66, '002467'], ['康力源', 59.33, '301287'], ['北特科技', 57.06, '603009'],
  ['西安饮食', 48.04, '000721'], ['华新精科', 44.27, '603370'], ['首开股份', 41.79, '600376'],
  ['思特奇', 37.54, '300608'], ['国光电器', 36.51, '002045'], ['电科芯片', 35.68, '600877'],
  ['浙大网新', 25.24, '600797'], ['汇源通信', 24.80, '000586'], ['航锦科技', 15.35, '000818'],
  ['兰石重装', 14.80, '603169'], ['九安医疗', 14.75, '002432'], ['华之杰', 14.09, '603400'],
  ['鸣志电器', 12.17, '603728'], ['云鼎科技', 11.11, '000409'], ['电子城', 10.75, '600658'],
  ['千里科技', 10.03, '601777'], ['杭钢股份', 9.46, '600126'], ['中恒电气', 9.43, '002364'],
  ['大连热电', 9.40, '600719'], ['中旗新材', 7.52, '001212'], ['兆威机电', 7.41, '003021'],
  ['一鸣食品', 6.52, '605179'], ['杭州热电', 5.46, '605011'], ['望变电气', 3.93, '603191'],
  ['利仁科技', 2.51, '001259'], ['海马汽车', 2.17, '000572'], ['顺控发展', 1.75, '003039'],
  ['广宇集团', 1.21, '002133'], ['南宁百货', 0.42, '600712'], ['劲旅环境', -3.07, '001230'],
  ['华电辽能', -9.93, '600396']
];

function tableOf(fixture, date) {
  const rows = fixture.map(function(x) { return { stock: x[0], code: x[2], src: 'formal' }; });
  const todayMap = new Map(fixture.map(function(x) { return [x[0], { pct: x[1], days: 30 }]; }));
  return buildBoardRankTable({ date: date, rows: rows, todayMap: todayMap, prevCloseMap: null });
}

describe('board-rank-table · 单一 code 链 / 主板判据 / 比较器', () => {
  it('code 解析链：行自带 → metrics → codemap，只认 6 位数字', () => {
    expect(normalizeStockCode('sh600410')).toBe('600410');
    expect(normalizeStockCode('12345')).toBe('');
    expect(resolveStockCode({ rowCode: '', metricCode: '002268', codemapCode: '000001' })).toBe('002268');
    expect(resolveStockCode({ rowCode: '', metricCode: '', codemapCode: '000001' })).toBe('000001');
    expect(resolveStockCode({})).toBe('');
  });

  it('主板判据 A（编号/市龙）：代码缺失 = 未知 = 按主板；B（补位选成员）：代码缺失 = 不算主板', () => {
    expect(isMainForRank('')).toBe(true);
    expect(isMainForRank('301287')).toBe(false);
    expect(isMainForSelection('')).toBe(false);
    expect(isMainForSelection('301287')).toBe(false);
    expect(isMainForSelection('002467')).toBe(true);
    expect(isMainForSelection('603080')).toBe(true);
  });

  it('比较器：pct 降序 → 中文名 → 缺值置底', () => {
    const list = [
      { stock: 'B', pct: null },
      { stock: 'A', pct: 10 },
      { stock: 'C', pct: 20 },
      { stock: 'D', pct: 10 }
    ];
    list.sort(compareBoardRows);
    expect(list.map(function(x) { return x.stock; })).toEqual(['C', 'A', 'D', 'B']);
  });
});

describe('board-rank-table · golden case（用户口径锚点）', () => {
  it('2026-12-16：市龙一 东方海洋；峨眉山Ａ #11 → 康力源非主板不占号 → 二六三 #12 → 大连热电 #15', () => {
    const t = tableOf(G16, '2026-12-16');
    expect(t.shilong.stock).toBe('东方海洋');
    expect(t.byStock.get('峨眉山Ａ').rank).toBe(11);
    expect(t.byStock.get('康力源').main).toBe(false);
    expect(t.byStock.get('康力源').rank).toBe(null);
    expect(t.byStock.get('二六三').rank).toBe(12);
    expect(t.byStock.get('大连热电').rank).toBe(15);
  });

  it('2026-12-17：市龙一 东方海洋；首开股份 #14', () => {
    const t = tableOf(G17, '2026-12-17');
    expect(t.shilong.stock).toBe('东方海洋');
    expect(t.byStock.get('首开股份').rank).toBe(14);
    expect(t.byStock.get('康力源').rank).toBe(null);
  });

  it('2026-12-18：市龙一 电科网安；常山北明 #4 / 二六三 #5 / 北特科技 #6 / 国光电器 #10 / 电科芯片 #11；两只非主板不占号', () => {
    const t = tableOf(G18, '2026-12-18');
    expect(t.shilong.stock).toBe('电科网安');
    // 用户口径锚点：第五名是二六三（北特 #6、国光 #10、电科芯片 #11）
    expect(t.byStock.get('常山北明').rank).toBe(4);
    expect(t.byStock.get('二六三').rank).toBe(5);
    expect(t.byStock.get('北特科技').rank).toBe(6);
    expect(t.byStock.get('国光电器').rank).toBe(10);
    expect(t.byStock.get('电科芯片').rank).toBe(11);
    expect(t.byStock.get('康力源').rank).toBe(null);
    expect(t.byStock.get('思特奇').rank).toBe(null);
    // 位置不变：非主板仍按涨幅待在原位（康力源在二六三与北特之间，思特奇在首开与国光之间）
    expect(t.byStock.get('康力源').pos).toBe(6);
    expect(t.byStock.get('思特奇').pos).toBe(11);
  });
});

describe('board-rank-table · 排名变化 / 补位名册 / 展示集合', () => {
  it('delta = 昨名次 − 今名次（可比集合：今日有值 ∩ 昨日收盘口径有值，只看主板）', () => {
    const rows = [
      { stock: '甲', code: '600001' }, { stock: '乙', code: '600002' }, { stock: '丙', code: '600003' }
    ];
    const todayMap = new Map([['甲', 10], ['乙', 20], ['丙', 30]]);
    const prevCloseMap = new Map([['甲', 30], ['乙', 10], ['丙', 20]]);
    const t = buildBoardRankTable({ date: '2026-01-05', rows: rows, todayMap: todayMap, prevCloseMap: prevCloseMap });
    expect(t.byStock.get('丙').rank).toBe(1);
    expect(t.byStock.get('丙').delta).toBe(1);  // 昨 2 → 今 1
    expect(t.byStock.get('乙').delta).toBe(1);  // 昨 3 → 今 2
    expect(t.byStock.get('甲').delta).toBe(-2); // 昨 1 → 今 3
  });

  it('30日补位（全池直排）：按权威 close 值排前五（只主板、days>=10）—— 仅作纯函数基准，⛔ 屏幕不用它', () => {
    const pool = [
      { stock: '甲', code: '600001' }, { stock: '乙', code: '300001' },
      { stock: '丙', code: '600003' }, { stock: '丁', code: '600004' },
      { stock: '戊', code: '600005' }, { stock: '己', code: '600006' }, { stock: '庚', code: '600007' }
    ];
    const closeMap = new Map([
      ['甲', { pct: 97.78, days: 30 }], ['乙', { pct: 150, days: 30 }],
      ['丙', { pct: 71.55, days: 30 }], ['丁', { pct: 69.89, days: 30 }],
      ['戊', { pct: 69.01, days: 30 }], ['己', { pct: 67.77, days: 30 }],
      ['庚', { pct: 67.42, days: 3 }]
    ]);
    const top = selectRange30Leaders({ pool: pool, closeMap: closeMap });
    expect(top.map(function(x) { return x.stock; })).toEqual(['甲', '丙', '丁', '戊', '己']);
  });

  it('★ 30日补位（屏幕唯一口径 · 两级筛选）：粗筛前 preselect 截断后再用权威值重排 —— 12-18 golden', () => {
    // 12-18 真实数据（只取进选附近的票）：
    //   西安饮食 粗筛近似 53.22（stock_daily_pct 缺 11-30/12-01/12-02 三根涨停腿），真值 71.55（全池第 2）
    //   常山北明 粗筛 67.41 / 真值 67.42
    const pool = [
      { stock: '电科网安', code: '002268' }, { stock: '二六三', code: '002467' },
      { stock: '新疆火炬', code: '603080' }, { stock: '铁流股份', code: '603926' },
      { stock: '常山北明', code: '000158' }, { stock: '西安饮食', code: '000721' }
    ];
    const coarseMap = new Map([
      ['电科网安', { pct: 97.76, days: 30 }], ['二六三', { pct: 68.81, days: 30 }],
      ['新疆火炬', { pct: 69.02, days: 30 }], ['铁流股份', { pct: 67.82, days: 30 }],
      ['常山北明', { pct: 67.41, days: 30 }], ['西安饮食', { pct: 53.22, days: 27 }]
    ]);
    const closeMap = new Map([
      ['电科网安', { pct: 97.78, days: 30 }], ['二六三', { pct: 69.89, days: 30 }],
      ['新疆火炬', { pct: 69.01, days: 30 }], ['铁流股份', { pct: 67.77, days: 30 }],
      ['常山北明', { pct: 67.42, days: 30 }], ['西安饮食', { pct: 71.55, days: 30 }]
    ]);
    // preselect=5：粗筛前五 = 电科网安 / 新疆火炬 / 二六三 / 铁流 / 常山北明（西安饮食 53.22 排第 6 被截）
    const top = selectRange30LeadersByCoarse({
      pool: pool, coarseMap: coarseMap, closeMap: closeMap, preselect: 5
    });
    expect(top.map(function(x) { return x.stock; })).toEqual(['电科网安', '二六三', '新疆火炬', '铁流股份', '常山北明']);
    expect(top[0].pct).toBe(97.78);   // 精排取权威值，不是粗筛近似
    expect(top[4].pct).toBe(67.42);
    // 反证：全池直排会得到含西安饮食的另一份名单（用户口径不符，⛔ 屏幕不要用）
    const full = selectRange30Leaders({ pool: pool, closeMap: closeMap, limit: 5 });
    expect(full.map(function(x) { return x.stock; })).toEqual(['电科网安', '西安饮食', '二六三', '新疆火炬', '铁流股份']);
  });

  it('assignBoardRanks：只给主板+有值编号，非主板/缺值不占号（屏幕序号与名次表共用）', () => {
    const out = assignBoardRanks([
      { main: true, pct: 10 }, { main: false, pct: 9 }, { main: true, pct: null }, { main: true, pct: 8 }
    ]);
    expect(out).toEqual([
      { pos: 1, rank: 1 }, { pos: 2, rank: null }, { pos: 3, rank: null }, { pos: 4, rank: 2 }
    ]);
    // pct 未提供（board-seq 场景）⇒ 照常占号
    expect(assignBoardRanks([{ main: true }, { main: false }, { main: true }]).map(function(x) { return x.rank; }))
      .toEqual([1, null, 2]);
  });

  it('20日补位：auc 覆盖达标用 auc，不达标回落 close', () => {
    const pool = [
      { stock: '甲', code: '600001' }, { stock: '乙', code: '600002' }, { stock: '丙', code: '600003' }
    ];
    const aucMap = new Map([['甲', { pct: 50, days: 20 }], ['乙', { pct: 60, days: 20 }]]);
    const closeMap = new Map([
      ['甲', { pct: 10, days: 20 }], ['乙', { pct: 20, days: 20 }], ['丙', { pct: 30, days: 20 }]
    ]);
    // auc 2 行 / close 3 行 = 0.67 < 0.8 ⇒ 回落 close
    expect(selectRange20Leaders({ pool: pool, aucMap: aucMap, closeMap: closeMap }).map(function(x) { return x.stock; }))
      .toEqual(['丙', '乙', '甲']);
    // 覆盖率达标 ⇒ 用 auc
    const aucFull = new Map([['甲', { pct: 50, days: 20 }], ['乙', { pct: 60, days: 20 }], ['丙', { pct: 40, days: 20 }]]);
    expect(selectRange20Leaders({ pool: pool, aucMap: aucFull, closeMap: closeMap }).map(function(x) { return x.stock; }))
      .toEqual(['乙', '甲', '丙']);
  });

  it('展示集合：正式 ∪ 观察 ∪ 龙头(昨) ∪ 20日补 ∪ 30日补，按注入登记器真实认领顺序去重', () => {
    // ⚠️ 顺序 = row-groups/index.js 的注入顺序（观察 → 龙头 → 20日补 → 30日补），⛔ 不许再写成「龙头>观察」
    const merged = mergeBoardDisplayRows({
      formalRows: [{ stock: '甲', code: '600001', obsAutoAdded: false }, { stock: '乙', code: '600002', obsAutoAdded: true }],
      dragonRows: [{ stock: '丙', code: '600003' }, { stock: '甲', code: '600001' }],
      obsRows: ['丁'],
      range30Leaders: [{ stock: '戊', code: '600005' }],
      range20Leaders: [{ stock: '戊', code: '600005' }, { stock: '己', code: '600006' }]
    });
    expect(merged.map(function(x) { return x.stock; })).toEqual(['甲', '乙', '丁', '丙', '戊', '己']);
    expect(merged[1].src).toBe('obs');
    expect(merged[3].src).toBe('dragon');
    expect(merged[4].src).toBe('range20');   // 同时在 20日补位 与 30日补位 ⇒ 20日补位先认领（屏幕打「20天」）
    expect(merged[5].src).toBe('range20');
  });
});
