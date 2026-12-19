// board-rank-table.js — 「早盘竞价看板 · 30日涨幅（竞价口径）名次表」的唯一纯函数实现（Logic 层，§6 / §15）
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 为什么要有这个文件（2026-12-19 用户口径）
// ══════════════════════════════════════════════════════════════════════════════════════
//   用户原话：「12月18日第五名（30日涨幅竞价口径）是二六三，你需要按照上面方案对齐下，
//     不要现在一样漂移，先修复基础架构」。
//
//   此前「名次」散落在 5 处各算一遍（屏幕序号 board-seq、市龙标签 market-dragon-top5-label、
//   排名变化、补位名册 range20/30-leaders、规则扫描），且各自的 code 解析链、主板判据、
//   交易日历、排序比较器都不完全一致 ⇒ 同一只票在不同模块算出不同名次（漂移）。
//   ⇒ 本文件把「名次表」收成**一个纯函数**，所有消费方只读它的结果：
//     1. 单一 code 解析链：row.code → market_metrics.code → stockcodemap（6 位数字才算数）；
//     2. 单一主板判据：编号用 isMainForRank（代码缺失=未知=按主板，宁可多给号），
//        选补位成员用 isMainForSelection（代码缺失=不算主板，宁可少加票）—— 两者语义不同、各自唯一；
//     3. 单一排序比较器：pct 降序 → 股票名 localeCompare('zh') → 缺值置底；
//     4. 单一编号语义：只给主板编号，非主板位置不变、不占名次，下一只主板顺延；
//     5. 单一市龙一口径：排序后第一个「有值且主板」的行；
//     6. 单一排名变化口径：可比集合（今日有值 ∩ 昨日收盘口径有值）内今/昨各自重排，delta = 昨名次 − 今名次；
//     7. 单一补位名册口径：30日补位 = 近30交易日正式名单并集里两级筛选（粗筛前20 → 权威 30 日涨幅
//        （收盘口径）重排前五·主板，`selectRange30LeadersByCoarse`）；
//        20日补位 = 近20交易日并集、竞价口径成员榜前五（auc 覆盖 ≥80% 才用 auc，否则回落 close）。
//
// ⛔ 红线
//   §10 缺值 ⇒ 不参与排名（置底、不占名次、不补 0）；名册「判不出」返回空数组而不是造数。
//   §6  排序/编号/主板判据只允许在本文件写一次；调用方不得另写比较器或代码前缀判断。
//   §2  零 vue / 零 data 层依赖（只依赖纯常量模块 limit-up.js），可直接单测。
// ══════════════════════════════════════════════════════════════════════════════════════

import { getBoardKind, BOARD_MAIN, isMainBoardRankEligible } from './limit-up.js';

/** 同值定序：中文股票名升序（与历史实现 localeCompare('zh') 一致） */
export const BOARD_RANK_TIE_LOCALE = 'zh';

/** 30日补位：窗口内至少这么多根腿才算得出 30 日涨幅（与 range30.js 的 RANGE30_MIN_LEGS 同值） */
export const RANGE30_LEADER_MIN_DAYS = 10;
/** 30日补位取前几只 */
export const RANGE30_LEADER_LIMIT = 5;
/** 20日补位取前几只 */
export const RANGE20_LEADER_LIMIT = 5;
/** 20日补位：窗口内至少这么多根腿（与 range20-board-consts.js 的 RANGE20_LEADER_MIN_LEGS 同值） */
export const RANGE20_LEADER_MIN_DAYS = 6;
/** 20日补位竞价口径成员榜：auc 腿覆盖率门槛（与 range20-leaders.js 同值） */
export const RANGE20_AUC_MIN_COVER = 0.8;

/** 6 位数字代码规范化（带市场前缀 / 空格 / 非数字一律剔掉；长度不是 6 返回 ''） */
export function normalizeStockCode(raw) {
  const c = String(raw === null || raw === undefined ? '' : raw).replace(/\D/g, '');
  return c.length === 6 ? c : '';
}

/**
 * 单一 code 解析链：行自带 code → 当日 market_metrics.code → 名册表 codemap。
 * 只认 6 位数字；都没有 ⇒ ''（由调用方按「未知板块」处理，见两个主板判据）。
 *
 * @param {{rowCode?:string, metricCode?:string, codemapCode?:string}} chain
 * @returns {string}
 */
export function resolveStockCode(chain) {
  const c = chain || {};
  return normalizeStockCode(c.rowCode) || normalizeStockCode(c.metricCode) || normalizeStockCode(c.codemapCode) || '';
}

/**
 * 主板判据 A（名次编号 / 市龙标签）：代码缺失 = 未知 = 按主板（宁可多给一个号，也不让主板票丢号）。
 * 判据唯一实现仍在 limit-up.js#isMainBoardRankEligible（§6 不另写前缀判断）。
 */
export function isMainForRank(code) {
  return isMainBoardRankEligible(String(code || ''));
}

/**
 * 主板判据 B（补位名册选成员）：代码缺失 = 不算主板（主动往看板加票，宁可少加也不加错）。
 * 与 range20-leaders.js#isMainBoardOnly 同一条判据（getBoardKind === BOARD_MAIN）。
 */
export function isMainForSelection(code) {
  return getBoardKind(String(code || '')) === BOARD_MAIN;
}

/** 有值判定（§10：null / undefined / NaN 都是「没有值」，⛔ 不当 0） */
export function hasRankValue(v) {
  return v !== null && v !== undefined && v !== '' && isFinite(Number(v));
}

/**
 * 【纯函数】按**显示顺序**给一批行编「主板名次」（唯一编号实现，§6）。
 *
 * 语义（用户口径）：只给「有值且主板」的行编号；非主板 / 缺值的行**位置不变、不占号**，
 * 下一只主板票顺延。屏幕序号（board-seq）、名次表（buildBoardRankTable）、
 * 市龙/总龙标签全部走这一份实现，⛔ 不许各自再写一遍循环。
 *
 * ⚠️ `pct === undefined` 视为「调用方没提供涨幅」（例如 board-seq 只按显示顺序编号）⇒ 照常占号；
 *     `pct === null`（明确判不出）⇒ 不占号（§10）。
 *
 * @param {Array<{main?:boolean, code?:string, pct?:number|null}>} list 已按显示顺序排好的行
 * @returns {Array<{pos:number, rank:number|null}>} 与 list 一一对应；pos 1 起，rank 1 起或 null
 */
export function assignBoardRanks(list) {
  const out = [];
  let rank = 0;
  const arr = list || [];
  for (let i = 0; i < arr.length; i++) {
    const r = arr[i] || {};
    const main = (r.main !== undefined) ? !!r.main : isMainForRank(r.code);
    const noValue = (r.pct === null) || (r.pct !== undefined && !hasRankValue(r.pct));
    if (main && !noValue) {
      rank += 1;
      out.push({ pos: i + 1, rank: rank });
    } else {
      out.push({ pos: i + 1, rank: null });
    }
  }
  return out;
}

/** 单一排序比较器：pct 降序 → 股票名中文升序；缺值一律置底（彼此仍按名字稳定排序） */
export function compareBoardRows(a, b) {
  const av = a && hasRankValue(a.pct) ? Number(a.pct) : null;
  const bv = b && hasRankValue(b.pct) ? Number(b.pct) : null;
  if (av === null && bv === null) return String(a.stock).localeCompare(String(b.stock), BOARD_RANK_TIE_LOCALE);
  if (av === null) return 1;
  if (bv === null) return -1;
  if (bv !== av) return bv - av;
  return String(a.stock).localeCompare(String(b.stock), BOARD_RANK_TIE_LOCALE);
}

/**
 * 【纯函数】构建当日名次表（唯一入口）。
 *
 * @param {Object} input
 * @param {string} input.date 展示日 YYYY-MM-DD
 * @param {Array<{stock:string, code?:string, src?:string}>} input.rows 当日展示行（正式 + 龙头组 + 观察组 + 30/20日补位，已去重）
 * @param {Map<string,{pct:number|null}>|Map<string,number>} input.todayMap 当日「30日涨幅（竞价口径）」表
 * @param {Map<string,{pct:number|null}>|Map<string,number>} [input.todayFullMap] 当日全市场表（排名变化的今日一侧；
 *        缺省 = todayMap。屏幕只显示几十行，但名次变化的「今日名次」是在全市场里数出来的）
 * @param {Map<string,number>|null} [input.prevCloseMap] 上一交易日「30日涨幅（收盘口径）」全市场表（基准腿）
 * @returns {{date:string, list:Array, byStock:Map<string,object>, shilong:object|null}}
 *   list 元素：{ stock, code, src, main, pct, pos, rank, delta }
 *     · pos    = 屏幕位置（1 起，含非主板与缺值行）
 *     · rank   = 主板名次（1 起；非主板 / 缺值 ⇒ null，位置不变但不占号）
 *     · delta  = 昨名次 − 今名次（全市场可比集合内；不可比 ⇒ null）
 */
export function buildBoardRankTable(input) {
  const o = input || {};
  const date = String(o.date || '').trim();
  const todayMap = o.todayMap || null;
  const todayFullMap = o.todayFullMap || todayMap;
  const prevCloseMap = o.prevCloseMap || null;

  const pctOf = function(name) {
    if (!todayMap || typeof todayMap.get !== 'function') return null;
    const v = todayMap.get(name);
    if (v === null || v === undefined) return null;
    const n = (typeof v === 'object') ? v.pct : v;
    return hasRankValue(n) ? Number(n) : null;
  };

  const list = (o.rows || []).filter(function(r) { return r && String(r.stock || '').trim(); }).map(function(r) {
    const stock = String(r.stock).trim();
    const code = normalizeStockCode(r.code);
    return {
      stock: stock,
      code: code,
      src: r.src || '',
      main: isMainForRank(code),
      pct: pctOf(stock),
      pos: 0,
      rank: null,
      delta: null
    };
  });

  list.sort(compareBoardRows);

  // 主板编号：只给「有值且主板」的行；非主板 / 缺值位置不变、不占号（唯一编号实现 assignBoardRanks）
  assignBoardRanks(list).forEach(function(x, i) {
    list[i].pos = x.pos;
    list[i].rank = x.rank;
  });

  // 排名变化（用户口径，与 rank-align 对账一致）：今日名次 / 昨名次都在【全市场】里数，
  //   可比集合 = 今日全市场有值 ∩ 昨日收盘口径全市场有值；delta = 昨名次 − 今名次。
  //   ⛔ 不是在屏幕那几十行里数 —— 那样 12-17 首开股份会算出 +6 而不是用户看到的 +44。
  if (prevCloseMap && typeof prevCloseMap.get === 'function'
      && todayFullMap && typeof todayFullMap.get === 'function') {
    const pair = [];
    todayFullMap.forEach(function(v, name) {
      const tv = (v !== null && v !== undefined && typeof v === 'object') ? v.pct : v;
      if (!hasRankValue(tv)) return;
      const pv = prevCloseMap.get(name);
      if (!hasRankValue(pv)) return;
      pair.push({ stock: String(name), today: Number(tv), prev: Number(pv) });
    });
    if (pair.length >= 2) {
      const byToday = pair.slice().sort(function(a, b) {
        return (b.today - a.today) || String(a.stock).localeCompare(String(b.stock), BOARD_RANK_TIE_LOCALE);
      });
      const byPrev = pair.slice().sort(function(a, b) {
        return (b.prev - a.prev) || String(a.stock).localeCompare(String(b.stock), BOARD_RANK_TIE_LOCALE);
      });
      const prevRank = new Map();
      byPrev.forEach(function(x, i) { prevRank.set(x.stock, i + 1); });
      const todayRank = new Map();
      byToday.forEach(function(x, i) { todayRank.set(x.stock, i + 1); });
      list.forEach(function(r) {
        if (!todayRank.has(r.stock) || !prevRank.has(r.stock)) return;
        r.delta = prevRank.get(r.stock) - todayRank.get(r.stock);
      });
    }
  }

  const byStock = new Map();
  list.forEach(function(r) { if (!byStock.has(r.stock)) byStock.set(r.stock, r); });
  const shilong = list.find(function(r) { return r.pct !== null && r.main; }) || null;
  return { date: date, list: list, byStock: byStock, shilong: shilong };
}

/**
 * 【纯函数】30日补位名册：近30交易日正式名单并集里，按权威 30 日涨幅（收盘口径）排名前五的主板票。
 *
 * 口径（单一确定，⛔ 不看 asOf / 缓存 / 云端就绪状态 / 粗筛近似）：
 *   · 只认权威值表 `closeMap`（stock_range30_pct 当日 leg='close' 行）；缺值 ⇒ 不参与（§10 不补 0）；
 *   · 只主板（isMainForSelection，代码缺失不算主板）；
 *   · 腿数 < minDays 不参与（算不出 30 日涨幅的次新 / 长停）；
 *   · 降序：pct → days 多者优先 → 股票名中文升序；取前 limit 只。
 *
 * @param {Object} o
 * @param {Array<{stock:string, code?:string}>} o.pool 候选池（近 30 个真实交易日正式名单并集）
 * @param {Map<string,{pct:number,days:number}>|null} o.closeMap 权威 30 日涨幅表（收盘口径）
 * @param {number} [o.minDays] 缺省 10
 * @param {number} [o.limit] 缺省 5
 * @returns {Array<{stock:string, code:string, pct:number, days:number}>}
 */
export function selectRange30Leaders(o) {
  const opt = o || {};
  const closeMap = opt.closeMap;
  if (!closeMap || typeof closeMap.get !== 'function' || closeMap.size === 0) return [];
  const minDays = hasRankValue(opt.minDays) ? Number(opt.minDays) : RANGE30_LEADER_MIN_DAYS;
  const limit = hasRankValue(opt.limit) ? Number(opt.limit) : RANGE30_LEADER_LIMIT;
  const rows = [];
  (opt.pool || []).forEach(function(t) {
    if (!t || !t.stock) return;
    const stock = String(t.stock).trim();
    const v = closeMap.get(stock);
    if (!v || !hasRankValue(v.pct)) return;
    const days = Number(v.days) || 0;
    if (days < minDays) return;
    const code = normalizeStockCode(t.code);
    if (!isMainForSelection(code)) return;
    rows.push({ stock: stock, code: code, pct: Number(v.pct), days: days });
  });
  rows.sort(function(a, b) {
    if (b.pct !== a.pct) return b.pct - a.pct;
    if (b.days !== a.days) return b.days - a.days;
    return String(a.stock).localeCompare(String(b.stock), BOARD_RANK_TIE_LOCALE);
  });
  return rows.slice(0, limit);
}

/**
 * 【纯函数】30日补位名册（早盘竞价看板口径 · 两级筛选，**唯一名册口径**）。
 *
 * ══════════════════════════════════════════════════════════════════════════════════════
 * ★★ [RANGE30-TWO-STAGE 2026-12-19 用户口径] 为什么是「两级」而不是「全池直接排」
 * ══════════════════════════════════════════════════════════════════════════════════════
 *   用户对账（12-18，30日涨幅竞价口径）：**第五名是二六三**；北特科技 #6、国光电器 #10、
 *   电科芯片 #11。屏幕第 4 行是 **常山北明（30天补位）** —— 它来自 30 日补位的两级筛选：
 *     ① 粗筛：用 `stock_daily_pct` 逐日腿做 30 日复利近似（只主板、≥ coarseMinDays 根腿）取前 `preselect` 只；
 *     ② 精排：只对这 `preselect` 只用权威值 `stock_range30_pct`（缺值回落粗筛近似）重排，取前 `limit` 只。
 *   ⇒ 12-18 的粗筛前 20 里 西安饮食 因 `stock_daily_pct` 缺 11-30/12-01/12-02 三根涨停腿，
 *     近似值只有 53.22%（真值 71.55%，全池第 2）⇒ 排第 22 被截在 20 之外 ⇒ 前五第 5 位顺延给常山北明。
 *   ⚠️ 这条口径**以用户屏幕为准**（用户：「12月18日第五名是二六三」「以我看到的为准」）。
 *     全池直排（`selectRange30Leaders`）会得到 电科网安/西安饮食/二六三/新疆火炬/铁流股份，
 *     少一只常山北明 ⇒ 二六三变第 4 名，与用户口径不符（⛔ 别再改回全池直排）。
 *   ⛔ 也别再另加一条「云端表直出」的快捷路径：两条路径会给出两份不同的前五 ⇒ 屏幕漂移。
 * ══════════════════════════════════════════════════════════════════════════════════════
 *
 * @param {Object} o
 * @param {Array<{stock:string, code?:string}>} o.pool 候选池（粗筛后的行，含 code）
 * @param {Map<string,{pct:number,days:number}>|null} o.coarseMap 粗筛近似值表
 * @param {Map<string,{pct:number,days:number}>|null} o.closeMap 权威 30 日涨幅表（收盘口径）
 * @param {number} [o.preselect] 粗筛留几只，缺省 20
 * @param {number} [o.coarseMinDays] 粗筛腿数门槛，缺省 3
 * @param {number} [o.minDays] 精排腿数门槛，缺省 10
 * @param {number} [o.limit] 取前几只，缺省 5
 * @returns {Array<{stock:string, code:string, pct:number, days:number}>}
 */
export function selectRange30LeadersByCoarse(o) {
  const opt = o || {};
  const preselect = hasRankValue(opt.preselect) ? Number(opt.preselect) : 20;
  const coarseMinDays = hasRankValue(opt.coarseMinDays) ? Number(opt.coarseMinDays) : 3;
  const minDays = hasRankValue(opt.minDays) ? Number(opt.minDays) : RANGE30_LEADER_MIN_DAYS;
  const limit = hasRankValue(opt.limit) ? Number(opt.limit) : RANGE30_LEADER_LIMIT;
  // ① 粗筛：只主板 + 腿数够（与最终名册同一条主板判据 isMainForSelection）
  const stage1 = selectRange30Leaders({
    pool: opt.pool,
    closeMap: opt.coarseMap,
    minDays: coarseMinDays,
    limit: preselect
  });
  if (stage1.length === 0) return [];
  // ② 精排：权威值优先，缺值如实回落粗筛近似（§10 不补 0、不丢票）
  const merged = new Map();
  stage1.forEach(function(r) {
    const v = opt.closeMap && typeof opt.closeMap.get === 'function' ? opt.closeMap.get(r.stock) : null;
    if (v && hasRankValue(v.pct)) merged.set(r.stock, { pct: Number(v.pct), days: Number(v.days) || 0 });
    else merged.set(r.stock, { pct: r.pct, days: r.days });
  });
  return selectRange30Leaders({ pool: stage1, closeMap: merged, minDays: minDays, limit: limit });
}

/**
 * 【纯函数】20日补位名册（早盘竞价看板专用 · 竞价口径成员榜）。
 *
 * 口径：
 *   · 口径腿：auc 腿行数 ≥ close 腿行数 × minAucCover（默认 0.8）才用 auc，否则回落 close
 *     （两条腿分别写入，任何一侧残缺都不许冒充「全池 20 日涨幅排名」）；
 *   · 只主板（isMainForSelection）、腿数 ≥ minDays、降序同 selectRange30Leaders；取前 limit 只。
 *
 * @param {Object} o
 * @param {Array<{stock:string, code?:string}>} o.pool
 * @param {Map<string,{pct:number,days:number}>|null} o.aucMap
 * @param {Map<string,{pct:number,days:number}>|null} o.closeMap
 * @param {number} [o.minDays] 缺省 6
 * @param {number} [o.limit] 缺省 5
 * @param {number} [o.minAucCover] 缺省 0.8
 * @returns {Array<{stock:string, code:string, pct:number, days:number}>}
 */
export function selectRange20Leaders(o) {
  const opt = o || {};
  const auc = opt.aucMap;
  const close = opt.closeMap;
  const aucSize = (auc && typeof auc.size === 'number') ? auc.size : 0;
  const closeSize = (close && typeof close.size === 'number') ? close.size : 0;
  const cover = hasRankValue(opt.minAucCover) ? Number(opt.minAucCover) : RANGE20_AUC_MIN_COVER;
  const useAuc = aucSize > 0 && aucSize >= Math.ceil(closeSize * cover);
  const src = useAuc ? auc : close;
  if (!src || typeof src.get !== 'function' || src.size === 0) return [];
  const minDays = hasRankValue(opt.minDays) ? Number(opt.minDays) : RANGE20_LEADER_MIN_DAYS;
  const limit = hasRankValue(opt.limit) ? Number(opt.limit) : RANGE20_LEADER_LIMIT;
  const rows = [];
  (opt.pool || []).forEach(function(t) {
    if (!t || !t.stock) return;
    const stock = String(t.stock).trim();
    const v = src.get(stock);
    if (!v || !hasRankValue(v.pct)) return;
    const days = Number(v.days) || 0;
    if (days < minDays) return;
    const code = normalizeStockCode(t.code);
    if (!isMainForSelection(code)) return;
    rows.push({ stock: stock, code: code, pct: Number(v.pct), days: days });
  });
  rows.sort(function(a, b) {
    if (b.pct !== a.pct) return b.pct - a.pct;
    if (b.days !== a.days) return b.days - a.days;
    return String(a.stock).localeCompare(String(b.stock), BOARD_RANK_TIE_LOCALE);
  });
  return rows.slice(0, limit);
}

/**
 * 【纯函数】当日展示集合 = 正式名单 ∪ 观察组 ∪ 龙头组(昨) ∪ 20日补位 ∪ 30日补位。
 * 按**注入登记器的真实认领顺序**去重（先到先得：正式 > 观察 > 龙头 > 20日补 > 30日补），
 * 每行带 src 标记来源。
 *
 * ⚠️ 顺序必须与 `row-groups/index.js#collectRowGroups` 的注入顺序（观察 → 龙头 → 20日补 → 30日补）
 *   逐字一致 —— 之前这里写成了「龙头 > 观察」「30日补 > 20日补」，与屏幕实际归属相反（§6 两把尺子）。
 *
 * @param {Object} o
 * @param {Array<{stock:string, code?:string, obsAutoAdded?:boolean}>} [o.formalRows]
 * @param {Array<{stock:string, code?:string}>} [o.obsRows]
 * @param {Array<{stock:string, code?:string}>} [o.dragonRows]
 * @param {Array<{stock:string, code?:string}>} [o.range20Leaders]
 * @param {Array<{stock:string, code?:string}>} [o.range30Leaders]
 * @returns {Array<{stock:string, code:string, src:string}>}
 */
export function mergeBoardDisplayRows(o) {
  const opt = o || {};
  const out = [];
  const seen = new Set();
  const add = function(list, src, isObsRow) {
    (list || []).forEach(function(r) {
      const row = (typeof r === 'string') ? { stock: r } : r;
      if (!row || !row.stock) return;
      const stock = String(row.stock).trim();
      if (!stock || seen.has(stock)) return;
      seen.add(stock);
      out.push({ stock: stock, code: normalizeStockCode(row.code), src: (isObsRow && row.obsAutoAdded === true) ? 'obs' : src });
    });
  };
  add(opt.formalRows, 'formal', true);
  add(opt.obsRows, 'obs', false);
  add(opt.dragonRows, 'dragon', false);
  add(opt.range20Leaders, 'range20', false);
  add(opt.range30Leaders, 'range30', false);
  return out;
}
