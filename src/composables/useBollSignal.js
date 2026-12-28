// ===========================================================================
// useBollSignal.js — 「题材量比」1 分钟 BOLL 信号的独立状态与轮询（Composable 层）
//
// 用户口径（2026-12-26）：
//   · 这是【独立进度】：不参与题材量比看板自身的加载进度，加载失败也不影响选股结果；
//   · 早盘实时更新：加载完后自动轮询（只在 09:25~09:45 北京时间、页面可见时）；
//   · 买点侧 / 卖点侧共用同一份信号状态与展开状态（同分笔图两边一致）。
//
// §32：按 code 单飞 + 短缓存（Data 层负责）；本层再按 key 做请求竞态保护。
// §10：单只票失败只影响它自己的标签，不静默吞错。
// ===========================================================================

import { reactive, ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { fetchBollMinuteRows } from '../data/bollsignal/boll-signal-data.js';
import { computeBoll, buildBollSignal, toBjDateStr, toBjHm } from '../logic/bollsignal/boll-signal.js';
import { getNextTradingDay } from '../logic/date/trading-day-helpers.js';

/** 轮询间隔：1 分钟（1 分钟 bar 每分钟才成型，30 秒轮询只会重复拿旧数据） */
const POLL_MS = 60 * 1000;

/** 盘中更新窗口（北京时间）：09:25 起；结束时间按档位分（见 _liveEndMinOf） */
const LIVE_START_MIN = 9 * 60 + 25;
/** 买点侧维持原窗口（2026-12-26 口径：09:25~09:45；买点侧不动） */
const LIVE_END_BUY_MIN = 9 * 60 + 45;
/** 卖点侧普通票：第二窗口 9:41~9:50 + B7 兜底（9:50 最后一根）⇒ 轮询到 9:52 */
const LIVE_END_SELL_NORMAL_MIN = 9 * 60 + 52;
/** 卖点侧弱票：只看第一窗口 + 9:40 兜底 ⇒ 轮询到 9:42 */
const LIVE_END_SELL_WEAK_MIN = 9 * 60 + 42;
/** 卖点侧强势股（2026-12-28 v2.0）：延长监控直到收盘（全天无信号尾盘卖）⇒ 轮询到 15:02 */
const LIVE_END_SELL_STRONG_MIN = 15 * 60 + 2;

const targets = new Map();   // key -> { code, name, role, tradeDate, isNextDayBuy, tier, refs }
const states = reactive({}); // key -> buildBollSignal 结果
const openSet = ref(new Set());
const seqMap = new Map();    // key -> 最新请求序号（防旧响应覆盖新状态）

let timer = null;
let visibilityBound = false;
let refreshing = false;

function _bjHmMin() {
    const now = new Date();
    const bj = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000);
    return bj.getHours() * 60 + bj.getMinutes();
}

/** 某档位目标的盘中轮询结束时刻（分钟） */
function _liveEndMinOf(t) {
    if (!t || t.role !== 'sell') return LIVE_END_BUY_MIN;
    if (t.tier === 'strong') return LIVE_END_SELL_STRONG_MIN;
    if (t.tier === 'weak') return LIVE_END_SELL_WEAK_MIN;
    return LIVE_END_SELL_NORMAL_MIN;
}

function _isLiveNow(t) {
    const hm = _bjHmMin();
    return hm >= LIVE_START_MIN && hm <= _liveEndMinOf(t);
}

/** 当前是否有任何目标处在它的盘中轮询窗口内 */
function _anyLiveNow() {
    let any = false;
    targets.forEach(function(t) {
        if (!any && _isLiveNow(t)) any = true;
    });
    return any;
}

function _targetKey(t) {
    if (!t) return '';
    return [t.role || 'buy', String(t.code || ''), String(t.tradeDate || ''),
        t.isNextDayBuy ? 'next' : 'same'].join('|');
}

function _signalDate(t) {
    if (!t) return '';
    if (!t.isNextDayBuy) return String(t.tradeDate || '');
    const next = getNextTradingDay(String(t.tradeDate || ''));
    return next || String(t.tradeDate || '');
}

function _setState(key, next) {
    states[key] = next;
}

async function refreshKey(key) {
    const t = targets.get(key);
    if (!t) return;
    const my = (seqMap.get(key) || 0) + 1;
    seqMap.set(key, my);
    if (!states[key]) {
        _setState(key, { status: 'loading', progressText: '读取中…', bars: [], signal: null, role: t.role });
    }
    try {
        const targetDate = _signalDate(t);
        // 目标日在腾讯最近 2.6 天 → 腾讯；更早 → 同花顺 all.js 约 2 个月历史（Data 层自动选择）
        const raw = await fetchBollMinuteRows(t.code, targetDate);
        if (my !== seqMap.get(key)) return; // 已有更新的请求，丢弃这次
        const rows = raw.map(function(r) { return Object.assign({}, r); });
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: targetDate,
            role: t.role,
            tier: t.role === 'sell' ? (t.tier || 'normal') : 'normal',
            nowMs: Date.now()
        });
        if (my !== seqMap.get(key)) return;
        _setState(key, res);
    } catch (e) {
        if (my !== seqMap.get(key)) return;
        const msg = (e && e.message) || String(e);
        _setState(key, {
            ok: false,
            status: 'error',
            role: t.role,
            targetDate: _signalDate(t),
            signal: null,
            bars: [],
            progressText: '读取失败：' + msg,
            ruleText: '',
            latest: null,
            updatedText: toBjHm(Date.now())
        });
    }
}

/** 刷新当前页面所有「今天相关」的 target（历史日期不轮询） */
async function refreshAll() {
    if (refreshing) return;
    refreshing = true;
    try {
        const today = toBjDateStr(Date.now());
        const keys = [];
        targets.forEach(function(t, key) {
            // 只轮询「信号观察日 = 今天」且当前处于该档位轮询窗口内的目标：
            //   历史复盘不轮询（数据已定稿）；买点「次日买」在次日才轮询（今天只等待）。
            if (_signalDate(t) === today && _isLiveNow(t)) keys.push(key);
        });
        // 并发限制 4：10~30 只票也不会把腾讯接口打爆
        for (let i = 0; i < keys.length; i += 4) {
            await Promise.all(keys.slice(i, i + 4).map(refreshKey));
        }
    } finally {
        refreshing = false;
    }
}

function _onVisible() {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible' && _anyLiveNow()) {
        void refreshAll();
    }
}

function ensureTimer() {
    if (typeof window === 'undefined') return;
    if (timer === null) {
        timer = window.setInterval(function() {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            if (_anyLiveNow()) void refreshAll();
        }, POLL_MS);
    }
    if (!visibilityBound && typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', _onVisible);
        visibilityBound = true;
    }
}

function stopTimer() {
    if (timer !== null) {
        clearInterval(timer);
        timer = null;
    }
    if (visibilityBound && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', _onVisible);
        visibilityBound = false;
    }
}

function _normTier(role, tier) {
    if (role !== 'sell') return 'normal';
    return tier === 'weak' || tier === 'strong' ? tier : 'normal';
}

function registerTarget(key, t) {
    const old = targets.get(key);
    if (old) {
        old.refs += 1;
        // ★ [BOLL-SELL-TIER 2026-12-28] 档位可能晚到（计划重算后才挂上 bollTier）⇒ 同步更新
        const nextTier = _normTier(t.role === 'sell' ? 'sell' : 'buy', t.tier);
        if (old.tier !== nextTier) {
            old.tier = nextTier;
            void refreshKey(key);
        }
        return;
    }
    targets.set(key, {
        code: String(t.code || ''),
        name: String(t.name || ''),
        role: t.role === 'sell' ? 'sell' : 'buy',
        tradeDate: String(t.tradeDate || ''),
        isNextDayBuy: !!t.isNextDayBuy,
        tier: _normTier(t.role === 'sell' ? 'sell' : 'buy', t.tier),
        refs: 1
    });
    ensureTimer();
    void refreshKey(key);
}

function unregisterTarget(key) {
    const t = targets.get(key);
    if (!t) return;
    t.refs -= 1;
    if (t.refs > 0) return;
    targets.delete(key);
    seqMap.delete(key);
    if (targets.size === 0) stopTimer();
}

/**
 * 组件内注册一个 BOLL 信号目标。
 * @param {() => ({code:string,name:string,role:'buy'|'sell',tradeDate:string,isNextDayBuy?:boolean})} getter
 */
export function useBollSignal(getter) {
    const keyRef = computed(function() { return _targetKey(getter()); });
    const tierRef = computed(function() {
        const g = getter();
        return _normTier(g.role === 'sell' ? 'sell' : 'buy', g.tier);
    });
    const stateRef = computed(function() {
        return states[keyRef.value] || {
            status: 'loading',
            progressText: '读取中…',
            bars: [],
            signal: null,
            role: getter().role || 'buy'
        };
    });

    let registeredKey = '';

    function doRegister() {
        const t = getter();
        const key = _targetKey(t);
        if (!key || !t || !t.code || !t.tradeDate) return;
        registerTarget(key, t);
        registeredKey = key;
    }

    function doUnregister() {
        if (registeredKey) {
            unregisterTarget(registeredKey);
            registeredKey = '';
        }
    }

    onMounted(doRegister);
    onUnmounted(doUnregister);
    watch(keyRef, function() {
        doUnregister();
        doRegister();
    });
    // ★ [BOLL-SELL-TIER 2026-12-28] 档位变化（弱票 / 普通票 / 强势股）⇒ 更新 target 并重算信号
    //   ⛔ 不把 tier 放进 key：key 必须与 TvrbSellBlock 的 bollKey（展开态）保持同构
    watch(tierRef, function(next) {
        const t = targets.get(registeredKey);
        if (!t) return;
        if (t.tier === next) return;
        t.tier = next;
        void refreshKey(registeredKey);
    });

    return { key: keyRef, state: stateRef };
}

/** 买点/卖点两侧共享的展开态（同一只票同一角色同一天是一个开关） */
export function useBollSignalUI() {
    function toggleOpen(key) {
        const next = new Set(openSet.value);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        openSet.value = next;
    }
    function isOpen(key) {
        return openSet.value.has(key);
    }
    return { bollOpenSet: openSet, toggleBollOpen: toggleOpen, isBollOpen: isOpen };
}

/** 仅测试用：重置模块级状态 */
export function _resetBollSignalStore() {
    stopTimer();
    targets.clear();
    seqMap.clear();
    refreshing = false;
    openSet.value = new Set();
    Object.keys(states).forEach(function(k) { delete states[k]; });
}