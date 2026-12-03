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
