// 早盘自动刷新只重读 30 日补数，不重复打十日/二十日数据源。
import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ c10: 0, c20: 0, c30: [], map30: new Map() }));

vi.mock('./range-auction-leg.js', () => ({
  readAuctionLegRangeMap: async () => {
    h.c10++;
    return new Map([['十日票', { pct: 10, days: 10 }]]);
  }
}));
vi.mock('./range20-auction-leg.js', () => ({
  readAuctionLegRange20Pct: async () => {
    h.c20++;
    return new Map([['二十日票', { pct: 20, days: 20 }]]);
  }
}));
vi.mock('./range30-auction-leg.js', () => ({
  readAuctionLegRange30Pct: async (date, opts) => {
    h.c30.push({ date, opts });
    return h.map30;
  }
}));

const {
  ensureAuctionLegRanges,
  getAuctionLegRange30,
  getAuctionLegRangesFingerprintToken,
  clearAuctionLegRanges
} = await import('./auction-leg-ranges.js');

beforeEach(() => {
  h.c10 = 0;
  h.c20 = 0;
  h.c30 = [];
  h.map30 = new Map([['旧票', { pct: 8, days: 30 }]]);
  clearAuctionLegRanges();
});

describe('auction-leg-ranges · refresh30', () => {
  it('云端新增 30 日行后，只重读 r30 并发布新版本', async () => {
    await ensureAuctionLegRanges('2026-12-21');
    const before = getAuctionLegRangesFingerprintToken();
    expect(getAuctionLegRange30('2026-12-21').has('新票')).toBe(false);

    h.map30 = new Map([
      ['旧票', { pct: 8, days: 30 }],
      ['新票', { pct: 16, days: 30 }]
    ]);
    const refreshed = await ensureAuctionLegRanges('2026-12-21', { refresh30: true });

    expect(refreshed).toBe(true);
    expect(getAuctionLegRange30('2026-12-21').get('新票').pct).toBe(16);
    expect(getAuctionLegRangesFingerprintToken()).not.toBe(before);
    expect(h.c10).toBe(1);
    expect(h.c20).toBe(1);
    expect(h.c30).toHaveLength(2);
    expect(h.c30[1]).toEqual({ date: '2026-12-21', opts: { force: true, refresh: true } });
  });

  it('刷新失败返回 false，但保留同日期旧 map30（旧值不得冒充本次成功）', async () => {
    await ensureAuctionLegRanges('2026-12-21');
    h.map30 = null;
    const refreshed = await ensureAuctionLegRanges('2026-12-21', { refresh30: true });
    expect(refreshed).toBe(false);
    expect(getAuctionLegRange30('2026-12-21').get('旧票').pct).toBe(8);
  });

  it('调用方刚重读结果表时，只刷新派生层，dataFresh30 会阻止第二次强制读库', async () => {
    await ensureAuctionLegRanges('2026-12-21');
    h.map30 = new Map([['新票', { pct: 29.06, days: 30 }]]);
    await ensureAuctionLegRanges('2026-12-21', { refresh30: true, dataFresh30: true });
    expect(getAuctionLegRange30('2026-12-21').get('新票').pct).toBe(29.06);
    expect(h.c30[1].opts).toEqual({ force: false, refresh: true });
  });
});