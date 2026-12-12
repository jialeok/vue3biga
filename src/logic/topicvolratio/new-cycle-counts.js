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
 * ★ 高频路径专用：从 `today` 沿交易日链【往回扫】，扫到「最近一次首日破百」的【前一交易日】即停。
 *
 * 为什么不需要全表：`resolveNewCyclePhase` 只关心「最近一次破百 D」→ D 之前的数据一律不参与判定
 *   （`lastCross` 取最后一个；窗口关闭判定只看 D+2..today）。
 *   ⇒ 回溯到 D 就够，且天然就是 O(窗口长度) 次合计计算，不会每切一次日期就把几百天全算一遍。
 *
 * 等价性：全表正向扫取 `lastCross` 的最后一个 = 回溯扫遇到的第一个，两者必然同一天（§6 一把尺子）。
 *
 * @param {object} o
 * @param {string} o.today 展示日 YYYY-MM-DD
 * @param {(date:string)=>(string|null)} o.prevOf 前一交易日（跳过周末 / 节假日）
 * @param {(date:string)=>(number|null)} o.totalOf 合计行数
 * @param {(date:string)=>any} o.shuliangOf 同花顺条数
 * @param {(date:string)=>boolean} [o.isTradingDay]
 * @param {number} [o.maxDays] 安全阀（默认 600，正常永远走不到）
 * @returns {{counts:Map, sources:Map, fallbackDates:string[], firstDay:string|null, crossed:boolean}}
 *   `firstDay` = 最近一次破百日（D）；`crossed=false` ⇒ 回溯链里没有破百（窗口未开启）。
 */
export function scanNewCycleCountsBackward(o) {
  const opts = o || {};
  const today = String(opts.today || '').trim();
  const prevOf = typeof opts.prevOf === 'function' ? opts.prevOf : function () { return null; };
  const totalOf = typeof opts.totalOf === 'function' ? opts.totalOf : function () { return null; };
  const shuliangOf = typeof opts.shuliangOf === 'function' ? opts.shuliangOf : function () { return null; };
  const isTradingDay = typeof opts.isTradingDay === 'function' ? opts.isTradingDay : function () { return true; };
  const maxDays = _num(opts.maxDays) !== null ? _num(opts.maxDays) : 600;
  // ⚠️ 阈值从常量读（§6 不在本文件写 100 / 80 字面量）
  const TODAY_MIN = opts.todayMin;
  const PREV_BELOW = opts.prevBelow;

  const counts = new Map();
  const sources = new Map();
  const fallbackDates = [];
  const res = { counts: counts, sources: sources, fallbackDates: fallbackDates, firstDay: null, crossed: false };
  if (!today) return res;

  let newerDate = null;   // 时间上更晚的那一天（用于判「新>100 且 旧<100」）
  let newerVal = null;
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
        break;
      }
      newerDate = d;
      newerVal = got.v;
    }
    let p = null;
    try { p = prevOf(d); } catch (e) { p = null; }
    const pd = String(p || '').trim();
    if (!pd || pd >= d) break;   // 链断 / 不前进 ⇒ 停（⛔ 死循环）
    d = pd;
  }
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
