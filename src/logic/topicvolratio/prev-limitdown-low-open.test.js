// prev-limitdown-low-open.test.js — 第四十四条【前两个交易日跌停 + 今天竞价 ≤ −8% ⇒ 不买】的单测
//
// 覆盖四层：
//   ① 纯判定 `judgePrevLimitDownLowOpen`（含边界 / 判不出 / 板块幅度）；
//   ② 收口 `_applyPrevLimitDownLowOpenNoBuy`（标签 / 灰化旗子 / 说明 / buyNames / 不覆盖已有的「不买」）；
//   ③ 买点侧 + 卖点侧【同源】（铁律 4：买点说不买，卖点那句必须讲同一件事）；
//   ④ 动态锁：新标签必须在 `NO_BUY_ACTION_TAGS` 里（否则「选股 N 只」会虚高）。
//
// ⚠️ 真实 golden case（历史回放得到的 5 条命中里的两条）：
//   · 02-12 横店影视：02-11 收盘 −10.01%、02-12 竞价 −10.01% ⇒ 命中；
//   · 08-21 一鸣食品：08-20 收盘 −9.99%、08-21 竞价 −9.96% ⇒ 命中。
//   反例（同族但【不应该】被本条拦）：
//   · 05-22 京能电力：前一交易日跌停，但今天竞价只有 −3.18%（温和低开）⇒ 不命中（这一类胜率最高，用户明确保留）。

import { describe, it, expect } from 'vitest';
import {
  judgePrevLimitDownLowOpen,
  prevLimitDownLowOpenNote,
  prevLimitDownLowOpenSellNote,
  PREV_LIMITDOWN_LOW_OPEN_MAX,
  PREV_LD_STATUS_HIT,
  PREV_LD_STATUS_NO_LIMITDOWN,
  PREV_LD_STATUS_PREV_UNKNOWN,
  PREV_LD_STATUS_AUC_NOT_LOW,
  PREV_LD_STATUS_AUC_UNKNOWN
} from './prev-limitdown-low-open.js';
import { NO_BUY_ACTION_TAGS, PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG } from './tvrb-constants.js';
import { _isBuyablePick } from './tvrb-utils.js';
import { _applyPrevLimitDownLowOpenNoBuy } from './tvrb-blocks.js';

// ── 夹具：造一份「买点侧计划 + 逐日收盘涨幅取值器」────────────────────────────
function makeOut(picks, extra) {
  const block = Object.assign({ topic: '测试题材', picks: picks }, extra || {});
  return {
    blocks: [block],
    buy: { heavy: Object.assign({}, block, { picks: picks.slice() }) },
    notes: [],
    buyNames: new Set(picks.map(function (p) { return p.name; }))
  };
}

/** 逐日收盘涨幅取值器：dates = { '2026-02-11': { 横店影视: -10.01 } } */
function closePctOfFactory(dates) {
  return function (date, name) {
    const m = dates[date];
    if (!m) return null;
    const v = m[name];
    return (v === undefined) ? null : v;
  };
}

describe('第四十四条 · 纯判定 judgePrevLimitDownLowOpen', () => {
  it('命中：D-1 收盘跌停 + 今天竞价 −10.01%（02-12 横店影视）', function () {
    const j = judgePrevLimitDownLowOpen({
      name: '横店影视', code: '603103', aucPct: -10.01,
      d1Date: '2026-02-11', d1Pct: -10.01,
      d2Date: '2026-02-10', d2Pct: 3.21
    });
    expect(j.status).toBe(PREV_LD_STATUS_HIT);
    expect(j.hit).toBe(true);
    expect(j.downDays.length).toBe(1);
    expect(j.downDays[0].date).toBe('2026-02-11');
  });

  it('命中：D-2 收盘跌停（D-1 没跌停）同样触发 —— 用户口径是「或」', function () {
    const j = judgePrevLimitDownLowOpen({
      name: '一鸣食品', code: '605179', aucPct: -9.96,
      d1Date: '2026-08-20', d1Pct: -9.99,
      d2Date: '2026-08-19', d2Pct: 2.05
    });
    expect(j.hit).toBe(true);

    const j2 = judgePrevLimitDownLowOpen({
      name: '某票', code: '600000', aucPct: -8.5,
      d1Date: '2026-08-20', d1Pct: 1.00,
      d2Date: '2026-08-19', d2Pct: -10.02
    });
    expect(j2.hit).toBe(true);
    expect(j2.downDays[0].date).toBe('2026-08-19');
  });

  it('不命中：前一交易日跌停但今天竞价只有 −3.18%（05-22 京能电力，温和低开这一类要保留）', function () {
    const j = judgePrevLimitDownLowOpen({
      name: '京能电力', code: '600578', aucPct: -3.18,
      d1Date: '2026-05-21', d1Pct: -10.00,
      d2Date: '2026-05-20', d2Pct: 9.98
    });
    expect(j.hit).toBe(false);
    expect(j.status).toBe(PREV_LD_STATUS_AUC_NOT_LOW);
  });

  it('不命中：今天竞价 ≤ −8% 但前两个交易日都没跌停（不是每种情况都适用）', function () {
    const j = judgePrevLimitDownLowOpen({
      name: '某票', code: '600000', aucPct: -9.5,
      d1Date: '2026-08-20', d1Pct: -4.20,
      d2Date: '2026-08-19', d2Pct: -1.30
    });
    expect(j.hit).toBe(false);
    expect(j.status).toBe(PREV_LD_STATUS_NO_LIMITDOWN);
  });

  it('边界：−8.00% 命中（用户口径「≤ -8%」含等号），−7.99% 不命中，−8.01% 命中', function () {
    const base = {
      name: '某票', code: '600000',
      d1Date: '2026-08-20', d1Pct: -10.00,
      d2Date: '2026-08-19', d2Pct: 0
    };
    expect(judgePrevLimitDownLowOpen(Object.assign({}, base, { aucPct: PREV_LIMITDOWN_LOW_OPEN_MAX })).hit).toBe(true);
    expect(judgePrevLimitDownLowOpen(Object.assign({}, base, { aucPct: -7.99 })).hit).toBe(false);
    expect(judgePrevLimitDownLowOpen(Object.assign({}, base, { aucPct: -8.01 })).hit).toBe(true);
  });

  it('跌停幅度按板块：创业板 −10.01% 不算跌停，−20.01% 才算', function () {
    const growth10 = judgePrevLimitDownLowOpen({
      name: '某创业板', code: '300123', aucPct: -20.00,
      d1Date: '2026-08-20', d1Pct: -10.01,
      d2Date: '2026-08-19', d2Pct: 0
    });
    expect(growth10.hit).toBe(false);          // 20% 板块，−10% 不是跌停

    const growth20 = judgePrevLimitDownLowOpen({
      name: '某创业板', code: '300123', aucPct: -20.00,
      d1Date: '2026-08-20', d1Pct: -20.01,
      d2Date: '2026-08-19', d2Pct: 0
    });
    expect(growth20.hit).toBe(true);
  });

  it('§10：前两天收盘涨幅都读不到 ⇒ 判不出、不施加限制（⛔ 不猜成「没跌停」）', function () {
    const j = judgePrevLimitDownLowOpen({
      name: '某票', code: '600000', aucPct: -9.90,
      d1Date: '2026-08-20', d1Pct: null,
      d2Date: '2026-08-19', d2Pct: null
    });
    expect(j.hit).toBe(false);
    expect(j.status).toBe(PREV_LD_STATUS_PREV_UNKNOWN);
    expect(j.unknownPrev).toBe(true);
  });

  it('§10：竞价涨幅读不到 ⇒ 判不出、不施加限制', function () {
    const j = judgePrevLimitDownLowOpen({
      name: '某票', code: '600000', aucPct: null,
      d1Date: '2026-08-20', d1Pct: -10.00,
      d2Date: '2026-08-19', d2Pct: 0
    });
    expect(j.hit).toBe(false);
    expect(j.status).toBe(PREV_LD_STATUS_AUC_UNKNOWN);
    expect(j.unknownAuc).toBe(true);
  });

  it('说明文案：写清哪天跌停 / 今天竞价多少 / 口径 / 票为什么还在屏幕上', function () {
    const facts = {
      name: '横店影视', code: '603103', aucPct: -10.01,
      d1Date: '2026-02-11', d1Pct: -10.01,
      d2Date: '2026-02-10', d2Pct: 3.21
    };
    const txt = prevLimitDownLowOpenNote(facts);
    expect(txt).toContain('2026-02-11');
    expect(txt).toContain('-10.01%');
    expect(txt).toContain('-10.01%');
    expect(txt).toContain('≤ -8.00%');
    expect(txt).toContain('【不买】');
    expect(txt).toContain('照常列出');
    // 卖点侧说明必须讲同一件事（铁律 4）
    const sellTxt = prevLimitDownLowOpenSellNote(facts);
    expect(sellTxt).toContain('不买');
    expect(sellTxt).toContain('-8.00%');
  });
});

describe('第四十四条 · 收口 _applyPrevLimitDownLowOpenNoBuy', () => {
  it('命中行：标签 / 灰化旗子 / 说明齐活，且剔出 buyNames（卖点侧不会标【持有】）', function () {
    const out = makeOut([{ name: '横店影视', code: '603103', aucPct: -10.01 }]);
    const res = _applyPrevLimitDownLowOpenNoBuy(out, {
      prevDate: '2026-02-11',
      prev2Date: '2026-02-10',
      closePctOf: closePctOfFactory({
        '2026-02-11': { 横店影视: -10.01 },
        '2026-02-10': { 横店影视: 3.21 }
      })
    });
    expect(res.count).toBe(1);
    expect(res.names).toContain('横店影视');
    const row = out.blocks[0].picks[0];
    expect(row.buyActionTag).toBe(PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG);
    expect(row.noBuyRowGray).toBe(true);
    expect(row.actionNote).toContain('跌停');
    expect(row.position).toBe('');
    expect(_isBuyablePick(row)).toBe(false);
    expect(out.buyNames.has('横店影视')).toBe(false);
    // 块内全命中 ⇒ 整块灰 + 块说明（否则「全行不买、块不灰」自相矛盾）
    expect(out.blocks[0].prevLimitDownLowOpenGray).toBe(true);
    // 说明区必须点名
    expect(out.notes.join('|')).toContain('横店影视');
  });

  it('未命中：温和低开（−3.18%）行一个字都不改', function () {
    const out = makeOut([{ name: '京能电力', code: '600578', aucPct: -3.18, buyActionTag: '竞价买' }]);
    _applyPrevLimitDownLowOpenNoBuy(out, {
      prevDate: '2026-05-21',
      prev2Date: '2026-05-20',
      closePctOf: closePctOfFactory({ '2026-05-21': { 京能电力: -10.00 } })
    });
    const row = out.blocks[0].picks[0];
    expect(row.buyActionTag).toBe('竞价买');
    expect(row.noBuyRowGray).toBeUndefined();
    expect(out.buyNames.has('京能电力')).toBe(true);
    expect(out.notes.length).toBe(0);
  });

  it('已经是「不买」的行不重复改写（保留更具体的原因）', function () {
    const out = makeOut([{ name: '某票', code: '600000', aucPct: -10.01, buyActionTag: '异动不买' }]);
    const res = _applyPrevLimitDownLowOpenNoBuy(out, {
      prevDate: '2026-02-11',
      prev2Date: '2026-02-10',
      closePctOf: closePctOfFactory({ '2026-02-11': { 某票: -10.01 } })
    });
    expect(res.count).toBe(0);
    expect(out.blocks[0].picks[0].buyActionTag).toBe('异动不买');
  });

  it('运行时不重复改写同一行（blocks 与 buy.heavy 是两份对象时也各算一次、各自打标）', function () {
    const rowA = { name: '某票', code: '600000', aucPct: -10.01 };
    const rowB = { name: '某票', code: '600000', aucPct: -10.01 };
    const out = makeOut([rowA], {});
    out.buy.heavy.picks = [rowB];               // 与 blocks 不是同一份引用
    const res = _applyPrevLimitDownLowOpenNoBuy(out, {
      prevDate: '2026-02-11',
      prev2Date: '2026-02-10',
      closePctOf: closePctOfFactory({ '2026-02-11': { 某票: -10.01 } })
    });
    expect(res.count).toBe(2);                  // 两行都要打标（少打一处 ⇒ 屏幕上仍显示白色买点）
    expect(rowA.buyActionTag).toBe(PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG);
    expect(rowB.buyActionTag).toBe(PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG);
  });

  it('§10：读数缺失 ⇒ 不施加限制，但必须把「判不出」写进说明区（⛔ 不许静默当安全）', function () {
    const out = makeOut([{ name: '某票', code: '600000', aucPct: -10.01 }]);
    const res = _applyPrevLimitDownLowOpenNoBuy(out, {
      prevDate: '2026-02-11',
      prev2Date: '2026-02-10',
      closePctOf: closePctOfFactory({})      // 全部读不到
    });
    expect(res.count).toBe(0);
    expect(res.unknown).toContain('某票');
    const row = out.blocks[0].picks[0];
    expect(row.buyActionTag).toBeUndefined();
    expect(out.notes.join('|')).toContain('判不出');
  });

  it('缺 prevDate / 取值器 ⇒ 零行为（不猜交易日）', function () {
    const out = makeOut([{ name: '某票', code: '600000', aucPct: -10.01 }]);
    const res = _applyPrevLimitDownLowOpenNoBuy(out, {});
    expect(res.count).toBe(0);
    expect(out.notes.length).toBe(0);
    expect(out.blocks[0].picks[0].buyActionTag).toBeUndefined();
  });

  it('行上没有 aucPct ⇒ 用注入的当日竞价取值器补（§6 同一份数据）', function () {
    const out = makeOut([{ name: '某票', code: '600000' }]);
    const res = _applyPrevLimitDownLowOpenNoBuy(out, {
      prevDate: '2026-02-11',
      prev2Date: '2026-02-10',
      closePctOf: closePctOfFactory({ '2026-02-11': { 某票: -10.01 } }),
      auctionPctOf: function () { return -9.20; }
    });
    expect(res.count).toBe(1);
  });
});

describe('第四十四条 · 标签必须并入 NO_BUY_ACTION_TAGS（否则「选股 N 只」虚高）', () => {
  it('动态锁：PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG 在总表里', function () {
    expect(NO_BUY_ACTION_TAGS).toContain(PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG);
    expect(_isBuyablePick({ name: 'x', buyActionTag: PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG })).toBe(false);
  });
});
