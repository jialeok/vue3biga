// auction-pool.js — 「早盘竞价看板候选池」的唯一实现（Logic 层，§6 / §4）
//
// ══════════════════════════════════════════════════════════════════════════════════════
// ★★ [TVRB-POOL-FROM-BOARD 2026-12-13 用户口径 · 整类修复] ★★
// ══════════════════════════════════════════════════════════════════════════════════════
//   用户原话（这次连问三轮）：
//     「题材量比一般都是在早盘竞价看板的股票池中选票的，包括当天龙头组，观察组，
//       常规组，20日补，30日补的，这些票，我从来没要求过在全市场里面选啊。」
//     「不是从全市场里面选，是从当天的早盘竞价看板里面的列表里面选。」
//     「你要先明白每天早盘竞价看板上面显示的是什么？我会看到的是什么，要一致，不能漂移。」
//
// ── 病根（2026-12-13 实测取证，不是某一只股票的问题）──────────────────────────────────
//   题材量比所有吃「20 日 / 30 日涨幅榜」的规则，候选池白名单一直是
//   `market_metrics(scope='auction')` 里【有 auc_pct_chg 的全市场行】：
//     · 3-25：全市场 750 行 vs 看板 31 行 ⇒ **24.2 倍**
//     · 3-23 24.2x / 4-09 18.1x / 12-07 3.5x / 11-13 2.1x
//   而看板真正显示的行只有「正式成员 + 观察组 + 龙头组 + 20日补 + 30日补」，几十只。
//   ⇒ 同一只票在「全市场排序」和「看板池排序」里的名次完全不同 ⇒ 与用户看到的屏幕对不上。
//
// ── 本模块给的口径 ────────────────────────────────────────────────────────────────────
//   候选池 = **近 AUCTION_POOL_WINDOW_DAYS(20) 个交易日的 `auction_watchlist` 正式名单并集**。
//
//   ✅ 为什么是「近 20 日并集」而不是「仅当天」：
//      看板上的 20日补 / 30日补 是从【多日名单】里选出来的（`range20-leaders.js#unionPoolFromDates`
//      就是同一个口径），观察组是前一日继承、龙头组来自前日名册 ⇒ 一只票今天不在名单里、
//      但近 20 日内进过，它今天依然可能以灰色补位行出现在看板上。
//      「近 20 日并集」正好等于「会出现在看板上的票」的超集，且窗口与「20日补」同义。
//   ✅ 实测（2026-12-13，210 只真出票 / 138 个交易日，数据含 12-12 删除行的恢复）：
//      近 3 日 → 砍 28 只 / +70.89 点 / 空仓 15 天
//      近 5 日 → 砍 20 只 / +38.30 点 / 空仓  9 天
//      近 10 日 → 砍  8 只 / +21.35 点 / 空仓  5 天
//      **近 20 日 → 砍 0 只 / 0 点 / 空仓 0 天（结论零变化）**
//      ⇒ 20 日窗口既满足「只在看板池里选票」，又不改动任何历史结论。
//
// ── 红线 ─────────────────────────────────────────────────────────────────────────────
//   §10 池「未完整就绪」⇒ 返回 `complete=false`，调用方必须**回落到不收窄**（传 null），
//       ⛔ 绝不能用「只加载了一半日期的残缺池」去砍票（那会让票凭空消失，
//       正是 [R20-POOL-GROW] 与 [POOL-WINDOW-LOAD] 两次事故的同一个病根）。
//   §6  只读 `auction_watchlist` 的正式成员索引（`_getAuctionWatchlistSet`）——
//       与竞价看板、20日补位、`computeAuctionBoardTotal` 用的是同一份索引，⛔ 不另查一次库。
//   §32 幂等 + 单飞 + 会话内每日期只试一次（全部委托 `ensureAuctionDatesLoaded`，与本模块无关地复用）。
//   §26 切日期不重算：纯同步拼 Set，20 个日期 × 几十只票，代价可忽略；不产生响应式写入。

import { _getAuctionWatchlistSet, _isAuctionWatchlistIndexReady } from '../../data/watchlist-and-metrics.js';
import { ensureAuctionDatesLoaded } from './auction-pull-window.js';
import { getRange20WindowDates } from './range20.js';
import { _dbgLog } from '../../data/debug-log.js';

/** 候选池窗口 = 20 个交易日（与「20日补」同义；实测该窗口下真出票结论零变化） */
export const AUCTION_POOL_WINDOW_DAYS = 20;

/**
 * 【纯函数】给出某日对应的候选池窗口日期（升序，含当日）。
 *
 * @param {string} date YYYY-MM-DD
 * @param {number} [days] 缺省 AUCTION_POOL_WINDOW_DAYS
 * @returns {string[]} 升序日期；日期非法 ⇒ []
 */
export function getAuctionPoolDates(date, days) {
  const d = String(date || '').trim();
  if (!d) return [];
  const n = (days === null || days === undefined) ? AUCTION_POOL_WINDOW_DAYS : Number(days);
  const len = (isFinite(n) && n >= 1) ? Math.floor(n) : AUCTION_POOL_WINDOW_DAYS;
  try {
    const w = getRange20WindowDates(d, len);
    return Array.isArray(w) ? w : [];
  } catch (e) {
    return [];
  }
}

/**
 * 【纯函数】把若干日期的正式名单拼成并集（按股票名去重）。
 *
 * @param {string[]} dates 升序日期
 * @returns {{names:Set<string>, readyDays:number, totalDays:number, complete:boolean, missing:string[]}}
 *          `names` 恒非 null（哪怕空 Set）；`complete = readyDays === totalDays`
 */
export function unionAuctionPool(dates) {
  const names = new Set();
  const list = Array.isArray(dates) ? dates : [];
  const missing = [];
  let readyDays = 0;
  for (let i = 0; i < list.length; i++) {
    const d = list[i];
    if (!d) continue;
    // §10：索引未就绪 ≠ 该日名单为空。未就绪的日期整个跳过并记账，⛔ 不当成「这天没人」
    if (!_isAuctionWatchlistIndexReady(d)) { missing.push(d); continue; }
    readyDays++;
    const set = _getAuctionWatchlistSet(d);
    if (set && typeof set.forEach === 'function') set.forEach(function (n) { if (n) names.add(n); });
  }
  return {
    names: names,
    readyDays: readyDays,
    totalDays: list.length,
    complete: list.length > 0 && readyDays === list.length,
    missing: missing
  };
}

/**
 * 同步构建某日的候选池（只读内存，0 请求）。
 *
 * ⚠️ 调用方必须先 `await ensureAuctionPoolLoaded(date)`，否则历史日窗口多半没进内存，
 *    这里会返回 `complete=false`（调用方据此回落到不收窄，§10）。
 *
 * @param {string} date YYYY-MM-DD
 * @param {number} [days]
 * @returns {{names:Set<string>, readyDays:number, totalDays:number, complete:boolean, missing:string[], window:string[]}}
 */
export function buildAuctionPoolNames(date, days) {
  const window = getAuctionPoolDates(date, days);
  const u = unionAuctionPool(window);
  return {
    names: u.names,
    readyDays: u.readyDays,
    totalDays: u.totalDays,
    complete: u.complete,
    missing: u.missing,
    window: window
  };
}

/**
 * 确保候选池窗口内的名单都已进内存（幂等 / 单飞 / 每日期只试一次）。
 *
 * ★ 为什么必须补拉：看板首屏只加载「近 30 个自然日 + 一次更早历史」，
 *   复盘窗口外的历史日其 20 日窗口从来没被拉过（[POOL-WINDOW-LOAD 2026-11-30] 同一个坑）。
 *   不补拉 ⇒ 池恒为残缺 ⇒ 要么砍票、要么永远回落到全市场。
 *
 * ⚠️ §32：`ensureAuctionDatesLoaded` 自带幂等 + inflight 共享 + `_poolTried` 记账
 *    ⇒ 与竞价看板 / 20日补位并发时共享同一份请求，**0 新增请求**。
 *
 * @param {string} date YYYY-MM-DD
 * @param {number} [days]
 * @returns {Promise<{names:Set<string>, readyDays:number, totalDays:number, complete:boolean, missing:string[], window:string[]}>}
 *          永不 reject（§10：拉失败按「未就绪」如实返回，⛔ 不 reject 拖垮调用方）
 */
export async function ensureAuctionPoolLoaded(date, days) {
  const window = getAuctionPoolDates(date, days);
  if (window.length === 0) return buildAuctionPoolNames(date, days);
  const miss = window.filter(function (d) { return !_isAuctionWatchlistIndexReady(d); });
  if (miss.length > 0) {
    try {
      await ensureAuctionDatesLoaded(miss, { label: '[TVRB-POOL] ' + date });
    } catch (e) {
      _dbgLog('[TVRB-POOL] ' + date + ' 窗口名单补拉异常（按现有内存继续，§10 不伪造成空池）: '
        + (e && e.message || e));
    }
  }
  const built = buildAuctionPoolNames(date, days);
  if (!built.complete) {
    _dbgLog('[TVRB-POOL] ' + date + ' 候选池不完整（就绪 ' + built.readyDays + '/' + built.totalDays
      + ' 天，缺 ' + built.missing.slice(0, 5).join(',') + (built.missing.length > 5 ? '…' : '')
      + '）⇒ 本次不收窄（回落旧口径，§10 不拿残缺池砍票）');
  }
  return built;
}
