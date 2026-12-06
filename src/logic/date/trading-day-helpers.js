import { loadAllData } from '../../data/supabase-client.js';
import { replaceInPlace } from '../../data/calendar-cache.js';
import { state } from '../app-state.js';

const _prevTdMemo = new Map();

// [FIX 2026-08-16] §33 性能：getHolidays/getTradingDays 原来每次都调 loadAllData()，
// 而 loadAllData 是 500ms 短路热路径。第二页每个题材组渲染 → getRankAppearText →
// getTopicRankCountThisWeek → getLast5TradingDays → isTradingDay（内部调 getHolidays +
// getTradingDays）→ 一次渲染数百次 loadAllData 调用，是 RANK-CACHE 刷屏与主线程卡死主因。
// 改为按 allData 引用缓存：引用未变（未重建）时直接返回缓存数组，零重复开销；
// 重建（引用变化）时自动取新数组。与 §6 allData=内存缓存、重建换引用的语义一致。
let _holidaysRef = null;
let _holidaysCache = null;
let _tradingDaysRef = null;
let _tradingDaysCache = null;

export function getHolidays() {
  const data = loadAllData();
  // ★★ [CALENDAR-CACHE 2026-12-06] 字段缺失时**指回缓存单元**，⛔ 不能 `= []` 新建数组：
  //    新建会让 allData.holidays 与 state._holidaysMemCache 分裂，下一次重建又把缓存里的
  //    旧内容（正确值）覆盖回空数组，症状就是「明明标好了，切个日期就没了」。
  if (data !== _holidaysRef || !Array.isArray(data.holidays)) {
    _holidaysRef = data;
    if (!Array.isArray(data.holidays)) {
      data.holidays = Array.isArray(state._holidaysMemCache) ? state._holidaysMemCache : [];
    }
    _holidaysCache = data.holidays;
  }
  return _holidaysCache;
}

export function getTradingDays() {
  const data = loadAllData();
  if (data !== _tradingDaysRef || !Array.isArray(data.tradingDays)) {
    _tradingDaysRef = data;
    if (!Array.isArray(data.tradingDays)) {
      data.tradingDays = Array.isArray(state._tradingDaysMemCache) ? state._tradingDaysMemCache : [];
    }
    _tradingDaysCache = data.tradingDays;
  }
  return _tradingDaysCache;
}

export function isTradingDay(dateStr) {
  const date = new Date(dateStr + 'T00:00:00');
  const dayOfWeek = date.getDay();
  if (dayOfWeek === 0 || dayOfWeek === 6) return false;
  const holidays = getHolidays();
  if (holidays.includes(dateStr)) return false;
  // [FIX 2026-08-21] 移除 autoHoliday 推断：过去未在 tradingDays 登记的 weekday 一律当假期是错的
  // （tradingDays 仅由用户手动 toggleHoliday 写入，无工作流自动登记"所有交易日"）。正确规则：
  // weekday 默认真实交易日，只有显式在 holidays 里的才是假期。否则 0 点真实时钟滚日后，昨天越过
  // date<today 边界被误判假期标红，并导致日期导航跳过昨天、统计看板误切周末板。
  return true;
}

export function getPreviousTradingDay(dateStr) {
  if (!dateStr) return null;
  const hol = getHolidays();
  const cached = _prevTdMemo.get(dateStr);
  if (cached && cached.hol === hol) return cached.v;
  const date = new Date(dateStr + 'T00:00:00');
  date.setDate(date.getDate() - 1);
  let result = null;
  for (let i = 0; i < 60; i++) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const checkDateStr = `${year}-${month}-${day}`;
    if (checkDateStr < '2025-01-01') { result = null; break; }
    if (isTradingDay(checkDateStr)) {
      result = checkDateStr;
      break;
    }
    date.setDate(date.getDate() - 1);
  }
  _prevTdMemo.set(dateStr, { hol: hol, v: result });
  return result;
}

const _nextTdMemo = new Map();

export function getNextTradingDay(dateStr) {
  if (!dateStr) return null;
  const hol = getHolidays();
  const cached = _nextTdMemo.get(dateStr);
  if (cached && cached.hol === hol) return cached.v;
  const date = new Date(dateStr + 'T00:00:00');
  date.setDate(date.getDate() + 1);
  let result = null;
  for (let i = 0; i < 60; i++) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const checkDateStr = `${year}-${month}-${day}`;
    if (isTradingDay(checkDateStr)) {
      result = checkDateStr;
      break;
    }
    date.setDate(date.getDate() + 1);
  }
  _nextTdMemo.set(dateStr, { hol: hol, v: result });
  return result;
}

export function getPreviousCalendarDay(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const date = new Date(dateStr + 'T00:00:00');
  date.setDate(date.getDate() - 1);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const ds = `${year}-${month}-${day}`;
  if (ds < '2025-01-01') return null;
  return ds;
}

export function getNextCalendarDay(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const date = new Date(dateStr + 'T00:00:00');
  date.setDate(date.getDate() + 1);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isWeekend(dateStr) {
  const date = new Date(dateStr + 'T00:00:00');
  const day = date.getDay();
  if (day === 0 || day === 6) return true;
  return !isTradingDay(dateStr);
}

/**
 * 切换某日期的「假期 / 交易日」状态（旧版日期选择器仅有"标记假期"、取消要靠清数据，本次做成真正的双向切换）。
 * - 当前是假期 -> 切为交易日：从 holidays 移除，并显式加入 tradingDays 以覆盖自动识别（autoHoliday）。
 * - 当前是交易日 -> 切为假期：从 tradingDays 移除，加入 holidays。
 * 返回 'holiday' | 'trading' 表示切换后的状态。
 *
 * [TRADING-DAY 2026-09-29] 本函数**只负责本地即时翻转**（保证 UI 零延迟）。
 *   云端持久化由调用方在返回后调用 data/trading-day-overrides.js#saveTradingDayOverride 完成 ——
 *   worker 读的是那张表，localStorage 对 worker 不可见（这也是 9/25、10/08 两次翻车的根因）。
 *   ⚠️ 只调本函数、不落云端 = 用户标了假期但 worker 看不到。
 */
export function toggleHoliday(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  // ★★ [CALENDAR-CACHE 2026-12-06] 一律经 getHolidays()/getTradingDays() 取**缓存单元里的同一个数组**，
  //    ⛔ 不再从 loadAllData() 现取再 `if (!x) data.x = []` 兜底：新建数组会与 state._holidaysMemCache
  //    分裂，下一次 allData=null 重建就把用户刚标的这条丢掉（用户第二次报障的形态）。
  //    两个 getter 内部保证返回的永远是缓存单元持有的那个数组引用。
  const hol = getHolidays();
  const td = getTradingDays();
  const isHol = !isTradingDay(dateStr);
  if (isHol) {
    const hi = hol.indexOf(dateStr);
    if (hi > -1) hol.splice(hi, 1);
    if (!td.includes(dateStr)) td.push(dateStr);
  } else {
    const ti = td.indexOf(dateStr);
    if (ti > -1) td.splice(ti, 1);
    if (!hol.includes(dateStr)) hol.push(dateStr);
  }
  // 上一/下一交易日计算有记忆缓存，状态翻转后必须清空，否则结果过期
  _prevTdMemo.clear();
  _nextTdMemo.clear();
  return isHol ? 'trading' : 'holiday';
}

/**
 * [TRADING-DAY 2026-09-29] 用「交易日覆盖表」（云端）的结果重建本地假期缓存。
 *
 * 背景：holidays / tradingDays 过去只是 localStorage 里的一份副本，worker 读不到，于是
 * 「用户标了假期但 worker 照跑」就成了必然。现在云端表才是用户意志的真相源（§6），
 * 本函数负责把云端结果灌回内存缓存（localStorage 落盘仍由 saveData() 负责）。
 *
 * ⚠️ 必须清空 _prevTdMemo / _nextTdMemo：它们按【日期】记忆上一/下一交易日，
 *    缓存键里虽然带了 holidays 引用做校验，但直接替换数组字面量时引用比较不足以覆盖全部路径，
 *    显式清空最稳妥（否则日期导航会跳到一个已经被标成假期的日子）。
 *
 * @param {string[]} holidays 显式假期（日历标红）
 * @param {string[]} tradingDays 显式取消的假期（= 强制交易日，压过硬编码表）
 */
export function replaceHolidayCaches(holidays, tradingDays) {
  const data = loadAllData();
  // ★★ [CALENDAR-CACHE 2026-12-06] 必须**原地替换**，⛔ 不能 `data.holidays = holidays.slice()`：
  //    这两个数组现在同时被 state._holidaysMemCache / _tradingDaysMemCache 持有（data/calendar-cache.js）。
  //    赋新数组 ⇒ 缓存单元还指着旧数组 ⇒ 下一次 `state.allData = null; loadAllData()` 又把旧内容翻出来，
  //    表现为「从云端表拉回来是对的，切个日期又回到没有假期的状态」（本次用户第二次报障的形态）。
  //    原地替换保住引用 ⇒ getHolidays() 的引用缓存、allData 里的别名、Vue computed 全部同步生效。
  replaceInPlace(data.holidays, Array.isArray(holidays) ? holidays : []);
  replaceInPlace(data.tradingDays, Array.isArray(tradingDays) ? tradingDays : []);
  // 引用已换 → 逼 getHolidays/getTradingDays 下次调用重新取值（它们按 allData 引用做缓存）
  _holidaysRef = null;
  _holidaysCache = null;
  _tradingDaysRef = null;
  _tradingDaysCache = null;
  _prevTdMemo.clear();
  _nextTdMemo.clear();
}

export function getMostRecentTradingDay() {
  const d0 = new Date();
  const todayStr = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
  if (isTradingDay(todayStr)) return todayStr;
  let d = new Date(todayStr + 'T00:00:00');
  for (let i = 0; i < 60; i++) {
    d.setDate(d.getDate() - 1);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const ds = `${year}-${month}-${day}`;
    if (isTradingDay(ds)) return ds;
  }
  return todayStr;
}