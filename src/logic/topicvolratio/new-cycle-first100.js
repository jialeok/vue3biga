// new-cycle-first100.js — 第四十条【首日破百 · 新周期】的唯一判定实现（Logic 层，纯函数）
//
// ★★ [NEW-CYCLE 2026-12-02 用户口径，逐字] ★★
//   「判断它是不是首次股票数量过百……前两天股票数量少于80，然后当天数量过百。
//     相当于是首次过百。就像11月30日那次，前面两天数量都少于80只，单天数量超过100，
//     这叫股票数量首次过百。」
//   ★★ [NEW-CYCLE-RELAX 2026-12-07 用户口径] ★★
//   「首次破百日，是不限制前面两天是否数量小于80，超过就可以认定为首次破百日，后面的规则依然不变。
//     破百后，后面如果小于80就按原来规则走。」「前面门槛降低了，前面两天小于100就可以。」
//   ⇒ 触发只看【前一交易日 < 100 且 当天 > 100】；不再要求前两日 < 80。
//   （06-22 / 06-29 / 07-31 / 08-11 / 08-13 / 08-19 / 11-30 七例都按首日破百处理。）
//
// 触发（两条同时满足）：
//   ① 前一交易日计数 < 100（严格：正好 100 不算）；
//   ② 当天计数 > 100（严格：正好 100 不算）。
//   ⇒ 连续过百的第二天，前一日已 > 100 ⇒ 不重复触发；某天回落到 100 以下后再破百 ⇒ 重新算首日。
//
// 选票（2026-12-07 用户口径）：改为第42/43条同一方法（`pickNewCycleContinue`）——
//   选定题材后，20日竞价口径总龙 + 同题材连板最高（含竞价一字，挂「等下杀买」；可只买 1 只）。
//   ⛔ 旧的「昨天二板+三板合并池按10日涨幅取前2」已退役并删除，避免两套选票口径并存。
//
// 旧选票口径（仅历史留档，⛔ 不再调用）：
//   · 只主板；
//   · 排除竞价一字（一字买不进）；
//   · ★★ 板数 = 【昨天收盘口径的连板标签】（与题材 toggle 上标的「首板 / 二板 / 三板」同源）：
//       昨天二板（T-1 收盘 2 连板）⇒ 二板档；昨天三板（T-1 收盘 3 连板）⇒ 三板档。
//     ⛔ 不是「今天收盘后的板数」，也⛔ 不是「昨天首板 → 今天二板」的换算。
//     ★ 用户 2026-12-02 纠正原话：「我都是按照昨天的收盘口径找连板……就是昨天的二板或者三板，
//       不是当天11月30日的收盘口径。宏达高科……这个是当天的收盘口径……昨天的收盘口径宏达高科不是
//       三板吗？中电鑫龙不是二板吗？……我都说在题材 toggle 那里，人家都标的很清楚了，
//       就是标签上标有二板，三板趋势，首板等，是按昨天收盘口径标的。」
//       例（11-30 选票）：中电鑫龙 = 昨天二板 ⇒ 二板档；宏达高科 = 昨天三板 ⇒ 三板档。
//   · ★★ [2026-12-03 用户纠正] 二板 + 三板【合并成同一个候选池】，统一按
//     10 日涨幅【选票当天的 9:26 竞价口径】降序，取前 2 只：
//       可能两只都是二板、两只都是三板，或一只二板一只三板（11-30 = 各一只）。
//     ⛔ 不是「二板取 1 只 + 三板取 1 只」；⛔ 不是按板数分档各取第 1。
//     用户原话：「在二板和三板范围，看谁竞价口径的10日涨幅高，就选哪一只，或许两只都是二板
//       或许两只都是三板，或许各有一只，像11月30日的。非一字的主板，是这个计算逻辑。」
//   · 合并池不足 2 只 ⇒ 当天不出票（选不满两只就不出）。
//
// ⛔ 本模块不取数、不写文案（取数在组合式，文案在 tvrb-blocks.js）。
// ⛔ 阈值只读常量（§6），不在这里写 80 / 100 字面量。

import { NEW_CYCLE_PREV_BELOW, NEW_CYCLE_TODAY_MIN } from './tvrb-constants.js';

/** 数字化（只接受有限数；'—' / null / '' ⇒ null） */
function _num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

/**
 * 判定今天是不是「首次破百」节点。
 *
 * @param {{todayCount:*, prevCount:*, prev2Count?:*}} o 交易日的「最近多板」数量
 *   （prev2 只用于说明展示，不参与触发判定）
 * @returns {{ok:boolean, hit:boolean, today:number|null, prev:number|null, prev2:number|null, note:string}}
 *   ok=false ⇒ 判不出（今天 / 前一交易日缺失）；hit=true 才接管买点侧。
 */
export function judgeNewCycleTrigger(o) {
  const x = o || {};
  const today = _num(x.todayCount);
  const prev = _num(x.prevCount);
  const prev2 = _num(x.prev2Count);
  const out = { ok: false, hit: false, today: today, prev: prev, prev2: prev2, note: '' };
  // ★ [NEW-CYCLE-RELAX 2026-12-07] 触发只需要「前一交易日 + 当天」；
  //   前二交易日不再参与判定（缺了也不影响首日破百）。
  if (today === null || prev === null) {
    out.note = '最近多板计数不完整（' +
      (prev === null ? '前一交易日—' : prev) + ' / ' +
      (today === null ? '当天—' : today) +
      '）⇒ 第四十条判不出，本条本次不施加限制。';
    return out;
  }
  out.ok = true;
  out.hit = (prev < NEW_CYCLE_PREV_BELOW) && (today > NEW_CYCLE_TODAY_MIN);
  return out;
}

/**
 * 第四十一条【首日破百次日 · 持有/买入昨日龙】判据（2026-12-03 新增，2026-12-07 重修）。
 *
 * 「首日破百」= T-1：prev2(T-2) < 100、prev(T-1) > 100
 *   （与第四十条同一份计数、同一条严格比较：100 不算）。
 * 「次日」= 今天 T（不要求今天数量满足什么；今天就是破百后的第一个交易日）。
 *
 * ⚠️ 与第四十条互斥：40 = 破百【当天】；41 = 破百【次日】。
 * ⚠️ 判不出（prev / prev2 缺失）⇒ ok:false，⛔ 不许当成「不持有」定稿存档。
 *   prev3 只用于展示，缺失不影响判定。
 *
 * @param {{todayCount?:number|null, prevCount?:number|null, prev2Count?:number|null, prev3Count?:number|null}} counts
 * @returns {{ok:boolean, hit:boolean, today:number|null, prev:number|null, prev2:number|null, prev3:number|null, note:string}}
 */
export function judgeAfterFirst100(counts) {
  const c = counts || {};
  const today = _num(c.todayCount);
  const prev = _num(c.prevCount);
  const prev2 = _num(c.prev2Count);
  const prev3 = _num(c.prev3Count);
  const missing = [];
  if (prev === null) missing.push('前一交易日');
  if (prev2 === null) missing.push('前二交易日');
  if (missing.length > 0) {
    return {
      ok: false, hit: false, today: today, prev: prev, prev2: prev2, prev3: prev3,
      note: '「最近多板」计数不完整（' + missing.join(' / ') + ' 缺失）⇒ 第四十一条判不出。'
    };
  }
  const hit = prev2 < NEW_CYCLE_PREV_BELOW && prev > NEW_CYCLE_TODAY_MIN;
  return {
    ok: true, hit: hit, today: today, prev: prev, prev2: prev2, prev3: prev3,
    note: hit
      ? ('前一交易日 ' + prev + '（首次 ＞ ' + NEW_CYCLE_TODAY_MIN + '；前二交易日 ' + prev2 + ' ＜ ' +
        NEW_CYCLE_PREV_BELOW + '）⇒ 今天是首日破百次日。')
      : ''
  };
}
