// ladder-heal.test.js — [P0 2026-11-06] 883410 名单源降级补救的纯函数回归锁
//
// 锁住两件「常识级」事实：
//   ① 真正的 883410 名单必须写 source='worker' / obs_auto_added=false / code 合法、去重；
//   ② 9:25 名单锁定窗口边界与 morning-workflow 一致。
// ★ 2026-12-07：兜底名单已彻底删除（pickFallbackWatchlistRows / allowFallback 不再存在）。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MIN_LADDER_ROWS,
  isMorningWindow, buildLadderWatchlistRows
} from './ladder-heal.js';

const TODAY = '2026-11-06';
const NOW = '2026-11-06T01:25:10.000Z';

// beijingNow() 返回的 Date 用 getUTCHours() 直接读出北京小时（见 morning-workflow 同款写法），
// 所以这里构造的 Date 的 UTC 小时就应当是「北京小时」，不要再减 8。
function bj(h, m) {
  return new Date(Date.UTC(2026, 10, 6, h, m, 0));
}

describe('MIN 常量（上游残缺闸门）', () => {
  it('真实名单门槛不低于 30 只', () => {
    expect(MIN_LADDER_ROWS).toBeGreaterThanOrEqual(30);
  });
});

describe('isMorningWindow（9:25 名单锁定）', () => {
  it('09:24 不算、09:25 与 09:40 算、09:41 不算', () => {
    expect(isMorningWindow(bj(9, 24))).toBe(false);
    expect(isMorningWindow(bj(9, 25))).toBe(true);
    expect(isMorningWindow(bj(9, 40))).toBe(true);
    expect(isMorningWindow(bj(9, 41))).toBe(false);
    expect(isMorningWindow(bj(16, 0))).toBe(false);
  });
});

describe('buildLadderWatchlistRows（真实名单）', () => {
  it('过滤无名 / 非法 code，按 name 去重，行形状与 9:25 worker 落库一致', () => {
    const rows = buildLadderWatchlistRows([
      { name: '大连友谊', code: '000679' },
      { name: '大连友谊', code: '000679' },
      { name: '缺码票', code: '' },
      { name: '坏码票', code: 'ABC' },
      { name: '', code: '600000' },
      null,
      { name: '大千生态', code: '603955' }
    ], TODAY, NOW, 'worker');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      date: TODAY, stock: '大连友谊', code: '000679',
      source: 'worker', obs_auto_added: false,
      updated_at: NOW, updated_by: 'auto-fetch-worker'
    });
    expect(rows[1].stock).toBe('大千生态');
  });

  it('空输入 ⇒ 空数组（绝不凭空造行）', () => {
    expect(buildLadderWatchlistRows([], TODAY, NOW, 'worker')).toEqual([]);
    expect(buildLadderWatchlistRows(null, TODAY, NOW, 'worker')).toEqual([]);
  });
});

// ============================================================================
// [NO-FALLBACK 2026-12-07 用户口径] 静态锁：兜底名单必须【彻底不存在】，不是「默认关闭」。
//
// 现场（12-07 实测）：883410 超时 ⇒ 落库 187 行 12-04 的名单，第一页写着「名单源不可用」，
// 常规组却仍显示 187 只 ⇒ 与同花顺软件真实数量对不上，名单混源。
// 用户原话：「如果抓不到数据，就要空着……当天实时抓取不能这样，会搞混数据源」。
//
// ⛔ 锁的是【代码里不存在兜底能力】：`pickFallbackWatchlistRows` / `MIN_FALLBACK_ROWS` /
//    `allowFallback` / `worker-fallback` 都不许再出现在生产逻辑里。
//    若将来又报「常规组空白」，正解是修 883410 取数链路，⛔ 不许再加回写兜底名单。
// ============================================================================
describe('NO-FALLBACK 静态锁（兜底名单能力已删除，883410 抓不到 ⇒ 严格空着）', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const wfSrc = readFileSync(join(dir, 'morning-workflow.js'), 'utf8');
  const healSrc = readFileSync(join(dir, 'ladder-heal.js'), 'utf8');
  const recheckSrc = readFileSync(join(dir, 'ladder-recheck.js'), 'utf8');

  it('ladder-heal 不再有兜底函数 / 常量 / 分支', () => {
    expect(healSrc).not.toContain('pickFallbackWatchlistRows');
    expect(healSrc).not.toContain('MIN_FALLBACK_ROWS');
    expect(healSrc).not.toContain('allowFallback');
    expect(healSrc).not.toContain("source: 'worker-fallback'");
  });

  it('ladder26（9:26）也不许写兜底名单', () => {
    expect(recheckSrc).not.toContain('pickFallbackWatchlistRows');
    expect(recheckSrc).not.toContain('MIN_FALLBACK_ROWS');
    expect(recheckSrc).not.toContain("source: 'worker-fallback'");
  });

  it('morning-workflow 不再传兜底参数 / 不带兜底候选', () => {
    const at = wfSrc.indexOf('healLadderWatchlist(env');
    expect(at).toBeGreaterThan(-1);
    const callSite = wfSrc.slice(at, at + 400);
    expect(callSite).not.toContain('allowFallback');
    expect(callSite).not.toContain('prevRows');
    expect(wfSrc).not.toContain('fallbackCandidates');
  });
});
