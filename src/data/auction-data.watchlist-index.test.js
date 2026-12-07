// auction-data.watchlist-index.test.js —— [INDEX-EMPTY-GUARD 2026-12-03]
// 用户报障：每天早盘竞价看板只剩龙头组 / 观察组 / 补位壳行，常规组整块空白。
// 根因：窗口拉取时 auction_watchlist 读失败、market_metrics 成功，旧代码仍把
// 「空的正式成员索引」写成已就绪 ⇒ getTodayGroupList 按空名单把全部正式成员过滤掉。
// 本用例固化「读失败 ≠ 空名单」这条 §10 红线。
import { describe, it, expect } from 'vitest';
import { resolveWatchlistIndexWrite } from './watchlist-index-guard.js';

describe('窗口拉取：正式成员索引写入判据', () => {
  it('名单读取成功 → 用本轮索引覆盖（正常日）', () => {
    const s = new Set(['利君股份', '鹿山新材']);
    expect(resolveWatchlistIndexWrite(true, false, s)).toEqual({ mode: 'replace', set: s });
  });

  it('名单读取成功但当天云端确实 0 行 → 仍写空集合（真实空日，保留原语义）', () => {
    const r = resolveWatchlistIndexWrite(true, false, undefined);
    expect(r.mode).toBe('replace');
    expect(r.set.size).toBe(0);
  });

  it('名单读取失败且已有旧索引 → 保留旧索引，绝不覆盖成空集合', () => {
    expect(resolveWatchlistIndexWrite(false, true, new Set())).toEqual({ mode: 'keep' });
  });

  it('名单读取失败且此前未就绪 → 保持未就绪（让 §10 闸门退化返回原始行）', () => {
    expect(resolveWatchlistIndexWrite(false, false, new Set())).toEqual({ mode: 'absent' });
  });
});

// ============================================================================
// [NO-DERIVE 2026-12-07 用户报障] 名单为空时，⛔ 绝不用 market_metrics 的行反推正式成员。
//
// 现场：12-07 应用显示 214 只，同花顺软件里只有 77 只，第一页还写着「名单源不可用」。
// 元凶 = [INDEX-DERIVE 2026-12-04] 那段自愈：索引「就绪但空集」且有行时，
//   拿内存里的 214 行行情反推成正式成员索引 ⇒ 常规组列出 214 只。
//
// 为什么删它是安全的：12-04 那次自愈的动机「名单查询失败 ⇒ 空集」已被 [INDEX-EMPTY-GUARD] 修掉——
//   现在读取失败走 keep / absent，根本不会写出「就绪但空集」。能走到「就绪且空集」只有一种可能：
//   **auction_watchlist 查询成功、当天确实 0 个正式成员**（883410 抓不到时按用户口径严格留空）。
//   这种情况下反推 = 凭空造名单 = 混数据源，正是用户明确禁止的。
//
// ⛔ 锁的是【调用形态】：不许再出现「用 _derivedNames 反推」这段代码，且必须保留 NO-DERIVE 标记。
//    ⛔ 不锁裸词、也不锁注释里的说法（esbuild 会删注释）。
// ============================================================================
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

describe('NO-DERIVE 静态锁（名单为空 ⇒ 常规组空着，不从行情行反推）', () => {
  const src = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../logic/auction/auction-helpers.js'), 'utf8');

  it('不许再出现「按内存行反推正式成员索引」的实现', () => {
    expect(src).not.toContain('_derivedNames');
    expect(src).not.toContain('_indexDerived');
  });

  it('getTodayGroupList 的就绪判据必须直接等于原始索引状态（不掺反推结果）', () => {
    expect(src).toContain('const indexReady = _indexReadyRaw;');
  });

  it('必须保留 NO-DERIVE 标记，便于下次排查时知道这里为什么不做自愈', () => {
    expect(src).toContain('[NO-DERIVE 2026-12-07');
  });
});
