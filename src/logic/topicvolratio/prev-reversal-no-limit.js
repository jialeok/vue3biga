// prev-reversal-no-limit.js — 第四十五条【前两日跌停 + 跌停前后出现「水下反包但没封板」⇒ 抢购高潮、不买】的唯一判定实现
// （Logic 层 §15 纯函数：0 副作用、0 网络请求、0 抓取额度）。
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 用户口径（2026-12-09，逐字）：
//   「大反包意思是3月17日竞价涨幅-5.7%，收盘4.9%，就是盘中从水上一路上涨，反包了3月16日的K线，
//     最高点超过了那根k线，这叫大反包。一般大反包后+出现跌停，就是走弱迹象，这叫抢购高潮了。
//     抢购高潮后，应该空仓的。」
//   「问题是京能电力和艾艾精工反包能涨停，金牛化工和一鸣食品反包却不能涨停。……
//     也就是说，不用振幅来约束，就看它反包是否涨停。就可以对准了。」
//   「卖点侧也要作用下，这样并写上理由打上标签」。
//
// ⇒ 触发（三个条件同时成立，缺一不可）：
//   ① 该票在 D-1 **或** D-2（前两个交易日，任一）【收盘跌停】（判据 = `limit-up.js#getCloseLimitState`）；
//   ② 在这三个交易日（D-1 / D-2 / D-3）里，存在一个【反包日】R：
//        竞价涨幅 < −5.00%（水下开盘）且 收盘涨幅 > 0（收红、反包昨收）；
//   ③ 该反包日 R **没有封涨停**（收盘涨幅不是涨停，即 `getCloseLimitState(closePct) !== 'up'`）。
// ⇒ 动作（买点侧）：这一行【灰化 + 不买】，剔出 buyNames，不计入「选股 N 只」。
//   动作（卖点侧，铁律 4）：这一行标【抢购高潮 · 走弱卖】并写明同一套理由。
//
// ⚠️ 为什么「不封板」才是弱信号（2026-12-09 用 4 个真实案例校准，逐字对得上）：
//     京能电力 05-21 竞 −5.64% → 收 +10.18%【封板】⇒ 次日买入后 D+1 +9.98%
//     艾艾精工 07-22 竞 −6.58% → 收 +10.03%【封板】⇒ 次日买入后 D+1 +10.02%
//     金牛化工 03-17 竞 −5.71% → 收 +4.89%【没封板】⇒ 次日跌停 −10%，D+1 −9.98%
//     一鸣食品 08-20 竞 −9.99% → 收 +0.86%【没封板】⇒ 次日跌停，D+1 −9.98%
//   ⇒ 反包也能拉到涨停 = 承接还在（次日低开常是机会）；反包拉不上去 = 抢购高潮、出货，
//     之后又跌停 ⇒ 明确走弱。
//
// ⚠️ 全量回放（现有跌停池 983 个事件）：跌停前一日「水下开 < −5% 且收红」24 例，其中封板仅 1 例；
//   未封板的 23 例，跌停后第一天均收 **−5.65%**、仅 13% 上涨、48% 继续跌停 ⇒ 形态本身极弱。
//
// ⚠️ 「封板」判据【不在这里写阈值】：一律走 `getCloseLimitState`（主板 10% / ST 5% /
//   创业板·科创板 20% / 北交所 30%，容差 0.15）。⛔ 不许用「涨幅 ≥ 9.8」这种字面量（京能 05-21
//   库内涨幅 9.95% 也是封板，用字面量会漏判）。
//
// §10：三个交易日里任一天的竞价 / 收盘涨幅读不到 ⇒ 那天「判不出」，⛔ 绝不猜成「没反包」；
//   三天全判不出 ⇒ 本条不施加限制，但调用方必须把「判不出」写进说明。

import { getCloseLimitState } from '../auction/limit-up.js';

/** 规则编号（与规则手册逐字一致） */
export const PREV_REVERSAL_RULE_NO = '四十五';

/**
 * 反包日的竞价涨幅门槛（%）：严格小于它才算「水下开盘」。
 * ⛔ 改这个数 = 改规则正文，必须同步 `tvrb-rules-lines.js` 第四十五条。
 * ⚠️ 2026-12-09 用户定的 −5%（原先试过 −6%，会把金牛 03-17 的 −5.71% 漏掉，故放宽到 −5）。
 */
export const PREV_REVERSAL_OPEN_MAX = -5;

/** 阈值的展示文本（由上面的数字派生，⛔ 不手写第二份字符串） */
export const PREV_REVERSAL_OPEN_MAX_TEXT = PREV_REVERSAL_OPEN_MAX.toFixed(2) + '%';

/** 判定状态（只有这六种） */
export const PREV_REV_STATUS_HIT = 'hit';                        // 命中
export const PREV_REV_STATUS_NO_LIMITDOWN = 'no-limitdown';      // 前两日没跌停 ⇒ 不关本条的事
export const PREV_REV_STATUS_PREV_UNKNOWN = 'prev-unknown';      // 前两日收盘涨幅判不出
export const PREV_REV_STATUS_NO_REVERSAL = 'no-reversal';        // 三天里没出现「水下开 + 收红」
export const PREV_REV_STATUS_REV_UNKNOWN = 'reversal-unknown';   // 三天里的竞价/收盘涨幅判不出
export const PREV_REV_STATUS_REV_LIMITUP = 'reversal-limitup';   // 反包日封了涨停 ⇒ 强势，不拦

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
 * 判定一只票是否命中第四十五条。
 *
 * @param {{name?:string, code?:string,
 *          d1Date?:string, d1Pct?:number|string|null,
 *          d2Date?:string, d2Pct?:number|string|null,
 *          revs?:Array<{date:string, aucPct:number|string|null, closePct:number|string|null}>}} facts
 *        `d1Pct` / `d2Pct` = 前两个交易日的【收盘】涨幅；
 *        `revs` = D-1 / D-2 / D-3 三个交易日的 {竞价涨幅, 收盘涨幅}。
 *        §10：任一项缺失传 null（⛔ 不要传 0 顶替）。
 * @returns {{hit:boolean, status:string, downDays:Array<{date:string,pct:number}>,
 *            revDay:({date:string, aucPct:number, closePct:number}|null),
 *            limitUpRevDays:Array<object>, unknownDown:boolean, unknownRev:boolean}}
 */
export function judgePrevReversalNoLimit(facts) {
  const f = facts || {};
  const name = String(f.name || '').trim();
  const code = String(f.code || '').trim();

  const downDays = [];
  let unknownDown = 0;
  [
    { date: String(f.d1Date || '').trim(), pct: _num(f.d1Pct) },
    { date: String(f.d2Date || '').trim(), pct: _num(f.d2Pct) }
  ].forEach(function (d) {
    if (d.pct === null) { unknownDown++; return; }
    if (getCloseLimitState(d.pct, code, name) === 'down') downDays.push({ date: d.date, pct: d.pct });
  });

  const revs = Array.isArray(f.revs) ? f.revs : [];
  const known = [];
  let unknownRev = 0;
  revs.forEach(function (r) {
    const auc = _num(r && r.aucPct);
    const cls = _num(r && r.closePct);
    if (auc === null || cls === null) { unknownRev++; return; }
    known.push({ date: String((r && r.date) || '').trim(), aucPct: auc, closePct: cls });
  });

  const res = {
    hit: false,
    status: PREV_REV_STATUS_NO_LIMITDOWN,
    downDays: downDays,
    revDay: null,
    limitUpRevDays: [],
    unknownDown: unknownDown > 0,
    unknownRev: unknownRev > 0
  };

  // ① 前提：前两个交易日里有没有收盘跌停
  if (downDays.length === 0) {
    res.status = unknownDown > 0 ? PREV_REV_STATUS_PREV_UNKNOWN : PREV_REV_STATUS_NO_LIMITDOWN;
    return res;
  }

  // ② 反包日：水下开盘（< −5%）且收红（> 0）
  const reversal = known.filter(function (r) {
    return r.aucPct < PREV_REVERSAL_OPEN_MAX && r.closePct > 0;
  });
  if (reversal.length === 0) {
    // 三天都没读到 ⇒ 判不出；否则确定「没有反包」
    res.status = (known.length === 0 && unknownRev > 0) ? PREV_REV_STATUS_REV_UNKNOWN : PREV_REV_STATUS_NO_REVERSAL;
    return res;
  }

  // ③ 只看【没封涨停】的反包日：封板 = 承接还在，不拦
  const weak = reversal.filter(function (r) {
    return getCloseLimitState(r.closePct, code, name) !== 'up';
  });
  res.limitUpRevDays = reversal.filter(function (r) {
    return getCloseLimitState(r.closePct, code, name) === 'up';
  });
  if (weak.length === 0) { res.status = PREV_REV_STATUS_REV_LIMITUP; return res; }

  res.hit = true;
  res.status = PREV_REV_STATUS_HIT;
  res.revDay = weak[0];
  return res;
}

/** 「哪天跌停、哪天反包」的事实串（买/卖两侧共用，⛔ 不许各写一套） */
function _factText(j) {
  const downText = (j.downDays || []).map(function (d) {
    return (d.date ? d.date + ' ' : '') + '收盘 ' + _pctText(d.pct) + '（跌停）';
  }).join('、');
  const r = j.revDay || {};
  const revText = (r.date ? r.date + ' ' : '') + '竞价 ' + _pctText(r.aucPct) + ' → 收盘 ' + _pctText(r.closePct) +
    '（水下拉升、收红，但【没封住涨停】）';
  return { downText: downText, revText: revText };
}

/**
 * 命中行的【买点侧行内说明】（与卖点侧同源，铁律 4）。一句话讲清：
 * 哪天跌停 / 哪天反包多少 / 为什么不封板就是弱 / 票为什么还在屏幕上。
 *
 * @param {object} facts 与 judge 同参
 * @param {ReturnType<typeof judgePrevReversalNoLimit>} judged
 * @returns {string}
 */
export function prevReversalNoLimitNote(facts, judged) {
  const j = judged || judgePrevReversalNoLimit(facts);
  const t = _factText(j);
  return '【第' + PREV_REVERSAL_RULE_NO + '条 · 抢购高潮 · 反包未封板不买】' +
    t.downText + '；' + t.revText + '。' +
    '水下被打到很低还能一路拉回、甚至收红，看着很强；但【连涨停都封不住】说明这是抢购高潮（出货），' +
    '紧接着又出现跌停 ⇒ 走弱已经确认 ⇒ 今天【不买】。' +
    '⚠️ 反包日能封涨停的（说明承接还在）⛔ 不在此列，本条不拦它们。' +
    '⚠️ 股票仍【照常列出】（灰化显示）供你核对，只是今天不给买点；⛔ 不替补、⛔ 不顺延其它票。' +
    '⚠️ 跌停 / 涨停判据与「涨跌停」看板同一实现（主板 10% / ST 5% / 创业板·科创板 20% / 北交所 30%，容差 0.15）；' +
    '竞价涨幅或收盘涨幅读不到时【判不出 ⇒ 不施加限制】（不是「已确认安全」）。';
}

/**
 * 卖点侧说明 + 动作（铁律 4：买点侧说【今天不买】，卖点侧就必须给【走】的动作，⛔ 不能还标【持有】）。
 *
 * @param {ReturnType<typeof judgePrevReversalNoLimit>} judged
 * @returns {string}
 */
export function prevReversalSellNote(judged) {
  const j = judged || {};
  const t = _factText(j);
  return '【第' + PREV_REVERSAL_RULE_NO + '条 · 抢购高潮 · 走弱卖】' +
    t.downText + '；' + t.revText + '。' +
    '反包那天拉不回涨停 = 抢购高潮（出货），随后又跌停 ⇒ 走弱已确认 ⇒ 手上的仓位今天【卖出 / 不再持有】，' +
    '⛔ 不要按「今天又进买点 ⇒ 持有」处理。';
}
