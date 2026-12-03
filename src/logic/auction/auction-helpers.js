import { state } from '../app-state.js';
if (!state._auctionMemCache) state._auctionMemCache = {}; // §6.1：域缓存下沉，auction 域拥有 _auctionMemCache
import { _bindApi } from '../app-core-api.js';
import { showToast } from '../../composables/useToast.js';
import { fuyaoApiGet, tickerToThscode, LADDER_THSCODE } from '../../data/api/fuyao-proxy.js';
import { numcatApiPost } from '../../data/api/numcat-proxy.js';
import { normalizeAuctionNotes, pullAuctionFromTable, setAuctionDateData, _setInvalidateTopicCacheFn } from '../../data/auction-data.js';
import { filterStaleWatchlistRows } from './stale-watchlist-row.js';
import { _dbgLog, _dbgLogVerbose } from '../../data/debug-log.js';
import { pushHotTrendsToCloud } from '../../data/hot-stocks.js';
import { pushJiwangNow, scheduleJiwangPush } from '../../data/jiwang-data.js';
import { _closeAuctionShield, _openAuctionShield, _initAuctionMemCache } from '../../data/session-and-shield.js';
import { loadCloudStockCodeMap, upsertStockCodeMap } from '../../data/stock-code-map.js';
import { buildTopicCache, invalidateTopicCache, loadCloudTopics, pushStockTopicsToCloud, scanDataSourceForTopics } from '../../data/stock-topics.js';
import { upsertBucketed } from '../../data/upsert-buckets.js';
import { _moduleKey, getJiwangData, getNumericVolume, getStocksData, getSupabase, loadAllData } from '../../data/supabase-client.js';
import { remainingBoards } from '../../data/remaining-boards.js';
import { _addAuctionWatchlistMember, _extractWatchlistNamesFromRows, _getAuctionWatchlistSet, _getAuctionFormalRowsForDate, _isAuctionWatchlistIndexReady, _setAuctionWatchlistForDate, getStockHistoryValue } from '../../data/watchlist-and-metrics.js';
import { getJingYestHighlightSetForDate, getJingYestStocksForDate } from './sort-rules.js';
import { syncStockCloseFromAuction, syncStockTopicsFromAuction } from './stock-sync.js';
import { getStats } from '../jiwang/helpers.js';
import { getStockHistoryTopics } from '../stocks/stocks.js';
import { buildNoteFromFields, cleanTopicsForDisplay, parseNoteToFields } from '../note/helpers.js';
import { _backupScopeData, _mergePatchLocal, _patchScopeField, _sanitizePatch, _splitPatch } from '../scope/helpers.js';
import { _getLocalTodayStr, deriveAuctionTagState } from '../tagTitles/rules.js';
import { getMostRecentTradingDay, getPreviousTradingDay, isTradingDay } from '../date/trading-day-helpers.js';
import { getWeekday, getPreviousDate, getNextDate, _shiftDateStr, buildYesterdayListFromToday } from '../date/date-helpers.js';
import { getNthPreviousTradingDay, recalcDuibanFromAuction, renderAuction, renderBidding, renderDuiban, renderEmotionBoard, renderEtf, renderHotForm, renderHotspot, renderJiwang, renderList, renderMulti, renderPattern, renderRank, setApiStatus, showNumcatChoiceModal } from '../ui-bridge.js';
// §6 单真相边界说明：recalcDuibanFromAuction（定义于 ui-bridge.js）只写 recent_multi_data
// —— 这是 DuibanBoard 的 live 唯一真相源。auction_duiban 为迁移遗留孤儿表，已收敛：
// duiban-sync.js 的 saveDuibanData/loadDuibanData（0 调用方）已移除，auction-sync.js 不再向其双写；
// 该表停止写入，仅保留 Supabase 表结构（数据不丢），不在本模块处理。
import { pullFromCloud, pushAuctionCodeToCloud, pushHotStocksDataToCloud, pushToCloud, syncAuctionListForDate, syncCloseChunk, syncHotStocksListForDate } from '../workflows/auction-sync.js';
import { useAuctionStore } from '../../stores/auctionStore.js';
import { initAuctionTags } from '../../stores/auctionTagStore.js';
import { useUiStore } from '../../stores/uiStore.js';
import { getGroupData, _dumpAuctionSnapshot, _guardStack, _getAuctionStore, _guardAssertDate, saveModule, setBtnLoading, scheduleCloudPush } from '../shared/core-shared.js';
// §P1-6：纯函数 parseVolumeOnlyText / splitHistoryFillLine 已抽取到 ./auction-helpers.js（行为等价）。

// [FIX 2026-08-21b] 股票名归一化（全角字母/数字→半角）：开盘啦/同花顺数据源用全角（深华发Ａ），
// 用户粘贴/手输多为半角（深华发A）。导入匹配统一走归一化，避免同一只票因名字变体被当成两只
// 重复入库（实发案例：2026-08-21 深华发A / 深华发Ａ 双行污染）。
export function _normStockName(s) {
    return String(s || '').trim().replace(/[Ａ-Ｚａ-ｚ０-９]/g, function(c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
}

// ===== auction 域「纯工具/辅助函数簇」：物理拆分自 auction.js（§16），函数体逐字迁移，未改实现 =====
export async function repairAuctionInWatchlistForDate(dateArg) {
    const date = dateArg || useUiStore().currentDate;
    if (!date) { throw new Error('无法确定要恢复的日期'); }

    const sb = getSupabase();
    try {
        _dbgLog('[REPAIR] repairAuctionInWatchlistForDate 开始 date=' + date);
        // ★ [STALE-WATCHLIST 2026-11-20] note/topics/created_at/updated_at 都是陈旧迁移判据的必要输入：
        //   缺列会把「事后补记的人工行」误判成脏行（§10 不猜）。本入口是 UI 手动「恢复」按钮，
        //   若不走同一判据，历史日一点恢复就会把 300+ 迁移行重新灌回正式成员索引。
        const { data: cloudRows, error: readErr } = await sb.from('auction_watchlist')
            .select('stock, selected, bought, sold, fixed, obs_auto_added, note, topics, created_at, updated_at')
            .eq('date', date);
        if (readErr) throw readErr;

        const validRows = filterStaleWatchlistRows(cloudRows, function () { return date; });
        if (validRows.length === 0) {
            _dbgLog('[REPAIR] date=' + date + ' 云端 watchlist 无有效正式记录（原始' +
                ((cloudRows && cloudRows.length) || 0) + '条，陈旧迁移行已剔除），无需恢复');
            throw new Error(date + ' 云端 watchlist 没有有效正式记录，无法恢复（不是"被隐藏"，而是没有可用的正式名单）');
        }

        // §6 红线：观察组（obs_auto_added=true）绝不并入正式成员索引（与 pullAuctionMarketDataForDate /
        // pullAuctionFromTable / syncAuctionListForDate 同口径）。云端 auction_watchlist 含 obs 行
        // （d94b4bc 后同步层推送全部行含 obs），若不过滤会把观察组算进「最近多板总数量」→ 84≠78。
        const cloudStocks = new Set(validRows.filter(function(r) { return r && r.obs_auto_added !== true; })
            .map(function(r) { return (r.stock || '').trim(); }));
        const obsStocks = validRows.filter(function(r) { return r && r.obs_auto_added === true; })
            .map(function(r) { return (r.stock || '').trim(); });
        _dbgLog('[REPAIR] date=' + date + ' 云端 watchlist 原始' + cloudRows.length + '条 → 有效' + validRows.length + '条' +
            '（剔除陈旧迁移' + (cloudRows.length - validRows.length) + '条；正式' + cloudStocks.size + ' + 观察组' + obsStocks.length + '）：' +
            Array.from(cloudStocks).join('、') + (obsStocks.length ? '；观察组不并入索引：' + obsStocks.join('、') : ''));

        // 方案2：把云端 watchlist 正式成员名单合并进本地正式成员索引（只增不删，影子记录保持原样）
        if (!state._auctionWatchlistIndex[date]) state._auctionWatchlistIndex[date] = new Set();
        const localSet = state._auctionWatchlistIndex[date];
        let repairedCount = 0;
        cloudStocks.forEach(function(name) {
            if (!localSet.has(name)) {
                localSet.add(name);
                repairedCount++;
            }
        });

        _dbgLog('[REPAIR] date=' + date + ' 恢复完成，云端 watchlist 正式成员 ' + cloudStocks.size + '条，修复本地异常' + repairedCount + '条（观察组 ' + obsStocks.length + ' 条未并入索引）');
        console.log('✅ 已恢复 ' + date + '：云端 watchlist 有效 ' + validRows.length + ' 条（陈旧迁移已剔除），' + repairedCount + ' 条本地显示异常已修复（影子记录未改动）');

        if (date === useUiStore().currentDate) {
            renderAuction();
            renderList();
        }
    } catch (e) {
        _dbgLog('[REPAIR-ERR] repairAuctionInWatchlistForDate date=' + date + ' ' + (e && e.message || e));
        console.error('❌ 恢复失败：' + (e && e.message || e));
    }
}

export async function reconcileAuctionWatchlistFromLocalStorage() {
    const RECONCILE_FLAG = 'stockApp_v42_auction_reconciled_v1';
    try {
        const raw = localStorage.getItem('stockApp_v42_auction');
        if (!raw) {
            _dbgLog('[RECONCILE-DEBUG] 跳过：localStorage[stockApp_v42_auction] 无数据（auction 已不再写入此 key，属正常现象）');
            return { skipped: true, reason: 'localStorage 无数据', disabled: true };
        }
        const parsed = JSON.parse(raw);
        const wouldDemote = [];
        Object.keys(parsed).forEach(function(date) {
            const lsStocks = new Set((parsed[date] || [])
                .filter(function(s) { return s && (s.stock || s.name); })
                .map(function(s) { return (s.stock || s.name).trim(); }));
            if (lsStocks.size === 0) return;
            const memRows = state._auctionMemCache[date] || [];
            const wset = _getAuctionWatchlistSet(date);
            memRows.forEach(function(row) {
                if (row && row.stock && wset.has(row.stock.trim()) && !lsStocks.has(row.stock.trim())) {
                    wouldDemote.push({ date: date, stock: row.stock.trim(), volume: row.volume || '' });
                }
            });
        });
        if (wouldDemote.length > 0) {
            _dbgLog('[RECONCILE-DEBUG] ⛔ 降级写入已禁用。若未禁用，本次会误将 ' + wouldDemote.length + ' 只正式记录打回影子记录（基准是过期的 localStorage 旧快照，不可信）：' + wouldDemote.map(function(d){ return d.date + ':' + d.stock; }).join(', '));
            console.warn('[RECONCILE-DEBUG] 降级写入已禁用，命中详情：', wouldDemote);
        } else {
            _dbgLog('[RECONCILE-DEBUG] 本次对账无命中（0 只会被误伤），符合预期');
        }
        localStorage.setItem(RECONCILE_FLAG, '1'); // 合规：一次性对账调试标记（§8 允许）
        return { skipped: false, demoted: 0, wouldHaveDemoted: wouldDemote.length, detail: wouldDemote, disabled: true };
    } catch (e) {
        console.warn('[RECONCILE-DEBUG] 诊断执行失败:', e.message);
        return { skipped: true, reason: e.message, error: true };
    }
}

export async function reconcileAuctionWatchlist(force) {
    if (force) localStorage.removeItem('stockApp_v42_auction_reconciled_v1');
    return await reconcileAuctionWatchlistFromLocalStorage();
}

export function _sanitizeAuctionPatch(patch) {
    return _sanitizePatch(patch, AUCTION_PATCHABLE_FIELDS);
}

export function _splitAuctionPatch(cleanPatch) {
    return _splitPatch(cleanPatch, AUCTION_WATCHLIST_FIELDS, AUCTION_METRICS_FIELDS);
}

export function _mergeAuctionPatchLocal(date, stock, cleanPatch) {
    return _mergePatchLocal(date, stock, cleanPatch, state._auctionMemCache, function(d) { setAuctionDateData(d, [], 'patchAuctionFieldBatch-init'); });
}

export async function patchAuctionField(date, stock, patch) {
    return _patchScopeField(date, stock, patch, patchAuctionFieldBatch);
}

export async function patchAuctionFieldBatch(date, items) {
    if (!date || !Array.isArray(items) || items.length === 0) return { ok: true, rows: 0 };
    _openAuctionShield();
    try {
        const now = new Date().toISOString();
        const watchlistRows = [];
        const metricsRows = [];
        const localOps = [];
        // 方案2：用 _auctionWatchlistIndex 独立 Set 判断正式成员，不依赖行对象上的 in_watchlist 字段
        const watchlistSet = _getAuctionWatchlistSet(date);
        function isWatchlistStock(nameTrim) {
            return watchlistSet.has(nameTrim);
        }
        isWatchlistStock = isWatchlistStock;
        items.forEach(function(item) {
            if (!item || !item.stock) return;
            const nameTrim = item.stock.trim();
            if (!nameTrim) return;
            const cleanPatch = _sanitizeAuctionPatch(item);
            if (Object.keys(cleanPatch).length === 0) return; // 没有合法字段可写，跳过
            const split = _splitAuctionPatch(cleanPatch);
            const isInWatchlist = isWatchlistStock(nameTrim);
            // 只有正式成员才写 auction_watchlist；影子记录跳过 watchlistPatch（避免凭空创建正式成员）
            if (isInWatchlist && Object.keys(split.watchlistPatch).length > 0) {
                watchlistRows.push(Object.assign(
                    { date: date, stock: nameTrim, updated_at: now, updated_by: 'main' },
                    split.watchlistPatch
                ));
            }
            // market_metrics：所有股票都写（正式成员+影子记录），确保行情数据持久化
            if (Object.keys(split.metricsPatch).length > 0) {
                metricsRows.push(Object.assign(
                    { date: date, stock: nameTrim, scope: 'auction', updated_at: now, updated_by: 'main' },
                    split.metricsPatch
                ));
            }
            localOps.push({ stock: nameTrim, cleanPatch: cleanPatch });
        });
        if (watchlistRows.length === 0 && metricsRows.length === 0) return { ok: true, rows: 0 };

        if (state._auctionTableAvailable && watchlistRows.length > 0) {
            // ★ [KEYSET-BUCKET] _splitAuctionPatch 切出来的字段是**动态**的（有的票只有 volume、
            //   有的只有 auc_vol_ratio）⇒ 整批提交时键集不同 ⇒ PostgREST PGRST102 整批 400、一行不写。
            //   必须按键集分桶后再提交。详见 data/upsert-buckets.js 顶部的事故记录。
            await upsertBucketed(getSupabase(), 'auction_watchlist', watchlistRows, { onConflict: 'date,stock' });
        }
        if (state._marketMetricsTableAvailable && metricsRows.length > 0) {
            await upsertBucketed(getSupabase(), 'market_metrics', metricsRows, { onConflict: 'date,stock,scope' });
        }

        // 云端成功后再做本地 merge，避免云端失败时本地和云端出现"本地领先云端"的假象
        localOps.forEach(function(op) {
            _mergeAuctionPatchLocal(date, op.stock, op.cleanPatch);
        });

        return { ok: true, rows: localOps.length };
    } catch (e) {
        _dbgLog('[AUCTION-ERR] patchAuctionFieldBatch ' + (e && e.message));
        return { ok: false, error: e };
    } finally {
        _closeAuctionShield(2000);
    }
}

export function markAuctionDirty(date) {
    if (date) state._auctionDirtyDates.add(date);
}

export function clearAuctionDateData(date, source) {
    if (!date || typeof date !== 'string') { _dbgLog('[AUCTION-GUARD] ⚠️ invalid date source=' + source); return; }
    if (!_auctionFirstClearDumped) { _dumpAuctionSnapshot('before-first-clear'); }
    var before = (state._auctionMemCache[date] || []).length;
    state._auctionMemCache[date] = [];
    // 方案2：清空该日期的正式成员索引
    state._auctionWatchlistIndex[date] = new Set();
    _dbgLog('[AUCTION-GUARD] clear date=' + date + ' before=' + before + ' after=0 source=' + source + _guardStack());
    if (_getAuctionStore() && date !== _getAuctionStore().currentDate) {
        try { _dbgLog('[AUCTION-GUARD] sample-clear date=' + date + ' source=' + source); } catch(e){}
    }
    _guardAssertDate(date, source);
    if (!_auctionFirstClearDumped) { _auctionFirstClearDumped = true; _dumpAuctionSnapshot('after-first-clear'); }
}

export function deleteAuctionDateData(date, source) {
    if (!date || typeof date !== 'string') { _dbgLog('[AUCTION-GUARD] ⚠️ invalid date source=' + source); return; }
    var before = (state._auctionMemCache[date] || []).length;
    delete state._auctionMemCache[date];
    // 方案2：删除该日期的正式成员索引
    delete state._auctionWatchlistIndex[date];
    _dbgLog('[AUCTION-GUARD] delete date=' + date + ' before=' + before + ' after=0 source=' + source + _guardStack());
    _guardAssertDate(date, source);
}

export function mergeAuctionDateRows(date, rows, source) {
    if (!date || typeof date !== 'string') { _dbgLog('[AUCTION-GUARD] ⚠️ invalid date source=' + source); return; }
    if (!state._auctionMemCache[date]) state._auctionMemCache[date] = [];
    var before = state._auctionMemCache[date].length;
    var list = state._auctionMemCache[date];
    // 方案2：行对象不再携带 in_watchlist，merge 时直接写入行数据；
    // 调用方若需要把这些行标记为正式成员，应另外调用 _addAuctionWatchlistMember / _setAuctionWatchlistForDate。
    (rows || []).forEach(function(row) {
        if (!row || !row.stock) return;
        var idx = list.findIndex(function(r) { return r && r.stock === row.stock; });
        if (idx >= 0) list[idx] = row; else list.push(row);
    });
    var after = list.length;
    _dbgLog('[AUCTION-GUARD] merge date=' + date + ' before=' + before + ' after=' + after + ' source=' + source + _guardStack());
    if (_getAuctionStore() && date !== _getAuctionStore().currentDate) {
        try { _dbgLog('[AUCTION-GUARD] sample date=' + date + ' source=' + source + ' stocks=' + (rows||[]).slice(0,3).map(function(r){return r&&r.stock||'?';}).join(',')); } catch(e){}
    }
    _guardAssertDate(date, source);
}

export function clearAllAuctionDates(source) {
    var dates = Object.keys(state._auctionMemCache);
    _dbgLog('[AUCTION-GUARD] ⚠️ clearAll dates=' + dates.length + ' source=' + source + _guardStack());
    dates.forEach(function(d) { delete state._auctionMemCache[d]; });
    // 方案2：清空所有日期的正式成员索引
    state._auctionWatchlistIndex = {};
}

export function backupAuctionData(type, date) {
    return _backupScopeData({
        type: type, date: date,
        getDataFn: getAuctionData,
        backupKeyPrefix: 'auctionData',
        watchlistIndex: state._auctionWatchlistIndex,
        label: '竞价'
    });
}

export function rollbackAuctionData() {
    const importDataStr = localStorage.getItem('auctionData_import_backup');
    const importTime = localStorage.getItem('auctionData_import_backup_time');
    const saveDataStr = localStorage.getItem('auctionData_save_backup');
    const saveTime = localStorage.getItem('auctionData_save_backup_time');

    // 选时间戳更新的那份备份（均无则报错）
    let backupDataStr = null;
    let backupTime = null;
    let backupType = '';

    if (importDataStr && saveDataStr) {
        // 两份都有，选较新的
        if (importTime && saveTime && new Date(importTime) >= new Date(saveTime)) {
            backupDataStr = importDataStr;
            backupTime = importTime;
            backupType = '导入';
        } else {
            backupDataStr = saveDataStr;
            backupTime = saveTime;
            backupType = '保存';
        }
    } else if (importDataStr) {
        backupDataStr = importDataStr;
        backupTime = importTime;
        backupType = '导入';
    } else if (saveDataStr) {
        backupDataStr = saveDataStr;
        backupTime = saveTime;
        backupType = '保存';
    }

    if (!backupDataStr) {
        throw new Error('没有可撤回的早盘竞价数据');
    }

    let backupPayload;
    try {
        backupPayload = JSON.parse(backupDataStr);
    } catch (e) {
        throw new Error('备份数据已损坏，无法撤回');
    }

    // 兼容旧版本备份格式（曾经是"最近30天"的整体对象，没有 date/data 结构）。
    // 旧格式一旦被恢复会牵连其它日期，为安全起见直接拒绝撤回并清除，而不是尝试恢复。
    if (!backupPayload || typeof backupPayload !== 'object' || !('date' in backupPayload)) {
        throw new Error('检测到旧版本的撤回备份（可能影响多天数据），为避免误覆盖历史数据，已自动清除，无法撤回。请重新操作后再试。');
        localStorage.removeItem('auctionData_import_backup');
        localStorage.removeItem('auctionData_import_backup_time');
        localStorage.removeItem('auctionData_save_backup');
        localStorage.removeItem('auctionData_save_backup_time');
        return false;
    }

    const backupDate = backupPayload.date;
    const backupDayData = backupPayload.data;

    // 显示备份时间和具体日期
    let timeInfo = '';
    if (backupTime) {
        const date = new Date(backupTime);
        timeInfo = `（${backupType}备份时间：${date.toLocaleString()}，仅恢复 ${backupDate} 这一天）`;
    }


    // 恢复备份数据：只精准覆盖被备份的那一天，其它日期完全不动
    // 阶段四 Bug 3 修复：allData.auction 即 _auctionMemCache（Bug 1+2 修好后），
    // 直接操作即可；同时走 patchAuctionFieldBatch 把数据字段同步到云端，
    // 不再依赖 saveData() 落 localStorage（auction 已不落地，见 Bug 4）
    if (backupDayData === null) {
        // 备份时这一天本来就没有数据，撤回即恢复为"没有"
        deleteAuctionDateData(backupDate, 'restore');
    } else {
        // 方案2：优先用备份时保存的 watchlist 索引恢复正式成员名单。
        // 行对象不携带 in_watchlist 字段，索引是正式/影子身份的唯一权威来源。
        // 旧备份无 watchlist 字段时，回退到 _extractWatchlistNamesFromRows（兼容旧数据可能携带的 in_watchlist 字段）。
        if (Array.isArray(backupDayData)) {
            const backupWatchlist = backupPayload.watchlist;
            if (Array.isArray(backupWatchlist) && backupWatchlist.length > 0) {
                _setAuctionWatchlistForDate(backupDate, backupWatchlist);
            } else {
                // 旧备份兜底：仅取非观察组行作为正式成员（§6：obs 观察组绝不进正式索引）
                _setAuctionWatchlistForDate(backupDate,
                    _extractWatchlistNamesFromRows(backupDayData.filter(function(r) { return !(r && r.obsAutoAdded === true); })));
            }
        }
        setAuctionDateData(backupDate, backupDayData, 'restore');
        // 把这一天的所有数据字段 patch 到云端（camelCase → snake_case）
        const scMap = state._scMapCache || {};
        const patches = (Array.isArray(backupDayData) ? backupDayData : [])
            .filter(function(s) { return s && s.stock; })
            .map(function(item) {
                const nameTrim = item.stock.trim();
                return {
                    stock: nameTrim,
                    code: scMap[nameTrim] || item.code || '',
                    volume: item.volume || '',
                    yest_volume: item.yestVolume || '',
                    note: item.note || '',
                    change_pct: item.changePct || '',
                    topics: item.topics || '',
                    selected: item.selected || false,
                    bought: item.bought || false,
                    sold: item.sold || false,
                    fixed: item.fixed || false
                };
            });
        if (patches.length > 0) {
            patchAuctionFieldBatch(backupDate, patches).catch(function(e) { _dbgLog('[AUCTION-ERR] patchAuctionFieldBatch backup-revert ' + (e && e.message || e)); });
        }
    }
    // 用户主动确认"撤回"了 backupDate 这一天的数据，标记为脏日期，
    // 允许下次推送时用撤回后的本地状态覆盖云端该日期
    markAuctionDirty(backupDate);

    // 撤回后清除全部备份，避免下次撤回到错误状态
    localStorage.removeItem('auctionData_import_backup');
    localStorage.removeItem('auctionData_import_backup_time');
    localStorage.removeItem('auctionData_save_backup');
    localStorage.removeItem('auctionData_save_backup_time');

    // 刷新页面显示
    renderAuction();
    showToast('✅ 已撤回早盘竞价数据');
    return true;
}

export function getAuctionData() {
    return getGroupData('auction');
}

export function getTodayAuction() {
    const list = getAuctionData()[useUiStore().currentDate] || [];
    const watchlistSet = _getAuctionWatchlistSet(useUiStore().currentDate);
    return list.filter(function(r) { return r && r.stock && watchlistSet.has(r.stock.trim()); });
}

// [DRAGON-GROUP 2026-09-14] 新增可选 date 参数（默认 = 当前展示日，行为与原先完全一致）：
//   「龙头组」评选需要按【评选日】取同一份正式列表来做题材分组（题材 toggle 用的就是这个列表），
//   补评选历史日时不能再取「今天」的列表 —— 否则历史日的题材分类会拿今天的数据算（口径必错）。
// 单一实现：不另写一份「按日期取正式列表」，避免「同一判定写两份」（§6）。
export function getTodayGroupList(dataSource='auction', date) {
    const currentDate = date || useUiStore().currentDate;
    const list = getGroupData(dataSource)[currentDate] || [];
    if (dataSource === 'hot') {
        // 方案2：_hotAuctionData 只从 hot_stocks 表加载正式成员，无需过滤
        return list.filter(function(r) { return r && r.stock; });
    }
    // auction 分组：正式成员 = _auctionWatchlistIndex（§6：只含正式成员，已排除 obsAutoAdded 观察组）。
    // 观察组(obsAutoAdded)虽不计入正式索引/总数量，但仍作为「观察组」显示在竞价看板（保留次日观察组继承功能）。
    //
    // 【§10 闸门 / 2026-09-13「导入后看板整块空白」根因修复】
    // 索引未就绪 = 「还没拉到」或「拉取失败」，**不等于**「当日没有正式成员」。
    // 旧实现在此无条件按名单过滤：_getAuctionWatchlistSet 返回空 Set（见 watchlist-and-metrics.js:53）
    // → has() 恒 false → 只剩 obsAutoAdded 行 → 通常为空数组 → 早盘竞价看板/题材分组页整块空白。
    // 降级口径与同模块 _getAuctionFormalRowsForDate（watchlist-and-metrics.js:74）完全一致：
    // 退化为「原始列表（仅剔除无名行）」，宁可显示影子行也不静默清空。
    let watchlistSet = _getAuctionWatchlistSet(currentDate);
    const _indexReadyRaw = _isAuctionWatchlistIndexReady(currentDate);
    // ★★ [INDEX-DERIVE 2026-12-04 用户报障「第一页常规组一直不显示」根治] ★★
    //   旧行为（[INDEX-EMPTY-FALLBACK 2026-12-03]）：索引「就绪但空集」时退化成「不过滤」。
    //   问题是：① 每次渲染都退化，口径始终不是「正式成员」；② 退化列表混进影子行，
    //   常规组数量虚增；③ 只要索引一直空着，用户就只能靠「刷新后恰好重新拉到名单」恢复。
    //
    //   根因：auction_watchlist 的**行**已经到了内存，但正式成员**索引**因为某次拉取
    //   只成功了一半（名单查询失败 / 空日分支先写了空集），两者长期不一致 —— 于是
    //   「观察组/龙头组（按 obs 行算）有、常规组（按索引算）整个没有」。
    //
    //   真正符合 §6/§10 的修法：**用已到内存的行反推正式成员索引并就地写入**（幂等自愈），
    //   正式成员 = 非影子行( shadowRow!==true ) 且 非观察组继承行( obsAutoAdded!==true )。
    //   不新增任何请求，不依赖刷新；下一次渲染起就恢复正确口径。
    let _indexDerived = false;
    if (_indexReadyRaw && watchlistSet.size === 0 && list.length > 0) {
        const _derivedNames = [];
        list.forEach(function(r) {
            if (!r || !r.stock) return;
            if (r.shadowRow === true) return;       // market_metrics 影子行不是正式成员
            if (r.obsAutoAdded === true) return;    // 观察组继承行不计入正式索引
            _derivedNames.push(String(r.stock).trim());
        });
        if (_derivedNames.length > 0) {
            _setAuctionWatchlistForDate(currentDate, _derivedNames);
            watchlistSet = _getAuctionWatchlistSet(currentDate);
            _indexDerived = true;
            _dbgLog('[AUCTION-GUARD] getTodayGroupList(' + dataSource + ') date=' + currentDate +
                ' 索引「就绪但空集」→ 按内存行重建正式成员索引 ' + _derivedNames.length + ' 只（自愈，常规组恢复）');
        }
    }
    const _indexEmptyButHasRows = _indexReadyRaw && watchlistSet.size === 0 && list.length > 0;
    const indexReady = (_indexReadyRaw && !_indexEmptyButHasRows) || _indexDerived;
    if (_indexEmptyButHasRows) {
        _dbgLog('[AUCTION-GUARD] getTodayGroupList(' + dataSource + ') date=' + currentDate +
            ' 正式成员索引「就绪但空集」且无可反推的正式行 → §10 退化返回原始列表 ' + list.length + ' 行');
    }
    if (!indexReady && list.length > 0) {
        _dbgLog('[AUCTION-GUARD] getTodayGroupList(' + dataSource + ') date=' + currentDate +
            ' 正式成员索引未就绪 → §10 退化返回原始列表 ' + list.length + ' 行（不按名单过滤）');
    }
    const result = indexReady
        ? list.filter(function(r) {
            if (!r || !r.stock) return false;
            // 【§6 影子行红线 · 2026-09-30「会稽山/内蒙新华」错误买点根因修复】
            // market_metrics(scope='auction') 的影子行（shadowRow=true）永远不进 auction 分组列表：
            // 它们只供趋势图/指标读取，既不是 9:25 正式成员，也不是观察组继承行
            // （观察组身份的唯一权威是云端 auction_watchlist.obs_auto_added）。
            // 事故链条：影子行在内存里原本没有身份标记 → tagTitles/rules.js#_addOne 落到「已存在行」
            // 分支时给它打上 obsAutoAdded=true（该标记本意只给观察组继承票）→ 这一行就冒充观察组
            // 混进 auctionList → decision-collect 的 countable 只排除「昨日卖标签继承」、不排除观察组
            // → 会稽山被计入「大消费」只数（4→5）→ 当天的买点整块翻转：从「大亚圣象/新华文轩」
            //   变成「会稽山/内蒙新华」。当时翻转的机关是 ⑥小题材兜底（isSmallRiskyTopic 上限恰为 4），
            //   ⚠️ ⑥ 这条规则已于 2026-10-01 删除，但【本题材只数被污染】这件事照样有害：
            //      新买点用「题材只数」直接决定买几只（≥10 → 3 只 / 7~9 → 2 只 / 4~6 → 1 只 / ≤3 → 不出票），
            //      多算一只就可能跨档、多买一只 ⇒ 本处的影子行过滤【继续保留、不能省】。
            if (r.shadowRow === true) return false;
            return watchlistSet.has(r.stock.trim()) || r.obsAutoAdded === true;
        })
        : list.filter(function(r) { return r && r.stock; });
    // [DEBUG-VUE-FIX 2026-07-25] 暴露"后台有导入记录、前台不显示"这类问题的
    // 第一手证据：原始条数 vs 实际渲染条数 vs 被过滤掉的影子记录名单。
    // 只在条数发生变化（有过滤发生）时打印，避免刷屏。
    if (list.length > 0 && result.length !== list.length) {
        // 【日志口径修正 · 2026-09-30】原实现用 `!watchlistSet.has(...)` 判「被过滤」，
        // 与上面真正的过滤条件（`watchlistSet.has || obsAutoAdded === true`，且 shadowRow 一票否决）
        // 不一致 —— 观察组继承行明明被保留了，日志却把它报成「被过滤」。排查 9/30 事故时
        // 这条误导性日志差点让人以为「新华文轩被剔除了」。
        const filteredOut = list.filter(function(r) {
            if (!r || !r.stock) return true;
            if (r.shadowRow === true) return true;
            return !(watchlistSet.has(r.stock.trim()) || r.obsAutoAdded === true);
        })
            .map(function(r) { return (r && r.stock ? r.stock.trim() : '(无名)') + '[shadow]'; });
        _dbgLog('[AUCTION-DEBUG] getTodayGroupList(' + dataSource + ') currentDate=' + currentDate +
            ' 原始' + list.length + '条 → 正式列表' + result.length + '条，被过滤' + filteredOut.length + '条：' + filteredOut.join(', '));
    }
    // [FIX 2026-09-08] Vue3 化时遗漏了原版（window.getTodayGroupList）末尾的这段清理：
    // 去掉名称末尾多余「观」字的重复条目（旧版遗留的数据脏污，同一只票出现「XX」与「XX观」两行）。
    // 缺失后，这类脏行会同时进入前台列表，导致股票总数/只数统计偏多。
    const seenNames = new Set();
    const cleaned = [];
    for (let i = 0; i < result.length; i++) {
        const name = result[i].stock.trim();
        const cleanName = name.endsWith('观') ? name.slice(0, -1) : name;
        if (seenNames.has(cleanName)) continue;
        seenNames.add(cleanName);
        if (name !== cleanName) result[i].stock = cleanName;
        cleaned.push(result[i]);
    }
    return cleaned;
}

export async function importAuctionFromPaste(rawText) {
    const targetDate = _getAuctionStore() ? _getAuctionStore().currentDate : useUiStore().currentDate;
    const sysToday = (typeof _getLocalTodayStr === 'function') ? _getLocalTodayStr() : '';
    if (sysToday && targetDate > sysToday) {
        _dbgLog('[DATE-WARN] importAuctionFromPaste 写入未来日期 targetDate=' + targetDate + ' sysToday=' + sysToday + '，请确认这是预期行为');
    }
    _dbgLog('[AUCTION-WRITE] importAuctionFromPaste targetDate=' + targetDate);
    const pasteText = (rawText || '').trim();
    if (!pasteText) {
        throw new Error('请先粘贴数据！');
    }

    // 备份早盘竞价数据（用于撤回）
    backupAuctionData('import');

    // 导入新数据后，观察组需重新计算：
    // - 已在导入列表中的观察组股票 → 加 * 标记
    // - 不在导入列表中的观察组股票 → 自动添加
    // 买入继承同样重新计算（boughtEnsured_/obsBought_ 一并清除）
    try {
        localStorage.removeItem('obsEnsured_' + targetDate);
        localStorage.removeItem('obsAutoAdded_' + targetDate);
        localStorage.removeItem('boughtEnsured_' + targetDate);
        localStorage.removeItem('obsBought_' + targetDate);
    } catch(e) {}

    buildTopicCache();

    // 兼容 \r\n（Excel/Windows换行）和 \n
    const lines = pasteText.split(/\r?\n/);
    const auctionData = getAuctionData();
    // 【正式名单口径 / 2026-09-08 事故修复】
    // 旧代码直接取 auctionData[targetDate] 全量 —— 它含 pullAuctionMarketDataForDate 合并进来的
    // market_metrics 影子行（9/8 实测：正式名单 43 只 / 内存全量 68 只）。用它做「当日已有股票」
    // 基准会有两个后果：① 守卫集 currentStockSet 被影子行放大，非当日股票也能通过守卫；
    // ② 下面 _setAuctionWatchlistForDate 把含影子的全量整批转正，syncAuctionListForDate 再把
    // 这 25 只影子行物理写进 auction_watchlist → 前台第一页数量虚增 + 脏数据持久化。
    // 这里统一走「正式成员 + 观察组」口径（排除影子行）。
    const rawList = auctionData[targetDate] || [];
    const existingList = _getAuctionFormalRowsForDate(targetDate);
    if (rawList.length !== existingList.length) {
        _dbgLog('[AUCTION-GUARD] importAuctionFromPaste date=' + targetDate + ' 内存' + rawList.length +
            '行 → 正式名单口径' + existingList.length + '行（已排除 market_metrics 影子行 ' +
            (rawList.length - existingList.length) + ' 只）');
    }

    // [FIX 2026-08-21] 当日已存在的股票名集合，用于「补全题材/涨幅」路径的守卫：
    // 只允许更新当日列表里已有的股票，禁止把不在当日列表的股票（如昨天的票、名字不一致的笔误票）
    // 当新股票 push 进当日，否则会污染当日列表（只数暴涨、竞昨比对串味）。
    // 对齐 importAuctionHistoryFill 的 currentStockSet「不允许导入无关股票」规则。
    // [FIX 2026-08-21b] 名字归一化匹配（全角→半角）：开盘啦/同花顺源常给 深华发Ａ（全角Ａ），
    // 用户粘贴或手工输入多为 深华发A（半角A）。若按精确名匹配，同一只票会被当成两只，
    // 半角变体被当作"新股票"重复入库（实发案例：2026-08-21 深华发A/深华发Ａ 双行）。
    // 故守卫集与匹配统一走归一化后的名字。
    const currentStockSet = new Set(
        existingList.map(item => (item && item.stock ? _normStockName(item.stock) : '')).filter(Boolean)
    );

    let fullDataList = [];
    let noteList = [];
    let hasFullData = false;

    lines.forEach((line, index) => {
        if (!line.trim()) return;
        if (index === 0 && (line.includes('股票名称') || line.includes('竞价量') || line.includes('涨幅') || line.includes('概念'))) return;

        const cells = line.split('\t');
        
        if (cells.length >= 3) {
            const stock = cells[0] ? cells[0].trim() : '';
            const col2 = cells[1] ? cells[1].trim() : '';
            const col3 = cells[2] ? cells[2].trim() : '';

            if (!stock) return;

            const col2IsNum = /^-?\d+\.?\d*$/.test(col2) || /^-?\d+\.?\d*%$/.test(col2);
            const col3IsNum = /^-?\d+\.?\d*$/.test(col3) || /^-?\d+\.?\d*%$/.test(col3);
            const col2HasPercent = col2.includes('%');
            const col3HasPercent = col3.includes('%');

            if (col2IsNum && !col2HasPercent && col3IsNum) {
                hasFullData = true;
                const existingItem = existingList.find(item => item.stock && item.stock.trim() === stock);
                fullDataList.push({
                    stock,
                    volume: col2,
                    yestVolume: col3,
                    note: existingItem ? existingItem.note : '',
                    changePct: existingItem ? (existingItem.changePct || '') : '',
                    topics: existingItem ? (existingItem.topics || '') : '',
                    selected: existingItem ? existingItem.selected : false,
                    // 方案 B：bought/sold/fixed 不从旧行拷贝（标签权威源是 stocksData），
                    // 避免陈旧标签位沉淀后被推送回云端
                    bought: false,
                    sold: false,
                    fixed: false
                });
            } else {
                let noteParts = [];
                let conceptPart = '';
                if (col2) {
                    if (col2HasPercent || col2IsNum) {
                        noteParts.push(col2);
                    } else {
                        conceptPart = col2;
                    }
                }
                if (col3) {
                    if (conceptPart) {
                        conceptPart += col3;
                    } else {
                        const col3HasPercent = col3.includes('%');
                        const col3IsNum = /^-?\d+\.?\d*$/.test(col3) || /^-?\d+\.?\d*%$/.test(col3);
                        if (col3HasPercent || col3IsNum) {
                            noteParts.push(col3);
                        } else {
                            conceptPart = col3;
                        }
                    }
                }
                var changePctStr = noteParts.join('');
                var topicsStr = conceptPart ? conceptPart.replace(/[，、;；]/g, ',') : '';
                var note = buildNoteFromFields(changePctStr, topicsStr);
                noteList.push({ stock: stock, note: note, changePct: changePctStr, topics: topicsStr });
            }
        } else if (cells.length === 2) {
            const stock = cells[0] ? cells[0].trim() : '';
            const col2 = cells[1] ? cells[1].trim() : '';

            if (!stock || !col2) return;
            if (col2 === '-') return; // 涨幅为横杠（停牌/未开市）跳过

            const col2HasPercent = col2.includes('%');
            const col2IsNum = /^[+-]?\d+\.?\d*$/.test(col2) || /^[+-]?\d+\.?\d*%$/.test(col2);
            var changePctStr = '';
            var topicsStr = '';
            if (col2HasPercent || col2IsNum) {
                changePctStr = col2;
            } else {
                topicsStr = col2.replace(/[，、;；]/g, ',');
            }
            var note = buildNoteFromFields(changePctStr, topicsStr);
            noteList.push({ stock: stock, note: note, changePct: changePctStr, topics: topicsStr });
        } else {
            const trimmedLine = line.trim();
            const percentMatch = trimmedLine.match(/^(.+?)\s+([+-]?\d+\.?\d*)%$/);
            const spaceMatch = trimmedLine.match(/^(.+?)\s+([+-]?\d+\.?\d*)$/);
            // 题材文字：股票名称 空格 非数字内容（如 大连友谊 零售、腾讯概念）
            const conceptMatch = trimmedLine.match(/^(.+?)\s+([^\d].+)$/);
            
            let stock = '';
            var changePctStr = '';
            var topicsStr = '';
            
            if (percentMatch) {
                stock = percentMatch[1].trim();
                changePctStr = percentMatch[2] + '%';
            } else if (spaceMatch) {
                stock = spaceMatch[1].trim();
                changePctStr = spaceMatch[2] + '%';
            } else if (conceptMatch) {
                stock = conceptMatch[1].trim();
                topicsStr = conceptMatch[2].trim().replace(/[，、;；]/g, ',');
            } else {
                return;
            }

            if (stock) {
                var note = buildNoteFromFields(changePctStr, topicsStr);
                noteList.push({ stock: stock, note: note, changePct: changePctStr, topics: topicsStr });
            }
        }
    });

    if (fullDataList.length === 0 && noteList.length === 0) {
        throw new Error('未能解析到有效数据！');
    }

    // 内存写回仍用全量（含影子行），避免把趋势图/竞价指标依赖的影子数据从内存抹掉；
    // 但「是否属于当日正式名单」一律以 existingList 口径判断（见上）。
    let auctionList = [...rawList];
    let fullDataCount = 0;
    let fullDataUpdateCount = 0;
    let noteUpdateCount = 0;
    let noteNewCount = 0;
    let noteSkippedCount = 0;   // [FIX 2026-08-21] 不在当日列表、被跳过不新增的股票数
    const addedNames = [];      // [FIX 2026-09-08] 本次真正「新增进当日」的股票，用于精确维护名单索引

    fullDataList.forEach(dataItem => {
        // [FIX 2026-08-21b] 归一化匹配：深华发Ａ(全角) 与 深华发A(半角) 视为同一只票
        const existingIndex = auctionList.findIndex(
            item => item.stock && _normStockName(item.stock) === _normStockName(dataItem.stock)
        );
        if (existingIndex >= 0) {
            var existingNote = auctionList[existingIndex].note || '';
            var existingChangePct = auctionList[existingIndex].changePct || '';
            var existingTopics = auctionList[existingIndex].topics || '';
            if (!existingNote && !existingChangePct && !existingTopics) {
                const historyTopics = getStockHistoryTopics(dataItem.stock);
                existingNote = historyTopics;
                var parsed = parseNoteToFields(historyTopics);
                existingChangePct = parsed.changePct;
                existingTopics = parsed.topics;
            }
            // 保留原有的 bought、selected、sold 和 fixed 状态
            const existingBought = auctionList[existingIndex].bought;
            const existingSelected = auctionList[existingIndex].selected;
            const existingSold = auctionList[existingIndex].sold;
            const existingFixed = auctionList[existingIndex].fixed;
            auctionList[existingIndex] = {
                ...auctionList[existingIndex],
                volume: dataItem.volume,
                yestVolume: dataItem.yestVolume,
                note: existingNote,
                changePct: existingChangePct,
                topics: existingTopics,
                bought: existingBought,
                selected: existingSelected,
                sold: existingSold,
                fixed: existingFixed
            };
            fullDataUpdateCount++;
        } else {
            // [FIX 2026-08-21] 当日已有数据时，禁止把不在当日列表的股票（如昨天的票）当新行加入，
            // 否则会污染当日列表。仅在「当日尚无任何数据」的初次整表导入场景下允许新增。
            // （题材/涨幅补充路径已由 currentStockSet 守卫，这里是 3 列整表导入路径的对应保护。）
            if (existingList.length > 0 && !currentStockSet.has(_normStockName(dataItem.stock))) {
                noteSkippedCount++;
                return;
            }
            const historyTopics = getStockHistoryTopics(dataItem.stock);
            var parsedHist = parseNoteToFields(historyTopics);
            auctionList.push({
                ...dataItem,
                note: historyTopics,
                changePct: dataItem.changePct || parsedHist.changePct,
                topics: dataItem.topics || parsedHist.topics
            });
            addedNames.push(dataItem.stock);
            fullDataCount++;
        }
    });

    noteList.forEach(noteItem => {
        // [FIX 2026-08-21b] 归一化匹配：全角/半角名字变体视为同一只票
        const existingIndex = auctionList.findIndex(
            item => item.stock && _normStockName(item.stock) === _normStockName(noteItem.stock)
        );
        
        // 获取历史题材
        const historyTopics = getStockHistoryTopics(noteItem.stock);
        var historyParsed = parseNoteToFields(historyTopics);
        var newChangePct = noteItem.changePct || '';
        var newTopics = noteItem.topics || '';
        
        if (existingIndex >= 0) {
            var existingChangePct = auctionList[existingIndex].changePct || '';
            var existingTopics = auctionList[existingIndex].topics || '';
            // 兼容：如果旧数据没有 changePct/topics 字段，从 note 解析
            if (!existingChangePct && !existingTopics && auctionList[existingIndex].note) {
                var exParsed = parseNoteToFields(auctionList[existingIndex].note);
                existingChangePct = exParsed.changePct;
                existingTopics = exParsed.topics;
            }
            
            if (newChangePct) {
                // 新导入带涨幅 → 替换旧涨幅；题材同时合并：现有 + 历史 + 本次粘贴，去重
                // （原逻辑"保留旧题材"会丢弃粘贴的 newTopics，与热门股票版本是同一个 bug）
                auctionList[existingIndex].changePct = newChangePct;
                var allTopicsPct = new Set();
                if (existingTopics) existingTopics.split(/[,，、;；]/).forEach(function(t) { t = t.trim(); if (t) allTopicsPct.add(t); });
                if (historyParsed.topics) historyParsed.topics.split(/[,，、;；]/).forEach(function(t) { t = t.trim(); if (t) allTopicsPct.add(t); });
                if (newTopics) newTopics.split(/[,，、;；]/).forEach(function(t) { t = t.trim(); if (t) allTopicsPct.add(t); });
                auctionList[existingIndex].topics = Array.from(allTopicsPct).join(',');
            } else if (newTopics) {
                // 新导入的是题材 → 合并去重
                var allTopics = new Set();
                if (existingTopics) {
                    existingTopics.split(/[,，、;；]/).forEach(function(t) {
                        t = t.trim(); if (t) allTopics.add(t);
                    });
                }
                if (historyParsed.topics) {
                    historyParsed.topics.split(/[,，、;；]/).forEach(function(t) {
                        t = t.trim(); if (t) allTopics.add(t);
                    });
                }
                newTopics.split(/[,，、;；]/).forEach(function(t) {
                    t = t.trim(); if (t) allTopics.add(t);
                });
                auctionList[existingIndex].topics = Array.from(allTopics).join(',');
                auctionList[existingIndex].changePct = existingChangePct || historyParsed.changePct;
            } else {
                // 无新数据，保留旧字段
                auctionList[existingIndex].changePct = existingChangePct || historyParsed.changePct;
                auctionList[existingIndex].topics = existingTopics || historyParsed.topics;
            }
            // 同步 note 字段（向后兼容）
            auctionList[existingIndex].note = buildNoteFromFields(
                auctionList[existingIndex].changePct,
                auctionList[existingIndex].topics
            );
            noteUpdateCount++;
        } else {
            // [FIX 2026-08-21] 补全题材/涨幅路径：只更新当日已存在的股票。
            // 不在当日列表的股票（昨天的票、名字不一致的笔误票）一律跳过，绝不新增到当日，
            // 避免污染当日列表（只数暴涨、竞昨比对串味）。
            if (!currentStockSet.has(_normStockName(noteItem.stock))) {
                noteSkippedCount++;
                return;
            }
            // 新股票（当日已存在但首次带题材/涨幅），使用导入的字段+历史题材
            var finalChangePct = newChangePct || historyParsed.changePct;
            var finalTopics = noteItem.topics || '';
            // 合并历史题材
            if (historyParsed.topics && !finalTopics) {
                finalTopics = historyParsed.topics;
            } else if (historyParsed.topics && finalTopics) {
                var allTopics = new Set();
                finalTopics.split(/[,，、;；]/).forEach(function(t) {
                    t = t.trim(); if (t) allTopics.add(t);
                });
                historyParsed.topics.split(/[,，、;；]/).forEach(function(t) {
                    t = t.trim(); if (t) allTopics.add(t);
                });
                finalTopics = Array.from(allTopics).join(',');
            }
            auctionList.push({
                stock: noteItem.stock,
                volume: '',
                yestVolume: '',
                note: buildNoteFromFields(finalChangePct, finalTopics),
                changePct: finalChangePct,
                topics: finalTopics,
                selected: false
            });
            addedNames.push(noteItem.stock);
            noteNewCount++;
        }
    });

    if (fullDataList.length > 0) {
        auctionList.sort((a, b) => {
            const ratioA = parseFloat(a.volume) / parseFloat(a.yestVolume) || 0;
            const ratioB = parseFloat(b.volume) / parseFloat(b.yestVolume) || 0;
            return ratioB - ratioA;
        });
    }

    // 方案 B：标签不再写入 auctionData 行，渲染时由 deriveAuctionTagState 实时派生。

    setAuctionDateData(targetDate, auctionList, 'importAuctionFromPaste');
    // 【正式名单口径 / 2026-09-08 事故根因修复】
    // 旧代码：_setAuctionWatchlistForDate(targetDate, auctionList 全量.map(stock))
    // —— auctionList 含 market_metrics 影子行，等于「粘贴一次就把全部影子行转正为正式成员」，
    // 随后 syncAuctionListForDate 把转正结果物理写进 auction_watchlist（持久化脏数据），
    // 前台 getTodayGroupList 按索引过滤后第一页数量从 43 暴涨到 68。
    // 粘贴导入的定位是「给当日正式名单补字段」，不是「重定义当日名单」，故索引只做增量维护：
    //   原正式成员索引 ∪ 本次真正新增的股票 − 观察组（obsAutoAdded 不进索引）。
    // §10：索引未就绪时不能按名单过滤，此时以当日「正式口径行」兜底（与旧行为一致，保证
    // 全新日期首次整表导入仍可用），并打日志提示。
    (function() {
        const _ready = _isAuctionWatchlistIndexReady(targetDate);
        const _base = _ready
            ? Array.from(_getAuctionWatchlistSet(targetDate))
            : existingList.filter(function(r) { return r && r.stock && r.obsAutoAdded !== true; })
                .map(function(r) { return r.stock.trim(); });
        const _idx = new Set(_base);
        addedNames.forEach(function(n) { if (n && String(n).trim()) _idx.add(String(n).trim()); });
        if (!_ready) {
            _dbgLog('[AUCTION-GUARD] importAuctionFromPaste date=' + targetDate +
                ' 正式成员索引未就绪，本次以当日列表兜底重建索引（' + _idx.size + ' 只）');
        } else if (addedNames.length > 0) {
            _dbgLog('[AUCTION-GUARD] importAuctionFromPaste date=' + targetDate +
                ' 名单索引增量维护：' + _base.length + ' → ' + _idx.size + '（新增：' + addedNames.join('、') + '）');
        }
        _setAuctionWatchlistForDate(targetDate, Array.from(_idx));
    })();
    saveModule('auction');
    // [PERF-FIX 2026-09-13] 失效后必须立即重建：原实现只 invalidate 不 build，
    // 留下 _topicCacheBuilt=false 的中间态，之后模板逐行调用的 getStockHistoryTopics
    // 会退回全量扫描路径（详见 stocks.js#getStockHistoryTopics）。此处重建一次即可消除。
    invalidateTopicCache();
    buildTopicCache();
    // 同步到 auction_watchlist + market_metrics（阶段二 C：改为字段级 patch）
    // 粘贴导入是全量数据写入，覆盖所有业务字段；正式成员身份由 _auctionWatchlistIndex
    // 管理，syncAuctionListForDate 负责同步正式列表到云端 auction_watchlist
    (function() {
        const scMap = state._scMapCache || {};
        const patches = auctionList.filter(function(s) { return s && s.stock; }).map(function(item) {
            const nameTrim = item.stock.trim();
            return {
                stock: nameTrim,
                code: scMap[nameTrim] || item.code || '',
                volume: item.volume || '',
                yest_volume: item.yestVolume || '',
                note: item.note || '',
                change_pct: item.changePct || '',
                topics: item.topics || '',
                selected: item.selected || false,
                bought: item.bought || false,
                sold: item.sold || false,
                fixed: item.fixed || false
            };
        });
        if (patches.length > 0) {
            // [RACE-FIX] 先等字段 patch 完成，再同步正式列表状态，避免两者并发读取同一份云端数据导致状态覆盖/缺失
            (async function() {
                try {
                    await patchAuctionFieldBatch(targetDate, patches);
                    // 同步正式列表到云端 auction_watchlist（索引已在 setAuctionDateData 后更新）
                    await syncAuctionListForDate(targetDate);
                } catch (e) {
                    _dbgLog('[AUCTION-ERR] importAuctionFromPaste 云端同步 ' + (e && e.message || e));
                }
            })();
            // 阶段八修复：粘贴导入之前只把 topics 写进当天快照（auction_watchlist），
            // 没有同步进跨日期共享的 stock_topics 题材库表，导致这批题材超过
            // buildTopicCache 的 66 个交易日扫描窗口后就再也读不到了。
            // 这里补上：只对本次「确实带了题材」的股票推送，避免用空字符串
            // 覆盖题材库里该股票已经攒下的题材（pushStockTopicsToCloud 是整行覆盖式 upsert）。
            patches.forEach(function(p) {
                if (!p.topics) return; // 本次没有题材信息，不动题材库里已有的内容
                // 注意：p.topics 是纯逗号/顿号分隔的题材文本（如"锂电池,机器人"），
                // 不是 note 那种带括号的格式，不能用 extractTopics（它专门解析
                // note 里 "(...)" 括号内的内容），直接按分隔符切分即可。
                const topicsArr = p.topics.split(/[,，、;；]/).map(function(t) { return t.trim(); }).filter(function(t) { return t; });
                if (topicsArr.length === 0) return;
                pushStockTopicsToCloud(p.stock, topicsArr, p.code).catch(function(e) {
                    _dbgLog('[AUCTION-ERR] importAuctionFromPaste pushStockTopicsToCloud ' + p.stock + ' ' + (e && e.message || e));
                });
            });
        }
    })();
    let statusMsg = '✅ ';
    if (fullDataCount > 0) statusMsg += `新增${fullDataCount}条`;
    if (fullDataUpdateCount > 0) statusMsg += ` 更新${fullDataUpdateCount}条`;
    if (noteUpdateCount > 0) statusMsg += ` 更新注释${noteUpdateCount}条`;
    if (noteNewCount > 0) statusMsg += ` 新增注释${noteNewCount}条`;
    // [FIX 2026-08-21] 反馈被跳过的「不在当日列表」的股票数，让用户知道哪些没被导入
    if (noteSkippedCount > 0) statusMsg += ` 跳过非当日股票${noteSkippedCount}只(未新增)`;

    // 异步分批同步收盘涨幅（每帧30条），避免主线程卡死导致 localStorage 写入失败
    // [FIX 2026-09-14] syncCloseChunk 现要求显式传参：原实现把 syncIdx/itemsToSync/targetDate 当作
    // 「调用方注入的外部自由变量」读取（ES Module 无此机制），拆分后必然 ReferenceError，
    // 导致这条「收盘涨幅回写 stocksData → 同步题材 → 保存 → 重算多板」链路从未真正执行过。
    // 这里把待同步行（auctionList 中带 note 的正式行）与目标日期按 §4 显式传入。
    const itemsToSync = auctionList.filter(function(item) { return item && item.stock && item.note; });
    setTimeout(function() { syncCloseChunk(itemsToSync, targetDate); }, 60);

    return statusMsg;
}

// ===== 后台「早盘竞价编辑模态框」表单保存（对齐原版 window.saveAuction 语义） =====
// [FIX 2026-09-08] Vue3 化后的 useAuctionEditModal.save() 直接对 getTodayGroupList() 的返回值
// 做 `list.length = 0` + push —— 而 getTodayGroupList 返回的是 filter() 出来的**新数组**，
// 指向的根本不是 _auctionMemCache[date]，所以后台表单「保存」按钮自迁移后就是完全无效的
// （改完点保存，数据一动不动）。按 §3.1/§4 把写入收敛回 Logic 层，UI 只负责调用。
// 语义对齐原版 saveAuction：
//   ① 表单里的行即新的正式成员（空名行忽略）；
//   ② 保留市场指标字段（note/changePct/topics/selected/bought/sold/fixed），只覆盖 volume/yestVolume；
//   ③ 保留 market_metrics 影子行（趋势图/历史查询依赖），只替换正式成员；
//   ④ 正式成员索引按表单结果整日期替换（不含影子行、不含观察组继承行）。
export function saveAuctionForm(rows) {
    const targetDate = _getAuctionStore() ? _getAuctionStore().currentDate : useUiStore().currentDate;
    if (!targetDate) throw new Error('无法确定要保存的日期！');
    const sysToday = (typeof _getLocalTodayStr === 'function') ? _getLocalTodayStr() : '';
    if (sysToday && targetDate > sysToday) {
        _dbgLog('[DATE-WARN] saveAuctionForm 写入未来日期 targetDate=' + targetDate + ' sysToday=' + sysToday);
    }
    _dbgLog('[AUCTION-WRITE] saveAuctionForm targetDate=' + targetDate);

    backupAuctionData('form-save');
    buildTopicCache();

    const inputRows = Array.isArray(rows) ? rows : [];
    const existingList = _getAuctionFormalRowsForDate(targetDate);
    const auctionList = [];
    inputRows.forEach(function(row) {
        if (!row || !row.stock || !String(row.stock).trim()) return;
        const stock = String(row.stock).trim();
        const existingItem = existingList.find(function(item) {
            return item.stock && _normStockName(item.stock) === _normStockName(stock);
        });
        let note = existingItem ? (existingItem.note || '') : '';
        let changePct = existingItem ? (existingItem.changePct || '') : '';
        let topics = existingItem ? (existingItem.topics || '') : '';
        if (!note && !changePct && !topics) {
            const historyTopics = getStockHistoryTopics(stock);
            note = historyTopics;
            const parsed = parseNoteToFields(historyTopics);
            changePct = parsed.changePct;
            topics = parsed.topics;
        }
        auctionList.push({
            ...(existingItem || {}),
            stock: existingItem ? existingItem.stock : stock,
            volume: row.volume || '',
            yestVolume: row.yestVolume || '',
            note: note,
            changePct: changePct,
            topics: topics,
            selected: existingItem ? existingItem.selected : false,
            bought: existingItem ? existingItem.bought : false,
            sold: existingItem ? existingItem.sold : false,
            fixed: existingItem ? existingItem.fixed : false
        });
    });

    auctionList.sort(function(a, b) {
        const ratioA = parseFloat(a.volume) / parseFloat(a.yestVolume) || 0;
        const ratioB = parseFloat(b.volume) / parseFloat(b.yestVolume) || 0;
        return ratioB - ratioA;
    });

    // 保留影子行（不在正式成员索引里的行）：直接整组替换会丢掉趋势图/历史依赖的指标数据
    const rawRows = getGroupData('auction')[targetDate] || [];
    const wset = _getAuctionWatchlistSet(targetDate);
    const shadowRows = rawRows.filter(function(r) {
        return r && r.stock && !wset.has(r.stock.trim()) && r.obsAutoAdded !== true;
    });
    // 观察组继承行不进索引但要在列表里可见，原版同样保留（它们由 obsAutoAdded 标记放行）
    const obsRows = rawRows.filter(function(r) { return r && r.stock && r.obsAutoAdded === true; });

    setAuctionDateData(targetDate, auctionList.concat(obsRows, shadowRows), 'saveAuctionForm');
    _setAuctionWatchlistForDate(targetDate, auctionList.map(function(r) { return r && r.stock; }));

    markAuctionDirty(targetDate);
    scheduleCloudPush();
    // [PERF-FIX 2026-09-13] 失效后必须立即重建：原实现只 invalidate 不 build，
    // 留下 _topicCacheBuilt=false 的中间态，之后模板逐行调用的 getStockHistoryTopics
    // 会退回全量扫描路径（详见 stocks.js#getStockHistoryTopics）。此处重建一次即可消除。
    invalidateTopicCache();
    buildTopicCache();
    try { recalcDuibanFromAuction(); } catch (e) { _dbgLog('[AUCTION-ERR] saveAuctionForm recalcDuiban ' + (e && e.message || e)); }

    return { ok: true, date: targetDate, count: auctionList.length };
}

// §P1-6：原 export function parseVolumeOnlyText / splitHistoryFillLine 已迁至 ./auction-helpers.js。
// 保留同名导出（re-export），确保 app-core.js 及 auction.js 内部调用方完全等价、无需改动。

export async function importAuctionHistoryFill(rawText, targetDate, colType) {
    const pasteText = (rawText || '').trim();
    const sysToday = (typeof _getLocalTodayStr === 'function') ? _getLocalTodayStr() : '';
    if (sysToday && targetDate > sysToday) {
        _dbgLog('[DATE-WARN] importAuctionHistoryFill 写入未来日期 targetDate=' + targetDate + ' sysToday=' + sysToday + '，请确认这是预期行为');
    }

    if (!targetDate) {
        throw new Error('请先选择目标日期！');
    }

    if (!pasteText) {
        throw new Error('请先粘贴数据！');
    }
    const twoColField = colType || 'volume'; // 两列格式时，数字要填入的字段名

    _dbgLog('[AUCTION-WRITE] importAuctionHistoryFill targetDate=' + targetDate);

    // 列类型（竞价量/昨日成交量）改由参数 colType 传入，不再读取 DOM 单选

    // 备份早盘竞价数据（用于撤回），与现有导入功能共用同一套备份/撤回机制
    // 注意：这里备份的是 targetDate（用户选择要补录的历史日期），而不是当天，
    // 因为这次操作实际改动的就是 targetDate 这一天
    backupAuctionData('import', targetDate);

    const lines = pasteText.split(/\r?\n/);
    const auctionData = getAuctionData();
    const targetList = [...(auctionData[targetDate] || [])];
    // 股票是否存在的判断依据：当前正在查看的日期的早盘竞价列表（固定的股票列表，不可新增/删除）
    // [FIX 2026-08-21b] 归一化匹配（全角→半角），避免 深华发Ａ/深华发A 变体绕过守卫
    const currentStockSet = new Set(getTodayAuction().map(item => item.stock && _normStockName(item.stock)).filter(Boolean));

    let filledCount = 0;     // 成功补齐的字段数（三列格式里补两个字段算两次）
    let addedCount = 0;      // 目标日期记录里原本没有该股票的数据记录，新增了一条
    let overwritedCount = 0; // 股票存在且字段已有值，本次覆盖（用户要求手动粘贴可覆盖旧错误数据）
    let skippedNotInCurrent = 0; // 当前列表里不存在该股票，跳过（不允许导入无关股票）
    let invalidCount = 0;    // 无法解析的行数
    // 阶段二 C 改造：收集字段级 patch，结束时调用 patchAuctionFieldBatch 上报。
    // 本函数只改 volume / yest_volume 这两个字段，patch 里绝不携带 note/topics 等。
    const historyPatches = [];
    // twoColField 是 camelCase（'volume' | 'yestVolume'），patch 白名单用 snake_case，
    // 这里建一个映射，避免下面两列格式分支里临时转换。
    const twoColPatchKey = twoColField === 'yestVolume' ? 'yest_volume' : 'volume';

    lines.forEach((line, index) => {
        if (!line.trim()) return;
        if (index === 0 && (line.includes('股票名称') || line.includes('竞价量') || line.includes('昨日成交量'))) return;

        const rawCells = splitHistoryFillLine(line);
        const stock = rawCells[0] ? rawCells[0].trim() : '';

        if (!stock) {
            invalidCount++;
            return;
        }

        // 股票必须存在于当前列表（currentDate），否则视为无关股票，直接跳过
        if (!currentStockSet.has(_normStockName(stock))) {
            skippedNotInCurrent++;
            return;
        }

        // 查找目标日期的数据记录里是否已有该股票；没有的话新建一条只含数值的记录
        // [FIX 2026-08-21b] 归一化匹配，避免名字变体重复建行
        let existingIndex = targetList.findIndex(item => item.stock && _normStockName(item.stock) === _normStockName(stock));
        let isNewRecord = false;
        if (existingIndex < 0) {
            // 方案2：行对象不携带 in_watchlist，通过 _addAuctionWatchlistMember 登记为正式成员
            targetList.push({ stock, volume: '', yestVolume: '', note: '', changePct: '', topics: '', selected: false, bought: false, sold: false, fixed: false });
            _addAuctionWatchlistMember(targetDate, stock);
            existingIndex = targetList.length - 1;
            isNewRecord = true;
        }

        const nonEmptyCells = rawCells.slice(1).map(c => c.trim()).filter(c => c !== '');

        if (nonEmptyCells.length >= 2) {
            // 三列格式：股票名称[TAB]竞价量[TAB]昨日成交量，两个字段一起补
            const volumeText = rawCells[1] ? rawCells[1].trim() : '';
            const yestText = rawCells[2] ? rawCells[2].trim() : '';
            const parsedVolume = parseVolumeOnlyText(volumeText);
            const parsedYest = parseVolumeOnlyText(yestText);

            if (parsedVolume === null && parsedYest === null) {
                invalidCount++;
                if (isNewRecord) targetList.pop(); // 无法解析，撤销刚才新增的空记录
                return;
            }

            const item = targetList[existingIndex];
            let didFill = false;
            const patch = { stock: stock };

            if (parsedVolume !== null) {
                const isEmpty = getNumericVolume(item.volume) === null;
                item.volume = parsedVolume;
                patch.volume = parsedVolume;
                if (isEmpty) { filledCount++; } else { overwritedCount++; }
                didFill = true;
            }
            if (parsedYest !== null) {
                const isEmpty = getNumericVolume(item.yestVolume) === null;
                item.yestVolume = parsedYest;
                patch.yest_volume = parsedYest;
                if (isEmpty) { filledCount++; } else { overwritedCount++; }
                didFill = true;
            }
            if (didFill) {
                // 方案2：行对象不携带 in_watchlist，直接展开写入字段
                targetList[existingIndex] = { ...item };
                historyPatches.push(patch);
                if (isNewRecord) addedCount++;
            } else if (isNewRecord) {
                targetList.pop(); // 新增的记录一个字段都没填上，撤销
            }
        } else if (nonEmptyCells.length === 1) {
            // 两列格式：股票名称[TAB]数字，按用户选择的字段类型补录
            const valueText = nonEmptyCells[0];
            const parsedValue = parseVolumeOnlyText(valueText);
            if (parsedValue === null) {
                invalidCount++;
                if (isNewRecord) targetList.pop();
                return;
            }

            const item = targetList[existingIndex];
            const existingFieldValue = item[twoColField];
            const isEmpty = getNumericVolume(existingFieldValue) === null;
            // 方案2：行对象不携带 in_watchlist，直接写入字段值
            targetList[existingIndex] = { ...item, [twoColField]: parsedValue };
            historyPatches.push({ stock: stock, [twoColPatchKey]: parsedValue });
            if (isEmpty) { filledCount++; } else { overwritedCount++; }
            if (isNewRecord) addedCount++;
        } else {
            invalidCount++;
            if (isNewRecord) targetList.pop();
        }
    });

    if (filledCount === 0 && overwritedCount === 0) {
        let msg = '未补录任何数据';
        const parts = [];
        if (skippedNotInCurrent > 0) parts.push(`${skippedNotInCurrent}条不在当前股票列表中`);
        if (invalidCount > 0) parts.push(`${invalidCount}行无法识别`);
        if (parts.length) msg += `（${parts.join('，')}）`;
        return msg;
    }

    setAuctionDateData(targetDate, targetList, 'importAuctionHistoryFill');
    saveModule('auction');
    // [PERF-FIX 2026-09-13] 失效后必须立即重建：原实现只 invalidate 不 build，
    // 留下 _topicCacheBuilt=false 的中间态，之后模板逐行调用的 getStockHistoryTopics
    // 会退回全量扫描路径（详见 stocks.js#getStockHistoryTopics）。此处重建一次即可消除。
    invalidateTopicCache();
    buildTopicCache();
    // 阶段二 C：改用字段级 patch 上报，只携带 volume/yest_volume，不再整段推送。
    if (historyPatches.length > 0) {
        patchAuctionFieldBatch(targetDate, historyPatches).catch(function(e) { _dbgLog('[AUCTION-ERR] importAuctionHistoryFill patchAuctionFieldBatch ' + (e && e.message || e)); });
    }

    let statusMsg = `✅ ${targetDate} 补齐${filledCount}个字段`;
    if (overwritedCount > 0) statusMsg += ` 覆盖${overwritedCount}个字段`;
    if (addedCount > 0) statusMsg += ` 新增${addedCount}条数据记录`;
    if (skippedNotInCurrent > 0) statusMsg += ` 跳过${skippedNotInCurrent}条(不在当前股票列表中)`;
    if (invalidCount > 0) statusMsg += ` 无法识别${invalidCount}行`;
    return statusMsg;
}


// ===== 域常量（§16，原 auction.js 2909-2915）=====
export const AUCTION_WATCHLIST_FIELDS = ['note', 'topics', 'source', 'obs_auto_added', 'selected', 'bought', 'sold', 'fixed', 'code'];

export const AUCTION_METRICS_FIELDS = ['volume', 'yest_volume', 'change_pct', 'auc_pct_chg', 'time930', 'seal_count', 'code'];

export const AUCTION_PATCHABLE_FIELDS = AUCTION_WATCHLIST_FIELDS.concat(AUCTION_METRICS_FIELDS.filter(function(f) { return AUCTION_WATCHLIST_FIELDS.indexOf(f) < 0; }));

export var _auctionFirstClearDumped = false;

// ===== §P1-6 纯函数（原 auction-helpers.js，被 app-core.js 复用）=====
export function parseVolumeOnlyText(text) {
    if (!text) return null;
    const trimmed = text.trim();
    if (trimmed.includes('万')) {
        const match = trimmed.match(/(-?\d+\.?\d*)\s*万/);
        return match ? match[1] : null;
    }
    const match = trimmed.match(/^-?\d+\.?\d*$/);
    return match ? trimmed : null;
}

/**
 * 把一行历史补录文本切分为 [股票名, ...数字单元格]。
 * 优先按 Tab 切分；否则按空白切分，并从行尾向前识别末尾的数字列作为数值部分。
 * @param {string} line
 * @returns {string[]}
 */
export function splitHistoryFillLine(line) {
    if (line.indexOf('\t') !== -1) {
        return line.split('\t');
    }
    const tokens = line.trim().split(/\s+/).filter(Boolean);
    if (tokens.length <= 1) {
        return [line.trim()];
    }
    const isNumToken = (t) => parseVolumeOnlyText(t) !== null;
    let splitAt = tokens.length; // 数值列的起始下标
    for (let i = tokens.length - 1; i >= Math.max(1, tokens.length - 2); i--) {
        if (isNumToken(tokens[i])) {
            splitAt = i;
        } else {
            break;
        }
    }
    if (splitAt === tokens.length) {
        // 没有识别到末尾的数字 token，整行当作股票名称
        return [line.trim()];
    }
    const stockName = tokens.slice(0, splitAt).join(' ');
    const numCells = tokens.slice(splitAt);
    return [stockName, ...numCells];
}
