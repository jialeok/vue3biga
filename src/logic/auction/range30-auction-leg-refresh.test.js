// 竞价口径 30 日涨幅：空结果不永久缓存，手动/定时自愈必须能读到云端后补行。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ rows: null, auctionRows: null, calls: [], metricFail: false }));

vi.mock('../../data/stock-range30-cache.js', () => ({
  readRange30Rows: async (date, opts) => {
    h.calls.push({ date, opts });
    return h.rows;
  },
  readRange30AuctionRows: async () => h.auctionRows
}));
vi.mock('../../data/market-metrics.js', () => ({
  readMarketMetricsForDate: async () => {
    if (h.metricFail) throw new Error('metrics unavailable');
    return [];
  }
}));
vi.mock('./range30.js', () => ({ getRange30Pct: () => null }));

const {
  readAuctionLegRange30Pct, clearAuctionLegRange30Cache, resolveRange30Leg
} = await import('./range30-auction-leg.js');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-21T01:26:00Z'));
  h.rows = null;
  h.auctionRows = null;
  h.calls = [];
  h.metricFail = false;
  clearAuctionLegRange30Cache();
});

afterEach(() => vi.useRealTimers());

describe('range30-auction-leg · 后补数据刷新', () => {
  it('历史日首次 null 不缓存；第二次必须真的重读并拿到数值', async () => {
    expect(await readAuctionLegRange30Pct('2026-11-18')).toBe(null);
    h.rows = new Map([['新票', { pct: 12.34, days: 30 }]]);
    const got = await readAuctionLegRange30Pct('2026-11-18');
    expect(got.get('新票').pct).toBe(12.34);
    expect(h.calls).toHaveLength(2);
  });

  it('旧的非空竞价 Map 也可被 force 绕过，新增票立即出现', async () => {
    h.rows = new Map([['旧票', { pct: 8, days: 30 }]]);
    expect((await readAuctionLegRange30Pct('2026-11-18')).size).toBe(1);
    expect((await readAuctionLegRange30Pct('2026-11-18')).size).toBe(1);
    expect(h.calls).toHaveLength(1);

    h.rows = new Map([
      ['旧票', { pct: 8, days: 30 }],
      ['新票', { pct: 18, days: 30 }]
    ]);
    const got = await readAuctionLegRange30Pct('2026-11-18', { force: true });
    expect(got.get('新票').pct).toBe(18);
    expect(h.calls[1]).toEqual({ date: '2026-11-18', opts: { force: true } });
  });

  it('周一 09:26 只有周五 close 行 ⇒ 判不出并等待补数，绝不显示 56.17% 冒充竞价', async () => {
    h.rows = new Map([['东方海洋', { pct: 56.17, days: 30 }]]);
    expect(await readAuctionLegRange30Pct('2026-12-21')).toBe(null);
  });

  it('真实 auc 行优先于昨收反解：东方海洋显示 29.06%，不是 56.17%', async () => {
    h.rows = new Map([['东方海洋', { pct: 56.17, days: 30 }]]);
    h.auctionRows = new Map([['东方海洋', { pct: 29.06, days: 30 }]]);
    const got = await readAuctionLegRange30Pct('2026-12-21');
    expect(got.get('东方海洋').pct).toBe(29.06);
  });

  it('历史日旧反解所需行情失败时，已读到的真实 auc 仍正常返回', async () => {
    h.rows = new Map([['东方海洋', { pct: 50, days: 30 }]]);
    h.auctionRows = new Map([['东方海洋', { pct: 29.06, days: 30 }]]);
    h.metricFail = true;
    const got = await readAuctionLegRange30Pct('2026-11-18');
    expect(got.get('东方海洋').pct).toBe(29.06);
  });

  it('30 日默认口径统一：09:25~15:05 为 auc，15:05 后 close；手动 auc 不受时间限制', () => {
    expect(resolveRange30Leg('2026-12-21', false, Date.parse('2026-12-21T01:24:59Z'))).toBe('close');
    expect(resolveRange30Leg('2026-12-21', false, Date.parse('2026-12-21T01:25:00Z'))).toBe('auc');
    expect(resolveRange30Leg('2026-12-21', false, Date.parse('2026-12-21T07:04:59Z'))).toBe('auc');
    expect(resolveRange30Leg('2026-12-21', false, Date.parse('2026-12-21T07:05:00Z'))).toBe('close');
    expect(resolveRange30Leg('2026-12-18', true, Date.parse('2026-12-21T07:05:00Z'))).toBe('auc');
  });
});