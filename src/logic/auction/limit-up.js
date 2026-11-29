// limit-up.js — 「竞价一字」（竞价涨停）判定（Logic 层，§15 独立业务模块，纯函数无副作用）
//
// 业务口径（2026-09-09 定）：
//   9:25 集合竞价结束时的竞价涨幅（auc_pct_chg）达到该股【涨停幅度】→ 视为「竞价一字」。
//   竞价一字意味着开盘竞价报价就是涨停价，是最强的一字板信号，需要在看板上用红线标出。
//
// 涨停幅度（按板块，A 股现行规则）：
//   - 主板（60 / 00 开头）：10%；ST / *ST 主板：5%
//   - 创业板（300 / 301）与 科创板（688 / 689）：20%（ST 同样 20%）
//   - 北交所（43 / 83 / 87 / 88 / 92 开头）：30%
//   - 代码缺失：按主板 10% 兜底（绝大多数标的所在板块），绝不因为缺代码而漏判/误判为 0。
//
// 容差：涨停价由「前收 × (1+幅度)」四舍五入到分，实际涨幅常见 9.98% / 10.02% / 10.05%，
//       因此判定用 EPS 容差，而不是严格 >= 幅度。

const LIMIT_MAIN = 10;    // 主板
const LIMIT_ST = 5;       // 主板 ST
const LIMIT_GROWTH = 20;  // 创业板 / 科创板
const LIMIT_BJ = 30;      // 北交所
// 四舍五入容差：10.02%、9.98% 都算一字；9.5% 不算
const EPS = 0.15;

/**
 * 竞价涨幅的【物理上界容差】（%）——「坏值闸门」的唯一口径（§6）。
 *
 * 【为什么必须有它 / 2026-10-12 事故】
 *   numcat daily_auc 对个别股票的「昨收」取错了（用了更早一个交易日的收盘价），
 *   算出的竞价涨幅被整体放大。实测 时代万恒（600241）真实竞价 +6.12%，却写成 **+16.74%**。
 *   主板涨停只有 10%，16.74% 物理上不可能；而 isAuctionYiZi 的判据是「pct ≥ 涨停幅度」
 *   ⇒ 16.74% ≥ 10% ⇒ 被误判成【竞价一字】⇒ 题材量比 / 决策看板都当它「买不进」跳过
 *   ⇒ **真龙一被漏选、龙二顶上**（用户 2026-10-12 报障）。
 *
 * 【上界是算出来的，不是拍的】
 *   涨停价 = round(前收 × (1+幅度), 2)，所以涨幅最多比幅度多出「半分钱」的舍入：
 *     超额 ≤ 0.005 / 前收。A 股最低价股约 1 元 ⇒ 超额上界 = 0.5 个百分点。
 *   · 10.03% / 10.04%（真实一字，实测）→ 不越界 ✅
 *   · 16.74% / 20.99%（numcat 坏值）    → 越界 ✅
 *
 * ⛔ 这不是「猜值」：越界只说明【这个数一定是错的】，而不是「我认为它应该是多少」，
 *    所以越界一律【丢弃 / 不用它下结论】，绝不用一个猜测值顶替（§10 宁缺勿错）。
 */
export const AUCPCT_MAX_ROUND_OVER = 0.5;

// ── 板块识别（2026-09-21 新增）──────────────────────────────────────────────
// ⚠️ 唯一真相：代码前缀 → 板块。下面 getLimitUpPct 与 isHighLimitBoard 共用这一份表，
//    ⛔ 任何地方都不要再手写一遍 /^(30|68)/ 这类前缀（§6 两套口径必然分叉）。
// 前缀顺序与改造前 getLimitUpPct 里的判断顺序【逐条一致】，因此改造前后幅度判定 100% 等价。
export const BOARD_BJ = 'bj';         // 北交所：43 / 83 / 87 / 88 / 92 → 30%
export const BOARD_STAR = 'star';     // 科创板：688 / 689（68 段目前只有科创板）→ 20%
export const BOARD_GROWTH = 'growth'; // 创业板：300 / 301（30 段目前只有创业板）→ 20%
export const BOARD_MAIN = 'main';     // 沪主板 60 / 深主板 00 / 01 → 10%（ST 5%）
export const BOARD_UNKNOWN = '';      // 代码缺失或不在以上任何段 → 不猜（§40）

/**
 * 股票代码 → 板块。只做纯字符串判定，不做任何请求。
 * @param {string} code 6 位股票代码（可为空 / 可带非数字）
 * @returns {string} BOARD_* 之一；代码缺失 → BOARD_UNKNOWN（⛔ 绝不猜成主板，§40）
 */
export function getBoardKind(code) {
    const c = String(code || '').replace(/\D/g, '');
    if (!c) return BOARD_UNKNOWN;
    if (/^(43|83|87|88|92)/.test(c)) return BOARD_BJ;
    if (/^68/.test(c)) return BOARD_STAR;
    if (/^30/.test(c)) return BOARD_GROWTH;
    if (/^(60|00|01)/.test(c)) return BOARD_MAIN;
    return BOARD_UNKNOWN;
}

/**
 * 【涨跌幅放开板】判定：科创板（688/689）/ 创业板（300/301）/ 北交所（43/83/87/88/92）。
 *
 * 用途（2026-09-21 用户要求）：早盘竞价列表把这类股票的【名字画浅灰色删除线】，
 *   一眼看出「这不是普通 10% 主板的票」—— 这三档涨跌幅是 20% / 30%，且都需额外交易权限，
 *   没权限的买不了、有权限的也要按另一套涨跌幅判断，最容易误买。
 *
 * ⚠️ 判据是【板块】，不是「涨跌幅 ≠ 10%」：主板 ST（5%）同样是「≠10%」，但不在需求范围内，
 *    故刻意不含它 —— 用 getLimitUpPct 反推会把 ST 全标上，那是错的范围。
 * ⚠️ 代码缺失 → false（不标）。宁可漏标，也不在没代码时凭股票名猜（§40）。
 *
 * @param {string} code 6 位股票代码
 * @returns {boolean}
 */
export function isHighLimitBoard(code) {
    const k = getBoardKind(code);
    return k === BOARD_STAR || k === BOARD_GROWTH || k === BOARD_BJ;
}

/**
 * 【纯函数】有没有资格拿「排名类标签」（总龙一~五 / 涨幅前十在列次数）—— 唯一实现（§6）。
 *
 * 用户口径（2026-10-24 逐字）：
 *   「10日涨幅和20日涨幅，非主板的票不做排名，只排主板的，就是我分别单独打开他们的时候，
 *    不要出现排在前十。」
 *   AskUserQuestion 选择：「排序不动，只不占名次」—— 涨幅排序仍是全市场由高到低，
 *   但名次名额只发给主板，创业板/科创板/北交所【跳过且不占位】（名次自动顺延给下一只主板）。
 *   这与 2026-10-07 龙标签的既有口径完全一致：「只排主板的，但是它们的十日涨幅排序不变」。
 *
 * ✅ 有资格：沪主板（60）/ 深主板（00、01）、**代码缺失**。
 * ❌ 无资格：创业板（30）、科创板（68）、北交所（43/83/87/88/92）—— 即 isHighLimitBoard 的全集。
 *
 * §10 红线：代码缺失 ⇒ getBoardKind 返回 BOARD_UNKNOWN ⇒ **算有资格**。
 *   理由（与 dragon-rank.js#isDragonBoardEligible 同一条）：判不出板块 ≠ 判出「不是主板」，
 *   把「没查到」当成「非主板」会静默把一只本该有名次的票踢出前十，那比「多给一次名次」危险得多。
 *
 * ⚠️ 判据只认代码前缀（getBoardKind），⛔ 绝不按股票名猜板块（§40）。
 *
 * @param {string} code 6 位股票代码（缺失 / 空串 = 未知 ⇒ 有资格）
 * @returns {boolean} true = 可以占名次
 */
export function isMainBoardRankEligible(code) {
    // isHighLimitBoard 的补集：创业板 / 科创板 / 北交所 = 无资格；主板与「未知」= 有资格。
    return !isHighLimitBoard(code);
}

/** 股票名是否 ST（含 *ST / ST / S*ST 等写法） */
export function isStStockName(stockName) {
    if (!stockName) return false;
    return /\*?\s*ST/i.test(String(stockName));
}

/**
 * 取涨停幅度（%）——只依赖代码与股票名，不做任何请求（Data 层职责外的纯计算）。
 * @param {string} code - 6 位股票代码（可为空）
 * @param {string} [stockName] - 股票名（用于 ST 判定）
 * @returns {number} 涨停幅度（%）
 */
export function getLimitUpPct(code, stockName) {
    const c = String(code || '').replace(/\D/g, '');
    if (!c) return isStStockName(stockName) ? LIMIT_ST : LIMIT_MAIN;
    // 板块前缀表只在 getBoardKind 里存一份（§6）；这里只做「板块 → 幅度」映射。
    switch (getBoardKind(c)) {
        case BOARD_BJ: return LIMIT_BJ;
        case BOARD_STAR:
        case BOARD_GROWTH: return LIMIT_GROWTH;
        // 主板 + 未知段：改造前这两支完全同码（都是「ST 5% 否则 10%」），行为不变
        default: return isStStockName(stockName) ? LIMIT_ST : LIMIT_MAIN;
    }
}

/**
 * 竞价涨幅是否【物理越界】—— 即「这个数一定是错的」。
 *
 * 判据（唯一实现 §6）：|pct| > 该股涨停幅度 + AUCPCT_MAX_ROUND_OVER。
 * 用途有两处，共用这一份判据，⛔ 不许各写一遍：
 *   ① 前端 isAuctionYiZi —— 越界值【不判一字】（它是坏数据，不是一字）；
 *   ② worker 写库前 —— 越界值【丢弃】（不写进 market_metrics，避免污染趋势图与选股）。
 *
 * §10：缺数据（null / 空串 / 非数）→ **false**。「没读到」与「读到坏值」是两回事，
 *   混用会把「无数据」也当成「坏值」处理，静默丢掉合法数据。
 *
 * ⚠️ 已知的【唯一】假阳性类别（全库 54914 行实测，恰好 6 行，2026-03-06~10-12）：
 *   **新股 / 次新股【上市后前 5 个交易日不设涨跌幅限制】**（全面注册制后主板同样适用）——
 *   这些天生就该超出板块幅度，不是坏值：
 *     长裕集团 603407 05-12 −12.89% / 嘉德利 603435 05-22 +458.38%、05-25 −15.41%
 *     / 惠康科技 001237 05-22 +87.74%、05-25 −11.45% / 托伦斯 301583 07-10 +800.00%
 *   ⇒ 后果：这类票当日**不再被判「竞价一字」**（在此之前它们会被判成买不进而跳过龙位）。
 *   ⇒ 定调：这是**可接受的有界副作用**（7 个月 6 行，且「次新首日涨停」本身没有「一字买不进」
 *     的实盘含义）；换来的是「坏值 ⇒ 成片漏选真龙一」这个**系统性错误**被彻底掐断。
 *     本函数是纯函数、拿不到上市日期，故不做次新豁免（⛔ 不为此引入新的数据依赖，§32/§36）。
 *
 * ⚠️ 两个调用点对「下界」的敏感度不同（不影响正确性，但排查时要知道）：
 *   · isAuctionYiZi 只用【上界】—— 负的越界值本来就不会被判一字；
 *   · worker 写库闸门【上下界都丢】，因为趋势图/徽标展示任何方向的坏值都是错的。
 *
 * @param {number|string|null} pct 竞价涨幅（数字或 '+16.74%' 这类字符串）
 * @param {string} [code] 6 位股票代码（决定涨停幅度）
 * @param {string} [stockName] 股票名（ST 判定用）
 * @returns {boolean} true = 物理不可能，必为坏值
 */
export function isAucPctOutOfRange(pct, code, stockName) {
    const n = parseAucPct(pct);
    if (n === null) return false;
    const hi = getLimitUpPct(code, stockName) + AUCPCT_MAX_ROUND_OVER;
    return n > hi || n < -hi;
}

/** 解析竞价涨幅字符串（'+10.02%' / '-7.71%' / 10.02 / null）→ number|null。解析不出来返回 null（绝不退化成 0）。 */
export function parseAucPct(raw) {
    if (raw === null || raw === undefined || raw === '') return null;
    const n = Number(String(raw).replace('%', '').replace('+', '').trim());
    return isFinite(n) ? n : null;
}

/**
 * ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 二修 · 9/16 国芳 / 11/2 新华 没灰化] ★★
 * 把某日 `market_metrics(scope='auction')` 的行建成 `name -> 竞价涨幅(%)` 的全日 Map（⛔ 只收有值的）。
 *
 * 为什么必须有这一份：决策看板的 `rows` 来自「当日正式列表 / 灰行补位」，**不是全市场**；
 * 抱团票（尤其是 20 日补位 / 市场总龙）可能不在那个列表里 ⇒ 只看行内 `auc_pct_chg` 会读到 null，
 * 于是「竞价跌停」判不出来（9/16 国芳、11/2 新华就是这么漏掉的）。§6：竞价涨幅只解析一次。
 *
 * @param {Array<{stock?:string, auc_pct_chg?:string|number, aucPctChg?:string|number}>|null} rows
 * @returns {Map<string, number>|null} 空 / 无 rows ⇒ null（= 判不出，⛔ 不伪造成空 Map）
 */
export function buildAuctionPctMap(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const m = new Map();
    rows.forEach(function(r) {
        if (!r || !r.stock) return;
        const nm = String(r.stock).trim();
        if (!nm) return;
        const v = parseAucPct(r.auc_pct_chg !== undefined && r.auc_pct_chg !== null
            ? r.auc_pct_chg : r.aucPctChg);
        if (v === null) return;              // §10：缺数据 ≠ 0
        m.set(nm, v);
    });
    return m.size > 0 ? m : null;
}

/**
 * 竞价涨幅的唯一取值口径：全日 Map 优先 → 当日行字段兜底 → null（§10 判不出）。
 * @param {Map<string, number>|null} map     `buildAuctionPctMap` 的结果
 * @param {string} name
 * @param {number|string|null} rowAucPct    当日行里的竞价涨幅（可为字符串）
 * @returns {number|null}
 */
export function resolveAuctionPct(map, name, rowAucPct) {
    if (map && typeof map.get === 'function' && name) {
        const v = map.get(String(name).trim());
        if (typeof v === 'number' && isFinite(v)) return v;
    }
    const n = parseAucPct(rowAucPct);
    return n === null ? null : n;
}

/**
 * 竞价涨幅【展示文本】（与 parseAucPct 配对：一个解析、一个格式化，§6 单一实现）。
 * 口径与早盘竞价看板完全一致：正数补 '+'、固定 2 位小数（如 '+1.20%' / '-2.60%' / '0.00%'）。
 *
 * §10 红线：null / undefined / 非数（= 缺数据）一律返回【空串】，
 *   ⛔ 绝不当成 0 —— 那会把「没查到」画成「平开」。
 * @param {number|string|null} v 竞价涨幅（数字或已解析的字符串）
 * @returns {string} 可展示文本；缺数据 → ''
 */
export function formatAucPct(v) {
    const n = parseAucPct(v);
    if (n === null) return '';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
}

/**
 * 竞价一字判定：竞价涨幅是否达到该股涨停幅度。
 * 无竞价涨幅字段 → false（不做任何猜测，避免把"没数据"显示成一字）。
 *
 * 🔴 [AUC-SANE 2026-10-12 用户口径] 越界值（物理不可能）**一律不判一字**。
 *   用户原话：「把那个时代万恒的竞价涨幅 16.7% 彻底从根源解决掉，这样就不会错误选择
 *   紫竹高科龙二了。导致真的龙一没有被选到。」
 *   背景：numcat 给 时代万恒(600241) 写了个 +16.74%（真实只有 +6.12%，主板涨停 10%），
 *   而旧判据「pct ≥ 涨停幅度」让它命中 ⇒ 被当成【竞价一字·买不进】跳过 ⇒ 真龙一漏选。
 *   ⇒ 现在只认「恰好落在涨停价上」（含四舍五入容差），越界的一律视为坏数据弃权。
 *   ⚠️ 与「缺数据 → false」是【两个不同的弃权理由】，但结论一致且都安全：
 *      它们都**不会**把一个坏值当成「一字」而把真龙一挤掉（§10 不拿坏数据下结论）。
 *   ⛔ 判据只有一处（isAucPctOutOfRange），worker 写库前用的是同一份（§6 单一真相）。
 *
 * @param {object} item - 竞价行（含 stock / auc_pct_chg / code 等）
 * @param {string} [code] - 股票代码；不传则用 item.code
 * @returns {boolean}
 */
export function isAuctionYiZi(item, code) {
    if (!item || !item.stock) return false;
    const pct = parseAucPct(item.auc_pct_chg || item.aucPctChg || '');
    if (pct === null) return false;
    const name = String(item.stock).trim();
    const cd = code || item.code || '';
    if (isAucPctOutOfRange(pct, cd, name)) return false;
    return pct + EPS >= getLimitUpPct(cd, name);
}

/**
 * 批量构建「竞价一字」股票名集合（供题材分组排序使用）。
 * @param {object[]} list - 行列表
 * @param {(item:object)=>string} [codeOf] - 取代码函数（缺省用 item.code）
 * @returns {Set<string>} 一字股名称集合（trim）
 */
export function buildYiZiSet(list, codeOf) {
    const set = new Set();
    if (!list || list.length === 0) return set;
    list.forEach(function(it) {
        if (!it || !it.stock) return;
        const name = String(it.stock).trim();
        if (!name) return;
        const cd = codeOf ? codeOf(it) : (it.code || '');
        if (isAuctionYiZi(it, cd)) set.add(name);
    });
    return set;
}

/**
 * 【核心】某个涨幅是否触及该股的涨停 / 跌停（与「这个涨幅是竞价的还是收盘的」无关）。
 *
 * ⚠️ 竞价口径与收盘口径【刻意共用这一个核心】：涨跌停幅度只有一份口径（§6），
 *    改一处两边同时生效；分成两份迟早会分叉（2026-09-22「涨跌停」看板要用竞价口径时验证过）。
 *
 * @param {*} pct 涨幅：number 或 '+9.98%' 这类字符串
 * @param {string} [code] 6 位股票代码（缺省兜底主板 10%）
 * @param {string} [stockName] 股票名（用于 ST 判定）
 * @returns {'up'|'down'|null}
 */
export function getLimitStateByPct(pct, code, stockName) {
    const n = (typeof pct === 'number')
        ? (isFinite(pct) ? pct : null)
        : parseAucPct(pct);
    if (n === null) return null;
    const limit = getLimitUpPct(code, stockName);
    if (n + EPS >= limit) return 'up';
    if (n - EPS <= -limit) return 'down';
    return null;
}

/**
 * 【竞价】涨停 / 跌停判定（2026-09-22 新增，「涨跌停」看板用）。
 *
 * 判据 = 9:25 集合竞价的涨幅（auc_pct_chg）是否打在该股的涨跌停价上：
 *   · 'up'   → 竞价就涨停（含「竞价一字」这类一字板）
 *   · 'down' → 竞价就跌停
 *   · null   → 都没触及，**或没有竞价涨幅数据**（⛔ 绝不退化成 'up'/'down'，§10）
 *
 * @param {*} aucPct 竞价涨幅：number 或 '+10.02%' / '-9.97%' 这类字符串
 * @param {string} [code] 6 位股票代码
 * @param {string} [stockName] 股票名（用于 ST 判定）
 * @returns {'up'|'down'|null}
 */
export function getAuctionLimitState(aucPct, code, stockName) {
    return getLimitStateByPct(aucPct, code, stockName);
}

/**
 * 【收盘】涨停 / 跌停判定（2026-09-11 新增，用于「收盘停板」蚂蚁线标记与同题材统计）。
 *
 * 与 isAuctionYiZi（竞价口径）严格区分：本函数只看【收盘涨幅】。
 *   · 竞价一字 = 9:25 竞价报价就打在涨停价上（实线红线，盘中信号）；
 *   · 收盘涨停 = 全天走完后收在涨停价（红色蚂蚁线，收盘结果）。
 * 两者可以同时成立（竞价一字往往收在涨停），视觉上由调用方决定优先级，本模块只出判定。
 *
 * 涨停幅度复用 getLimitUpPct（按板块/ST），容差同样复用 EPS：
 *   收盘涨停：pct + EPS >= +幅度（涨停价四舍五入到分 → 实测 +9.88% / +9.97% 都算涨停）
 *   收盘跌停：pct - EPS <= -幅度（跌停同理，实测 -9.97% 算跌停）
 *
 * @param {*} closePct - 收盘涨幅：number 或 '+9.98%' / '-9.97%' 这类字符串
 * @param {string} [code] - 6 位股票代码（缺省兜底主板 10%）
 * @param {string} [stockName] - 股票名（用于 ST 判定）
 * @returns {'up'|'down'|null} 'up'=收盘涨停 / 'down'=收盘跌停 / null=都不是或没有涨幅数据
 *          ⚠️ 无数据一律返回 null，绝不把「没数据」当成「没涨停」以外的任何东西（§10）。
 */
export function getCloseLimitState(closePct, code, stockName) {
    return getLimitStateByPct(closePct, code, stockName);
}

/**
 * 【收盘】股票名字体颜色档位（2026-09-11 新增）。
 *
 * 需求：收盘涨幅 > 0 → 股票名红色；< 0 → 绿色；= 0 → 保持默认色（黑）；
 *      早盘一律默认色（此时 change_pct 只是 9:25 竞价副本，不是收盘结果）。
 * 与 getCloseLimitState（是否停板）是两件事：本函数只表「涨跌方向」，不看幅度阈值。
 *
 * ⚠️ 【闸门内置、缺省即不上色】—— 这是刻意的安全设计：
 *    闸门条件（题材模式 + 该日已是收盘口径）必须写在函数里，而不是靠每个调用方记得加 if。
 *    ctx 缺失 / byTopic=false / closeWindow=false 一律返回 null → 保持默认黑。
 *    这样「忘了传 ctx」的后果是「不上色」（安全方向），绝不会变成「用竞价副本冒充收盘结果」。
 *    closeWindow = isAuthoritativeCloseReached(date)（北京 16:05 起才为 true）。
 *
 * ⚠️ 无数据（null / '' / 非数）同样返回 null，绝不把「没数据」着色（§10）。
 *
 * @param {*} closePct - 收盘涨幅：number 或 '+1.23%' / '-2.34%' 这类字符串
 * @param {{byTopic?:boolean, closeWindow?:boolean}} ctx - 显示闸门；缺任一项 → null
 * @returns {'up'|'down'|null} 'up'=红（涨）/ 'down'=绿（跌）/ null=默认色（平盘 / 无数据 / 未到收盘口径）
 */
export function getCloseNameTone(closePct, ctx) {
    if (!ctx || !ctx.byTopic || !ctx.closeWindow) return null;
    const pct = (typeof closePct === 'number')
        ? (isFinite(closePct) ? closePct : null)
        : parseAucPct(closePct);
    if (pct === null || pct === 0) return null;
    return pct > 0 ? 'up' : 'down';
}
