// pool-window-load.test.js — [POOL-WINDOW-LOAD 2026-11-30] 「20日/30日补位」候选池窗口按需补拉的锁
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 用户 2026-11-30 报障（逐字）
//   「7月23日的题材量比买点侧有星网锐捷……我在早盘竞价看板打开20日toggle也没看见这只股票啊，
//     怎么回事，提示和我看到的不一样。……感觉选股侧，和早盘竞价看板的股票列表不同步啊，
//     还是数据层没有统一口径，你检查下，并修复过来，可能数据层是对的，但是显示不出？所以没同步？」
//
// 实测（真实库 07-23）：
//   · `stock_range20_pct` 929 行、`market_metrics(auction)` 417 行/天 ⇒ **数据层是对的**；
//   · 星网锐捷 20日涨幅 81.42% = 全池第 4、主板第 3，且窗口内真名单里出现 10 天
//     （够 RANGE20_LEADER_MIN_LEGS=6）⇒ 按设计**本该**被「20日涨幅前五补位」注入看板；
//   · 但候选池只从内存读（`_getAuctionFormalRowsForDate`），而复盘 07-23 时它的 20 日窗口
//     （06-26~07-23）一天都不在内存 ⇒ `pool.length === 0` ⇒ 补位区块「本次不产出」
//     ⇒ 看板上找不到它，而买点侧走云端 `stock_range20_pct` 照样能选到 ⇒ 「两边不同步」。
//
// 本文件锁死两件事：
//   ① 行为：`ensureAuctionDatesLoaded` 幂等 / 每日期只试一次 / 失败不抛不重试 / 并发共享同一次请求；
//   ② 接线：range20-leaders 与 range30-leaders **必须先补拉窗口名单、再建候选池**
//      （顺序反了 = 池仍为空，本 bug 原样复发；这是纯静态可判的顺序，不依赖运行时数据）。
// ══════════════════════════════════════════════════════════════════════════════════════
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const pullMock = vi.hoisted(() => vi.fn());
vi.mock('../../data/watchlist-and-metrics.js', () => ({
  pullAuctionMarketDataForDate: pullMock
}));

import {
  ensureAuctionDatesLoaded,
  _resetPoolWindowLoadMemo,
  _resetAuctionDateLoaderMemo
} from './auction-pull-window.js';
import { state } from '../app-state.js';

const ROOT = path.resolve(__dirname, '../../..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

beforeEach(() => {
  pullMock.mockReset();
  _resetPoolWindowLoadMemo();
  _resetAuctionDateLoaderMemo();
  state._auctionMemCache = {};
});

describe('ensureAuctionDatesLoaded — 候选池窗口按需补拉', () => {
  it('全部已在内存 ⇒ 一个请求都不发（幂等）', async () => {
    state._auctionMemCache = { '2026-07-01': [], '2026-07-02': [] };
    const r = await ensureAuctionDatesLoaded(['2026-07-01', '2026-07-02']);
    expect(pullMock).not.toHaveBeenCalled();
    expect(r).toEqual({ asked: 0, loaded: 0, notLoaded: 0 });
  });

  it('缺 3 天 ⇒ 每天各拉一次，loaded 计数正确（去重）', async () => {
    pullMock.mockImplementation(async (d) => { state._auctionMemCache[d] = []; });
    const r = await ensureAuctionDatesLoaded(
      ['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-01'],   // 重复项只算一次
      { concurrency: 2 }
    );
    expect(pullMock).toHaveBeenCalledTimes(3);
    expect([...new Set(pullMock.mock.calls.map((c) => c[0]))].sort())
      .toEqual(['2026-07-01', '2026-07-02', '2026-07-03']);
    expect(r).toEqual({ asked: 3, loaded: 3, notLoaded: 0 });
  });

  it('§32：同一会话第二次调用不再发请求（失败也记账，⛔ 不重试）', async () => {
    pullMock.mockRejectedValue(new Error('boom'));
    const first = await ensureAuctionDatesLoaded(['2026-07-01']);
    expect(first.notLoaded).toBe(1);
    expect(pullMock).toHaveBeenCalledTimes(1);

    const second = await ensureAuctionDatesLoaded(['2026-07-01']);
    expect(pullMock).toHaveBeenCalledTimes(1);       // 没有第二轮
    expect(second.asked).toBe(1);                    // 仍报告「缺」，但不打网络
    expect(second.loaded).toBe(0);
  });

  it('§10：单天补拉失败不抛给调用方（补位区块按现有内存继续）', async () => {
    pullMock.mockImplementation(async (d) => {
      if (d === '2026-07-02') throw new Error('network down');
      state._auctionMemCache[d] = [];
    });
    await expect(ensureAuctionDatesLoaded(['2026-07-01', '2026-07-02'])).resolves.toEqual({
      asked: 2, loaded: 1, notLoaded: 1
    });
  });

  it('§32：并发两次调用，同一天只产生一次请求', async () => {
    let inflightPeak = 0;
    pullMock.mockImplementation(async (d) => {
      inflightPeak++;
      await new Promise((r) => setTimeout(r, 5));
      state._auctionMemCache[d] = [];
      inflightPeak--;
    });
    await Promise.all([
      ensureAuctionDatesLoaded(['2026-07-01', '2026-07-02']),
      ensureAuctionDatesLoaded(['2026-07-01', '2026-07-02'])
    ]);
    expect(pullMock).toHaveBeenCalledTimes(2);        // 两天各一次，不是四次
    expect(inflightPeak).toBeLessThanOrEqual(2);
  });

  it('空入参 / null ⇒ 安全返回，不发请求', async () => {
    await expect(ensureAuctionDatesLoaded([])).resolves.toEqual({ asked: 0, loaded: 0, notLoaded: 0 });
    await expect(ensureAuctionDatesLoaded(null)).resolves.toEqual({ asked: 0, loaded: 0, notLoaded: 0 });
    expect(pullMock).not.toHaveBeenCalled();
  });
});

describe('接线锁 — 两个补位模块必须先补拉窗口名单、再建候选池', () => {
  const CASES = [
    { rel: 'src/logic/auction/range20-leaders.js', anchor: 'const probeRowsByDate = _formalRowsByDate(probeDates);' },
    { rel: 'src/logic/auction/range30-leaders.js', anchor: 'const rowsByDate = _formalRowsByDate(poolDates);' }
  ];

  CASES.forEach(({ rel, anchor }) => {
    it(rel + '：导入并使用 ensureAuctionDatesLoaded', () => {
      const src = readSrc(rel);
      expect(src).toContain("import { ensureAuctionDatesLoaded } from './auction-pull-window.js';");
      expect(src).toContain('await ensureAuctionDatesLoaded(');
      // ⛔ 不许用「裸标识符是否出现」判断（正当地在注释里提到它也会被判违规，§静态锁纪律）
      expect(src.indexOf('await ensureAuctionDatesLoaded(')).toBeGreaterThan(0);
    });

    it(rel + '：补拉调用必须排在 _formalRowsByDate 建池之前', () => {
      const src = readSrc(rel);
      const iLoad = src.indexOf('await ensureAuctionDatesLoaded(');
      const iPool = src.indexOf(anchor);
      expect(iLoad).toBeGreaterThan(0);
      expect(iPool).toBeGreaterThan(0);
      expect(iLoad).toBeLessThan(iPool);
    });
  });

  it('补拉只针对「索引未就绪」的日期（⛔ 不无脑重拉已就绪的日期）', () => {
    ['src/logic/auction/range20-leaders.js', 'src/logic/auction/range30-leaders.js'].forEach((rel) => {
      const src = readSrc(rel);
      expect(src).toMatch(/_needLoad = [\s\S]{0,220}_isAuctionWatchlistIndexReady\(d\)/);
    });
  });
});
