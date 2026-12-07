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
