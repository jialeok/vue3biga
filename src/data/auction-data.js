import { useAuctionStore } from '../stores/auctionStore.js';
import { state } from '../logic/app-state.js';
// ★★ [REQ-DEDUPE 2026-10-27] §32 不重复请求：同一时刻的【同一整段读取】只允许发一次。
//   实现复用 data/query-memo.js（§6 唯一实现）。⛔ TTL 传 1ms = 【纯单飞，不做缓存】：
//   只合并「同一瞬间并发」的重复调用（实测同一页 URL 出现 5ms 间隔的成对请求），
//   相隔几十毫秒以上的串行读取一律照旧重读 —— 竞价时段数据每秒都在变，
//   ⛔ 绝不用长 TTL 换取「少几个请求、但可能读到旧值」（那会污染 9:26 的选股结论）。
import { createQueryMemo } from './query-memo.js';
// ★★ [PAGED-FETCH 2026-10-27] 分页取全量的唯一实现（§6）：去掉 head+count 探测 + 第 0 页不满即结束。
import { fetchAllPages } from './paged-fetch.js';
// [AUC-VOL-GUARD 2026-11-04] 竞价量归一（假 0 ⇒ 缺失）。唯一实现在 metrics-normalize.js，⛔ 别在各处重写判断。
import { normalizeAucVolume } from './metrics-normalize.js';
// ★★ [STALE-WATCHLIST 2026-11-20] 历史日期被一次性迁移灌进来的「陈旧名单行」全局过滤（§6 唯一实现）。
//   ⛔ 不能只按某几个日期 / 某个 source 修：脏行横跨 100+ 天、4 个批次、4 种 source。
import { filterStaleWatchlistRows } from '../logic/auction/stale-watchlist-row.js';
// ★ [INDEX-EMPTY-GUARD] 名单读失败时索引落盘判据（纯函数，见该文件注释）
import { resolveWatchlistIndexWrite } from './watchlist-index-guard.js';
let _invalidateTopicCacheFn = null;
export function _setInvalidateTopicCacheFn(fn) { _invalidateTopicCacheFn = fn; }
        // ============================================================
        // 早盘竞价拆表操作：auction_watchlist + market_metrics(scope='auction')
        // 列归属：
        //   auction_watchlist：date/stock/code/volume/yest_volume/note/change_pct/topics
        //                      source/obs_auto_added/selected/bought/sold/fixed
        //   market_metrics：date/stock/code/volume/yest_volume/change_pct/time930/seal_count/scope/source
        // ============================================================
        let _getSupabaseFn = null;
export function _setGetSupabaseFn(fn) { _getSupabaseFn = fn; }
        import { _dbgLog } from './debug-log.js';

        state._auctionTableAvailable = false; // 运行时标记：auction_watchlist 表是否可用
        state._marketMetricsTableAvailable = false; // 运行时标记：market_metrics 表是否可用
        state._lastPushedAuctionStatus = '';  // 上次推送的 auction 状态签名（避免无变化时重复推送）

        // ============================================================
        // 分页拉取工具（§32/§33 性能红线）
        //
        // 【改造前】调用方各自写 `while(true) { query.range(offset, offset+999) }` 的顺序分页 ⇒
        //   auction_watchlist(11600 行) + market_metrics 两张 scope = 23 次【串行】HTTP，
        //   实测单次 0.7~2.0s → 首屏冻结 25~40 秒。（页数消灭不了：Supabase 单次上限 1000 行。）
        //
        // 【本次改造 2026-10-27】把实现收敛到 Data 层唯一助手 data/paged-fetch.js（§6）：
        //   ① 去掉 `select=*&count=exact&head=true` 的总数探测 —— 47k 行表上这一条 COUNT
        //      首屏实测 **5.8 秒**，而它唯一的作用只是算页数（见 paged-fetch.js 顶部说明）。
        //   ② 改「第 0 页不满即结束，满页才并发扇出后续页」⇒ 小结果集只要 1 条请求。
        //   ⛔ 取什么（select 列 / 过滤条件）、合并顺序、写内存语义【全部零变化】。
        // ============================================================
        const _fetchAllPages = fetchAllPages;

        function _getAuctionStore() { try { return useAuctionStore(); } catch { return null; } }

        /**
         * 从 auction_watchlist 与 market_metrics(scope='auction') 读取并合并，
         * 组装成 {date: [正式成员 rows]} 结构返回，同时把全量快照写入 _auctionMemCache。
         *
         * @param {Object} [opts]
         *   · opts.sinceDate  —— 只拉 date >= sinceDate（首屏快加载：近 30 天窗口）
         *   · opts.untilDate  —— 只拉 date <  untilDate（后台补齐：更早的历史）
         *   · opts.concurrency —— ★ [OLDER-YIELD 2026-10-26] 本次分页并发度（缺省 = _PAGE_CONCURRENCY 6）。
         *       用途：后台补齐属于「可以慢、不能抢」的任务 —— 传 2，避免和用户看盘时的请求抢连接。
         *       ⛔ 只影响"怎么取"，不影响"取什么"：行集合、合并顺序、写内存语义全部不变。
         *   两者都不传 = 全表拉取（行为同改造前）。组合使用即「窗口 + 后台」两阶段。
         *   ⚠️ §11 删除安全：本函数只做「读 + 按日期灌内存」，日期窗口变小绝不会
         *      导致云端任何一行被删除——写路径全部是按日期 patch / upsert。
         */
        /**
         * ★★ [REQ-DEDUPE 2026-10-27] 「同一整段读取」的并发单飞（§32）。
         *
         * 【为什么要它】CDP 实测一次页面加载：`auction_watchlist` 被读 **20 次**
         *   （每次 = 1 次 head+count 探测 + N 页分页），其中多对请求只相隔 **5ms**
         *   —— 那是竞价看板 / 题材量比 / 涨停池 / 健康提示几乎同时 mount 抢着调用本函数，
         *   每次都把同一份云端数据重新拉一遍。§32 红线明确禁止这种行为。
         *
         * 【为什么 TTL = 1ms 而不是 1.5s】这些是行情数据，竞价时段每秒都在变。
         *   本 memo 只做「并发合并」（同一瞬间的 N 个调用合并成 1 次网络），
         *   ⛔ 不做任何跨帧缓存 —— 相隔 >1ms 的调用一律真读，保证拿到的是当下值。
         *
         * 【§10】memo 只在【成功】时记忆；失败直接抛给每个调用方（不会变成空数据）。
         * 【幂等】本函数副作用 = 把云端行灌进 _auctionMemCache（同样输入灌同样结果），
         *   因此合并成一次执行与执行 N 次结果逐字相同。
         */
        const _pullMemo = createQueryMemo({ name: 'auction_pull', ttlMs: 1 });

        /** 仅供测试 / 诊断：清空单飞表（⛔ 正常业务流程无需调用） */
export function _resetAuctionPullMemo() { _pullMemo.reset(); }

export function pullAuctionFromTable(opts) {
            const _key = ((opts && opts.sinceDate) || '') + '|' + ((opts && opts.untilDate) || '') +
                '|' + ((opts && Number(opts.concurrency) > 0) ? Math.floor(Number(opts.concurrency)) : '');
            return _pullMemo.run(_key, function() { return _pullAuctionFromTableImpl(opts); });
        }

async function _pullAuctionFromTableImpl(opts) {
            const sinceDate = (opts && opts.sinceDate) || '';
            const untilDate = (opts && opts.untilDate) || '';
            // ★ [OLDER-YIELD 2026-10-26] 分页并发度缺省不传 ⇒ _fetchAllPages 用默认 6（首屏行为零变化）
            const _pageOpts = (opts && Number(opts.concurrency) > 0)
                ? { concurrency: Math.max(1, Math.floor(Number(opts.concurrency))) }
                : undefined;
            const sb = _getSupabaseFn();
            const result = {};
            // 阶段四 Bug 6 收尾修复：不能 _auctionMemCache = {} 重新赋值，否则会切断
            // allData.auction 与 _auctionMemCache 的引用关系（同 Bug 3 整体导入的坑）。
            // 阶段六 日期隔离修复：不再清空所有日期！改为按日期累积云端行，再通过 guard API 写入，
            // 避免单日期拉取/全表刷新清空其它日期的本地数据（日期隔离根因）。
            const cloudByDate = {};
            // 方案2：本次拉取的正式成员索引（{date: Set(stockName)}）；只覆盖云端返回的日期，
            // 未返回的本地日期保留原索引（与 _auctionMemCache 日期隔离语义一致）
            const newWatchlistIndex = {};

            // 1) 读取 auction_watchlist（正式列表成员）
            let watchlistError = null;
            // created_at 是陈旧迁移判据的必要输入（stale-watchlist-row.js）：
            // 事后人工补记的行 updated_at 可能很远，但 created_at 贴近目标日 ⇒ 必须保留。
            const _watchlistCols = 'date,stock,code,volume,yest_volume,note,change_pct,topics,source,obs_auto_added,selected,bought,sold,fixed,created_at,updated_at,updated_by';
            const _buildWatchlistQuery = () => {
                let q = sb.from('auction_watchlist').select(_watchlistCols);
                if (sinceDate) q = q.gte('date', sinceDate);
                if (untilDate) q = q.lt('date', untilDate);
                return q;
            };
            // （指标数据 / 影子记录）
            const _metricsCols = 'date,stock,code,volume,yest_volume,change_pct,time930,seal_count,auc_pct_chg,um_vol,open_bid_pct,auc_vol_ratio,auc_turnover,source';
            const _buildMetricsQuery = () => {
                let q = sb.from('market_metrics').select(_metricsCols).eq('scope', 'auction');
                if (sinceDate) q = q.gte('date', sinceDate);
                if (untilDate) q = q.lt('date', untilDate);
                return q;
            };
            const _buildHotQuery = () => {
                let q = sb.from('market_metrics')
                    .select('date,stock,volume,yest_volume,change_pct')
                    .eq('scope', 'hot');
                if (sinceDate) q = q.gte('date', sinceDate);
                if (untilDate) q = q.lt('date', untilDate);
                return q;
            };
            // ⚠️【取数与合并必须分离】三张表【并发】取回，但合并必须严格按
            // watchlist → metrics(auction) → metrics(hot) 顺序：
            // watchlist 建行是全量赋值，若它排在 metrics 之后会把已合并的竞价指标整行覆盖掉。
            let watchlistRows = [];
            let metricsRows = [];
            let hotRows = [];
            let metricsError = null;
            let hotError = null;
            await Promise.all([
                (async function() {
                    try {
                        watchlistRows = await _fetchAllPages(_buildWatchlistQuery, _pageOpts);
                        state._auctionTableAvailable = true;
                    } catch (e) {
                        watchlistError = e;
                        state._auctionTableAvailable = false;
                    }
                })(),
                (async function() {
                    try {
                        metricsRows = await _fetchAllPages(_buildMetricsQuery, _pageOpts);
                        state._marketMetricsTableAvailable = true;
                    } catch (e) {
                        metricsError = e;
                        state._marketMetricsTableAvailable = false;
                    }
                })(),
                (async function() {
                    try {
                        hotRows = await _fetchAllPages(_buildHotQuery, _pageOpts);
                    } catch (e) {
                        hotError = e;
                    }
                })()
            ]);

            // ★★ [STALE-WATCHLIST 2026-11-20] 读后立刻剔除陈旧迁移行，再建行 / 建正式成员索引。
            //   顺序不能反：索引一旦收进 300+ 只，getTodayGroupList 会把它们全当正式成员上屏。
            //   §10：这是「过滤明确的迁移脏行」，不是读失败兜底；watchlistError 仍按原逻辑上报。
            watchlistRows = filterStaleWatchlistRows(watchlistRows);

            // ---- ① 合并 auction_watchlist（正式列表成员）----
            watchlistRows.forEach(function(row) {
                if (!cloudByDate[row.date]) cloudByDate[row.date] = {};
                const key = (row.stock || '').trim();
                if (!key) return;
                cloudByDate[row.date][key] = {
                    stock: row.stock,
                    code: row.code || '',
                    volume: row.volume || '',
                    yest_volume: row.yest_volume || '',
                    yestVolume: row.yest_volume || '', // camelCase 别名，供渲染代码兼容
                    note: row.note || '',
                    change_pct: row.change_pct || '',
                    changePct: row.change_pct || '', // camelCase 别名，供渲染代码兼容
                    topics: row.topics || '',
                    source: row.source || 'manual',
                    obs_auto_added: row.obs_auto_added || false,
                    obsAutoAdded: row.obs_auto_added || false,
                    selected: row.selected || false,
                    bought: row.bought || false,
                    sold: row.sold || false,
                    fixed: row.fixed || false,
                    // 【§6 行身份 · 2026-09-30】来自 auction_watchlist 表 = 正式成员/观察组成员。
                    // 与 watchlist-and-metrics.js 同口径显式写 false（影子行在该文件同名分支写 true）。
                    shadowRow: false
                };
                if (!newWatchlistIndex[row.date]) newWatchlistIndex[row.date] = new Set();
                // §6：obs_auto_added 观察股不计入正式成员索引
                if (!row.obs_auto_added) newWatchlistIndex[row.date].add(key);
            });

            // ---- ② 合并 market_metrics(scope='auction')（影子记录/指标数据）----
            metricsRows.forEach(function(row) {
                    if (!cloudByDate[row.date]) cloudByDate[row.date] = {};
                    const key = (row.stock || '').trim();
                    if (!key) return;
                    const existing = cloudByDate[row.date][key];
                    if (existing) {
                        // 该股票同时在 watchlist 里：补充 metrics 特有字段（time930/seal_count），
                        // 并仅在 watchlist 行的 volume/yest_volume 为空时回退取 metrics 的值。
                        // 【BUG-FIX】worker morning 把 watchlist 的 volume/yest_volume 写成空串，
                        // 真实值只写到了 market_metrics；如果这里不回退，刷新后趋势图会读空值消失。
                        // 注意：change_pct 不再走回退——它已改为以 market_metrics 为唯一权威（见下方权威模型块）。
                        if (row.time930 !== undefined && row.time930 !== null && row.time930 !== '') existing.time930 = row.time930;
                        if (row.seal_count !== undefined && row.seal_count !== null && row.seal_count !== '') existing.seal_count = row.seal_count;
                        // ★ [AUC-VOL-GUARD 2026-11-04] 先归一：0 但量比>0 = 上游未就绪的假 0 ⇒ 当缺失（§10）。
                        //   ① 归一后为空（假 0）且 watchlist 行里也是 0 ⇒ 把 watchlist 的 0 一并清掉
                        //      （watchlist 没有 auc_vol_ratio 列，判不了真假 —— 只能以 metrics 为准）；
                        //   ② 归一后是真值 ⇒ 仅在 watchlist 行为空时回退填充（原逻辑不变）。
                        const _mv = normalizeAucVolume(row.volume, row.auc_vol_ratio);
                        if (_mv === null) {
                            if (existing.volume !== undefined && existing.volume !== null &&
                                String(existing.volume).trim() !== '' && Number(existing.volume) === 0) {
                                existing.volume = '';
                            }
                        } else if (_mv !== undefined && String(_mv).trim() !== '' &&
                            (!existing.volume || String(existing.volume).trim() === '')) {
                            existing.volume = _mv;
                        }
                        if (row.yest_volume !== undefined && row.yest_volume !== null && String(row.yest_volume).trim() !== '' &&
                            (!existing.yest_volume || String(existing.yest_volume).trim() === '')) {
                            existing.yest_volume = row.yest_volume;
                            existing.yestVolume = row.yest_volume; // camelCase 别名同步
                        }
                        // 【权威模型 / Phase 3】当天涨幅以 market_metrics(scope='auction').change_pct 为唯一权威。
                        // worker 与「获取涨幅」按钮都写它（patchAuctionFieldBatch→metricsPatch），后写者胜。
                        // market_metrics 非空即覆盖合并行，不再 only-if-empty 回退到 watchlist 行。
                        if (row.change_pct !== undefined && row.change_pct !== null && String(row.change_pct).trim() !== '') {
                            existing.change_pct = row.change_pct;
                            existing.changePct = row.change_pct; // camelCase 别名同步
                        }
                        // 竞价指标字段（仅 market_metrics 有，watchlist 行无这些列，直接补值）
                        if (row.auc_pct_chg !== undefined && row.auc_pct_chg !== null && String(row.auc_pct_chg).trim() !== '') existing.auc_pct_chg = row.auc_pct_chg;
                        if (row.um_vol !== undefined && row.um_vol !== null && String(row.um_vol).trim() !== '') existing.um_vol = row.um_vol;
                        if (row.open_bid_pct !== undefined && row.open_bid_pct !== null && String(row.open_bid_pct).trim() !== '') existing.open_bid_pct = row.open_bid_pct;
                        if (row.auc_vol_ratio !== undefined && row.auc_vol_ratio !== null && String(row.auc_vol_ratio).trim() !== '') existing.auc_vol_ratio = row.auc_vol_ratio;
                        if (row.auc_turnover !== undefined && row.auc_turnover !== null && String(row.auc_turnover).trim() !== '') existing.auc_turnover = row.auc_turnover;
                        return;
                    }
                    cloudByDate[row.date][key] = {
                        stock: row.stock,
                        code: row.code || '',
                        // ★ [AUC-VOL-GUARD 2026-11-04] 同上的归一（假 0 ⇒ 空，不写 0）
                        volume: normalizeAucVolume(row.volume, row.auc_vol_ratio) || '',
                        yest_volume: row.yest_volume || '',
                        yestVolume: row.yest_volume || '', // camelCase 别名
                        change_pct: row.change_pct || '',
                        changePct: row.change_pct || '', // camelCase 别名
                        time930: row.time930 || '',
                        seal_count: row.seal_count || '',
                        auc_pct_chg: row.auc_pct_chg || '',
                        um_vol: row.um_vol || '',
                        open_bid_pct: row.open_bid_pct || '',
                        auc_vol_ratio: row.auc_vol_ratio || '',
                        auc_turnover: row.auc_turnover || '',
                        source: row.source || 'manual',
                        // 【§6 影子行身份 · 2026-09-30 事故根因修复】
                        // 与 watchlist-and-metrics.js#pullAuctionMarketDataForDate 的同名分支口径完全一致：
                        // 「只在 market_metrics(scope='auction') 里、不在 auction_watchlist 里」的行 = 影子行，
                        // 必须在行上显式留痕。影子行永远不是正式成员、也不该被当成观察组继承行显示/计数 ——
                        // 观察组身份的唯一权威是云端 auction_watchlist.obs_auto_added。
                        shadowRow: true
                    };
                    // 注意：影子记录不加入 newWatchlistIndex
            });

            // ---- ③ 合并 market_metrics(scope='hot')：yest_volume/volume 的二级回退 ----
            //    change_pct 自 Phase 3 起不再从 hot 回退，权威源是 market_metrics(scope='auction')。
            // 【BUG-FIX】auction scope 部分行 yest_volume 为空，但 hot scope 同一股票同一日有值——
            //   yest_volume 是市场客观值（前一日完整成交量），与 tab 归属无关，可安全回退。
            //   只给已存在的行补值，不新增行（hot 影子记录不进入 auction 列表）。
            hotRows.forEach(function(row) {
                const d = row.date;
                if (!cloudByDate[d]) return;
                const key = (row.stock || '').trim();
                if (!key) return;
                const existing = cloudByDate[d][key];
                if (!existing) return;
                if (row.volume != null && String(row.volume).trim() !== '' &&
                    (!existing.volume || String(existing.volume).trim() === '')) existing.volume = row.volume;
                if (row.yest_volume != null && String(row.yest_volume).trim() !== '' &&
                    (!existing.yest_volume || String(existing.yest_volume).trim() === '')) {
                    existing.yest_volume = row.yest_volume;
                    existing.yestVolume = row.yest_volume;
                }
                // 【Phase 3】不再从 hot scope 回退 change_pct：当天涨幅的唯一权威是
                // market_metrics(scope='auction').change_pct，hot 的 change_pct 属于另一个 tab，
                // 混入会污染早盘竞价板的涨幅显示。
            });
            if (hotError) { _dbgLog('[AUCTION-PULL] hot 二级回退失败（不影响主流程）' + (hotError && hotError.message || hotError)); }

            if (watchlistError && metricsError) {
                throw watchlistError;
            }

            // 通过 guard API 按日期写入，保留未在云端返回的本地日期（日期隔离）
            // ★ [INDEX-EMPTY-GUARD] 名单读失败时【只写指标行、不写空索引】：
            //   否则 market_metrics 的 201 行全部 shadowRow=true + 空的已就绪索引
            //   ⇒ getTodayGroupList 逐行过滤成 0 ⇒ 看板只剩注入壳行，且不会自愈。
            const _watchlistReadOk = !watchlistError;
            if (!_watchlistReadOk) {
                _dbgLog('[AUCTION-GUARD] ⚠️ pullAuctionFromTable auction_watchlist 读取失败 → ' +
                    '本次只写指标行，不写空正式成员索引（§10 读取失败 ≠ 空名单）');
            }
            Object.keys(cloudByDate).forEach(function(d) {
                const rows = Object.values(cloudByDate[d]);
                setAuctionDateData(d, rows, 'pullAuctionFromTable');
                // 方案2：只有名单真的读成功才覆盖索引；失败时保留旧索引 / 保持未就绪。
                const _hadIndex = Object.prototype.hasOwnProperty.call(state._auctionWatchlistIndex, d);
                const _decision = resolveWatchlistIndexWrite(_watchlistReadOk, _hadIndex, newWatchlistIndex[d]);
                if (_decision.mode === 'replace') state._auctionWatchlistIndex[d] = _decision.set;
                else if (_decision.mode === 'absent') delete state._auctionWatchlistIndex[d];
                // 返回值只含正式成员行，供调用方做长度检查
                const watchlistSet = state._auctionWatchlistIndex[d] || new Set();
                rows.forEach(function(r) {
                    if (r && r.stock && watchlistSet.has(r.stock.trim())) {
                        if (!result[d]) result[d] = [];
                        result[d].push({
                            stock: r.stock,
                            code: r.code || '',
                            volume: r.volume || '',
                            yestVolume: r.yest_volume || '',
                            note: r.note || '',
                            changePct: r.change_pct || '',
                            topics: r.topics || '',
                            selected: r.selected || false,
                            bought: r.bought || false,
                            sold: r.sold || false,
                            fixed: r.fixed || false
                        });
                    }
                });
            });
            _dbgLog('[AUCTION-WRITE] pullAuctionFromTable cloudDates=' + Object.keys(cloudByDate).length + ' preservedLocalDates=' + (Object.keys(state._auctionMemCache).length - Object.keys(cloudByDate).length));
            return result;
        }


        // ===== setAuctionDateData（从 logic/app-core.js 移至 data 层）=====
        // 写入指定日期的竞价行数据到内存缓存，带 guard 日志
        export function setAuctionDateData(date, newList, source) {
            if (!date || typeof date !== 'string') { _dbgLog('[AUCTION-GUARD] ⚠️ invalid date source=' + source); return; }
            var normalizedList = newList || [];
            var before = (state._auctionMemCache[date] || []).length;
            state._auctionMemCache[date] = normalizedList;
            var after = (state._auctionMemCache[date] || []).length;
            _dbgLog('[AUCTION-GUARD] set date=' + date + ' before=' + before + ' after=' + after + ' source=' + source + state._guardStack());
            if (_getAuctionStore() && date !== _getAuctionStore().currentDate) {
                try { _dbgLog('[AUCTION-GUARD] sample date=' + date + ' source=' + source + ' stocks=' + (normalizedList||[]).slice(0,3).map(function(r){return r&&r.stock||'?';}).join(',')); } catch(e){}
            }
            state._guardAssertDate(date, source);
        }
        // ===== normalizeAuctionNotes（从 logic/app-core.js 移至 data 层）=====
        export function normalizeAuctionNotes() {
            // §6：直接读内存缓存 state._auctionMemCache（= allData.auction，但重置 allData=null 期间仍稳定），
            // 不再依赖 state.allData.auction 别名，收敛到 Data 层缓存引用。
            if (!state._auctionMemCache) return;
            let hasChanges = false;
            Object.keys(state._auctionMemCache).forEach(date => {
                const dayList = state._auctionMemCache[date];
                if (!dayList || !Array.isArray(dayList)) return;
                dayList.forEach(item => {
                    if (!item.note) return;
                    const bracketMatches = item.note.match(/\([^)]+\)/g) || [];
                    if (bracketMatches.length === 0) return;
                    const allTopics = new Set();
                    bracketMatches.forEach(match => {
                        const content = match.replace(/[()（）]/g, '');
                        const topics = content.split(/[+，,，、;；]/).map(t => t.trim()).filter(t => t);
                        topics.forEach(t => allTopics.add(t));
                    });
                    const percentMatches = item.note.match(/-?\d+\.?\d*%/g) || [];
                    const ztDtMatches = item.note.match(/涨停|跌停/g) || [];
                    const uniqueZtDt = [...new Set(ztDtMatches)];
                    const prefix = percentMatches.join('') + uniqueZtDt.join('');
                    const uniqueBracket = allTopics.size > 0 ? '(' + Array.from(allTopics).join(',') + ')' : '';
                    const newNote = prefix + uniqueBracket;
                    if (newNote !== item.note) {
                        item.note = newNote;
                        hasChanges = true;
                    }
                });
            });
            if (hasChanges) {
                if (_invalidateTopicCacheFn) _invalidateTopicCacheFn();
            }
        }