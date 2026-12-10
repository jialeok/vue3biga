// single-limitdown-low-open.js — 第四十六条【单日几乎跌停 + 次日竞价再低开 ⇒ 不买】
// 的唯一判定实现（Logic 层 §15 纯函数，无副作用、0 网络请求）。
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 用户口径（2026-12-10，逐字）：
//   「情况 1：D-1 ≤ -9.5%（几乎跌停或跌停），并且 D 竞价 < -3%，
//     这个还要添加一个条件，D-2 不能是小于 -9.5% 或者跌停，因为相当于是 D 前面有两个跌停板了，
//     我只想找一个小于等于 -9.5% 的。」
//   「像4月9日的法尔胜案例，买入日上交易日4月8日几乎跌停-9.88%，买入日竞价涨幅是-3.02%」
//
// ⇒ 触发（三条同时成立，缺一不可）：
//   ① D-1【收盘】涨幅 ≤ −9.50%（几乎跌停 / 跌停）；
//   ② D-2【收盘】涨幅 > −9.50%（★ 用户新增：⛔ 排除「前面已经连着两个跌停板」的情况）；
//   ③ 今天（D）9:25【竞价】涨幅 < −3.00%。
// ⇒ 动作：这一行【灰化 + 不买】（票照常列出、⛔ 不删、⛔ 不替补、⛔ 不顺延），不计入「选股 N 只」；
//   卖点侧给【走弱卖】。
//
// 验证案例（2026-12-10 用户确认，⛔ 改口径必须重放）：
//   · 2026-04-09 法尔胜（000890）：D-2 +9.99 / D-1 −9.88 / D 竞价 −3.02 ⇒ 命中；两日 −10.51。
//   · 2026-07-01 兴业科技（002674）：D-2 +9.95 / D-1 −10.00 / D 竞价 −6.48 ⇒ 命中；两日 +0.02。
//
// ⚠️ 为什么阈值是「数字」而不是「跌停判据」：用户口径给的就是 −9.5% / −3% 两个数字，
//   ⛔ 不许在这里擅自改成 getCloseLimitState（那会把 ST 5% / 创业板 20% 的结论改掉）。
//   这两条数字就是本条法律正文，改数 = 改规则（必须同步 `tvrb-rules-lines.js` 与 changelog）。
//
// §10：D-1 / D-2 收盘涨幅或今天竞价涨幅读不到 ⇒ 【判不出 ⇒ 不施加限制】，⛔ 绝不猜成「没跌停」。

/** 规则编号（与规则手册逐字一致） */
export const SINGLE_LD_RULE_NO = '四十六';

/** ① D-1 收盘涨幅 ≤ 这个数（含等于）才叫「几乎跌停 / 跌停」 */
export const SINGLE_LD_D1_MAX = -9.5;
/** ② D-2 收盘涨幅必须 > 这个数（⛔ 排除两连跌） */
export const SINGLE_LD_D2_GUARD = -9.5;
/** ③ 今天竞价涨幅必须 < 这个数 */
export const SINGLE_LD_AUC_MAX = -3;

export const SINGLE_LD_D1_MAX_TEXT = SINGLE_LD_D1_MAX.toFixed(2) + '%';
export const SINGLE_LD_AUC_MAX_TEXT = SINGLE_LD_AUC_MAX.toFixed(2) + '%';

/** 判定状态（只有这六种，别的写法不允许） */
export const SINGLE_LD_STATUS_HIT = 'hit';                       // 命中
export const SINGLE_LD_STATUS_D1_NOT_LOW = 'd1-not-low';          // D-1 没到 −9.5% ⇒ 不关本条的事
export const SINGLE_LD_STATUS_D2_ALSO_LOW = 'd2-also-low';        // D-2 也 ≤ −9.5%（两连跌）⇒ 本条不管
export const SINGLE_LD_STATUS_AUC_NOT_LOW = 'auction-not-low';    // 今天竞价不够低
export const SINGLE_LD_STATUS_PREV_UNKNOWN = 'prev-unknown';      // D-1 / D-2 收盘涨幅判不出
export const SINGLE_LD_STATUS_AUC_UNKNOWN = 'auction-unknown';    // 今天竞价涨幅判不出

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
 * 判定一只票是否命中第四十六条。
 *
 * @param {{name?:string, code?:string, aucPct?:number|string|null,
 *          d1Date?:string, d1Pct?:number|string|null,
 *          d2Date?:string, d2Pct?:number|string|null}} facts
 *        `d1Pct` / `d2Pct` = D-1 / D-2 的【收盘】涨幅；`aucPct` = 今天 9:25 竞价涨幅。
 * @returns {{hit:boolean, status:string, d1Pct:number|null, d2Pct:number|null, aucPct:number|null}}
 */
export function judgeSingleLimitDownLowOpen(facts) {
  const f = facts || {};
  const d1 = _num(f.d1Pct);
  const d2 = _num(f.d2Pct);
  const auc = _num(f.aucPct);
  const res = { hit: false, status: SINGLE_LD_STATUS_D1_NOT_LOW, d1Pct: d1, d2Pct: d2, aucPct: auc };

  if (d1 === null || d2 === null) { res.status = SINGLE_LD_STATUS_PREV_UNKNOWN; return res; }
  // ① D-1 必须是几乎跌停 / 跌停
  if (!(d1 <= SINGLE_LD_D1_MAX)) { res.status = SINGLE_LD_STATUS_D1_NOT_LOW; return res; }
  // ② D-2 也跌停 ⇒ 两连跌，本条不管（用户明确排除）
  if (d2 <= SINGLE_LD_D2_GUARD) { res.status = SINGLE_LD_STATUS_D2_ALSO_LOW; return res; }
  // ③ 今天竞价必须 < −3%
  if (auc === null) { res.status = SINGLE_LD_STATUS_AUC_UNKNOWN; return res; }
  if (!(auc < SINGLE_LD_AUC_MAX)) { res.status = SINGLE_LD_STATUS_AUC_NOT_LOW; return res; }

  res.hit = true;
  res.status = SINGLE_LD_STATUS_HIT;
  return res;
}

/**
 * 命中行的【行内说明】（买点侧与卖点侧同源，铁律 4）。一句话：
 * 哪天几乎跌停 → 今天竞价多少 → 为什么这种票不能接 → 票为什么还在屏幕上。
 */
export function singleLimitDownLowOpenNote(facts, judged) {
  const f = facts || {};
  const j = judged || judgeSingleLimitDownLowOpen(f);
  const d1Text = (f.d1Date ? f.d1Date + ' ' : '') + '收盘 ' + (_pctText(j.d1Pct) || '—');
  const d2Text = (f.d2Date ? f.d2Date + ' ' : '') + '收盘 ' + (_pctText(j.d2Pct) || '—');
  return '【第' + SINGLE_LD_RULE_NO + '条 · 单日跌停 · 次日竞价低开不买】' +
    d1Text + '（≤ ' + SINGLE_LD_D1_MAX_TEXT + '，几乎跌停/跌停）、' +
    d2Text + '（> ' + SINGLE_LD_D1_MAX_TEXT + '，只有这一根跌停板）；' +
    '今天 9:25 竞价 ' + (_pctText(j.aucPct) || '—') + ' < ' + SINGLE_LD_AUC_MAX_TEXT +
    ' ⇒ 昨天刚被摁到几乎跌停，今天开盘又明显低开，说明抛压还在延续、没有企稳迹象，' +
    '这种票当天买入基本吃面 ⇒ 今天【不买】。' +
    '⚠️ 股票仍【照常列出】（灰化显示）供你核对，只是今天不给买点；⛔ 不替补、⛔ 不顺延其它票。' +
    '⚠️ 只拦「单根跌停板」：D-2 也 ≤ ' + SINGLE_LD_D1_MAX_TEXT + '（连着两天跌停）不在本条范围。';
}

/**
 * 卖点侧说明（铁律 4：买点侧说【今天不买】，卖点侧绝不能还标【持有】）。
 */
export function singleLimitDownLowOpenSellNote(judged) {
  const j = judged || {};
  return '【第' + SINGLE_LD_RULE_NO + '条 · 单日跌停 · 次日竞价低开不买】' +
    '这只票 D-1 收盘 ' + (_pctText(j.d1Pct) || '—') + '（几乎跌停/跌停）、今天 9:25 竞价 ' +
    (_pctText(j.aucPct) || '—') + ' < ' + SINGLE_LD_AUC_MAX_TEXT +
    ' ⇒ 买点侧今天【不买】，所以卖点侧不按「今天又进买点 ⇒ 持有」处理：' +
    '按上面的卖出动作执行（它今天连开盘都不该接）。';
}
