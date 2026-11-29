// range20-display-top.js — 「20日涨幅」toggle 名次（总龙一~五）的【规则侧参照池】纯函数（§15 / §6）
//
// ══════════════════════════════════════════════════════════════════════════════════════
// ★★ [R20-DISPLAY-TOP 2026-11-29 用户报障 · 8/18 天洋新材] ★★
// ══════════════════════════════════════════════════════════════════════════════════════
//   用户原话（两次）：「规则说明写【总龙三 / 主板第 3 名】，但我看到的是第五名，为什么对不上？」
//
//   病根：第三十条的排名参照一直在用【错的池子】。两种错法都踩过：
//     ① 用 `tvrb-auction-board` 的 top5（只收当日 9:25 名单）——
//        8/18 名单外的 20日补位票（爱丽家居 +156.85% / 传智教育 +142.44%）明明显示在 toggle 里，
//        却没进池子 ⇒ 天洋新材（111.27%，全市场第 5）被压成「第 3」；
//     ② 用 `readAuctionLegRange20Rank`（全市场主板名次）——
//        反过来把「当天没显示在列表里」的高涨幅票也算进名次 ⇒ 说明写第 5，用户屏幕上只有第 3。
//
//   ✅ 唯一正确的口径：toggle 的名次 = `assignTotalDragonRanks(items)` 作用在【当前渲染行集】上
//      （见 auction/view-helpers.js），而渲染行集 = 当日 9:25 名单 + 20日补位 + 30日补位。
//      ⇒ 本模块就按这个并集排名，与用户屏幕上看到的【逐只相同】。
//
//   ⚠️ 「名次」与「能不能买」是两件事（§10）：
//      · 并集里所有主板票都参与名次（补位票也占位，否则名次又会错）；
//      · 但补位票【当天不在 9:25 名单】⇒ 没有竞价数据 ⇒ `buyable=false`，只占名次、绝不作为买入票
//        （第三十条的候选过滤在 tvrb-blocks#_buildWeakHuddleBlock 里做）。
//
//   纯函数、零副作用、可独立单测（§15）；⛔ 不请求、不落库、不读响应式状态（§4）。
// ══════════════════════════════════════════════════════════════════════════════════════

// 名次只给主板：判据与 toggle 的 assignTotalDragonRanks 同一个实现（§6，⛔ 不手写代码段规则）
import { isMainBoardRankEligible } from './limit-up.js';

/** 参照池只数（与 toggle 的「总龙一~五」一致） */
export const RANGE20_DISPLAY_TOP_N = 5;

/**
 * 【纯函数】把三份行合并成「20日涨幅主板前五」。
 *
 * @param {{
 *   listed?: Array<{stock?:string, name?:string, code?:string, pct:number, days?:number}>|null,
 *   fill20?: Array<{stock?:string, name?:string, code?:string, pct:number, days?:number}>|null,
 *   fill30?: Array<{stock?:string, name?:string, code?:string, pct:number, days?:number}>|null,
 *   topN?: number
 * }} input
 *   · `listed` = 当日 9:25 名单里的主板票（有竞价数据 ⇒ 可买）
 *   · `fill20`  = 20日补位榜（当天不在名单 ⇒ 只占名次，不可买）
 *   · `fill30`  = 30日补位榜（同上；没有结论时传 null/[] 即可，⛔ 不影响其余两份）
 * @returns {Array<{stock:string, code:string, pct:number, days:number, buyable:boolean}>}
 *          按 20 日涨幅降序（同值 → 天数多者优先 → 名字升序）截取前 topN；⛔ 缺值 / 非主板不占名次。
 */
export function buildRange20DisplayTop(input) {
  const o = input || {};
  const rawCap = Number(o.topN);
  const cap = (isFinite(rawCap) && rawCap > 0) ? Math.floor(rawCap) : RANGE20_DISPLAY_TOP_N;
  const by = new Map();

  const add = function(x, listed) {
    if (!x) return;
    const name = String(x.stock || x.name || '').trim();
    if (!name) return;
    if (x.pct === null || x.pct === undefined || x.pct === '') return;   // §10 无值不参与排名
    const pct = Number(x.pct);
    if (!isFinite(pct)) return;
    const days = Number(x.days) || 0;
    const code = String(x.code || '').trim();
    const prev = by.get(name);
    if (!prev) {
      by.set(name, { stock: name, code: code, pct: pct, days: days, buyable: !!listed });
      return;
    }
    // 同一只票在名单与补位榜里都出现（理论上不会）⇒ 以「可买」为准，取更高的涨幅 / 更多的腿
    if (listed) prev.buyable = true;
    if (pct > prev.pct) prev.pct = pct;
    if (days > prev.days) prev.days = days;
    if (!prev.code && code) prev.code = code;
  };

  (Array.isArray(o.listed) ? o.listed : []).forEach(function(x) { add(x, true); });
  (Array.isArray(o.fill20) ? o.fill20 : []).forEach(function(x) { add(x, false); });
  (Array.isArray(o.fill30) ? o.fill30 : []).forEach(function(x) { add(x, false); });

  const keep = [];
  by.forEach(function(v) {
    // §6：与 toggle 的 assignTotalDragonRanks 逐字同一判据（代码缺失 = 未知板块 ⇒ 有资格）
    if (!isMainBoardRankEligible(v.code)) return;
    keep.push(v);
  });
  keep.sort(function(a, b) {
    if (b.pct !== a.pct) return b.pct - a.pct;
    if (b.days !== a.days) return b.days - a.days;
    return a.stock < b.stock ? -1 : (a.stock > b.stock ? 1 : 0);
  });
  return keep.slice(0, cap);
}
