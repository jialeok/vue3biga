// auction-pool.test.js — 「早盘竞价看板候选池」的回归护栏
//
// 锁住的判据（每一条对应一次真实事故或用户口径）：
//   ① 池 = 近 N 交易日【名单 ∪ 看板行】并集，去重（同一只票多日进榜只算一次）
//   ② ★ [TVRB-POOL-ALL-GRAY] 看板行必须进池 —— 尤其是「上屏了但不在名单里」的票：
//      龙头组壳行 / 30日补位壳行（用户原话：「还有那些不在今天的正式名单里，它也算是补的一种」）
//   ③ §10：索引未就绪的日期 ⇒ `complete=false` + 记进 `missing`，⛔ 不当成「这天没人」
//   ④ 有日期未就绪时 `complete` 必须为 false —— 调用方据此**不收窄**（残缺池会砍票）
//   ⑤ 看板行装配失败（computeAuctionBoardTotal 返回 null / 抛错）⇒ 退回纯名单，⛔ 不抛错、不砍票
//   ⑥ 窗口默认 20 个交易日、含当日（与「20日补」同义）
//   ⑦ 静态锁：`ensureTvrbAuctionBoard` / `ensureTvrbAuctionBoard30` 必须真的把池传给榜
//      （⛔ 只锁裸词会被正当的历史注释判成违规 —— 这里锁 import + 调用形态）

import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const mockStore = vi.hoisted(() => ({ ready: {}, sets: {}, board: {}, boardThrows: {} }));

vi.mock('../../data/watchlist-and-metrics.js', () => ({
  _isAuctionWatchlistIndexReady: (d) => Object.prototype.hasOwnProperty.call(mockStore.ready, d),
  _getAuctionWatchlistSet: (d) => mockStore.sets[d] || new Set()
}));
vi.mock('./auction-pull-window.js', () => ({
  ensureAuctionDatesLoaded: vi.fn(async () => ({ asked: 0, loaded: 0, notLoaded: 0 }))
}));
vi.mock('../../data/debug-log.js', () => ({ _dbgLog: () => {} }));
// ★ 看板行口径的唯一来源（= 看板顶部「合计 N 行」同一实现）。
//   这里 mock 成「返回 rows」，只为验证池是否把【不在名单里的壳行】也并进来。
vi.mock('./board-total-count.js', () => ({
  computeAuctionBoardTotal: (d) => {
    if (mockStore.boardThrows[d]) throw new Error('board boom');
    const rows = mockStore.board[d];
    if (!rows) return null;
    return { formal: 0, injected: 0, total: rows.length, rows: rows.map((n) => ({ stock: n })) };
  },
  // ★★ [PICK-GATE 2026-12-13 三修] 「行 → 名字集合」已收敛到 board-total-count.js（§6 唯一实现），
  //   候选池与题材量比取票闸门共用。与真实实现逐字同义：空 / 无 rows ⇒ null（§10 判不出）。
  boardRowNamesOfTotal: (total) => {
    if (!total || !Array.isArray(total.rows) || total.rows.length === 0) return null;
    const out = new Set();
    for (const r of total.rows) {
      const n = String((r && r.stock) || '').trim();
      if (n) out.add(n);
    }
    return out.size > 0 ? out : null;
  }
}));
// 交易日历在 node 单测环境里没有初始化 ⇒ `getRange20WindowDates` 会返回 []。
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
  ensureAuctionPoolLoaded,
  buildSameDayBoardPool,
  ensureSameDayBoardPool,
  _clearAuctionPoolMemo
} from './auction-pool.js';

function seed(map, board) {
  mockStore.ready = {};
  mockStore.sets = {};
  mockStore.board = board || {};
  mockStore.boardThrows = {};
  Object.keys(map).forEach((d) => {
    mockStore.ready[d] = true;
    mockStore.sets[d] = new Set(map[d]);
  });
}

beforeEach(() => {
  mockStore.ready = {};
  mockStore.sets = {};
  mockStore.board = {};
  mockStore.boardThrows = {};
  _clearAuctionPoolMemo();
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

describe('② 看板行必须进池（[TVRB-POOL-ALL-GRAY] 用户口径）', () => {
  it('不在名单里的龙头组壳行也在池里', () => {
    seed(
      { '2026-09-01': ['甲'] },
      { '2026-09-01': ['甲', '龙头壳甲', '观察壳乙'] }
    );
    const u = unionAuctionPool(['2026-09-01']);
    expect(u.names.has('龙头壳甲')).toBe(true);
    expect(u.names.has('观察壳乙')).toBe(true);
    expect(u.names.size).toBe(3);
  });

  it('30日补位壳行（从未进过名单）也在池里', () => {
    seed({ '2026-09-01': ['甲', '乙'] }, { '2026-09-01': ['甲', '乙', '三十日补位'] });
    const u = unionAuctionPool(['2026-09-01']);
    expect(u.names.has('三十日补位')).toBe(true);
  });

  it('看板行与名单重叠 ⇒ 去重，不重复计数', () => {
    seed({ '2026-09-01': ['甲', '乙'] }, { '2026-09-01': ['甲', '乙'] });
    const u = unionAuctionPool(['2026-09-01']);
    expect(u.names.size).toBe(2);
  });

  it('看板行 ⊇ 名单：池绝不比一修（纯名单）窄', () => {
    seed(
      { '2026-09-01': ['甲', '乙'], '2026-09-02': ['丙'] },
      { '2026-09-01': ['甲', '乙', 'X'], '2026-09-02': ['丙', 'Y', 'Z'] }
    );
    const u = unionAuctionPool(['2026-09-01', '2026-09-02']);
    const oneFix = new Set(['甲', '乙', '丙']);   // 一修口径 = 纯名单并集
    oneFix.forEach((n) => expect(u.names.has(n)).toBe(true));
    expect(u.names.size).toBeGreaterThanOrEqual(oneFix.size);
  });

  it('看板行里空名 / 脏值 ⇒ 忽略，不产生空字符串成员', () => {
    seed({ '2026-09-01': ['甲'] }, { '2026-09-01': ['甲', '', '  ', null] });
    const u = unionAuctionPool(['2026-09-01']);
    expect(u.names.has('')).toBe(false);
    expect(u.names.size).toBe(1);
  });
});

describe('③ §10 索引未就绪 ≠ 当天没人', () => {
  it('未就绪的日期记进 missing，不注入空集', () => {
    seed({ '2026-09-01': ['甲'] });                 // 09-02 故意不 ready
    const u = unionAuctionPool(['2026-09-01', '2026-09-02']);
    expect(u.readyDays).toBe(1);
    expect(u.totalDays).toBe(2);
    expect(u.missing).toEqual(['2026-09-02']);
    expect(u.names.has('甲')).toBe(true);
  });

  it('④ 有日期未就绪 ⇒ complete=false（调用方必须据此不收窄）', () => {
    seed({ '2026-09-01': ['甲'] });
    expect(unionAuctionPool(['2026-09-01', '2026-09-02']).complete).toBe(false);
  });

  it('名单索引未就绪时，⛔ 不因为「看板行能算」就把这天当成就绪', () => {
    seed({}, { '2026-09-02': ['甲', '乙'] });        // 看板行有，但索引未就绪
    const u = unionAuctionPool(['2026-09-02']);
    expect(u.readyDays).toBe(0);
    expect(u.complete).toBe(false);
    expect(u.missing).toEqual(['2026-09-02']);
  });
});

describe('⑤ 看板行装配失败 ⇒ 退回纯名单（⛔ 不砍票、不抛错）', () => {
  it('computeAuctionBoardTotal 返回 null ⇒ 池仍是名单', () => {
    seed({ '2026-09-01': ['甲', '乙'] }, {});       // board 无该日 ⇒ 返回 null
    const u = unionAuctionPool(['2026-09-01']);
    expect(u.names.size).toBe(2);
    expect(u.complete).toBe(true);
  });

  it('computeAuctionBoardTotal 抛错 ⇒ 池仍是名单，且 complete 不受影响', () => {
    seed({ '2026-09-01': ['甲'] }, {});
    mockStore.boardThrows['2026-09-01'] = true;
    const u = unionAuctionPool(['2026-09-01']);
    expect(u.names.has('甲')).toBe(true);
    expect(u.complete).toBe(true);
  });
});

describe('⑥ 窗口口径', () => {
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

describe('⑦ ensureAuctionPoolLoaded 幂等且永不 reject', () => {
  it('补拉后仍未就绪 ⇒ complete=false 且缺 20 天（mock 补拉不写内存）', async () => {
    seed({});
    const r = await ensureAuctionPoolLoaded('2026-09-30');
    expect(r.totalDays).toBe(20);
    expect(r.complete).toBe(false);
    expect(r.missing.length).toBe(20);
  });

  it('非法日期 ⇒ 不抛错', async () => {
    const r = await ensureAuctionPoolLoaded('');
    expect(r.totalDays).toBe(0);
    expect(r.complete).toBe(false);
  });

  it('buildAuctionPoolNames 会带上窗口日期（供诊断/报告用）', () => {
    seed({ '2026-09-30': ['甲'] }, { '2026-09-30': ['甲', '补位'] });
    const b = buildAuctionPoolNames('2026-09-30', 1);
    expect(b.window).toEqual(['2026-09-30']);
    expect(b.names.has('补位')).toBe(true);
    expect(b.complete).toBe(true);
  });
});

describe('⑧ 静态锁：口径来源不许被改回「只并名单」', () => {
  const root = path.resolve(__dirname, '../..');
  const src = fs.readFileSync(path.join(root, 'logic/auction/auction-pool.js'), 'utf8')
    .split('\r\n').join('\n');

  it('看板行的唯一来源 = computeAuctionBoardTotal（⛔ 不是自己拼名单）', () => {
    // ★★ [PICK-GATE 2026-12-13 三修] 「行 → 名字集合」已下沉到 board-total-count.js
    //   （`boardRowNamesOfTotal`，题材量比取票闸门用的是同一个函数 ⇒ 两处不会各自漂移）。
    //   ⇒ 本文件只允许「调 computeAuctionBoardTotal + 交给 boardRowNamesOfTotal」，
    //     ⛔ 不许自己再写一遍 `.rows.forEach(...)` 拼 Set。
    expect(src).toMatch(/import\s*\{[^}]*computeAuctionBoardTotal[^}]*\}\s*from\s*['"]\.\/board-total-count\.js['"]/);
    expect(src).toMatch(/import\s*\{[^}]*boardRowNamesOfTotal[^}]*\}\s*from\s*['"]\.\/board-total-count\.js['"]/);
    expect(src).toMatch(/computeAuctionBoardTotal\(d\)/);
    expect(src).toMatch(/boardRowNamesOfTotal\(t\)/);
    expect(src).not.toMatch(/\.rows\[i\]/);
  });

  it('名单仍是最新就绪判据（§10 不被看板行取代）', () => {
    expect(src).toContain('_isAuctionWatchlistIndexReady(d)');
    expect(src).toContain('_getAuctionWatchlistSet(d)');
  });

  it('并集里必须同时有「看板行」与「名单」两路加法', () => {
    // 形态锁：先 forEach 名单进 set，再并入 board
    expect(src).toMatch(/wl\.forEach\(function \(n\) \{ if \(n\) set\.add\(n\); \}\)/);
    expect(src).toMatch(/board\.forEach\(function \(n\) \{ if \(n\) set\.add\(n\); \}\)/);
  });
});

// ⑧ ★★★ [TVRB-POOL-SAME-DAY 2026-12-13 六修 用户口径] 题材量比的池 = **当天**看板行
// ══════════════════════════════════════════════════════════════════════════════════════
//   用户原话：「不是从全市场里面选，是从【当天的】早盘竞价看板里面的列表里面选。」
//   事故形状（均为存档实证，不是猜测）：
//     · 4-10 长飞光纤：当天不在 auction_watchlist（3-25~4-01 连续 6 个交易日在），
//       落在近 20 日窗口 ⇒ 进池 ⇒ 被「电子/通信/算力」题材块选中（blocks[1].picks[0] / 尾盘买）
//       ⇒ 买点侧出现一只屏幕上根本没有的票；
//     · 7-9 冰轮环境：同一形状（6-22~7-03 连续 10 个交易日在名单，7-9 当天不在）。
//   ⇒ 池只看【当天】，⛔ 「前几天上过屏」不算「今天在屏上」。
describe('⑧ buildSameDayBoardPool：当天看板行（题材量比唯一该用的池）', () => {
  it('池 = 当天看板行（含不在名单里的壳行）', () => {
    seed({ '2026-04-10': ['华盛昌'] }, { '2026-04-10': ['华盛昌', '汇源通信', '长飞光纤'] });
    const p = buildSameDayBoardPool('2026-04-10');
    expect(p.complete).toBe(true);
    expect(Array.from(p.names).sort()).toEqual(['华盛昌', '汇源通信', '长飞光纤'].sort());
    expect(p.rowCount).toBe(3);
  });

  it('⛔ 只看当天：前一天在屏、今天不在的票【不许】进池（4-10 长飞光纤的形状）', () => {
    seed({ '2026-04-09': ['长飞光纤'], '2026-04-10': ['华盛昌'] },
         { '2026-04-09': ['长飞光纤', '华盛昌'], '2026-04-10': ['华盛昌', '汇源通信'] });
    const p = buildSameDayBoardPool('2026-04-10');
    expect(p.names.has('长飞光纤')).toBe(false);
    expect(p.names.has('汇源通信')).toBe(true);
  });

  it('§10 当天行判不出（装配返回 null / 空）⇒ complete=false 且不返回任何票', () => {
    seed({}, {});
    expect(buildSameDayBoardPool('2026-07-09').complete).toBe(false);
    expect(buildSameDayBoardPool('2026-07-09').names.size).toBe(0);
    seed({}, { '2026-07-09': [] });
    expect(buildSameDayBoardPool('2026-07-09').complete).toBe(false);
  });

  it('§10 空日期 ⇒ complete=false（⛔ 不抛错）', () => {
    expect(buildSameDayBoardPool('').complete).toBe(false);
    expect(buildSameDayBoardPool(null).complete).toBe(false);
  });

  it('装配抛错 ⇒ complete=false（⛔ 不抛给调用方）', () => {
    mockStore.boardThrows['2026-07-09'] = true;
    const p = buildSameDayBoardPool('2026-07-09');
    expect(p.complete).toBe(false);
    expect(p.reason).toBe('board-rows-unavailable');
  });

  it('不按日缓存：行集从 1 行长到 3 行时，第二次调用必须看到新行（⛔ 不冻住残缺帧）', () => {
    seed({}, { '2026-04-10': ['华盛昌'] });
    expect(buildSameDayBoardPool('2026-04-10').rowCount).toBe(1);
    mockStore.board['2026-04-10'] = ['华盛昌', '汇源通信', '长飞光纤'];
    expect(buildSameDayBoardPool('2026-04-10').rowCount).toBe(3);
  });

  it('rowsComplete 只作诊断（20/30 日补位名册齐没齐），⛔ 不当「是否收窄」的开关', () => {
    mockStore.board['2026-04-10'] = ['华盛昌'];
    // 上面的 mock 不产出 rowsComplete ⇒ undefined ⇒ 不是 true，但 complete 仍为 true（照常收窄）
    const p = buildSameDayBoardPool('2026-04-10');
    expect(p.complete).toBe(true);
    expect(p.rowsComplete).toBe(false);
  });
});

// ── ensureSameDayBoardPool：先补拉【当天】名单，再取当天看板行 ────────────────────────────
// 🔴 本条锁的是本轮真实翻车点：只把 `buildSameDayBoardPool` 接上去、删掉补拉，
//    历史日的名单就不在内存 ⇒ 行集判不出 ⇒ 不收窄 ⇒ 回落全市场 ⇒ 4-10 长飞光纤照样进榜。
describe('⑨ ensureSameDayBoardPool：补拉名单 → 取当天行（顺序不能反）', () => {
  it('名单没进内存 ⇒ 先补拉当天名单，再取行集', async () => {
    const mod = await import('./auction-pull-window.js');
    mod.ensureAuctionDatesLoaded.mockClear();
    mockStore.ready = {}; mockStore.sets = {};
    mockStore.board = { '2026-04-10': ['华盛昌', '汇源通信'] };
    const p = await ensureSameDayBoardPool('2026-04-10');
    expect(mod.ensureAuctionDatesLoaded).toHaveBeenCalledTimes(1);
    expect(mod.ensureAuctionDatesLoaded.mock.calls[0][0]).toEqual(['2026-04-10']);
    expect(p.complete).toBe(true);
    expect(p.rowCount).toBe(2);
  });

  it('名单已在内存 ⇒ 不再补拉（§32 不重复请求）', async () => {
    const mod = await import('./auction-pull-window.js');
    mod.ensureAuctionDatesLoaded.mockClear();
    seed({ '2026-04-10': ['华盛昌'] }, { '2026-04-10': ['华盛昌', '汇源通信'] });
    await ensureSameDayBoardPool('2026-04-10');
    expect(mod.ensureAuctionDatesLoaded).not.toHaveBeenCalled();
  });

  it('补拉抛错 ⇒ 不 reject，按判不出返回（§10）', async () => {
    const mod = await import('./auction-pull-window.js');
    mod.ensureAuctionDatesLoaded.mockClear();
    mod.ensureAuctionDatesLoaded.mockImplementationOnce(async () => { throw new Error('net down'); });
    mockStore.ready = {}; mockStore.sets = {}; mockStore.board = {};
    const p = await ensureSameDayBoardPool('2026-07-09');
    expect(p.complete).toBe(false);
  });
});
