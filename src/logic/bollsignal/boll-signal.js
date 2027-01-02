// ===========================================================================
// boll-signal.js — 「题材量比」买点/卖点侧的 1 分钟 BOLL 信号（Logic 层，纯函数）
//
// 用户口径（2026-12-26 校准确认）：
//   · 只看早盘 09:30~09:40 的 10 分钟（含 09:30 集合竞价 bar，共 11 根 1 分钟 bar）；
//   · BOLL 参数 20 / 2，使用【样本标准差 N-1】；
//   · 买点侧：B1 第一次 1 根收盘价【下破下轨】= 买入信号（2026-12-27 用户口径：提前买）；
//               B3 前 5 根未跌破下轨后首次跌破中轨 = 强势回调买点；
//   · 卖点侧：B2 第一次连续 2 分钟收盘价【上穿上轨】= 卖出信号；
//               B4 从第 3 根起，第一次连续 2 根收盘价【跌破下轨】= 再次确认下跌，卖出信号；
//   · 卖点侧分档（2026-12-28 v2.0，仅卖点侧；买点侧完全不动）：
//               弱票（十日涨幅 9:26 竞价口径·只主板·不在前 10）⇒ B8 第 2 根（9:31）起任意 1 根
//                 收盘 < 下轨即卖；保留 B2；都没触发 ⇒ 9:40 最后一根兜底卖；⛔ 不进第二窗口；
//               普通票（其余）⇒ 维持 B2/B4 → B6 → B7；
//               强势股（30/20/10 日涨幅都前 10）⇒ 9:41 起延长监控（B9：连续 2 根上穿上轨 或
//                 连续 2 根跌破下轨），直到收盘；全天无信号 ⇒ 尾盘最后一根卖；
//   · 只算第一次，不是每一次穿越都算信号。
//
// 数据口径（已用 002005 德豪润达 2026-12-25 与同花顺软件校准）：
//   · 同花顺 1 分钟线每天 241 根：09:30 集合竞价 bar + 09:31~11:30 + 13:01~15:00；
//   · 腾讯 mkline m1 数据与同花顺收盘价 241/241 一致；
//   · BOLL 窗口 = 前 19 根 + 当前 bar（跨日连续，09:30 的前 19 根来自上一交易日尾盘）。
//
// §21：本模块只做纯计算，组件不参与任何阈值判断。
// §10：数据不足 / 目标日无数据都返回显式状态，绝不用 0 或空字符串伪装成「未触发」。
// ===========================================================================

// ★★ [BOLL-LIMIT-UP-GATE 2027-01-02 用户口径 · B10] 买点信号落在【涨停价】上 ⇒ 此刻封板买不进
//   ⇒ 不直接标买入，自行决定：等盘中观察，若开板符合条件可下杀买（不是不买，是看个人判断和反应）。
//   涨停幅度唯一实现复用 `auction/limit-up.js#getLimitUpPct`（§6：主板 10% / 主板ST 5% / 20% / 30%），
//   ⛔ 不在这里另抄一份前缀表。
import { getLimitUpPct } from '../auction/limit-up.js';

/** B10 买点·涨停价闸门：信号根收盘价与涨停价的比较容差（元；价差最小变动 0.01） */
export const LIMIT_UP_PRICE_EPS = 0.005;

export const BOLL_PERIOD = 20;
export const BOLL_MULTIPLIER = 2;

/** 第一观察窗口：09:30 ~ 09:40（含端点，共 11 根 1 分钟 bar） */
export const SIGNAL_WINDOW_START = '0930';
export const SIGNAL_WINDOW_END = '0940';

/** 第二观察窗口：09:41 ~ 09:50（第一窗口无信号时才启用；10 根 1 分钟 bar） */
export const SECOND_WINDOW_START = '0941';
export const SECOND_WINDOW_END = '0950';

/** 强势股延长监控（2026-12-28 v2.0）：9:41 起至收盘；显示窗口 9:41~10:00 共 20 根 */
export const EXT_WINDOW_START = '0941';
export const EXT_WINDOW_END = '1000';
/** 第三窗口起点（9:51，强势股 9:51~10:00 之后继续监控）与收盘时间 */
export const THIRD_WINDOW_START = '0951';
export const CLOSE_HM = '1500';

/** 状态常量：UI 只读这些字符串，不在模板里做业务判断 */
export const BOLL_STATUS = {
    LOADING: 'loading',
    ERROR: 'error',
    NO_DATA: 'no-data',
    WAITING: 'waiting',
    MONITORING: 'monitoring',
    TRIGGERED: 'triggered',
    /** ★ [B10 涨停价闸门 2027-01-02] 买点信号落在涨停价（此刻买不进）⇒ 不直接标买入，自行决定看开板（仅买点侧） */
    LIMIT_UP: 'limit-up',
    NO_SIGNAL: 'no-signal',
    MANUAL: 'manual'
};

/** 北京时间（UTC+8）的 Date 分量：不依赖运行机器时区 */
function _bjNow(nowMs) {
    const utc = new Date(nowMs);
    return new Date(utc.getTime() + (utc.getTimezoneOffset() + 480) * 60000);
}

/** 北京时间 YYYY-MM-DD（纯函数，测试可传固定 nowMs） */
export function toBjDateStr(nowMs) {
    const d = _bjNow(nowMs);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

/** 北京时间 HH:MM（纯函数） */
export function toBjHm(nowMs) {
    const d = _bjNow(nowMs);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 北京时间 H:MM:SS（纯函数；用户 2026-12-27：显示不补前导 0，省空间） */
export function toBjTimeText(nowMs) {
    const d = _bjNow(nowMs);
    const m = String(d.getMinutes()).padStart(2, '0');
    const s = String(d.getSeconds()).padStart(2, '0');
    return `${d.getHours()}:${m}:${s}`;
}

/**
 * 计算 BOLL(20,2)，样本标准差 N-1。
 * rows 的元素必须包含 c（收盘价）；返回同一数组（原地补 ma / ub / lb 字段）。
 * 前 19 根 ma 为 null（窗口不足，不参与信号判断）。
 */
export function computeBoll(rows) {
    const list = Array.isArray(rows) ? rows : [];
    for (let i = 0; i < list.length; i++) {
        if (i < BOLL_PERIOD - 1) {
            list[i].ma = null;
            list[i].ub = null;
            list[i].lb = null;
            continue;
        }
        let sum = 0;
        for (let k = i - BOLL_PERIOD + 1; k <= i; k++) sum += Number(list[k].c);
        const ma = sum / BOLL_PERIOD;
        let ss = 0;
        for (let k = i - BOLL_PERIOD + 1; k <= i; k++) {
            const d = Number(list[k].c) - ma;
            ss += d * d;
        }
        // 样本标准差：分母 N-1（与同花顺软件校准一致）
        const sd = Math.sqrt(ss / (BOLL_PERIOD - 1));
        list[i].ma = ma;
        list[i].ub = ma + BOLL_MULTIPLIER * sd;
        list[i].lb = ma - BOLL_MULTIPLIER * sd;
    }
    return list;
}

/** 从 rows 中取目标日（YYYY-MM-DD）的指定窗口；默认第一窗口 09:30~09:40 */
export function pickSignalWindow(rows, targetDate, start, end) {
    const key = String(targetDate || '').replace(/-/g, '');
    if (!key) return [];
    const s = start || SIGNAL_WINDOW_START;
    const e = end || SIGNAL_WINDOW_END;
    return (Array.isArray(rows) ? rows : []).filter(function(r) {
        const t = String(r.t || '');
        if (t.slice(0, 8) !== key) return false;
        const hm = t.slice(8, 12);
        return hm >= s && hm <= e;
    });
}

/** 目标日【前收】：targetDate 之前最近一个有 bar 的交易日最后一根收盘价；判不出 ⇒ null（§10） */
function _prevCloseOf(rows, targetDate) {
    const key = String(targetDate || '').replace(/-/g, '');
    if (!key) return null;
    let last = null;
    (Array.isArray(rows) ? rows : []).forEach(function(r) {
        const t = String((r && r.t) || '');
        if (t.length < 8) return;
        if (t.slice(0, 8) >= key) return;
        if (!last || t > String(last.t)) last = r;
    });
    const c = last ? Number(last.c) : NaN;
    return Number.isFinite(c) && c > 0 ? c : null;
}

/**
 * 【纯函数】目标日【涨停价】= round(前收 × (1 + 涨停幅度%), 2)。
 *
 * ★★ [BOLL-LIMIT-UP-GATE 2027-01-02 用户口径 · B10] 买点信号落在涨停价（此刻封板买不进）
 *   ⇒ 不直接标买入，自行决定（等盘中观察，若开板符合条件可下杀买）。
 *   · 前收取 rows 里目标日之前最后一根 bar 的收盘价（分钟线跨日连续，含上一交易日 15:00）；
 *   · 涨停幅度复用唯一实现 `auction/limit-up.js#getLimitUpPct(code, name)`（§6：主板 10% /
 *     主板 ST 5% / 创业板·科创板 20% / 北交所 30%）；
 *   · §10：前收判不出（rows 里没有目标日之前的 bar，如历史最早一天）⇒ null（⛔ 不拿 0 / 现价冒充）。
 *
 * @param {Array<object>} rows 含目标日与前一交易日分钟线的全量序列
 * @param {string} targetDate 信号观察日 YYYY-MM-DD
 * @param {string} [code] 6 位股票代码（板块 → 涨停幅度）
 * @param {string} [name] 股票名（ST 判定）
 * @returns {number|null} 涨停价（元，两位小数）；判不出 ⇒ null
 */
export function resolveLimitUpPrice(rows, targetDate, code, name) {
    const pc = _prevCloseOf(rows, targetDate);
    if (pc === null) return null;
    const pct = getLimitUpPct(code, name);
    return Math.round(pc * (1 + pct / 100) * 100) / 100;
}

/** 买点侧窗口检测：B1（1 根下破下轨）/ B3（前 5 根后首次跌破中轨）/ B5（从第 3 根起连续 2 根上穿上轨） */
function _detectBuyWindow(bars) {
    let runAboveBuy = 0;
    for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (b.ma === null || b.ma === undefined) continue;
        const above = Number(b.c) > Number(b.ub);
        const belowLower = Number(b.c) < Number(b.lb);
        // B1 优先：第一次 1 根跌破下轨
        if (belowLower) return _signal('B1', 'buy', i, b);
        // B3：当前根之前已出现 >=5 根，且此前全部未跌破下轨；当前首次跌破中轨
        if (i >= 5 && Number(b.c) < Number(b.ma)) return _signal('B3', 'buy', i, b);
        // B5：从第 3 根起，第一次连续 2 根上穿上轨
        runAboveBuy = (i >= 2 && above) ? runAboveBuy + 1 : 0;
        if (runAboveBuy >= 2) return _signal('B5', 'buy', i, b);
    }
    return null;
}

/** 卖点侧第一窗口：B2（连续 2 根上穿上轨）/ B4（从第 3 根起连续 2 根跌破下轨） */
function _detectSellFirstWindow(bars) {
    let runAbove = 0;
    let runBelowSell = 0;
    for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (b.ma === null || b.ma === undefined) continue;
        const above = Number(b.c) > Number(b.ub);
        const belowLower = Number(b.c) < Number(b.lb);
        runAbove = above ? runAbove + 1 : 0;
        runBelowSell = (i >= 2 && belowLower) ? runBelowSell + 1 : 0;
        if (runAbove >= 2) return _signal('B2', 'sell', i, b);
        if (runBelowSell >= 2) return _signal('B4', 'sell', i, b);
    }
    return null;
}

/** 卖点侧第二窗口（放宽）：B6 = 连续 2 根收盘价上穿中轨 */
function _detectSellSecondWindow(bars) {
    let runAboveMid = 0;
    for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (b.ma === null || b.ma === undefined) continue;
        const aboveMid = Number(b.c) > Number(b.ma);
        runAboveMid = aboveMid ? runAboveMid + 1 : 0;
        if (runAboveMid >= 2) return _signal('B6', 'sell', i, b);
    }
    return null;
}

/**
 * 卖点侧弱票第一窗口（2026-12-28 v2.0 · B8）：
 *   · B2 仍保留：连续 2 根收盘价 > 上轨（高开高走照旧）；
 *   · B8：从第 2 根（9:31）起，任意 1 根收盘价 < 下轨即卖（不用连续 2 根）；
 *   · 先到先得（同一根不可能同时上穿与下破）。
 */
function _detectSellWeakFirstWindow(bars) {
    let runAbove = 0;
    for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (b.ma === null || b.ma === undefined) continue;
        const above = Number(b.c) > Number(b.ub);
        const belowLower = Number(b.c) < Number(b.lb);
        runAbove = above ? runAbove + 1 : 0;
        if (runAbove >= 2) return _signal('B2', 'sell', i, b);
        if (i >= 1 && belowLower) return _signal('B8', 'sell', i, b);
    }
    return null;
}

/** 第一窗口末尾的连续计数（供强势股 9:41 起延长监控接续「连续 2 根」，跨 9:40→9:41 不断档） */
function _sellRunTail(bars) {
    let runAbove = 0;
    let runBelow = 0;
    for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (b.ma === null || b.ma === undefined) continue;
        const above = Number(b.c) > Number(b.ub);
        const belowLower = Number(b.c) < Number(b.lb);
        runAbove = above ? runAbove + 1 : 0;
        runBelow = (i >= 2 && belowLower) ? runBelow + 1 : 0;
    }
    return { runAbove: runAbove, runBelow: runBelow };
}

/**
 * 卖点侧强势股延长监控（2026-12-28 v2.0 · B9）：
 *   9:41 起至收盘，常规卖点口径都算：
 *   · 连续 2 根收盘价 > 上轨（basis='above'）；
 *   · 连续 2 根收盘价 < 下轨（basis='below'）；
 *   成熟 bar 不排除前两根；`seed` 承接第一窗口末尾的连续计数。
 */
function _detectSellExtWindow(bars, seed) {
    let runAbove = seed ? (Number(seed.runAbove) || 0) : 0;
    let runBelow = seed ? (Number(seed.runBelow) || 0) : 0;
    for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (b.ma === null || b.ma === undefined) continue;
        const above = Number(b.c) > Number(b.ub);
        const belowLower = Number(b.c) < Number(b.lb);
        runAbove = above ? runAbove + 1 : 0;
        runBelow = belowLower ? runBelow + 1 : 0;
        if (runAbove >= 2) {
            const s = _signal('B9', 'sell', i, b);
            s.basis = 'above';
            return s;
        }
        if (runBelow >= 2) {
            const s = _signal('B9', 'sell', i, b);
            s.basis = 'below';
            return s;
        }
    }
    return null;
}

/** HHMM -> H:MM（用户 2026-12-27：不补前导 0，时间刻度更简洁） */
function _hmText(hm) {
    const s = String(hm || '');
    if (s.length !== 4) return s;
    return Number(s.slice(0, 2)) + ':' + s.slice(2);
}

/** 价格显示：固定两位小数（判不出返回 '-'，⛔ 不拿 0 冒充） */
function _fmt(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n.toFixed(2) : '-';
}

/**
 * 生成「买点侧 / 卖点侧」的 BOLL 信号结果。
 *
 * @param {Array<object>} rows 腾讯 m1 全量序列（已 computeBoll）
 * @param {object} opts
 *   · targetDate  {string} 信号观察日 YYYY-MM-DD（买点「次日买」由调用方先算成次日）
 *   · role        {'buy'|'sell'} 买点侧 = 下破下轨；卖点侧 = 上穿上轨
 *   · tier        {'weak'|'normal'|'strong'} 卖点档位（2026-12-28 v2.0；仅 role==='sell' 生效）
 *   · nowMs       {number} 当前毫秒（测试可固定；缺省 Date.now()）
 * @returns {object}
 */
export function buildBollSignal(rows, opts) {
    const o = opts || {};
    const role = o.role === 'sell' ? 'sell' : 'buy';
    // ★★ [BOLL-SELL-TIER 2026-12-28] 卖点档位：弱票 / 普通票 / 强势股（仅卖点侧；买点侧恒 normal）
    const tier = role === 'sell'
        ? (o.tier === 'weak' ? 'weak' : (o.tier === 'strong' ? 'strong' : 'normal'))
        : 'normal';
    const tierText = role === 'sell'
        ? (tier === 'weak' ? '弱票' : (tier === 'strong' ? '强势股' : '普通票'))
        : '';
    const targetDate = String(o.targetDate || '');
    const nowMs = Number.isFinite(Number(o.nowMs)) ? Number(o.nowMs) : Date.now();
    const nowHm = toBjHm(nowMs);
    const today = toBjDateStr(nowMs);
    const emit = function(status, signal, bars, progressText, rtext, windowNo, blocked) {
        return _result(status, role, targetDate, signal, bars, progressText, rtext, nowMs, windowNo, tier, tierText, blocked || null);
    };
    const ruleText = role === 'sell'
        ? 'B2 卖点：BOLL(20,2) 样本标准差｜只看 9:30-9:40｜第一次连续 2 分钟收盘价上穿上轨 → 卖出信号；' +
          'B4 卖点：从第 3 根起，第一次连续 2 根收盘价跌破下轨 → 卖出信号；' +
          'B6 卖点：后10分钟（9:41-9:50）连续 2 根收盘价上穿中轨 → 卖出信号；' +
          'B8 卖点：弱票（十日涨幅未进前 10）第 2 根起 1 根跌破下轨即卖，9:40 无信号兜底卖，不进第二窗口；' +
          'B9 卖点：强势股（30/20/10 日涨幅均前 10）9:41 起延长监控到收盘（连续 2 根上穿上轨 或 连续 2 根跌破下轨），全天无信号尾盘卖'
        : 'B1 买点：BOLL(20,2) 样本标准差｜只看 9:30-9:40｜第一次 1 根收盘价下破下轨 → 买入信号；' +
          'B3 买点：前 5 根未跌破下轨，首次跌破中轨 → 强势回调买点；' +
          'B5 买点：从第 3 根起，第一次连续 2 根收盘价上穿上轨 → 强势突破买点；' +
          'B10 买点闸门：买点信号那根收盘价 = 涨停价（此刻买不进）→ 自行决定：等盘中观察，若开板符合条件可下杀买';

    if (!targetDate) {
        return emit(BOLL_STATUS.NO_DATA, null, [], '没有可用的目标日期', ruleText, 1);
    }

    const all = Array.isArray(rows) ? rows : [];
    if (all.length === 0) {
        return emit(BOLL_STATUS.NO_DATA, null, [], '分钟数据为空（数据源未返回）', ruleText, 1);
    }

    const rule = role === 'sell' ? '上穿上轨' : '下破下轨';
    const futureBars = pickSignalWindow(all, targetDate);

    // 未来日期（次日买 → 次日还没到）直接等待，不猜；必须排在「无数据」之前，
    // 否则「未来日没有 bar」会被误报成数据缺失（§10）。
    if (targetDate > today) {
        return emit(BOLL_STATUS.WAITING, null, futureBars,
            `等待 ${targetDate} 开盘（次日买）`, ruleText, 1);
    }

    const dayBars = all.filter(function(r) {
        return String(r.t || '').slice(0, 8) === targetDate.replace(/-/g, '');
    });
    if (dayBars.length === 0) {
        return emit(BOLL_STATUS.NO_DATA, null, [],
            '目标日无分钟数据（免费源仅保留最近约 2.6 个交易日）', ruleText, 1);
    }

    // ★★ [BOLL-LIMIT-UP-GATE 2027-01-02 用户口径 · B10] 买点信号落在涨停价 ⇒ 此刻买不进 ⇒ 不直接标买入，
    //   改标「涨停价·看开板」提示自行决定（等盘中观察，若开板符合条件可下杀买；不是不买，是看个人判断和反应）。
    //   仅买点侧（卖点侧在涨停价卖出是最优价，不受闸门影响）；信号仍按原规则「只算第一次」检测，
    //   命中后发现触发根收盘价 = 涨停价 ⇒ 状态改「limit-up」且 signal=null（不画「买」标记），
    //   ⛔ 不再往后找第二根买点（那是另一条规则，未采纳）。
    //   §10：前收 / 涨停幅度判不出（limitUpPrice=null）⇒ 闸门不生效，保持原结论。
    const limitUpPrice = role === 'buy' ? resolveLimitUpPrice(all, targetDate, o.code, o.name) : null;
    const blockedOf = function(sig) {
        if (role !== 'buy' || !sig || limitUpPrice === null) return null;
        if (Math.abs(Number(sig.price) - limitUpPrice) > LIMIT_UP_PRICE_EPS) return null;
        return {
            ruleNo: sig.ruleNo,
            timeText: sig.timeText,
            price: Number(sig.price),
            limitUp: limitUpPrice,
            index: sig.index
        };
    };
    const limitUpText = function(sig, blk) {
        return '买点信号 ' + sig.timeText + ' 落在涨停价 ' + _fmt(blk.limitUp) +
            '（此刻买不进）⇒ 自行决定：等盘中观察，若开板符合条件可下杀买';
    };
    const limitUpRuleText = function(sig) {
        return _ruleTextOf(role, sig.ruleNo) +
            '；B10 买点闸门：信号那根收盘价 = 涨停价（此刻买不进）→ 自行决定：等盘中观察，若开板符合条件可下杀买';
    };

    // 第一窗口：9:30~9:40（弱票走 B2/B8 专用检测；其余走 B2/B4）
    const firstBars = pickSignalWindow(all, targetDate, SIGNAL_WINDOW_START, SIGNAL_WINDOW_END);
    const firstSignal = role === 'sell'
        ? (tier === 'weak' ? _detectSellWeakFirstWindow(firstBars) : _detectSellFirstWindow(firstBars))
        : _detectBuyWindow(firstBars);

    if (firstSignal) {
        const firstBlocked = blockedOf(firstSignal);
        if (firstBlocked) {
            return emit(BOLL_STATUS.LIMIT_UP, null, firstBars, limitUpText(firstSignal, firstBlocked),
                limitUpRuleText(firstSignal), 1, firstBlocked);
        }
        return emit(
            BOLL_STATUS.TRIGGERED,
            firstSignal,
            firstBars,
            `${role === 'buy' ? '买点' : '卖点'}信号 ${firstSignal.timeText}`,
            _ruleTextOf(role, firstSignal.ruleNo),
            1
        );
    }

    const nowCompact = nowHm.replace(':', '');
    // 第一窗口还没走完：继续显示/监控第一窗口
    if (targetDate === today && nowCompact < SIGNAL_WINDOW_END) {
        if (nowCompact < SIGNAL_WINDOW_START) {
            return emit(BOLL_STATUS.WAITING, null, firstBars,
                `等待 9:30 开盘（${rule}）`, ruleText, 1);
        }
        const lastFirst = firstBars.length ? _hmText(String(firstBars[firstBars.length - 1].t).slice(8, 12)) : nowHm;
        return emit(BOLL_STATUS.MONITORING, null, firstBars,
            `监控中 已到 ${lastFirst}（${firstBars.length}/11 根）`, ruleText, 1);
    }

    // ── 弱票（卖点侧）：第一窗口无信号 ⇒ ⛔ 不进入第二窗口，9:40 最后一根兜底卖出（B8）──
    if (role === 'sell' && tier === 'weak') {
        if (firstBars.length === 0) {
            return emit(BOLL_STATUS.NO_SIGNAL, null, firstBars, '前10分钟无分钟数据', ruleText, 1);
        }
        const lastBar = firstBars[firstBars.length - 1];
        const forcedSignal = _signal('B8', 'sell', firstBars.length - 1, lastBar);
        forcedSignal.forced = true;
        forcedSignal.weakForced = true;
        return emit(
            BOLL_STATUS.TRIGGERED,
            forcedSignal,
            firstBars,
            `卖点信号 ${forcedSignal.timeText}（弱票无信号 9:40 兜底卖出）`,
            _ruleTextOf('sell', 'B8') + '（第一窗口无信号 ⇒ 9:40 最后一根直接卖出，不留恋）',
            1
        );
    }

    // ── 强势股（卖点侧）：9:41 起延长监控（B9，常规 B2/B4 口径），第三窗口 9:51~10:00 后
    //    继续监控直到收盘；全天无信号 ⇒ 尾盘最后一根卖出 ──
    if (role === 'sell' && tier === 'strong') {
        if (targetDate === today && nowCompact < EXT_WINDOW_START) {
            return emit(BOLL_STATUS.MONITORING, null, firstBars,
                '等待延长监控（9:41 开始）', ruleText, 3);
        }
        const extAll = pickSignalWindow(all, targetDate, EXT_WINDOW_START, CLOSE_HM);
        const win20 = pickSignalWindow(all, targetDate, EXT_WINDOW_START, EXT_WINDOW_END);
        const extSignal = _detectSellExtWindow(extAll, _sellRunTail(firstBars));
        if (extSignal) {
            // 显示：9:41~10:00 共 20 根（信号在 10:00 之后 ⇒ 延伸到信号那根，保证标记可落在图上）
            const showCount = extSignal.time <= EXT_WINDOW_END
                ? Math.max(extSignal.index + 1, win20.length)
                : extSignal.index + 1;
            const bars = extAll.slice(0, Math.min(showCount, extAll.length));
            return emit(
                BOLL_STATUS.TRIGGERED,
                extSignal,
                bars,
                `卖点信号 ${extSignal.timeText}`,
                _ruleTextOf('sell', 'B9'),
                3
            );
        }
        const dayComplete = targetDate < today || (targetDate === today && nowCompact >= CLOSE_HM);
        if (!dayComplete) {
            const bars = win20.length ? win20 : extAll;
            const lastHm = bars.length ? String(bars[bars.length - 1].t).slice(8, 12) : '';
            const reached = (lastHm && lastHm > nowCompact) ? lastHm : nowCompact;
            return emit(BOLL_STATUS.MONITORING, null, bars,
                `监控中 已到 ${_hmText(reached)}（强势股延长监控，全天无信号则尾盘卖）`, ruleText, 3);
        }
        if (extAll.length === 0) {
            return emit(BOLL_STATUS.NO_SIGNAL, null, firstBars, '延长监控时段无分钟数据', ruleText, 3);
        }
        const lastBar = extAll[extAll.length - 1];
        const forcedSignal = _signal('B9', 'sell', extAll.length - 1, lastBar);
        forcedSignal.forced = true;
        forcedSignal.closeForced = true;
        return emit(
            BOLL_STATUS.TRIGGERED,
            forcedSignal,
            extAll,
            `卖点信号 ${forcedSignal.timeText}（全天无信号 尾盘卖出）`,
            _ruleTextOf('sell', 'B9') + '（全天延长监控无信号 ⇒ 尾盘最后一根直接卖出）',
            3
        );
    }

    // 第二窗口：9:41~9:50（第一窗口无信号才启用；只显示这 10 根）—— 普通票 / 买点侧
    const secondBars = pickSignalWindow(all, targetDate, SECOND_WINDOW_START, SECOND_WINDOW_END);
    if (targetDate !== today && secondBars.length === 0) {
        // 历史测试夹具 / 数据不足：后10分钟没有 bar 时按「未触发」返回，不冒充「无信号」结论
        return emit(BOLL_STATUS.NO_SIGNAL, null, secondBars,
            `9:30-9:40 未触发（${rule}）`, ruleText, 2);
    }
    const secondSignal = role === 'sell'
        ? _detectSellSecondWindow(secondBars)
        : _detectBuyWindow(secondBars);

    if (secondSignal) {
        // ★★ [BOLL-LIMIT-UP-GATE 2027-01-02] 第二窗口（9:41~9:50）买点同样受涨停价闸门约束
        const secondBlocked = blockedOf(secondSignal);
        if (secondBlocked) {
            return emit(BOLL_STATUS.LIMIT_UP, null, secondBars, limitUpText(secondSignal, secondBlocked),
                limitUpRuleText(secondSignal), 2, secondBlocked);
        }
        const effectiveRuleText = role === 'buy'
            ? '后10分钟·' + _ruleTextOf(role, secondSignal.ruleNo)
            : _ruleTextOf(role, secondSignal.ruleNo);
        return emit(
            BOLL_STATUS.TRIGGERED,
            secondSignal,
            secondBars,
            `${role === 'buy' ? '买点' : '卖点'}信号 ${secondSignal.timeText}`,
            effectiveRuleText,
            2
        );
    }

    if (targetDate === today) {
        if (nowCompact < SECOND_WINDOW_START) {
            return emit(BOLL_STATUS.MONITORING, null, secondBars,
                '等待后 10 分钟（9:41 开始）', ruleText, 2);
        }
        if (nowCompact < SECOND_WINDOW_END) {
            const lastSecond = secondBars.length
                ? _hmText(String(secondBars[secondBars.length - 1].t).slice(8, 12))
                : nowHm;
            return emit(BOLL_STATUS.MONITORING, null, secondBars,
                `监控中 后10分钟 已到 ${lastSecond}（${secondBars.length}/10 根）`, ruleText, 2);
        }
    }

    // 两个 10 分钟都没有信号：卖点侧（普通票）不再提示「自行卖出」，直接在最后一根标记卖出（B7）
    if (role === 'sell') {
        if (secondBars.length === 0) {
            return emit(BOLL_STATUS.NO_SIGNAL, null, secondBars,
                '后10分钟无分钟数据', ruleText, 2);
        }
        const lastBar = secondBars[secondBars.length - 1];
        const forcedSignal = _signal('B7', 'sell', secondBars.length - 1, lastBar);
        forcedSignal.forced = true;
        forcedSignal.weakAllBelowLower = secondBars.every(function(b) {
            return b.ma !== null && b.ma !== undefined && Number(b.c) < Number(b.lb);
        });
        let forcedRuleText = _ruleTextOf('sell', 'B7');
        if (forcedSignal.weakAllBelowLower) {
            forcedRuleText += '（后10分钟全部在下轨下方运行，太弱）';
        }
        return emit(BOLL_STATUS.TRIGGERED, forcedSignal, secondBars,
            `卖点信号 ${forcedSignal.timeText}（无信号尾盘卖出）`, forcedRuleText, 2);
    }
    const manualText = '前10分钟与后10分钟均无信号 → 自行决定买入';
    return emit(BOLL_STATUS.MANUAL, null, secondBars, manualText, manualText, 2);
}

function _result(status, role, targetDate, signal, bars, progressText, ruleText, nowMs, windowNo, tier, tierText, blocked) {
    const win = windowNo === 3 ? 3 : (windowNo === 2 ? 2 : 1);
    const t = role === 'sell'
        ? (tier === 'weak' || tier === 'strong' ? tier : 'normal')
        : 'normal';
    const tt = role === 'sell'
        ? (tierText || (t === 'weak' ? '弱票' : (t === 'strong' ? '强势股' : '普通票')))
        : '';
    let windowText;
    if (win === 3) {
        const lastHm = bars && bars.length ? String(bars[bars.length - 1].t).slice(8, 12) : '';
        windowText = lastHm > EXT_WINDOW_END ? '强势股延长监控（9:41-收盘）' : '强势股延长监控（9:41-10:00）';
    } else {
        windowText = win === 2 ? '后10分钟（9:41-9:50）' : '前10分钟（9:30-9:40）';
    }
    return {
        ok: status !== BOLL_STATUS.ERROR,
        status: status,
        role: role,
        tier: t,
        tierText: tt,
        targetDate: targetDate,
        signal: signal,
        bars: bars,
        windowNo: win,
        windowText: windowText,
        progressText: progressText,
        ruleText: ruleText,
        // ★ [BOLL-RULE-EXPLAIN 2026-12-27] 规则说明的逐条依据（用户点「规则说明」展开看）
        explainRows: _buildExplainRows(status, role, signal, bars, progressText, t, blocked || null),
        // ★ [BOLL-LIMIT-UP-GATE 2027-01-02] B10 涨停价闸门命中时记下被拦下的原信号（ruleNo / timeText / price / limitUp）
        limitUpBlocked: blocked || null,
        latest: _latestBoll(bars),
        updatedText: toBjTimeText(nowMs)
    };
}

/** 构造信号对象（带规则编号 B1 / B2 / B3） */
function _signal(ruleNo, type, i, b) {
    return {
        ruleNo: ruleNo,
        type: type,
        index: i,
        time: String(b.t).slice(8, 12),
        timeText: _hmText(String(b.t).slice(8, 12)),
        price: Number(b.c),
        mid: Number(b.ma),
        ub: Number(b.ub),
        lb: Number(b.lb)
    };
}

/** 规则编号 → 面板规则行文案（B1~B9 各自唯一文案） */
function _ruleTextOf(role, ruleNo) {
    if (ruleNo === 'B9') {
        return 'B9 卖点：强势股（30日/20日/10日涨幅均前 10）｜BOLL(20,2) 样本标准差｜' +
            '9:41 起延长监控：连续 2 根收盘价上穿上轨 或 连续 2 根收盘价跌破下轨 → 卖出信号；' +
            '全天无信号 → 尾盘最后一根卖出';
    }
    if (ruleNo === 'B8') {
        return 'B8 卖点：弱票（十日涨幅未进前 10，无护城河）｜BOLL(20,2) 样本标准差｜' +
            '从第 2 根（9:31）起，任意 1 根收盘价跌破下轨 → 卖出信号；' +
            '第一窗口仍保留 B2（连续 2 根上穿上轨）；都没触发 → 9:40 最后一根兜底卖出；不进第二窗口';
    }
    if (ruleNo === 'B7') {
        return 'B7 卖点：前10分钟与后10分钟均无信号 → 后10分钟最后一根直接卖出（弱势不恋战）';
    }
    if (ruleNo === 'B6') {
        return 'B6 卖点：BOLL(20,2) 样本标准差｜后10分钟（9:41-9:50）｜' +
            '连续 2 根收盘价上穿中轨 → 卖出信号';
    }
    if (ruleNo === 'B5') {
        return 'B5 买点：BOLL(20,2) 样本标准差｜只看 9:30-9:40｜' +
            '从第 3 根起，第一次连续 2 根收盘价上穿上轨 → 强势突破买点';
    }
    if (ruleNo === 'B4') {
        return 'B4 卖点：BOLL(20,2) 样本标准差｜只看 9:30-9:40｜' +
            '从第 3 根起，第一次连续 2 根收盘价跌破下轨 → 卖出信号';
    }
    if (ruleNo === 'B3') {
        return 'B3 买点：BOLL(20,2) 样本标准差｜只看 9:30-9:40｜' +
            '前 5 根未跌破下轨，首次跌破中轨 → 强势回调买点';
    }
    if (ruleNo === 'B1') {
        return 'B1 买点：BOLL(20,2) 样本标准差｜只看 9:30-9:40｜' +
            '第一次 1 根收盘价下破下轨 → 买入信号';
    }
    return role === 'sell'
        ? 'B2 卖点：BOLL(20,2) 样本标准差｜只看 9:30-9:40｜' +
          '第一次连续 2 分钟收盘价上穿上轨 → 卖出信号'
        : 'B1 买点：BOLL(20,2) 样本标准差｜只看 9:30-9:40｜' +
          '第一次 1 根收盘价下破下轨 → 买入信号';
}

/**
 * 生成「规则说明」展开内容：为什么在哪个时刻买/卖，逐步写清第 1 根、第 2 根和结论。
 * ⛔ 判不出 / 无信号也如实写「没有连续 2 根」，⛔ 不编造命中理由。
 */
function _buildExplainRows(status, role, signal, bars, progressText, tier, blocked) {
    const tierOfSell = (tier === 'weak' || tier === 'strong') ? tier : 'normal';
    const defaultSellRule = tierOfSell === 'weak' ? 'B8' : (tierOfSell === 'strong' ? 'B9' : 'B2');
    const ruleNo = signal && signal.ruleNo
        ? signal.ruleNo
        : ((blocked && blocked.ruleNo) ? blocked.ruleNo : (role === 'sell' ? defaultSellRule : 'B1'));
    const isB3 = ruleNo === 'B3';
    const isB4 = ruleNo === 'B4';
    const isB5 = ruleNo === 'B5';
    const isB6 = ruleNo === 'B6';
    const isB7 = ruleNo === 'B7';
    const isB8 = ruleNo === 'B8';
    const isB9 = ruleNo === 'B9';
    let ruleName;
    if (isB9) {
        ruleName = '卖点：强势股·9:41 起延长监控（连续 2 根上穿上轨 或 连续 2 根跌破下轨）→ 卖出；全天无信号尾盘卖';
    } else if (isB8) {
        ruleName = '卖点：弱票·第 2 根起 1 根收盘价跌破下轨 → 卖出；9:40 无信号兜底卖，不进第二窗口';
    } else if (isB7) {
        ruleName = '卖点：后10分钟仍无信号 → 最后一根直接卖出（弱势不恋战）';
    } else if (isB6) {
        ruleName = '卖点：后10分钟连续 2 根收盘价上穿中轨 → 卖出';
    } else if (isB5) {
        ruleName = '买点：从第 3 根起，第一次连续 2 根收盘价上穿上轨 → 强势突破买点';
    } else if (isB4) {
        ruleName = '卖点：从第 3 根起，第一次连续 2 根收盘价跌破下轨 → 再次确认下跌，卖出';
    } else if (isB3) {
        ruleName = '买点：前 5 根未跌破下轨，首次跌破中轨 → 强势回调买点';
    } else if (role === 'sell') {
        ruleName = '卖点：第一次连续 2 分钟收盘价上穿上轨';
    } else {
        ruleName = '买点：第一次 1 根收盘价下破下轨';
    }
    let side = '下轨';
    let action = '下破';
    if (ruleNo === 'B6') { side = '中轨'; action = '上穿'; }
    else if (ruleNo === 'B2' || ruleNo === 'B5') { side = '上轨'; action = '上穿'; }
    else if (isB9 && signal && signal.basis === 'above') { side = '上轨'; action = '上穿'; }
    const rows = [
        { label: '规则编号', text: ruleNo },
        { label: '规则', text: ruleName + '（BOLL 20,2 · 样本标准差）' }
    ];
    if (role === 'sell') {
        rows.push({
            label: '档位',
            text: tierOfSell === 'weak'
                ? '弱票（十日涨幅·9:26竞价口径·只主板·不在前 10）：B2 / B8，9:40 无信号兜底卖，不进第二窗口'
                : (tierOfSell === 'strong'
                    ? '强势股（30/20/10 日涨幅均前 10）：第一窗口 B2/B4 → 9:41 起延长监控 B9 到收盘'
                    : '普通票（十日前 10 或名次判不出）：B2/B4 → B6 → B7 兜底')
        });
    }

    if (status === BOLL_STATUS.TRIGGERED && signal) {
        const cur = bars ? bars[signal.index] : null;
        if (isB9) {
            if (signal.forced) {
                if (cur) {
                    rows.push({
                        label: '最后一根',
                        text: _hmText(String(cur.t).slice(8, 12)) + ' 收盘 ' + _fmt(cur.c) +
                            '，下轨 ' + _fmt(cur.lb)
                    });
                }
                rows.push({
                    label: '逻辑',
                    text: '强势股（30/20/10 日涨幅均前 10）：9:41 起延长监控到收盘，全天没有出现连续 2 根上穿上轨 / 连续 2 根跌破下轨 ⇒ 尾盘最后一根直接卖出'
                });
                rows.push({
                    label: '结论',
                    text: signal.timeText + ' 收盘价 ' + _fmt(signal.price) + '，卖出信号成立'
                });
            } else {
                const prev = bars && signal.index > 0 ? bars[signal.index - 1] : null;
                const above = signal.basis === 'above';
                const rail = above ? '上轨' : '下轨';
                const railVal = above ? 'ub' : 'lb';
                if (prev && prev.ma !== null && prev.ma !== undefined) {
                    rows.push({
                        label: '第 1 根',
                        text: _hmText(String(prev.t).slice(8, 12)) + ' 收盘 ' + _fmt(prev.c) +
                            '，' + rail + ' ' + _fmt(prev[railVal])
                    });
                }
                if (cur) {
                    rows.push({
                        label: '第 2 根',
                        text: _hmText(String(cur.t).slice(8, 12)) + ' 收盘 ' + _fmt(cur.c) +
                            '，' + rail + ' ' + _fmt(cur[railVal]) + ' → 连续 2 根确认'
                    });
                }
                rows.push({
                    label: '逻辑',
                    text: '强势股延长监控：9:41 起至收盘，连续 2 根上穿上轨 或 连续 2 根跌破下轨 都算卖点（成熟 bar 不排除前两根）'
                });
                rows.push({
                    label: '结论',
                    text: signal.timeText + ' 收盘价 ' + _fmt(signal.price) + ' ' +
                        (above ? '上穿上轨 ' + _fmt(signal.ub) : '跌破下轨 ' + _fmt(signal.lb)) +
                        '，卖出信号成立'
                });
            }
        } else if (isB8) {
            if (signal.forced) {
                if (cur) {
                    rows.push({
                        label: '最后一根',
                        text: _hmText(String(cur.t).slice(8, 12)) + ' 收盘 ' + _fmt(cur.c) +
                            '，下轨 ' + _fmt(cur.lb)
                    });
                }
                rows.push({
                    label: '逻辑',
                    text: '弱票（十日涨幅未进前 10，无护城河）：第一窗口没有 B2 上穿上轨、也没有 B8 跌破下轨 ⇒ 不进入第二窗口，按规则 9:40 最后一根直接卖出，不留恋'
                });
                rows.push({
                    label: '结论',
                    text: signal.timeText + ' 收盘价 ' + _fmt(signal.price) + '，卖出信号成立'
                });
            } else {
                if (cur) {
                    rows.push({
                        label: '触发根',
                        text: _hmText(String(cur.t).slice(8, 12)) + ' 收盘 ' + _fmt(cur.c) +
                            '，下轨 ' + _fmt(cur.lb) + ' → 1 根跌破确认'
                    });
                }
                rows.push({
                    label: '逻辑',
                    text: '弱票（十日涨幅未进前 10，无护城河）：从第 2 根（9:31）起，任意 1 根收盘价跌破下轨就卖，不用等连续 2 根'
                });
                rows.push({
                    label: '结论',
                    text: signal.timeText + ' 收盘价 ' + _fmt(signal.price) + ' 跌破下轨 ' +
                        _fmt(signal.lb) + '，卖出信号成立'
                });
            }
        } else if (isB7) {
            if (cur) {
                rows.push({
                    label: '最后一根',
                    text: _hmText(String(cur.t).slice(8, 12)) + ' 收盘 ' + _fmt(cur.c) +
                        '，下轨 ' + _fmt(cur.lb)
                });
            }
            rows.push({
                label: '逻辑',
                text: '前10分钟无信号；后10分钟也没有 B6 信号 ⇒ 按规则最后一根直接卖出，不拖到更晚'
            });
            if (signal.weakAllBelowLower) {
                rows.push({
                    label: '弱势',
                    text: '后10分钟收盘全部在下轨下方运行，太弱了，直接卖出'
                });
            }
            rows.push({
                label: '结论',
                text: signal.timeText + ' 收盘价 ' + _fmt(signal.price) + '，卖出信号成立'
            });
        } else if (isB6) {
            const prev = bars && signal.index > 0 ? bars[signal.index - 1] : null;
            if (prev && prev.ma !== null && prev.ma !== undefined) {
                rows.push({
                    label: '第 1 根',
                    text: _hmText(String(prev.t).slice(8, 12)) + ' 收盘 ' + _fmt(prev.c) +
                        '，中轨 ' + _fmt(prev.ma)
                });
            }
            if (cur) {
                rows.push({
                    label: '第 2 根',
                    text: _hmText(String(cur.t).slice(8, 12)) + ' 收盘 ' + _fmt(cur.c) +
                        '，中轨 ' + _fmt(cur.ma) + ' → 连续 2 根确认'
                });
            }
            rows.push({
                label: '逻辑',
                text: '后10分钟放宽：连续 2 根上穿中轨，确认上涨，卖出'
            });
            rows.push({
                label: '结论',
                text: signal.timeText + ' 收盘价 ' + _fmt(signal.price) + ' 上穿中轨 ' +
                    _fmt(signal.mid) + '，卖出信号成立'
            });
        } else if (isB5) {
            const prev = bars && signal.index > 0 ? bars[signal.index - 1] : null;
            if (prev && prev.ma !== null && prev.ma !== undefined) {
                rows.push({
                    label: '第 1 根',
                    text: _hmText(String(prev.t).slice(8, 12)) + ' 收盘 ' + _fmt(prev.c) +
                        '，上轨 ' + _fmt(prev.ub)
                });
            }
            if (cur) {
                rows.push({
                    label: '第 2 根',
                    text: _hmText(String(cur.t).slice(8, 12)) + ' 收盘 ' + _fmt(cur.c) +
                        '，上轨 ' + _fmt(cur.ub) + ' → 连续 2 根确认'
                });
            }
            rows.push({
                label: '逻辑',
                text: '前两根时间太短不参与；从第 3 根起连续 2 根上穿上轨，强势突破确认'
            });
            rows.push({
                label: '结论',
                text: signal.timeText + ' 收盘价 ' + _fmt(signal.price) + ' 上穿上轨 ' +
                    _fmt(signal.ub) + '，买入信号成立'
            });
        } else if (isB4) {
            const prev = bars && signal.index > 0 ? bars[signal.index - 1] : null;
            if (prev && prev.ma !== null && prev.ma !== undefined) {
                rows.push({
                    label: '第 1 根',
                    text: _hmText(String(prev.t).slice(8, 12)) + ' 收盘 ' + _fmt(prev.c) +
                        '，下轨 ' + _fmt(prev.lb)
                });
            }
            if (cur) {
                rows.push({
                    label: '第 2 根',
                    text: _hmText(String(cur.t).slice(8, 12)) + ' 收盘 ' + _fmt(cur.c) +
                        '，下轨 ' + _fmt(cur.lb) + ' → 连续 2 根确认'
                });
            }
            rows.push({
                label: '逻辑',
                text: '前两根时间太短不参与；从第 3 根起连续 2 根跌破下轨，再次确认下跌'
            });
            rows.push({
                label: '结论',
                text: signal.timeText + ' 收盘价 ' + _fmt(signal.price) + ' 跌破下轨 ' +
                    _fmt(signal.lb) + '，卖出信号成立'
            });
        } else if (role === 'sell') {
            const prev = bars && signal.index > 0 ? bars[signal.index - 1] : null;
            if (prev && prev.ma !== null && prev.ma !== undefined) {
                rows.push({
                    label: '第 1 根',
                    text: _hmText(String(prev.t).slice(8, 12)) + ' 收盘 ' + _fmt(prev.c) +
                        '，上轨 ' + _fmt(prev.ub)
                });
            }
            if (cur) {
                rows.push({
                    label: '第 2 根',
                    text: _hmText(String(cur.t).slice(8, 12)) + ' 收盘 ' + _fmt(cur.c) +
                        '，上轨 ' + _fmt(cur.ub) + ' → 连续 2 根确认'
                });
            }
            rows.push({
                label: '结论',
                text: signal.timeText + ' 收盘价 ' + _fmt(signal.price) + ' 上穿上轨 ' +
                    _fmt(signal.ub) + '，卖出信号成立'
            });
        } else if (isB3) {
            const prev = (bars || []).slice(0, signal.index)
                .filter(function(b) { return b.ma !== null && b.ma !== undefined; });
            if (prev.length) {
                const minClose = prev.reduce(function(m, b) { return Math.min(m, Number(b.c)); }, Infinity);
                const minLb = prev.reduce(function(m, b) { return Math.min(m, Number(b.lb)); }, Infinity);
                const maxLb = prev.reduce(function(m, b) { return Math.max(m, Number(b.lb)); }, -Infinity);
                rows.push({
                    label: '前置根',
                    text: '9:30-' + _hmText(String(prev[prev.length - 1].t).slice(8, 12)) +
                        ' 共 ' + prev.length + ' 根收盘均未跌破下轨（最低收盘 ' + _fmt(minClose) +
                        '，下轨 ' + _fmt(minLb) + '~' + _fmt(maxLb) + '）'
                });
            }
            if (cur) {
                rows.push({
                    label: '触发根',
                    text: _hmText(String(cur.t).slice(8, 12)) + ' 收盘 ' + _fmt(cur.c) +
                        ' 跌破中轨 ' + _fmt(cur.ma) + '（下轨 ' + _fmt(cur.lb) +
                        '，未跌破下轨）→ 首次跌破中轨'
                });
            }
            rows.push({
                label: '逻辑',
                text: '前面迟迟不跌破下轨，说明跌不动了；跌破中轨是强势回调买点，即将上涨'
            });
            rows.push({
                label: '结论',
                text: signal.timeText + ' 收盘价 ' + _fmt(signal.price) + ' 跌破中轨 ' +
                    _fmt(signal.mid) + '，买入信号成立'
            });
        } else {
            if (cur) {
                rows.push({
                    label: '触发根',
                    text: _hmText(String(cur.t).slice(8, 12)) + ' 收盘 ' + _fmt(cur.c) +
                        '，下轨 ' + _fmt(cur.lb) + ' → 1 根跌破确认'
                });
            }
            rows.push({
                label: '结论',
                text: signal.timeText + ' 收盘价 ' + _fmt(signal.price) + ' 下破下轨 ' +
                    _fmt(signal.lb) + '，买入信号成立'
            });
        }
    } else if (status === BOLL_STATUS.LIMIT_UP && blocked) {
        // ★★ [BOLL-LIMIT-UP-GATE 2027-01-02 用户口径 · B10] 买点信号落在涨停价（此刻买不进）
        //   ⇒ 不直接标买入，自行决定：等盘中观察，若开板符合条件可下杀买
        rows.push({
            label: '触发根',
            text: blocked.timeText + ' 收盘 ' + _fmt(blocked.price) +
                ' = 涨停价 ' + _fmt(blocked.limitUp) + '（' + blocked.ruleNo + ' 买点信号）'
        });
        rows.push({
            label: '逻辑',
            text: '买点信号那根收盘价正好打在【涨停价】上 ⇒ 此刻封板买不进（挂单成交不了），不是能直接买到的买点'
        });
        rows.push({
            label: '结论',
            text: '按 B10 买点闸门：不直接标买入（图上不画「买」标记）；自行决定——等盘中观察，若开板且符合条件，可下杀买'
        });
    } else if (status === BOLL_STATUS.NO_SIGNAL) {
        rows.push({
            label: '结果',
            text: role === 'sell'
                ? (tierOfSell === 'weak'
                    ? '9:30-9:40 期间没有出现 B2 上穿上轨，也没有出现 B8 第 2 根起 1 根跌破下轨'
                    : (tierOfSell === 'strong'
                        ? '9:30-9:40 与 9:41 起延长监控时段都没有出现卖点信号'
                        : '9:30-9:40 期间没有出现 B2 上穿上轨，也没有出现 B4 从第 3 根起连续 2 根跌破下轨'))
                : '9:30-9:40 期间没有出现 B1 下破下轨、B3 前 5 根后首次跌破中轨，' +
                  '也没有出现 B5 从第 3 根起连续 2 根上穿上轨'
        });
        const last = _lastValidBar(bars);
        if (last) {
            rows.push({
                label: '最后检查',
                text: _hmText(String(last.t).slice(8, 12)) + ' 收盘 ' + _fmt(last.c) +
                    '，' + side + ' ' + _fmt(role === 'sell' ? (action === '上穿' ? last.ub : last.lb) : last.lb) +
                    '（未' + action + '）'
            });
        }
    } else if (status === BOLL_STATUS.MONITORING) {
        rows.push({
            label: '进度',
            text: progressText + (role === 'sell'
                ? (tierOfSell === 'weak'
                    ? '，暂未出现 B2/B8 卖点'
                    : (tierOfSell === 'strong' ? '，暂未出现 B2/B4/B9 卖点' : '，暂未出现 B2/B4/B6 卖点'))
                : '，暂未出现 B1/B3/B5 买点')
        });
    } else {
        rows.push({ label: '状态', text: progressText });
    }
    return rows;
}

/** 最后一根有 BOLL 值的 bar（未触发时给「最后检查」用） */
function _lastValidBar(bars) {
    const list = Array.isArray(bars) ? bars : [];
    for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].ma !== null && list[i].ma !== undefined) return list[i];
    }
    return null;
}

/** 最新一根的 BOLL 值（给面板图例用） */
function _latestBoll(bars) {
    const list = Array.isArray(bars) ? bars : [];
    for (let i = list.length - 1; i >= 0; i--) {
        const b = list[i];
        if (b.ma !== null && b.ma !== undefined) {
            return { mid: Number(b.ma), ub: Number(b.ub), lb: Number(b.lb), timeText: _hmText(String(b.t).slice(8, 12)) };
        }
    }
    return null;
}

/**
 * 面板横轴时间标签最多标几个点。
 * 用户 2026-12-29：「强势股因为有很多个时间点，几乎重叠了……你只选十个关键点标记时间就可以了，
 *   其它那些点不标记……图不变……特别是那些破位的」。
 * ⚠️ 只影响 `timeMarks`（文字刻度）；美国线 / BOLL 三线 / 成交量 / 信号标记一个像素都不动。
 */
export const BOLL_TIME_MARK_MAX = 10;

/** 该根是否「破位」（收盘突破上轨 / 跌破下轨；无 BOLL 值的根不算） */
function _isBreakBar(b) {
    if (!b || b.ma === null || b.ma === undefined) return false;
    const c = Number(b.c);
    return c > Number(b.ub) || c < Number(b.lb);
}

/**
 * 【纯函数】从全部 bar 里挑出最多 `BOLL_TIME_MARK_MAX` 个「关键时间点」下标（升序）。
 *
 * 口径（用户 2026-12-29）：
 *   ① 首根 / 末根必标 —— 一眼知道监控区间；
 *   ② 信号根必标，并尽量带上它的前一根（连续 2 根确认的起点）；
 *   ③ 每段破位（收盘 > 上轨 或 收盘 < 下轨）的【第一根】优先标（最多占 4 个预算，防挤掉均匀刻度）；
 *   ④ 剩余预算沿整条时间轴均匀补点，避免标签全堆在一端；
 *   ⑤ 总预算硬上限 10 个 —— ⛔ 不删减蜡烛、不改变任何价格坐标（图不变）。
 */
function _pickTimeMarkIndexes(bars, signal) {
    const list = Array.isArray(bars) ? bars : [];
    const n = list.length;
    if (n <= BOLL_TIME_MARK_MAX) return list.map(function(_, i) { return i; });
    const picked = new Set();
    const add = function(i) { if (i >= 0 && i < n) picked.add(i); };
    // ① 首尾
    add(0);
    add(n - 1);
    // ② 信号根（破位确认/兜底卖）+ 前一根
    const sigIdx = (signal && Number.isInteger(signal.index)) ? signal.index : -1;
    if (sigIdx >= 0) {
        add(sigIdx);
        if (sigIdx > 0) add(sigIdx - 1);
    }
    // ③ 每段破位的起点（最多 4 个，留出均匀刻度的预算）
    let prevBreak = false;
    let breakAdded = 0;
    for (let i = 0; i < n; i++) {
        const br = _isBreakBar(list[i]);
        if (br && !prevBreak && !picked.has(i)) {
            if (breakAdded >= 4) break;
            add(i);
            breakAdded += 1;
        }
        prevBreak = br;
    }
    // ④ 均匀补点（整条轴 10 等分）
    for (let k = 1; k < BOLL_TIME_MARK_MAX && picked.size < BOLL_TIME_MARK_MAX; k++) {
        add(Math.round(k * (n - 1) / (BOLL_TIME_MARK_MAX - 1)));
    }
    // ⑤ 兜底：仍不足 10 个 ⇒ 从中点向两侧逐根补
    for (let d = 1; d < n && picked.size < BOLL_TIME_MARK_MAX; d++) {
        add(Math.floor(n / 2) - d);
        add(Math.floor(n / 2) + d);
    }
    return Array.from(picked).sort(function(a, b) { return a - b; });
}

/**
 * 生成面板绘图坐标（0~100 x；主图 0~56 y；成交量 0~18）。
 *
 * 用户口径（2026-12-27）：美国线（价格线）与 BOLL 三线【叠加在同一张主图】，
 * 共用同一个价格纵轴，才能一眼看出价格是否突破上轨/下轨；成交量独立放最后。
 * 组件只渲染，不做任何比例/阈值计算（§21）。
 */
export function buildBollPanelView(bars, signal) {
    const list = Array.isArray(bars) ? bars : [];
    if (list.length === 0) return null;

    const valid = list.filter(function(b) { return b.ma !== null && b.ma !== undefined; });
    if (valid.length === 0) return null;

    let priceLo = Infinity;
    let priceHi = -Infinity;
    let volMax = 0;
    list.forEach(function(b) {
        // 价格轴必须同时包住 K 线高低点和 BOLL 三轨，否则叠加后会画出界
        priceLo = Math.min(priceLo, Number(b.l), Number(b.c));
        priceHi = Math.max(priceHi, Number(b.h), Number(b.c));
        if (b.ma !== null && b.ma !== undefined) {
            priceLo = Math.min(priceLo, Number(b.lb));
            priceHi = Math.max(priceHi, Number(b.ub));
        }
        volMax = Math.max(volMax, Number(b.v) || 0);
    });
    if (!(priceHi > priceLo)) { priceLo -= 0.01; priceHi += 0.01; }
    if (!(volMax > 0)) volMax = 1;

    const pricePad = (priceHi - priceLo) * 0.08;
    priceLo -= pricePad; priceHi += pricePad;

    const n = list.length;
    const xOf = function(i) { return n <= 1 ? 50 : (i / (n - 1)) * 100; };
    const yPrice = function(v) { return 2 + ((priceHi - Number(v)) / (priceHi - priceLo)) * 52; };
    const barW = Math.min(6, 64 / Math.max(1, n));

    const candles = list.map(function(b, i) {
        const up = Number(b.c) >= Number(b.o);
        const above = b.ma !== null && b.ma !== undefined && Number(b.c) > Number(b.ub);
        const below = b.ma !== null && b.ma !== undefined && Number(b.c) < Number(b.lb);
        return {
            x: xOf(i),
            yHigh: yPrice(b.h),
            yLow: yPrice(b.l),
            yOpen: yPrice(b.o),
            yClose: yPrice(b.c),
            color: up ? '#dc2626' : '#16a34a',
            tone: above ? 'above' : (below ? 'below' : 'normal'),
            strokeWidth: above || below ? 1.8 : 1,
            isSignal: !!(signal && signal.index === i)
        };
    });

    const pointsOf = function(key) {
        const arr = [];
        list.forEach(function(b, i) {
            if (b.ma === null || b.ma === undefined) return;
            // 与主图美国线共用同一个价格纵轴（叠加显示，直接看突破）
            arr.push(xOf(i).toFixed(2) + ',' + yPrice(b[key]).toFixed(2));
        });
        return arr.join(' ');
    };

    const volumeBars = list.map(function(b, i) {
        const h = (Number(b.v) || 0) / volMax * 16;
        return {
            x: xOf(i) - barW / 2,
            y: 18 - h,
            w: barW,
            h: h,
            color: Number(b.c) >= Number(b.o) ? '#fca5a5' : '#86efac'
        };
    });

    return {
        candles: candles,
        upperLine: pointsOf('ub'),
        midLine: pointsOf('ma'),
        lowerLine: pointsOf('lb'),
        volumeBars: volumeBars,
        signalMarker: signal ? (function() {
            const sc = candles[signal.index] || candles[0];
            return {
                x: sc.x,
                y: Math.max(2, sc.yHigh - 4),
                text: signal.type === 'buy' ? '买' : '卖',
                tone: signal.type
            };
        })() : null,
        latest: _latestBoll(list),
        // 关键时间刻度（用户 2026-12-29：最多 10 个 —— 首尾 / 信号根 / 破位起点 / 均匀补点；
        //   ⛔ 只是文字标签变少，蜡烛与三轨坐标（candles / 三线 / 成交量）一点不动）
        timeMarks: _pickTimeMarkIndexes(list, signal).map(function(i) {
            const b = list[i];
            const tone = (signal && signal.index === i) ? 'signal'
                : (_isBreakBar(b) ? 'break' : 'normal');
            return { x: xOf(i), text: _hmText(String(b.t).slice(8, 12)), tone: tone };
        }),
        axis: {
            start: list.length ? _hmText(String(list[0].t).slice(8, 12)) : '',
            mid: n > 2 ? _hmText(String(list[Math.floor((n - 1) / 2)].t).slice(8, 12)) : '',
            end: list.length ? _hmText(String(list[n - 1].t).slice(8, 12)) : ''
        }
    };
}