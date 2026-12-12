// new-cycle-counts.js — 第40 / 41 / 42 / 43 条「数量」计数口径的【唯一入口】（纯函数，零副作用，§6）
//
// ★★ [NEW-CYCLE-TOTAL-COUNT 2026-12-12 用户口径，逐字]
//   「我都是按照合计的来计算了，12月7日，最近多板源确实是77，但是合计的是93条啊……
//     你看那个合计的是怎么计算的，要用合计的，不是同花顺最近多板源数量。」
//   「就是有合计n行，同花顺最近多板n只，龙头组n只……那里有统计条的，我都是要求以那个合计的为准。」
//
//   口径（唯一）：
//     · 优先用【看板第一页「合计 N 行」】= 正式成员 + 自动补（龙头组 / 观察组 / 20日补位 / 30天补位）；
//       唯一实现 = `logic/auction/board-total-count.js#computeAuctionBoardTotal`，⛔ 本文件不重算。
//     · 合计判不出（该交易日行情未加载 / 名单为空）⇒ 退回【同花顺「最近多板」条数】
//       （`recent_multi_data.shuliang`，旧口径），并记进 `fallbackDates` 让上层留痕（§10 不许静默）。
//
//   🔴 为什么必须改：12-07 同花顺条数 77（< 80 ⇒ 旧口径判「窗口关闭」）、合计 93（≥ 80 ⇒ 其实还在窗口内）。
//     差的就是那 16 行「自动补」。用错口径 ⇒ 整天的方法论都换了（12-07 从第43条掉回规则①）。
//   ⚠️ 两个口径【不许混用】：「破百日识别」与「窗口是否关闭」必须同一把尺子，否则窗口起点与终点会打架。

/** 计数来源：看板合计行数（正式成员 + 自动补）—— 用户唯一认可的口径 */
export const COUNT_SOURCE_TOTAL = 'total';
/** 计数来源：同花顺「最近多板」条数（旧口径 / 合计判不出时的兜底） */
export const COUNT_SOURCE_SHULIANG = 'shuliang';

function _num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * 单日计数口径（**唯一实现**，全链共用）：合计优先，判不出才回落条数。
 *   · total > 0 才算「算出来了」——0 行既可能是真的空、也可能是行情没加载，§10 按判不出处理；
 *   · 🔴 回落是【降级】，不是换口径：来源会带 `source='shuliang'`，上层必须标注「已降级」（⛔ 不许静默）。
 *   · ⛔ 组合式 / 规则层一律调本函数，⛔ 不许各自再写一遍「合计 or 条数」的判断（那正是遗留问题的来源）。
 *
 * @param {string} date YYYY-MM-DD
 * @param {{totalOf:Function, shuliangOf:Function}} api
 * @returns {{v:number|null, source:string|null, degraded:boolean}}
 */
export function resolveCountFact(date, api) {
  const a = api || {};
  const totalOf = typeof a.totalOf === 'function' ? a.totalOf : function () { return null; };
  const shuliangOf = typeof a.shuliangOf === 'function' ? a.shuliangOf : function () { return null; };
  let total = null;
  try { total = _num(totalOf(date)); } catch (e) { total = null; }
  if (total !== null && total > 0) return { v: total, source: COUNT_SOURCE_TOTAL, degraded: false };
  const s = _num(shuliangOf(date));
  return { v: s, source: s === null ? null : COUNT_SOURCE_SHULIANG, degraded: s !== null };
}

/**
 * 建「交易日 → 数量」表（全表版，合计优先）。
 * 用途：历史复盘 / 单元测试 / 需要整条链的场景。
 * ⚠️ 会为表里每个交易日都尝试算一次合计（行情没加载的日期 early-return，成本可接受但不适合放进高频 computed）。
 *    高频路径请用下面的 `scanNewCycleCountsBackward`。
 *
 * @param {object} o
 * @param {Array<{date:string, shuliang?:any}>} o.rows 全量计数行（通常是 `recent_multi_data` 全表）
 * @param {(date:string)=>(number|null)} o.totalOf 某交易日「合计行数」；判不出返回 null（⛔ 不许返回 0 冒充）
 * @param {(date:string)=>boolean} [o.isTradingDay] 交易日判定（周末 / 节假日污染行必须剔除）
 * @returns {{counts: Map<string, number|null>, sources: Map<string, string|null>, fallbackDates: string[]}}
 */
export function buildNewCycleCounts(o) {
  const opts = o || {};
  const rows = Array.isArray(opts.rows) ? opts.rows : [];
  const totalOf = typeof opts.totalOf === 'function' ? opts.totalOf : function () { return null; };
  const isTradingDay = typeof opts.isTradingDay === 'function' ? opts.isTradingDay : function () { return true; };
  const byDate = new Map();
  rows.forEach(function (r) {
    const d = String((r && r.date) || '').trim();
    if (d) byDate.set(d, r);
  });
  const shuliangOf = function (d) {
    const r = byDate.get(d);
    return r ? r.shuliang : null;
  };

  const counts = new Map();
  const sources = new Map();
  const fallbackDates = [];

  rows.forEach(function (r) {
    const date = String((r && r.date) || '').trim();
    if (!date) return;
    try { if (!isTradingDay(date)) return; } catch (e) { return; }
    const got = resolveCountFact(date, { totalOf: totalOf, shuliangOf: shuliangOf });
    counts.set(date, got.v);
    sources.set(date, got.source);
    if (got.source === COUNT_SOURCE_SHULIANG) fallbackDates.push(date);
  });

  return { counts: counts, sources: sources, fallbackDates: fallbackDates };
}

/**
 * ★ 高频路径专用：从 `today` 沿交易日链【往回扫】，遇到「窗口必关的那一天」再补扫 2 天即停。
 *
 * 🔴 [PERF-NC-SCAN 2026-12-12 用户报障「打开历史日期很卡」] 旧实现的停止条件只在【当前交易日】成立：
 *   它要扫到「最近一次首日破百」才停；而历史日（3 月 / 11 月）根本不存在破百日，
 *   再加上「某日合计判不出（null）也写进 newerVal」把判定链当场作废
 *   ⇒ 一路回溯到 `getPreviousTradingDay` 的下限 2025-01-01。实测 2026-03-25 = 313 次、
 *     2026-11-13 = 58 次、全年合计 39413 次 `computeAuctionBoardTotal`（每次内部都跑一遍
 *     `collectRowGroups` = 整块看板最贵的组装配）⇒ 切一次日期卡十秒量级。
 *
 * 新停止条件（等价性已实证：239 个交易日逐日 phase + firstDay 0 差异，扫描次数 39413 → 829）：
 *   ① `got.v === null`（判不出）⇒ **不推进** `newerDate/newerVal`，让链继续（§10 判不出 ≠ 0）；
 *   ② 往回遇到第一个 `v < endBelow`（窗口关闭线 END_BELOW=80）的交易日 B ⇒ 再补扫 2 天即停。
 *      依据：窗口「延续」要求 [D+2, today] 全部 ≥ END_BELOW ⇒ B 不可能落在该区间
 *      ⇒ B ≤ D+1 ⇒ D ≥ B-1；而 D > 100 > END_BELOW ⇒ D ≠ B，D 只可能落在 {B-1, B}；
 *      要把「B-1 是不是破百日」判出来，必须再取 B-2 的计数 ⇒ 补扫 2 天覆盖全部可能。
 *      再往前不可能存在「窗口内」的破百日。
 *   ③ 硬上限 `maxDays`（默认 `NEW_CYCLE_SCAN_MAX_DAYS`=30）兜底，撞上就 `truncated=true` 留痕。
 *
 * 等价性：全表正向扫取 `lastCross` 的最后一个 = 回溯扫遇到的第一个，两者必然同一天（§6 一把尺子）。
 *
 * @param {object} o
 * @param {string} o.today 展示日 YYYY-MM-DD
 * @param {(date:string)=>(string|null)} o.prevOf 前一交易日（跳过周末 / 节假日）
 * @param {(date:string)=>(number|null)} o.totalOf 合计行数
 * @param {(date:string)=>any} o.shuliangOf 同花顺条数
 * @param {(date:string)=>boolean} [o.isTradingDay]
 * @param {number} o.todayMin 破百下限（= NEW_CYCLE_TODAY_MIN）
 * @param {number} o.prevBelow 破百前一日的上限（= NEW_CYCLE_PREV_BELOW）
 * @param {number} o.endBelow 窗口关闭线（= NEW_CYCLE_WINDOW_END_BELOW）；传 null/undefined ⇒ 不启用早停（只剩硬上限）
 * @param {number} [o.maxDays] 硬上限（默认 30）
 * @returns {{counts:Map, sources:Map, fallbackDates:string[], firstDay:string|null, crossed:boolean,
 *   scanned:number, belowDay:string|null, truncated:boolean, stopReason:string}}
 *   `firstDay` = 最近一次破百日（D）；`crossed=false` ⇒ 回溯链里没有破百（窗口未开启）；
 *   `scanned` = 实际回溯的交易日步数（性能回归用）；`truncated` = 撞到硬上限仍未判出。
 */
/** 回溯硬上限（安全阀）：正常路径 3 天内就早停，⛔ 永远不该走到这里 */
export const NEW_CYCLE_SCAN_MAX_DAYS = 30;

export function scanNewCycleCountsBackward(o) {
  const opts = o || {};
  const today = String(opts.today || '').trim();
  const prevOf = typeof opts.prevOf === 'function' ? opts.prevOf : function () { return null; };
  const totalOf = typeof opts.totalOf === 'function' ? opts.totalOf : function () { return null; };
  const shuliangOf = typeof opts.shuliangOf === 'function' ? opts.shuliangOf : function () { return null; };
  const isTradingDay = typeof opts.isTradingDay === 'function' ? opts.isTradingDay : function () { return true; };
  const maxDays = _num(opts.maxDays) !== null ? _num(opts.maxDays) : NEW_CYCLE_SCAN_MAX_DAYS;
  // ⚠️ 阈值从常量读（§6 不在本文件写 100 / 80 字面量）
  const TODAY_MIN = opts.todayMin;
  const PREV_BELOW = opts.prevBelow;
  // ★ [PERF-NC-SCAN 2026-12-12] 早停阈值 = 窗口关闭线（80）。⛔ 不许用 PREV_BELOW(100) 顶替（见下方证明）。
  const END_BELOW = _num(opts.endBelow);

  const counts = new Map();
  const sources = new Map();
  const fallbackDates = [];
  const res = {
    counts: counts, sources: sources, fallbackDates: fallbackDates,
    firstDay: null, crossed: false,
    scanned: 0, belowDay: null, truncated: false, stopReason: ''
  };
  if (!today) return res;

  let newerDate = null;   // 时间上更晚的那一天（用于判「新>100 且 旧<100」）
  let newerVal = null;
  let belowSeen = 0;      // 0=未遇早停线；1=本日即 B；2/3=补扫 B-1 / B-2
  let finished = false;
  let d = today;
  let guard = 0;
  while (d && guard < maxDays) {
    guard++;
    let trading = true;
    try { trading = !!isTradingDay(d); } catch (e) { trading = true; }
    if (trading) {
      const got = resolveCountFact(d, { totalOf: totalOf, shuliangOf: shuliangOf });
      counts.set(d, got.v);
      sources.set(d, got.source);
      if (got.source === COUNT_SOURCE_SHULIANG) fallbackDates.push(d);
      // 破百判定：当天 > 100 且 前一交易日 < 100（严格；100 不算）
      if (newerDate !== null && newerVal !== null && got.v !== null &&
          newerVal > TODAY_MIN && got.v < PREV_BELOW) {
        res.firstDay = newerDate;
        res.crossed = true;
        res.stopReason = 'crossed';
        finished = true;
        break;
      }
      // 🔴 [PERF-NC-SCAN 2026-12-12] 只有【有值】才推进「更晚的一天」。
      //   旧实现把 null（该日行情未加载 / 名单为空）也写进 newerVal ⇒ 判定链当场作废
      //   ⇒ 一路扫到 2025-01-01，历史日必然满额扫描（3-25 实测 313 次）。
      //   §10：判不出 ≠ 0，不许让一天读不到就把整条链废掉。
      if (got.v !== null) { newerDate = d; newerVal = got.v; }

      // ★ 早停（等价性已证）：窗口「延续」要求 [D+2, today] 全部 ≥ END_BELOW。
      //   设 B = 往回遇到的第一个「< END_BELOW」的交易日 ⇒ B 不可能落在 [D+2, today]
      //   ⇒ B ≤ D+1 ⇒ D ≥ B-1；又 D > 100 > END_BELOW ⇒ D ≠ B ⇒ D ≥ B+1 …… 但 D+1 也可为 B，
      //   所以 D 只可能落在 {B-1, B}，要把「B-1 是不是破百日」判出来必须再取 B-2 的计数。
      //   ⇒ 扫到 B 后再补扫 2 天即可覆盖全部可能的 D，再往前不可能有「窗口内」的破百日。
      if (belowSeen > 0) {
        belowSeen++;
        if (belowSeen > 2) { res.stopReason = 'below-window'; finished = true; break; }
      } else if (END_BELOW !== null && got.v !== null && got.v < END_BELOW) {
        res.belowDay = d;
        belowSeen = 1;
      }
    }
    let p = null;
    try { p = prevOf(d); } catch (e) { p = null; }
    const pd = String(p || '').trim();
    if (!pd || pd >= d) { res.stopReason = res.stopReason || 'chain-end'; finished = true; break; }   // 链断 / 不前进 ⇒ 停（⛔ 死循环）
    d = pd;
  }
  res.scanned = guard;
  // 安全阀触发：没得出结论就撞到上限 ⇒ 如实留痕（§10 不许静默）
  res.truncated = !finished;
  if (res.truncated && !res.stopReason) res.stopReason = 'max-days';
  return res;
}

/** 某日的计数来源（用于说明区 / 日志；缺 → null） */
export function countSourceOf(bundle, date) {
  const d = String(date || '').trim();
  if (!bundle || !(bundle.sources instanceof Map) || !d) return null;
  return bundle.sources.has(d) ? bundle.sources.get(d) : null;
}

/**
 * 计数口径的【唯一措辞来源】（说明区 / 行内说明都从这里取，⛔ 各层各写一套）。
 *   · 合计口径 ⇒ 「合计 93 行」（用户在看板顶部看到的就是这个数）
 *   · 兜底条数 ⇒ 如实写「同花顺最近多板 77 只」并注明已降级（§10 判不出 ≠ 静默换口径）
 */
export function countSourceText(source, n) {
  const v = (n === null || n === undefined || n === '') ? '—' : n;
  if (source === COUNT_SOURCE_TOTAL) return '合计 ' + v + ' 行';
  if (source === COUNT_SOURCE_SHULIANG) return '同花顺最近多板 ' + v + ' 只（合计未就绪 ⇒ 已降级）';
  return '数量 ' + v;
}
