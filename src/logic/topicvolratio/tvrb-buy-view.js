// tvrb-buy-view.js — 题材量比【买点侧展示视图】的唯一实现（Logic 层纯函数，§6 / §15）
//
// ★★★ [OFF-BOARD-VIEW 2026-12-13 用户口径 · 第三次重做]
//
// 用户原话（这是第三次报同一件事，前两次都改在「计划构建」里）：
//   「还是不行，你只修了某一天，这是一类问题啊，4月10日的长飞光纤不在早盘竞价列表中（我看到的），
//     为什么又显示在买点侧呢？……6月12日的沃格光电没有了，之前题材量比买点侧选中的那几只票
//     被选中的是在早盘竞价看板中的，为什么又消失不见了？」
//
// 🔴 为什么前两次必错（真机取证，别再用「再加一个条件」的写法）
//   · 4-10 实测：看板行数在首屏之后还在长 —— 74 → 82 →（60s）88，而买点侧在 30s 硬兜底那一刻
//     就「按已到数据定稿」⇒ 过滤拿到的行集比屏幕少 14 行 ⇒ 不在榜的长飞光纤留了下来。
//   · 6-12 实测：过滤时 20 日补位名册还没注入（行集只有正式名单 77 只）⇒ 靠「20日强势补位」
//     上屏的 XD红星发 被当成「不在屏上」剔掉 ⇒ 整块买点被清空，还被冻进存档。
//   ⇒ 结论：**「在不在屏上」是屏幕的状态，不是计划的状态。**
//     只要把这条判据塞进 `buildTopicVolRatioPlan`，它就会和「计划什么时候算、什么时候冻结」耦合，
//     这是一整类问题（任意日期、任意通道都会复现），不是某只票的毛病。
//
// ✅ 修法（本文件）：过滤只在【展示派生】这一层做，输入 = 已定稿的 plan + 当前看板行名字集：
//   · 计划本身照旧（规则层的结论，与行集无关 ⇒ 存档稳定、可复算、不会被污染）；
//   · 展示每次都用【当前】行集过滤 ⇒ 行集到货后自动收敛，不需要重建 plan、不受定稿冻结影响；
//   · §10：行集判不出（null / 空）/ 还没定稿（`settled === false`）⇒ **原样返回**，⛔ 绝不砍票，
//     只在说明区写一句「暂时未剔除」，让用户知道为什么屏幕上还有那几只。
//   · 剔完必须用 `_countBuyablePicks` 重算「选股 N 只」（§6 唯一实现），否则屏幕 2 只、摘要 3 只。
//
// ⛔ 不要把本函数挪回 `buildTopicVolRatioPlan`。要挪，先读上面那两段取证。

import { _applyOffBoardPickFilter, _countBuyablePicks } from './tvrb-plan.js';

/**
 * 深拷贝一层：只有「会被过滤改写」的结构才需要新对象（plan 是冻结结论，⛔ 不能原地改）。
 *
 * ⚠️ 必须**保住别名关系**：`out.blocks[0]` 与 `out.buy.heavy`、`out.newDragon` 与 `out.buy.newDragon`
 *   在计划里是【同一个对象的两个引用】（§6 单一来源）。用 memo 按原对象缓存副本 ⇒ 过滤只做一次、
 *   `_applyOffBoardPickFilter` 里 `if (out[k] === c) out[k] = null` 的判等也仍然成立。
 *   🔴 第一版按「键逐个克隆」写，别名被打断 ⇒ 同一块被克隆成两份、被判空的槽位还留着空壳（`picks: []`）。
 */
export function clonePlanShallow(plan) {
  const memo = new Map(); // 原对象 → 副本
  const isSlot = function(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v.picks);
  };
  const cloneSlot = function(v) {
    if (!isSlot(v)) return v;
    const hit = memo.get(v);
    if (hit) return hit;
    const c = Object.assign({}, v, { picks: v.picks.slice() });
    memo.set(v, c);
    return c;
  };
  const cloneBlocks = function(arr) {
    if (!Array.isArray(arr)) return arr;
    return arr.map(cloneSlot); // 数组本身必须是新的（过滤会用 filter 重建它）
  };
  // 三个方案外壳（`buy.smallTopic / bigTopic / noYizi`）各自挂一份 blocks 数组
  const cloneShell = function(sh) {
    if (!sh || typeof sh !== 'object' || !Array.isArray(sh.blocks)) return sh;
    return Object.assign({}, sh, { blocks: cloneBlocks(sh.blocks) });
  };

  const out = {};
  Object.keys(plan).forEach(function(k) {
    if (k === 'blocks' || k === 'notes' || k === 'buy') return;
    out[k] = cloneSlot(plan[k]);
  });
  out.blocks = cloneBlocks(plan.blocks || []);
  out.notes = (plan.notes || []).slice();
  const buy = plan.buy || {};
  const buyCopy = {};
  Object.keys(buy).forEach(function(k) {
    buyCopy[k] = (k === 'smallTopic' || k === 'bigTopic' || k === 'noYizi')
      ? cloneShell(buy[k])
      : cloneSlot(buy[k]);
  });
  out.buy = buyCopy;
  return out;
}

/**
 * 买点侧展示视图：把「当天不在早盘竞价看板行内」的票从**展示**里剔掉。
 *
 * @param {object|null} plan    已定稿/待展示的计划（规则层结论，⛔ 不原地修改）
 * @param {Set<string>|null} boardRowNames 当前看板行名字集（`boardRowNamesOfTotal` 的结果）
 * @param {boolean} settled     该行集是否已「定稿」（20/30 日补位名册都给出结论）
 * @returns {{plan: object|null, dropped: string[], applied: boolean}}
 *   `applied === false` 时 `plan` 就是入参本身（零拷贝、零行为变化）。
 */
export function buildTvrbBuyView(plan, boardRowNames, settled) {
  if (!plan) return { plan: plan || null, dropped: [], applied: false };
  // §10：判不出 ⇒ 原样（⛔ 绝不因「没取到」砍票）
  if (!boardRowNames || typeof boardRowNames.has !== 'function' || boardRowNames.size === 0) {
    return { plan: plan, dropped: [], applied: false };
  }
  // 行集还没定稿 ⇒ 本帧不剔（剔了就会「先少后多」，用户看到票消失/回来）
  //   ⚠️ 这不是 §10 的「判不出」，而是「还会变」⇒ 只标注，不算错。
  if (settled === false) return { plan: plan, dropped: [], applied: false };

  const copy = clonePlanShallow(plan);
  const dropped = _applyOffBoardPickFilter(copy, boardRowNames);
  // ★ [PICK-COUNT-ONE-IMPL 2026-12-13] 剔完必须重算「选股 N 只」——否则剔除 1 只、摘要还写原来的数
  _countBuyablePicks(copy);
  return { plan: copy, dropped: dropped, applied: true };
}

/**
 * 行集还没定稿时的说明（拼进说明区）。`settled === false` 才用。
 * @returns {string}
 */
export function offBoardPendingNote() {
  return '⏳【看板外剔除 · 等行集】早盘竞价看板的「20日/30日强势补位」还在装载 ⇒ ' +
    '本帧暂不按看板外剔除买点（屏幕上可能会先看到一只最终不在看板里的票，装载完成后自动消失）。' +
    '⛔ 不拿「还没盖全的行集」砍票 —— 那会把靠补位上屏的票整批误删。';
}
