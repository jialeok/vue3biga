// stock-listing-date.js — 股票上市日期（东财 F10 LISTING_DATE）云端表 → 内存缓存
//
// ★★ [SUBNEW-BAN 2026-12-24 用户口径] 第四十九条【次新股不选】的唯一数据来源：
//   次新股 = 展示日 − 上市日 < 365 自然日（同花顺「新股与次新股 885598」口径）。
//   表：`stock_listing_date(code, stock, listing_date, source, updated_at)`（db/create_stock_listing_date.sql）
//   回填 / 每日补新：`db/scripts/backfill-stock-listing-date.mjs`（GitHub Actions stock-listing-date.yml）。
//
// §6 单一真相：全量只在这里读一次到 `state._listingDateMap`（启动时 loadCloudStockListingDates），
//   判定路径 `getListingDate(name)` 同步读内存（0 请求、0 抓取额度）。
// §10：表读失败 / 某只票不在表里 ⇒ 返回 ''（判不出）⇒ 规则层不施加限制并写说明，
//   ⛔ 绝不猜「不是次新」（比如拿数据起点 / 在列天数冒充上市日期）。

import { state } from '../logic/app-state.js';
import { getSupabase } from './supabase-client.js';
// 名称兜底：名字变体（如除权除息前缀「XD华升股」）在 byName / byNorm 查不到时，
// 用 stockcodemap 解析出的代码再查 byCode（同一份内存缓存，0 请求）。
import { getStockCode } from './stock-code-map.js';

function _normDate(v) {
  const s = String(v == null ? '' : v).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

/** 股票名归一（全角/半角、空白、大小写）—— 只用于查表兜底，⛔ 不改写展示名 */
function _normName(v) {
  let s = String(v == null ? '' : v).trim();
  try { s = s.normalize('NFKC'); } catch (e) { /* 老环境没有 normalize，忽略 */ }
  return s.replace(/\s+/g, '').toUpperCase();
}

// 全量加载 stock_listing_date 到内存缓存
export async function pullStockListingDatesFromCloud() {
  const sb = getSupabase();
  const allRows = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await sb.from('stock_listing_date')
      .select('code,stock,listing_date')
      .range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    allRows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  const byName = {};
  const byNorm = {};
  const byCode = {};
  allRows.forEach(function (row) {
    if (!row) return;
    const ld = _normDate(row.listing_date);
    if (!ld) return;
    const stock = String(row.stock || '').trim();
    const code = String(row.code || '').trim();
    if (stock) {
      byName[stock] = ld;
      const nk = _normName(stock);
      if (nk) byNorm[nk] = ld;
    }
    if (code) byCode[code] = ld;
  });
  return { byName: byName, byNorm: byNorm, byCode: byCode, count: allRows.length };
}

// 从云端加载到内存缓存（非阻塞，失败只打日志，缓存保持原样 / 空兜底）
export async function loadCloudStockListingDates() {
  try {
    const res = await pullStockListingDatesFromCloud();
    state._listingDateMap = { byName: res.byName, byNorm: res.byNorm, byCode: res.byCode };
    console.log('stock_listing_date 加载完成:', res.count, '条');
  } catch (e) {
    console.warn('loadCloudStockListingDates 失败:', e && e.message);
    if (!state._listingDateMap) state._listingDateMap = { byName: {}, byNorm: {}, byCode: {} };
  }
}

/**
 * 同步读取一只股票的上市日期（渲染 / 业务逻辑路径用，读内存缓存，不发请求）。
 *
 * @param {string} nameOrCode 股票名（或 6 位代码）
 * @returns {string} 'YYYY-MM-DD'；读不到 ⇒ ''（§10 判不出，⛔ 不返回「不是次新」）
 */
export function getListingDate(nameOrCode) {
  if (!nameOrCode) return '';
  const k = String(nameOrCode).trim();
  if (!k) return '';
  const m = state._listingDateMap;
  if (!m) return '';
  if (m.byName && m.byName[k]) return m.byName[k];
  if (m.byCode && m.byCode[k]) return m.byCode[k];
  if (m.byNorm) {
    const nk = _normName(k);
    if (nk && m.byNorm[nk]) return m.byNorm[nk];
  }
  // 名称变体兜底：名称 → stockcodemap 的代码 → byCode
  try {
    const code = getStockCode(k);
    if (code && m.byCode && m.byCode[code]) return m.byCode[code];
  } catch (e) { /* 忽略 */ }
  return '';
}

/** 仅测试用：注入内存缓存（形状同 loadCloudStockListingDates 的 state._listingDateMap） */
export function _setListingDateMapForTest(map) {
  if (!map || typeof map !== 'object') { state._listingDateMap = null; return; }
  state._listingDateMap = {
    byName: map.byName || {},
    byNorm: map.byNorm || {},
    byCode: map.byCode || {}
  };
}
