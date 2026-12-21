// 30 日结果表短 TTL 回归：云端后补的新票不能被旧的非空 Map 永久挡住。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ calls: [], rows: [] }));

function makeQuery() {
  const state = { date: '', leg: '' };
  h.calls.push(state);
  const q = {
    select: () => q,
    eq: (col, val) => {
      if (col === 'date') state.date = val;
      if (col === 'leg') state.leg = val;
      return q;
    },
    then: (resolve, reject) => Promise.resolve({
      data: h.rows.filter((r) => r.date === state.date && r.leg === state.leg),
      error: null
    }).then(resolve, reject)
  };
  return q;
}

vi.mock('./supabase-client.js', () => ({
  getSupabase: () => ({ from: makeQuery })
}));
vi.mock('./debug-log.js', () => ({ _dbgLog: vi.fn() }));

const {
  readRange30Rows, readRange30AuctionRows, clearRange30Cache
} = await import('./stock-range30-cache.js');

function row(stock, pct) {
  return { date: '2026-12-21', stock, pct: String(pct), days: 30, leg: 'close' };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-21T01:25:30Z'));
  h.calls.length = 0;
  h.rows = [];
  clearRange30Cache();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('stock-range30-cache · 早盘后补数据可见', () => {
  it('701 行旧快照过期后必须重读，能看到后来补进的 7 只（非空缓存也不能永久有效）', async () => {
    h.rows = new Array(701).fill(0).map((_, i) => row('宽池票' + i, i));
    const first = await readRange30Rows('2026-12-21');
    expect(first.size).toBe(701);

    for (let i = 0; i < 7; i++) h.rows.push(row('新票' + i, 12 + i));
    const cached = await readRange30Rows('2026-12-21');
    expect(cached.size).toBe(701);
    expect(h.calls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(15001);
    const refreshed = await readRange30Rows('2026-12-21');
    expect(refreshed.size).toBe(708);
    expect(refreshed.has('新票6')).toBe(true);
    expect(h.calls).toHaveLength(2);
  });

  it('force 不等 TTL，直接读到云端新行', async () => {
    h.rows = [row('旧票', 8)];
    await readRange30Rows('2026-12-21');
    h.rows.push(row('当天新票', 16));
    const refreshed = await readRange30Rows('2026-12-21', { force: true });
    expect(refreshed.get('当天新票').pct).toBe(16);
    expect(h.calls).toHaveLength(2);
  });

  it('空 Map 只短缓存 3 秒，云端从空变有值后自动恢复', async () => {
    expect((await readRange30Rows('2026-12-21')).size).toBe(0);
    h.rows = [row('后到票', 9.5)];
    expect((await readRange30Rows('2026-12-21')).size).toBe(0);
    await vi.advanceTimersByTimeAsync(3001);
    const refreshed = await readRange30Rows('2026-12-21');
    expect(refreshed.get('后到票').pct).toBe(9.5);
    expect(h.calls).toHaveLength(2);
  });

  it('close / auc 使用独立缓存键，真实竞价值不会被昨收值覆盖', async () => {
    h.rows = [row('东方海洋', 56.17), Object.assign(row('东方海洋', 29.06), { leg: 'auc' })];
    const close = await readRange30Rows('2026-12-21');
    const auc = await readRange30AuctionRows('2026-12-21');
    expect(close.get('东方海洋').pct).toBe(56.17);
    expect(auc.get('东方海洋').pct).toBe(29.06);
    expect(h.calls).toHaveLength(2);
  });
});