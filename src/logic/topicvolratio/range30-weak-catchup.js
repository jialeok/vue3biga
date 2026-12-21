// range30-weak-catchup.js — 第四十八条【市龙一 30日涨幅（竞价口径）< 100% ⇒ 11~15 名里选补涨票】
//   （Logic 层 · 纯函数 · 可单测 · 唯一判定实现，§6 / §15）
//
// ══════════════════════════════════════════════════════════════════════════════════════
// ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 用户原话（逐字）：
//   「当天市龙一30日涨幅竞价口径小于100%，说明是弱势市场，原因是市龙头只打宽度，高度不够，
//     不打高度情况下，选择市场补涨的票，从11-15名中挑选，排名变化≥8的票，如果出现多只，
//     只选排名最靠前那只，作为当天股票列表补涨票。（那些避让条件也写下）」
//   「这个规则不会当空仓通道，只要市龙一符合条件加上我说的个股排名范围内排名变化符合条件就触发。
//     否则按照旧规则运行。」
//   「如果不出现按照旧规则走就可以了。……需要同时满足条件。」
//   「如果题材块的票在11-15的范围，但是又不选中它，它就变成灰化，如果不是在11-15范围，
//     正常可以叠加，正常显示」（12-16 二六三 / 大连热电 / 首开股份；12-17 首开股份）
//
//   ★ 口径（逐条，均已由用户拍板）：
//     ① 当天【市龙一】= 30日涨幅 **9:25 竞价口径** 排名第一的【主板】票（`buildBoardRankTable().shilong`，
//        与屏幕同一份名次表）；它的 30 日涨幅 **< 100%** ⇒ 弱势市场（gate）。
//     ② 在【主板名次 11~15 名】里找【排名变化 Δ ≥ 8】（`delta = 昨名次 − 今名次`，★ 2026-12-21 口径退役：
//        原【全市场可比集合】→【今日屏幕行可比集合】，与看板屏幕排名变化同一把尺子；
//        `buildBoardRankTable` 唯一实现）的票；非主板不参与（主板名次本来就是只给主板编号）。
//     ③ 同时满足 ① + ② 才算触发；只选【名次最靠前】的那 1 只（如 12-16 二六三 #11 Δ+11 胜过
//        大连热电 #14 Δ+73）。
//     ④ 不出现（gate 成立但无票满足 / Δ 判不出）⇒ **新规则不触发、旧规则照常跑**（⛔ 不是空仓）。
//     ⑤ 命中时：28 / 29 / 30 / 31 / 32 / 35 六条让路（不出票）；37 续命只是持有规则、**不变**；
//        34 全场空仓优先（让位）；40~43 新周期更高优先级（在计划层清空槽位）。
//     ⑥ 叠加：命中时，常规题材块里【在 11~15 名范围内、但不是选中那只】的可买行 ⇒ 灰化不买
//        （标签【`RANGE30_WEAK_CATCHUP_NO_BUY_TAG`】）；不在 11~15 名范围内的行 ⇒ 原样保留可买（叠加显示）；
//        选中那只若也在题材块里 ⇒ 原行照常显示 + 独立补涨票块再加一行（两处都保留）。
//     ⑦ 卖点侧同步（铁律 4）：被灰化的行原来标【持有】的改【`RANGE30_WEAK_CATCHUP_SELL_TAG`】+ 同一原因。
// ══════════════════════════════════════════════════════════════════════════════════════

import { hasRankValue } from '../auction/board-rank-table.js';
import {
  RANGE30_WEAK_CATCHUP_RULE_NO,
  RANGE30_WEAK_CATCHUP_TAG,
  RANGE30_WEAK_CATCHUP_NO_BUY_TAG,
  RANGE30_WEAK_CATCHUP_SELL_TAG
} from './tvrb-constants.js';

// ── 阈值 / 范围（唯一来源，手册与测试都从这里取；⛔ 别处不许再写死 100 / 11 / 15 / 8）──────
/** 市龙一 30日涨幅（竞价口径）必须【严格小于】它才算「弱势市场」 */
export const RANGE30_WEAK_LEADER_MAX = 100;
/** 候选名次区间（**主板名次**，不是屏幕位置） */
export const RANGE30_CATCHUP_RANK_FROM = 11;
export const RANGE30_CATCHUP_RANK_TO = 15;
/** 排名变化下限（Δ = 昨名次 − 今名次，≥ 它才算「排名变化大」） */
export const RANGE30_CATCHUP_MIN_DELTA = 8;

/** 判定状态（稳定枚举，⛔ 别在调用方比较字符串字面量） */
export const RANGE30_WEAK_STATUS = {
  NO_TABLE: 'no-table',            // 名次表还没读到 ⇒ 判不出
  NO_SHILONG: 'no-shilong',        // 读不到市龙一 ⇒ 判不出
  LEADER_STRONG: 'leader-strong',  // 市龙一 ≥ 100% ⇒ gate 不成立（走旧规则）
  NO_POOL: 'no-pool',              // gate 成立，但 11~15 名里没有主板票
  DELTA_UNKNOWN: 'delta-unknown',  // gate 成立，有主板票但排名变化全不可比 ⇒ 判不出
  NO_PICK: 'no-pick',              // gate 成立、Δ 可判，但没有 Δ ≥ 8 的票
  HIT: 'hit'
};

function _pctText(v) {
  return hasRankValue(v) ? Number(v).toFixed(2) + '%' : '—';
}

function _deltaText(v) {
  if (!hasRankValue(v)) return '—';
  const n = Number(v);
  return (n > 0 ? '+' : '') + n;
}

/**
 * 【纯函数 · 第四十八条唯一判定】读一份 `buildBoardRankTable` 的结果，判今天是否触发、选哪只。
 *
 * @param {{list?:Array, shilong?:object|null}|null} table  `buildBoardRankTable({date, rows, todayMap, todayFullMap, prevCloseMap})`
 * @returns {{ok:boolean, status:string, gate:boolean, shilong:object|null, shilongPct:number|null,
 *            shilongPctText:string, pick:object|null, candidates:Array, pool:Array, deltaKnown:Array,
 *            byName:Map<string,object>, leaderMax:number, rankFrom:number, rankTo:number, minDelta:number,
 *            reason:string}}
 */
export function judgeRange30WeakCatchup(table) {
  const list = (table && Array.isArray(table.list)) ? table.list : null;
  const base = {
    ok: false,
    status: RANGE30_WEAK_STATUS.NO_TABLE,
    gate: false,
    shilong: null,
    shilongName: '',
    shilongPct: null,
    shilongPctText: '—',
    pick: null,
    candidates: [],
    pool: [],
    deltaKnown: [],
    byName: new Map(),
    leaderMax: RANGE30_WEAK_LEADER_MAX,
    rankFrom: RANGE30_CATCHUP_RANK_FROM,
    rankTo: RANGE30_CATCHUP_RANK_TO,
    minDelta: RANGE30_CATCHUP_MIN_DELTA,
    reason: ''
  };
  if (!list || list.length === 0) {
    return Object.assign({}, base, { reason: '30日涨幅（竞价口径）名次表还没读到 ⇒ 判不出（§10）' });
  }
  const byName = new Map();
  list.forEach(function(r) {
    if (r && r.stock) byName.set(String(r.stock).trim(), r);
  });
  const shilong = table.shilong || null;
  if (!shilong || !hasRankValue(shilong.pct) || shilong.main !== true) {
    return Object.assign({}, base, {
      status: RANGE30_WEAK_STATUS.NO_SHILONG,
      byName: byName,
      reason: '读不到市龙一（30日涨幅竞价口径·主板第 1 名）⇒ 判不出（§10）'
    });
  }
  const shilongPct = Number(shilong.pct);
  const shilongName = String(shilong.stock || '').trim();
  base.shilong = shilong;
  base.shilongName = shilongName;
  base.shilongPct = shilongPct;
  base.shilongPctText = _pctText(shilongPct);
  base.byName = byName;

  // ① gate：市龙一 30 日涨幅（竞价口径）< 100%
  const gate = shilongPct < RANGE30_WEAK_LEADER_MAX;
  base.gate = gate;
  if (!gate) {
    return Object.assign({}, base, {
      status: RANGE30_WEAK_STATUS.LEADER_STRONG,
      reason: '市龙一【' + shilongName + '】30日涨幅（竞价口径）' + base.shilongPctText +
        ' ≥ ' + RANGE30_WEAK_LEADER_MAX + '% ⇒ 不是弱势市场规格，本条不触发、按旧规则运行'
    });
  }

  // ② 候选池：主板名次 11~15（非主板 / 缺值没有 rank，天然不在池内；⛔ 不是屏幕位置 pos）
  const pool = list.filter(function(r) {
    if (!r || r.main !== true || !hasRankValue(r.rank)) return false;
    const rk = Number(r.rank);
    return rk >= RANGE30_CATCHUP_RANK_FROM && rk <= RANGE30_CATCHUP_RANK_TO;
  });
  base.pool = pool;
  if (pool.length === 0) {
    return Object.assign({}, base, {
      status: RANGE30_WEAK_STATUS.NO_POOL,
      reason: '市龙一【' + shilongName + '】' + base.shilongPctText + ' ＜ ' + RANGE30_WEAK_LEADER_MAX +
        '%（弱势市场），但主板名次 ' + RANGE30_CATCHUP_RANK_FROM + '~' + RANGE30_CATCHUP_RANK_TO +
        ' 名里没有主板票 ⇒ 本条不触发、按旧规则运行'
    });
  }
  const deltaKnown = pool.filter(function(r) { return hasRankValue(r.delta); });
  base.deltaKnown = deltaKnown;
  if (deltaKnown.length === 0) {
    return Object.assign({}, base, {
      status: RANGE30_WEAK_STATUS.DELTA_UNKNOWN,
      reason: '市龙一【' + shilongName + '】' + base.shilongPctText + ' ＜ ' + RANGE30_WEAK_LEADER_MAX +
        '%（弱势市场），但 11~15 名主板票的排名变化都读不到（昨日 30日涨幅收盘口径缺失）⇒ 判不出（§10）'
    });
  }

  // ③ 排名变化 ≥ 8；多只 ⇒ 取主板名次最靠前那只（rank 数字最小）
  const candidates = deltaKnown.filter(function(r) {
    return Number(r.delta) >= RANGE30_CATCHUP_MIN_DELTA;
  });
  base.candidates = candidates;
  if (candidates.length === 0) {
    return Object.assign({}, base, {
      status: RANGE30_WEAK_STATUS.NO_PICK,
      reason: '市龙一【' + shilongName + '】' + base.shilongPctText + ' ＜ ' + RANGE30_WEAK_LEADER_MAX +
        '%（弱势市场），但 11~15 名里没有「排名变化 ≥ ' + RANGE30_CATCHUP_MIN_DELTA +
        '」的票 ⇒ 本条不触发、按旧规则运行'
    });
  }
  const sorted = candidates.slice().sort(function(a, b) {
    const ra = Number(a.rank), rb = Number(b.rank);
    if (ra !== rb) return ra - rb;
    const pa = hasRankValue(a.pct) ? Number(a.pct) : -Infinity;
    const pb = hasRankValue(b.pct) ? Number(b.pct) : -Infinity;
    if (pb !== pa) return pb - pa;
    return String(a.stock || '').localeCompare(String(b.stock || ''), 'zh');
  });
  const pick = sorted[0];
  return Object.assign({}, base, {
    ok: true,
    status: RANGE30_WEAK_STATUS.HIT,
    pick: pick,
    reason: '市龙一【' + shilongName + '】30日涨幅（竞价口径）' + base.shilongPctText + ' ＜ ' +
      RANGE30_WEAK_LEADER_MAX + '%（弱势市场）⇒ 从主板 11~15 名里取排名变化 ≥ ' +
      RANGE30_CATCHUP_MIN_DELTA + ' 且名次最靠前的【' + String(pick.stock || '') + '】（第 ' +
      Number(pick.rank) + ' 名，' + _pctText(pick.pct) + '，Δ' + _deltaText(pick.delta) + '）'
  });
}

/** 取某只票在名次表里的行（找不到 ⇒ null；供灰化 / 文案用） */
export function range30WeakRowOf(res, name) {
  const nm = String(name || '').trim();
  if (!nm || !res || !(res.byName instanceof Map)) return null;
  return res.byName.get(nm) || null;
}

/** 买点侧：选中票的行内说明（铁律 4：标签 / 说明同源） */
export function range30WeakCatchupBuyNote(res, row, rawTag, rawNote) {
  const r = res || {};
  const p = row || {};
  const nm = String(p.stock || '').trim();
  return '【第' + RANGE30_WEAK_CATCHUP_RULE_NO + '条 · 弱势市场补涨票】当天市龙一【' +
    String(r.shilongName || '—') + '】30日涨幅（9:25 竞价口径）只有 ' + String(r.shilongPctText || '—') +
    '（＜ ' + RANGE30_WEAK_LEADER_MAX + '%）⇒ 说明是弱势市场：龙头只打宽度、高度不够；' +
    '不打高度的时候，改选市场补涨的票 —— 从【主板名次 ' + RANGE30_CATCHUP_RANK_FROM + '~' +
    RANGE30_CATCHUP_RANK_TO + ' 名】里找【排名变化 ≥ ' + RANGE30_CATCHUP_MIN_DELTA +
    '】的票，出现多只只选名次最靠前的那只。本只【' + nm + '】排主板第 ' + Number(p.rank) +
    ' 名（30日涨幅 ' + _pctText(p.pct) + '），排名变化 ' + _deltaText(p.delta) +
    ' ⇒ 今天作为【' + RANGE30_WEAK_CATCHUP_TAG + '】买点。' +
    '⚠️ 它命中时 28 / 29 / 30 / 31 / 32 / 35 条让路；37 续命不动；34 空仓更严优先。' +
    (rawTag ? '它的常规买点信号是【' + rawTag + '】——' + (rawNote || '') : '');
}

/** 买点侧：11~15 名内未被选中的行 ⇒ 灰化不买（让位）的行内说明 */
export function range30WeakCatchupGrayNote(res, row, pickName) {
  const r = res || {};
  const p = row || {};
  const nm = String(p.stock || '').trim();
  return '【第' + RANGE30_WEAK_CATCHUP_RULE_NO + '条 · 11~15名未选中 · 不买】当天市龙一【' +
    String(r.shilongName || '—') + '】30日涨幅（9:25 竞价口径）' + String(r.shilongPctText || '—') +
    ' ＜ ' + RANGE30_WEAK_LEADER_MAX + '% ⇒ 弱势市场补涨票通道启用：【' + nm + '】排主板第 ' + Number(p.rank) +
    ' 名（在 ' + RANGE30_CATCHUP_RANK_FROM + '~' + RANGE30_CATCHUP_RANK_TO + ' 名范围内），' +
    '但本规则只取其中名次最靠前的【' + String(pickName || '') + '】⇒ 这一只让位灰化、今天不买' +
    '（⛔ 不替补、⛔ 不顺延；不在 11~15 名范围内的票照常可买 / 叠加）。';
}

/** 卖点侧：被灰化行的同步说明（铁律 4：买点侧说不买 ⇒ 卖点侧不能还标持有） */
export function range30WeakCatchupSellNote(res, row, pickName, rank, delta) {
  const nm = String((row && row.stock) || row || '').trim();
  return '【第' + RANGE30_WEAK_CATCHUP_RULE_NO + '条 · 弱势市场补涨票让位】当天市龙一【' +
    String((res && res.shilongName) || '—') + '】30日涨幅 ' + String((res && res.shilongPctText) || '—') +
    ' ＜ ' + RANGE30_WEAK_LEADER_MAX + '% ⇒ 本规则只选主板 11~15 名里名次最靠前的【' +
    String(pickName || '') + '】；【' + nm + '】排第 ' + (rank === null || rank === undefined ? '—' : rank) +
    ' 名' + (delta === null || delta === undefined ? '' : '（Δ' + _deltaText(delta) + '）') +
    ' 未被选中 ⇒ 今天不买、不计持有，卖点侧同步改为【' + RANGE30_WEAK_CATCHUP_SELL_TAG + '】。';
}

/** 命中时的总说明（计划层 notes 用；一句话写清触发 + 让路 + 灰化范围） */
export function range30WeakCatchupHitNote(res, grayNames) {
  const r = res || {};
  const p = r.pick || {};
  const others = (r.candidates || []).filter(function(x) {
    return x && String(x.stock || '') !== String(p.stock || '');
  }).map(function(x) {
    return x.stock + '（第' + Number(x.rank) + '名，Δ' + _deltaText(x.delta) + '）';
  });
  return '⚠️【第' + RANGE30_WEAK_CATCHUP_RULE_NO + '条 · 弱势市场补涨票】当天市龙一【' +
    String(r.shilongName || '—') + '】30日涨幅（9:25 竞价口径）只有 ' + String(r.shilongPctText || '—') +
    '（＜ ' + RANGE30_WEAK_LEADER_MAX + '%）⇒ 弱势市场（龙头只打宽度、高度不够）⇒ 从主板 11~15 名里' +
    '取排名变化 ≥ ' + RANGE30_CATCHUP_MIN_DELTA + ' 且名次最靠前的那只：选中【' +
    String(p.stock || '') + '】（第 ' + Number(p.rank) + ' 名，' + _pctText(p.pct) + '，Δ' +
    _deltaText(p.delta) + '）作为今天【' + RANGE30_WEAK_CATCHUP_TAG + '】买点（标签【' +
    RANGE30_WEAK_CATCHUP_TAG + '】）' +
    (others.length ? '；同日其它候选 ' + others.join('、') + '（只取名次最靠前 1 只）' : '') + '。' +
    '⚠️ 命中时第二十八 / 二十九 / 三十 / 三十一 / 三十二 / 三十五条【让路】（不出票）；' +
    '第三十七条续命不受影响；第三十四条全场空仓更严优先。' +
    '⚠️ 常规题材块里【11~15 名范围内但未被选中】的票同步灰化不买（标签【' +
    RANGE30_WEAK_CATCHUP_NO_BUY_TAG + '】）：' + (grayNames && grayNames.length ? grayNames.join('、') : '无') +
    '；不在 11~15 名范围内的票原样照常（可与本条叠加显示）。' +
    '⚠️ 卖点侧同步（被灰化行【' + RANGE30_WEAK_CATCHUP_SELL_TAG + '】）。';
}
