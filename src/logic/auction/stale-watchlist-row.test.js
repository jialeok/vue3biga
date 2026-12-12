// stale-watchlist-row.test.js — [STALE-WATCHLIST 2026-11-20] 历史日期 300+ 脏行的全局判据回归锁
//
// 必须锁住「整类」而不是某几天：脏行来自 4 个批次、横跨 100+ 天、source 各不相同
// （worker / numcat / manual / sql_migrate / main_migrate）。任何按日期 / 按单个 source 的
// 修法都会留下另一批，用户换一天复盘就又看到一屏脏数据。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STALE_WATCHLIST_MAX_DAYS,
  OBS_CARRY_MAX_DAYS,
  isStaleWatchlistRow,
  isObsoleteObsRow,
  filterStaleWatchlistRows
} from './stale-watchlist-row.js';

const row = (o) => Object.assign({
  stock: '测试票', source: 'worker', note: '', topics: '',
  selected: false, bought: false, sold: false, fixed: false, obs_auto_added: false
}, o || {});

describe('isStaleWatchlistRow — 与日期、source 均无关的通用判据', () => {
  it('阈值 = 7 自然日（⛔ 不许为了「少删点」调到 1~2 天，会误杀事后补记）', () => {
    expect(STALE_WATCHLIST_MAX_DAYS).toBe(7);
  });

  it('★ 7-23 的 10-31 批次（357 行 worker|main）判脏', () => {
    const r = row({ created_at: '2026-10-31T09:49:04+00:00', updated_at: '2026-10-31T09:48:50+00:00' });
    expect(isStaleWatchlistRow(r, '2026-07-23')).toBe(true);
  });

  it('★ 10-30 的 11-18 批次（292 行 numcat）判脏；跟 source 无关，换成 worker 也一样', () => {
    const base = { created_at: '2026-11-18T16:42:34+00:00', updated_at: '2026-11-18T16:42:27+00:00' };
    expect(isStaleWatchlistRow(row(Object.assign({}, base, { source: 'numcat' })), '2026-10-30')).toBe(true);
    expect(isStaleWatchlistRow(row(Object.assign({}, base, { source: 'worker' })), '2026-10-30')).toBe(true);
    expect(isStaleWatchlistRow(row(Object.assign({}, base, { source: 'manual' })), '2026-10-30')).toBe(true);
  });

  it('★ 真·当日 worker 行保留（11-10 起健康日的形态）', () => {
    const r = row({ created_at: '2026-11-18T04:34:23+00:00', updated_at: '2026-11-19T01:25:27+00:00' });
    expect(isStaleWatchlistRow(r, '2026-11-19')).toBe(false);
  });

  it('★ 事后第 6 天补的人工行保留（created_at 贴近目标日即留，哪怕 updated_at 很远）', () => {
    const r = row({
      created_at: '2026-07-29T23:49:43+00:00',
      updated_at: '2026-11-18T16:42:34+00:00'
    });
    expect(isStaleWatchlistRow(r, '2026-07-23')).toBe(false);
  });

  it('★ 有人工标记 / 笔记 / 题材的行一律保留（含观察组）', () => {
    const far = { created_at: '2026-11-18T16:42:34+00:00', updated_at: '2026-11-18T16:42:27+00:00' };
    [
      { note: '手动记一笔' },
      { topics: '半导体,国产芯片' },
      { selected: true },
      { bought: true },
      { sold: true },
      { fixed: true },
      { obs_auto_added: true }
    ].forEach(patch => {
      expect(isStaleWatchlistRow(row(Object.assign({}, far, patch)), '2026-10-30'), JSON.stringify(patch)).toBe(false);
    });
  });

  // ★ 观察组 = 临时继承身份（前一日竞昨高光 + 打标签），只活一交易日。
  //   批量写入未来多天的 obs 行必须在【读侧】剔除，否则复盘时「观察组像好几天堆在一起」。
  it('阈值 = 4 自然日（跨周末周五→周一 3 天 + 1 天缓冲）', () => {
    expect(OBS_CARRY_MAX_DAYS).toBe(4);
  });

  it('★ 10-08 的 obs 行创建于 09-30（隔 8 天）⇒ 判跨天复制残留', () => {
    const r = row({ obs_auto_added: true, created_at: '2026-09-30T18:22:01+00:00', updated_at: '2026-10-08T13:59:16+00:00' });
    // 注意：updated_at 贴近目标日（10-08 当天有人改过）也【不】算真继承 —— 创建时的跨天复制才是根因
    expect(isObsoleteObsRow(r, '2026-10-08')).toBe(true);
  });

  it('★ 正常继承：11-19 的 obs 行创建于 11-18（前一交易日）⇒ 保留', () => {
    const r = row({ obs_auto_added: true, created_at: '2026-11-18T16:44:26+00:00', updated_at: '2026-11-18T16:44:24+00:00' });
    expect(isObsoleteObsRow(r, '2026-11-19')).toBe(false);
  });

  it('★ 跨周末：周一(11-23)的 obs 行创建于周五(11-20) ⇒ 保留', () => {
    const r = row({ obs_auto_added: true, created_at: '2026-11-20T01:25:27+00:00', updated_at: '2026-11-20T01:25:27+00:00' });
    expect(isObsoleteObsRow(r, '2026-11-23')).toBe(false);
  });

  it('★ 有 note / topics 的 obs 行是人工确认过的 ⇒ 保留', () => {
    const far = { obs_auto_added: true, created_at: '2026-09-30T18:21:23+00:00', updated_at: '2026-09-30T18:21:23+00:00' };
    expect(isObsoleteObsRow(row(Object.assign({}, far, { note: '手动记一笔' })), '2026-10-08')).toBe(false);
    expect(isObsoleteObsRow(row(Object.assign({}, far, { topics: '半导体' })), '2026-10-08')).toBe(false);
  });

  it('§10：非 obs 行 / 无时间信息 ⇒ 本判据不插手', () => {
    expect(isObsoleteObsRow(row({ created_at: '2026-09-30T18:21:23+00:00' }), '2026-10-08')).toBe(false);
    expect(isObsoleteObsRow(row({ obs_auto_added: true }), '2026-10-08')).toBe(false);
    expect(isObsoleteObsRow(row({ obs_auto_added: true, created_at: '2026-09-30T18:21:23+00:00' }), '')).toBe(false);
  });

  it('§10：无时间信息 / 目标日未知 ⇒ 不猜，保留', () => {
    expect(isStaleWatchlistRow(row({}), '2026-10-30')).toBe(false);
    expect(isStaleWatchlistRow(row({ created_at: 'garbage' }), '2026-10-30')).toBe(false);
    expect(isStaleWatchlistRow(row({ created_at: '2026-11-18T16:42:34+00:00' }), '')).toBe(false);
  });

  it('边界：正好 7 天保留，第 8 天判脏', () => {
    const base = { updated_at: '2026-10-30T00:00:00+00:00' };
    expect(isStaleWatchlistRow(row(base), '2026-10-23')).toBe(false); // 相差 7 天
    expect(isStaleWatchlistRow(row(base), '2026-10-22')).toBe(true);  // 相差 8 天
  });
});

describe('filterStaleWatchlistRows — Data 层两个入口共用的批量过滤', () => {
  it('只剔除迁移行，保留原行引用，且不修改入参数组', () => {
    // 默认形态从 row.date 取目标日；夹具必须带 date，否则 §10「目标日未知 ⇒ 保留」让两行都留下
    const dirty = row({ stock: '脏票', date: '2026-10-30', created_at: '2026-11-18T16:42:34+00:00' });
    const clean = row({ stock: '真票', date: '2026-10-30', created_at: '2026-10-29T17:03:15+00:00' });
    const input = [dirty, clean];
    const out = filterStaleWatchlistRows(input);
    expect(out).toEqual([clean]);
    expect(out[0]).toBe(clean);
    expect(input).toHaveLength(2);
  });

  it('按日查询时可用 getDate 覆盖 row.date（watchlist-and-metrics 的调用形态）', () => {
    const dirty = row({ stock: '脏票', created_at: '2026-11-18T16:42:34+00:00', date: undefined });
    const out = filterStaleWatchlistRows([dirty], function () { return '2026-10-30'; });
    expect(out).toHaveLength(0);
  });

  it('★ 跨天复制的 obs 行也一并剔除（与迁移行同一道闸）', () => {
    const stale = row({ stock: '迁移票', date: '2026-10-30', created_at: '2026-11-18T16:42:34+00:00' });
    const obs = row({ stock: '跨天观察', date: '2026-10-08', obs_auto_added: true, created_at: '2026-09-30T18:21:23+00:00' });
    const good = row({ stock: '真继承', date: '2026-11-19', obs_auto_added: true, created_at: '2026-11-18T16:44:26+00:00' });
    const out = filterStaleWatchlistRows([stale, obs, good]);
    expect(out.map(r => r.stock)).toEqual(['真继承']);
  });

  it('空 / null 输入返回空数组，不抛错（§10 空 ≠ 读失败，由调用方区分）', () => {
    expect(filterStaleWatchlistRows([])).toEqual([]);
    expect(filterStaleWatchlistRows(null)).toEqual([]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 【WIRING-LOCK 2026-12-12】接线静态锁 —— 「纯函数单测全绿」≠「产品真的在用它」
//
//   背景：12-12 复核确认读侧过滤**确实**拦住了 5330 行陈旧行（全表 19467 行按本判据过滤后，
//   逐日「正式成员数」与 `recent_multi_data.shuliang` 239 天 0 差异 ⇒ 看板当时就是这么显示的）。
//   但「它被谁调用」这件事**一条测试都没锁**：上面那些用例只测纯函数，任何人删掉一处调用，
//   它们照样全绿 ⇒ 300+ 行静默复活，而且没人会发现（这正是用户说的「改不彻底」）。
//
//   ⛔ 只锁裸标识符（`src.includes('filterStaleWatchlistRows')`）不够：
//      文件顶部的 import 行、以及大段解释性注释里都有这个词 ⇒ 删掉调用、留着 import
//      或留着注释，照样假绿。11-25 就踩过「锁裸词把正当注释判成违规」的反向坑。
//   ⛔ 也不许断言注释内容：esbuild 会删注释，且注释里提旧口径是正当留档。
//   ✅ 做法：先剥注释，再同时锁【import 形态】+【调用形态】，三个入口各一条，缺一即红。
//      · import 必须来自唯一实现文件 `stale-watchlist-row.js`（⛔ 不许在入口里就地重写一份判据）
//      · 调用必须是那个真实形态（含建索引之前的赋值 / 按日 getDate 覆盖）
// ═══════════════════════════════════════════════════════════════════════════════
describe('接线静态锁 — 三个入口必须继续调 filterStaleWatchlistRows', () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  // 统一 CRLF→LF，避免 Windows 工作树把静态锁判红（仓库里有 40 个 CRLF blob）
  const srcOf = (rel) => readFileSync(join(HERE, rel), 'utf8').replace(/\r\n/g, '\n');
  // 剥注释：先块注释，再行注释（`(^|[^:])` 保护 `https://` 这类被啃掉）
  const codeOf = (rel) => srcOf(rel)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])[ \t]*\/\/.*$/gm, '$1');

  // 必须 import 自唯一实现文件（多名称 import 也认）
  const IMPORTS_IMPL = /import\s*\{[^}]*\bfilterStaleWatchlistRows\b[^}]*\}\s*from\s*['"][^'"]*stale-watchlist-row\.js['"]/;

  const CASES = [
    {
      file: '../../data/auction-data.js',
      call: 'watchlistRows = filterStaleWatchlistRows(watchlistRows)',
      why: '首屏 / 切日期的窗口拉取：过滤必须发生在「建行 + 建正式成员索引」之前，'
        + '否则 300+ 只会被当成正式成员上屏'
    },
    {
      file: '../../data/watchlist-and-metrics.js',
      call: 'filterStaleWatchlistRows(data, function () { return date; })',
      why: '单日补拉（按日期查询）：必须用 getDate 覆盖 row.date，'
        + '且必须在建 cloudByStock / newWatchlistSet 之前'
    },
    {
      file: '../../logic/auction/auction-helpers.js',
      call: 'filterStaleWatchlistRows(cloudRows, function () { return date; })',
      why: 'UI 手动「恢复」入口：不走同一判据，历史日一点恢复就把 300+ 迁移行重新灌回索引'
    }
  ];

  CASES.forEach((c) => {
    it(c.file + ' —— 必须 import 唯一实现 + 保留真实调用形态（' + c.why.slice(0, 24) + '…）', () => {
      const code = codeOf(c.file);
      expect(IMPORTS_IMPL.test(code), '该项目文件必须从 stale-watchlist-row.js 导入 filterStaleWatchlistRows'
        + '（⛔ 不许就地重写一份判据）').toBe(true);
      expect(code, '调用形态不能被删 / 不能被改写成另一套：' + c.call).toContain(c.call);
    });
  });
});
