// 第42 / 43条 · 新周期延续（2026-12-03 用户口径）
//   D    = 首日破百（第40条）
//   D+1  = 次日全场空仓（第41条）
//   D+2  = 第42条：数量最多题材里「20日涨幅竞价口径最靠前（题材总龙）」+「连板最高」
//   D+3… = 第43条：同一方法，直到某天看板数量 < 80 恢复旧规则
//   两只相同 ⇒ 只买 1 只。

import { describe, it, expect } from 'vitest';
import { resolveNewCyclePhase, pickNewCycleContinue } from './new-cycle-continue.js';
import { _applyNewCycleContinue } from './tvrb-blocks.js';
import { NEW_CYCLE_CONTINUE_GRAY_TAG, NO_BUY_ACTION_TAGS } from './tvrb-constants.js';
import { AUCTION_YIZI_WAIT_TAG } from './auction-yizi-tag.js';

const DAYS = {
  '2026-11-26': 51, '2026-11-27': 60, '2026-11-30': 103,
  '2026-12-01': 184, '2026-12-02': 180, '2026-12-03': 120
};

describe('第42/43条 · 窗口阶段 resolveNewCyclePhase', function() {
  const map = new Map(Object.keys(DAYS).map(function(k) { return [k, DAYS[k]]; }));

  it('11-30 = 首日破百 ⇒ trigger（第40条）', function() {
    const r = resolveNewCyclePhase(map, '2026-11-30');
    expect(r.ok).toBe(true);
    expect(r.phase).toBe('trigger');
    expect(r.firstDay).toBe('2026-11-30');
  });

  it('12-01 = 次日 ⇒ cash（第41条）', function() {
    const r = resolveNewCyclePhase(map, '2026-12-01');
    expect(r.phase).toBe('cash');
    expect(r.dayIndex).toBe(1);
  });

  it('12-02 = D+2 ⇒ continue（第42条）', function() {
    const r = resolveNewCyclePhase(map, '2026-12-02');
    expect(r.phase).toBe('continue');
    expect(r.dayIndex).toBe(2);
    expect(r.firstDay).toBe('2026-11-30');
  });

  it('12-03 = D+3 且数量 120 ≥ 80 ⇒ continue（第43条）', function() {
    const r = resolveNewCyclePhase(map, '2026-12-03');
    expect(r.phase).toBe('continue');
    expect(r.dayIndex).toBe(3);
  });

  it('窗口内某天 < 80 ⇒ 立即恢复旧规则（none）', function() {
    const m = new Map(map);
    m.set('2026-12-03', 75);
    const r = resolveNewCyclePhase(m, '2026-12-03');
    expect(r.phase).toBe('none');
  });

  it('今天计数没到 ⇒ ok:false（⛔ 不拿昨天顶替）', function() {
    const r = resolveNewCyclePhase(map, '2026-12-04');
    expect(r.ok).toBe(false);
    expect(r.note).toContain('未到');
  });

  it('窗口结束后再次破百 ⇒ 以最近一次首日破百为准', function() {
    const m = new Map([
      ['2026-11-27', 60], ['2026-11-30', 103], ['2026-12-01', 184],
      ['2026-12-02', 70], ['2026-12-03', 70], ['2026-12-04', 120], ['2026-12-05', 150]
    ]);
    const r = resolveNewCyclePhase(m, '2026-12-05');
    expect(r.phase).toBe('cash');
    expect(r.firstDay).toBe('2026-12-04');
  });

  // ★ [NEW-CYCLE-RELAX 2026-12-07] 首日破百不再要求前两日 < 80：
  //   前一交易日 < 100 且当天 > 100 即可；回落后再破百 ⇒ 新首日。
  it('06-22 首次破百（89 → 110）⇒ trigger', function() {
    const m = new Map([['2026-06-19', 84], ['2026-06-22', 110]]);
    const r = resolveNewCyclePhase(m, '2026-06-22');
    expect(r.phase).toBe('trigger');
    expect(r.firstDay).toBe('2026-06-22');
  });

  it('06-29 回落再破百（06-26 84 → 06-29 137）⇒ 以 06-29 为新首日', function() {
    const m = new Map([
      ['2026-06-22', 110], ['2026-06-23', 95], ['2026-06-26', 84], ['2026-06-29', 137]
    ]);
    const r = resolveNewCyclePhase(m, '2026-06-29');
    expect(r.phase).toBe('trigger');
    expect(r.firstDay).toBe('2026-06-29');
  });

  it('08-11 首日破百（08-10 78 → 08-11 123）⇒ trigger', function() {
    const m = new Map([['2026-08-10', 78], ['2026-08-11', 123]]);
    const r = resolveNewCyclePhase(m, '2026-08-11');
    expect(r.phase).toBe('trigger');
    expect(r.firstDay).toBe('2026-08-11');
  });

  it('08-13 回落再破百（08-12 87 → 08-13 107）⇒ 以 08-13 为新首日', function() {
    const m = new Map([
      ['2026-08-11', 123], ['2026-08-12', 87], ['2026-08-13', 107]
    ]);
    const r = resolveNewCyclePhase(m, '2026-08-13');
    expect(r.phase).toBe('trigger');
    expect(r.firstDay).toBe('2026-08-13');
  });
});

describe('第42/43条 · 选票 pickNewCycleContinue', function() {
  const members = [
    { name: '盛剑科技', code: '603988' },
    { name: '先导基电', code: '600641' },
    { name: '克来机电', code: '603960' },
    { name: '一字票', code: '600001', isYizi: true },
    { name: '创业板票', code: '300001' }
  ];
  const opts = {
    members: members,
    streakOf: function(n) {
      if (n === '先导基电') return 3;
      if (n === '克来机电') return 2;
      return 0;
    },
    rank20Of: function(n) {
      const m = { '盛剑科技': { pct: 101.21, rank: 4 }, '先导基电': { pct: 35.08, rank: 46 },
        '克来机电': { pct: 35.84, rank: 45 }, '一字票': { pct: 12.5, rank: 60 }, '创业板票': { pct: 150, rank: 2 } };
      return m[n] || null;
    },
    pctOf: function(n) { return { pct: 10, basis: 'auction' }; },
    mainBoardOf: function(code) { return code.indexOf('300') !== 0; }
  };

  it('12-02 口径：总龙=盛剑科技（20日第4）+ 连板最高=先导基电（3板）', function() {
    const r = pickNewCycleContinue(opts);
    expect(r.ok).toBe(true);
    expect(r.dragon.name).toBe('盛剑科技');
    expect(r.streakTop.name).toBe('先导基电');
    expect(r.picks.map(function(x) { return x.name; })).toEqual(['盛剑科技', '先导基电']);
  });

  it('总龙同时也是连板最高 ⇒ 只买 1 只', function() {
    const r = pickNewCycleContinue(Object.assign({}, opts, {
      streakOf: function(n) { return n === '盛剑科技' ? 4 : 0; }
    }));
    expect(r.picks.map(function(x) { return x.name; })).toEqual(['盛剑科技']);
  });

  it('没有连板票 ⇒ 只买总龙 1 只', function() {
    const r = pickNewCycleContinue(Object.assign({}, opts, {
      streakOf: function() { return 0; }
    }));
    expect(r.picks.map(function(x) { return x.name; })).toEqual(['盛剑科技']);
    expect(r.note).toContain('只买总龙');
  });

  it('竞价一字【照选】、非主板不参与（一字只打标签，不排除）', function() {
    // ★ [YIZI-KEEP 2026-12-03 用户口径] 一字不再排除：一字票名次最靠前 ⇒ 照当选为总龙
    const r = pickNewCycleContinue(Object.assign({}, opts, {
      rank20Of: function(n) {
        if (n === '一字票') return { pct: 200, rank: 1 };
        return opts.rank20Of(n);
      }
    }));
    expect(r.dragon.name).toBe('一字票');
    expect(r.dragon.isYizi).toBe(true);
    expect(r.picks.map(function(x) { return x.name; })).toContain('一字票');
    expect(r.picks.map(function(x) { return x.name; })).not.toContain('创业板票');
  });

  it('20日名次判不出 ⇒ ok:false（当天不接管）', function() {
    const r = pickNewCycleContinue(Object.assign({}, opts, { rank20Of: function() { return null; } }));
    expect(r.ok).toBe(false);
    expect(r.note).toContain('判不出');
  });

  it('连板并列 ⇒ 20日名次更靠前优先', function() {
    const r = pickNewCycleContinue(Object.assign({}, opts, {
      streakOf: function(n) { return (n === '先导基电' || n === '克来机电') ? 3 : 0; }
    }));
    expect(r.streakTop.name).toBe('克来机电'); // rank 45 < 46
  });
});

describe('第42/43条 · 接管与灰化', function() {
  function buildOut() {
    return {
      blocks: [{ topic: '半导体', picks: [{ name: '旧票', buyActionTag: '竞价买', position: '0.1' }], notes: [] }],
      buy: { heavy: null, candidates: [] },
      newDragonLife: { picks: [{ name: '续命票', buyActionTag: '竞价买', position: '0.1' }] },
      newCycleBuy: null,
      abnormal: { show: true },
      cashAlert: { show: true },
      buyNames: new Set(['旧票', '续命票']),
      notes: []
    };
  }
  const phase = { ok: true, phase: 'continue', dayIndex: 2, firstDay: '2026-11-30', todayCount: 180 };
  const list = [{ topic: '半导体', count: 53, rank: 1, members: [{ name: '盛剑科技', code: '603988' }, { name: '先导基电', code: '600641' }] }];
  const opts = {
    phase: phase,
    streakByName: new Map([['先导基电', { streak: 3 }], ['盛剑科技', { streak: 0 }]]),
    pctMap: new Map([['盛剑科技', { pct: 70.74 }], ['先导基电', { pct: 18.42 }]]),
    range20Rank: new Map([['盛剑科技', { pct: 101.21, rank: 4 }], ['先导基电', { pct: 35.08, rank: 46 }]])
  };

  it('12-02：独立块 = 总龙 + 连板最高；其它行灰化；续命保留', function() {
    const out = buildOut();
    const r = _applyNewCycleContinue(out, opts, list, {});
    expect(r.phase).toBe('continue');
    expect(r.ruleNo).toBe(42);
    expect(out.newCycleBuy.block.topic).toContain('第42条');
    expect(out.newCycleBuy.title).toContain('第42条');
    expect(out.newCycleBuy.picks.map(function(p) { return p.name; })).toEqual(['盛剑科技', '先导基电']);
    expect(out.blocks[0].picks[0].buyActionTag).toBe(NEW_CYCLE_CONTINUE_GRAY_TAG);
    expect(out.blocks[0].picks[0].noBuyRowGray).toBe(true);
    expect(out.blocks[0].newCycleGray).toBe(true);
    expect(out.newDragonLife.picks[0].name).toBe('续命票');
    expect(Array.from(out.buyNames).sort()).toEqual(['先导基电', '盛剑科技', '续命票'].sort());
    expect(out.notes.join(' ')).toContain('新周期延续');
  });

  it('竞价一字照选：选中后照常买，并挂「竞价一字涨停 · 等下杀买」标签', function() {
    const out = buildOut();
    const list2 = [{ topic: '半导体', count: 53, rank: 1, members: [
      { name: '盛剑科技', code: '603988', isYizi: true },
      { name: '先导基电', code: '600641' }
    ] }];
    const r = _applyNewCycleContinue(out, Object.assign({}, opts, {
      streakByName: new Map([['先导基电', { streak: 3 }]]),
      range20Rank: new Map([
        ['盛剑科技', { pct: 101.21, rank: 4 }],
        ['先导基电', { pct: 35.08, rank: 46 }]
      ])
    }), list2, {});
    expect(r.picks.map(function(p) { return p.name; })).toContain('盛剑科技');
    const yz = out.newCycleBuy.picks.filter(function(p) { return p.name === '盛剑科技'; })[0];
    expect(yz.auctionYiziTag).toBe(AUCTION_YIZI_WAIT_TAG);
  });

  it('题材数量按「题材 toggle 统计条」同源：核心大类 电子/通信/算力 70，而不是细分 半导体 53', function() {
    const out = buildOut();
    // 细分题材块（旧口径会选中的那份）：半导体 53
    const list2 = [
      { topic: '半导体', count: 53, rank: 1, members: [
        { name: '盛剑科技', code: '603988' }, { name: '先导基电', code: '600641' },
        { name: '华胜天成', code: '600410' }] },
      { topic: '通信', count: 11, rank: 2, members: [{ name: '证通电子', code: '002197' }] }
    ];
    // toggle 统计条的核心大类分组：电子/通信/算力 = 70 只（成员可跨多个细分题材块）
    const topicGroups = [
      { topic: '半导体', count: 53, order: 1, members: ['盛剑科技', '先导基电', '华胜天成'] },
      { topic: '电子/通信/算力', count: 70, order: 0, members: ['盛剑科技', '先导基电', '华胜天成', '证通电子'] }
    ];
    const r = _applyNewCycleContinue(out, Object.assign({}, opts, {
      topicGroups: topicGroups,
      streakByName: new Map([['证通电子', { streak: 5 }], ['先导基电', { streak: 3 }]]),
      range20Rank: new Map([
        ['华胜天成', { pct: 115.15, rank: 2 }],
        ['盛剑科技', { pct: 101.21, rank: 4 }],
        ['证通电子', { pct: 70.09, rank: 14 }],
        ['先导基电', { pct: 35.08, rank: 46 }]
      ])
    }), list2, {});
    expect(r.topic).toBe('电子/通信/算力');
    expect(r.count).toBe(70);
    // 总龙 = 华胜天成（20日第2）；连板最高 = 证通电子（5板）
    expect(out.newCycleBuy.picks.map(function(p) { return p.name; })).toEqual(['华胜天成', '证通电子']);
  });

  it('D+3 用第43条编号', function() {
    const out = buildOut();
    const r = _applyNewCycleContinue(out, Object.assign({}, opts, {
      phase: Object.assign({}, phase, { dayIndex: 3 })
    }), list, {});
    expect(r.ruleNo).toBe(43);
    expect(out.newCycleBuy.title).toContain('第43条');
  });

  it('phase=trigger / cash / none ⇒ 整节零行为', function() {
    ['trigger', 'cash', 'none'].forEach(function(p) {
      const out = buildOut();
      _applyNewCycleContinue(out, Object.assign({}, opts, {
        phase: Object.assign({}, phase, { phase: p })
      }), list, {});
      expect(out.newCycleBuy).toBeNull();
      expect(out.blocks[0].picks[0].buyActionTag).toBe('竞价买');
    });
  });

  it('phase.ok=false（今天计数未到）⇒ 不接管，仅留痕', function() {
    const out = buildOut();
    const r = _applyNewCycleContinue(out, { phase: { ok: false, phase: 'none', note: '今天计数未到' } }, list, {});
    expect(r.ok).toBe(false);
    expect(out.newCycleBuy).toBeNull();
    expect(out.notes.join(' ')).toContain('今天计数未到');
  });

  it('灰化标签必须并入 NO_BUY_ACTION_TAGS', function() {
    expect(NO_BUY_ACTION_TAGS.indexOf(NEW_CYCLE_CONTINUE_GRAY_TAG) >= 0).toBe(true);
  });
});
