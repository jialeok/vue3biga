// range30-weak-catchup.test.js — 第四十八条【弱势市场补涨票】的判定 / 灰化 / 卖点同步 / 计划接线
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 用户 2026-12-19 原话（逐字）
//   「当天市龙一30日涨幅竞价口径小于100%，说明是弱势市场，原因是市龙头只打宽度，高度不够，
//     不打高度情况下，选择市场补涨的票，从11-15名中挑选，排名变化≥8的票，如果出现多只，
//     只选排名最靠前那只，作为当天股票列表补涨票。（那些避让条件也写下）。
//     如果不出现按照旧规则走就可以了。……需要同时满足条件。」
//   「这个规则不会当空仓通道，只要市龙一符合条件加上我说的个股排名范围内排名变化符合条件就触发。
//     否则按照旧规则运行。」
//   「如果题材块的票在11-15的范围，但是又不选中它，它就变成灰化，如果不是在11-15范围，
//     正常可以叠加，正常显示」（12-16 二六三 / 大连热电 / 首开股份；12-17 首开股份）
// ══════════════════════════════════════════════════════════════════════════════════════
// 锁死的四件事：
//   ① 判定（纯函数）：市龙一 < 100% 才是 gate；11~15 名按【主板名次】不是屏幕位置；
//      Δ ≥ 8；多只只取【名次最靠前】那只；不满足/判不出 ⇒ 不触发（旧规则照常，⛔ 不是空仓）；
//   ② 灰化：常规题材块里 11~15 名内未选中的【可买】行 ⇒ 灰化 + 剔出 buyNames；
//      选中那只 / 范围外票 / 已灰行 ⛔ 一个字不动；卖点侧同步（铁律 4）；
//   ③ 计划接线：命中时 28/29/30/31/32/35 让路、37 不动、40~43 清空、34 更严优先；
//   ④ 数据链路：range30Weak 入参 → 同一份名次表 → 组合式注入 + settle 门控。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import {
  judgeRange30WeakCatchup,
  range30WeakRowOf,
  range30WeakCatchupBuyNote,
  range30WeakCatchupGrayNote,
  range30WeakCatchupSellNote,
  range30WeakCatchupHitNote,
  RANGE30_WEAK_LEADER_MAX,
  RANGE30_CATCHUP_RANK_FROM,
  RANGE30_CATCHUP_RANK_TO,
  RANGE30_CATCHUP_MIN_DELTA,
  RANGE30_WEAK_STATUS
} from './range30-weak-catchup.js';
import { buildBoardRankTable } from '../auction/board-rank-table.js';
import {
  _buildRange30WeakCatchupBlock,
  _applyRange30WeakCatchupGray,
  _applyRange30WeakCatchupSellSync
} from './tvrb-blocks.js';
import { buildTopicVolRatioPlan } from './topic-vol-ratio-rules.js';
import {
  RANGE30_WEAK_CATCHUP_RULE_NO,
  RANGE30_WEAK_CATCHUP_TAG,
  RANGE30_WEAK_CATCHUP_BLOCK_TOPIC,
  RANGE30_WEAK_CATCHUP_NO_BUY_TAG,
  RANGE30_WEAK_CATCHUP_SELL_TAG,
  NO_BUY_ACTION_TAGS
} from './tvrb-constants.js';

const ROOT = path.resolve(__dirname, '../../..');
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}
const PLAN = read('src/logic/topicvolratio/tvrb-plan.js');
const BLOCKS = read('src/logic/topicvolratio/tvrb-blocks.js');
const CONSTS = read('src/logic/topicvolratio/tvrb-constants.js');
const COMPOSABLE = read('src/composables/useTopicVolRatioBoard.js');
const OVERLAY = read('src/logic/topicvolratio/plan-live-overlay.js');
const QUIESCE = read('src/logic/topicvolratio/buy-quiesce.js');
const YIZI = read('src/logic/topicvolratio/auction-yizi-tag.js');
const SETTLE = read('src/logic/topicvolratio/buy-settle.js');
const SNAPSHOT = read('src/logic/topicvolratio/plan-snapshot-rules.js');
const LINES = read('src/logic/topicvolratio/tvrb-rules-lines.js');
const FACADE = read('src/logic/topicvolratio/topic-vol-ratio-rules.js');
const VIEW = read('src/views/TopicVolRatioBoard.vue');
const CSS = read('src/assets/css/topic-vol-ratio-board.css');

// ── 夹具：全市场 30日涨幅（竞价口径）表（走唯一实现 buildBoardRankTable）──────────────────
function _code(i) { return '600' + String(i + 1).padStart(3, '0'); }

/**
 * @param {Array<{stock:string, pct:number, code?:string}>} today 全市场今日涨幅（已按降序）
 * @param {Object|null} prevShifts `{ 股票名: 想要的 delta }`；null = 昨日表缺失（判不出 Δ）
 */
function _table(today, prevShifts) {
  const rows = [];
  const todayMap = new Map();
  const names = [];
  today.forEach(function(t, i) {
    rows.push({ stock: t.stock, code: t.code || _code(i) });
    todayMap.set(t.stock, { pct: t.pct });
    names.push(t.stock);
  });
  let prevMap = null;
  if (prevShifts !== null && prevShifts !== undefined) {
    const shifts = prevShifts || {};
    const N = names.length;
    const arr = new Array(N);
    const shifted = names.filter(function(n) {
      return Object.prototype.hasOwnProperty.call(shifts, n);
    });
    shifted.forEach(function(n) {
      const idx = names.indexOf(n);
      const target = idx + shifts[n];
      if (target < 0 || target >= N) throw new Error('shift out of range: ' + n);
      arr[target] = n;
    });
    let p = 0;
    names.forEach(function(n) {
      if (shifted.indexOf(n) >= 0) return;
      while (arr[p] !== undefined) p++;
      arr[p] = n; p++;
    });
    prevMap = new Map();
    arr.forEach(function(n, i) { prevMap.set(n, 500 - i); });
  }
  return buildBoardRankTable({
    date: '2026-12-16',
    rows: rows,
    todayMap: todayMap,
    todayFullMap: todayMap,
    prevCloseMap: prevMap
  });
}

function _row(tbl, name) {
  return tbl.list.find(function(r) { return r.stock === name; });
}

/** 尾部填充（不占主板 1~15 名：pct 远低于前面，名字也不进候选池） */
function _tail(n, startPct, step) {
  const out = [];
  const s = startPct === undefined ? 40 : startPct;
  const st = step === undefined ? 0.3 : step;
  for (let i = 0; i < n; i++) {
    out.push({ stock: '尾' + String(i + 1).padStart(2, '0'), pct: s - i * st });
  }
  return out;
}

// 12-16（用户点名）：市龙一 东方海洋 98.18% ＜ 100 ⇒ 弱势市场；
//   主板第 11 名 二六三 Δ+11，第 14 名 大连热电 Δ+73 ⇒ 多只只取名次最靠前的 二六三。
//   康力源（301001，创业板）排在屏幕第 11 个位置 ⇒ 【不占主板名次】，二六三仍是主板第 11。
function _golden1216() {
  const today = [
    { stock: '东方海洋', pct: 98.18 },
    { stock: '甲', pct: 96 }, { stock: '乙', pct: 95 }, { stock: '丙', pct: 94 },
    { stock: '丁', pct: 93 }, { stock: '戊', pct: 92 }, { stock: '己', pct: 91 },
    { stock: '庚', pct: 90 }, { stock: '辛', pct: 89 }, { stock: '壬', pct: 88 },
    { stock: '康力源', pct: 87.5, code: '301001' },   // 非主板（创业板）⇒ 不占主板名次
    { stock: '二六三', pct: 87 },                    // 主板第 11 名
    { stock: '癸', pct: 86 },                        // 主板第 12 名
    { stock: '子', pct: 85 },                        // 主板第 13 名
    { stock: '大连热电', pct: 84 },                  // 主板第 14 名
    { stock: '首开股份', pct: 83 }                   // 主板第 15 名
  ].concat(_tail(80, 40, 0.35));
  return _table(today, { '二六三': 11, '大连热电': 73 });
}

// 12-17（用户点名）：市龙一 东方海洋 85.04% ＜ 100；只有 首开股份（主板第 14 名）Δ+44 达标。
function _golden1217() {
  const today = [
    { stock: '东方海洋', pct: 85.04 },
    { stock: '甲', pct: 80 }, { stock: '乙', pct: 79 }, { stock: '丙', pct: 78 },
    { stock: '丁', pct: 77 }, { stock: '戊', pct: 76 }, { stock: '己', pct: 75 },
    { stock: '庚', pct: 74 }, { stock: '辛', pct: 73 }, { stock: '壬', pct: 72 },
    { stock: '癸', pct: 71 },                        // 第 11 名
    { stock: '子', pct: 70 },                        // 第 12 名
    { stock: '丑', pct: 69 },                        // 第 13 名
    { stock: '首开股份', pct: 68 },                  // 第 14 名
    { stock: '寅', pct: 67 }                         // 第 15 名
  ].concat(_tail(64, 40, 0.4));
  return _table(today, { '首开股份': 44 });
}

// 12-18（用户点名）：市龙一 电科网安 95.84% ＜ 100；
//   国光电器 主板第 9 名（在 11~15 之外，⛔ 不参与）；兰石重装 主板第 14 名 Δ+29 ⇒ 选中 兰石重装。
function _golden1218() {
  const today = [
    { stock: '电科网安', pct: 95.84 },
    { stock: '甲', pct: 92 }, { stock: '乙', pct: 91 }, { stock: '丙', pct: 90 },
    { stock: '丁', pct: 89 }, { stock: '戊', pct: 88 }, { stock: '己', pct: 87 },
    { stock: '庚', pct: 86 },
    { stock: '国光电器', pct: 85 },                  // 主板第 9 名（不在 11~15 名）
    { stock: '辛', pct: 84 },                        // 第 10 名
    { stock: '壬', pct: 83 },                        // 第 11 名
    { stock: '癸', pct: 82 },                        // 第 12 名
    { stock: '子', pct: 81 },                        // 第 13 名
    { stock: '兰石重装', pct: 80 },                  // 第 14 名
    { stock: '丑', pct: 79 }                         // 第 15 名
  ].concat(_tail(64, 40, 0.4));
  return _table(today, { '国光电器': 17, '兰石重装': 29 });
}

// 08-04（用户点名）：市龙一 艾艾精工 98.77% ＜ 100；柳钢股份 主板第 14 名 Δ+21 ⇒ 选中 柳钢股份。
function _golden0804() {
  const today = [
    { stock: '艾艾精工', pct: 98.77 },
    { stock: '甲', pct: 94 }, { stock: '乙', pct: 93 }, { stock: '丙', pct: 92 },
    { stock: '丁', pct: 91 }, { stock: '戊', pct: 90 }, { stock: '己', pct: 89 },
    { stock: '庚', pct: 88 }, { stock: '辛', pct: 87 }, { stock: '壬', pct: 86 },
    { stock: '癸', pct: 85 },                        // 第 11 名
    { stock: '子', pct: 84 },                        // 第 12 名
    { stock: '丑', pct: 83 },                        // 第 13 名
    { stock: '柳钢股份', pct: 82 },                  // 第 14 名
    { stock: '寅', pct: 81 }                         // 第 15 名
  ].concat(_tail(64, 40, 0.4));
  return _table(today, { '柳钢股份': 21 });
}

// ── 判定（纯函数）─────────────────────────────────────────────────────────────────────────
describe('第四十八条 · 阈值只有一个来源', () => {
  it('常量：<100% / 11~15 名 / Δ≥8', () => {
    expect(RANGE30_WEAK_LEADER_MAX).toBe(100);
    expect(RANGE30_CATCHUP_RANK_FROM).toBe(11);
    expect(RANGE30_CATCHUP_RANK_TO).toBe(15);
    expect(RANGE30_CATCHUP_MIN_DELTA).toBe(8);
  });

  it('标签 / 编号只在 tvrb-constants.js 定义一次；「不买」标签已并入 NO_BUY_ACTION_TAGS', () => {
    expect(CONSTS).toContain("export const RANGE30_WEAK_CATCHUP_RULE_NO = '四十八';");
    expect(RANGE30_WEAK_CATCHUP_RULE_NO).toBe('四十八');
    expect(RANGE30_WEAK_CATCHUP_TAG).toBe('弱势市场补涨票');
    expect(RANGE30_WEAK_CATCHUP_BLOCK_TOPIC).toBe('弱势市场补涨票 · 买点');
    expect(RANGE30_WEAK_CATCHUP_NO_BUY_TAG).toBe('11~15名未选中 · 不买');
    expect(RANGE30_WEAK_CATCHUP_SELL_TAG).toBe('补涨让位 · 走弱卖');
    expect(NO_BUY_ACTION_TAGS).toContain(RANGE30_WEAK_CATCHUP_NO_BUY_TAG);
  });
});

describe('第四十八条 · judgeRange30WeakCatchup（§10 判不出 ≠ 没有）', () => {
  it('没接名次表 / 空表 ⇒ no-table、gate=false', () => {
    [null, undefined, {}, { list: [] }].forEach(function(t) {
      const r = judgeRange30WeakCatchup(t);
      expect(r.status).toBe(RANGE30_WEAK_STATUS.NO_TABLE);
      expect(r.ok).toBe(false);
      expect(r.gate).toBe(false);
      expect(r.pick).toBe(null);
    });
  });

  it('读不到市龙一（没有主板有值票）⇒ no-shilong、gate=false', () => {
    const r = judgeRange30WeakCatchup({
      list: [{ stock: '甲', main: false, rank: null, pct: 90, delta: null }],
      shilong: null
    });
    expect(r.status).toBe(RANGE30_WEAK_STATUS.NO_SHILONG);
    expect(r.gate).toBe(false);
    expect(r.ok).toBe(false);
  });

  it('市龙一 ≥ 100% ⇒ leader-strong、gate=false（不触发，⛔ 不是空仓）', () => {
    const r = judgeRange30WeakCatchup({
      shilong: { stock: '强龙', pct: 120.5, main: true, rank: 1 },
      list: [{ stock: '强龙', pct: 120.5, main: true, rank: 1, delta: 0 }]
    });
    expect(r.status).toBe(RANGE30_WEAK_STATUS.LEADER_STRONG);
    expect(r.gate).toBe(false);
    expect(r.ok).toBe(false);
    expect(r.shilongPct).toBe(120.5);
    expect(r.reason).toContain('不触发');
  });

  it('gate 成立但 11~15 名里没有主板票 ⇒ no-pool、gate=true、ok=false', () => {
    const r = judgeRange30WeakCatchup({
      shilong: { stock: '弱龙', pct: 90, main: true, rank: 1 },
      list: [
        { stock: '弱龙', pct: 90, main: true, rank: 1, delta: 0 },
        { stock: '非主板', pct: 80, main: false, rank: null, delta: 50 }
      ]
    });
    expect(r.status).toBe(RANGE30_WEAK_STATUS.NO_POOL);
    expect(r.gate).toBe(true);
    expect(r.ok).toBe(false);
  });

  it('gate 成立、池子里有主板票但 Δ 全不可比 ⇒ delta-unknown（判不出，⛔ 不当成 0）', () => {
    const r = judgeRange30WeakCatchup({
      shilong: { stock: '弱龙', pct: 90, main: true, rank: 1 },
      list: [
        { stock: '弱龙', pct: 90, main: true, rank: 1, delta: null },
        { stock: '甲', pct: 70, main: true, rank: 11, delta: null }
      ]
    });
    expect(r.status).toBe(RANGE30_WEAK_STATUS.DELTA_UNKNOWN);
    expect(r.gate).toBe(true);
    expect(r.ok).toBe(false);
    expect(r.deltaKnown).toEqual([]);
  });

  it('边界：Δ=7 不达标、Δ=8 达标；非主板 / 第 10 名 / 第 16 名一律不进池', () => {
    const r = judgeRange30WeakCatchup({
      shilong: { stock: '龙头', pct: 90, main: true, rank: 1 },
      list: [
        { stock: '龙头', pct: 90, main: true, rank: 1, delta: 0 },
        { stock: '第十名', pct: 80, main: true, rank: 10, delta: 99 },
        { stock: '七', pct: 70, main: true, rank: 11, delta: 7 },
        { stock: '八', pct: 69, main: true, rank: 12, delta: 8 },
        { stock: '非主', pct: 68, main: false, rank: null, delta: 99 },
        { stock: '十六', pct: 67, main: true, rank: 16, delta: 99 }
      ]
    });
    expect(r.status).toBe(RANGE30_WEAK_STATUS.HIT);
    expect(r.pool.map(function(x) { return x.stock; })).toEqual(['七', '八']);
    expect(r.candidates.map(function(x) { return x.stock; })).toEqual(['八']);
    expect(r.pick.stock).toBe('八');
  });

  it('同时满足才触发：gate 成立但 11~15 名 Δ 全 < 8 ⇒ no-pick、ok=false（按旧规则走）', () => {
    const r = judgeRange30WeakCatchup({
      shilong: { stock: '弱龙', pct: 90, main: true, rank: 1 },
      list: [
        { stock: '弱龙', pct: 90, main: true, rank: 1, delta: 0 },
        { stock: '甲', pct: 70, main: true, rank: 11, delta: 6 },
        { stock: '乙', pct: 69, main: true, rank: 12, delta: 1 }
      ]
    });
    expect(r.status).toBe(RANGE30_WEAK_STATUS.NO_PICK);
    expect(r.gate).toBe(true);
    expect(r.ok).toBe(false);
    expect(r.pick).toBe(null);
    expect(r.reason).toContain('按旧规则运行');
  });
});

describe('第四十八条 · golden case（真实日期，走 buildBoardRankTable 唯一名次实现）', () => {
  // ★ [SCREEN-SCOPE 2026-12-21] 本组 golden case 的 delta 由夹具按【当时的全市场口径】给定，
  //   测的是「判定函数在给定 delta 时的行为」—— 判定函数本体与阈值 Δ≥8 未变，故这些用例保留。
  //   ★ 新口径（2026-12-21 用户拍板）：delta 改由【调用点】按【今日屏幕行】口径喂进来
  //   （useTopicVolRatioBoard#_r30WeakTable 收窄 todayFullMap），屏幕行外票不再干扰。
  //   下面新增一条「屏幕行口径小 Δ」用例，验证 Δ<8 时 no-pick 不触发（汇源通信 +5 场景）。
  it('★ [SCREEN-SCOPE 12-21] 屏幕行口径下 11~15 名 Δ 都是小值（汇源通信 +1）⇒ no-pick、不命中第48条', () => {
    // 15 只主板票：市龙一第 1 名（95.84% <100% gate 成立）；汇源通信排第 12（在 11~15 名池内）
    const rows = [];
    const todayMap = new Map();
    const prevMap = new Map();
    for (let i = 1; i <= 15; i++) {
      const code = '6000' + String(i).padStart(2, '0');
      const nm = '票' + String(i).padStart(2, '0');
      rows.push({ stock: nm, code: code });
      todayMap.set(nm, 100 - i);           // 今日：票01(99) > 票02(98) > ... 汇源通信换成票12
      prevMap.set(nm, 100 - i);            // 昨日完全相同 ⇒ 所有 Δ=0
    }
    // 把票12 换成 汇源通信（真实代码），验证屏幕行口径下它 Δ 小
    rows[11] = { stock: '汇源通信', code: '000586' };
    todayMap.delete('票12'); prevMap.delete('票12');
    todayMap.set('汇源通信', 88);          // 今日第 12
    prevMap.set('汇源通信', 87);           // 昨日：88 的名次 → 也在第 12 附近 ⇒ Δ≈+1（<8）
    const tbl = buildBoardRankTable({
      date: '2026-12-18', rows: rows, todayMap: todayMap,
      todayFullMap: todayMap,   // 屏幕行口径（收窄后）
      prevCloseMap: prevMap
    });
    const hy = _row(tbl, '汇源通信');
    expect(hy.rank).toBeGreaterThanOrEqual(11);
    expect(hy.rank).toBeLessThanOrEqual(15);
    expect(Math.abs(hy.delta)).toBeLessThan(8);   // 屏幕行口径小位移
    const r = judgeRange30WeakCatchup(tbl);
    expect(r.gate).toBe(true);
    expect(r.ok).toBe(false);
    expect(r.status).toBe(RANGE30_WEAK_STATUS.NO_PICK);
  });

  it('12-16：市龙一 东方海洋 98.18% ⇒ 选中 二六三（主板第 11 名，Δ+11）；大连热电（第 14 名，Δ+73）名次靠后不选', () => {
    const tbl = _golden1216();
    // 夹具自证：非主板 康力源 不占主板名次 ⇒ 二六三仍是主板第 11 名
    expect(_row(tbl, '康力源').main).toBe(false);
    expect(_row(tbl, '康力源').rank).toBe(null);
    expect(_row(tbl, '二六三').rank).toBe(11);
    expect(_row(tbl, '二六三').delta).toBe(11);
    expect(_row(tbl, '大连热电').rank).toBe(14);
    expect(_row(tbl, '大连热电').delta).toBe(73);

    const r = judgeRange30WeakCatchup(tbl);
    expect(r.status).toBe(RANGE30_WEAK_STATUS.HIT);
    expect(r.gate).toBe(true);
    expect(r.shilongName).toBe('东方海洋');
    expect(r.shilongPctText).toBe('98.18%');
    expect(r.pool.map(function(x) { return x.stock; }))
      .toEqual(['二六三', '癸', '子', '大连热电', '首开股份']);
    expect(r.candidates.map(function(x) { return x.stock; })).toEqual(['二六三', '大连热电']);
    expect(r.pick.stock).toBe('二六三');
    expect(r.pick.rank).toBe(11);
    expect(r.pick.delta).toBe(11);
    // 非主板 康力源 不在候选池
    expect(r.byName.has('康力源')).toBe(true);
    expect(r.pool.some(function(x) { return x.stock === '康力源'; })).toBe(false);
  });

  it('12-17：市龙一 东方海洋 85.04% ⇒ 唯一候选 首开股份（主板第 14 名，Δ+44）', () => {
    const tbl = _golden1217();
    expect(_row(tbl, '首开股份').rank).toBe(14);
    expect(_row(tbl, '首开股份').delta).toBe(44);
    const r = judgeRange30WeakCatchup(tbl);
    expect(r.status).toBe(RANGE30_WEAK_STATUS.HIT);
    expect(r.candidates.map(function(x) { return x.stock; })).toEqual(['首开股份']);
    expect(r.pick.stock).toBe('首开股份');
    expect(r.pick.rank).toBe(14);
  });

  it('12-18：市龙一 电科网安 95.84% ⇒ 国光电器（第 9 名）不在 11~15 名不参与 ⇒ 选中 兰石重装（第 14 名，Δ+29）', () => {
    const tbl = _golden1218();
    expect(_row(tbl, '国光电器').rank).toBe(9);
    expect(_row(tbl, '国光电器').delta).toBe(17);
    expect(_row(tbl, '兰石重装').rank).toBe(14);
    expect(_row(tbl, '兰石重装').delta).toBe(29);
    const r = judgeRange30WeakCatchup(tbl);
    expect(r.status).toBe(RANGE30_WEAK_STATUS.HIT);
    expect(r.pool.map(function(x) { return x.stock; })).not.toContain('国光电器');
    expect(r.candidates.map(function(x) { return x.stock; })).toEqual(['兰石重装']);
    expect(r.pick.stock).toBe('兰石重装');
    expect(r.pick.delta).toBe(29);
  });

  it('08-04：市龙一 艾艾精工 98.77% ⇒ 选中 柳钢股份（主板第 14 名，Δ+21）', () => {
    const tbl = _golden0804();
    const r = judgeRange30WeakCatchup(tbl);
    expect(r.status).toBe(RANGE30_WEAK_STATUS.HIT);
    expect(r.pick.stock).toBe('柳钢股份');
    expect(r.pick.rank).toBe(14);
  });

  it('11-20：市龙一 ≥ 100% ⇒ 不触发（leader-strong）', () => {
    const tbl = _table([
      { stock: '强势龙', pct: 105 },
      { stock: '甲', pct: 90 }, { stock: '乙', pct: 89 }, { stock: '丙', pct: 88 },
      { stock: '丁', pct: 87 }, { stock: '戊', pct: 86 }, { stock: '己', pct: 85 },
      { stock: '庚', pct: 84 }, { stock: '辛', pct: 83 }, { stock: '壬', pct: 82 },
      { stock: '癸', pct: 81 }, { stock: '子', pct: 80 }, { stock: '丑', pct: 79 },
      { stock: '寅', pct: 78 }, { stock: '卯', pct: 77 }
    ].concat(_tail(10, 40)), { '癸': 10 });
    const r = judgeRange30WeakCatchup(tbl);
    expect(r.status).toBe(RANGE30_WEAK_STATUS.LEADER_STRONG);
    expect(r.gate).toBe(false);
    expect(r.ok).toBe(false);
  });
});

// ── 两侧文案（铁律 4）─────────────────────────────────────────────────────────────────────
describe('第四十八条 · 两侧文案', () => {
  const res = judgeRange30WeakCatchup(_golden1216());
  const row = _row(_golden1216(), '二六三');
  const grayRow = _row(_golden1216(), '大连热电');

  it('range30WeakRowOf：按名字取行；找不到 ⇒ null', () => {
    expect(range30WeakRowOf(res, '二六三').stock).toBe('二六三');
    expect(range30WeakRowOf(res, '不存在')).toBe(null);
    expect(range30WeakRowOf(null, '二六三')).toBe(null);
  });

  it('买点侧说明写清：市龙一/弱势市场/11~15/Δ≥8/名次最靠前/让路与不动', () => {
    const s = range30WeakCatchupBuyNote(res, row, '常规买', '原说明');
    expect(s).toContain('弱势市场补涨票');
    expect(s).toContain('东方海洋');
    expect(s).toContain('98.18%');
    expect(s).toContain('11~15');
    expect(s).toContain('排名变化 ≥ 8');
    expect(s).toContain('二六三');
    expect(s).toContain('+11');
    expect(s).toContain('28 / 29 / 30 / 31 / 32 / 35');
    expect(s).toContain('常规买');
  });

  it('灰化说明写清：在 11~15 名内、未被选中、不买不替补（标签含「11~15名未选中 · 不买」）', () => {
    const s = range30WeakCatchupGrayNote(res, grayRow, '二六三');
    expect(s).toContain(RANGE30_WEAK_CATCHUP_NO_BUY_TAG);
    expect(s).toContain('大连热电');
    expect(s).toContain('第 14 名');
    expect(s).toContain('二六三');
    expect(s).toContain('不买');
    expect(s).toContain('不替补');
  });

  it('卖点侧说明写清：补涨让位 · 走弱卖（买点说不买 ⇒ 卖点不能还标持有）', () => {
    const s = range30WeakCatchupSellNote(res, grayRow, '二六三', 14, 73);
    expect(s).toContain(RANGE30_WEAK_CATCHUP_SELL_TAG);
    expect(s).toContain('大连热电');
    expect(s).toContain('+73');
    expect(s).toContain('未被选中');
  });

  it('命中总说明含：同日其它候选、灰化名单、让路与不变', () => {
    const s = range30WeakCatchupHitNote(res, ['大连热电', '首开股份']);
    expect(s).toContain('二六三');
    expect(s).toContain('大连热电');
    expect(s).toContain('+73');
    expect(s).toContain('首开股份');
    expect(s).toContain('让路');
    expect(s).toContain('第三十七条续命不受影响');
  });
});

// ── 灰化 / 独立块 / 卖点同步（tvrb-blocks）────────────────────────────────────────────────
describe('第四十八条 · _applyRange30WeakCatchupGray（11~15 名内未选中 ⇒ 灰化不买）', () => {
  const res = judgeRange30WeakCatchup(_golden1216());
  function _pick(name, tag) {
    return { name: name, code: '600014', aucShare: 20, position: '轻仓', holdTag: '',
      buyActionTag: tag || '轻仓买', actionNote: '原说明' };
  }
  function _out() {
    const p1 = _pick('大连热电');
    const p2 = _pick('首开股份');
    const p3 = _pick('二六三');     // 选中那只（即使也在 11~15 名内也不动）
    const p4 = _pick('庚');          // 在 11~15 范围外
    const p5 = _pick('甲', '其他规则灰'); // 已经是「不买」行：保留更具体原因
    const p6 = { name: '康力源', code: '301001', buyActionTag: '轻仓买', actionNote: '原说明' };
    const blk = { topic: '题材A', picks: [p1, p2, p3, p4, p5, p6], notes: [] };
    return { blocks: [blk], buy: { heavy: blk },
      buyNames: new Set(['大连热电', '首开股份', '二六三', '庚', '甲', '康力源']), sell: [], notes: [] };
  }

  it('11~15 名内未选中的可买行 ⇒ 灰化 + 标签 + 剔出 buyNames；范围外 / 选中那只 / 非主板不动', () => {
    const out = _out();
    const gray = _applyRange30WeakCatchupGray(out, res);
    expect(gray.count).toBe(2);
    expect(gray.names.sort()).toEqual(['大连热电', '首开股份'].sort());

    const picks = out.blocks[0].picks;
    const dl = picks.find(function(p) { return p.name === '大连热电'; });
    expect(dl.buyActionTag).toBe(RANGE30_WEAK_CATCHUP_NO_BUY_TAG);
    expect(dl.noBuyRowGray).toBe(true);
    expect(dl.range30WeakGray).toBe(true);
    expect(dl.position).toBe('');
    expect(dl.holdTag).toBe('');
    expect(dl.actionNote).toContain('不买');
    expect(out.buyNames.has('大连热电')).toBe(false);

    const sk = picks.find(function(p) { return p.name === '首开股份'; });
    expect(sk.buyActionTag).toBe(RANGE30_WEAK_CATCHUP_NO_BUY_TAG);
    expect(out.buyNames.has('首开股份')).toBe(false);

    const pick = picks.find(function(p) { return p.name === '二六三'; });
    expect(pick.buyActionTag).toBe('轻仓买');
    expect(pick.range30WeakGray).toBeUndefined();
    expect(out.buyNames.has('二六三')).toBe(true);

    const far = picks.find(function(p) { return p.name === '庚'; });
    expect(far.buyActionTag).toBe('轻仓买');
    expect(out.buyNames.has('庚')).toBe(true);

    const already = picks.find(function(p) { return p.name === '甲'; });
    expect(already.buyActionTag).toBe('其他规则灰');
    expect(already.range30WeakGray).toBeUndefined();

    const nonMain = picks.find(function(p) { return p.name === '康力源'; });
    expect(nonMain.buyActionTag).toBe('轻仓买');

    expect(out.blocks[0].range30WeakGray).toBe(true);
    expect(out.blocks[0].notes.join('')).toContain('第四十八条');
  });

  it('不是 hit（如 leader-strong）⇒ 一行不动', () => {
    const out = _out();
    const gray = _applyRange30WeakCatchupGray(out, { status: 'leader-strong', pick: null, byName: new Map() });
    expect(gray.count).toBe(0);
    expect(out.buyNames.size).toBe(6);
  });
});

describe('第四十八条 · _buildRange30WeakCatchupBlock（独立块，渲染在灰化容器之外）', () => {
  const res = judgeRange30WeakCatchup(_golden1216());

  it('status ≠ hit ⇒ block = null', () => {
    expect(_buildRange30WeakCatchupBlock({ status: 'no-pick' }, [], {}).block).toBe(null);
    expect(_buildRange30WeakCatchupBlock(null, [], {}).block).toBe(null);
  });

  it('只造 1 只（选中票）：标签 / 备注 / 模式 / 说明齐全；取不到成员也照常出票', () => {
    const built = _buildRange30WeakCatchupBlock(res, [], {});
    const b = built.block;
    expect(b).toBeTruthy();
    expect(b.picks).toHaveLength(1);
    const p = b.picks[0];
    expect(p.name).toBe('二六三');
    expect(p.buyActionTag).toBe(RANGE30_WEAK_CATCHUP_TAG);
    expect(p.dragonLabel).toBe('30日第11名');
    expect(p.buyActionTone).toBeTruthy();
    expect(b.mode).toBe('range30weakcatchup');
    expect(b.ruleNo).toBe(RANGE30_WEAK_CATCHUP_RULE_NO);
    expect(b.isRange30WeakCatchup).toBe(true);
    expect(b.topic).toBe(RANGE30_WEAK_CATCHUP_BLOCK_TOPIC);
    expect(b.notes.join('')).toContain('不是');
    expect(b.notes.join('')).toContain('第二十八 / 二十九 / 三十 / 三十一 / 三十二 / 三十五条让路');
    expect(b.notes.join('')).toContain('占比留空');
    expect(p.actionNote).toContain('东方海洋');
  });
});

describe('第四十八条 · _applyRange30WeakCatchupSellSync（铁律 4：卖点侧同步）', () => {
  const res = judgeRange30WeakCatchup(_golden1216());

  it('被灰化行原来标【持有】⇒ 改【补涨让位 · 走弱卖】+ 同一原因；选中票 / 无关票不动', () => {
    const out = {
      sell: [{
        topic: '题材A',
        items: [
          { name: '大连热电', sellActionTag: '持有', holdTag: '持有', actionNote: '旧说明' },
          { name: '二六三', sellActionTag: '持有', actionNote: '' },
          { name: '无关票', sellActionTag: '持有', actionNote: '不动' }
        ]
      }]
    };
    const n = _applyRange30WeakCatchupSellSync(out, res, { names: ['大连热电', '首开股份'] });
    expect(n).toBe(1);
    const it0 = out.sell[0].items[0];
    expect(it0.sellActionTag).toBe(RANGE30_WEAK_CATCHUP_SELL_TAG);
    expect(it0.sellActionTone).toBe('sell');
    expect(it0.holdTag).toBe('');
    expect(it0.range30WeakGray).toBe(true);
    expect(it0.actionNote).toContain('补涨让位');
    expect(it0.actionNote).toContain('旧说明');
    expect(out.sell[0].items[1].sellActionTag).toBe('持有');
    expect(out.sell[0].items[2].actionNote).toBe('不动');
  });

  it('没有灰化名单（空）⇒ 一行不动', () => {
    const out = { sell: [{ topic: 'A', items: [{ name: '大连热电', sellActionTag: '持有' }] }] };
    expect(_applyRange30WeakCatchupSellSync(out, res, { names: [] })).toBe(0);
    expect(out.sell[0].items[0].sellActionTag).toBe('持有');
  });
});

// ── 计划层接线（buildTopicVolRatioPlan）──────────────────────────────────────────────────
describe('第四十八条 · 计划层接线（buildTopicVolRatioPlan）', () => {
  function _m(name, opts) {
    return Object.assign({
      name: name, isYizi: false, pct: 20, aucPct: 5, aucVolRatio: 5,
      aucShare: null, volRatioDir: '', code: '600001', countable: true, inheritSold: false
    }, opts || {});
  }
  function _topic(members) {
    return { topic: '题材A', rank: 1, count: members.length,
      yiziCount: 0, members: members };
  }
  function _dm(names) {
    const mp = new Map();
    names.forEach(function(n, i) { mp.set(n, { rank: i + 1, topic: '题材A', groupSize: names.length, pct: 20 }); });
    return mp;
  }
  // 10 只（big 档取 2 只），最高量比 = 大连热电 / 首开股份 ⇒ 常规块正好选出这两只（都在 11~15 名内）
  function _topic1616() {
    return _topic([
      _m('大连热电', { aucVolRatio: 100 }),
      _m('首开股份', { aucVolRatio: 90 }),
      _m('二六三', { aucVolRatio: 10 }),
      _m('癸', { aucVolRatio: 20 }), _m('子', { aucVolRatio: 20 }),
      _m('甲', { aucVolRatio: 20 }), _m('乙', { aucVolRatio: 20 }),
      _m('丙', { aucVolRatio: 20 }), _m('丁', { aucVolRatio: 20 }), _m('戊', { aucVolRatio: 20 })
    ]);
  }
  const _names = ['大连热电', '首开股份', '二六三', '癸', '子', '甲', '乙', '丙', '丁', '戊'];

  it('12-16 命中：独立块挂 out.range30WeakCatchup / out.buy.range30WeakCatchup；选中票进 buyNames；11~15 名内的常规行灰化', function() {
    const dm = _dm(_names);
    const plan = buildTopicVolRatioPlan([_topic1616()], dm, {
      date: '2026-12-16',
      range30Weak: { table: _golden1216(), date: '2026-12-16', prevDate: '2026-12-15' }
    });
    expect(plan.range30WeakCatchup).toBeTruthy();
    expect(plan.range30WeakCatchup.picks.map(function(p) { return p.name; })).toEqual(['二六三']);
    expect(plan.buy.range30WeakCatchup).toBe(plan.range30WeakCatchup);
    expect(plan.buyNames.has('二六三')).toBe(true);
    // 常规块里的 大连热电 / 首开股份（都在 11~15 名内且未被选中）⇒ 灰化 + 不在 buyNames
    const picks = plan.blocks[0].picks;
    expect(picks.map(function(p) { return p.name; })).toEqual(['大连热电', '首开股份']);
    picks.forEach(function(p) {
      expect(p.buyActionTag).toBe(RANGE30_WEAK_CATCHUP_NO_BUY_TAG);
      expect(p.noBuyRowGray).toBe(true);
      expect(plan.buyNames.has(p.name)).toBe(false);
    });
    expect(plan.notes.join('')).toContain('第四十八条');
    expect(plan.notes.join('')).toContain('大连热电');
  });

  it('表未注入（旧调用方 / 单测夹具）⇒ 零行为变化：槽位 null、常规块照常可买、无本条说明', function() {
    const dm = _dm(_names);
    const plan = buildTopicVolRatioPlan([_topic1616()], dm, { date: '2026-12-16' });
    expect(plan.range30WeakCatchup).toBe(null);
    expect(plan.buy.range30WeakCatchup).toBe(null);
    expect(plan.blocks[0].picks.map(function(p) { return p.name; })).toEqual(['大连热电', '首开股份']);
    plan.blocks[0].picks.forEach(function(p) {
      expect(p.buyActionTag).not.toBe(RANGE30_WEAK_CATCHUP_NO_BUY_TAG);
    });
    expect(plan.buyNames.has('大连热电')).toBe(true);
    expect(plan.notes.join('')).not.toContain('弱势市场补涨票');
  });

  it('市龙一 ≥ 100%（gate 不成立）⇒ 不触发、旧规则照常（常规块不灰）', function() {
    const dm = _dm(_names);
    const tbl = _table([
      { stock: '强势龙', pct: 120 },
      { stock: '甲', pct: 70 }, { stock: '乙', pct: 69 }, { stock: '丙', pct: 68 },
      { stock: '丁', pct: 67 }, { stock: '戊', pct: 66 }, { stock: '己', pct: 65 },
      { stock: '庚', pct: 64 }, { stock: '辛', pct: 63 }, { stock: '壬', pct: 62 },
      { stock: '癸', pct: 61 }, { stock: '子', pct: 60 }, { stock: '丑', pct: 59 },
      { stock: '寅', pct: 58 }, { stock: '卯', pct: 57 }
    ], { '癸': 2 });
    const plan = buildTopicVolRatioPlan([_topic1616()], dm, {
      date: '2026-12-16',
      range30Weak: { table: tbl, date: '2026-12-16', prevDate: '2026-12-15' }
    });
    expect(plan.range30WeakCatchup).toBe(null);
    expect(plan.notes.join('')).not.toContain('弱势市场补涨票');
    expect(plan.buyNames.has('大连热电')).toBe(true);
    expect(plan.buyNames.has('首开股份')).toBe(true);
  });

  it('gate 成立但无票达标 ⇒ 写「本条不触发」说明、不俘获旧规则（常规块照常可买）', function() {
    const dm = _dm(_names);
    const tbl = _table([
      { stock: '弱龙', pct: 95 },
      { stock: '甲', pct: 70 }, { stock: '乙', pct: 69 }, { stock: '丙', pct: 68 },
      { stock: '丁', pct: 67 }, { stock: '戊', pct: 66 }, { stock: '己', pct: 65 },
      { stock: '庚', pct: 64 }, { stock: '辛', pct: 63 }, { stock: '壬', pct: 62 },
      { stock: '癸', pct: 61 }, { stock: '子', pct: 60 }, { stock: '丑', pct: 59 },
      { stock: '寅', pct: 58 }, { stock: '卯', pct: 57 }
    ], {});
    const plan = buildTopicVolRatioPlan([_topic1616()], dm, {
      date: '2026-12-16',
      range30Weak: { table: tbl, date: '2026-12-16', prevDate: '2026-12-15' }
    });
    expect(plan.range30WeakCatchup).toBe(null);
    expect(plan.notes.join('')).toContain('第四十八条');
    expect(plan.notes.join('')).toContain('不触发');
    expect(plan.buyNames.has('大连热电')).toBe(true);
    expect(plan.buyNames.has('首开股份')).toBe(true);
  });

  it('12-17 空仓提醒日照常触发（⛔ 不是空仓通道）：第三十/三十一/三十五条让路；选中 首开股份', function() {
    const dm = _dm(_names);
    // 量比给 5（平均 < 25）⇒ 第十九条空仓提醒成立（12-17 是空仓/退潮日）
    const topic = _topic([
      _m('首开股份', { aucVolRatio: 5, code: '600001' }),
      _m('甲', { aucVolRatio: 5 }), _m('乙', { aucVolRatio: 5 }),
      _m('丙', { aucVolRatio: 5 }), _m('丁', { aucVolRatio: 5 })
    ]);
    const plan = buildTopicVolRatioPlan([topic], dm, {
      date: '2026-12-17',
      range30Weak: { table: _golden1217(), date: '2026-12-17', prevDate: '2026-12-16' }
    });
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.range30WeakCatchup).toBeTruthy();
    expect(plan.range30WeakCatchup.picks.map(function(p) { return p.name; })).toEqual(['首开股份']);
    expect(plan.buy.range30WeakCatchup).toBe(plan.range30WeakCatchup);
    expect(plan.buyNames.has('首开股份')).toBe(true);
    // 28 / 29 / 30 / 31 / 32 / 35 让路（不造块）
    expect(plan.newDragon).toBe(null);
    expect(plan.range10Backup).toBe(null);
    expect(plan.weakHuddle).toBe(null);
    expect(plan.catchUp).toBe(null);
    expect(plan.top30Huddle).toBe(null);
    expect(plan.notes.join('')).toContain('让路');
  });
});

// ── 静态接线锁（防「改了一处、漏了一处」）───────────────────────────────────────────────
describe('第四十八条 · 接线锁（静态断言）', () => {
  it('tvrb-plan：判定在现金提醒分支之前，且先于第二十八条构造', function() {
    const iJudged = PLAN.indexOf('const _r30Weak = judgeRange30WeakCatchup(_r30WeakTable);');
    const iSwitch = PLAN.indexOf('if (switchNewDragon && _r30WeakHit) {');
    const iCash = PLAN.indexOf('} else if (out.cashAlert.show) {');
    expect(iJudged).toBeGreaterThan(-1);
    expect(iJudged).toBeLessThan(iSwitch);
    expect(iJudged).toBeLessThan(iCash);
  });

  it('tvrb-plan：28/29/32 各自以 `&& _r30WeakHit` 提前分支让路；30/31/35 在现金提醒分支里整段让路', function() {
    expect(PLAN).toContain('if (switchNewDragon && _r30WeakHit) {');
    expect(PLAN).toContain('else if (switchNewDragon) {');
    expect(PLAN).toContain('if (out.leaderLimitDown && _r30WeakHit) {');
    expect(PLAN).toContain('} else if (out.leaderLimitDown && out.top30Huddle) {');
    expect(PLAN).toContain('if (r10Need && _r30WeakHit) {');
    expect(PLAN).toContain('} else if (r10Need) {');
    const iCashApply = PLAN.indexOf('_applyCashAlertBuyRules(out.blocks, out.cashAlert);');
    const iGate = PLAN.indexOf('if (_r30WeakHit) {', iCashApply);
    const iWh = PLAN.indexOf('const whTopic =', iCashApply);
    expect(iGate).toBeGreaterThan(iCashApply);
    expect(iGate).toBeLessThan(iWh);
    expect(PLAN).toContain('第三十 / 三十一 / 三十五条 · 今日让路');
    // 第三十七条续命不动：不应出现 `newDragonLife && _r30WeakHit`
    expect(PLAN).not.toContain('newDragonLife && _r30WeakHit');
    expect(PLAN).not.toContain('_r30WeakHit && newDragonLife');
  });

  it('tvrb-plan：命中后灰化 + 独立块 + buyNames；卖点同步排在 44/45/46/47 之前', function() {
    expect(PLAN).toContain('_applyRange30WeakCatchupGray(out, _r30Weak);');
    expect(PLAN).toContain('_buildRange30WeakCatchupBlock(_r30Weak, list, fOpts)');
    expect(PLAN).toContain('out.range30WeakCatchup = _r30Built.block;');
    expect(PLAN).toContain('out.buy.range30WeakCatchup = out.range30WeakCatchup;');
    expect(PLAN).toContain('out.notes.push(range30WeakCatchupHitNote(_r30Weak, _r30Gray.names));');
    const iSellSync = PLAN.indexOf('_applyRange30WeakCatchupSellSync(out, _r30Weak, _r30Gray);');
    expect(iSellSync).toBeGreaterThan(-1);
    // 34 异动扫场（会清掉本槽位）必须排在命中动作之后
    expect(iSellSync).toBeGreaterThan(PLAN.indexOf('_buildRange30WeakCatchupBlock(_r30Weak, list, fOpts)'));
  });

  it('tvrb-plan：两处「清空买点侧」+ 偏离/出口/计数/看板外过滤都列出新槽位', function() {
    expect(PLAN.split('out.range30WeakCatchup = null;').length - 1).toBe(2);
    expect(PLAN.split('out.buy.range30WeakCatchup = null;').length - 1).toBe(2);
    expect(PLAN.split('range30WeakCatchup: null').length - 1).toBe(2);
    // 偏离警告（_applyDeviationNearRule）
    expect(PLAN).toContain('out.buy.newDragonLife, out.buy.range30WeakCatchup);');
    // 看板外过滤（_applyOffBoardPickFilter）
    expect(PLAN).toContain("'catchUp', 'top30Huddle', 'newCycleBuy', 'newDragonLife', 'range30WeakCatchup'");
    // 今日能下单只数
    expect(PLAN).toContain('if (out.range30WeakCatchup) countUnique(out.range30WeakCatchup.picks);');
  });

  it('tvrb-blocks：三个函数已导出；4 处让路清单（含 40~43 / 41 首日破百次日）都清掉本槽位', function() {
    expect(BLOCKS).toContain('export function _buildRange30WeakCatchupBlock(');
    expect(BLOCKS).toContain('export function _applyRange30WeakCatchupGray(');
    expect(BLOCKS).toContain('export function _applyRange30WeakCatchupSellSync(');
    expect(BLOCKS.split("'range30WeakCatchup']").length - 1).toBe(4);
    expect(BLOCKS).toContain("mode: 'range30weakcatchup'");
    expect(BLOCKS).toContain('isRange30WeakCatchup: true');
    expect(BLOCKS).toContain('ruleNo: RANGE30_WEAK_CATCHUP_RULE_NO');
  });

  it('plan-live-overlay / buy-quiesce / auction-yizi-tag 三处独立槽位清单都含它', function() {
    expect(OVERLAY).toContain("'range30WeakCatchup'");
    expect(QUIESCE).toContain("'range30WeakCatchup'");
    expect(QUIESCE).toContain("range30WeakCatchup: 'r30w'");
    expect(YIZI).toContain("'range30WeakCatchup'");
  });

  it('组合式：同一份名次表注入 plan，并建立响应式依赖（漏掉 ⇒ 永远停在判不出）', function() {
    expect(COMPOSABLE).toContain('readAuctionLegRange30Pct(d)');
    expect(COMPOSABLE).toContain("ensurePrevRankTable(pd, 'close', 'r30')");
    expect(COMPOSABLE).toContain('buildBoardRankTable({');
    // ★ [SCREEN-SCOPE 12-21] 钉住「delta 用屏幕行口径」：todayFullMap 必须是收窄后的 _screenMap，
    //   ⛔ 不许退回去传全市场 _todayMap（那会让汇源通信算出 +53 而非屏幕的 +5）
    expect(COMPOSABLE).toContain('todayFullMap: _screenMap');
    expect(COMPOSABLE).toContain('range30Weak: { table: _r30WeakTable, date: d, prevDate: pd || \'\' }');
    expect(COMPOSABLE).toContain('void r30WeakTodayMap.value;');
    expect(COMPOSABLE).toContain('void r30WeakPrevPcts.value;');
    expect(COMPOSABLE).toContain('range30WeakReady:');
    expect(COMPOSABLE).toContain('const range30WeakCatchup = computed(');
    expect(COMPOSABLE).toContain('range30WeakCatchup,');
  });

  it('buy-settle：名次表未就绪 ⇒ 不定稿（missing 点名第48条）', function() {
    expect(SETTLE).toContain('if (o.range30WeakReady === false) {');
    expect(SETTLE).toContain("missing.push('30日涨幅竞价名次表（第48条）');");
  });

  it('规则版本已 bump 到 ≥100（★ 12-21 Δ 口径退役全市场→屏幕行，历史日重算 + 升 sw；12-22 只加标签/文案 100→101）', function() {
    const m = /export const TVRB_RULES_VERSION = (\d+);/.exec(SNAPSHOT);
    expect(m).not.toBeNull();
    expect(Number(m[1])).toBeGreaterThanOrEqual(100);
  });

  it('手册有第四十八条全文；门面导出判定与文案；视图 / 样式各自独立', function() {
    expect(LINES).toContain('四十八条、【弱势市场补涨票】');
    expect(FACADE).toContain('judgeRange30WeakCatchup');
    expect(VIEW).toContain('v-if="range30WeakCatchup"');
    expect(VIEW).toContain(':block="range30WeakCatchup"');
    expect(CSS).toContain('.tvrb-r30weak-only-buy');
  });
});
