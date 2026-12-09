// prev-reversal-no-limit.test.js — [PREV-REVERSAL 2026-12-09 用户口径] 第四十五条
//   「前两日跌停 + 水下大反包却没封板 ⇒ 抢购高潮 ⇒ 不买 / 走弱卖」的唯一判定单测。
//
// golden case（全部来自真实历史，2026-12-09 用户逐条确认）：
//   ✅ 命中：金牛化工 03-19（反包 03-17 竞 −5.71% → 收 +4.89%，没封板；D+1 −9.98%）
//   ✅ 命中：一鸣食品 08-21（反包 08-20 竞 −9.99% → 收 +0.86%，没封板；D+1 −9.98%）
//   ❌ 不命中：京能电力 05-22（反包 05-21 竞 −5.64% → 收 +10.18%，【封板】；D+1 +9.98%）
//   ❌ 不命中：艾艾精工 07-23（反包 07-22 竞 −6.58% → 收 +10.03%，【封板】；D+1 +10.02%）
import { describe, it, expect } from 'vitest';
import { judgePrevReversalNoLimit, prevReversalNoLimitNote, prevReversalSellNote,
  PREV_REVERSAL_RULE_NO, PREV_REVERSAL_OPEN_MAX, PREV_REVERSAL_OPEN_MAX_TEXT,
  PREV_REV_STATUS_HIT, PREV_REV_STATUS_NO_LIMITDOWN, PREV_REV_STATUS_PREV_UNKNOWN,
  PREV_REV_STATUS_NO_REVERSAL, PREV_REV_STATUS_REV_UNKNOWN, PREV_REV_STATUS_REV_LIMITUP } from './prev-reversal-no-limit.js';

const JINIU = {
  name: '金牛化工', code: '600722',
  d1Date: '2026-03-18', d1Pct: '-10.00',
  d2Date: '2026-03-17', d2Pct: '+4.89',
  revs: [
    { date: '2026-03-18', aucPct: '-10.01', closePct: '-10.00' },   // 跌停当天
    { date: '2026-03-17', aucPct: '-5.71', closePct: '+4.89' },     // 反包但没封板
    { date: '2026-03-16', aucPct: '+4.23', closePct: '-1.68' }
  ]
};
const YIMING = {
  name: '一鸣食品', code: '605179',
  d1Date: '2026-08-20', d1Pct: '+0.86',
  d2Date: '2026-08-19', d2Pct: '-9.99',
  revs: [
    { date: '2026-08-20', aucPct: '-9.99', closePct: '+0.86' },
    { date: '2026-08-19', aucPct: '-10.01', closePct: '-9.99' },
    { date: '2026-08-18', aucPct: '+1.02', closePct: '-2.10' }
  ]
};
const JINGNENG = {
  name: '京能电力', code: '600578',
  d1Date: '2026-05-21', d1Pct: '+10.18',
  d2Date: '2026-05-20', d2Pct: '-10.00',
  revs: [
    { date: '2026-05-21', aucPct: '-5.64', closePct: '+10.18' },    // 反包且【封板】⇒ 强，不拦
    { date: '2026-05-20', aucPct: '+0.11', closePct: '-10.00' },
    { date: '2026-05-19', aucPct: '-3.37', closePct: '+1.85' }
  ]
};
const AIAI = {
  name: '艾艾精工', code: '603580',
  d1Date: '2026-07-22', d1Pct: '+10.03',
  d2Date: '2026-07-21', d2Pct: '-10.00',
  revs: [
    { date: '2026-07-22', aucPct: '-6.58', closePct: '+10.03' },    // 反包且【封板】
    { date: '2026-07-21', aucPct: '+0.52', closePct: '-10.00' },
    { date: '2026-07-20', aucPct: '-1.20', closePct: '+2.30' }
  ]
};

describe('[PREV-REVERSAL] 第四十五条 判定', () => {
  it('常量：编号四十五、阈值 −5.00%（含展示文本）', () => {
    expect(PREV_REVERSAL_RULE_NO).toBe('四十五');
    expect(PREV_REVERSAL_OPEN_MAX).toBe(-5);
    expect(PREV_REVERSAL_OPEN_MAX_TEXT).toBe('-5.00%');
  });

  it('✅ 金牛化工 03-19：跌停前一天水下 −5.71% 拉回收红、没封板 ⇒ 命中', () => {
    const j = judgePrevReversalNoLimit(JINIU);
    expect(j.hit).toBe(true);
    expect(j.status).toBe(PREV_REV_STATUS_HIT);
    expect(j.revDay.date).toBe('2026-03-17');
    expect(j.downDays.map((d) => d.date)).toEqual(['2026-03-18']);
  });

  it('✅ 一鸣食品 08-21：跌停前一天 −9.99% → +0.86%，没封板 ⇒ 命中', () => {
    const j = judgePrevReversalNoLimit(YIMING);
    expect(j.hit).toBe(true);
    expect(j.revDay.date).toBe('2026-08-20');
  });

  it('❌ 京能电力 05-22：反包日封了涨停（+10.18%）⇒ 强势，不拦', () => {
    const j = judgePrevReversalNoLimit(JINGNENG);
    expect(j.hit).toBe(false);
    expect(j.status).toBe(PREV_REV_STATUS_REV_LIMITUP);
    expect(j.limitUpRevDays.length).toBe(1);
  });

  it('❌ 艾艾精工 07-23：反包日封了涨停（+10.03%）⇒ 不拦', () => {
    const j = judgePrevReversalNoLimit(AIAI);
    expect(j.hit).toBe(false);
    expect(j.status).toBe(PREV_REV_STATUS_REV_LIMITUP);
  });

  it('前两个交易日都没跌停 ⇒ 本条不管（no-limitdown）', () => {
    const j = judgePrevReversalNoLimit(Object.assign({}, JINIU, {
      d1Pct: '+2.00', d2Pct: '-1.50'
    }));
    expect(j.hit).toBe(false);
    expect(j.status).toBe(PREV_REV_STATUS_NO_LIMITDOWN);
  });

  it('跌停过、但三天里没有「水下开 + 收红」⇒ no-reversal', () => {
    const j = judgePrevReversalNoLimit(Object.assign({}, JINIU, {
      revs: [
        { date: '2026-03-18', aucPct: '-10.01', closePct: '-10.00' },
        { date: '2026-03-17', aucPct: '-3.10', closePct: '-6.00' },
        { date: '2026-03-16', aucPct: '+1.00', closePct: '+1.20' }
      ]
    }));
    expect(j.hit).toBe(false);
    expect(j.status).toBe(PREV_REV_STATUS_NO_REVERSAL);
  });

  it('跌停判不出（§10）⇒ prev-unknown，⛔ 不许当成「没跌停」', () => {
    const j = judgePrevReversalNoLimit(Object.assign({}, JINIU, { d1Pct: null, d2Pct: null }));
    expect(j.hit).toBe(false);
    expect(j.status).toBe(PREV_REV_STATUS_PREV_UNKNOWN);
    expect(j.unknownDown).toBe(true);
  });

  it('三天全读不到（§10）⇒ reversal-unknown，⛔ 不许当成「没反包」', () => {
    const j = judgePrevReversalNoLimit(Object.assign({}, JINIU, {
      revs: [
        { date: '2026-03-18', aucPct: null, closePct: null },
        { date: '2026-03-17', aucPct: null, closePct: '+4.89' },
        { date: '2026-03-16', aucPct: '+4.23', closePct: null }
      ]
    }));
    expect(j.hit).toBe(false);
    expect(j.status).toBe(PREV_REV_STATUS_REV_UNKNOWN);
    expect(j.unknownRev).toBe(true);
  });

  it('阈值边界：竞价 −5.00% 不算（要严格小于）；−5.01% 才算', () => {
    const mk = (auc) => Object.assign({}, JINIU, {
      revs: [
        { date: '2026-03-18', aucPct: '-10.01', closePct: '-10.00' },
        { date: '2026-03-17', aucPct: auc, closePct: '+4.89' },
        { date: '2026-03-16', aucPct: '+4.23', closePct: '-1.68' }
      ]
    });
    expect(judgePrevReversalNoLimit(mk('-5.00')).hit).toBe(false);
    expect(judgePrevReversalNoLimit(mk('-5.01')).hit).toBe(true);
  });
});

describe('[PREV-REVERSAL] 铁律 4：买点侧 / 卖点侧文案必须同源', () => {
  it('买点侧说明带条号 + 哪天跌停 + 哪天反包 + 「没封板」的原因 + 不买', () => {
    const j = judgePrevReversalNoLimit(JINIU);
    const t = prevReversalNoLimitNote(JINIU, j);
    expect(t).toContain('【第四十五条');
    expect(t).toContain('抢购高潮');
    expect(t).toContain('2026-03-18');
    expect(t).toContain('-5.71%');
    expect(t).toContain('没封住涨停');
    expect(t).toContain('不买');
  });

  it('卖点侧说明带同一条号 + 同一组事实 + 【卖出】（⛔ 不能还叫持有）', () => {
    const j = judgePrevReversalNoLimit(JINIU);
    const t = prevReversalSellNote(j);
    expect(t).toContain('【第四十五条');
    expect(t).toContain('2026-03-17');
    expect(t).toContain('-5.71%');
    expect(t).toContain('卖出');
    expect(t).toContain('走弱');
    expect(t).not.toContain('不买');
  });
});
