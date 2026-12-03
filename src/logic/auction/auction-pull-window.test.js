// auction-pull-window.test.js
// ★★ [EMPTY-RETRY 2026-12-03 用户报障「切到历史日期后常规组整块消失」] ★★
//
// 事故形状（用户 2026-10-20 截图）：
//   龙头组 6 + 20日补位 1 + 观察组 4 = 11 行，**常规组 0 行**；
//   而数据库里那天 auction_watchlist 有 77 行。
// ⇒ 当日正式名单没进内存，renderList 只剩注入的壳行。
//
// 根因之一：旧版 `ensureAuctionDateDataLoaded` 见到 `state._auctionMemCache[date]`
// 是数组就直接判「已加载」，**哪怕它是读失败写进去的空数组** ⇒ 该日永远不再补拉。
// 这是 §10「读取失败 ≠ 空数据」的教科书级违规。
//
// 本文件锁住：空数组必须触发补拉；真实云端确认为空后才允许不再重试。

import { describe, it, expect, vi, beforeEach } from 'vitest';

const pullMock = vi.fn();
vi.mock('../../data/watchlist-and-metrics.js', () => ({
  pullAuctionMarketDataForDate: (...a) => pullMock(...a),
}));

vi.mock('../../stores/eventBus.js', () => ({ _emit: vi.fn() }));
vi.mock('../../data/debug-log.js', () => ({ _dbgLog: vi.fn() }));

import { ensureAuctionDateDataLoaded } from './auction-pull-window.js';
import { state } from '../app-state.js';

function setCache(date, value) {
  if (!state._auctionMemCache) state._auctionMemCache = {};
  if (value === undefined) delete state._auctionMemCache[date];
  else state._auctionMemCache[date] = value;
}

describe('ensureAuctionDateDataLoaded · 空数组不得被当成「已加载」（§10）', () => {
  beforeEach(() => {
    pullMock.mockReset();
    pullMock.mockResolvedValue(undefined);
    if (state._auctionMemCache) {
      Object.keys(state._auctionMemCache).forEach(k => delete state._auctionMemCache[k]);
    }
    // 模块内的 _loadedOnce / _emptyConfirmed 是闭包集合；用不同的日期避免相互污染。
  });

  it('内存里没有该日期 ⇒ 调用一次补拉', async () => {
    const d = '2026-10-20';
    setCache(d, undefined);
    const did = await ensureAuctionDateDataLoaded(d);
    expect(did).toBe(true);
    expect(pullMock).toHaveBeenCalledTimes(1);
    expect(pullMock).toHaveBeenCalledWith(d);
  });

  it('★ 内存里是【空数组】⇒ 仍必须补拉（旧实现在这里永久卡死）', async () => {
    const d = '2026-10-21';
    setCache(d, []);
    const did = await ensureAuctionDateDataLoaded(d);
    expect(did).toBe(true);
    expect(pullMock).toHaveBeenCalledTimes(1);
    expect(pullMock).toHaveBeenCalledWith(d);
  });

  it('内存里是【非空数组】⇒ 不补拉（幂等，§32 禁止重复请求）', async () => {
    const d = '2026-10-22';
    setCache(d, [{ stock: '莱美药业', date: d }]);
    const did = await ensureAuctionDateDataLoaded(d);
    expect(did).toBe(false);
    expect(pullMock).not.toHaveBeenCalled();
  });

  it('补拉后仍是空数组 ⇒ 云端确认为空，第二次不再重复请求', async () => {
    const d = '2026-10-23';
    setCache(d, []);
    // 第 1 次：空数组触发补拉，拉完依旧空 ⇒ 记入 _emptyConfirmed
    expect(await ensureAuctionDateDataLoaded(d)).toBe(true);
    expect(pullMock).toHaveBeenCalledTimes(1);
    // 第 2 次：已经确认过云端为空 ⇒ 不再请求
    expect(await ensureAuctionDateDataLoaded(d)).toBe(false);
    expect(pullMock).toHaveBeenCalledTimes(1);
  });

  it('补拉抛错 ⇒ 不标记已加载，下次仍可重试（失败不许伪装成空数据）', async () => {
    const d = '2026-10-24';
    setCache(d, undefined);
    pullMock.mockRejectedValueOnce(new Error('network down'));
    expect(await ensureAuctionDateDataLoaded(d)).toBe(false);
    expect(pullMock).toHaveBeenCalledTimes(1);
    pullMock.mockResolvedValueOnce(undefined);
    expect(await ensureAuctionDateDataLoaded(d)).toBe(true);
    expect(pullMock).toHaveBeenCalledTimes(2);
  });
});
