// watchlist-index-guard.js — 纯函数：窗口拉取失败时如何落盘「正式成员索引」
// [INDEX-EMPTY-GUARD 2026-12-03 用户报障「每天常规组整块空白、只剩龙头/观察壳行」]
// 名单读失败时绝不写「空集合但已就绪」：那会让 getTodayGroupList 按空名单把
// 当天全部正式成员过滤掉，只留不依赖索引的注入壳行（§10 读取失败 ≠ 空名单）。

/**
 * @param {boolean} watchlistReadOk auction_watchlist 本次是否读取成功
 * @param {boolean} hadIndex 该日期此前是否已有正式成员索引
 * @param {Set|undefined} newSet 本次名单读到的正式成员集合
 * @returns {{mode:'replace', set:Set}|{mode:'keep'}|{mode:'absent'}}
 */
export function resolveWatchlistIndexWrite(watchlistReadOk, hadIndex, newSet) {
  if (watchlistReadOk) return { mode: 'replace', set: newSet || new Set() };
  return hadIndex ? { mode: 'keep' } : { mode: 'absent' };
}
