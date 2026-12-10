import { describe, it, expect } from 'vitest';
import {
  buildNewDragonLifeBlock,
  applyNewDragonLifeSellNote,
  applyNewDragonLifeOverlay,
  NEW_DRAGON_LIFE_NOTE
} from './new-dragon-life.js';
import { NEW_DRAGON_LIFE_TAG, NEW_DRAGON_LIFE_RULE_NO } from './tvrb-constants.js';
import { buildTopicVolRatioPlan } from './topic-vol-ratio-rules.js';

/** 今日题材清单样本（成员行与真实 collectDecisionTopics 同形的最小集） */
function _list(topic, members) {
  return [{ topic: topic, members: members }];
}

function _dm(entries) {
  const m = new Map();
  entries.forEach(function (e) { m.set(e.name, e); });
  return m;
}

describe('第三十七条【新龙续命】buildNewDragonLifeBlock', function () {
  it('非空仓提醒日 ⇒ 整块不出现（零副作用）', function () {
    const r = buildNewDragonLifeBlock({
      cashAlertShow: false,
      prevBuyNames: ['国芳集团'],
      buyDragonMap: _dm([{ name: '国芳集团', rank: 1 }]),
      list: _list('零售', [{ name: '国芳集团', pct: 9.99 }])
    });
    expect(r.block).toBeNull();
    expect(r.reason).toBe('no-cash-alert');
  });

  it('上一交易日买点侧存档未读到 ⇒ 判不出（no-prev，⛔ 不当成「昨天没买」）', function () {
    const r = buildNewDragonLifeBlock({
      cashAlertShow: true,
      prevBuyNames: null,
      buyDragonMap: _dm([{ name: '国芳集团', rank: 1 }]),
      list: _list('零售', [{ name: '国芳集团', pct: 9.99 }])
    });
    expect(r.block).toBeNull();
    expect(r.reason).toBe('no-prev');
  });

  it('命中：昨日买过 + 今日仍是龙一 ⇒ 出票并打【新龙续命】标签', function () {
    const r = buildNewDragonLifeBlock({
      cashAlertShow: true,
      prevBuyNames: ['国芳集团'],
      buyDragonMap: _dm([{ name: '国芳集团', rank: 1, pct: 9.99 }]),
      list: _list('零售', [{ name: '国芳集团', pct: 9.99, code: '601086' }]),
      date: '2026-09-07'
    });
    expect(r.reason).toBe('hit');
    expect(r.block.picks).toHaveLength(1);
    expect(r.block.picks[0].name).toBe('国芳集团');
    expect(r.block.picks[0].buyActionTag).toBe(NEW_DRAGON_LIFE_TAG);
    expect(r.block.picks[0].dragonRank).toBe(1);
    expect(r.block.picks[0].actionNote).toContain(NEW_DRAGON_LIFE_TAG);
    expect(r.block.ruleNo).toBe(NEW_DRAGON_LIFE_RULE_NO);
    expect(r.block.notes.join('')).toContain(NEW_DRAGON_LIFE_NOTE);
  });

  it('今日不是龙一 ⇒ 不续命', function () {
    const r = buildNewDragonLifeBlock({
      cashAlertShow: true,
      prevBuyNames: ['国芳集团'],
      buyDragonMap: _dm([{ name: '国芳集团', rank: 2 }]),
      list: _list('零售', [{ name: '国芳集团', pct: 3.2 }])
    });
    expect(r.block).toBeNull();
    expect(r.reason).toBe('no-hit');
  });

  it('连续停牌 ⇒ 不选（停牌不选）', function () {
    const r = buildNewDragonLifeBlock({
      cashAlertShow: true,
      prevBuyNames: ['国芳集团'],
      buyDragonMap: _dm([{ name: '国芳集团', rank: 1 }]),
      list: _list('零售', [{ name: '国芳集团', pct: 9.99 }]),
      skipBuyNames: new Set(['国芳集团'])
    });
    expect(r.block).toBeNull();
    expect(r.reason).toBe('no-hit');
  });

  it('昨日二次确认退潮的题材 ⇒ 第二十六条让路（优先级 26 > 37）', function () {
    const r = buildNewDragonLifeBlock({
      cashAlertShow: true,
      prevBuyNames: ['国芳集团'],
      buyDragonMap: _dm([{ name: '国芳集团', rank: 1 }]),
      list: _list('零售', [{ name: '国芳集团', pct: 9.99 }]),
      prevBannedTopics: ['零售']
    });
    expect(r.block).toBeNull();
    expect(r.reason).toBe('no-hit');
  });

  it('★ 竞价一字涨停 ⇒ 只持有，⛔ 不再挂「等下杀买」买入标签（2026-12-10 用户口径）', function () {
    const r = buildNewDragonLifeBlock({
      cashAlertShow: true,
      prevBuyNames: ['国芳集团'],
      buyDragonMap: _dm([{ name: '国芳集团', rank: 1 }]),
      list: _list('零售', [{ name: '国芳集团', pct: 9.99, isYizi: true }])
    });
    expect(r.block.picks).toHaveLength(1);
    expect(r.block.picks[0].waitBuyTag).toBeUndefined();
    expect(r.block.picks[0].holdOnly).toBe(true);
    expect(r.block.picks[0].actionNote).toContain('不是买入信号');
  });

  it('★ 标签文案 = 冲高就出（不是买点）', function () {
    expect(NEW_DRAGON_LIFE_TAG).toContain('冲高就出');
  });

  it('同日多票 + 昨日名单去重 ⇒ 各占一行（原版分开，票重复不要紧）', function () {
    const r = buildNewDragonLifeBlock({
      cashAlertShow: true,
      prevBuyNames: ['上海九百', '上海九百', '九阳股份'],
      buyDragonMap: _dm([
        { name: '上海九百', rank: 1 },
        { name: '九阳股份', rank: 1 }
      ]),
      list: [
        { topic: '商业百货', members: [{ name: '上海九百', pct: 5.1 }] },
        { topic: '家电', members: [{ name: '九阳股份', pct: 4.2 }] }
      ]
    });
    expect(r.block.picks.map(function (p) { return p.name; })).toEqual(['上海九百', '九阳股份']);
    expect(r.names).toEqual(['上海九百', '九阳股份']);
  });
});

describe('第三十七条【新龙续命】卖点侧说明同步（铁律 4）', function () {
  it('续命票在卖点侧补写「续命持有」说明（不覆盖更高优先级已改写的行）', function () {
    const out = {
      newDragonLife: { picks: [{ name: '国芳集团' }, { name: '上海九百' }] },
      sell: [
        { items: [
          { name: '国芳集团', actionNote: '原说明' },
          { name: '上海九百', actionNote: '', devRuleStage: 'near' },
          { name: '无关票', actionNote: '不动' }
        ] }
      ]
    };
    const n = applyNewDragonLifeSellNote(out);
    expect(n).toBe(1);
    expect(out.sell[0].items[0].actionNote).toContain(NEW_DRAGON_LIFE_TAG);
    expect(out.sell[0].items[0].actionNote).toContain('原说明');
    // 三十六已改写的行不追加（优先级 36 > 37）
    expect(out.sell[0].items[1].actionNote).toBe('');
    // 不相干的票一个字不动
    expect(out.sell[0].items[2].actionNote).toBe('不动');
  });
});

describe('第三十七条【新龙续命】计划接线（buildTopicVolRatioPlan）', function () {
  function _m(name) {
    return { name: name, isYizi: false, pct: 20, aucPct: 5, aucVolRatio: 10, aucShare: null, code: '000001' };
  }
  function _topic() {
    // 4 只 + 平均竞价量比 10（< 25）⇒ 命中第十九条【空仓提醒】；mid 档取 1 只 = 龙一
    return {
      topic: '测试题材',
      rank: 1,
      count: 4,
      yiziCount: 0,
      members: [_m('甲'), _m('乙'), _m('丙'), _m('丁')]
    };
  }
  function _dm() {
    const mp = new Map();
    mp.set('甲', { rank: 1, topic: '测试题材', pct: 20 });
    mp.set('乙', { rank: 2, topic: '测试题材', pct: 19 });
    mp.set('丙', { rank: 3, topic: '测试题材', pct: 18 });
    mp.set('丁', { rank: 4, topic: '测试题材', pct: 17 });
    return mp;
  }

  it('空仓提醒日 + 昨日买过 + 今日仍是龙一 ⇒ 挂 out.newDragonLife / out.buy.newDragonLife，并进 buyNames', function () {
    const dm = _dm();
    const plan = buildTopicVolRatioPlan([_topic()], dm, {
      prevTvrbBuyNames: new Set(['甲']),
      buyDragonMap: dm
    });
    expect(plan.cashAlert && plan.cashAlert.show).toBe(true);
    expect(plan.newDragonLife).toBeTruthy();
    expect(plan.buy.newDragonLife).toBe(plan.newDragonLife);
    expect(plan.newDragonLife.picks.map(function (p) { return p.name; })).toEqual(['甲']);
    expect(plan.buyNames.has('甲')).toBe(true);
  });

  it('调用方没接跨日输入（undefined）⇒ 第三条静默不参与，不改动原有 notes / 结论', function () {
    const dm = _dm();
    const plan = buildTopicVolRatioPlan([_topic()], dm, { buyDragonMap: dm });
    expect(plan.newDragonLife).toBeNull();
    expect(plan.buy.newDragonLife).toBeNull();
    expect(plan.notes.join('')).not.toContain('新龙续命');
  });

  it('接入但上一日存档未读到（null）⇒ 判不出，写说明但不乱选', function () {
    const dm = _dm();
    const plan = buildTopicVolRatioPlan([_topic()], dm, {
      prevTvrbBuyNames: null,
      buyDragonMap: dm
    });
    expect(plan.newDragonLife).toBeNull();
    expect(plan.notes.join('')).toContain('新龙续命');
  });
});

describe('第三十七条 · 显示层叠加（历史存档 → 只持有 · 冲高就出）', function () {
  it('4-15 华远控股：旧标签 + 「等下杀买」被改写，说明写清「不是买入信号」', function () {
    const archive = {
      newDragonLife: {
        topic: '新龙续命 · 买点',
        picks: [{
          name: '华远控股', code: '600743',
          buyActionTag: '新龙续命', buyActionTone: 'newlife',
          auctionYiziTag: '竞价一字涨停 · 等下杀买',
          actionNote: '【第37条 · 新龙续命】昨日已在买点侧买入……（昨日买点侧 = 竞价买）'
        }]
      },
      buy: {}
    };
    const seen = applyNewDragonLifeOverlay(archive);
    const p = seen.newDragonLife.picks[0];
    expect(p.buyActionTag).toBe(NEW_DRAGON_LIFE_TAG);
    expect(p.buyActionTone).toBe('newlifehold');
    expect(p.auctionYiziTag).toBe('');
    expect(p.holdOnly).toBe(true);
    expect(p.actionNote).toContain('不是买入信号');
    expect(p.actionNote).toContain('（昨日买点侧 = 竞价买）');
    // 存档原样（⛔ 不改写）
    expect(archive.newDragonLife.picks[0].buyActionTag).toBe('新龙续命');
  });

  it('没有第三十七条 ⇒ 原样返回（同一个引用）', function () {
    const plan = { blocks: [] };
    expect(applyNewDragonLifeOverlay(plan)).toBe(plan);
  });
});

describe('第三十七条 · 续命只续一天（2026-12-11 用户口径）', function () {
  it('昨日已续命的票 ⇒ 今天不再续命（摘掉 + 记 ended + 写说明）', function () {
    const r = buildNewDragonLifeBlock({
      cashAlertShow: true,
      prevBuyNames: ['上海九百', '凯众股份'],
      prevLifeNames: ['上海九百'],
      buyDragonMap: _dm([{ name: '上海九百', rank: 1 }, { name: '凯众股份', rank: 1 }]),
      list: _list('商业百货', [{ name: '上海九百', pct: 9.99 }, { name: '凯众股份', pct: 5 }]),
      date: '2026-10-29'
    });
    expect(r.names).toEqual(['凯众股份']);
    expect(r.ended).toEqual(['上海九百']);
    expect(r.block.notes.join('')).toContain('续命只续一天');
    expect(r.block.notes.join('')).toContain('上海九百');
  });

  it('全部都是昨日续命票 ⇒ 今天整块不出现，但 ended 仍要带出去给卖点侧', function () {
    const r = buildNewDragonLifeBlock({
      cashAlertShow: true,
      prevBuyNames: ['上海九百'],
      prevLifeNames: ['上海九百'],
      buyDragonMap: _dm([{ name: '上海九百', rank: 1 }]),
      list: _list('商业百货', [{ name: '上海九百', pct: 9.99 }]),
      date: '2026-10-29'
    });
    expect(r.block).toBeNull();
    expect(r.reason).toBe('no-hit');
    expect(r.ended).toEqual(['上海九百']);
  });

  it('调用方没接 prevLifeNames（undefined）⇒ 保持原行为，不施加限制', function () {
    const r = buildNewDragonLifeBlock({
      cashAlertShow: true,
      prevBuyNames: ['上海九百'],
      buyDragonMap: _dm([{ name: '上海九百', rank: 1 }]),
      list: _list('商业百货', [{ name: '上海九百', pct: 9.99 }])
    });
    expect(r.names).toEqual(['上海九百']);
    expect(r.ended).toEqual([]);
  });

  it('计划接线：prevTvrbLifeNames 命中 ⇒ 不出续命块，out.newDragonLifeEnded 带票名', function () {
    const m = { name: '甲', isYizi: false, pct: 20, aucPct: 5, aucVolRatio: 10, aucShare: null, code: '000001' };
    const topic = { topic: '测试题材', rank: 1, count: 4, yiziCount: 0, members: [m,
      { ...m, name: '乙' }, { ...m, name: '丙' }, { ...m, name: '丁' }] };
    const dm = new Map([
      ['甲', { rank: 1, topic: '测试题材', pct: 20 }],
      ['乙', { rank: 2, topic: '测试题材', pct: 19 }],
      ['丙', { rank: 3, topic: '测试题材', pct: 18 }],
      ['丁', { rank: 4, topic: '测试题材', pct: 17 }]
    ]);
    const plan = buildTopicVolRatioPlan([topic], dm, {
      prevTvrbBuyNames: new Set(['甲']),
      prevTvrbLifeNames: ['甲'],
      buyDragonMap: dm
    });
    expect(plan.newDragonLife).toBeNull();
    expect(plan.newDragonLifeEnded).toEqual(['甲']);
    expect(plan.notes.join('')).toContain('续命只续一天');
  });

  it('显示层叠加：10-29 存档里连挂第二天的上海九百被摘掉，卖点侧改【续命结束 · 不再持有】', function () {
    const archive = {
      newDragonLife: {
        picks: [{ name: '上海九百', buyActionTag: '新龙续命 · 冲高就出', sellActionTag: '持有' }],
        notes: []
      },
      buy: {},
      sell: [{ items: [{ name: '上海九百', sellActionTag: '持有', holdTag: '持有', actionNote: '原说明' }] }]
    };
    const seen = applyNewDragonLifeOverlay(archive, { prevLifeNames: ['上海九百'] });
    expect(seen.newDragonLife).toBeNull();
    expect(seen.newDragonLifeEnded).toEqual(['上海九百']);
    expect(seen.sell[0].items[0].sellActionTag).toBe('续命结束 · 不再持有');
    expect(seen.sell[0].items[0].holdTag).toBe('');
    expect(seen.sell[0].items[0].actionNote).toContain('续命只续一天');
    // ⛔ 存档原样
    expect(archive.sell[0].items[0].sellActionTag).toBe('持有');
  });

  it('卖点侧：规则层 newDragonLifeEnded 命中 ⇒ 该行不再标【持有】', function () {
    const out = {
      newDragonLife: null,
      newDragonLifeEnded: ['上海九百'],
      sell: [{ items: [{ name: '上海九百', sellActionTag: '持有', holdTag: '持有' }] }]
    };
    const n = applyNewDragonLifeSellNote(out);
    expect(n).toBe(1);
    expect(out.sell[0].items[0].sellActionTag).toBe('续命结束 · 不再持有');
    expect(out.sell[0].items[0].holdTag).toBe('');
  });
});
