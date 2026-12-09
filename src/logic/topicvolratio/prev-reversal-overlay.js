// prev-reversal-overlay.js — 第四十五条【抢购高潮 · 反包未封板不买】的【显示层叠加】（Logic 层，纯函数）
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 为什么需要这一层（2026-12-09 用户验收报障，逐字）：
//   「金牛化工3月19日还是正常显示啊，显示35条抱团规则，也没有灰化」
//
// 🔴 根因（真库取证，不是推断）：
//   那一天的 `tvrb_plan_snapshot` 是 `rules_sig=v79:...`（规则第 44 / 45 条都还没上线时定的稿），
//   而按既定口径「定稿存档不重算、直接读那一份」⇒ 屏幕上就是旧规则那份结论，
//   **第四十五条再怎么正确也上不了屏**。
//   用户的原话很明确：「每次你们改完……还是显示原来的样子，也没确保新规则是否正常生效」。
//
// ⇒ 本模块的定位与 `abnormal-overlay.js`（第三十四条）**完全同款**：
//   规则层照常在你自己的那一天算；历史日 / 已成档的那一份由【显示层】按当日真实逐日数据再叠一遍，
//   ⛔ 不改写存档、⛔ 不删票、⛔ 不重选股，只做「灰化 + 标签 + 说明」这三件事。
//
// 红线：
//   · ⛔ 不改写传入的 plan：先按【对象身份】浅拷贝块与票行（与 abnormal-overlay 同一手法），
//     再在拷贝上调用规则层唯一实现 `_applyPrevReversalNoBuy`（§6 一把尺子、⛔ 不抄第二份判定）；
//   · 幂等：规则层那一份已经在行上写了 `prevReversalNoLimit` ⇒ 这里判定零命中 ⇒ 原样返回；
//   · §10：前一 / 二 / 三个交易日的逐日涨幅读不到 ⇒ 规则函数自己判「判不出」⇒ 本层不叠（⛔ 不猜）；
//   · 全场空仓（第三十四条 `abnormal.show`）与占位帧（`buyPending` / `divergePending`）不叠：
//     那两种情况下每一行本来就已经是别的东西，再叠只会让屏幕更乱。
// ══════════════════════════════════════════════════════════════════════════════════════

import { _applyPrevReversalNoBuy } from './tvrb-blocks.js';
import { BUY_SLOT_KEYS, EXTRA_BLOCK_KEYS } from './plan-live-overlay.js';
import { PREV_REVERSAL_RULE_NO } from './prev-reversal-no-limit.js';
import { PREV_REVERSAL_NO_BUY_TAG } from './tvrb-constants.js';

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
 * 把第四十五条叠加到一份 plan 上（纯函数，返回新对象或原对象）。
 *
 * @param {object|null} plan 任意来源的计划（定稿存档解码结果 / 发布结论 / 实时计算）
 * @param {{prevDate?:string, prev2Date?:string, prev3Date?:string,
 *          codeOf?:Function, closePctOf?:Function, auctionPctOf?:Function}} [opts]
 *        与 `tvrb-plan.js` 调用 `_applyPrevReversalNoBuy` 时同一套入参（§6 同一个取值器）。
 * @returns {object|null} 叠加后的新 plan；无需叠加 ⇒ 原样返回同一个引用
 */
export function applyPrevReversalOverlay(plan, opts) {
  if (!plan || typeof plan !== 'object') return plan;
  const o = opts || {};
  if (!String(o.prevDate || '').trim()) return plan;                 // §10 交易日链都算不出 ⇒ 不叠
  if (plan.abnormal && plan.abnormal.show === true) return plan;      // 全场空仓已经接管
  if (plan.buyPending || plan.divergePending) return plan;            // 占位帧不是结论
  if (plan.buyDataGate && plan.buyDataGate.blocked) return plan;      // 数据闸门拦下的不是结论

  // ① 浅拷贝 plan + 按【对象身份】复用块拷贝（plan.blocks[i] 与 plan.buy.heavy 常是同一对象）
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

  // ② 判定 + 叠加（规则层唯一实现，§6）
  const res = _applyPrevReversalNoBuy(out, o);
  if (!res.count) return plan;                                       // 零命中 ⇒ 原样返回（不制造新对象）

  // ③ 「选股 N 只」跟着减（新增灰化的行本来就不该算能下单的；叠加行早就没被算过）
  if (typeof out.pickCount === 'number' && res.names.length > 0) {
    out.pickCount = Math.max(0, out.pickCount - res.names.length);
  }
  out.notes.push('⚠️【第' + PREV_REVERSAL_RULE_NO + '条 · ' + PREV_REVERSAL_NO_BUY_TAG + ' · 显示层叠加】' +
    '这一天的买点结论是【定稿存档】（定稿时的规则版本早于本条），按红线不重算、不改写存档；' +
    '但本条必须在屏幕上生效 ⇒ 用当日真实逐日数据（竞价 / 收盘涨幅）再判一遍，命中 ' + res.count + ' 行：' +
    (res.names.length ? res.names.join('、') : '（无新增灰化行）') +
    (res.stacked.length ? '；其中 ' + res.stacked.join('、') + ' 本来已被别的规则判为不买 ⇒ 并列追加本规则标签，原标签保留' : '') +
    '。⚠️ 股票仍按当日原结论照常列出（⛔ 不删票、⛔ 不替补、⛔ 不顺延）。');
  return out;
}
