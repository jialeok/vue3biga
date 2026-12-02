// new-cycle-first100.js — 第四十条【首日破百 · 新周期】的唯一判定实现（Logic 层，纯函数）
//
// ★★ [NEW-CYCLE 2026-12-02 用户口径，逐字] ★★
//   「判断它是不是首次股票数量过百……前两天股票数量少于80，然后当天数量过百。
//     相当于是首次过百。就像11月30日那次，前面两天数量都少于80只，单天数量超过100，
//     这叫股票数量首次过百。」
//   「按照题材数量选票，先选出数量最多的题材，再从这这个题材中选2只股票」
//   「从上面这个题材中选出二板或者三板的非一字涨停的票各一只……10日涨幅较高的（竞价口径），
//     非一字涨停的。排名靠前的，各选一只就可以」
//   「没有二板或者三板就是当天不出票」「是顺延……同板数的非一字」
//
// 触发（三条同时满足）：
//   ① 前二交易日计数 < 80；
//   ② 前一交易日计数 < 80（严格：正好 80 不算）；
//   ③ 当天计数 > 100（严格：正好 100 不算）。
//   ⇒ 自然只会在【首次过百】那一天成立，不需要额外记「有没有过百过」。
//
// 选票（在数量最多的题材成员里）：
//   · 只主板；
//   · 排除竞价一字（一字买不进）；
//   · ★★ 板数 = 【昨天收盘口径的连板标签】（与题材 toggle 上标的「首板 / 二板 / 三板」同源）：
//       昨天二板（T-1 收盘 2 连板）⇒ 二板档；昨天三板（T-1 收盘 3 连板）⇒ 三板档。
//     ⛔ 不是「今天收盘后的板数」，也⛔ 不是「昨天首板 → 今天二板」的换算。
//     ★ 用户 2026-12-02 纠正原话：「我都是按照昨天的收盘口径找连板……就是昨天的二板或者三板，
//       不是当天11月30日的收盘口径。宏达高科……这个是当天的收盘口径……昨天的收盘口径宏达高科不是
//       三板吗？中电鑫龙不是二板吗？……我都说在题材 toggle 那里，人家都标的很清楚了，
//       就是标签上标有二板，三板趋势，首板等，是按昨天收盘口径标的。」
//       例（11-30 选票）：中电鑫龙 = 昨天二板 ⇒ 二板档；宏达高科 = 昨天三板 ⇒ 三板档。
//   · ★★ [2026-12-03 用户纠正] 二板 + 三板【合并成同一个候选池】，统一按
//     10 日涨幅【选票当天的 9:26 竞价口径】降序，取前 2 只：
//       可能两只都是二板、两只都是三板，或一只二板一只三板（11-30 = 各一只）。
//     ⛔ 不是「二板取 1 只 + 三板取 1 只」；⛔ 不是按板数分档各取第 1。
//     用户原话：「在二板和三板范围，看谁竞价口径的10日涨幅高，就选哪一只，或许两只都是二板
//       或许两只都是三板，或许各有一只，像11月30日的。非一字的主板，是这个计算逻辑。」
//   · 合并池不足 2 只 ⇒ 当天不出票（选不满两只就不出）。
//
// ⛔ 本模块不取数、不写文案（取数在组合式，文案在 tvrb-blocks.js）。
// ⛔ 阈值只读常量（§6），不在这里写 80 / 100 字面量。

import { NEW_CYCLE_PREV_MAX, NEW_CYCLE_TODAY_MIN } from './tvrb-constants.js';

/** 数字化（只接受有限数；'—' / null / '' ⇒ null） */
function _num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

/**
 * 判定今天是不是「首次破百」节点。
 *
 * @param {{todayCount:*, prevCount:*, prev2Count:*}} o 三个交易日的「最近多板」数量
 * @returns {{ok:boolean, hit:boolean, today:number|null, prev:number|null, prev2:number|null, note:string}}
 *   ok=false ⇒ 判不出（任一计数缺失）；hit=true 才接管买点侧。
 */
export function judgeNewCycleTrigger(o) {
  const x = o || {};
  const today = _num(x.todayCount);
  const prev = _num(x.prevCount);
  const prev2 = _num(x.prev2Count);
  const out = { ok: false, hit: false, today: today, prev: prev, prev2: prev2, note: '' };
  if (today === null || prev === null || prev2 === null) {
    out.note = '最近多板三日计数不完整（' +
      (prev2 === null ? '前二交易日—' : prev2) + ' / ' +
      (prev === null ? '前一交易日—' : prev) + ' / ' +
      (today === null ? '当天—' : today) +
      '）⇒ 第四十条判不出，本条本次不施加限制。';
    return out;
  }
  out.ok = true;
  out.hit = (prev2 < NEW_CYCLE_PREV_MAX) && (prev < NEW_CYCLE_PREV_MAX) && (today > NEW_CYCLE_TODAY_MIN);
  return out;
}

/**
 * 从「数量最多的题材」成员里选 2 只：昨天二板 + 昨天三板【合并成同一候选池】，
 * 按 10 日涨幅降序取前 2（同板 / 混板均可）。
 *
 * @param {object} o
 * @param {Array<object>} o.members 题材成员（含 name / code / isYizi / pct）
 * @param {(name:string)=>number|null} o.streakOf 昨天收盘连板数（2 = 昨天二板，3 = 昨天三板…）
 * @param {(name:string, member:object)=>{pct:number|null, basis:string}} o.pctOf
 *        10 日涨幅；basis = 'auction'（9:26 竞价口径）/ 'close'（收盘口径，退路）
 * @param {(code:string, name:string)=>boolean} [o.mainBoardOf] 主板判据（缺省 ⇒ 全部视为主板）
 * @returns {{picks:Array<object>, note:string, missing:string[], pools:{all:Array<object>}}}
 *   每只 = `{name, code, board, streak, pct, basis, rank, poolSize}`；缺 2 只时给出 missing。
 */
/**
 * 第四十一条【首日破百次日 · 全场空仓】判据（2026-12-03 用户口径）。
 *
 * 「首日破百」= T-1：prev(T-1) > 100，且其前两日 prev2(T-2) < 80、prev3(T-3) < 80
 *   （与第四十条同一份计数、同一条严格比较：80 / 100 不算）。
 * 「次日」= 今天 T（不要求今天数量满足什么；今天就是破百后的第一个交易日）。
 *
 * ⚠️ 与第四十条互斥：40 = 破百【当天】；41 = 破百【次日】。
 * ⚠️ 判不出（prev / prev2 / prev3 任一缺失）⇒ ok:false，⛔ 不许当成「不空仓」定稿存档。
 *
 * @param {{todayCount?:number|null, prevCount?:number|null, prev2Count?:number|null, prev3Count?:number|null}} counts
 * @returns {{ok:boolean, hit:boolean, today:number|null, prev:number|null, prev2:number|null, prev3:number|null, note:string}}
 */
export function judgeAfterFirst100(counts) {
  const c = counts || {};
  const today = _num(c.todayCount);
  const prev = _num(c.prevCount);
  const prev2 = _num(c.prev2Count);
  const prev3 = _num(c.prev3Count);
  const missing = [];
  if (prev === null) missing.push('前一交易日');
  if (prev2 === null) missing.push('前二交易日');
  if (prev3 === null) missing.push('前三交易日');
  if (missing.length > 0) {
    return {
      ok: false, hit: false, today: today, prev: prev, prev2: prev2, prev3: prev3,
      note: '「最近多板」三日计数不完整（' + missing.join(' / ') + ' 缺失）⇒ 第四十一条判不出。'
    };
  }
  const hit = prev3 < 80 && prev2 < 80 && prev > 100;
  return {
    ok: true, hit: hit, today: today, prev: prev, prev2: prev2, prev3: prev3,
    note: hit
      ? ('前一交易日 ' + prev + ' 只（首次 > 100；其前两日 ' + prev2 + ' / ' + prev3 + ' 都 < 80）⇒ 今天是首日破百次日。')
      : ''
  };
}

export function pickNewCycleStocks(o) {
  const x = o || {};
  const members = Array.isArray(x.members) ? x.members : [];
  const streakOf = (typeof x.streakOf === 'function') ? x.streakOf : function () { return null; };
  const pctOf = (typeof x.pctOf === 'function')
    ? x.pctOf
    : function (name, m) { return { pct: _num(m && m.pct), basis: 'close' }; };
  const mainBoardOf = (typeof x.mainBoardOf === 'function') ? x.mainBoardOf : function () { return true; };

  // ★★ [NEW-CYCLE-MERGED 2026-12-03 用户纠正口径] 🔴 原文：
  //   「在二板和三板范围，看谁竞价口径的 10日涨幅高，就选哪一只……或许两只都是二板
  //     或许两只都是三板，或许各有一只，像 11月30日的。非一字的主板，是这个计算逻辑。」
  //   ⇒ ⛔ 不是「二板取 1 只 + 三板取 1 只」；而是【二板 + 三板合并成同一个候选池】，
  //     统一按 10日涨幅降序，取前 2 只（同板 / 混板都允许）。
  const pool = [];
  members.forEach(function (m) {
    const name = String((m && m.name) || '').trim();
    if (!name) return;
    if (m.isYizi === true) return;                       // 竞价一字买不进 ⇒ 不进池
    const code = String(m.code || '').trim();
    if (!mainBoardOf(code, name)) return;                // 只主板
    const st = _num(streakOf(name));
    if (st === null) return;                             // 判不出连板 ⇒ 不猜
    if (st !== 2 && st !== 3) return;                    // 只要【昨天二板】/【昨天三板】（题材 toggle 标签口径）
    const p = pctOf(name, m) || {};
    const pct = _num(p.pct);
    if (pct === null) return;                            // 10 日涨幅缺失 ⇒ 排序无依据，不选
    pool.push({
      name: name,
      code: code,
      board: st,                                         // ★ 昨天收盘标签：2 = 二板，3 = 三板
      streak: st,
      pct: pct,
      basis: String(p.basis || 'close')
    });
  });

  const byPctDesc = function (a, b) {
    if (b.pct !== a.pct) return b.pct - a.pct;
    return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
  };
  pool.sort(byPctDesc);

  // ★★ [NEW-CYCLE-CALC 2026-12-03 用户要求] 说明里要能【对照计算过程】：
  //   候选池 + 名次一并带出，tvrb-blocks 据此写「合并池 N 只、10日涨幅第 R 名」；
  //   ⛔ 不是另算一份排序（同一份 pool）。
  pool.forEach(function(r, i) { r.rank = i + 1; r.poolSize = pool.length; });

  const picks = pool.slice(0, 2).map(function(r) { return r; });
  const missing = [];
  if (picks.length < 1) missing.push('第 1 只');
  if (picks.length < 2) missing.push('第 2 只');
  let note = '';
  if (missing.length > 0) {
    note = '数量最多的题材里「昨天二板 + 昨天三板」合并候选只有 ' + pool.length +
      ' 只合格（只主板 / 非竞价一字 / 10日涨幅可判）⇒ 选不满 2 只，第四十条当天不出票。';
  }
  return {
    picks: picks,
    note: note,
    missing: missing,
    // 供说明区展示「为什么是这两只」：合并池已按 10日涨幅降序、并带 rank / poolSize
    pools: { all: pool }
  };
}
