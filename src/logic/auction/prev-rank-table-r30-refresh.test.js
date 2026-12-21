// 周一排名基准自愈：上周五最初只读到部分行时，不能永久缓存残缺名次表。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ rows: new Map(), calls: [] }));

vi.mock('../../data/stock-range30-cache.js', () => ({
  readRange30Rows: async (date, opts) => {
    h.calls.push({ date, opts });
    return h.rows;
  }
}));
vi.mock('../../data/range20-prev-rank.js', () => ({ readRange20PctRowsForDate: vi.fn() }));
vi.mock('../../data/stock-range-pct.js', () => ({ readRangePctForDate: vi.fn() }));
vi.mock('./range20-auction-leg.js', () => ({ readAuctionLegRange20Pct: vi.fn() }));
vi.mock('./range20.js', () => ({ resolveT20LegMode: () => 'auc', isAfterCloseOf: () => false }));
vi.mock('../tagTitles/rules.js', () => ({ _getLocalTodayStr: () => '2026-12-21' }));
vi.mock('../../data/debug-log.js', () => ({ _dbgLog: vi.fn() }));

const {
  ensurePrevRankTable, clearPrevRankTableCache, PREV_RANK_KIND_30
} = await import('./prev-rank-table.js');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-21T01:25:30Z'));
  h.rows = new Map([['旧票A', { pct: 30, days: 30 }]]);
  h.calls = [];
  clearPrevRankTableCache();
});

afterEach(() => vi.useRealTimers());

describe('prev-rank-table · r30 周五基准后补', () => {
  it('force 会绕过低层缓存并重建名次，新增行立即可参与周一比较', async () => {
    const first = await ensurePrevRankTable('2026-12-18', 'close', PREV_RANK_KIND_30);
    expect(first.count).toBe(1);
    h.rows = new Map([
      ['旧票A', { pct: 30, days: 30 }],
      ['旧票B', { pct: 20, days: 30 }]
    ]);

    const cached = await ensurePrevRankTable('2026-12-18', 'close', PREV_RANK_KIND_30);
    expect(cached.count).toBe(1);
    const refreshed = await ensurePrevRankTable('2026-12-18', 'close', PREV_RANK_KIND_30, { force: true });
    expect(refreshed.count).toBe(2);
    expect(refreshed.ranks.get('旧票A')).toBe(1);
    expect(refreshed.ranks.get('旧票B')).toBe(2);
    expect(h.calls[1]).toEqual({ date: '2026-12-18', opts: { force: true } });
  });

  it('即使不 force，非空名次表 15 秒后也会过期重读', async () => {
    await ensurePrevRankTable('2026-12-18', 'close', PREV_RANK_KIND_30);
    h.rows = new Map([
      ['旧票A', { pct: 30, days: 30 }],
      ['旧票B', { pct: 20, days: 30 }]
    ]);
    await vi.advanceTimersByTimeAsync(15001);
    const refreshed = await ensurePrevRankTable('2026-12-18', 'close', PREV_RANK_KIND_30);
    expect(refreshed.count).toBe(2);
    expect(h.calls).toHaveLength(2);
  });
});