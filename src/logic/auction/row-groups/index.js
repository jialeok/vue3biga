// row-groups/index.js — 四组行的**唯一装配口**（Logic 层，§6 / §15）
//
// 【四组是哪四组】
//   常规组  、观察组 、龙头组 、20日补位
//   用户口径：「列表里面有正式成员、龙头组、观察组、20日补的，要分清楚啊」
//              「四组互斥且相加 = 合计」
// ★ [RANGE30 2026-11-18] 新增【第五组：30天补位】——
//   用户口径：「还有要最近多板看板的30日所有的股票，取前五进行补位，标签是30天，
//     这个和20天补的逻辑差不多」。它与 20 日补位是**并列的独立组**（独立名册、独立区块、「30天」标签），
//   不是把 20 日那组的窗口改长 —— 两组可以同时在屏上，所以去重顺序必须确定（见下方注入顺序）。
//
// 【为什么拆成四个文件】
//   用户原话（2026-11-05）：「这四组你可以为他们拆成四个组件，这样哪个组件出现问题就修复哪个，
//     不要理到一起乱战」「不要把所以的逻辑和功能都挤到一个文件里」。
//   之前四组的成员判定 + 壳行注入 + 去重全挤在 `view-helpers.js#computeAuctionViewData`
//   这一个 1170 行的函数里，加一个组就要动那段，任何一组出问题都只能整段读。
//
// 【本文件只做三件事】
//   ① 按固定顺序调三组注入（顺序是语义的一部分，见下）；
//   ② 把四组的「成员/名册/元信息」原样交回调用方；
//   ③ 不重算任何判据 —— 成员判定在各组自己的文件里，去重在 registry.js 里（§6 单一真相）。
//
// 【注入顺序：观察组 → 龙头组 → 20日补位（与拆分前逐字一致，⛔ 别改）】
//   为什么观察组在前：它的集合最大（前日竞昨高光全集），先认领可以保证「已在观察组的票」
//   不会再被造一份龙头组壳行 —— 一只票只能有一行，否则「四组相加 ≠ 行数」。
//   而**最终显示在哪个区块**不由这里的顺序决定：索引层会把龙头行从观察组里剔出去
//   （旧代码原话「去重：龙头不进观察组」）⇒ 真正优先的是龙头组。
//   ⚠️ 也就是说：注入顺序决定「谁认领这一行」，索引层决定「显示在哪个区块」，两件事分开。
//   本次拆分只搬代码不改顺序 —— 顺序一改就是归属变化，必须走单独验证。
//
// 返回值的 `obs` / `dragon` / `range20` 是各组的**名册原件**，
// 索引层后面的分栏判定直接读它们（⛔ 不要在这里预先筛成「已注入的票」）。

import { createInjectionRegistry } from './registry.js';
import { resolveObsGroup, injectObsRows } from './obs-group.js';
import { resolveDragonGroup, injectDragonRows } from './dragon-group-rows.js';
import { resolveRange20Group, injectRange20Rows } from './range20-group-rows.js';
// ★ [RANGE30 2026-11-18] 第五组：30 天补位（与 20 日补位同构、独立名册、独立区块）
import { resolveRange30Group, injectRange30Rows } from './range30-group-rows.js';
// ★★ [RANGE-LABEL-DRIFT 2026-12-19] 20 日补位的「结论到没到」——30 日补位注入的确定性闸门（见下方）。
import { hasRange20LeadersVerdictForDate } from '../range20-leaders.js';

/**
 * 装配四组行。
 *
 * @param {object} opts
 * @param {string} opts.date        展示日
 * @param {string} opts.prevDate    前一交易日
 * @param {string} [opts.dataSource] 'auction' | 'hot'
 * @param {Array}  opts.list        当日正式列表（auctionList = getTodayGroupList 的结果）
 * @param {Map<string,object>} opts.dayRowMap 当日云端行（股票名 → 影子行）
 * @param {Function} [opts.codeOf]  名称 → 6 位代码
 * @returns {{
 *   injectedRows: Array<object>,
 *   renderList: Array<object>,
 *   obs: object,            // { set, boughtSet, isMember }
 *   dragon: Map|null,       // 龙头名册
 *   range20: Array|null,    // 20日补位名册
 *   range20Meta: Map,
 *   range30: Array|null,    // 30日补位名册
 *   range30Meta: Map,
 *   existingNames: Set<string>,
 *   injectedNames: Set<string>
 * }}
 */
export function collectRowGroups(opts) {
  const o = opts || {};
  const list = Array.isArray(o.list) ? o.list : [];
  const date = String(o.date || '').trim();
  const prevDate = String(o.prevDate || '').trim();

  // ★ 三组名册必须在注入之前一次读完（都是同步读 ref / 内存缓存，不发请求）
  const obs = resolveObsGroup({ date: date, prevDate: prevDate, dataSource: o.dataSource });
  const dragon = resolveDragonGroup(date);
  const range20 = resolveRange20Group(date);
  // ★ [RANGE30 2026-11-18] 与 range20 并列读一份自己的名册（同步读内存，不发请求）
  const range30 = resolveRange30Group(date);

  const reg = createInjectionRegistry({
    list: list,
    dayRowMap: o.dayRowMap,
    codeOf: o.codeOf,
  });

  // 顺序 = 观察组 → 龙头组 → 20日补位 → 30日补位
  //   ★ [RANGE30 2026-11-18] 30 日排在最后：同名的票如果已经进了 20 日补位区块，就不再重复注入
  //     （一只票只能有一行）。两组的交集很小（30 日窗口 ⊇ 20 日窗口），但去重必须确定。
  injectObsRows(obs, reg);
  injectDragonRows(dragon, reg);
  const r20 = injectRange20Rows(range20, reg);
  // ★★ [RANGE-LABEL-DRIFT 2026-12-19 用户口径「不要现在一样漂移」]
  //   30 日补位只在【20 日补位的结论已到】时才注入 —— 否则「谁认领这只票」由两个名册的
  //   **到货先后**决定：电科网安 同时在 20 日补位与 30 日补位名册里，20 日补位先到 ⇒ 打「20天」，
  //   30 日补位先到 ⇒ 打「30天」，同一天两次打开标签不同（实测 12-18 就是这个漂移）。
  //   闸门只延迟、不改变结论：20 日补位发布后指纹（r20top5）变化 ⇒ 视图重算 ⇒ 这里按固定顺序
  //   认领（20日补 > 30日补），标签恒定为「20天」。
  //   §10：20 日补位**还没结论**（null）≠「20 日补位是空的」⇒ 此时不注入 30 日补位，等结论到了再来。
  const _r20Settled = (typeof hasRange20LeadersVerdictForDate === 'function')
    ? hasRange20LeadersVerdictForDate(date)
    : true;
  const r30 = (range30 && _r20Settled)
    ? injectRange30Rows(range30, reg)
    : { injected: 0, meta: new Map() };

  const injectedRows = reg.rows;
  return {
    injectedRows: injectedRows,
    // renderList 仅服务视图渲染；真实业务数据 list 保持不变，统计口径仍基于 list。
    renderList: injectedRows.length ? list.concat(injectedRows) : list,
    obs: obs,
    dragon: dragon,
    range20: range20,
    range20Meta: r20.meta,
    range30: range30,
    range30Meta: r30.meta,
    existingNames: reg.existingNames,
    injectedNames: reg.injectNames,
  };
}
