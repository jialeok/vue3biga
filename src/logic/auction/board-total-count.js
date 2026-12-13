// board-total-count.js — 「竞价看板第一页合计行数」的唯一计算入口（Logic 层，§6）
//
// ★★ [NEW-CYCLE-DEGRADED-COUNT 2026-12-07 用户口径]
//   用户原话：「口径是看板合计 93」。
//   第四十 / 四十二 / 四十三条的「最近多板数量」必须与用户在早盘竞价看板顶部看到的
//   「合计 N 行」同源 —— 即 `正式成员 + 自动补（龙头组 / 观察组 / 20日 / 30天补位）`，
//   ⛔ 不是只有正式成员（那会少掉自动补的行，12-07 实测 77 vs 93）。
//
//   ⛔ 本文件不判「谁属于哪一组」：成员判定与壳行注入的唯一实现在 row-groups/。
//      这里只调同一个装配口（collectRowGroups），与 view-helpers 的默认模式口径一致。
//   ⛔ 不发任何请求、不写库、无副作用（§3 纯读内存）。
import { getTodayGroupList, getAuctionData } from '../app-core-api.js';
import { getPreviousTradingDay } from '../date/trading-day-helpers.js';
import { collectRowGroups } from './row-groups/index.js';
import { getStockCode } from '../../data/stock-code-map.js';

/**
 * 计算某日竞价看板第一页的「合计行数」（= 正式成员 + 自动补）。
 *
 * §10：数据没就绪（列表为空）⇒ 返回 null（判不出），⛔ 不返回 0 冒充「真的没有」。
 *
 * @param {string} date YYYY-MM-DD
 * @returns {{formal:number, injected:number, total:number, rows:Array<object>}|null}
 */
export function computeAuctionBoardTotal(date) {
  const d = String(date || '').trim();
  if (!d) return null;
  let list;
  try { list = getTodayGroupList('auction', d) || []; } catch (e) { return null; }
  if (!Array.isArray(list) || list.length === 0) return null;

  const dayRowMap = new Map();
  try {
    (getAuctionData()[d] || []).forEach(function (r) {
      if (!r || !r.stock) return;
      const k = r.stock.trim();
      if (!dayRowMap.has(k)) dayRowMap.set(k, r);
    });
  } catch (e) { /* 影子行读不到 ⇒ 壳行仍可注入，只是没有真实数据可复用（§10 不阻断计数） */ }

  let injected = [];
  // ★★★ [OFF-BOARD-PICK-2 2026-12-13 用户口径 · 就绪信号] 「这一天的看板行**盖全了没有**」。
  //
  //   🔴 事故（6-12 沃格光电的第二次翻车，取证是浏览器实拍 + 存档）：
  //     · 计划构建那一刻 `computeAuctionBoardTotal('2026-06-12').rows` 只有【正式名单 77 只】，
  //       四组注入行一条都没有 ⇒ 名字集合里没有【红星发展】；
  //     · 而浏览器上看板明明有【20日强势补位 2 只】，红星发展就在里面（实拍：groupsWithHit =
  //       「20日强势补位 => 红星发展」）；
  //     · 商品出口过滤拿这 77 只去比对 ⇒ 把 XD红星发 / XD火炬电 / 沃格光电**全剔了** ⇒
  //       买点侧被清空（「当日没有满足条件的题材」），而且这份残缺结论被写进存档冻死。
  //   ⇒ 根因不是判据写错，是**时机**：20日/30日补位名册来自 `getRange20LeadersForAuctionBoard(d)`，
  //     它要等「竞价口径 20 日榜」算完才有值（`_boardCache`），而计划构建远早于它。
  //   ⇒ 所以本函数必须如实报告「各来源到货了没有」，调用方（出口过滤 / 定稿门控 / 落库守卫）
  //     据此判断：判不出 ⇒ **不砍票、不定稿、不入库**（§10 铁律）。
  let ready = { obs: false, dragon: false, range20: false, range30: false };
  let groupsError = '';
  try {
    const g = collectRowGroups({
      date: d,
      prevDate: getPreviousTradingDay(d),
      dataSource: 'auction',
      list: list,
      dayRowMap: dayRowMap,
      codeOf: function (n) {
        try { return getStockCode(n) || ''; } catch (e) { return ''; }
      }
    });
    injected = (g && Array.isArray(g.injectedRows)) ? g.injectedRows : [];
    // ⚠️ `null` = 名册还没到；`[]` = 到了但当天没有可补的票（两者语义不同，§10）
    ready = {
      obs: !!(g && g.obs),
      dragon: !!(g && g.dragon),
      range20: !!(g && g.range20 !== null && g.range20 !== undefined),
      range30: !!(g && g.range30 !== null && g.range30 !== undefined)
    };
  } catch (e) {
    // 组装配失败 ⇒ 退化为「只看正式成员」（与旧口径一致），但绝不抛错拖垮统计
    injected = [];
    groupsError = String((e && e.message) || e || 'groups-error');
  }

  return {
    formal: list.length,
    injected: injected.length,
    total: list.length + injected.length,
    rows: injected.length ? list.concat(injected) : list,
    // ★ [OFF-BOARD-PICK-2] 各注入来源到货情况（`rowsComplete` = 两条窗口补位名册都到了）
    ready: ready,
    rowsComplete: !!(ready.range20 && ready.range30),
    groupsError: groupsError
  };
}

/**
 * ★★ [PICK-GATE 2026-12-13 三修 用户口径] 把 `computeAuctionBoardTotal(d)` 的结果压成
 * 【当天看板行】的股票名集合（正式成员 + 观察组 / 龙头组 / 20日补 / 30日补 灰行）。
 *
 * 用户原话（2026-06-12 沃格光电）：「它当天都不在早盘竞价看板的列表里」
 *   「不是从全市场里面选，是从当天的早盘竞价看板里面的列表里面选」。
 *
 * 用途只有一处：题材量比【取票闸门】—— 补涨（第三十一条 第 6~10 名）与挑新龙（第二十八条前八）
 * 两条通道，要求候选票【当天在屏上】。⛔ 不参与任何名次计算。
 *
 * §6：这是「行 → 名字集合」的唯一实现（候选池 `auction-pool.js` 也调它，⛔ 别各写一份）。
 * §10：`total` 为空 / rows 为空 ⇒ null（判不出）⇒ 调用方**不得**据此砍票。
 *
 * @param {{rows?:Array<object>}|null} total computeAuctionBoardTotal 的返回
 * @returns {Set<string>|null}
 */
export function boardRowNamesOfTotal(total) {
  if (!total || !Array.isArray(total.rows) || total.rows.length === 0) return null;
  const out = new Set();
  for (let i = 0; i < total.rows.length; i++) {
    const r = total.rows[i];
    const n = String((r && r.stock) || '').trim();
    if (n) out.add(n);
  }
  return out.size > 0 ? out : null;
}
