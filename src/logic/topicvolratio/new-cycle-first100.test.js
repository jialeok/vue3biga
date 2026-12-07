//
// 第40/41条回归：
//   · 触发（2026-12-07 用户放宽）：前一交易日 < 100、当天 > 100（严格）；不再要求前两日 < 80。
//   · 第40条选题材：竞价一字最多（只主板、9:25 一字；并列取成员数最多；总成员 < 4 作废）。
//   · 第40条选票：第42/43条同一方法 —— 20日竞价总龙 + 同题材连板最高；相同 ⇒ 只买 1 只。
//   · 第41条：首日破百次日 ⇒ 只持有/买入昨日买点侧的龙（2026-12-07 用户口径修订；旧口径全场空仓已退役）。
//
// ★ 2026-12-03 新增第41条；★ 2026-12-07 放宽触发 + 第40条改「一字最多 + 总龙/连板最高」；
//   ★ 2026-12-07 第41条由「全场空仓」改为「持有/买入昨日龙」。

import { describe, it, expect } from 'vitest';
import { judgeNewCycleTrigger, judgeAfterFirst100 } from './new-cycle-first100.js';
import { _applyNewCycleFirst100, _applyAfterFirst100Cash, _applyNewCycleContinue } from './tvrb-blocks.js';
import {
  NEW_CYCLE_GRAY_TAG,
  NEW_CYCLE_BUY_TAG,
  AFTER_FIRST100_GRAY_TAG,
  AFTER_FIRST100_HOLD_TAG,
  FAKE_BREACH_GRAY_TAG,
  FAKE_BREACH_CASH_HEADLINE,
  AFTER_FAKE_BREACH_CASH_HEADLINE,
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
function topicBlock(topic, rank, members, yiziCount) {
  // ★ [FAKE-BREACH 2026-12-07] 默认给 2 只竞价一字（= 真破百，不会被判「伪破百」）；
  //   要测伪破百的用例显式传 0 / 1。
  return {
    topic: topic, rank: rank, count: members.length,
    yiziCount: (yiziCount === undefined ? 2 : yiziCount),
    members: members
  };
}
function pick(name, tag) {
  return { name: name, buyActionTag: tag || '竞价买', position: '重仓', holdTag: '持有' };
}

// ── 触发 ──────────────────────────────────────────────────────────────────────────────
describe('第40条 · judgeNewCycleTrigger（前一交易日 < 100 且 当天 > 100）', function() {
  it('11-30 首次过百（60 → 103）⇒ 命中', function() {
    const r = judgeNewCycleTrigger({ todayCount: 103, prevCount: 60, prev2Count: 51 });
    expect(r.ok).toBe(true);
    expect(r.hit).toBe(true);
  });

  it('七例都命中：06-22 / 06-29 / 07-31 / 08-11 / 08-13 / 08-19 / 11-30', function() {
    const cases = [
      [110, 89],   // 06-22
      [137, 84],   // 06-29（06-22 之后的回落再破百）
      [114, 92],   // 07-31
      [123, 78],   // 08-11
      [107, 87],   // 08-13
      [106, 94],   // 08-19
      [103, 60]    // 11-30
    ];
    cases.forEach(function(c) {
      expect(judgeNewCycleTrigger({ todayCount: c[0], prevCount: c[1] }).hit).toBe(true);
    });
  });

  it('12-01 / 12-02（前一日已过百）⇒ 不命中', function() {
    expect(judgeNewCycleTrigger({ todayCount: 209, prevCount: 103, prev2Count: 60 }).hit).toBe(false);
    expect(judgeNewCycleTrigger({ todayCount: 184, prevCount: 209, prev2Count: 103 }).hit).toBe(false);
  });

  it('边界：前一日 100 / 当天 100 都不算（严格比较）', function() {
    expect(judgeNewCycleTrigger({ todayCount: 101, prevCount: 100 }).hit).toBe(false);
    expect(judgeNewCycleTrigger({ todayCount: 100, prevCount: 99 }).hit).toBe(false);
    expect(judgeNewCycleTrigger({ todayCount: 101, prevCount: 99 }).hit).toBe(true);
  });

  it('前二交易日缺失不影响判定（只看前一交易日 + 当天）', function() {
    const r = judgeNewCycleTrigger({ todayCount: 103, prevCount: 60, prev2Count: null });
    expect(r.ok).toBe(true);
    expect(r.hit).toBe(true);
  });

  it('前一交易日 / 当天缺失 ⇒ 判不出（ok=false，不施加限制）', function() {
    const r = judgeNewCycleTrigger({ todayCount: 103, prevCount: null, prev2Count: 51 });
    expect(r.ok).toBe(false);
    expect(r.hit).toBe(false);
    expect(r.note).toContain('判不出');
  });

  it('字符串数字按数字处理', function() {
    expect(judgeNewCycleTrigger({ todayCount: '103', prevCount: '60' }).hit).toBe(true);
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
  // 5 只成员（新口径要求总成员 ≥ 4）；丁 = 20日第 1，丙 = 连板最高（3 板）
  const list = [topicBlock('工业4.0', 1, [
    mem('甲', { pct: 30 }),
    mem('乙', { pct: 25 }),
    mem('丙', { pct: 40 }),
    mem('丁', { pct: 35 }),
    mem('戊', { pct: 20 })
  ])];
  const streakByName = new Map([['甲', { streak: 2 }], ['丙', { streak: 3 }]]);
  const range20Rank = new Map([
    ['丁', { rank: 1, pct: 40 }],
    ['丙', { rank: 2, pct: 35 }],
    ['甲', { rank: 5, pct: 20 }]
  ]);

  it('命中：只留「20日总龙 + 连板最高」+ 续命；其它全部灰化 / 让路；标语关闭', function() {
    const out = buildOut();
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 103, prevCount: 60, prev2Count: 51 },
      streakByName: streakByName,
      range20Rank: range20Rank,
      pctMap: null
    }, list, { dragonMap: new Map() });

    expect(res.hit).toBe(true);
    expect(out.newCycle.hit).toBe(true);
    // 总龙 = 丁（20日第 1）；连板最高 = 丙（3 板） ⇒ 两只
    expect(out.newCycle.picks.map(function(p) { return p.name; })).toEqual(['丁', '丙']);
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
    out.blocks[0].picks.forEach(function(p) {
      expect(p.buyActionTag).toBe(NEW_CYCLE_GRAY_TAG);
      expect(p.noBuyRowGray).toBe(true);
      expect(p.position).toBe('');
      expect(p.holdTag).toBe('');
      expect(out.buyNames.has(p.name)).toBe(false);
    });
    expect(Array.from(out.buyNames).sort()).toEqual(['丁', '丙', '续命票'].sort());
    expect(out.newDragonLife.picks[0].buyActionTag).toBe('竞价买');
    expect(out.notes.join(' ')).toContain('首日破百');
    // 说明：触发 → 一字选题材 → 总龙/连板
    const calcText = out.newCycle.calc.join(' ');
    expect(calcText).toContain('前一交易日 60');
    expect(calcText).toContain('一字');
    expect(calcText).toContain('20日');
    expect(calcText).toContain('连板最高');
    expect(out.newCycleBuy.notes.join(' ')).toContain('计算过程');
  });

  it('选题材按「竞价一字最多」（只主板）：小金属一字 2 > 电子/通信/算力一字 0', function() {
    const list2 = [
      topicBlock('电子/通信/算力', 1, [mem('甲'), mem('乙'), mem('丙'), mem('丁')]),
      topicBlock('小金属', 2, [mem('戊'), mem('己'), mem('庚'), mem('辛')])
    ];
    const out = buildOut();
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 110, prevCount: 89 },
      streakByName: new Map([['庚', { streak: 3 }]]),
      range20Rank: new Map([
        ['戊', { rank: 1, pct: 30 }],
        ['己', { rank: 3, pct: 20 }],
        ['庚', { rank: 4, pct: 18 }]
      ]),
      pctMap: null,
      topicGroups: [
        { topic: '电子/通信/算力', count: 4, order: 0, yiziCount: 0, members: ['甲', '乙', '丙', '丁'] },
        { topic: '小金属', count: 4, order: 1, yiziCount: 2, members: ['戊', '己', '庚', '辛'] }
      ]
    }, list2, { dragonMap: new Map() });
    expect(res.topic).toBe('小金属');
    expect(res.count).toBe(4);
    expect(out.newCycle.picks.map(function(p) { return p.name; })).toEqual(['戊', '庚']);
  });

  it('★ 用 toggle 的完整成员行：成员不在细分题材块 / 不在 stock_topics 里也不能被丢掉', function() {
    // list 只收录 2 只，但 toggle 统计条实际有 5 只；20日总龙「场外龙」只在 membersDetail 里
    const list2 = [topicBlock('小金属', 1, [mem('甲'), mem('乙')])];
    const out = buildOut();
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 110, prevCount: 89 },
      streakByName: new Map(),
      range20Rank: new Map([['场外龙', { rank: 1, pct: 50 }]]),
      topicGroups: [{
        topic: '小金属', count: 5, order: 0, yiziCount: 2,
        members: ['甲', '乙', '丙', '丁', '场外龙'],
        membersDetail: [
          mem('甲'), mem('乙'), mem('丙'), mem('丁'),
          mem('场外龙', { code: '600005', isYizi: true })
        ]
      }]
    }, list2, { dragonMap: new Map() });
    expect(res.hit).toBe(true);
    expect(res.topic).toBe('小金属');
    expect(out.newCycle.picks.map(function(p) { return p.name; })).toEqual(['场外龙']);
    expect(out.newCycleBuy.picks[0].auctionYiziTag).toBe('竞价一字涨停 · 等下杀买');
  });

  it('题材总成员 < 4 只 ⇒ 作废，不接管（旧规则照常）', function() {
    const out = buildOut();
    const before = JSON.stringify(out.blocks[0].picks);
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 103, prevCount: 60 },
      streakByName: streakByName,
      range20Rank: range20Rank
    }, [topicBlock('小题材', 1, [mem('甲'), mem('乙'), mem('丙')])], { dragonMap: new Map() });
    expect(res.hit).toBe(true);
    expect(out.newCycleBuy).toBeNull();
    expect(JSON.stringify(out.blocks[0].picks)).toBe(before);
    expect(out.buyNames.has('旧票一')).toBe(true);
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
    expect(out.newCycle && out.newCycle.ok).toBe(true);
    expect(out.newCycle.hit).toBe(false);
  });

  it('★ 已是「不买」的旧票（如 11-30 九阳=分歧日不买）也必须灰化', function() {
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
      streakByName: streakByName,
      range20Rank: range20Rank
    }, list, { dragonMap: new Map() });
    expect(res.hit).toBe(true);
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
    expect(out.buyNames.has('旧票一')).toBe(true);
  });

  it('没有连板票 ⇒ 只买总龙 1 只（仍接管）', function() {
    const out = buildOut();
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 103, prevCount: 60 },
      streakByName: new Map(),
      range20Rank: new Map([['丁', { rank: 1, pct: 40 }]])
    }, list, { dragonMap: new Map() });
    expect(res.hit).toBe(true);
    expect(out.newCycle.picks.map(function(p) { return p.name; })).toEqual(['丁']);
    expect(out.newCycleBuy.picks.length).toBe(1);
    expect(Array.from(out.buyNames).sort()).toEqual(['丁', '续命票'].sort());
  });

  it('竞价一字照选：挂「竞价一字涨停 · 等下杀买」标签', function() {
    const list2 = [topicBlock('工业4.0', 1, [
      mem('甲'), mem('乙'), mem('丙'), mem('丁', { isYizi: true })
    ])];
    const out = buildOut();
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 103, prevCount: 60 },
      streakByName: new Map(),
      range20Rank: new Map([['丁', { rank: 1, pct: 40 }]])
    }, list2, { dragonMap: new Map() });
    expect(res.hit).toBe(true);
    expect(out.newCycleBuy.picks[0].name).toBe('丁');
    expect(out.newCycleBuy.picks[0].auctionYiziTag).toBe('竞价一字涨停 · 等下杀买');
  });

  it('灰化标签必须并入 NO_BUY_ACTION_TAGS（计数不虚高）', function() {
    expect(NO_BUY_ACTION_TAGS.indexOf(NEW_CYCLE_GRAY_TAG) >= 0).toBe(true);
    expect(NO_BUY_ACTION_TAGS.indexOf(NEW_CYCLE_BUY_TAG)).toBe(-1);
  });

  // ★ 组合式原始键名 {today,prev,prev2} 必须能接管（11-30 真实数据回放）
  it('★ 组合式原始键名 {today,prev,prev2} 必须能接管（11-30 真实数据回放）', async function() {
    const { buildTopicVolRatioPlan } = await import('./topic-vol-ratio-rules.js');
    const members = [
      mem('中电鑫龙', { code: '002298', pct: 14.94 }),
      mem('宏达高科', { code: '002144', pct: 31.85 }),
      mem('普通票', { code: '600001', pct: 60 }),
      mem('普通票2', { code: '600004', pct: 10 })
    ];
    const list = [
      topicBlock('机器人', 1, members),
      topicBlock('大消费', 2, [
        mem('九阳股份', { code: '600002', pct: 20 }),
        mem('杭州解百', { code: '600003', pct: 12 })
      ])
    ];
    const dm = new Map();
    [['机器人', members], ['大消费', list[1].members]].forEach(function(pair) {
      pair[1].forEach(function(m, i) {
        dm.set(m.name, { rank: i + 1, topic: pair[0], groupSize: pair[1].length, pct: m.pct });
      });
    });
    const plan = buildTopicVolRatioPlan(list, dm, {
      date: '2026-11-30',
      newCycleCounts: { today: 103, prev: 60, prev2: 51 },
      streakByName: new Map([
        ['中电鑫龙', { streak: 2, label: '二板' }],
        ['宏达高科', { streak: 3, label: '三板' }],
        ['普通票', { streak: 1, label: '首板' }],
        ['普通票2', { streak: 1, label: '首板' }]
      ]),
      range20Rank: new Map([
        ['中电鑫龙', { rank: 1, pct: 20 }],
        ['宏达高科', { rank: 2, pct: 18 }],
        ['普通票', { rank: 9, pct: 5 }],
        ['普通票2', { rank: 10, pct: 4 }]
      ])
    });
    expect(plan.newCycle && plan.newCycle.ok).toBe(true);
    expect(plan.newCycle.hit).toBe(true);
    expect(plan.newCycle.today).toBe(103);
    // 总龙 = 中电鑫龙（20日第 1）；连板最高 = 宏达高科（3 板）
    // ⚠️ 已在题材块里命中的票会就地打标签，不一定进独立块 `newCycleBuy`；
    //    以 `newCycle.picks` / `buyNames` 为准（独立块只装「不在任何题材块里」的命中股）。
    expect(plan.newCycle.picks.map(function(p) { return p.name; })).toEqual(['中电鑫龙', '宏达高科']);
    expect(Array.from(plan.buyNames).sort()).toEqual(['中电鑫龙', '宏达高科']);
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
  it('12-01：11-30 是首日破百（103 > 100，前一日 60 < 100）⇒ 命中次日', function() {
    const r = judgeAfterFirst100({ todayCount: 209, prevCount: 103, prev2Count: 60, prev3Count: 51 });
    expect(r.ok).toBe(true);
    expect(r.hit).toBe(true);
    expect(r.note).toContain('首日破百次日');
  });

  it('12-02 不是次日（12-01 的前一日 103 不 < 100）', function() {
    const r = judgeAfterFirst100({ todayCount: 80, prevCount: 209, prev2Count: 103 });
    expect(r.ok).toBe(true);
    expect(r.hit).toBe(false);
  });

  it('11-30 自己不是「次日」（前一日 60 不 > 100）', function() {
    const r = judgeAfterFirst100({ todayCount: 103, prevCount: 60, prev2Count: 51 });
    expect(r.ok).toBe(true);
    expect(r.hit).toBe(false);
  });

  it('计数缺失 ⇒ ok:false（定稿门控 / 存档完整性据此拦截，⛔ 不许当成「不空仓」）', function() {
    const r = judgeAfterFirst100({ prevCount: 103 });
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
      counts: { today: 209, prev: 103, prev2: 60, prev3: 51 },
      prevBuyNames: [],
      prevBuyNamesReady: true
    });
    expect(res.hit).toBe(true);
    expect(out.cashAlert.show).toBe(true);
    expect(out.cashAlert.ruleNo).toBe(41);
    expect(out.cashAlert.headline).toContain('没有可持有的昨日龙');
    expect(out.buyNames.size).toBe(0);
    expect(out.pickCount).toBe(0);
    expect(out.newDragonLife).toBeNull();
    expect(out.newCycleBuy).toBeNull();
    expect(p1.buyActionTag).toBe(AFTER_FIRST100_GRAY_TAG);
    expect(p1.noBuyRowGray).toBe(true);
    expect(p2.buyActionTag).toBe('分歧日不买');
    expect(p2.noBuyRowGray).toBe(true);
  });

  it('★ 第41条新口径：昨天买过的龙 ⇒ 继续持有/买入，买点侧独立块 + 标签，其它买点让路', () => {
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
      counts: { today: 209, prev: 103, prev2: 60, prev3: 51 },
      prevBuyNames: ['九阳股份'],
      prevBuyNamesReady: true
    }, [{ topic: '大消费', stocks: [{ stock: '九阳股份', code: '600001' }] }], {});
    expect(res.hit).toBe(true);
    expect(res.holdNames).toEqual(['九阳股份']);
    expect(res.pending).toBe(false);
    expect(out.cashAlert.show).toBe(false);
    expect(out.buyNames.has('九阳股份')).toBe(true);
    expect(out.buyNames.size).toBe(1);
    expect(out.pickCount).toBe(1);
    expect(out.newDragonLife).toBeNull();
    expect(out.newCycleBuy).toBeTruthy();
    expect(out.newCycleBuy.isAfterFirst100Hold).toBe(true);
    const hp = (out.newCycleBuy.picks || []).find(x => x.name === '九阳股份');
    expect(hp).toBeTruthy();
    expect(hp.buyActionTag).toBe(AFTER_FIRST100_HOLD_TAG);
    expect(hp.afterFirst100Hold).toBe(true);
    expect(p1.buyActionTag).toBe(AFTER_FIRST100_GRAY_TAG);
    expect(p1.noBuyRowGray).toBe(true);
    expect(p2.buyActionTag).toBe('分歧日不买');
    expect(p2.noBuyRowGray).toBe(true);
  });

  it('★ 第41条：昨日买点名单读档中 ⇒ pending，不冻结「空仓」结论', () => {
    const out = { blocks: [], buy: {}, buyNames: new Set(), notes: [], pickCount: 0 };
    const res = _applyAfterFirst100Cash(out, {
      counts: { today: 209, prev: 103, prev2: 60, prev3: 51 },
      prevBuyNames: null,
      prevBuyNamesReady: false
    });
    expect(res.hit).toBe(true);
    expect(res.pending).toBe(true);
    expect(out.cashAlert.show).toBe(true);
    expect(out.cashAlert.headline).toContain('正在读取昨日龙');
  });

  /**
   * ★★ [RULE41-SET 2026-12-07 用户报障「8-12 还是灰色、还是说读不到」]
   * 决策层 `_prevBuyNames()` 给的名单是 **Set**；原来只认 `Array.isArray` ⇒ Set 被当成「未知」，
   * 8-12 永远显示「昨日买点名单读不到（存档不可用）」⇒ 空仓。Set 必须与 Array 等价。
   */
  it('★ 第41条：名单是 Set（决策层口径）也必须当成已知，⛔ 不许判「读不到」', () => {
    const p1 = pick('秦安股份', '新周期');
    const out = {
      blocks: [], buy: {}, buyNames: new Set(), notes: [], pickCount: 0,
      newCycleBuy: { topic: '新周期', picks: [p1] }
    };
    const res = _applyAfterFirst100Cash(out, {
      counts: { today: 209, prev: 123, prev2: 78, prev3: 68 },
      prevBuyNames: new Set(['哈药股份', '百花医药']),
      prevBuyNamesReady: true
    }, [{ topic: '医药', stocks: [{ stock: '哈药股份', code: '600664' }, { stock: '百花医药', code: '600721' }] }], {});
    expect(res.hit).toBe(true);
    expect(res.holdNames).toEqual(['哈药股份', '百花医药']);
    expect(out.cashAlert.show).toBe(false);
    expect(out.pickCount).toBe(2);
    expect(out.newCycleBuy.isAfterFirst100Hold).toBe(true);
    expect(out.newCycleBuy.picks.map(x => x.name)).toEqual(['哈药股份', '百花医药']);
  });
});

// ── 第40条 · 伪破百日（2026-12-07 用户口径）─────────────────────────────────────────────
describe('第40条 · 伪破百日（破百当天一字不足 2 只 ⇒ 完全空仓）', function() {
  function mkOut() {
    const p1 = pick('兴业科技', '竞价买');
    const p2 = pick('旭光电子', '尾盘买');
    return {
      blocks: [{ block: { topic: '半导体' }, picks: [p1, p2], notes: [] }],
      buy: { heavy: null, candidates: [], newDragonLife: { picks: [pick('续命票')] } },
      newDragonLife: { picks: [pick('续命票')] },
      newCycleBuy: null,
      newCycle: null,
      abnormal: { show: true },
      cashAlert: { show: true },
      buyNames: new Set(['兴业科技', '旭光电子', '续命票']),
      notes: [],
      pickCount: 2
    };
  }

  it('★ 06-29：题材「半导体」成员 38 只、竞价一字只有 1 只 ⇒ 判伪破百，当天完全空仓', function() {
    const members = [];
    for (let i = 0; i < 38; i++) members.push(mem('S' + i, { code: '6000' + (10 + i) }));
    const list = [topicBlock('半导体', 1, members, 1)];   // 一字 1 只 ＜ 2
    const out = mkOut();
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 140, prevCount: 84 },
      streakByName: new Map(),
      range20Rank: new Map([['S0', { rank: 1, pct: 30 }]])
    }, list, { dragonMap: new Map() });

    expect(res.hit).toBe(true);
    expect(res.fakeBreach).toBe(true);
    // 顶部标语
    expect(out.cashAlert.show).toBe(true);
    expect(out.cashAlert.kind).toBe('fakeBreach');
    expect(out.cashAlert.headline).toBe(FAKE_BREACH_CASH_HEADLINE);
    expect(out.cashAlert.detail).toContain('半导体');
    expect(out.cashAlert.detail).toContain('只有 1 只');
    // 一只不留：所有通道（含续命）清空
    expect(out.newCycleBuy).toBeNull();
    expect(out.newDragonLife).toBeNull();
    expect(out.buyNames.size).toBe(0);
    expect(out.pickCount).toBe(0);
    // 行全部灰化 + 标签
    out.blocks[0].picks.forEach(function(p) {
      expect(p.buyActionTag).toBe(FAKE_BREACH_GRAY_TAG);
      expect(p.noBuyRowGray).toBe(true);
      expect(p.fakeBreachGray).toBe(true);
      expect(p.position).toBe('');
      expect(p.holdTag).toBe('');
      expect(p.actionNote).toContain('伪破百');
    });
    // 事实留痕（存档 + 次日 41 + D+2 窗口判定都读它）
    expect(out.newCycle.fakeBreach).toBe(true);
    expect(out.newCycle.hit).toBe(true);
    expect(out.newCycle.yiziCount).toBe(1);
    expect(out.newCycle.picks).toEqual([]);
    expect(out.newCycle.calc.join(' ')).toContain('伪破百日');
    expect(out.notes.join(' ')).toContain('伪破百');
  });

  it('一字 = 2 只 ⇒ 不是伪破百，照常选票（同一份夹具，只改一字数）', function() {
    const members = [mem('甲'), mem('乙'), mem('丙'), mem('丁'), mem('戊')];
    const list = [topicBlock('半导体', 1, members, 2)];
    const out = mkOut();
    const res = _applyNewCycleFirst100(out, {
      counts: { todayCount: 140, prevCount: 84 },
      streakByName: new Map([['丙', { streak: 3 }]]),
      range20Rank: new Map([['甲', { rank: 1, pct: 40 }], ['丙', { rank: 2, pct: 35 }]])
    }, list, { dragonMap: new Map() });
    expect(res.fakeBreach).toBe(false);
    expect(out.newCycle.fakeBreach).toBe(false);
    expect(out.newCycle.picks.map(function(p) { return p.name; })).toEqual(['甲', '丙']);
    expect(out.cashAlert.show).toBe(false);
  });

  it('伪破百标签必须并入 NO_BUY_ACTION_TAGS（⛔ 不许算进「选股 N 只」）', function() {
    expect(NO_BUY_ACTION_TAGS.indexOf(FAKE_BREACH_GRAY_TAG) >= 0).toBe(true);
  });

  it('★ 第41条：昨日是伪破百 ⇒ 第41条不启动、今天继续空仓（不是「读不到」）', function() {
    const out = {
      blocks: [{ topic: '半导体', picks: [pick('兴业科技')], notes: [] }],
      buy: {}, buyNames: new Set(['兴业科技']), notes: [], pickCount: 1,
      abnormal: { show: true }, cashAlert: { show: false }
    };
    const res = _applyAfterFirst100Cash(out, {
      counts: { today: 209, prev: 140, prev2: 84, prev3: 60 },
      prevBuyNames: [],
      prevBuyNamesReady: true,
      prevFakeBreach: true
    });
    expect(res.hit).toBe(true);
    expect(res.fakeBreach).toBe(true);
    expect(out.cashAlert.show).toBe(true);
    expect(out.cashAlert.headline).toBe(AFTER_FAKE_BREACH_CASH_HEADLINE);
    expect(out.cashAlert.detail).toContain('第41条不启动');
    expect(out.buyNames.size).toBe(0);
    expect(out.pickCount).toBe(0);
    expect(out.newCycleBuy).toBeNull();
  });

  it('★ 第41条：昨日存档是上一版规则算的 ⇒ 占位、不定稿、不拿它定结论（6-30 报障）', function() {
    const out = {
      blocks: [{ topic: '半导体', picks: [pick('兴业科技')], notes: [] }],
      buy: {}, buyNames: new Set(['兴业科技']), notes: [], pickCount: 1,
      abnormal: { show: true }, cashAlert: { show: false }
    };
    const res = _applyAfterFirst100Cash(out, {
      counts: { today: 209, prev: 140, prev2: 84, prev3: 60 },
      prevBuyNames: ['兴业科技', '旭光电子'],   // 旧存档里还留着按旧规则选的票
      prevBuyNamesReady: true,
      prevStale: true
    });
    expect(res.hit).toBe(true);
    expect(res.pending).toBe(true);            // ★ 不定稿 ⇒ 不会把错结论冻进 6-30 的存档
    expect(out.cashAlert.show).toBe(true);
    expect(out.cashAlert.headline).toContain('昨日存档待按新规则重算');
    expect(out.cashAlert.detail).toContain('打开一次');
    expect(out.buyNames.size).toBe(0);
    expect(out.pickCount).toBe(0);
    // ⛔ 绝不能把旧存档里的两只票当成「昨日龙」持有
    expect(out.afterFirst100.holdNames).toEqual(['兴业科技', '旭光电子']);   // 事实留痕（但没被采用）
    expect(out.newCycleBuy).toBeNull();
  });

  it('★ 第42/43条：窗口起点 D 是伪破百 ⇒ 不启动、回旧规则（旧买点一行不动）', function() {
    const p = pick('旧规则票');
    const out = { blocks: [{ topic: '老题材', picks: [p], notes: [] }], buy: {}, buyNames: new Set(['旧规则票']), notes: [], cashAlert: { show: true } };
    const before = JSON.stringify(out.blocks[0].picks);
    const res = _applyNewCycleContinue(out, {
      phase: { ok: true, phase: 'continue', dayIndex: 2, firstDay: '2026-06-29', todayCount: 130 },
      streakByName: new Map(), range20Rank: new Map(), windowFake: true
    }, [topicBlock('半导体', 1, [mem('甲'), mem('乙'), mem('丙'), mem('丁')])], {});
    expect(res.picks).toEqual([]);
    expect(res.ruleNo).toBeNull();
    expect(res.note).toContain('不启动');
    expect(JSON.stringify(out.blocks[0].picks)).toBe(before);
    expect(out.buyNames.has('旧规则票')).toBe(true);
    expect(out.notes.join(' ')).toContain('不启动');
  });
});
