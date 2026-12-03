// auction-pull-window.js — 竞价数据「拉取窗口」单一真相（Logic 层）
//
// 【为什么需要这个模块】
// 改造前首屏 `pullAuctionFromTable()` 无条件全表拉取三张大表：
//   auction_watchlist 11600 行(12 页) + market_metrics(scope=auction) 7225 行(8 页)
//   + market_metrics(scope=hot) 2317 行(3 页) = 23 次【串行】HTTP。
// Supabase 单次响应上限 1000 行（页数无法消灭），实测单页 0.7~2.0s
//   → 早盘 9:25 打开页面要冻结 25~40 秒才出数据，这正是「数据源没法及时显示」的根因。
//
// 【本模块的方案】两阶段拉取，既不牺牲数据完整性，也不拖慢首屏：
//   阶段①（阻塞）：只拉最近 N 个自然日 —— 覆盖趋势图(5 交易日) / 竞昨并行 /
//                   龙头排位 / 竞价口径反解 全部诉求，约 5 页并发请求 ≈ 2 秒。
//   阶段②（后台）：更早的历史在空闲时补齐，完成后再 emit 一次刷新。
//   兜底：用户切到窗口外的日期时，`ensureAuctionDateDataLoaded` 单独补拉那一天。
//
// 【§11 删除安全声明】本模块只影响「读」的范围。所有写路径都是按日期的 patch/upsert，
// 因此「内存里没有某天」绝不会导致云端那天的行被删除。
import { pullAuctionMarketDataForDate, _isAuctionWatchlistIndexReady } from '../../data/watchlist-and-metrics.js';
import { pullAuctionFromTable } from '../../data/auction-data.js';
import { state } from '../app-state.js';
import { _emit } from '../../stores/eventBus.js';
import { _dbgLog } from '../../data/debug-log.js';

/**
 * 首屏拉取窗口：最近多少个【自然日】。
 * 取 30 而不是 10：10 个自然日遇到长假（国庆/春节）会掉出 5 个交易日，
 * 导致趋势图近 5 日缺腿；30 天足以覆盖任意假期，且行数仍控制在 ~5 页内。
 */
export const AUCTION_RECENT_WINDOW_DAYS = 30;

/** 北京时区当日 YYYY-MM-DD（与 goToday() 同口径，不用 UTC 避免跨日错位） */
export function beijingTodayStr() {
    const d = new Date();
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
}

/**
 * 北京时区当前 HH:MM（'09:26' / '15:03'）。
 * ★ [DEV-BASIS 2026-11-24] 判「收盘了没有 ⇒ 偏离值该不该切回收盘口径」用。
 *   ⛔ 不要用 `new Date().getHours()` 直接取：那取的是【本机时区】，与「北京」不是一回事。
 *   ⛔ 也不要用 UTC（会差 8 小时，15:00 收盘会被判成 07:00 还没收盘）。
 */
export function beijingNowHHMM() {
    const d = new Date();
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return local.toISOString().slice(11, 16);
}

/** 首屏窗口起点日期：今天往前推 AUCTION_RECENT_WINDOW_DAYS 个自然日 */
export function getAuctionRecentSinceDate() {
    const now = new Date();
    const base = new Date(now.getTime() - AUCTION_RECENT_WINDOW_DAYS * 86400000);
    const local = new Date(base.getTime() - base.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
}

/** [POOL-RANGE 2026-12-04] 日期 +1 天（YYYY-MM-DD），把「闭区间最后一天」转成 range 的 until 开区间 */
function _shiftOneDay(dateStr) {
    const t = new Date(String(dateStr) + 'T00:00:00Z');
    t.setUTCDate(t.getUTCDate() + 1);
    return t.toISOString().slice(0, 10);
}

// ===== 老日期按天补拉（用户切到窗口外日期时的兜底）=====
const _inflightDates = new Set();
const _loadedOnce = new Set();
/** ★ [LOADED-MEMO 2026-12-04] 每个日期最后一次补拉时间：半截数据重拉时的节流（§32 同一天 5s 内不重复打） */
const _lastAttemptAt = new Map();
/** ★ [EMPTY-RETRY 2026-12-03] 已经向云端确认过「这一天确实 0 行」的日期。
 *  只有确认过的空数组才算「已加载」；未确认的空数组可能是读失败被写的空壳，必须允许重试（§10）。 */
const _emptyConfirmed = new Set();
/** [POOL-WINDOW-LOAD] 候选池窗口里「已经尝试补拉过」的日期（⛔ 失败也记账，避免重复请求） */
const _poolTried = new Set();
/** [POOL-WINDOW-LOAD] 正在补拉的日期 -> Promise（并发调用共享同一次请求，§32） */
const _poolInflight = new Map();

/**
 * 确保某个日期的竞价数据已在内存；没在就单独拉这一天。
 * 幂等 + 单飞（同一天并发调用只会产生一次网络请求，§32 禁止重复请求）。
 * @param {string} date - YYYY-MM-DD
 * @returns {Promise<boolean>} 本次是否真的拉取了（false = 内存已有，无需请求）
 */
export async function ensureAuctionDateDataLoaded(date) {
    if (!date) return false;
    // ★★ [LOADED-MEMO 2026-12-04 · 用户报障「所有历史日期的常规组都不显示，刷新才偶尔有」] ★★
    //   旧实现第一行是 `if (_loadedOnce.has(date)) return false;` —— 这个「已加载」记账是
    //   **会话级、永不失效**的，而它可能在下列半截状态就被写入：
    //     · watchlist 读失败、metrics 读成功 ⇒ 只写进影子行（正式索引为空）；
    //     · 云端瞬时返回 0 行 ⇒ 记成「空日」；
    //     · 拉取被网络中断，但调用方仍按成功记一笔。
    //   之后无论用户怎么切日期 / 重新进入看板，这一天都不会再拉 —— 常规组（只认正式名单）
    //   整块消失，而龙头组 / 20 日补 / 30 日补走的是别的表，照样慢慢出现 ⇒ 「像数据层坏了」。
    //   ✅ 按 §6「内存才是唯一事实」：记账与当前内存不一致 ⇒ 作废记账并允许重拉；
    //      只有【有正式行且索引就绪】或【云端确认过的真·空日】才算真正已加载。
    const cached = state._auctionMemCache && state._auctionMemCache[date];
    const _formalIndexReady = _isAuctionWatchlistIndexReady(date);
    const _usableRows = Array.isArray(cached) && cached.length > 0 && _formalIndexReady;
    const _confirmedEmpty = Array.isArray(cached) && cached.length === 0 && _emptyConfirmed.has(date);
    // ★ [ONLY-OBS-SHELLS 2026-12-04] 「当天/某日云端当前只有观察组继承壳」是合法状态（9:25 名单
    //   还没生成），不是半截失败 ⇒ 视为可用，避免每 5s 重拉一次（否则 refresh 事件会自激）。
    const _onlyObsShells = Array.isArray(cached) && cached.length > 0 &&
        cached.every(function (r) { return r && r.obsAutoAdded === true; });
    if (_usableRows || _confirmedEmpty || _onlyObsShells) {
        _loadedOnce.add(date);
        return false;
    }
    if (_loadedOnce.has(date)) {
        _dbgLog('[AUCTION-DATE-LOADER] date=' + date + ' 「已加载」记账与内存不一致（rows=' +
            (Array.isArray(cached) ? cached.length : 'none') + ' indexReady=' + _formalIndexReady +
            '）⇒ 作废，允许重拉');
        _loadedOnce.delete(date);
    }
    if (Array.isArray(cached) && cached.length > 0) {
        _dbgLog('[AUCTION-DATE-LOADER] date=' + date + ' 有内存行但正式索引未就绪 ⇒ 重新补拉（不静默当已加载）');
        // 半截数据重拉节流：同一天 5s 内最多一次（切日期 + 刷新事件可能连着触发，§32）
        const _now = Date.now();
        if (_now - (_lastAttemptAt.get(date) || 0) < 5000) return false;
        _lastAttemptAt.set(date, _now);
    }
    if (_inflightDates.has(date)) return false;
    _inflightDates.add(date);
    try {
        await pullAuctionMarketDataForDate(date);
        // 拉完看结果：非空 = 正常；仍是空数组 = 云端确实 0 行（本次已真实确认过）。
        const now = state._auctionMemCache && state._auctionMemCache[date];
        if (Array.isArray(now) && now.length === 0) _emptyConfirmed.add(date);
        _loadedOnce.add(date);
        return true;
    } catch (e) {
        // §10：失败不许伪装成空数据——不标记已加载，下次还能重试
        _dbgLog('[AUCTION-DATE-LOADER] date=' + date + ' 补拉失败: ' + (e && e.message || e));
        return false;
    } finally {
        _inflightDates.delete(date);
    }
}

/**
 * ★★ [POOL-WINDOW-LOAD 2026-11-30 用户报障「选股侧和早盘竞价看板的股票列表不同步」]
 * 按需把【一串历史日期】的名单补进内存 —— 「20日 / 30日涨幅补位」的候选池唯一入口。
 *
 * ── 为什么必须有它（7-23 星网锐捷实证）─────────────────────────────────────────────
 *   `20日涨幅前五补位`（range20-leaders.js）与 `30日补位`（range30-leaders.js）的候选池
 *   = 「近 20 / 30 个交易日【每天的正式名单】并集」，而它们只从内存读
 *   （`_getAuctionFormalRowsForDate` → `state._auctionMemCache[date]`）。
 *   内存里有什么？首屏只拉最近 AUCTION_RECENT_WINDOW_DAYS(30) 个自然日 + 一次「更早历史」
 *   后台补齐（OLDER_EXTRA_DAYS）；**切到窗口外的历史日时，`ensureAuctionDateDataLoaded` 只补那一天**。
 *   ⇒ 复盘 07-23 时，它的 20 日窗口（06-26~07-23）一天都不在内存
 *   ⇒ `pool.length === 0` ⇒ 补位区块「本次不产出」（连空结论都不发布）
 *   ⇒ 星网锐捷（07-23 20日涨幅 81.42%、**全池第 4 / 主板第 3**、窗口内真名单 10 天）
 *      永远不会被补进看板，而题材量比买点侧走云端 `stock_range20_pct`（929 行全市场）照样能选到它
 *   ⇒ 用户看到「买点侧有、看板没有」，直觉判断「数据层是对的，但是显示不出」——**判断完全正确**。
 *
 * ── 语义（三条都别动）──────────────────────────────────────────────────────────────
 *   · 幂等：已在内存的日期一个请求都不发（判据 = 内存里有该日数组，与 ensureAuctionDateDataLoaded 同源）；
 *   · 会话内每个日期【只尝试一次】：拉失败也记账（⛔ 不重试，避免每次渲染重打一轮 REST，§32）；
 *   · 只补【候选池窗口】那些日期，⛔ 不顺手补探测期：腿原料走云端结果表（stock_range20_pct /
 *     stock_daily_pct），不需要那 45 / 60 天的名单。
 *
 * @param {Iterable<string>} dates 需要就绪的日期（YYYY-MM-DD）
 * @param {{concurrency?:number, label?:string}} [opts]
 * @returns {Promise<{asked:number, loaded:number, notLoaded:number}>} notLoaded = 试过但没进内存（失败 / 云端确实没行）
 */
export async function ensureAuctionDatesLoaded(dates, opts) {
    const o = opts || {};
    const uniq = [];
    const seen = new Set();
    for (const d of (dates || [])) {
        if (!d || seen.has(d)) continue;
        seen.add(d);
        uniq.push(d);
    }
    // 已在内存的日期直接跳过（0 请求）；_loadedOnce 只对「内存里确实没有数组」的日期记账
    // ★ [INDEX-CONSISTENCY 2026-12-04] 有数组但正式成员索引未就绪也算「缺」：候选池要的是
    //   正式名单，半截数据（只有 metrics 影子行）会直接让 20/30 日补位算成 0。
    const miss = uniq.filter(function (d) {
        if (!(state._auctionMemCache && Array.isArray(state._auctionMemCache[d]))) return true;
        return !_isAuctionWatchlistIndexReady(d);
    });
    if (miss.length === 0) return { asked: 0, loaded: 0, notLoaded: 0 };

    // ★★ [POOL-RANGE 2026-12-04 用户报障「历史日期的 20日补 / 30日补加载很慢」] ★★
    //   旧实现逐天 ensureAuctionDateDataLoaded：每天 watchlist + metrics + hot = 最多 90 条请求，
    //   手机弱网下就是「一块一块慢慢挤出来」。候选池只要这些天的名单 ⇒ 一次【区间读】，
    //   请求数从 O(天数) 降到 O(页数)（§32）。
    if (miss.length >= 3) {
        const sorted = miss.slice().sort();
        const since = sorted[0];
        const until = _shiftOneDay(sorted[sorted.length - 1]);
        try {
            await pullAuctionFromTable({ sinceDate: since, untilDate: until, concurrency: 2 });
        } catch (e) {
            _dbgLog('[POOL-WINDOW-LOAD] ' + (o.label || '') + ' 区间补拉失败 ' + since + '~' + until +
                ': ' + (e && e.message || e));
        }
        // 本会话对这些日期只尝试一次（失败也记账，§32 不在每次渲染重打一轮）
        sorted.forEach(function (d) { _poolTried.add(d); });
        const loadedRange = miss.filter(function (d) {
            return state._auctionMemCache && Array.isArray(state._auctionMemCache[d]) &&
                _isAuctionWatchlistIndexReady(d);
        }).length;
        const notLoadedRange = miss.length - loadedRange;
        _dbgLog('[POOL-WINDOW-LOAD] ' + (o.label || '') + ' 缺 ' + miss.length + ' 天 ⇒ 区间读 ' +
            since + '~' + until + '，就绪 ' + loadedRange + ' 天' +
            (notLoadedRange > 0 ? '，无数据/未就绪 ' + notLoadedRange + ' 天' : ''));
        return { asked: miss.length, loaded: loadedRange, notLoaded: notLoadedRange };
    }
    const conc = Math.max(1, Math.min(6, Number(o.concurrency) || 4));
    let loaded = 0;
    let cursor = 0;
    async function worker() {
        for (;;) {
            const i = cursor++;
            if (i >= miss.length) return;
            const d = miss[i];
            // 另一个并发调用已经在拉这一天 ⇒ 共享同一个 Promise，⛔ 不再打第二次（§32）
            const flying = _poolInflight.get(d);
            if (flying) { await flying; continue; }
            if (_poolTried.has(d)) continue;          // 本会话已试过 ⇒ 不再打第二轮
            _poolTried.add(d);
            const job = (async function () {
                try {
                    if (await ensureAuctionDateDataLoaded(d)) loaded++;
                } catch (e) {
                    // ensureAuctionDateDataLoaded 自己已按 §10 吞掉异常并返回 false，这里只兜极端情况
                    _dbgLog('[POOL-WINDOW-LOAD] ' + d + ' 补拉异常: ' + (e && e.message || e));
                } finally {
                    _poolInflight.delete(d);
                }
            })();
            _poolInflight.set(d, job);
            await job;
        }
    }
    const runners = [];
    for (let k = 0; k < Math.min(conc, miss.length); k++) runners.push(worker());
    await Promise.all(runners);
    // 复算「最终真的进了内存」的天数：并发调用共享同一个 Promise 时，非发起方的本地计数会是 0，
    // 按内存实际状态复算才对称（也才诚实 —— §10 不把「没进内存」报成「已加载」）。
    const loadedNow = miss.filter(function (d) {
        return state._auctionMemCache && Array.isArray(state._auctionMemCache[d]);
    }).length;
    const notLoaded = miss.length - loadedNow;
    if (loadedNow > 0 || notLoaded > 0) {
        _dbgLog('[POOL-WINDOW-LOAD] ' + (o.label || '') + ' 缺 ' + miss.length + ' 天 ⇒ 补进内存 ' + loadedNow +
            ' 天' + (notLoaded > 0 ? '，未进内存 ' + notLoaded + ' 天' : '') + '（' + miss[0] + '~' + miss[miss.length - 1] + '）');
    }
    return { asked: miss.length, loaded: loadedNow, notLoaded: notLoaded };
}

/** 供测试/诊断清空「候选池窗口已尝试」记忆（正常业务流程不需要调用） */
export function _resetPoolWindowLoadMemo() {
    _poolTried.clear();
    _poolInflight.clear();
}

/**
 * 供 UI 层调用：日期切换后把该日数据补进内存，成功后触发竞价看板重渲染。
 * @returns {Promise<boolean>} 是否拉取过（拉取过才需要 emit）
 */
export async function ensureAuctionDateAndRefresh(date) {
    const pulled = await ensureAuctionDateDataLoaded(date);
    if (pulled) _emit('auction-refresh');
    return pulled;
}

/** 仅供测试/诊断：清空「已加载」记忆（正常业务流程不需要调用） */
export function _resetAuctionDateLoaderMemo() {
    _inflightDates.clear();
    _loadedOnce.clear();
    _lastAttemptAt.clear();
    _emptyConfirmed.clear();
}
