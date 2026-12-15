// cash-alert-derivation.test.js — 空仓提示的「当天推导链」文案（只改文案，⛔ 不改规则）
//
// 用户口径（2026-12-15 逐字）：
//   「规则没有错，就是文案给人看了，容易误导。不改规则，只改文案……解释下为什么新能源电力 32.5 的
//     量比符合为什么不入选，客户也没看到灰色块，也没解释清楚，所以就疑惑，所以要把文案写清楚，
//     特别是当天的推导逻辑过程。只改文案，不改规则。」
//
// 钉住四件事：
//   ① 判据一字未动：show / topic / avgVolRatio / threshold 与旧版逐项相同；
//   ② detail 里多了一句【能入选的排名第一题材】的定义（不是题材排名列表的第一名 + 弃掉的题材无灰块）；
//   ③ derivation = 当天推导链（第 1 名为什么被弃 → 顺延 → … → 第一个能入选的题材）；
//   ④ 口径文案不许误报「9:26 口径未读到」（_withAuctionLegPct 的 given / matched）。

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildCashAlert, _withAuctionLegPct } from './tvrb-blocks.js';

function m(name, vr) {
  return { name: name, aucVolRatio: vr, aucPct: 5, aucShare: 6, code: '600001' };
}

/** 造一个「入选题材里排名第一的块」（blocks[0] 的形状） */
function lead(topic, rank, avg, count) {
  const ms = [];
  for (let i = 0; i < count; i++) ms.push(m(topic + i, avg));
  return {
    topic: topic,
    rank: rank,
    count: count,
    block: { topic: topic, rank: rank, count: count, members: ms }
  };
}

describe('tvrb · 空仓提示「当天推导链」文案（只改文案）', function() {
  // 2026-12-15 的真实形状：电力新能源 5 只 avg 32.53 被「小题材收紧」弃 ⇒ AI应用 3 只不足 4 ⇒ 工业4.0
  const CHAIN_1215 = [
    { rank: 1, topic: '电力新能源', count: 5, avg: 32.53, why: 'small' },
    { rank: 2, topic: 'AI应用', count: 3, avg: 18.97, why: 'count' },
    { rank: 3, topic: '工业4.0', count: 8, avg: 23.04, why: 'lead' }
  ];

  it('判据未动：show=true / topic=工业4.0 / avg=23.04 / 阈值=25（与旧版逐项一致）', function() {
    const a = buildCashAlert(lead('工业4.0', 3, 23.04, 8), null, undefined, CHAIN_1215);
    expect(a.show).toBe(true);
    expect(a.topic).toBe('工业4.0');
    expect(a.rank).toBe(3);
    expect(a.avgVolRatioText).toBe('23.04');
    expect(a.threshold).toBe(25);
    expect(a.headline).toBe('⚠️ 今日建议空仓 · 不开仓');
    // 旧版两句必须原样保留（⛔ 别把老说明改没了）
    expect(a.detail).toContain('能入选的排名第一题材【工业4.0】平均竞价量比 23.04 ＜ 25');
    expect(a.detail).toContain('下方股票仍按原规则【照常列出】');
  });

  it('★ detail 多一句定义：「能入选的排名第一题材」≠ 题材排名列表第一 + 被弃的题材没有灰色块', function() {
    const a = buildCashAlert(lead('工业4.0', 3, 23.04, 8), null, undefined, CHAIN_1215);
    expect(a.detail).toContain('不是题材排名列表的第一名');
    expect(a.detail).toContain('看不到灰色块');
    expect(a.detail).toContain('逐个体检');
  });

  it('★★ derivation 讲清当天推导过程：① 电力新能源量比 32.53 达标但被小题材收紧弃掉 → 顺延；② AI应用不足 4 只；③ 工业4.0 才是入选题材', function() {
    const a = buildCashAlert(lead('工业4.0', 3, 23.04, 8), null, undefined, CHAIN_1215);
    const d = a.derivation;
    expect(d).toContain('当天推导过程');
    // ① 第 1 名：量比达标也要写出来，并讲清为什么被弃
    expect(d).toContain('第 1 名【电力新能源】');
    expect(d).toContain('32.53（≥ 25 本来达标）');
    expect(d).toContain('数量 5 只落在 4~6 只的「小题材收紧」档');
    expect(d).toContain('十日涨幅前十没有一只本题材的票');
    expect(d).toContain('弃掉');
    expect(d).toContain('顺延下一名');
    expect(d).toContain('看不到灰色块');
    // ② 第 2 名：数量不足 4 只
    expect(d).toContain('第 2 名【AI应用】数量 3 只（不足 4 只）');
    // ③ 第 3 名：真正入选的那一个
    expect(d).toContain('第 3 名【工业4.0】数量 8 只');
    expect(d).toContain('符合入选条件');
    expect(d).toContain('能入选的排名第一题材');
    expect(d).toContain('23.04 ＜ 25');
    // 顺序必须是 1 → 2 → 3（先解释被弃的，再给结论）
    expect(d.indexOf('电力新能源')).toBeLessThan(d.indexOf('AI应用'));
    expect(d.indexOf('AI应用')).toBeLessThan(d.indexOf('工业4.0'));
  });

  it('§10：没传推导链 ⇒ derivation 为空串（⛔ 不编造），detail 仍带定义句', function() {
    const a = buildCashAlert(lead('工业4.0', 3, 23.04, 8));
    expect(a.derivation).toBe('');
    expect(a.detail).toContain('能入选的排名第一题材【工业4.0】');
    expect(a.detail).toContain('不是题材排名列表的第一名');
  });

  it('§11：第 1 名直接入选（没有前序被弃题材）⇒ 推导链只讲它自己', function() {
    const a = buildCashAlert(lead('工业4.0', 1, 23.04, 8), null, undefined,
      [{ rank: 1, topic: '工业4.0', count: 8, avg: 23.04, why: 'lead' }]);
    expect(a.derivation).toContain('第 1 名【工业4.0】数量 8 只');
    expect(a.derivation).toContain('（4~8 只 ⇒ 取 1 只）');
    expect(a.derivation).not.toContain('顺延');
  });

  it('边界未动：量比 ≥ 25 仍不提示 / 缺均值仍不提示', function() {
    expect(buildCashAlert(lead('X', 1, 25, 8), null, undefined, CHAIN_1215).show).toBe(false);
    expect(buildCashAlert({ topic: 'X', rank: 1, block: { topic: 'X', members: [] } }).show).toBe(false);
  });
});

describe('tvrb · 9:26 口径文案不许误报「未读到」', function() {
  const rows = [{ name: '甲', pct: 10 }, { name: '乙', pct: 20 }];

  it('pctMap 没传 ⇒ given=false（这才是真·未读到）', function() {
    const r = _withAuctionLegPct(rows, null);
    expect(r.given).toBe(false);
    expect(r.matched).toBe(0);
    expect(r.used).toBe(false);
  });

  it('★ pctMap 给了且值逐行相同（盘中 T 腿本来就是竞价腿）⇒ given=true 且 matched>0', function() {
    const map = new Map([['甲', { pct: 10 }], ['乙', { pct: 20 }]]);
    const r = _withAuctionLegPct(rows, map);
    expect(r.used).toBe(false);       // 没有任何值被替换（旧文案就是被这一条骗了）
    expect(r.given).toBe(true);
    expect(r.matched).toBe(2);
  });

  it('收盘后两套值不同 ⇒ used=true 且值被替换（判定口径不变）', function() {
    const map = new Map([['甲', { pct: 11 }], ['乙', { pct: 20 }]]);
    const r = _withAuctionLegPct(rows, map);
    expect(r.used).toBe(true);
    expect(r.matched).toBe(2);
    expect(r.rows[0].pct).toBe(11);
    expect(r.rows[1].pct).toBe(20);
  });
});

describe('tvrb · 静态锁：推导链只是文案（⛔ 不参与任何判定）', function() {
  const PLAN = readFileSync(new URL('./tvrb-plan.js', import.meta.url), 'utf8');
  const BLOCKS = readFileSync(new URL('./tvrb-blocks.js', import.meta.url), 'utf8');

  it('tvrb-plan：推导链只在 buildCashAlert 的第 4 参出现（不参与分支 / 不写回讲盘结论）', function() {
    expect(PLAN).toContain('buildCashAlert(out.blocks[0]');
    expect(PLAN).toContain('undefined, cashAlertChain)');
    // 只出现在「声明 → 记录 → 组装 → 传给文案」这几处，⛔ 不许拿它做 if 判据
    expect(PLAN.split('topicScanTrace').length - 1).toBe(3);   // 声明 + 记录 + 组装
    expect(PLAN.split('_traceSkip(').length - 1).toBe(5);      // 5 个被跳过原因（ebb/switchOld/switchNew/count/small）
    expect(PLAN).not.toMatch(/if\s*\([^)]*topicScanTrace/);
    expect(PLAN).not.toMatch(/if\s*\([^)]*cashAlertChain/);
  });

  it('tvrb-blocks：buildCashAlert 只往文案里用导出链；派生字段不参与分支', function() {
    expect(BLOCKS).toContain('export function buildCashAlert(leadBlock, ebb, abnormal, chain)');
    expect(BLOCKS).toContain('derivation: derivation');
    expect(BLOCKS).not.toMatch(/if\s*\([^)]*derivation/);
  });
});
