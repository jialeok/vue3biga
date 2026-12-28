// boll-sell-tier-wiring.test.js — BOLL 卖点档位「三份名次」的接线锁（静态断言 + 纯函数回归）
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 2026-12-29 用户报障（逐字）
//   「12月28日，卖点侧，粤宏远A不是强票吗？为什么还是原来的规则卖出？新规则还没生效？」
//   「我觉得不是缓存问题，是根本没生效，是不是改错了」
//
// 🔴 根因（v2.0 上线时漏了一个入参键）：
//   看板组合式把 `range10Rows` / `pctMap` / `range20Auc` 传进了计划层，
//   却【漏传 `range30Top`】⇒ 计划层 `o.range30Top === undefined`
//   ⇒ `attachSellBollTier` 的 `r30RankList` 恒为 null ⇒ 30 日名次恒判不出
//   ⇒ `resolveBollSellTier` 永远落到「普通票」⇒ B9（强势股延长监控）在线上【一次都没生效过】。
//   12-28 粤宏远Ａ 的 9:26 竞价口径名次 = 十日第 1 / 二十日第 7 / 三十日第 6（应判 strong、B9 10:10 卖），
//   线上却按普通票走了 B7 9:50。
//
// 本文件锁死三件事：
//   ① 看板计划调用里三档名次的键名齐全（漏键 = 静默降级普通票，不报错、测试也不会红）；
//   ② 档位 → 组件 → composable → 判定函数 的透传链路在（改 prop 名 / 改 tier 键名会立刻红）；
//   ③ 缺任一名次 ⇒ 普通票（§10 保守），三项都 ≤10 ⇒ 强势股（B9 门槛）。
// ══════════════════════════════════════════════════════════════════════════════════════
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resolveBollSellTier, attachSellBollTier, BOLL_SELL_TIER } from './boll-sell-tier.js';

const ROOT = path.resolve(__dirname, '../../..');
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const BOARD = read('src/composables/useTopicVolRatioBoard.js');
const PLAN = read('src/logic/topicvolratio/tvrb-plan.js');
const SELL_BLOCK = read('src/components/topicvolratio/TvrbSellBlock.vue');
const BADGE = read('src/components/bollsignal/BollSignalBadge.vue');
const PANEL = read('src/components/bollsignal/BollSignalPanel.vue');
const COMPOSABLE = read('src/composables/useBollSignal.js');

/** 截出 `buildTopicVolRatioPlan(...)` 这一次调用的入参文本（到它的 `});` 为止） */
function planCallSlice() {
  const start = BOARD.indexOf('buildTopicVolRatioPlan(rec.topics, rec.dragonMap, {');
  expect(start).toBeGreaterThan(-1);
  const end = BOARD.indexOf('\n      });', start);
  expect(end).toBeGreaterThan(start);
  return BOARD.slice(start, end);
}

describe('BOLL 卖点档位 · 看板计划入参三档名次必须齐全', () => {
  it('计划调用同时传 range10Rows / pctMap / range20Auc / range30Top（★ 2026-12-29 修的就是漏掉的 range30Top）', () => {
    const call = planCallSlice();
    expect(call).toContain('range10Rows: rec.range10Rows || null');
    expect(call).toContain('pctMap: buyMap');
    expect(call).toContain('range20Auc:');
    // ⛔ 键名必须逐字是 range30Top（规则层读 `o.range30Top`）；少这一个键 ⇒ strong 永不出现
    expect(call).toContain('range30Top: _r30Top,');
  });

  it('计划层按同一组键读取并交给 attachSellBollTier', () => {
    expect(PLAN).toContain('attachSellBollTier(out.sell, {');
    expect(PLAN).toContain('r10RankMap: (r10Base926 && r10Rows926Res.rows && r10Rows926Res.rows.length > 0) ? r10Rank926 : null');
    expect(PLAN).toContain('r20RankMap: (o.range20AucReady !== false && o.range20Auc instanceof Map) ? o.range20Auc : null');
    expect(PLAN).toContain('r30RankList: Array.isArray(o.range30Top) ? o.range30Top : null');
  });
});

describe('BOLL 卖点档位 · 档位透传全链路', () => {
  it('TvrbSellBlock 把 it.bollTier 同时传给徽标与展开面板（两处都要有）', () => {
    const hits = SELL_BLOCK.match(/:stock-tier="it\.bollTier \|\| ''"/g) || [];
    expect(hits.length).toBe(2);
  });

  it('Badge / Panel 声明 stockTier 并作为 tier 交给 useBollSignal', () => {
    for (const src of [BADGE, PANEL]) {
      expect(src).toContain('stockTier');
      expect(src).toContain('tier: props.stockTier');
    }
  });

  it('useBollSignal 把 tier 透传给 buildBollSignal，且档位晚到会重算', () => {
    expect(COMPOSABLE).toContain("tier: t.role === 'sell' ? (t.tier || 'normal') : 'normal'");
    expect(COMPOSABLE).toContain('watch(tierRef');
    expect(COMPOSABLE).toContain("tier === 'weak' || tier === 'strong' ? tier : 'normal'");
  });
});

describe('BOLL 卖点档位 · 缺名次 ⇒ 普通票（§10）；三项全 ≤10 才强势', () => {
  it('10/20/30 日名次 = 1/7/6 ⇒ 强势股（12-28 粤宏远Ａ）', () => {
    expect(resolveBollSellTier({ r10: 1, r20: 7, r30: 6 })).toBe(BOLL_SELL_TIER.STRONG);
  });

  it('★ 漏传 range30Top 时 r30 判不出 ⇒ 必须落普通票（这就是 12-28 线上实际发生的降级）', () => {
    expect(resolveBollSellTier({ r10: 1, r20: 7, r30: null })).toBe(BOLL_SELL_TIER.NORMAL);
    // 直接模拟 attachSellBollTier 的两组入参：不给 r30RankList ⇒ 不会出现 strong
    const mk = () => [{ items: [{ name: '粤宏远Ａ' }] }];
    const maps = {
      r10RankMap: new Map([['粤宏远Ａ', { rank: 1, pct: 67.89 }]]),
      r20RankMap: new Map([['粤宏远Ａ', { rank: 7, pct: 67.5 }]])
    };
    const noR30 = mk();
    attachSellBollTier(noR30, maps);
    expect(noR30[0].items[0].bollTier).toBe('normal');

    const withR30 = mk();
    attachSellBollTier(withR30, Object.assign({}, maps, {
      r30RankList: [{ stock: '电科网安' }, { stock: '格尔软件' }, { stock: '新疆火炬' },
        { stock: '峨眉山Ａ' }, { stock: '铁流股份' }, { stock: '粤宏远Ａ' }]
    }));
    expect(withR30[0].items[0].bollTier).toBe('strong');
  });

  it('十日不在前 10 ⇒ 弱票（12-28 嘉美包装：11 / 46 / 49）', () => {
    expect(resolveBollSellTier({ r10: 11, r20: 46, r30: 49 })).toBe(BOLL_SELL_TIER.WEAK);
  });
});
