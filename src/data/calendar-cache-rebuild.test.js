// calendar-cache-rebuild.test.js — 【真实重建】回归锁
//
// [CALENDAR-CACHE 2026-12-06] 这条测试是本次修复的**唯一验收标准**：
//   用户标的假期，必须能在任意一次 `state.allData = null; loadAllData()` 之后仍然存在。
//   那条重建路径是高频路径（pullFromCloud 每次 Realtime 推送 / 手动拉云 / 切回前台自愈），
//   之前的写法在这里必然把 holidays 清成 [] —— 于是「设好 → 切个日期 → 回来就白」。
//
// 与 calendar-cache.test.js 的分工：
//   · 那个文件锁纯函数语义 + 代码形态；
//   · 本文件锁**端到端行为**：真的去重建内存缓存，看假期还在不在、引用是不是同一个。
//     ⛔ 不要用「模拟一遍逻辑」代替真实重建，那正是前一轮打了两次补丁还漏的原因。

import { describe, it, expect, beforeEach, vi } from 'vitest';

// 先把 localStorage 装上（supabase-client 在模块加载期就会读它）
const _store = new Map();
globalThis.localStorage = {
  getItem: (k) => (_store.has(k) ? _store.get(k) : null),
  setItem: (k, v) => _store.set(k, String(v)),
  removeItem: (k) => _store.delete(k),
  clear: () => _store.clear(),
};

// 这些模块在 supabase-client 的 import 链上会发请求 / 依赖浏览器环境，测试里全部隔离掉。
vi.mock('./auction-data.js', () => ({
  _setGetSupabaseFn: vi.fn(),
  normalizeAuctionNotes: vi.fn(),
  pullAuctionFromTable: vi.fn(async () => {}),
  _isAuctionWatchlistIndexReady: () => true,
}));
vi.mock('./session-and-shield.js', () => ({
  _setGetStocksDataFn: vi.fn(),
  syncStocksDataToStore: vi.fn(),
}));
vi.mock('./debug-log.js', () => ({ _dbgLog: vi.fn() }));
vi.mock('./net-activity.js', () => ({
  netTrackedFetch: vi.fn(),
  netInFlight: () => 0,
  netTrack: (p) => p,
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: () => ({}) }) }));

const { loadAllData, _moduleKey } = await import('./supabase-client.js');
const { state } = await import('../logic/app-state.js');
const { getHolidays, isTradingDay } = await import('../logic/date/trading-day-helpers.js');

function resetState(holidaysRaw) {
  state.DATA_VERSION = 'v42';
  state.allData = null;
  state._allDataLastRebuildAt = null;
  state._holidaysMemCache = null;
  state._tradingDaysMemCache = null;
  // 真实环境里这个函数由 app-core-init.js#initAppCore 挂到 state 上；单测没有启动序列，给个空实现。
  state._migrateFromV41 = () => false;
  _store.clear();
  // 关键：**不写** stockApp_v42_stocks —— 现代安装（模块已拆表）本来就没有这个键，
  //   loadAllData 会走 else 分支（正是旧代码硬编码 `holidays: []` 的那条）。
  if (holidaysRaw !== undefined) {
    _store.set(_moduleKey('holidays'), holidaysRaw);
  }
}

describe('loadAllData 重建 · 假期必须活着（本轮修复的验收标准）', () => {
  beforeEach(() => resetState('["2026-01-01","2026-01-02"]'));

  it('冷启动从 localStorage 播种一次', () => {
    const data = loadAllData();
    expect(data.holidays).toEqual(['2026-01-01', '2026-01-02']);
  });

  it('★ 标一条假期 → 强制重建 → 假期仍在（旧写法在这里会变空）', () => {
    const data = loadAllData();
    data.holidays.push('2026-02-16'); // 等价于 toggleHoliday 的原地 push
    expect(isTradingDay('2026-02-16')).toBe(false);

    state.allData = null; // ← Realtime 推送 / 手动拉云都会走这一步
    loadAllData();

    expect(getHolidays()).toContain('2026-02-16');
    expect(isTradingDay('2026-02-16')).toBe(false); // 顶栏徽标应是红「休」
  });

  it('★ 重建后是**同一个数组引用**（缓存单元不分裂）', () => {
    const first = loadAllData().holidays;
    state.allData = null;
    const second = loadAllData().holidays;
    expect(second).toBe(first);
    expect(state._holidaysMemCache).toBe(first);
  });

  it('★ 本机没有 holidays 键（全新设备）时也不会把缓存清空', () => {
    const data = loadAllData();
    data.holidays.push('2026-02-16');

    _store.delete(_moduleKey('holidays')); // 模拟键被清 / 从未写过
    state.allData = null;
    loadAllData();

    expect(getHolidays()).toContain('2026-02-16');
  });

  it('★ localStorage 里是坏 JSON 时沿用内存缓存，不清空（§10 读失败 ≠ 空）', () => {
    const data = loadAllData();
    data.holidays.push('2026-02-16');

    _store.set(_moduleKey('holidays'), '{broken');
    state.allData = null;
    loadAllData();

    expect(getHolidays()).toContain('2026-02-16');
  });

  it('★ 用户主动清空后不会被旧磁盘值复活（空数组也算已初始化）', () => {
    const data = loadAllData();
    data.holidays.length = 0; // toggleHoliday 取消假期后的形态

    state.allData = null;
    loadAllData();

    expect(getHolidays()).toEqual([]); // 磁盘里还留着 ["2026-01-01",...]，但不许复活
  });

  it('tradingDays 与 holidays 同款保护（两键各自独立）', () => {
    const data = loadAllData();
    data.tradingDays.push('2026-10-08');

    state.allData = null;
    loadAllData();

    expect(loadAllData().tradingDays).toEqual(['2026-10-08']);
    expect(loadAllData().holidays).toEqual(['2026-01-01', '2026-01-02']);
  });

  it('旧版分区路径（存在 stocks 键）里日历同样走缓存，不再每次重新 parse', () => {
    _store.set(_moduleKey('stocks'), '{}');
    state.allData = null;
    state._holidaysMemCache = null;
    const data = loadAllData();
    expect(data.holidays).toEqual(['2026-01-01', '2026-01-02']);

    data.holidays.push('2026-02-16');
    _store.set(_moduleKey('holidays'), '["2026-01-01"]'); // 磁盘被弄脏
    state.allData = null;
    loadAllData();
    expect(getHolidays()).toContain('2026-02-16');
  });
});
