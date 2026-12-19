// range30-leaders-two-stage.test.js — 「30天补位」口径唯一性（粗筛前20 → 权威值重排前五）
//
// ══════════════════════════════════════════════════════════════════════════════════════
// ★★ [RANGE30-TWO-STAGE 2026-12-19 用户口径] 本文件锁死的事项（⛔ 改动前先读完）
// ══════════════════════════════════════════════════════════════════════════════════════
// 用户对账（12-18，30日涨幅竞价口径）：「12月18日第五名是二六三」；北特科技 #6、国光电器 #10、
//   电科芯片 #11 —— 屏幕第 4 行是 常山北明（30天补位）。
// 常山北明 能进前五，是因为 30 日补位是【两级筛选】：
//   ① 粗筛（`stock_daily_pct` 逐日腿 30 日复利近似，只主板，≥3 根腿）取前 20；
//   ② 权威值（`stock_range30_pct` 收盘口径）只对这 20 只重排，取前五。
//   西安饮食 在原料表里缺 11-30/12-01/12-02 三根涨停腿 ⇒ 近似 53.22%（真值 71.55%）⇒ 粗筛排第 22 被截掉。
//
// 之前有两个口径并存（首帧云端直出 fastTop / 粗筛路径）：
//   · 云端直出把 西安饮食 排第 2 ⇒ 前五不含 常山北明 ⇒ 二六三变第 4 名（与用户口径不符）；
//   · 两份前五先后发布 ⇒ 屏幕上的 30 天补位成员/名次在加载过程中漂移。
//   ⇒ 现在只有一条路径（本文件锁住它）：
//   ① ⛔ 不存在 `fastTop` / `cloudCoverageOk` 这类第二条发布路径（出现了就是漂移回归）；
//   ② 必须先读粗筛原料表，再 `selectRange30LeadersByCoarse` 发布（口径唯一实现 board-rank-table）；
//   ③ `_publish(d, [])` 只允许出现在「非交易日闸门」与「粗筛归零」两处；
//   ④ 精算 `ensureRange30` 仍在（进选行云端缺值时补齐），精算后修正只走同一个名册函数；
//   ⑤ 常量别动：前五 / 粗筛留 20 / 粗筛门槛 3 根腿。

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { RANGE30_LEADER_TOP_N, RANGE30_LEADER_PRESELECT, RANGE30_LEADER_COARSE_MIN_LEGS } from './range30-leaders.js';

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

describe('[R30-TWO-STAGE] 只有一条路径：粗筛前 20 → 权威值重排前五', () => {
  it('⛔ 不允许「云端表直出」第二条路径（fastTop / cloudCoverageOk 出现即漂移回归）', () => {
    expect(CODE).not.toContain('fastTop');
    expect(CODE).not.toContain('cloudCoverageOk');
    expect(CODE).not.toContain('_rankFromCloud');
  });

  it('粗筛原料表必须排在发布之前，且发布走唯一名册函数 selectRange30LeadersByCoarse', () => {
    const s = CODE;
    const iCoarse = s.indexOf('readDailyPctRowsFor(poolNames, probeDates[0], d)');
    const iRank = s.indexOf('selectRange30LeadersByCoarse({');
    const iPublish = s.indexOf('_publish(d, top);');
    expect(iCoarse).toBeGreaterThan(-1);
    expect(iRank).toBeGreaterThan(iCoarse);
    expect(iPublish).toBeGreaterThan(iRank);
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

describe('[R30-TWO-STAGE] 空结论护栏（§10：算不出来 ≠ 今天没有补位）', () => {
  it('`_publish(d, [])` 只有两处（非交易日闸门 + 粗筛归零）', () => {
    const empties = CODE.split('_publish(d, []);').length - 1;
    expect(empties).toBe(2);
    expect(CODE).toContain('if (_notTradable(d)) { _publish(d, []);');
    expect(CODE).toContain('if (coarseTop.length === 0) { _publish(d, []);');
  });

  it('空 top 不进 `_cache`（发布函数内的既有纪律保持不变）', () => {
    expect(CODE).toContain('if (copy.length > 0) _cache.set(date, copy);');
  });
});

describe('[R30-TWO-STAGE] 精算补齐路径必须保留（进选行云端缺值时仍要去补）', () => {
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

  it('常量别动：前五 / 粗筛留 20 / 粗筛门槛 3 根腿', () => {
    expect(RANGE30_LEADER_TOP_N).toBe(5);
    expect(RANGE30_LEADER_PRESELECT).toBe(20);
    expect(RANGE30_LEADER_COARSE_MIN_LEGS).toBe(3);
  });
});
