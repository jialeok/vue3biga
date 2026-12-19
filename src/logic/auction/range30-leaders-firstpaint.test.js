// range30-leaders-firstpaint.test.js — 「30天补位」口径唯一性（云端股价比值主路径 → 逐日腿粗筛兜底）
//
// ══════════════════════════════════════════════════════════════════════════════════════
// ★★ [RANGE30-RATIO 2026-12-19 用户口径] 本文件锁死的事项（⛔ 改动前先读完）
// ══════════════════════════════════════════════════════════════════════════════════════
// 用户原话：「你说的那个西安缺腿情况，能不能算出来，而不是拉所有拉出来（好像他们之前用股价算的）」
//   「30 日补位按 A（粗筛改用云端股价比值 + 缺值才现算）改吗？20 日那边要不要同一批做？都要的，
//    放在云端自动检测，自动运行补就可以了」。
// ⇒ 30 日补位主路径 = 云端宽池 `stock_range30_pct`（range30-precompute 用同花顺前复权收盘价算的
//   「期末收盘 / 期初前收盘 − 1」，不读逐日腿）直接排名；缺值的票才现算（ensureRange30，≤20 只）；
//   云端表读失败 / 覆盖不足一半 ⇒ 回落原「逐日腿粗筛 → 权威值重排」兜底（§11）。
//   ⛔ 两条路径二选一（`if (cloudUsable) { ... return; }` 之后才是兜底），⛔ 不许先后发两份前五。
//   ⛔ 也不存在 `fastTop` / `cloudCoverageOk` / `_rankFromCloud` 这类第二条发布路径（出现即漂移回归）。
//   兜底路径的粗筛仍是「固定 30 日窗口 + 数据完整才排名」（[RANK-COMPLETE] 缺腿票不进近似排名）。
//   常量别动：前五 5 / 预选 20 / 粗筛门槛 3 根腿 / 云端覆盖门槛 0.98。

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  RANGE30_LEADER_TOP_N,
  RANGE30_LEADER_PRESELECT,
  RANGE30_LEADER_COARSE_MIN_LEGS,
  RANGE30_CLOUD_MIN_COVER
} from './range30-leaders.js';

const ROOT = process.cwd();
const SRC = fs.readFileSync(path.join(ROOT, 'src/logic/auction/range30-leaders.js'), 'utf8');
const MOD = fs.readFileSync(path.join(ROOT, 'src/logic/auction/board-rank-table.js'), 'utf8');
const norm = (s) => s.replace(/\s+/g, ' ');
/** 静态锁只锁代码形态：先剥掉注释（注释里会引用被删掉的旧标识符，⛔ 别把注释当违规） */
const codeOf = (s) => norm(String(s)
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1 '));
const CODE = codeOf(SRC);
const MOD_CODE = codeOf(MOD);

describe('[R30-RATIO] 主路径 = 云端股价比值直接排名（不读逐日腿）', () => {
  it('⛔ 不允许「云端表直出」第二条并行路径（fastTop / cloudCoverageOk 出现即漂移回归）', () => {
    expect(CODE).not.toContain('fastTop');
    expect(CODE).not.toContain('cloudCoverageOk');
    expect(CODE).not.toContain('_rankFromCloud');
  });

  it('云端宽池表必须先读，再 selectRange30Leaders 排名，再发布；且在此之前不读逐日腿', () => {
    const s = CODE;
    const iCloud = s.indexOf('cloudMap = await readRange30Rows(d);');
    const iRank = s.indexOf('const top = selectRange30Leaders({');
    const iPublish = s.indexOf('if (top.length > 0) _publish(d, top);');
    const iLegs = s.indexOf('readDailyPctRowsFor(poolNames, probeDates[0], d)');
    expect(iCloud).toBeGreaterThan(-1);
    expect(iRank).toBeGreaterThan(iCloud);
    expect(iPublish).toBeGreaterThan(iRank);
    // 逐日腿粗筛只在兜底段（云端覆盖不足）之后才出现
    expect(iLegs).toBeGreaterThan(iPublish);
  });

  it('缺值票才现算：ensureRange30 只对缺值（≤20 只）调用，且用只主板判据 isMainForSelection', () => {
    const s = CODE;
    expect(s).toContain('cloudInPool.has(nm)) return;');
    expect(s).toContain('if (!isMainForSelection(code)) return;');
    expect(s).toContain('const take = missing.slice(0, RANGE30_LEADER_PRESELECT);');
    expect(s).toContain('await ensureRange30(d, take, { force: force });');
  });

  it('覆盖不足 ⇒ 回落兜底（cloudUsable 闸门 + 兜底里才出现 selectRange30LeadersByCoarse）', () => {
    const s = CODE;
    const iGate = s.indexOf('if (cloudUsable) {');
    const iFallback = s.indexOf('selectRange30LeadersByCoarse({');
    expect(iGate).toBeGreaterThan(-1);
    expect(iFallback).toBeGreaterThan(iGate);
    expect(s).toContain('const cloudUsable = pool.length > 0');
    expect(s).toContain('RANGE30_CLOUD_MIN_COVER');
  });

  it('口径唯一实现收在 board-rank-table.js（排序/主板/腿数门槛只有一份）', () => {
    expect(MOD).toContain('export function selectRange30LeadersByCoarse(');
    expect(MOD).toContain('export function selectRange30Leaders(');
    expect(MOD).toContain('isMainForSelection(');
    expect(MOD).toContain('days < minDays');
    // 两级筛选内部必须复用同一个排序实现（⛔ 不许再写一份 rankLeaders 口径）
    const body = MOD_CODE.slice(MOD_CODE.indexOf('export function selectRange30LeadersByCoarse('));
    expect(body).toContain('selectRange30Leaders({');
    expect(body).toContain('selectRange30Leaders({ pool: stage1');
  });
});

describe('[R30-RATIO] 空结论护栏（§10：算不出来 ≠ 今天没有补位）', () => {
  it('`_publish(d, [])` 只有两处（非交易日闸门 + 兜底粗筛归零）', () => {
    const empties = CODE.split('_publish(d, []);').length - 1;
    expect(empties).toBe(2);
    expect(CODE).toContain('if (_notTradable(d)) { _publish(d, []);');
    expect(CODE).toContain('if (coarseTop.length === 0) { _publish(d, []);');
  });

  it('空 top 不进 `_cache`（发布函数内的既有纪律保持不变）', () => {
    expect(CODE).toContain('if (copy.length > 0) _cache.set(date, copy);');
  });
});

describe('[R30-RATIO] 兜底路径必须保留（云端表不可用时仍要能出前五）', () => {
  it('粗筛 / 精算 / 近似降级三段都还在，精算只在缺值时跑', () => {
    const s = CODE;
    expect(s).toContain('const dailyLegs = legs20FromDaily(pool, probeDates, dailyMap);');
    // [RANK-COMPLETE 2026-12-19] 粗筛改走「固定 30 日窗口 + 数据完整才排名」（缺腿票不进排名）
    expect(s).toContain('const coarseWin = probeDates.slice(0, -1).slice(-RANGE30_WINDOW_DAYS);');
    expect(s).toContain('compound20(dailyLegs, coarseWin, { windowDays: RANGE30_WINDOW_DAYS, requireFullWindow: true })');
    expect(s).toContain('if (missingTop > 0) {');
    expect(s).toContain('await ensureRange30(d, coarseTop, { force: force });');
    expect(s).toContain('selectRange30LeadersByCoarse({');
  });

  it('常量别动：前五 5 / 预选 20 / 粗筛门槛 3 根腿 / 云端覆盖门槛 0.98', () => {
    expect(RANGE30_LEADER_TOP_N).toBe(5);
    expect(RANGE30_LEADER_PRESELECT).toBe(20);
    expect(RANGE30_LEADER_COARSE_MIN_LEGS).toBe(3);
    expect(RANGE30_CLOUD_MIN_COVER).toBe(0.98);
  });
});
