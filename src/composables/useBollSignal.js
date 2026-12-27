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

/** 盘中更新窗口（北京时间）：09:25 ~ 09:45 */
const LIVE_START_MIN = 9 * 60 + 25;
const LIVE_END_MIN = 9 * 60 + 45;

const targets = new Map();   // key -> { code, name, role, tradeDate, isNextDayBuy, refs }
const states = reactive({}); // key -> buildBollSignal 结果
const openSet = ref(new Set());
const seqMap = new Map();    // key -> 最新请求序号（防旧响应覆盖新状态）

let timer = null;
let visibilityBound = false;
let refreshing = false;

function _isLiveNow() {
    const now = new Date();
    const bj = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000);
    const hm = bj.getHours() * 60 + bj.getMinutes();
    return hm >= LIVE_START_MIN && hm <= LIVE_END_MIN;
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
            // 只轮询「信号观察日 = 今天」的目标：
            //   历史复盘不轮询（数据已定稿）；买点「次日买」在次日才轮询（今天只等待）。
            if (_signalDate(t) === today) keys.push(key);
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
    if (typeof document !== 'undefined' && document.visibilityState === 'visible' && _isLiveNow()) {
        void refreshAll();
    }
}

function ensureTimer() {
    if (typeof window === 'undefined') return;
    if (timer === null) {
        timer = window.setInterval(function() {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            if (_isLiveNow()) void refreshAll();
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

function registerTarget(key, t) {
    const old = targets.get(key);
    if (old) {
        old.refs += 1;
        return;
    }
    targets.set(key, {
        code: String(t.code || ''),
        name: String(t.name || ''),
        role: t.role === 'sell' ? 'sell' : 'buy',
        tradeDate: String(t.tradeDate || ''),
        isNextDayBuy: !!t.isNextDayBuy,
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