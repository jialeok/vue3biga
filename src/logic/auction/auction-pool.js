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
//   候选池 = **近 AUCTION_POOL_WINDOW_DAYS(20) 个交易日「早盘竞价看板每日实际渲染行」的并集**。
//
//   ★★ [TVRB-POOL-ALL-GRAY 2026-12-13 二修 用户口径] ★★
//     用户原话：「观察组和龙头组，常规组，还有灰色行，放进去齐全了没有？灰色行不仅是 30 日或者
//               20 日补的，还有那些不在今天的正式名单里，它也算是补的一种（你看下逻辑）。」
//
//     ⇒ 一修版（近 20 交易日 `auction_watchlist` 名单并集）**不完整**，漏了两类：
//        · **龙头组壳行** —— 名册来自 `dragon_leaders` / 实时评选，其中的票**从未进过名单**也照样上屏
//          （`dragon-group-rows.js` 注入时只设 `dragonAutoAdded`，与名单无关）；
//        · **30 日补位票** —— 30 日窗口比 20 日宽，一只票可能在「第 21~30 个交易日」进过名单，
//          今天仍以「30日补」灰块出现，但它不在 20 日名单并集里。
//        （观察组本身不受影响：`sort-rules.js:123-140` 明确只算【前一日正式名单内】的平行+diff>0，
//          所以观察组的票 ⊆ 前一日名单 ⊆ 窗口 → 已被覆盖；但这里不靠「推断被覆盖」，一律按看板行取。）
//
//     ⇒ 正解：**不再推断子集，直接取看板真正渲染的那批行** ——
//       `board-total-count.js#computeAuctionBoardTotal(d).rows`（= 正式成员 + `collectRowGroups` 注入的
//       观察组 / 龙头组 / 20日补 / 30日补 壳行，与顶部「合计 N 行」逐字同源，§6）。
//       最终池 = **名单并集（一修）∪ 看板行并集（二修）** ⇒ 相对一修只会**加宽**，
//       ⛔ 绝不会砍掉一修放行的票（一修已经验证 9 月起三个切片 0 变化，加宽更不会反向变化）。
//
// ✅ 为什么是「近 20 日每天的看板行」而不是「只看当天」：
//      补位票是从多日窗口选出来的，一只票今天只在某天的看板上出现也可能明天被选中；
//      「近 20 日看板行并集」= 「近期确实在屏幕上出现过的票」，正好是用户说的看板票池。
//   ✅ 实测（2026-12-13，见 `.workbuddy/memory/2026-12-13.md`）：该口径下 9 月起
//      三个切片（top5 / wide8 / top10）0 变化；历史全程的对比见报告。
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
import { computeAuctionBoardTotal, boardRowNamesOfTotal } from './board-total-count.js';
import { _dbgLog } from '../../data/debug-log.js';

/** 候选池窗口 = 20 个交易日（与「20日补」同义） */
export const AUCTION_POOL_WINDOW_DAYS = 20;

/** 看板行按日缓存（只缓存「成功取到」的，⛔ 不缓存 null：null 是 §10 未就绪，后续可能就绪） */
const _boardRowsMemo = new Map();

/**
 * 【纯逻辑】取某日【看板实际渲染行】的股票名集合。
 *
 * ★★ [TVRB-POOL-ALL-GRAY 2026-12-13] 这是本模块唯一的口径来源 ——
 *   直接复用 `computeAuctionBoardTotal`（看板顶部「合计 N 行」的唯一实现，§6），
 *   而不是自己拼「名单 + 猜哪些壳行会注入」。
 *
 * ⚠️ 同名股票只会有一行（`registry.js` 三条去重：已在正式列表 / 已被别组认领 / 本组已注入），
 *    所以这里不需要再去重，Set 只是兜底。
 *
 * @param {string} date YYYY-MM-DD
 * @returns {Set<string>|null} null = 该日判不出（名单为空 / 装配失败，§10 ⛔ 不当成「这天没有票」）
 */
function boardRowNamesOf(date) {
  const d = String(date || '').trim();
  if (!d) return null;
  if (_boardRowsMemo.has(d)) return _boardRowsMemo.get(d);
  let t = null;
  try {
    t = computeAuctionBoardTotal(d);
  } catch (e) {
    return null;
  }
  // ★★ [PICK-GATE 2026-12-13 三修] 「行 → 名字集合」不再在本文件里写第二份：
  //   统一走 `board-total-count.js#boardRowNamesOfTotal`（§6 唯一实现，
  //   与题材量比取票闸门用的是同一个函数，两处不会各自漂移）。
  const out = boardRowNamesOfTotal(t);
  if (!out) return null;
  _boardRowsMemo.set(d, out);
  return out;
}

/**
 * ★★ [PICK-GATE 2026-12-13 三修 用户口径] 取该日【看板实际渲染行】的名字集合（**带按日缓存**）。
 *
 * ⚠️ 只给「候选池」这类**按日复用**的场景用。
 *   ⛔ 题材量比的**取票闸门**（补涨 6~10 名 / 挑新龙前八）**不要**用它 —— 闸门必须跟着同一帧的
 *   看板数据走（灰行是异步注入的，早一帧的看板会缺观察组 / 龙头组壳行，缓存住就等于永久判错）。
 *   闸门那边用 `board-total-count.js#boardRowNamesOfTotal(computeAuctionBoardTotal(d))`（同一实现、不缓存）。
 *
 * @param {string} date YYYY-MM-DD
 * @returns {Set<string>|null}
 */
export function auctionBoardRowNamesOfCached(date) {
  return boardRowNamesOf(date);
}

/** 仅供测试 / 诊断：清空看板行缓存（⛔ 正常业务流程无需调用） */
export function _clearAuctionPoolMemo() {
  _boardRowsMemo.clear();
}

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
 * 【纯函数】把若干日期的【名单 ∪ 看板行】拼成并集（按股票名去重）。
 *
 * ★★ 二修（2026-12-13）：池 = 名单并集 **∪** 看板行并集 —— 只会「加宽」，⛔ 绝不比一修窄。
 *   一修只并了 `auction_watchlist` 名单，漏掉「上屏了但从未（或不在本窗口）进名单」的票：
 *     · **龙头组壳行**：名册来自 `dragon_leaders`，票可以一辈子没进过 auction_watchlist；
 *     · **30日补位壳行**：30 日窗口比 20 日宽，票可能在「第 21~30 个交易日」才进名单；
 *     · **观察组壳行**：虽 ⊆ 前一日名单（`sort-rules.js:123-140`），但不靠推断，一并取看板行。
 *   一句话：**用户屏幕上有的行，池里必须有**（用户口径：「灰色行也算」）。
 *
 * §10 完备性判据刻意保持一修原样（仍以 `_isAuctionWatchlistIndexReady(d)` 为准）：
 *   看板行只是**加宽项**，⛔ 不参与「这天算不算就绪」的判定 —— 否则看板行装配不全时
 *   会把残缺池当成完整池去砍票，正是 [R20-POOL-GROW] / [POOL-WINDOW-LOAD] 的病根。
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
    // ① 就绪判据（§10）：名单索引没进内存 ⇒ 这天判不出，⛔ 不当成「这天没人」
    if (!_isAuctionWatchlistIndexReady(d)) { missing.push(d); continue; }
    const wl = _getAuctionWatchlistSet(d);
    if (!wl || typeof wl.forEach !== 'function') { missing.push(d); continue; }
    const set = new Set();
    wl.forEach(function (n) { if (n) set.add(n); });
    if (set.size === 0) { missing.push(d); continue; }
    // ② 加宽：并上看板实际渲染的行（正式成员 + 观察组/龙头组/20日补/30日补 壳行）
    const board = boardRowNamesOf(d);
    if (board) board.forEach(function (n) { if (n) set.add(n); });
    readyDays++;
    set.forEach(function (n) { if (n) names.add(n); });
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
 * ★★★ [TVRB-POOL-SAME-DAY 2026-12-13 六修 用户口径] 【当天看板行】候选池 —— 题材量比唯一该用的池。
 *
 * 用户原话（连问四轮，一字未改）：
 *   「题材量比一般都是在早盘竞价看板的股票池中选票的，包括当天龙头组，观察组，常规组，
 *     20日补，30日补的……我从来没要求过在全市场里面选啊。」
 *   「不是从全市场里面选，是从【当天的】早盘竞价看板里面的列表里面选。」
 *
 * ── 为什么要砍掉「近 20 日并集」（2026-12-13 真机 + 数据库取证，不是某一只票的偶然）──────────
 *   · **4-10 长飞光纤**：当天 **不在** `auction_watchlist`，但 3-25 / 3-26 / 3-27 / 3-30 / 3-31 / 4-01
 *     连续 6 个交易日在名单里 ⇒ 落在 20 日窗口 ⇒ 进池 ⇒ 被「电子/通信/算力」题材块选中
 *     （存档实证：`blocks[1].picks[0]`，`buyActionTag='尾盘买'`）⇒ 买点侧出现一只**屏幕上根本没有**的票。
 *   · **7-9 冰轮环境**：同一形状（6-22 ~ 7-03 连续 10 个交易日在名单，7-9 当天不在），
 *     同样落在 `blocks[1].picks[0]`。
 *   ⇒ 病根是口径：「近期上过屏」被当成了「今天在屏上」。用户看到什么，池里就该是什么。
 *
 * ── 与 `buildAuctionPoolNames` 的分工（§6）──────────────────────────────────────────────
 *   · 本函数 = **题材量比选票**用（用户口径：当天）。
 *   · `buildAuctionPoolNames`（近 20 日并集）保留给「窗口/连续性」类用途，⛔ 不再喂选票。
 *
 * ── 红线 ─────────────────────────────────────────────────────────────────────────────
 *   §10 行集判不出（装配失败 / 空）⇒ `complete=false`，调用方**回落不收窄**（⛔ 绝不拿空池砍票）。
 *   §6  行 → 名字集合走 `boardRowNamesOfTotal`（与看板顶部「合计 N 行」同一实现）。
 *   ⚠️ 刻意**不用** `boardRowNamesOf`（那个按日缓存，会把「还只有 44 行」的那一帧冻住 ⇒
 *      补位票永远进不了池，正是 [R20-POOL-GROW] 的形状）。本函数每次现算，由调用方控制次数。
 *
 * @param {string} date YYYY-MM-DD
 * @returns {{names:Set<string>, complete:boolean, reason:string, rowCount:number, rowsComplete:boolean}}
 */
export function buildSameDayBoardPool(date) {
  const d = String(date || '').trim();
  if (!d) return { names: new Set(), complete: false, reason: 'no-date', rowCount: 0, rowsComplete: false };
  let t = null;
  try {
    t = computeAuctionBoardTotal(d);
  } catch (e) {
    t = null;
  }
  const names = t ? boardRowNamesOfTotal(t) : null;
  if (!names || names.size === 0) {
    return { names: new Set(), complete: false, reason: 'board-rows-unavailable', rowCount: 0, rowsComplete: false };
  }
  return {
    names: names,
    complete: true,
    reason: '',
    rowCount: names.size,
    // 20/30 日补位名册盖全了没有（只用于诊断留痕，⛔ 不作「是否收窄」的开关 ——
    //  那个开关在用户环境永远是 false，等于永远不收窄，就是本轮报障的直接原因）
    rowsComplete: !!t.rowsComplete
  };
}

/**
 * ★★★ [TVRB-POOL-SAME-DAY 2026-12-13 六修] 确保【当天】名单进内存，再返回当天看板行池。
 *
 * 🔴 为什么必须有这个 async 版（本轮的翻车点，记在这里防止再犯）：
 *   把 `ensureAuctionPoolLoaded` 换成同步的 `buildSameDayBoardPool` 之后，4-10 真机买点侧
 *   **仍然有长飞光纤**（「20日涨幅第 7 名 / 尾盘买」）。原因不是池子口径错，而是：
 *   `ensureAuctionPoolLoaded` 除了拼池，**还负责 `ensureAuctionDatesLoaded(缺的日期)` 补拉名单**。
 *   删掉它 ⇒ 历史日 4-10 的名单根本没进内存 ⇒ `computeAuctionBoardTotal` 拿不到行
 *   ⇒ `complete=false` ⇒ 调用方「判不出 ⇒ 不收窄」⇒ 回落成全市场名次 ⇒ 长飞光纤照样进榜。
 *   ⇒ 正确顺序必须是：**先补拉当天名单 → 再取当天看板行 → 再收窄**。
 *
 * §32：`ensureAuctionDatesLoaded` 自带幂等 + inflight 共享 ⇒ 与竞价看板并发时 0 新增请求。
 * §10：补拉失败不抛，按「判不出」如实返回 `complete=false`（调用方据此不收窄，⛔ 不砍票）。
 *
 * @param {string} date YYYY-MM-DD
 * @returns {Promise<{names:Set<string>, complete:boolean, reason:string, rowCount:number, rowsComplete:boolean}>}
 */
export async function ensureSameDayBoardPool(date) {
  const d = String(date || '').trim();
  if (!d) return buildSameDayBoardPool('');
  if (!_isAuctionWatchlistIndexReady(d)) {
    try {
      await ensureAuctionDatesLoaded([d], { label: '[TVRB-POOL-SAME-DAY] ' + d });
    } catch (e) {
      _dbgLog('[TVRB-POOL-SAME-DAY] ' + d + ' 当天名单补拉异常（按判不出处理，§10 不伪造成空池）: '
        + ((e && e.message) || e));
    }
  }
  const built = buildSameDayBoardPool(d);
  if (!built.complete) {
    _dbgLog('[TVRB-POOL-SAME-DAY] ' + d + ' 当天看板行判不出（' + built.reason
      + '）⇒ 本次不收窄（§10：宁可沿用旧口径，也不拿空池砍票）');
  }
  return built;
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
