// sub-new-ban.js — 第四十九条【次新股不选】的唯一判定实现（Logic 层 §15 纯函数，无副作用、0 网络请求）。
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 用户口径（2026-12-24，逐字）：
//   「题材量比选股侧不应该选入次新股，像12月23日选了埃泰克，这个是次新股，不能选，
//     应该灰化并添加说明，所有的规则都不要选次新股，应该要灰化并添加说明，
//     因为次新股不稳定，很容易吃大面。」
//
// ⇒ 次新股的定义（用户拍板「按照同花顺炒股软件的标注来」）：
//   同花顺「新股与次新股 885598」官方口径 = **上市时间小于 365 天**（自然日）。
//   实现：展示日 − 上市日 < 365 自然日（展示日当天算一天；满 365 天即不算次新）。
//
// ⇒ 动作：**全局买点侧否决**（所有规则 / 所有通道一律适用，不区分它本来是哪条规则选出来的）：
//   命中 ⇒ 这一行【灰化 + 不买】（票照常列出、⛔ 不删、⛔ 不替补、⛔ 不顺延），不计入「选股 N 只」；
//   已经被别的规则判为不买的行 ⇒ 并列追加本标签 + 前置本条说明（⛔ 不覆盖原标签原说明）；
//   卖点侧同步给【走弱卖】（铁律 4）。
//
// 验证案例（2026-12-24 用户确认，⛔ 改口径必须重放）：
//   · 2026-12-23 埃泰克（603293）：2026-04-16 上市 ⇒ 到 12-23 只上市 251 天 ⇒ 命中；
//     当天由【第二十九条 十日涨幅候补】选中（`range10Backup`），按本条灰化 + 剔出 buyNames。
//   · 2026-01-26 江顺科技（001400）：2025-04-24 上市 ⇒ 到 01-26 只上市 277 天 ⇒ 命中。
//   · 全历史 232 天快照 `buyNames` 全扫：只有上面 2 天 2 只。
//
// ⚠️ 上市日期来源：`stock_listing_date` 表（东财 F10 `CompanySurvey/PageAjax` 的 `LISTING_DATE`，
//   同花顺 fuyao 接口 / 网页 F10 都没有上市日期）。前端启动一次性拉入内存（`data/stock-listing-date.js`），
//   判定 0 请求。⛔ 不许在这里自己猜「上市日期 = 数据起点 / 在列天数」之类（§10）。
//
// §10：展示日 / 上市日期任一读不到、或上市日晚于展示日（数据异常）⇒
//   【判不出 ⇒ 不施加限制】，⛔ 绝不猜成「不是次新」；并把「判不出」如实写进 notes。

import {
  SUBNEW_RULE_NO,
  SUBNEW_NO_BUY_TAG
} from './tvrb-constants.js';

/** 规则编号（与规则手册逐字一致；常量本体在 tvrb-constants.js，§6 一份实现） */
export { SUBNEW_RULE_NO };

/** 次新股上限：上市时间【小于】它（自然日）才算次新（同花顺「新股与次新股」口径 = 365 天） */
export const SUBNEW_LISTING_DAYS = 365;

/** 判定状态（只有这四种，别的写法不允许） */
export const SUBNEW_STATUS_HIT = 'hit';                       // 命中（次新股）
export const SUBNEW_STATUS_NOT_SUBNEW = 'not-subnew';         // 上市已满 365 天 ⇒ 不关本条的事
export const SUBNEW_STATUS_DATE_UNKNOWN = 'date-unknown';     // 展示日读不到 / 非法 ⇒ 判不出
export const SUBNEW_STATUS_LISTING_UNKNOWN = 'listing-unknown'; // 上市日期读不到 / 非法 / 晚于展示日 ⇒ 判不出

const MS_PER_DAY = 86400000;

/**
 * 解析 'YYYY-MM-DD'（容忍 'YYYY-MM-DD HH:mm:ss' 形态，取前 10 位）⇒ UTC 毫秒；非法 ⇒ null。
 * ⛔ 不用 new Date(str) 直接解析：它对 '2026-4-6' / '2026/04/16' 这类形态的时区行为不稳定。
 */
function _parseYmd(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!(y >= 1900 && y <= 2200) || !(mo >= 1 && mo <= 12) || !(d >= 1 && d <= 31)) return null;
  const t = Date.UTC(y, mo - 1, d);
  const dt = new Date(t);
  // 回读校验：2026-02-30 这种「格式合法但日期不存在」⇒ null（⛔ 不自动滚到 3 月）
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return t;
}

/** 把日期值规范成 'YYYY-MM-DD'（非法 ⇒ ''） */
function _ymdText(v) {
  const t = _parseYmd(v);
  if (t === null) return '';
  const dt = new Date(t);
  const p2 = function (n) { return (n < 10 ? '0' : '') + n; };
  return dt.getUTCFullYear() + '-' + p2(dt.getUTCMonth() + 1) + '-' + p2(dt.getUTCDate());
}

/**
 * 判定一只票在【展示日】是否属于次新股（第四十九条唯一判定）。
 *
 * @param {{date?:string, listingDate?:string}} facts
 *        `date` = 展示日（YYYY-MM-DD）；`listingDate` = 上市日期（YYYY-MM-DD，东财 F10 LISTING_DATE）。
 * @returns {{hit:boolean, status:string, days:number|null, date:string, listingDate:string}}
 */
export function judgeSubNew(facts) {
  const f = facts || {};
  const dateText = _ymdText(f.date);
  const listingText = _ymdText(f.listingDate);
  const res = {
    hit: false,
    status: SUBNEW_STATUS_DATE_UNKNOWN,
    days: null,
    date: dateText,
    listingDate: listingText
  };
  if (!dateText) { res.status = SUBNEW_STATUS_DATE_UNKNOWN; return res; }
  if (!listingText) { res.status = SUBNEW_STATUS_LISTING_UNKNOWN; return res; }
  const tDate = _parseYmd(dateText);
  const tListing = _parseYmd(listingText);
  if (tDate === null || tListing === null) { res.status = SUBNEW_STATUS_LISTING_UNKNOWN; return res; }
  const days = Math.round((tDate - tListing) / MS_PER_DAY);
  // 上市日晚于展示日 = 数据异常（未来上市的票不可能已经在看板上）⇒ 判不出，⛔ 不猜成次新 / 不是次新
  if (days < 0) { res.status = SUBNEW_STATUS_LISTING_UNKNOWN; res.days = days; return res; }
  res.days = days;
  if (days < SUBNEW_LISTING_DAYS) {
    res.hit = true;
    res.status = SUBNEW_STATUS_HIT;
    return res;
  }
  res.status = SUBNEW_STATUS_NOT_SUBNEW;
  return res;
}

/**
 * 命中行的【行内说明】（买点侧；卖点侧见 `subNewSellNote`，铁律 4 两侧同源）。
 * 一句话：上市日期 → 到展示日上市多少天 → 为什么这种票不能买 → 票为什么还在屏幕上。
 */
export function subNewNoBuyNote(facts, judged) {
  const f = facts || {};
  const j = judged || judgeSubNew(f);
  const ld = j.listingDate || _ymdText(f.listingDate) || '—';
  const d = j.date || _ymdText(f.date) || '—';
  const daysText = (j.days === null || j.days === undefined) ? '—' : String(j.days);
  return '【第' + SUBNEW_RULE_NO + '条 · ' + SUBNEW_NO_BUY_TAG + '】' +
    '上市日期 ' + ld + '，到 ' + d + ' 只上市 ' + daysText + ' 天（< ' + SUBNEW_LISTING_DAYS +
    ' 天，同花顺「新股与次新股」口径）⇒ 次新股上市时间短、筹码不稳定、波动极大，' +
    '很容易吃大面 ⇒ 今天【不买】。' +
    '⚠️ 股票仍【照常列出】（灰化显示）供你核对，只是今天不给买点；⛔ 不替补、⛔ 不顺延其它票。' +
    '⚠️ 本条是全局否决：所有规则 / 所有通道（题材块 / 候补 / 抱团 / 补涨 / 新龙 / 承接 / 续命 / 新周期 / 第48条补涨票）一律适用。';
}

/**
 * 卖点侧说明（铁律 4：买点侧说【今天不买】，卖点侧绝不能还标【持有】）。
 */
export function subNewSellNote(judged) {
  const j = judged || {};
  const ld = j.listingDate || '—';
  const d = j.date || '—';
  const daysText = (j.days === null || j.days === undefined) ? '—' : String(j.days);
  return '【第' + SUBNEW_RULE_NO + '条 · ' + SUBNEW_NO_BUY_TAG + '】' +
    '这只票上市日期 ' + ld + '，到 ' + d + ' 只上市 ' + daysText + ' 天（< ' + SUBNEW_LISTING_DAYS +
    ' 天，次新股）⇒ 买点侧今天【不买】，所以卖点侧不按「今天又进买点 ⇒ 持有」处理：' +
    '按上面的卖出动作执行（次新股不稳定，很容易吃大面）。';
}
