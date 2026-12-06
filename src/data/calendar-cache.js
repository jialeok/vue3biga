// calendar-cache.js — 交易日历（holidays / tradingDays）的**内存缓存单元**（Data 层，叶子模块：零 import）
//
// ============================================================================
// [CALENDAR-CACHE 2026-12-06] 为什么必须有这个文件
// ----------------------------------------------------------------------------
// 用户报障（第二次）：「在日期栏点『设置假期』→ 日历变红 → 返回首页 → 切日期 → 切到那个节假日，
//   首页还是常规 UI（绿「市」）、日期也没变红，相当于又恢复了。」
//
// 前一轮（HOLIDAY-CLOBBER，commit 6776fd3c）只堵住了「云端遗留 blob 覆盖 localStorage」这一条支路，
// 症状照旧 ⇒ 说明真正的洞不在那条支路上。按「重做」思维把状态空间摊开，洞在这里：
//
//   `holidays` / `tradingDays` 是**唯一还靠 localStorage 的日历数据**，而 `loadAllData()`
//   重建 `state.allData` 时对它们有两套互斥写法（data/supabase-client.js）：
//     · `hasPartitioned === true`  → 每次都重新 `JSON.parse(localStorage.getItem(...))`：
//                                    键缺失 / JSON 坏 / 写盘被 Quota 吃掉 ⇒ 静默变成 `[]`
//     · `hasPartitioned === false` → **硬编码 `holidays: [], tradingDays: []`**，永远不读盘
//   于是任何一次 `state.allData = null; loadAllData()`（pullFromCloud 每次 Realtime 推送、
//   手动拉云、切回前台自愈……全是高频路径）都会把内存里的假期表**清成空数组**，
//   而 `getHolidays()`（经 allData 引用缓存）随之返回 `[]`：
//     → `isTradingDay(2-16)` 变 true → 顶栏徽标回绿「市」；
//     → `pickerDays` 的 holSet 没有这天 → 日历格子回白。
//   这就是「设好 → 切个日期 → 回来就白」的**必然**成因：丢的不是存储，是**内存缓存单元**。
//
// 修法不是再补一个 if，而是把这两个字段提升为**一等内存缓存**（与 `_auctionMemCache` /
//   `_stocksMemCache` 同级）：只从 localStorage 播种**一次**，此后永远是同一个数组引用，
//   任何 `allData = null` 重建都只是把 `allData.holidays` 重新指回它 —— 内存里丢不掉。
//
// 【两条不变式（本文件的全部职责）】
//   ① 同一份缓存**永远同一个引用**：重建不换数组，`getHolidays()` 的引用缓存才不会失效，
//      Vue 的 computed 也不必依赖额外的 tick 计数就能拿到最新内容。
//   ② 播种只发生一次：`prev` 已经是数组（含空数组）就一律沿用，绝不拿磁盘值去覆盖内存
//      （§6 内存缓存为准；§10 读失败 ≠ 空 ⇒ 坏 JSON 也不许把已有数据清空）。
// ============================================================================

/** 参与本缓存的键（也是 App 日历着色的两个依据） */
export const CALENDAR_CACHE_KEYS = ['holidays', 'tradingDays'];

/**
 * 把「localStorage 原文 / 任意值」收敛成干净的日期字符串数组。
 * 解析失败、非数组、含空值一律**丢弃该元素**而不是整体清空（§10 宁缺勿错）。
 *
 * @param {*} raw localStorage.getItem 的原文，或直接是数组
 * @returns {string[]}
 */
export function coerceDateList(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    if (!raw) return [];
    try {
      list = JSON.parse(raw);
    } catch (e) {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (typeof v === 'string' && v) out.push(v);
  }
  return out;
}

/**
 * 取该键的内存缓存：`prev` 已是数组就原样返回（同一引用），否则用 `raw` 播种一次。
 *
 * ⚠️ 空数组也是「已初始化」——⛔ 不能写成 `prev && prev.length`，否则用户主动清空假期后
 *    下一次重建又会把旧磁盘值复活（用户取消过的假期不该复活）。
 *
 * @param {string[]|null|undefined} prev 现有缓存（state._holidaysMemCache 等）
 * @param {string|null|undefined} raw 播种源（localStorage 原文）
 * @returns {string[]} 缓存数组（引用稳定）
 */
export function ensureCalendarCache(prev, raw) {
  if (Array.isArray(prev)) return prev;
  return coerceDateList(raw);
}

/**
 * 用 `next` 的内容**原地替换** `target`，保住引用。
 *
 * 用于「云端覆盖表 pull 回来 → 重建本机缓存」：`state.allData.holidays` 与
 * `state._holidaysMemCache` 是同一个数组，一旦赋值成新数组就会出现「缓存单元还是旧数组」
 * 的分裂状态，下一次 `allData = null` 重建又把旧内容翻出来 —— 这正是打地鼠的来源。
 *
 * @param {string[]} target 目标数组（引用必须保留）
 * @param {string[]|*} next 新内容
 * @returns {string[]} target（若 target 不是数组，则返回 next 的拷贝）
 */
export function replaceInPlace(target, next) {
  const list = coerceDateList(next);
  if (!Array.isArray(target)) return list.slice();
  target.length = 0;
  for (let i = 0; i < list.length; i++) target.push(list[i]);
  return target;
}
