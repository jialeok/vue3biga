// single-limitdown-overlay.js — 第四十六条【单日跌停 · 次日竞价低开不买】的【显示层叠加】
// （Logic 层，纯函数；与 `prev-reversal-overlay.js` / `abnormal-overlay.js` 同一范式）
//
// 为什么需要这一层：
//   用户复盘看的是 `tvrb_plan_snapshot` 里的【定稿存档】（rules_sig 早于本条）⇒ 规则层算得再对，
//   不叠就上不了屏。用户 2026-12-09 原话：「每次你们改完……还是显示原来的样子……要确保一切正常才能交付任务」。
//   ⇒ 历史日 / 已成档的那一份，用【当日真实逐日数据】再叠一遍：只做「灰化 + 标签 + 说明」，
//     ⛔ 不改写存档、⛔ 不删票、⛔ 不重选股。
//
// 红线：
//   · 判定与叠加复用规则层唯一实现 `_applySingleLimitDownNoBuy`（§6 一把尺子，⛔ 不抄第二份）；
//   · 幂等：规则层已叠过的行带 `singleLimitDownNoBuy` ⇒ 判定零命中 ⇒ 原样返回；
//   · §10：D-1 / D-2 收盘涨幅或今天竞价读不到 ⇒ 规则函数自己判「判不出」⇒ 本层不叠；
//   · 全场空仓（`abnormal.show`）/ 占位帧 / 数据闸门 不叠。

import { _applySingleLimitDownNoBuy } from './tvrb-blocks.js';
import { BUY_SLOT_KEYS, EXTRA_BLOCK_KEYS } from './plan-live-overlay.js';
import { SINGLE_LD_RULE_NO } from './single-limitdown-low-open.js';
import { SINGLE_LD_NO_BUY_TAG } from './tvrb-constants.js';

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
 * 把第四十六条叠加到一份 plan 上（纯函数，返回新对象或原对象）。
 *
 * @param {object|null} plan
 * @param {{prevDate?:string, prev2Date?:string, codeOf?:Function,
 *          closePctOf?:Function, auctionPctOf?:Function}} [opts]
 * @returns {object|null}
 */
export function applySingleLimitDownOverlay(plan, opts) {
  if (!plan || typeof plan !== 'object') return plan;
  const o = opts || {};
  if (!String(o.prevDate || '').trim() || !String(o.prev2Date || '').trim()) return plan;  // §10 交易日链算不出 ⇒ 不叠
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

  const res = _applySingleLimitDownNoBuy(out, o);
  if (!res.count) return plan;

  if (typeof out.pickCount === 'number' && res.names.length > 0) {
    out.pickCount = Math.max(0, out.pickCount - res.names.length);
  }
  out.notes.push('⚠️【第' + SINGLE_LD_RULE_NO + '条 · ' + SINGLE_LD_NO_BUY_TAG + ' · 显示层叠加】' +
    '这一天的买点结论是【定稿存档】（定稿时的规则版本早于本条），按红线不重算、不改写存档；' +
    '但本条必须在屏幕上生效 ⇒ 用当日真实逐日数据（收盘 / 竞价涨幅）再判一遍，命中 ' + res.count + ' 行：' +
    (res.names.length ? res.names.join('、') : '（无新增灰化行）') +
    (res.stacked.length ? '；其中 ' + res.stacked.join('、') + ' 本来已被别的规则判为不买 ⇒ 并列追加本规则标签，原标签保留' : '') +
    '。⚠️ 股票仍按当日原结论照常列出（⛔ 不删票、⛔ 不替补、⛔ 不顺延）。');
  return out;
}
