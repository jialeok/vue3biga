// offlist-real-data.test.js — ★★ [OFFLIST-REAL-DATA 2026-11-30 用户口径「根因2一起改，彻底改掉，我只要正确数据」]
//
// 用户报障（逐字）
//   「7月23日的题材量比买点侧有星网锐捷，提示【规则①】⚠️ 竞价占比【缺数据】（缺当日竞价量 / 缺昨日成交量）
//     ⇒ 本行【回落旧的量比方向口径】……⛔ 这不是「占比很低」，是没抓到数据（§10）。」
//   「根因2一起改啊，不然以后也是同样错误，我希望要彻底改掉，不要就有任何隐患，我只要正确数据」
//
// 事实（真实库 07-23）
//   · 星网锐捷 不在当日 9:25 名单（那 60 只里没有它）⇒ 它进买点侧靠的是「同题材 20日涨幅前十」名次；
//   · 但 `market_metrics(scope='auction')` 当天有它：竞价量 394 / 昨量 21882 / 量比 4.65 / 竞价涨幅 +1.94%
//     ⇒ 早盘竞价看板同一行的 30天补位行写着「394 / 21882 / 2%」；
//   · 所以买点侧报「缺当日竞价量」= 把有数据说成没抓到（§10 反向违反），
//     也与卖点侧 `decision-collect#_mkRow` 的 `getAuctionShare(date, nm)` 不同源（铁律 4）。
//
// 本文件锁死四件事：
//   ① 有数据 ⇒ 三项读出来（数值形态，与成员行 `_dragonCandidates` 的 `_num(...)` 一致）；
//   ② 说明文字【逐项如实】：有的写数值，没的才说「确实没抓到」，⛔ 不再一句「这几列都没有数据」；
//   ③ 真缺数据 ⇒ 三项 null（§10 不补 0、不拿 20日涨幅冒充十日涨幅）；
//   ④ `date` 缺省（老调用方 / 单测）⇒ 三项 null，逐字零行为变化（§11）。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
// 卖点行构造里 `getVolRatioDir / getVolRatioTimes` 会经 getPreviousTradingDay → loadAllData 读
// localStorage（node 环境没有，且那是浏览器内存真相）。本文件只验 aucPct 那一格 ⇒ 把这两个
// 「同一行的隔壁字段」按 §11 零影响打桩（⛔ 不修改被测逻辑）。
vi.mock('../decision/vol-ratio-trend.js', async (orig) => {
  const actual = await orig();
  return Object.assign({}, actual, {
    getVolRatioDir: () => '',
    getVolRatioTimes: () => null
  });
});
import { _buildBlock, resolveTvrbTier } from './tvrb-blocks.js';
import { finishBuyBlock } from '../decision/decision-rules.js';
import { _buildSellRows } from '../decision/decision-collect.js';
import { makeCoreTopicResolver } from '../topic/core-category.js';
import { state } from '../app-state.js';

const CORE = [
  { name: '大消费', synonyms: ['食品', '饮料', '服装', '家电', '旅游', '零售', '商业百货', '白酒'] },
  { name: 'AI应用', synonyms: ['文化传媒', '传媒', '游戏'] }
];
const coreRes = makeCoreTopicResolver(CORE);

function mem(name, opts) {
  return Object.assign({
    name: name, isYizi: false, pct: 20, aucPct: 5, aucVolRatio: 5, aucShare: null,
    volRatioDir: '', code: '000001', countable: true, inheritSold: false
  }, opts || {});
}
function mkBlock(topic, rank, members) {
  return {
    topic: topic, rank: rank, count: members.length,
    yiziCount: members.filter(function(x) { return x.isYizi; }).length,
    members: members
  };
}
function dragonMap(entries) {
  const map = new Map();
  entries.forEach(function(e) { map.set(e[0], { rank: e[1], topic: '', groupSize: 0, pct: 20 }); });
  return map;
}
function pool20(name, rank20, topic, pct, over) {
  return Object.assign({
    name: name, code: '600000', pct: pct, days: 20, topic: topic,
    rank: null, mainBoard: true, isYizi: false, suspended: false,
    rank20: rank20, streak: null, streakLabel: ''
  }, over || {});
}

// 题材成员（都在当日名单里，带龙位）——「被选中的两只都来自池子、且都不在名单」才测得到 off-list
const MEMBERS = [
  mem('七匹狼', { pct: -7.27, aucPct: 2.33, aucVolRatio: 2.92, aucShare: 1.2, code: '002029' }),
  mem('上海九百', { pct: 50, aucPct: -4.77, aucVolRatio: 12.7, aucShare: 2.8, code: '600838' }),
  mem('东贝集团', { pct: 18.93, aucPct: -10, aucVolRatio: 92.34, aucShare: 51, code: '601956' }),
  mem('合百集团', { pct: 6.54, aucPct: 4.63, aucVolRatio: 22.11, aucShare: 10.5, code: '000417' }),
  mem('国芳集团', { pct: 0.82, aucPct: -5.66, aucVolRatio: 3.48, aucShare: 1.2, code: '601086' }),
  mem('地素时尚', { pct: 4.54, aucPct: 2.56, aucVolRatio: 13.42, aucShare: 5, code: '603587' }),
  mem('大连友谊', { pct: -7.57, aucPct: -0.86, aucVolRatio: 1, aucShare: 0.7, code: '000679' }),
  mem('巴比食品', { pct: 10.48, aucPct: 0.58, aucVolRatio: 23.5, aucShare: 5.4, code: '605338' }),
  mem('广百股份', { pct: -1.86, aucPct: -3.13, aucVolRatio: 4.09, aucShare: 1.2, code: '002187' })
];
// 20日涨幅前十：前两名都不在当日名单（= off-list 通道），第三名起是成员
// ⚠️ 夹具口径：题材串必须归到本块的核心词「大消费」，否则它不是本题材的命中票（会被判成 AI应用）。
//   新华传媒 原来写成『文化传媒』⇒ 归 AI应用 ⇒ 不命中，实际 picks 变成 [九阳股份, 上海九百]。
const POOL = [
  pool20('九阳股份', 1, '家电,电子商务', 135.78, { code: '002242' }),
  pool20('新华传媒', 2, '商业百货', 128.77, { code: '600825' }),
  pool20('上海九百', 3, '零售,物业服务', 56.17, { code: '600838' }),
  pool20('东贝集团', 4, '家电', 40.0, { code: '601956' })
];
const DM = dragonMap([
  ['上海九百', 1], ['东贝集团', 3], ['合百集团', 4], ['地素时尚', 5],
  ['巴比食品', 6], ['七匹狼', 7], ['国芳集团', 8], ['广百股份', 9], ['大连友谊', 10]
]);
const PCT = new Map(MEMBERS.map(function(x) { return [x.name, { pct: x.pct, days: 10 }]; }));
const BIG_TIER = resolveTvrbTier(MEMBERS.length);

const DATE = '2026-07-23';
const OPT = {
  topicPool: POOL, coreRes: coreRes, top20Text: '9:25 竞价口径 · 只主板', topicOwner: new Map(),
  date: DATE
};

/** 造一条「只在 market_metrics 里」的当日竞价行（形状 = 影子行） */
function metricsRow(name, o) {
  return Object.assign({
    stock: name, code: '002242', volume: '394', yest_volume: '21882',
    yestVolume: '21882', auc_vol_ratio: '4.65', auc_pct_chg: '+1.94%',
    change_pct: '-1.91%', shadowRow: true
  }, o || {});
}

let _bak;
beforeEach(() => {
  _bak = state._auctionMemCache;
  state._auctionMemCache = {};
});
afterEach(() => {
  state._auctionMemCache = _bak;
});

function build(opt) {
  return _buildBlock(mkBlock('大消费', 2, MEMBERS), DM, BIG_TIER, PCT, null, opt);
}
function noteOf(blk) {
  return (blk.notes || []).filter(function(s) { return s.indexOf('不在早盘竞价名单') >= 0; }).join('\n');
}

describe('off-list 候选的竞价事实：有数据就照实读（⛔ 不再无条件 null）', () => {
  it('metrics 有当日行 ⇒ 竞价涨幅 / 量比 / 占比 全部读出，且形态是【数值】', () => {
    state._auctionMemCache[DATE] = [metricsRow('九阳股份'), metricsRow('新华传媒', { volume: '100', yest_volume: '5000', auc_vol_ratio: '2.11', auc_pct_chg: '+0.50%' })];
    const blk = build(OPT);
    expect(blk.picks.map(function(p) { return p.name; })).toEqual(['九阳股份', '新华传媒']);
    const p0 = blk.picks[0];
    expect(p0.inMembers).toBe(false);
    expect(p0.aucPct).toBeCloseTo(1.94, 5);
    expect(p0.aucVolRatio).toBeCloseTo(4.65, 5);
    expect(p0.aucShare).toBeCloseTo(1.8, 5);          // 394 / 21882 = 1.80%
    expect(typeof p0.aucShare).toBe('number');
    expect(typeof p0.aucVolRatio).toBe('number');
    // 名册类仍然没有（⛔ 不拿 20日涨幅冒充十日涨幅 / 龙位）
    //   ⚠️ 行上的龙位字段名是 `dragonRank`（不是 `rank`：`rank` 是题材块的名次，picks 上不挂）。
    expect(p0.dragonRank).toBe(null);
    expect(p0.dragonLabel).toBe('');
    const n = noteOf(blk);
    expect(n).toContain('竞价量比 4.65');
    expect(n).toContain('竞价占比 1.8%');
    expect(n).toContain('竞价涨幅 +1.94%');
    expect(n).not.toContain('都没有数据');            // 旧文案（07-23 的假话）
    expect(n).toContain('龙位');
    expect(n).toContain('本来就没有');
  });

  it('metrics 没有当日行 ⇒ 三项 null + 说明写「确实没抓到」（§10 不补 0）', () => {
    state._auctionMemCache[DATE] = [];              // 当天这只票确实没有竞价行
    const blk = build(OPT);
    const p0 = blk.picks[0];
    expect(p0.aucPct).toBe(null);
    expect(p0.aucVolRatio).toBe(null);
    expect(p0.aucShare).toBe(null);
    const n = noteOf(blk);
    expect(n).toContain('确实没抓到');
    expect(n).not.toContain('竞价占比 0');
  });

  it('只有部分字段 ⇒ 逐项如实（有的写数值、没的说没抓到）', () => {
    state._auctionMemCache[DATE] = [metricsRow('九阳股份', { yest_volume: '', yestVolume: '' })];
    const blk = build(OPT);
    const p0 = blk.picks[0];
    expect(p0.aucVolRatio).toBeCloseTo(4.65, 5);     // 有量比
    expect(p0.aucShare).toBe(null);                  // 缺昨量 ⇒ 占比算不出来（§10）
    const n = noteOf(blk);
    expect(n).toContain('竞价量比 4.65');
    expect(n).toContain('竞价占比【当日确实没抓到】');
  });

  it('§11：不传 date（老调用方 / 单测）⇒ 三项仍为 null，逐字零行为变化', () => {
    state._auctionMemCache[DATE] = [metricsRow('九阳股份')];
    const blk = build({ topicPool: POOL, coreRes: coreRes, top20Text: '9:25 竞价口径 · 只主板' });
    const p0 = blk.picks[0];
    expect(p0.aucPct).toBe(null);
    expect(p0.aucVolRatio).toBe(null);
    expect(p0.aucShare).toBe(null);
  });

  it('§10：读内存抛异常 ⇒ 三项 null，不外抛（渲染层不受影响）', () => {
    const boom = {};
    Object.defineProperty(boom, DATE, { get() { throw new Error('boom'); }, enumerable: true });
    state._auctionMemCache = boom;
    const blk = build(OPT);
    const p0 = blk.picks[0];
    expect(p0.aucPct).toBe(null);
    expect(p0.aucVolRatio).toBe(null);
    expect(p0.aucShare).toBe(null);
  });
});

// ══════════════════════════════════════════════════════════════════════════════════════════════
// ★★ 下游装饰链（真正的隐患点）
// ══════════════════════════════════════════════════════════════════════════════════════════════
//   `_buildBlock` 只是【产出行】。行还要过 `finishBuyBlock` → `_decorateAucBadge`，
//   那里会拿 `block.members` 反查一遍并把结果写回 pick。
//   off-list 票【不在 members】⇒ 旧实现是 `_num(m ? m.x : null)` ——
//   即「反查不到 ⇒ 一律抹成 null」，上一层的实读结果当场作废，用户仍然看到「缺数据」。
//   ⇒ 这一组用例锁死：① off-list 行的实读值能活着过完装饰链；② 成员行仍然【members 优先】。
describe('下游装饰链：off-list 实读值不能被 members 反查抹掉（members 优先，缺失才回落）', () => {
  function decorate(blk) {
    finishBuyBlock(blk, { prevBuyNames: null, prevBoughtNames: null });
    return blk;
  }
  function pickOf(blk, name) {
    return (blk.picks || []).filter(function(p) { return p.name === name; })[0] || null;
  }

  it('off-list 行：涨幅 / 占比 / 徽标 / 时机标签全都在（占比 1.8% < 2% ⇒ 尾盘买，⛔ 不再是「缺数据」）', () => {
    state._auctionMemCache[DATE] = [metricsRow('九阳股份')];
    const blk = decorate(build(OPT));
    const p0 = pickOf(blk, '九阳股份');
    expect(p0).toBeTruthy();
    expect(p0.aucPct).toBeCloseTo(1.94, 5);
    expect(p0.aucPctText).toContain('1.94');
    expect(p0.aucShare).toBeCloseTo(1.8, 5);
    // 占比不达标（非龙头门槛 2%）⇒ 尾盘买；⛔ 不再掉进「占比缺数据」那条退路
    expect(p0.buyActionTag).toBe('尾盘买');
    expect(p0.actionNote).toContain('竞价占比 1.8%');
    expect(p0.actionNote).not.toContain('缺数据');
    expect(p0.actionNote).toContain('竞价涨幅 +1.94%');
  });

  it('成员行仍【members 优先】：pick 上就算带着错值，也必须被 members 的真值覆盖', () => {
    state._auctionMemCache[DATE] = [metricsRow('九阳股份')];
    // 前十只放 1 只（九阳股份 = off-list）⇒ 第 2 个名额由「同题材其余成员按龙位靠前」补上 = 上海九百，
    //   这样同一块里【off-list 行】与【成员行】各一只，才验得到两条路径的优先级不同。
    const blk = build(Object.assign({}, OPT, { topicPool: [POOL[0]] }));
    expect(blk.picks.map(function(p) { return p.name; })).toEqual(['九阳股份', '上海九百']);
    const m = pickOf(blk, '上海九百');             // 当日名单成员（members: aucPct -4.77 / 占比 2.8）
    expect(m).toBeTruthy();
    m.aucPct = 999;                                 // 故意写错：模拟任何上游把值算歪
    m.aucShare = 999;
    decorate(blk);
    expect(m.aucPct).toBeCloseTo(-4.77, 5);         // ✅ members 覆盖 pick
    expect(m.aucShare).toBeCloseTo(2.8, 5);
    const o = pickOf(blk, '九阳股份');              // off-list：members 里没有它 ⇒ 回落 pick 自带值
    expect(o.aucPct).toBeCloseTo(1.94, 5);
    expect(o.aucShare).toBeCloseTo(1.8, 5);
  });

  it('§10 不过度矫正：metrics 真没这一行 ⇒ 装饰后仍 null，文案仍是「缺数据」', () => {
    state._auctionMemCache[DATE] = [];
    const blk = decorate(build(OPT));
    const p0 = pickOf(blk, '九阳股份');
    expect(p0.aucPct).toBe(null);
    expect(p0.aucShare).toBe(null);
    expect(p0.actionNote).toContain('缺数据');
    expect(p0.buyActionTag).toBe('');             // 量比方向也判不出 ⇒ 不给动作标签（⛔ 不猜）
  });
});

// ══════════════════════════════════════════════════════════════════════════════════════════════
// ★★ 卖点侧：同一类「整类根因」的另一格（07-23 线上实证）
// ══════════════════════════════════════════════════════════════════════════════════════════════
//   线上验收时看到卖点侧同一只票写着「辅助验证：竞价涨幅 、竞价量比…下降」——**空值 + 悬空顿号**。
//   原因：`_buildSellRows` 里 aucShare / volRatioDir / volRatioTimes 三格都是
//   「row 缺失就现场取一次」，只有 `aucPct` 写死 null（同一类 bug 漏掉的那一格）。
//   买点侧读得到、卖点侧读不到 ⇒ 又回到铁律 4 的反面（同一天同一票两套说法）。
describe('卖点侧卖点候选行：row 缺失时 aucPct 也要现场取（⛔ 不再写死 null）', () => {
  function sellRow(name, byName) {
    return _buildSellRows([{ name: name, source: '' }], byName || new Map(), DATE)[0];
  }

  it('metrics 有当日行 ⇒ 卖点行 aucPct 读出来（+1.94%），与买点侧 / 看板同一份数据', () => {
    state._auctionMemCache[DATE] = [metricsRow('星网锐捷', { code: '002396' })];
    const r = sellRow('星网锐捷');
    expect(r.aucPct).toBeCloseTo(1.94, 5);
    expect(typeof r.aucPct).toBe('number');
  });

  it('row 存在（今天在名单里）⇒ 仍然【以成员行为准】，不重复取数', () => {
    state._auctionMemCache[DATE] = [metricsRow('星网锐捷', { auc_pct_chg: '-9.99%' })];
    const byName = new Map([['星网锐捷', { name: '星网锐捷', aucPct: 3.33, aucShare: 5, topic: '通信' }]]);
    const r = sellRow('星网锐捷', byName);
    expect(r.aucPct).toBeCloseTo(3.33, 5);
  });

  it('§10：库里确实没有这一行 ⇒ null（⛔ 不补 0、不拿别的字段顶替）', () => {
    state._auctionMemCache[DATE] = [];
    expect(sellRow('星网锐捷').aucPct).toBe(null);
  });
});
