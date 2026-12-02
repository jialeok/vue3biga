// new-cycle-first100.test.js — 第四十条【首日破百 · 新周期】的判定 / 选票 / 接线
//
// 覆盖用户 2026-12-02 给出的口径：
//   · 触发：前两个交易日「最近多板」数量 < 80、当天 > 100（严格）；只触发首次过百那一天；
//   · 选票：数量最多的题材里「昨天二板 + 昨天三板」合并成同一候选池，
//     按 10日涨幅（竞价口径）降序取前 2（可同板 / 混板）；只主板、排除竞价一字；
//   · 合并池不足 2 只 ⇒ 当天不出票；
//   · 后果：只买这 2 只，其它买点行灰化 / 让路；唯一保留第三十七条续命；卖点侧不变。
//   ★ 2026-12-03 新增第四十一条：首日破百【次日】⇒ 全场空仓（含续命），所有买点灰化。

import { describe, it, expect } from 'vitest';
import { judgeNewCycleTrigger, pickNewCycleStocks, judgeAfterFirst100 } from './new-cycle-first100.js';
import { _applyNewCycleFirst100, _applyAfterFirst100Cash } from './tvrb-blocks.js';
import {
  NEW_CYCLE_GRAY_TAG,
  NEW_CYCLE_BUY_TAG,
  AFTER_FIRST100_GRAY_TAG,
  NO_BUY_ACTION_TAGS
} from './tvrb-constants.js';

// ── 夹具 ───────────────────────────────────────────────────────────────────────────────
function mem(name, opts) {
  return Object.assign({
    name: name,
    code: '000001',       // 主板
    isYizi: false,
    pct: 20,
    aucShare: 12
  }, opts || {});
}
function topicBlock(topic, rank, members) {
  return { topic: topic, rank: rank, count: members.length, yiziCount: 0, members: members };
}
function pick(name, tag) {
  return { name: name, buyActionTag: tag || '竞价买', position: '重仓', holdTag: '持有' };
}

// ── 触发 ──────────────────────────────────────────────────────────────────────────────
describe('第40条 · judgeNewCycleTrigger', function() {
  it('11-30 首次过百（51 / 60 / 103）⇒ 命中', function() {
    const r = judgeNewCycleTrigger({ todayCount: 103, prevCount: 60, prev2Count: 51 });
    expect(r.ok).toBe(true);
    expect(r.hit).toBe(true);
  });

  it('08-11 首次过百（68 / 78 / 123）⇒ 命中', function() {
    expect(judgeNewCycleTrigger({ todayCount: 123, prevCount: 78, prev2Count: 68 }).hit).toBe(true);
  });

  it('12-01 / 12-02（前一日已过百）⇒ 不命中', function() {
    expect(judgeNewCycleTrigger({ todayCount: 209, prevCount: 103, prev2Count: 60 }).hit).toBe(false);
    expect(judgeNewCycleTrigger({ todayCount: 184, prevCount: 209, prev2Count: 103 }).hit).toBe(false);
  });

  it('06-16（89）/ 07-31（96 / 92 / 114）⇒ 不命中', function() {
    expect(judgeNewCycleTrigger({ todayCount: 89, prevCount: 61, prev2Count: 51 }).hit).toBe(false);
    expect(judgeNewCycleTrigger({ todayCount: 114, prevCount: 92, prev2Count: 96 }).hit).toBe(false);
  });

  it('边界：80 / 100 都不算（严格比较）', function() {
    expect(judgeNewCycleTrigger({ todayCount: 101, prevCount: 80, prev2Count: 50 }).hit).toBe(false);
    expect(judgeNewCycleTrigger({ todayCount: 100, prevCount: 50, prev2Count: 50 }).hit).toBe(false);
  });

  it('任一计数缺失 ⇒ 判不出（ok=false，不施加限制）', function() {
    const r = judgeNewCycleTrigger({ todayCount: 103, prevCount: null, prev2Count: 51 });
    expect(r.ok).toBe(false);
    expect(r.hit).toBe(false);
    expect(r.note).toContain('判不出');
  });

  it('字符串数字按数字处理', function() {
    expect(judgeNewCycleTrigger({ todayCount: '103', prevCount: '60', prev2Count: '51' }).hit).toBe(true);
  });
});

// ── 选票 ──────────────────────────────────────────────────────────────────────────────
describe('第40条 · pickNewCycleStocks', function() {
  // ★ 板数 = 昨天收盘口径的连板标签（题材 toggle 同源）：2 = 昨天二板，3 = 昨天三板
  const streaks = new Map([
    ['甲', { streak: 2 }],   // 昨天二板
    ['乙', { streak: 2 }],   // 昨天二板（一字，应剔除）
    ['丙', { streak: 3 }],   // 昨天三板
    ['丁', { streak: 3 }],   // 昨天三板（创业板，应剔除）
    ['戊', { streak: 4 }],   // 昨天四板，不在本档
    ['己', { streak: 1 }]    // 昨天首板，不在本档（不是「今天二板」）
  ]);
  const members = [
    mem('甲', { pct: 30 }),
    mem('乙', { pct: 50, isYizi: true }),
    mem('丙', { pct: 40 }),
    mem('丁', { pct: 60, code: '300001' }),
    mem('戊', { pct: 80 }),
    mem('己', { pct: 90 })
  ];
  const opts = {
    members: members,
    streakOf: function(n) { const r = streaks.get(n); return r ? r.streak : null; },
    pctOf: function(n, m) { return { pct: m.pct, basis: 'auction' }; },
    mainBoardOf: function(code) { return String(code).indexOf('300') !== 0; }
  };

  // ★★ [NEW-CYCLE-MERGED 2026-12-03 用户纠正] 二板 + 三板是【同一个候选池】，
  //   按 10日涨幅降序取前 2（同板 / 混板均可），⛔ 不是「二板 1 只 + 三板 1 只」。
  it('合并池取前 2：排除一字 / 非主板 / 非二板三板，按 10日涨幅降序', function() {
    const r = pickNewCycleStocks(opts);
    expect(r.missing).toEqual([]);
    // 池 = 甲(二板 30%) + 丙(三板 40%)；乙一字、丁创业板、戊四板、己首板都剔除
    expect(r.picks.map(function(p) { return p.name; })).toEqual(['丙', '甲']);
    expect(r.picks.map(function(p) { return p.board; })).toEqual([3, 2]);
    expect(r.picks[0].rank).toBe(1);
    expect(r.picks[0].poolSize).toBe(2);
  });

  it('11-30 熊案例：中电鑫龙=昨天二板、宏达高科=昨天三板 ⇒ 两只都选中（按涨幅宏达在前）', function() {
    const r = pickNewCycleStocks({
      members: [mem('中电鑫龙', { pct: 22.5 }), mem('宏达高科', { pct: 31.8 })],
      streakOf: function(n) { return n === '中电鑫龙' ? 2 : (n === '宏达高科' ? 3 : null); },
      pctOf: function(n, m) { return { pct: m.pct, basis: 'auction' }; },
      mainBoardOf: function() { return true; }
    });
    expect(r.picks.map(function(p) { return p.name; })).toEqual(['宏达高科', '中电鑫龙']);
    expect(r.picks[0].basis).toBe('auction');
  });

  it('★ 两只都是二板也允许（不要求各一只）', function() {
    const r = pickNewCycleStocks(Object.assign({}, opts, {
      members: [mem('甲', { pct: 30 }), mem('新二板', { pct: 20 })],
      streakOf: function(n) { return n === '甲' ? 2 : (n === '新二板' ? 2 : null); }
    }));
    expect(r.picks.map(function(p) { return p.name; })).toEqual(['甲', '新二板']);
    expect(r.picks.map(function(p) { return p.board; })).toEqual([2, 2]);
    expect(r.missing).toEqual([]);
  });

  it('★ 两只都是三板也允许（不要求各一只）', function() {
    const r = pickNewCycleStocks(Object.assign({}, opts, {
      members: [mem('丙', { pct: 40 }), mem('新三板', { pct: 35 })],
      streakOf: function(n) { return n === '丙' ? 3 : (n === '新三板' ? 3 : null); }
    }));
    expect(r.picks.map(function(p) { return p.name; })).toEqual(['丙', '新三板']);
    expect(r.picks.map(function(p) { return p.board; })).toEqual([3, 3]);
    expect(r.missing).toEqual([]);
  });

  it('合并池只有 1 只 ⇒ 选不满 2 只、当天不出票', function() {
    const r = pickNewCycleStocks(Object.assign({}, opts, {
      members: members.filter(function(m) { return m.name !== '甲' && m.name !== '乙'; })
    }));
    expect(r.picks.map(function(p) { return p.name; })).toEqual(['丙']);
    expect(r.missing).toEqual(['第 2 只']);
    expect(r.note).toContain('不出票');
  });

  it('合并池 0 只 ⇒ 两只都缺', function() {
    const r = pickNewCycleStocks(Object.assign({}, opts, {
      members: [mem('甲', { pct: 30 }), mem('丙', { pct: 40 })],
      streakOf: function() { return null; }
    }));
    expect(r.picks).toEqual([]);
    expect(r.missing).toEqual(['第 1 只', '第 2 只']);
  });

  it('10日涨幅缺失 ⇒ 该票不进池', function() {
    const r = pickNewCycleStocks(Object.assign({}, opts, {
      members: [mem('甲', { pct: null }), mem('丙', { pct: 40 })]
    }));
    expect(r.picks.map(function(p) { return p.name; })).toEqual(['丙']);
    expect(r.missing.length).toBe(1);
  });

  it('竞价口径缺失时 pctOf 返回 close ⇒ 行上保留 basis', function() {
    const r = pickNewCycleStocks(Object.assign({}, opts, {
      pctOf: function(n, m) { return { pct: m.pct, basis: 'close' }; }
    }));
    expect(r.picks[0].basis).toBe('close');
  });
});

// ── 接线（覆盖式让路）──────────────────────────────────────────────────────────────────
describe('第40条 · _applyNewCycleFirst100 接线', function() {
  function buildOut() {
    const gray1 = pick('旧票一');
    const gray2 = pick('旧票二');
    const life = pick('续命票');
    const out = {
      blocks: [{ block: { topic: '旧题材' }, picks: [gray1, gray2], notes: [] }],
      buy: { heavy: null, light: null, candidates: [], noYizi: null, smallTopic: null, bigTopic: null,
        ebbSecond: null, newDragon: null, nextDayCarry: null, range10Backup: { picks: [pick('候补票')] },
        weakHuddle: { picks: [pick('抱团票')] }, catchUp: null, top30Huddle: null,
        newDragonLife: { picks: [life] }, roundaboutBuy: null, newCycleBuy: null },
      roundaboutBuy: { picks: [pick('绕异动票')] },
      range10Backup: { picks: [pick('候补票')] },
      weakHuddle: { picks: [pick('抱团票')] },
      catchUp: null,
      top30Huddle: null,
      newDragon: { picks: [pick('新龙票')] },
      ebbBuy: { picks: [pick('退潮票')] },
      divergeBuy: { picks: [pick('分歧票')] },
      newDragonLife: { picks: [life] },
      newCycleBuy: null,
      newCycle: null,
      abnormal: { show: true },
      cashAlert: { show: true },
      buyNames: new Set(['旧票一', '续命票', '抱团票']),
      notes: []
    };
    return out;
  }
  const list = [topicBlock('工业4.0', 1, [
    mem('甲', { pct: 30 }),
    mem('丙', { pct: 40 })
  ])];
  const streakByName = new Map([['甲', { streak: 2 }], ['丙', { streak: 3 }]]);

  it('命中：只留 2 只 + 续命；其它全部灰化 / 让路；标语关闭', function() {
    const out = buildOut();
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 103, prevCount: 60, prev2Count: 51 },
      streakByName: streakByName,
      pctMap: null
    }, list, { dragonMap: new Map() });

    expect(res.hit).toBe(true);
    expect(out.newCycle.hit).toBe(true);
    // 合并池按 10日涨幅降序：丙 40% 在前、甲 30% 在后
    expect(out.newCycle.picks.map(function(p) { return p.name; })).toEqual(['丙', '甲']);
    expect(out.newCycle.picks.map(function(p) { return p.board; })).toEqual([3, 2]);
    // 独立块（2 行）在灰化容器之外
    expect(out.newCycleBuy).toBeTruthy();
    expect(out.newCycleBuy.picks.length).toBe(2);
    expect(out.newCycleBuy.picks[0].buyActionTag).toBe(NEW_CYCLE_BUY_TAG);
    // 旧通道让路
    expect(out.roundaboutBuy).toBeNull();
    expect(out.range10Backup).toBeNull();
    expect(out.weakHuddle).toBeNull();
    expect(out.newDragon).toBeNull();
    expect(out.ebbBuy).toBeNull();
    expect(out.divergeBuy).toBeNull();
    // 标语关闭
    expect(out.abnormal.show).toBe(false);
    expect(out.cashAlert.show).toBe(false);
    // 旧票灰化 + 出名单
    const oldPicks = out.blocks[0].picks;
    oldPicks.forEach(function(p) {
      expect(p.buyActionTag).toBe(NEW_CYCLE_GRAY_TAG);
      expect(p.noBuyRowGray).toBe(true);
      expect(p.position).toBe('');
      expect(p.holdTag).toBe('');
      expect(out.buyNames.has(p.name)).toBe(false);
    });
    // 买点名单 = 2 只 + 续命
    expect(Array.from(out.buyNames).sort()).toEqual(['丙', '甲', '续命票'].sort());
    // 续命行保持可买（第 37 条保留）
    expect(out.newDragonLife.picks[0].buyActionTag).toBe('竞价买');
    expect(out.notes.join(' ')).toContain('首日破百');
    // ★★ [NEW-CYCLE-CALC 2026-12-03 用户要求] 说明必须能「对照计算逻辑」：
    //   触发计数 → 题材排名 → 两档候选与名次 → 取第 1 名，且明说不是预先指定。
    expect(Array.isArray(out.newCycle.calc)).toBe(true);
    expect(out.newCycle.calc.length).toBe(5);
    const calcText = out.newCycle.calc.join(' ');
    expect(calcText).toContain('计算过程');
    expect(calcText).toContain('触发：前二交易日 51 → 前一交易日 60 → 当天 103');
    expect(calcText).toContain('合并候选池');
    expect(calcText).toContain('取前 2 名');
    expect(calcText).toContain('不要求各一只');
    expect(calcText).toContain('不是预先指定');
    // 视图说明区（块 notes）也要有同一份计算过程
    expect(out.newCycleBuy.notes.join(' ')).toContain('计算过程');
    // 行内说明要带「候选 N 只 / 第 1 名」（候选只有 1 只时写「候选 1 只」）
    expect(out.newCycleBuy.picks[0].actionNote).toMatch(/候选 1 只|第 1 名/);
  });

  it('题材数量按「题材 toggle 统计条」同源：核心大类 70 跨细分块取候选', function() {
    const out = buildOut();
    const list2 = [
      topicBlock('半导体', 1, [mem('甲', { pct: 30 }), mem('丙', { pct: 40 })]),
      topicBlock('通信', 2, [mem('丁', { pct: 50 })])
    ];
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 103, prevCount: 60, prev2Count: 51 },
      streakByName: new Map([['甲', { streak: 2 }], ['丙', { streak: 3 }], ['丁', { streak: 2 }]]),
      pctMap: null,
      topicGroups: [
        { topic: '半导体', count: 53, order: 1, members: ['甲', '丙'] },
        { topic: '电子/通信/算力', count: 70, order: 0, members: ['甲', '丙', '丁'] }
      ]
    }, list2, { dragonMap: new Map() });
    // 细分块口径会选「半导体(53)」只剩甲/丙；toggle 口径选「电子/通信/算力(70)」⇒ 丁也进池
    expect(res.topic).toBe('电子/通信/算力');
    expect(res.count).toBe(70);
    expect(out.newCycle.picks.map(function(p) { return p.name; })).toEqual(['丁', '丙']);
  });

  it('不命中（06-16 的 89）⇒ 零改动', function() {
    const out = buildOut();
    const before = JSON.stringify(out.blocks[0].picks);
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 89, prevCount: 61, prev2Count: 51 },
      streakByName: streakByName
    }, list, { dragonMap: new Map() });
    expect(res.hit).toBe(false);
    expect(out.newCycleBuy).toBeNull();
    expect(JSON.stringify(out.blocks[0].picks)).toBe(before);
    expect(out.buyNames.has('旧票一')).toBe(true);
    // ★ 事实到齐、只是非节点日 ⇒ 必须留痕 ok:true（存档才允许写入）
    expect(out.newCycle && out.newCycle.ok).toBe(true);
    expect(out.newCycle.hit).toBe(false);
  });

  it('★ 已是「不买」的旧票（如 11-30 九阳=分歧日不买）也必须灰化', function() {
    // 🔴 用户报障：「那只九阳股份为什么还正常显示？不是灰化吗？」
    //   旧实现跳过 `!_isBuyablePick(p)` 的票 ⇒ 没有 noBuyRowGray / 块也没有 newCycleGray。
    const p = pick('九阳股份', '分歧日不买');
    p.actionNote = '【第十九条】平均量比 15.03 ＜ 25 ⇒ 分歧日不买。';
    const out = {
      blocks: [{ topic: '大消费', picks: [p], notes: [] }],
      buy: { heavy: null, candidates: [] },
      newDragonLife: null,
      newCycleBuy: null,
      newCycle: null,
      abnormal: { show: true },
      cashAlert: { show: true },
      buyNames: new Set(['九阳股份']),
      notes: []
    };
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 103, prevCount: 60, prev2Count: 51 },
      streakByName: streakByName
    }, list, { dragonMap: new Map() });
    expect(res.hit).toBe(true);
    // 更具体的不买理由要保留（⛔ 不覆盖成泛泛的「其它不买」）
    expect(p.buyActionTag).toBe('分歧日不买');
    expect(p.noBuyRowGray).toBe(true);
    expect(p.newCycleGray).toBe(true);
    expect(out.blocks[0].newCycleGray).toBe(true);
    expect(p.actionNote).toContain('第40条');
    expect(out.buyNames.has('九阳股份')).toBe(false);
  });

  it('计数缺失 ⇒ newCycle.ok=false（定稿门控据此等待，⛔ 不许定稿存档）', function() {
    const out = buildOut();
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 103, prevCount: null, prev2Count: 51 },
      streakByName: streakByName
    }, list, { dragonMap: new Map() });
    expect(res.hit).toBe(false);
    expect(out.newCycle).toBeTruthy();
    expect(out.newCycle.ok).toBe(false);
    expect(out.newCycle.hit).toBe(false);
    expect(out.newCycleBuy).toBeNull();
    // 判不出 ⇒ 不施加限制（旧规则照常）
    expect(out.buyNames.has('旧票一')).toBe(true);
  });

  it('缺三板 ⇒ 当天不出票（仍接管、旧规则让路）', function() {
    const out = buildOut();
    const list2 = [topicBlock('工业4.0', 1, [mem('甲', { pct: 30 })])];
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 103, prevCount: 60, prev2Count: 51 },
      streakByName: new Map([['甲', { streak: 2 }]])
    }, list2, { dragonMap: new Map() });
    expect(res.hit).toBe(true);
    expect(out.newCycleBuy).toBeNull();
    expect(res.note).toContain('三板');
    // 只剩续命
    expect(Array.from(out.buyNames)).toEqual(['续命票']);
    expect(out.blocks[0].picks[0].buyActionTag).toBe(NEW_CYCLE_GRAY_TAG);
  });

  it('灰化标签必须并入 NO_BUY_ACTION_TAGS（计数不虚高）', function() {
    expect(NO_BUY_ACTION_TAGS.indexOf(NEW_CYCLE_GRAY_TAG) >= 0).toBe(true);
    expect(NO_BUY_ACTION_TAGS.indexOf(NEW_CYCLE_BUY_TAG)).toBe(-1);
  });

  // ★★ [NEW-CYCLE-KEY 2026-12-02 用户报障「11-30 还是老结果」] 🔴 接线契约回归：
  //   组合式注入的是 `newCycleCounts: {today, prev, prev2}`，判定层契约是 `{todayCount...}`。
  //   第一次上线时两处键名没对上 ⇒ 触发判定恒 undefined ⇒ 第四十条从未生效。
  //   本用例用**组合式的原始键名**走完整 `buildTopicVolRatioPlan`，锁死这条接线。
  it('★ 组合式原始键名 {today,prev,prev2} 必须能接管（11-30 真实数据回放）', async function() {
    const { buildTopicVolRatioPlan } = await import('./topic-vol-ratio-rules.js');
    const members = [
      mem('中电鑫龙', { code: '002298', pct: 14.94 }),
      mem('宏达高科', { code: '002144', pct: 31.85 }),
      mem('普通票', { code: '600001', pct: 60 })
    ];
    const list = [
      topicBlock('机器人', 1, members),
      topicBlock('大消费', 2, [
        mem('九阳股份', { code: '600002', pct: 20 }),
        mem('杭州解百', { code: '600003', pct: 12 })
      ])
    ];
    // 龙位表要覆盖两个题材的全部成员，否则没有龙位的灰化块会被规则层直接丢弃（不是本用例要测的）
    const dm = new Map();
    [['机器人', members], ['大消费', list[1].members]].forEach(function(pair) {
      pair[1].forEach(function(m, i) {
        dm.set(m.name, { rank: i + 1, topic: pair[0], groupSize: pair[1].length, pct: m.pct });
      });
    });
    const plan = buildTopicVolRatioPlan(list, dm, {
      date: '2026-11-30',
      // ⛔ 就是组合式在 useTopicVolRatioBoard 里注入的那一份（键名一个字都不能改）
      newCycleCounts: { today: 103, prev: 60, prev2: 51 },
      streakByName: new Map([
        ['中电鑫龙', { streak: 2, label: '二板' }],
        ['宏达高科', { streak: 3, label: '三板' }],
        // 昨天首板不占档（否则它会以更高的 10日涨幅抢走二板档，夹具就测不到目标了）
        ['普通票', { streak: 1, label: '首板' }]
      ])
    });
    expect(plan.newCycle && plan.newCycle.ok).toBe(true);
    expect(plan.newCycle.hit).toBe(true);
    expect(plan.newCycle.today).toBe(103);
    expect(plan.newCycleBuy).toBeTruthy();
    expect(plan.newCycleBuy.picks.map(function(p) { return p.name; })).toEqual(['宏达高科', '中电鑫龙']);
    expect(Array.from(plan.buyNames).sort()).toEqual(['中电鑫龙', '宏达高科']);
    // 旧规则（大消费）必须让路：要么不出块，要么块内动作已被灰化改写（⛔ 不许还是「可以买」）
    (plan.blocks || []).forEach(function(b) {
      (b.picks || []).forEach(function(p) {
        if (p && p.name === '九阳股份') expect(p.buyActionTag).toBe(NEW_CYCLE_GRAY_TAG);
      });
    });
    expect(plan.pickCount).toBe(2);
  });
});

// ── 第41条 · 首日破百次日 · 全场空仓（2026-12-03 用户口径） ───────────────────────────
describe('第41条 · 首日破百次日 · 全场空仓', function() {
  it('12-01：11-30 是首日破百（103 > 100，前两日 60 / 51 都 < 80）⇒ 命中次日', function() {
    const r = judgeAfterFirst100({ todayCount: 209, prevCount: 103, prev2Count: 60, prev3Count: 51 });
    expect(r.ok).toBe(true);
    expect(r.hit).toBe(true);
    expect(r.note).toContain('首日破百次日');
  });

  it('12-02 不是次日（11-30 已过百，12-01 的前两日不是都 < 80）', function() {
    const r = judgeAfterFirst100({ todayCount: 80, prevCount: 209, prev2Count: 103, prev3Count: 60 });
    expect(r.ok).toBe(true);
    expect(r.hit).toBe(false);
  });

  it('11-30 自己不是「次日」（前一日 60 < 80）', function() {
    const r = judgeAfterFirst100({ todayCount: 103, prevCount: 60, prev2Count: 51, prev3Count: 45 });
    expect(r.ok).toBe(true);
    expect(r.hit).toBe(false);
  });

  it('计数缺失 ⇒ ok:false（定稿门控 / 存档完整性据此拦截，⛔ 不许当成「不空仓」）', function() {
    const r = judgeAfterFirst100({ prevCount: 103, prev2Count: 60 });
    expect(r.ok).toBe(false);
    expect(r.hit).toBe(false);
    expect(r.note).toContain('判不出');
  });

  it('★ 命中后：全场空仓 —— 所有通道清空、续命也清、所有行灰化、pickCount=0', function() {
    const p1 = pick('九阳股份', '竞价买');
    const p2 = pick('旧龙票', '分歧日不买');
    p2.actionNote = '【第十九条】分歧日不买。';
    const out = {
      blocks: [{ topic: '大消费', picks: [p1, p2], notes: [] }],
      buy: { heavy: null, candidates: [] },
      newDragonLife: { topic: '续命', picks: [pick('续命票', '新龙续命')] },
      newCycleBuy: { topic: '新周期', picks: [pick('新周期票', NEW_CYCLE_BUY_TAG)] },
      top30Huddle: { picks: [pick('抱团票', '30日涨幅抱团')] },
      nextDayCarry: { picks: [pick('承接票', '次日承接')] },
      abnormal: { show: true },
      cashAlert: { show: true, headline: '旧标语' },
      buyNames: new Set(['九阳股份', '旧龙票', '续命票']),
      notes: [],
      pickCount: 3
    };
    const res = _applyAfterFirst100Cash(out, {
      counts: { today: 209, prev: 103, prev2: 60, prev3: 51 }
    });
    expect(res.hit).toBe(true);
    // 空仓标语（视图据此整段灰化）
    expect(out.cashAlert.show).toBe(true);
    expect(out.cashAlert.ruleNo).toBe(41);
    expect(out.cashAlert.headline).toContain('全场空仓');
    // 所有通道清空（含续命 / 新周期 / 抱团 / 承接）
    expect(out.newDragonLife).toBeNull();
    expect(out.newCycleBuy).toBeNull();
    expect(out.top30Huddle).toBeNull();
    expect(out.nextDayCarry).toBeNull();
    // 行：可买的改成空仓灰化标签；已是「不买」的保留原标签但同样灰化
    expect(p1.buyActionTag).toBe(AFTER_FIRST100_GRAY_TAG);
    expect(p1.noBuyRowGray).toBe(true);
    expect(p1.afterFirst100Gray).toBe(true);
    expect(p2.buyActionTag).toBe('分歧日不买');
    expect(p2.noBuyRowGray).toBe(true);
    expect(p2.actionNote).toContain('第41条');
    // 名单 / 计数
    expect(out.buyNames.size).toBe(0);
    expect(out.pickCount).toBe(0);
    // 说明区
    expect(out.notes.join(' ')).toContain('全场空仓');
  });

  it('灰化标签必须并入 NO_BUY_ACTION_TAGS（⛔ 不进买点档）', function() {
    expect(NO_BUY_ACTION_TAGS.indexOf(AFTER_FIRST100_GRAY_TAG) >= 0).toBe(true);
  });
});
