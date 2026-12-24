// sub-new-overlay.js — 第四十九条【次新股不选】的【显示层叠加】
// （Logic 层，纯函数；与 `single-limitdown-overlay.js` / `prev-reversal-overlay.js` 同一范式）
//
// 为什么需要这一层：
//   用户复盘看的是 `tvrb_plan_snapshot` 里的【定稿存档】（rules_sig 早于本条）⇒ 规则层算得再对，
//   不叠就上不了屏。⇒ 历史日 / 已成档的那一份，用【当日真实上市日期】再叠一遍：
//   只做「灰化 + 标签 + 说明」，⛔ 不改写存档、⛔ 不删票、⛔ 不重选股。
//
// 红线：
//   · 判定与叠加复用规则层唯一实现 `_applySubNewNoBuy`（§6 一把尺子，⛔ 不抄第二份）；
//   · 幂等：规则层已叠过的行带 `subNewNoBuy` ⇒ 判定零命中 ⇒ 原样返回；
//   · §10：展示日 / 上市日期读不到 ⇒ 规则函数自己判「判不出」⇒ 本层不叠；
//   · 全场空仓（`abnormal.show`）/ 占位帧 / 数据闸门 不叠。

import { _applySubNewNoBuy } from './tvrb-blocks.js';
import { BUY_SLOT_KEYS, EXTRA_BLOCK_KEYS } from './plan-live-overlay.js';
import { SUBNEW_RULE_NO, SUBNEW_NO_BUY_TAG } from './tvrb-constants.js';

/** 块 / 票行各拷贝一层：够改标签与说明，又不会把存档对象污染掉 */
function _cloneBlock(b) {
  if (!b || typeof b !== 'object') return b;
  const c = Object.assign({}, b);
  if (Array.isArray(b.picks)) {
    c.picks = b.picks.map(function (p) {
      return (p && typeof p === 'object') ? Object.assign({}, p) : p;
    });
  }
  return c;
}

/**
 * 把第四十九条叠加到一份 plan 上（纯函数，返回新对象或原对象）。
 *
 * @param {object|null} plan
 * @param {{date?:string, listingDateOf?:Function}} [opts]
 * @returns {object|null}
 */
export function applySubNewOverlay(plan, opts) {
  if (!plan || typeof plan !== 'object') return plan;
  const o = opts || {};
  if (!String(o.date || '').trim() || typeof o.listingDateOf !== 'function') return plan;  // §10 展示日 / 取值器缺 ⇒ 不叠
  if (plan.abnormal && plan.abnormal.show === true) return plan;
  if (plan.buyPending || plan.divergePending) return plan;
  if (plan.buyDataGate && plan.buyDataGate.blocked) return plan;

  const ref = new Map();
  const cloneOf = function (b) {
    if (!b || typeof b !== 'object') return b;
    if (!ref.has(b)) ref.set(b, _cloneBlock(b));
    return ref.get(b);
  };
  const out = Object.assign({}, plan);
  if (Array.isArray(plan.blocks)) out.blocks = plan.blocks.map(cloneOf);
  if (plan.buy && typeof plan.buy === 'object') {
    const buy = Object.assign({}, plan.buy);
    BUY_SLOT_KEYS.forEach(function (k) {
      if (buy[k] && typeof buy[k] === 'object') buy[k] = cloneOf(buy[k]);
    });
    if (Array.isArray(plan.buy.candidates)) buy.candidates = plan.buy.candidates.map(cloneOf);
    out.buy = buy;
  }
  EXTRA_BLOCK_KEYS.forEach(function (k) {
    if (plan[k] && typeof plan[k] === 'object') out[k] = cloneOf(plan[k]);
  });
  out.notes = (Array.isArray(plan.notes) ? plan.notes : []).slice();

  const res = _applySubNewNoBuy(out, o);
  if (!res.count) return plan;

  if (typeof out.pickCount === 'number' && res.names.length > 0) {
    out.pickCount = Math.max(0, out.pickCount - res.names.length);
  }
  out.notes.push('⚠️【第' + SUBNEW_RULE_NO + '条 · ' + SUBNEW_NO_BUY_TAG + ' · 显示层叠加】' +
    '这一天的买点结论是【定稿存档】（定稿时的规则版本早于本条），按红线不重算、不改写存档；' +
    '但本条必须在屏幕上生效 ⇒ 用当日真实上市日期再判一遍，命中 ' + res.count + ' 行：' +
    (res.names.length ? res.names.join('、') : '（无新增灰化行）') +
    (res.stacked.length ? '；其中 ' + res.stacked.join('、') + ' 本来已被别的规则判为不买 ⇒ 并列追加本规则标签，原标签保留' : '') +
    '。⚠️ 股票仍按当日原结论照常列出（⛔ 不删票、⛔ 不替补、⛔ 不顺延）。');
  return out;
}
