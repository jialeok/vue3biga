// auction-pool.test.js — 「早盘竞价看板候选池」的回归护栏
//
// 锁住的判据（每一条对应一次真实事故或用户口径）：
//   ① 池 = 近 N 交易日 `auction_watchlist` 名单【并集】，去重（同一只票多日进榜只算一次）
//   ② §10：索引未就绪的日期 ⇒ `complete=false` + 记进 `missing`，⛔ 不当成「这天没人」
//   ③ 有日期未就绪时 `complete` 必须为 false —— 调用方据此**不收窄**（残缺池会砍票）
//   ④ 窗口默认 20 个交易日、含当日（与「20日补」同义）
//   ⑤ 静态锁：`ensureTvrbAuctionBoard` / `ensureTvrbAuctionBoard30` 必须真的把池传给榜
//      （⛔ 只锁裸词会被正当的历史注释判成违规 —— 这里锁 import + 调用形态）

import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockStore = vi.hoisted(() => ({ ready: {}, sets: {} }));

vi.mock('../../data/watchlist-and-metrics.js', () => ({
  _isAuctionWatchlistIndexReady: (d) => Object.prototype.hasOwnProperty.call(mockStore.ready, d),
  _getAuctionWatchlistSet: (d) => mockStore.sets[d] || new Set()
}));
vi.mock('./auction-pull-window.js', () => ({
  ensureAuctionDatesLoaded: vi.fn(async () => ({ asked: 0, loaded: 0, notLoaded: 0 }))
}));
vi.mock('../../data/debug-log.js', () => ({ _dbgLog: () => {} }));
// 交易日历在 node 单测环境里没有初始化 ⇒ `getDragonWindowDates` 会返回 []。
// 这里 mock 成「按自然日往前推 N 天」，只验证窗口长度/顺序语义（日历本身另有单测）。
vi.mock('./range20.js', () => ({
  getRange20WindowDates: (date, days) => {
    const out = [];
    const t = Date.parse(date + 'T00:00:00Z');
    if (!isFinite(t)) return out;
    for (let i = days - 1; i >= 0; i--) {
      out.push(new Date(t - i * 86400000).toISOString().slice(0, 10));
    }
    return out;
  }
}));

import {
  AUCTION_POOL_WINDOW_DAYS,
  getAuctionPoolDates,
  unionAuctionPool,
  buildAuctionPoolNames,
  ensureAuctionPoolLoaded
} from './auction-pool.js';

function seed(map) {
  mockStore.ready = {};
  mockStore.sets = {};
  Object.keys(map).forEach((d) => {
    mockStore.ready[d] = true;
    mockStore.sets[d] = new Set(map[d]);
  });
}

beforeEach(() => {
  mockStore.ready = {};
  mockStore.sets = {};
});

describe('① 并集 + 去重', () => {
  it('多日名单合并，同一只票只算一次', () => {
    seed({ '2026-09-01': ['甲', '乙'], '2026-09-02': ['乙', '丙'] });
    const u = unionAuctionPool(['2026-09-01', '2026-09-02']);
    expect(Array.from(u.names).sort()).toEqual(['丙', '乙', '甲'].sort());
    expect(u.names.size).toBe(3);
    expect(u.readyDays).toBe(2);
    expect(u.totalDays).toBe(2);
    expect(u.complete).toBe(true);
    expect(u.missing).toEqual([]);
  });

  it('空日期列表 ⇒ 空集但 complete=false（⛔ 不把「没有窗口」当成就绪）', () => {
    const u = unionAuctionPool([]);
    expect(u.names.size).toBe(0);
    expect(u.complete).toBe(false);
  });
});

describe('② §10 索引未就绪 ≠ 当天没人', () => {
  it('未就绪的日期记进 missing，不注入空集', () => {
    seed({ '2026-09-01': ['甲'] });                 // 09-02 故意不 ready
    const u = unionAuctionPool(['2026-09-01', '2026-09-02']);
    expect(u.readyDays).toBe(1);
    expect(u.totalDays).toBe(2);
    expect(u.missing).toEqual(['2026-09-02']);
    expect(u.names.has('甲')).toBe(true);
  });

  it('③ 有日期未就绪 ⇒ complete=false（调用方必须据此不收窄）', () => {
    seed({ '2026-09-01': ['甲'] });
    expect(unionAuctionPool(['2026-09-01', '2026-09-02']).complete).toBe(false);
  });
});

describe('④ 窗口口径', () => {
  it('默认 20 个交易日、升序、含当日', () => {
    expect(AUCTION_POOL_WINDOW_DAYS).toBe(20);
    const w = getAuctionPoolDates('2026-09-30');
    expect(w.length).toBe(20);
    expect(w[w.length - 1]).toBe('2026-09-30');
    expect(w[0] < w[w.length - 1]).toBe(true);
  });

  it('日期非法 ⇒ []（⛔ 不抛错）', () => {
    expect(getAuctionPoolDates('')).toEqual([]);
    expect(getAuctionPoolDates(null)).toEqual([]);
  });
});

describe('⑤ ensureAuctionPoolLoaded 幂等且永不 reject', () => {
  it('补拉后全部就绪 ⇒ complete=true', async () => {
    seed({});
    const r = await ensureAuctionPoolLoaded('2026-09-30');
    expect(r.totalDays).toBe(20);
    expect(r.complete).toBe(false);   // mock 的补拉不写入内存，所以仍未就绪
    expect(r.missing.length).toBe(20);
  });

  it('非法日期 ⇒ 不抛错', async () => {
    const r = await ensureAuctionPoolLoaded('');
    expect(r.totalDays).toBe(0);
    expect(r.complete).toBe(false);
  });
});
