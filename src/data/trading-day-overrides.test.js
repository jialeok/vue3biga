// trading-day-overrides.test.js — 假期标注的「云端 blob → 本机缓存」准入判据（回归锁）
//
// [HOLIDAY-CLOBBER 2026-12-06 用户报障]
//   「顶栏日期栏标好的假期红点，切到别的历史日期复盘再切回来就变白，根本没长久存起来」
//   真根因：auction-sync-pull 的 blob 回写段【无条件】用云端 user_data.data.holidays 覆盖
//   localStorage 里的日历缓存。而 pullFromCloud 会在 bootstrap / 每次 Realtime 推送 / 手动拉云时执行，
//   blob 里的 holidays 又常年是残缺旧值（实测只剩 1-01/1-02）⇒ 标一次就被冲一次。
//
// 本文件锁两件事：
//   ① 纯函数判据本身的行为（本机没有才播种；已有值一律不覆盖）；
//   ② 调用形态（避免有人把判据拆掉、退回无条件覆盖）—— §静态锁：锁调用/导入形态，⛔ 不断言注释。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { shouldMirrorLegacyCalendarBlob, pickLegacyCalendarMirrors, LEGACY_CALENDAR_BLOB_KEYS } from './trading-day-overrides.js';

describe('shouldMirrorLegacyCalendarBlob — 只允许冷启动播种', () => {
  it('本机没有这份缓存（null/undefined）⇒ 允许播种', () => {
    expect(shouldMirrorLegacyCalendarBlob(null)).toBe(true);
    expect(shouldMirrorLegacyCalendarBlob(undefined)).toBe(true);
  });

  it('本机已有任何值（含空数组字面量）⇒ 一律不覆盖', () => {
    expect(shouldMirrorLegacyCalendarBlob('[]')).toBe(false);
    expect(shouldMirrorLegacyCalendarBlob('["2026-01-01","2026-01-02"]')).toBe(false);
    expect(shouldMirrorLegacyCalendarBlob('["2026-02-16","2026-02-17","2026-02-18","2026-02-19","2026-02-20","2026-02-23"]')).toBe(false);
  });
});

describe('pickLegacyCalendarMirrors — 本次 pull 该写哪些日历键', () => {
  const cloud = { holidays: ['2026-01-01', '2026-01-02'], tradingDays: ['2025-08-11'] };

  it('本机两个键都在 ⇒ 一条都不写（稳态：Realtime 推送再多次也不会冲掉用户标的春节假期）', () => {
    const reads = { holidays: '["2026-02-16","2026-02-23"]', tradingDays: '["2025-08-11"]' };
    expect(pickLegacyCalendarMirrors(cloud, (k) => reads[k])).toEqual([]);
  });

  it('本机完全为空（新设备）⇒ 两个键都用 blob 播种', () => {
    const out = pickLegacyCalendarMirrors(cloud, () => null);
    expect(out).toEqual([
      { key: 'holidays', value: cloud.holidays },
      { key: 'tradingDays', value: cloud.tradingDays }
    ]);
  });

  it('只有 tradingDays 缺失 ⇒ 只播种那一个键', () => {
    const out = pickLegacyCalendarMirrors(cloud, (k) => (k === 'tradingDays' ? null : '["2026-02-16"]'));
    expect(out).toEqual([{ key: 'tradingDays', value: cloud.tradingDays }]);
  });

  it('blob 里没有该字段 ⇒ 不写（不用 undefined 覆盖）', () => {
    expect(pickLegacyCalendarMirrors({ tradingDays: [] }, () => null)).toEqual([{ key: 'tradingDays', value: [] }]);
    expect(pickLegacyCalendarMirrors({}, () => null)).toEqual([]);
    expect(pickLegacyCalendarMirrors(null, () => null)).toEqual([]);
  });

  it('只碰这两个日历键，⛔ 不越界去镜像业务数据键', () => {
    const noisy = { holidays: [], tradingDays: [], stocks: { a: 1 }, auction: {}, rank: {} };
    const keys = pickLegacyCalendarMirrors(noisy, () => null).map((m) => m.key);
    expect(keys).toEqual(['holidays', 'tradingDays']);
    expect(LEGACY_CALENDAR_BLOB_KEYS).toEqual(['holidays', 'tradingDays']);
  });
});

describe('auction-sync-pull —— 调用形态静态锁', () => {
  const SRC = readFileSync(new URL('../logic/workflows/auction-sync-pull.js', import.meta.url), 'utf8');

  it('必须从 Data 层导入判据，并在写 localStorage 之前调用它', () => {
    expect(SRC).toMatch(/import\s*\{[^}]*pickLegacyCalendarMirrors[^}]*\}\s*from\s*'\.\.\/\.\.\/data\/trading-day-overrides\.js'/);
    expect(SRC).toMatch(/pickLegacyCalendarMirrors\(cloudObj,\s*function\s*\(key\)/);
  });

  it('不得再出现「云端 blob 无条件覆盖本机日历缓存」的旧形态', () => {
    // 旧形态：遍历 moduleKeys，命中 _localStorageFallbackKeys 且 cloudObj[key] !== undefined 就直接 setItem
    expect(SRC).not.toMatch(/_localStorageFallbackKeys\.indexOf\(key\)\s*!==\s*-1\s*&&\s*cloudObj\[key\]\s*!==\s*undefined/);
  });
});
