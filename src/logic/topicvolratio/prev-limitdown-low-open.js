// prev-limitdown-low-open.js — 第四十四条【前两个交易日里有收盘跌停 + 今天竞价 ≤ −8% ⇒ 不买】
// 的唯一判定实现（Logic 层 §15 纯函数，无副作用、0 网络请求）。
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 用户口径（2026-12-08，逐字）：
//   「1.「竞价就接近跌停」是最稳定的排除信号：横店影视（-10.01）、一鸣食品（-9.96）、
//     国芳集团（-10.01）、新华传媒（-10.03）、海洋王（-9.28）这 5 条 D 日竞价 ≤ -9%，
//     D 日全部亏损，其中 3 条在灰化不买里已被系统挡掉，说明「抱团不成立·竞价跌停」这条
//     灰化规则本身有效。……所以新增下规则 D 日竞价 ≤ -8%，要灰化，相当于再加一层防护规则。
//     像11月3日的海洋王不是竞价跌停，它差点竞价跌停，只是它题材量比不达标所以灰化，
//     所以阈值设置成 D 竞价 ≤ -8%」
//   「注意这个新规是基于我们现在讨论的前面两天有跌停情况，不是每种情况都适合，
//     不要一棒子都打死。」「其它规则不变。」
//
// ⇒ 触发（两个条件同时成立，缺一不可）：
//   ① 该票在 D-1 **或** D-2（前两个交易日，任一）【收盘跌停】；
//   ② 今天（D）9:25 **竞价涨幅 ≤ −8.00%**。
// ⇒ 动作：这一行【灰化 + 不买】（票照常列出、⛔ 不删、⛔ 不替补、⛔ 不顺延），不计入「选股 N 只」。
//
// ⚠️ 为什么阈值取 −8% 而不是「竞价跌停」：11-03 海洋王竞价 −9.28% 只是「差点跌停」，
//   旧口径（必须要打满 −10% 的竞价跌停）抓不到它；那次是碰巧被「题材量比不达标」灰掉的。
//   ⇒ 前面已经跌停过、今天又 ≤ −8% ⇒ 抛压还在延续、没有任何企稳迹象，当天买基本吃面。
//
// ⚠️ 跌停判据【不在这里写阈值】：一律走 `limit-up.js#getCloseLimitState`
//   （主板 10% / ST 5% / 创业板·科创板 20% / 北交所 30%，容差 0.15）——
//   与「涨跌停」看板、连板天梯同一把尺子（§6）。⛔ 不许在别处再写 −9.9 / −10 之类的字面量。
//
// §10：任意一天读不到涨幅 ⇒ 那一天「判不出」，⛔ 绝不猜成「没跌停」；
//   两天都判不出 ⇒ 本条不施加限制，但调用方必须把「判不出」写进说明（⛔ 不许静默当安全）。

import { getCloseLimitState } from '../auction/limit-up.js';

/** 规则编号（与规则手册逐字一致） */
export const PREV_LIMITDOWN_LOW_OPEN_RULE_NO = '四十四';

/**
 * 今天竞价涨幅的硬阈值（%）：≤ 这个数才触发（含等于，用户口径「≤ -8%」）。
 * ⛔ 改这个数 = 改规则正文，必须同步 `tvrb-rules-lines.js` 第四十四条。
 */
export const PREV_LIMITDOWN_LOW_OPEN_MAX = -8;

/** 阈值的展示文本（由上面的数字派生，⛔ 手写第二份字符串必然分叉） */
export const PREV_LIMITDOWN_LOW_OPEN_MAX_TEXT =
  (PREV_LIMITDOWN_LOW_OPEN_MAX > 0 ? '+' : '') + PREV_LIMITDOWN_LOW_OPEN_MAX.toFixed(2) + '%';

/** 判定状态（只有这五种，别的写法不允许） */
export const PREV_LD_STATUS_HIT = 'hit';                       // 命中
export const PREV_LD_STATUS_NO_LIMITDOWN = 'no-limitdown';      // 前两天都没跌停 ⇒ 不关本条的事
export const PREV_LD_STATUS_PREV_UNKNOWN = 'prev-unknown';      // 前两天的收盘涨幅判不出
export const PREV_LD_STATUS_AUC_NOT_LOW = 'auction-not-low';    // 今天竞价不够低
export const PREV_LD_STATUS_AUC_UNKNOWN = 'auction-unknown';    // 今天竞价涨幅判不出

/** 数值化：空 / 非数 ⇒ null（⛔ 不返回 0） */
function _num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace('%', '').replace(/\+/g, '').trim());
  return isFinite(n) ? n : null;
}

/** 百分比展示（正数补 +、两位小数；缺数据 ⇒ ''，§10 不画成 0.00%） */
function _pctText(v) {
  const n = _num(v);
  if (n === null) return '';
  return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
}

/**
 * 判定一只票是否命中第四十四条。
 *
 * @param {{name?:string, code?:string, aucPct?:number|string|null,
 *          d1Date?:string, d1Pct?:number|string|null,
 *          d2Date?:string, d2Pct?:number|string|null}} facts
 *        `d1Pct` / `d2Pct` = 前两个交易日的【收盘】涨幅（D-1 / D-2）；`aucPct` = 今天 9:25 竞价涨幅。
 *        §10：任一项缺失传 null（⛔ 不要传 0 顶替）。
 * @returns {{hit:boolean, status:string, downDays:Array<{date:string, pct:number}>,
 *            aucPct:number|null, unknownPrev:boolean, unknownAuc:boolean}}
 */
export function judgePrevLimitDownLowOpen(facts) {
  const f = facts || {};
  const name = String(f.name || '').trim();
  const code = String(f.code || '').trim();

  const days = [
    { date: String(f.d1Date || '').trim(), pct: _num(f.d1Pct) },
    { date: String(f.d2Date || '').trim(), pct: _num(f.d2Pct) }
  ];
  const downDays = [];
  let unknownPrev = 0;
  days.forEach(function (d) {
    if (d.pct === null) { unknownPrev++; return; }
    if (getCloseLimitState(d.pct, code, name) === 'down') downDays.push({ date: d.date, pct: d.pct });
  });

  const aucPct = _num(f.aucPct);
  const res = {
    hit: false,
    status: PREV_LD_STATUS_NO_LIMITDOWN,
    downDays: downDays,
    aucPct: aucPct,
    unknownPrev: unknownPrev > 0,
    unknownAuc: aucPct === null
  };

  // ① 先看「前两个交易日有没有跌停」——这是本条的前提；没证据 ⇒ 本条不管
  if (downDays.length === 0) {
    res.status = (unknownPrev > 0) ? PREV_LD_STATUS_PREV_UNKNOWN : PREV_LD_STATUS_NO_LIMITDOWN;
    return res;
  }
  // ② 再判今天竞价（§10：判不出 ⇒ 不施加限制）
  if (aucPct === null) { res.status = PREV_LD_STATUS_AUC_UNKNOWN; return res; }
  if (!(aucPct <= PREV_LIMITDOWN_LOW_OPEN_MAX)) { res.status = PREV_LD_STATUS_AUC_NOT_LOW; return res; }

  res.hit = true;
  res.status = PREV_LD_STATUS_HIT;
  return res;
}

/**
 * 命中行的【行内说明】（买点侧与卖点侧同源，铁律 4）。一句话讲清：
 * 哪天收盘跌停 / 今天竞价多少 / 为什么这种票不能买 / 票为什么还在屏幕上。
 *
 * @param {{name?:string, aucPct?:number|string|null,
 *          d1Date?:string, d1Pct?:number|string|null,
 *          d2Date?:string, d2Pct?:number|string|null}} facts
 * @param {ReturnType<typeof judgePrevLimitDownLowOpen>} judged
 * @returns {string}
 */
export function prevLimitDownLowOpenNote(facts, judged) {
  const j = judged || judgePrevLimitDownLowOpen(facts);
  const lead = '【第' + PREV_LIMITDOWN_LOW_OPEN_RULE_NO + '条 · 前两日跌停 · 竞价再低开不买】';
  const downText = (j.downDays || []).map(function (d) {
    return (d.date ? d.date + ' ' : '') + '收盘 ' + _pctText(d.pct) + '（跌停）';
  }).join('、');
  return lead + downText + '；今天 9:25 竞价 ' + (_pctText(j.aucPct) || '—') +
    ' ≤ ' + PREV_LIMITDOWN_LOW_OPEN_MAX_TEXT +
    ' ⇒ 前天/昨天已经被摁到跌停，今天开盘又大幅低开，说明抛压还在延续、没有任何企稳迹象，' +
    '这种票当天买入基本要吃面 ⇒ 今天【不买】。' +
    '⚠️ 股票仍【照常列出】（灰化显示）供你核对，只是今天不给买点；⛔ 不替补、⛔ 不顺延其它票。' +
    '⚠️ 跌停判据与「涨跌停」看板同一实现（主板 10% / ST 5% / 创业板·科创板 20% / 北交所 30%，容差 0.15）；' +
    '收盘涨幅或竞价涨幅读不到时【判不出 ⇒ 不施加限制】（不是「已确认安全」）。';
}

/**
 * 卖点侧说明（铁律 4：买点侧说【今天不买】，卖点侧绝不能还标【持有】）。
 * 只补一句话：这只票今天在买点侧被第四十四条灰掉了，所以卖点侧不按「今天又进买点 ⇒ 持有」处理。
 *
 * @param {ReturnType<typeof judgePrevLimitDownLowOpen>} judged
 * @returns {string}
 */
export function prevLimitDownLowOpenSellNote(judged) {
  const j = judged || {};
  const downText = (j.downDays || []).map(function (d) {
    return (d.date ? d.date + ' ' : '') + '收盘 ' + _pctText(d.pct);
  }).join('、');
  return '【第' + PREV_LIMITDOWN_LOW_OPEN_RULE_NO + '条 · 前两日跌停 · 竞价再低开不买】' +
    '这只票' + (downText ? '（' + downText + '）' : '') + '前两个交易日里收盘跌停过，今天 9:25 竞价 ' +
    (_pctText(j.aucPct) || '—') + ' ≤ ' + PREV_LIMITDOWN_LOW_OPEN_MAX_TEXT +
    ' ⇒ 买点侧今天【不买】，所以卖点侧不按「今天又进买点 ⇒ 持有」处理：' +
    '按上面的卖出动作执行（它今天连开盘都不该接）。';
}
