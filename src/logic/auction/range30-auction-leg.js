// range30-auction-leg.js — 「30日涨幅 · 9:26 竞价口径」的唯一数据出口（Logic 层，§2 / §5）
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 用户口径（2026-11-18）：「30日涨幅和20日涨幅功能差不多，有竞价口径和收盘口径，要注意下。」
// ══════════════════════════════════════════════════════════════════════════════════════
// · close = 期末收盘 / 期初前收盘 − 1；
// · auc = 云端把窗口滚动到当天，末端使用 09:25 竞价价（range30-math#range30AuctionInWindow）。
//   当天 09:25~15:05 只认这份真实 auc 行；⛔ 不能拿「截至昨收」的 close 行反解冒充。
//   历史日 / 收盘后没有 auc 行时，才用 buildAuctionLegPctMap 走旧反解兼容。
//
// 红线：
//   §10 结果表不可用 / 指标行读不到 ⇒ 返回 **null**（判不出），⛔ 绝不拿收盘口径顶替
//       （那等于拿错口径冒充对口径）。
//   §11 开关关着时不调用（由调用方 ensureAuctionLegRanges 统一门控，本模块不发任何主动请求）。
//   §32 按日期会话缓存 + 单飞，同一天最多一次（底层两个读取器自己也带缓存）。

import { readRange30Rows, readRange30AuctionRows } from '../../data/stock-range30-cache.js';
import { readMarketMetricsForDate } from '../../data/market-metrics.js';
import { buildAuctionLegPctMap } from './auction-leg-pct.js';
import { getRange30Pct } from './range30.js';

/** date -> {map:Map<名,{pct,days}>, expiresAt:number}（null 不缓存，等待云端补数后重试） */
const _cache = new Map();
/** 单飞：date -> Promise<Map|null> */
const _inflight = new Map();
const AUCTION_CACHE_TTL_MS = 15000;

/** Map 的条数（非 Map / null ⇒ 0，§10 不抛错） */
function _sizeOfPct(m) {
  if (!m || typeof m.forEach !== 'function') return 0;
  let n = 0;
  m.forEach(function() { n++; });
  return n;
}

/**
 * 【纯函数】在【云端结果表】与【浏览器现算发布值】之间选一份更全的收盘口径 30 日涨幅源。
 *
 * ★★ [RULE-35-SRC 2026-11-19] 为什么需要它（这条判据本身就是那次事故的修复）：
 *   上一版写的是 `getRange30Pct(date) || await readRange30Rows(date)` —— **顺序反了**。
 *   `getRange30Pct` 是本会话浏览器现算的发布值，**可能是个空 Map**，而「空 Map」在 `||` 里
 *   也是真值 ⇒ 永远挡住结果表 ⇒ `buildAuctionLegBoard` 过滤后 0 只 ⇒ `ready=false`
 *   ⇒ 第三十五条永远「判不出」（11-17 / 11-18 两天现场）。
 *   ⚠️ node 侧探针从没跑过 `ensureRange30` ⇒ `getRange30Pct` 返回 null ⇒ 走结果表 ⇒ 371 行成功
 *     —— 这就是「本地能算、线上算不出」的全部原因（不是时序、不是部署、不是缓存）。
 *
 * 口径：**按条数取更全的那份**（不是简单换次序）——
 *   · 结果表齐 ⇒ 用结果表（云端落库的全市场真值，与 20 日版 `readRange20Rows` 同源同层级）；
 *   · 结果表缺 / 早上 9:40 前还没写 ⇒ 现算值更全 ⇒ 用现算兜底（⛔ 不是错值，是有胜于无）。
 * §10：两份都空 ⇒ **null**（判不出），⛔ 绝不返回空 Map 冒充「这天没有 30 日龙头」。
 *
 * @param {Map|null} rows       `readRange30Rows(date)` 的结果（带 leg，云端真值）
 * @param {Map|null} published  `getRange30Pct(date)` 的结果（不带 leg，浏览器现算）
 * @returns {Map|null}
 */
export function pickCloseRange30Source(rows, published) {
  const nRows = _sizeOfPct(rows);
  const nPub = _sizeOfPct(published);
  if (nRows >= nPub && nRows > 0) return rows;
  if (nPub > 0) return published;
  return null;
}

/** 真实 auc 行覆盖旧反解值；历史日没有 auc 行时保持旧反解结果。 */
export function requiresRealRange30AuctionRows(date, nowMs) {
  const ms = nowMs === undefined || nowMs === null ? Date.now() : nowMs;
  const bj = new Date(ms + 8 * 3600 * 1000);
  const today = bj.toISOString().slice(0, 10);
  const hhmm = bj.toISOString().slice(11, 16);
  return String(date || '') === today && hhmm >= '09:25' && hhmm < '15:05';
}

/** 30 日唯一口径出口：当天 09:25~15:05 默认 auc；其它时候由手动 toggle 决定，⛔ 不复用 20 日的 15:00。 */
export function resolveRange30Leg(date, byAuctionLeg, nowMs) {
  if (byAuctionLeg) return 'auc';
  return requiresRealRange30AuctionRows(date, nowMs) ? 'auc' : 'close';
}

export function mergeRealAuctionRange30(recovered, actualRows) {
  const out = recovered ? new Map(recovered) : new Map();
  if (actualRows && typeof actualRows.forEach === 'function') {
    actualRows.forEach(function(v, name) {
      if (!v || v.pct === null || v.pct === undefined || v.pct === '') return;
      const pct = Number(v.pct);
      const stock = String(name || '').trim();
      if (!stock || !isFinite(pct)) return;
      out.set(stock, { pct: pct, days: Number(v.days) || 0 });
    });
  }
  return out.size > 0 ? out : null;
}

async function _fetch(date, opts) {
  // ★★ [RULE-35-SRC 2026-11-19 用户报障「还是一样啊…刷新好几次了」] 数据源优先级修正 + 加固。
  //
  //   🔴 上一版写的是 `getRange30Pct(date) || await readRange30Rows(date)` —— **顺序反了**：
  //     · `readRange30Rows` = 云端 9:40/16:20 落库的**全市场结果表真值**（带 `leg` 字段，
  //       11-17 实测 371 行 / 11-18 364 行）；与 20 日版 `range20-auction-leg.js#_fetch`
  //       用的 `readRange20Rows` **完全同源同层级**；
  //     · `getRange30Pct`  = 本会话【浏览器现算】的发布结果（`range30.js#_state.map`），
  //       它可能是 **null / 空 Map / 只有粗筛候选池那 286 只**（30天补的池），而且**不带 `leg`**。
  //   把它放在 `||` 第一位 ⇒ 只要本会话为这一天发布过（哪怕发布的是**空 Map**，空 Map 仍是真值），
  //   就**永远不会去看结果表** ⇒ `buildAuctionLegBoard` 过滤后 `keep.length === 0`
  //   ⇒ `empty('no-mainboard-rows')` ⇒ `ready=false` ⇒ 第三十五条永远走「判不出」。
  //
  //   ✅ 这正好解释了「node 能算、线上算不出」：node 探针从没跑过 `ensureRange30`
  //     ⇒ `getRange30Pct` 返回 null ⇒ 走结果表 ⇒ 371 行 ⇒ ready=true；
  //     而浏览器里只要打开过「30日涨幅」toggle（或任何链路为这天跑过 ensureRange30），
  //     就有一个（可能为空的）发布值挡在前面。用户反复刷新也不会变好 —— 因为它不是时序问题。
  //
  //   ⇒ 选源判据抽成纯函数 `pickCloseRange30Source`（§15 可单测），这里只负责取数 + 反解。
  const force = !!(opts && opts.force);
  const [rows, auctionRows] = await Promise.all([
    readRange30Rows(date, { force: force }),
    readRange30AuctionRows(date, { force: force })
  ]);
  // 当天竞价时段，close 行是「截至昨收」且窗口尚未滚到今天 ⇒ 禁止旧反解冒充真实竞价。
  if (requiresRealRange30AuctionRows(date)) return mergeRealAuctionRange30(null, auctionRows);
  const published = getRange30Pct(date);
  const closeMap = pickCloseRange30Source(rows, published);
  if (!closeMap && (!auctionRows || auctionRows.size === 0)) return null;
  let recovered = new Map();
  if (closeMap) {
    try {
      const metricRows = await readMarketMetricsForDate(date, 'auction');
      recovered = buildAuctionLegPctMap(closeMap, metricRows);
    } catch (e) {
      // 旧反解失败不能连累已经读到的真实 auc；只有完全没有真实行时才判 null。
      if (!auctionRows || auctionRows.size === 0) return null;
    }
  }
  return mergeRealAuctionRange30(recovered, auctionRows);
}

/**
 * 读取某日【9:26 竞价口径】的 30 日涨幅（全市场）。
 *
 * @param {string} date YYYY-MM-DD（展示日）
 * @param {{force?:boolean, refresh?:boolean}} [opts]
 *        force = 绕过本层与结果表缓存；refresh = 只绕过本层，复用刚读新的结果表缓存。
 * @returns {Promise<Map<string,{pct:number,days:number}>|null>} null = 判不出（调用方据此显示 —）
 */
export function readAuctionLegRange30Pct(date, opts) {
  const d = String(date || '').trim();
  if (!d) return Promise.resolve(null);
  const force = !!(opts && opts.force);
  const refresh = force || !!(opts && opts.refresh);
  const hit = _cache.get(d);
  if (!refresh && hit) {
    if (Date.now() < hit.expiresAt) return Promise.resolve(hit.map);
    _cache.delete(d);
  }
  const fly = _inflight.get(d);
  if (fly) return fly;
  const p = _fetch(d, opts).then(function (map) {
    // null 可能只是「云端尚未补到」，绝不能在整个会话里缓存成永久结论。
    if (map) _cache.set(d, { map: map, expiresAt: Date.now() + AUCTION_CACHE_TTL_MS });
    else _cache.delete(d);
    return map;
  }).catch(function () {
    _cache.delete(d);
    return null;
  }).finally(function () {
    if (_inflight.get(d) === p) _inflight.delete(d);
  });
  _inflight.set(d, p);
  return p;
}

/** 清空会话缓存（仅供测试；⛔ 正常业务流程无需调用） */
export function clearAuctionLegRange30Cache() {
  _cache.clear();
  _inflight.clear();
}
