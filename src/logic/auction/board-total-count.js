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
  } catch (e) {
    // 组装配失败 ⇒ 退化为「只看正式成员」（与旧口径一致），但绝不抛错拖垮统计
    injected = [];
  }

  return {
    formal: list.length,
    injected: injected.length,
    total: list.length + injected.length,
    rows: injected.length ? list.concat(injected) : list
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
