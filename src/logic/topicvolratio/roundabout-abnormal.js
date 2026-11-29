// roundabout-abnormal.js — 第三十九条【绕异动成功（假死回生）】的唯一判定实现（Logic 层，纯函数）
//
// ★★ [ROUNDABOUT 2026-11-29 用户口径，逐字] ★★
//   「只是主板的，非主板的不适合这条规则」
//   「前面两天有没有连续两天竞价口径逼近红线的，当天又高开的……当天的竞价口径偏离值是脱离红线的」
//   「竞价大于0%就行」「（要求跌停）这个不用要求」
//   「你就单独开一条规则给这类特殊情况，那个UI设计就像其它规则一样，要说明的」
//   「灰化范围现在阶段是题材块，其它不是」
//
// 触发（三条同时满足，必须是【同一个窗口】）：
//   ① 只主板（创业板 300/301、科创板 688/689、北交所不算）；
//   ② 前两个交易日（pd2 / pd）连续两天 `near`：`dev ∈ [0.9×thr, thr)`；
//   ③ 当天（asOf）该窗口【脱离】：`dev < 0.9×thr`，且 9:25 竞价涨幅 > 0。
//
// ⛔ 本模块不取数、不写文案（取数在 data/roundabout-abnormal-fact.js，文案在 tvrb-blocks.js）。
// ⛔ 不硬编码 90 / 180：阈值一律读 `computeDeviation` 返回的 `thr10` / `thr30`（§6 一把尺子）。

import { DEV_NEAR_RATIO } from '../auction/abnormal-deviation.js';

/** 数字化（只接受有限数；'—' / null / '' ⇒ null） */
function _num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

/** 逼近但未越线：0.9×thr ≤ dev < thr */
function _isNear(fact, devKey, thrKey) {
  if (!fact || fact.ok !== true) return false;
  const dev = _num(fact[devKey]);
  const thr = _num(fact[thrKey]);
  if (dev === null || thr === null || thr <= 0) return false;
  return dev >= thr * DEV_NEAR_RATIO && dev < thr;
}

/** 已脱离：dev < 0.9×thr（含负偏离） */
function _isDetached(fact, devKey, thrKey) {
  if (!fact || fact.ok !== true) return false;
  const dev = _num(fact[devKey]);
  const thr = _num(fact[thrKey]);
  if (dev === null || thr === null || thr <= 0) return false;
  return dev < thr * DEV_NEAR_RATIO;
}

const WINDOWS = [
  { window: 10, devKey: 'dev10', thrKey: 'thr10' },
  { window: 30, devKey: 'dev30', thrKey: 'thr30' }
];

/**
 * 判定当天有没有「绕异动成功」的票。
 *
 * @param {object} o
 * @param {Map<string, object>} o.p2Map 前二交易日（pd2）的偏离事实（`buildDeviationMap` 的 map）
 * @param {Map<string, object>} o.p1Map 前一交易日（pd）的偏离事实
 * @param {Map<string, object>} o.t0Map 当天（asOf）的偏离事实
 * @param {Map<string, number>} o.aucPctMap 当天 9:25 竞价涨幅
 * @param {(name:string)=>boolean} [o.mainBoardOf] 主板判据（缺省 ⇒ 全部视为主板）
 * @returns {{hit: object|null, hits: object[], note: string}}
 *   hit  = `{name, code, window, devP2, devP1, dev0, thr, aucPct}`
 *   hits = 全部命中（按名字升序，便于单测 / 存档复现）
 *   note = 需要写进说明区的解释（空串 = 无额外说明）
 */
export function judgeRoundaboutHit(o) {
  const x = o || {};
  const p2 = (x.p2Map instanceof Map) ? x.p2Map : new Map();
  const p1 = (x.p1Map instanceof Map) ? x.p1Map : new Map();
  const t0 = (x.t0Map instanceof Map) ? x.t0Map : new Map();
  const auc = (x.aucPctMap instanceof Map) ? x.aucPctMap : new Map();
  const mainBoardOf = (typeof x.mainBoardOf === 'function') ? x.mainBoardOf : function () { return true; };

  const hits = [];
  t0.forEach(function (f0, rawName) {
    const name = String(rawName || '').trim();
    if (!name) return;
    if (!mainBoardOf(name)) return;                 // ① 只主板
    const a = _num(auc.get(name));
    if (a === null || !(a > 0)) return;             // ③ 当天必须高开（> 0%）
    const f2 = p2.get(name);
    const f1 = p1.get(name);
    if (!f2 || !f1) return;                         // 三天都要有事实，缺 ⇒ 这只判不出

    for (let i = 0; i < WINDOWS.length; i++) {
      const w = WINDOWS[i];
      // ② 同一窗口连续两天逼近；③ 当天该窗口脱离
      if (!_isNear(f2, w.devKey, w.thrKey)) continue;
      if (!_isNear(f1, w.devKey, w.thrKey)) continue;
      if (!_isDetached(f0, w.devKey, w.thrKey)) continue;
      hits.push({
        name: name,
        code: String(f0.code || ''),
        window: w.window,
        devP2: _num(f2[w.devKey]),
        devP1: _num(f1[w.devKey]),
        dev0: _num(f0[w.devKey]),
        thr: _num(f0[w.thrKey]),
        aucPct: a
      });
      break;                                        // 同一只票只记一个窗口（10 日优先）
    }
  });

  hits.sort(function (a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0); });

  if (hits.length === 1) return { hit: hits[0], hits: hits, note: '' };
  if (hits.length > 1) {
    return {
      hit: null,
      hits: hits,
      note: '第' + 39 + '条本次命中 ' + hits.length + ' 只（' + hits.map(function (h) { return h.name; }).join('、') +
        '），规则要求【唯一】可买 ⇒ 本次不接管（不清空其它票），请复核数据。'
    };
  }
  return { hit: null, hits: [], note: '' };
}
