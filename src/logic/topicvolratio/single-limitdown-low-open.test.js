// single-limitdown-low-open.test.js — 第四十六条【单日几乎跌停 + 次日竞价再低开 ⇒ 不买】
//
// 用户口径（2026-12-10，逐字）：
//   「情况 1：D-1 ≤ -9.5%（几乎跌停或跌停），并且 D 竞价 < -3%，
//     这个还要添加一个条件，D-2 不能是小于 -9.5% 或者跌停，因为相当于是 D 前面有两个跌停板了，
//     我只想找一个小于等于 -9.5% 的。」
// 验证案例（用户点名）：
//   · 2026-04-09 法尔胜（D-2 +9.99 / D-1 −9.88 / 竞价 −3.02）
//   · 2026-07-01 兴业科技（D-2 +9.95 / D-1 −10.00 / 竞价 −6.48）
import { describe, it, expect } from 'vitest';
import {
  judgeSingleLimitDownLowOpen,
  singleLimitDownLowOpenNote,
  singleLimitDownLowOpenSellNote,
  SINGLE_LD_STATUS_HIT, SINGLE_LD_STATUS_D2_ALSO_LOW, SINGLE_LD_STATUS_D1_NOT_LOW,
  SINGLE_LD_STATUS_AUC_NOT_LOW, SINGLE_LD_STATUS_PREV_UNKNOWN, SINGLE_LD_STATUS_AUC_UNKNOWN,
  SINGLE_LD_RULE_NO
} from './single-limitdown-low-open.js';
import { SINGLE_LD_NO_BUY_TAG, NO_BUY_ACTION_TAGS } from './tvrb-constants.js';

const FES = { name: '法尔胜', code: '000890', aucPct: -3.02, d1Date: '2026-04-08', d1Pct: -9.88, d2Date: '2026-04-07', d2Pct: 9.99 };
const XY = { name: '兴业科技', code: '002674', aucPct: -6.48, d1Date: '2026-06-30', d1Pct: -10.00, d2Date: '2026-06-29', d2Pct: 9.95 };

describe('第四十六条 · 判定', function () {
  it('法尔胜 2026-04-09 命中（D-1 −9.88 / 竞价 −3.02）', function () {
    const j = judgeSingleLimitDownLowOpen(FES);
    expect(j.hit).toBe(true);
    expect(j.status).toBe(SINGLE_LD_STATUS_HIT);
  });

  it('兴业科技 2026-07-01 命中（D-1 −10.00 / 竞价 −6.48）', function () {
    expect(judgeSingleLimitDownLowOpen(XY).hit).toBe(true);
  });

  it('D-2 也 ≤ −9.5%（两连跌）⇒ 不命中（用户明确排除）', function () {
    const j = judgeSingleLimitDownLowOpen({ ...FES, d2Pct: -9.9 });
    expect(j.hit).toBe(false);
    expect(j.status).toBe(SINGLE_LD_STATUS_D2_ALSO_LOW);
  });

  it('D-1 差一点点（−9.49）⇒ 不命中', function () {
    const j = judgeSingleLimitDownLowOpen({ ...FES, d1Pct: -9.49 });
    expect(j.hit).toBe(false);
    expect(j.status).toBe(SINGLE_LD_STATUS_D1_NOT_LOW);
  });

  it('D-1 恰好 −9.5 ⇒ 命中（口径「≤ −9.5%」）', function () {
    expect(judgeSingleLimitDownLowOpen({ ...FES, d1Pct: -9.5 }).hit).toBe(true);
  });

  it('竞价恰好 −3.00 ⇒ 不命中（口径「< −3%」）', function () {
    const j = judgeSingleLimitDownLowOpen({ ...FES, aucPct: -3 });
    expect(j.hit).toBe(false);
    expect(j.status).toBe(SINGLE_LD_STATUS_AUC_NOT_LOW);
  });

  it('§10 D-1 / D-2 读不到 ⇒ 判不出（⛔ 不当成安全）', function () {
    expect(judgeSingleLimitDownLowOpen({ ...FES, d2Pct: null }).status).toBe(SINGLE_LD_STATUS_PREV_UNKNOWN);
    expect(judgeSingleLimitDownLowOpen({ ...FES, d1Pct: null }).status).toBe(SINGLE_LD_STATUS_PREV_UNKNOWN);
  });

  it('§10 竞价读不到 ⇒ 判不出', function () {
    expect(judgeSingleLimitDownLowOpen({ ...FES, aucPct: null }).status).toBe(SINGLE_LD_STATUS_AUC_UNKNOWN);
  });
});

describe('第四十六条 · 文案与常量', function () {
  it('买点侧说明含规则号 / 两根日期 / 今天不买', function () {
    const j = judgeSingleLimitDownLowOpen(FES);
    const note = singleLimitDownLowOpenNote(FES, j);
    expect(note).toContain('第' + SINGLE_LD_RULE_NO + '条');
    expect(note).toContain('2026-04-08');
    expect(note).toContain('-3.02%');
    expect(note).toContain('不买');
  });

  it('卖点侧说明给出「走」而不是「持有」', function () {
    const note = singleLimitDownLowOpenSellNote(judgeSingleLimitDownLowOpen(FES));
    expect(note).toContain('不买');
    expect(note).toContain('卖出');
  });

  it('标签已并入 NO_BUY_ACTION_TAGS（否则计数虚高）', function () {
    expect(NO_BUY_ACTION_TAGS).toContain(SINGLE_LD_NO_BUY_TAG);
  });
});
