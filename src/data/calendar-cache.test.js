// calendar-cache.test.js — 交易日历内存缓存单元的行为锁 + 静态锁
//
// [CALENDAR-CACHE 2026-12-06] 用户第二次报障「设好假期 → 切个日期回来就白」。
//   根因不是存储，是**内存缓存单元被重建清空**：
//     · loadAllData() 在 hasPartitioned 分支每次重建都重新 JSON.parse localStorage，
//       键缺失/坏 JSON/Quota 写失败 ⇒ 静默变 []；
//     · 在 else 分支直接硬编码 `holidays: [], tradingDays: []`；
//     · replaceHolidayCaches 赋新数组 ⇒ 缓存单元与 allData 分裂。
//   三者叠加的结果：任何一次 `state.allData = null; loadAllData()`（每次 Realtime 推送 /
//   手动拉云 / 切回前台自愈都会触发）都等于「假期清零」。
//
//   这组测试既锁纯函数（播种/原地替换的语义），也锁**调用形态**（防止有人把判据拆回去）：
//   ⚠️ 静态锁前必须 stripComments() —— 项目里这些函数的注释大量引用被禁止的旧写法，
//      直接对原文 not.toMatch 会把自己的说明文字判成违规（2026-11-25 已踩过一次）。

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  CALENDAR_CACHE_KEYS,
  coerceDateList,
  ensureCalendarCache,
  replaceInPlace,
} from './calendar-cache.js';

/** 去掉 // 行注释与 /* *\/ 块注释，只留可执行代码（静态锁只看代码形态，不看说明文字） */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, '$1'))
    .join('\n');
}

const SUPABASE_CLIENT_SRC = stripComments(
  readFileSync(new URL('./supabase-client.js', import.meta.url), 'utf8')
);
const TDAY_HELPERS_SRC = stripComments(
  readFileSync(new URL('../logic/date/trading-day-helpers.js', import.meta.url), 'utf8')
);

describe('calendar-cache · coerceDateList（把本地原文收敛成干净数组）', () => {
  it('null / undefined / 空串 一律返回空数组', () => {
    expect(coerceDateList(null)).toEqual([]);
    expect(coerceDateList(undefined)).toEqual([]);
    expect(coerceDateList('')).toEqual([]);
  });

  it('坏 JSON 返回空数组而不是抛错（§10 读失败不许把调用方炸掉）', () => {
    expect(coerceDateList('{not json')).toEqual([]);
    expect(coerceDateList('{"a":1}')).toEqual([]); // 合法 JSON 但不是数组
  });

  it('解析 JSON 字符串数组，并丢弃空值/非字符串元素', () => {
    expect(coerceDateList('["2026-02-16","2026-02-17"]')).toEqual([
      '2026-02-16',
      '2026-02-17',
    ]);
    expect(coerceDateList('["2026-02-16",null,"",3,{"x":1}]')).toEqual(['2026-02-16']);
  });

  it('直接传数组也走同一条收敛路径', () => {
    expect(coerceDateList(['2026-02-16', null, ''])).toEqual(['2026-02-16']);
    expect(coerceDateList([])).toEqual([]);
  });
});

describe('calendar-cache · ensureCalendarCache（只播种一次，引用固定）', () => {
  it('prev 已是数组 ⇒ 原样返回同一个引用，绝不拿磁盘值覆盖内存', () => {
    const prev = ['2026-02-16'];
    const got = ensureCalendarCache(prev, '["2026-01-01"]');
    expect(got).toBe(prev);
    expect(got).toEqual(['2026-02-16']);
  });

  it('prev 是**空数组**也算已初始化（用户主动清空后不许复活旧值）', () => {
    const prev = [];
    const got = ensureCalendarCache(prev, '["2026-02-16"]');
    expect(got).toBe(prev);
    expect(got).toEqual([]);
  });

  it('prev 未初始化（null/undefined）⇒ 从原文播种', () => {
    expect(ensureCalendarCache(null, '["2026-02-16"]')).toEqual(['2026-02-16']);
    expect(ensureCalendarCache(undefined, '["2026-02-16"]')).toEqual(['2026-02-16']);
  });

  it('未初始化 + 本机没有该键 ⇒ 空数组（冷启动，之后由云端覆盖表重建）', () => {
    expect(ensureCalendarCache(null, null)).toEqual([]);
  });

  it('两个键各自独立，互不当初始化依据', () => {
    const hol = ['2026-02-16'];
    expect(ensureCalendarCache(hol, null)).toBe(hol);
    expect(ensureCalendarCache(null, '[]')).toEqual([]);
    expect(CALENDAR_CACHE_KEYS).toEqual(['holidays', 'tradingDays']);
  });
});

describe('calendar-cache · replaceInPlace（保住引用，避免与 allData 分裂）', () => {
  it('原地替换内容且引用不变', () => {
    const target = ['old'];
    const got = replaceInPlace(target, ['2026-02-16', '2026-02-17']);
    expect(got).toBe(target);
    expect(target).toEqual(['2026-02-16', '2026-02-17']);
  });

  it('清空也是原地（length 归零）', () => {
    const target = ['2026-02-16'];
    replaceInPlace(target, []);
    expect(target).toEqual([]);
  });

  it('target 不是数组时退化为拷贝，不抛错', () => {
    expect(replaceInPlace(null, ['2026-02-16'])).toEqual(['2026-02-16']);
    expect(replaceInPlace(undefined, null)).toEqual([]);
  });

  it('新内容里的脏元素同样被过滤（复用 coerceDateList，不做第二套口径）', () => {
    const target = ['x'];
    replaceInPlace(target, ['2026-02-16', null, '', 7]);
    expect(target).toEqual(['2026-02-16']);
  });
});

describe('静态锁 · loadAllData 重建不得再清空日历（防止退回旧写法）', () => {
  it('两个日历键必须走 _calendarCache() 一等缓存', () => {
    expect(SUPABASE_CLIENT_SRC).toMatch(/_calendarCache\('holidays'\)/);
    expect(SUPABASE_CLIENT_SRC).toMatch(/_calendarCache\('tradingDays'\)/);
  });

  it('⛔ 不得再出现「重建时硬编码空数组」的写法', () => {
    expect(SUPABASE_CLIENT_SRC).not.toMatch(/holidays:\s*\[\]/);
    expect(SUPABASE_CLIENT_SRC).not.toMatch(/tradingDays:\s*\[\]/);
  });

  it('⛔ 不得再对这两个键做「每次重建都重新 JSON.parse localStorage」的通用分支', () => {
    // 通用分支只允许把非日历键交给 JSON.parse；日历键必须在上方 return 掉。
    expect(SUPABASE_CLIENT_SRC).toMatch(
      /if\s*\(key === 'holidays' \|\| key === 'tradingDays'\)\s*\{\s*state\.allData\[key\] = _calendarCache\(key\);\s*return;/
    );
  });

  it('replaceHolidayCaches 必须原地替换（⛔ 不许赋新数组）', () => {
    expect(TDAY_HELPERS_SRC).toMatch(/replaceInPlace\(data\.holidays,/);
    expect(TDAY_HELPERS_SRC).toMatch(/replaceInPlace\(data\.tradingDays,/);
    expect(TDAY_HELPERS_SRC).not.toMatch(/data\.holidays = Array\.isArray\(holidays\)/);
    expect(TDAY_HELPERS_SRC).not.toMatch(/data\.tradingDays = Array\.isArray\(tradingDays\)/);
  });

  it('getHolidays / getTradingDays 的兜底必须指回缓存单元，⛔ 不许新建空数组', () => {
    expect(TDAY_HELPERS_SRC).toMatch(/data\.holidays = Array\.isArray\(state\._holidaysMemCache\)/);
    expect(TDAY_HELPERS_SRC).toMatch(
      /data\.tradingDays = Array\.isArray\(state\._tradingDaysMemCache\)/
    );
    expect(TDAY_HELPERS_SRC).not.toMatch(/if \(!data\.holidays\) data\.holidays = \[\]/);
    expect(TDAY_HELPERS_SRC).not.toMatch(/if \(!data\.tradingDays\) data\.tradingDays = \[\]/);
  });

  it('toggleHoliday 必须经 getHolidays()/getTradingDays() 取同一个数组', () => {
    expect(TDAY_HELPERS_SRC).toMatch(/const hol = getHolidays\(\);/);
    expect(TDAY_HELPERS_SRC).toMatch(/const td = getTradingDays\(\);/);
  });
});
