// ===========================================================================
// boll-signal-data.js — 「题材量比」1 分钟 BOLL 信号的行情取数（Data 层）
//
// 数据源：腾讯 mkline（1 分钟），单次最多 640 根 ≈ 最近 2.6 个交易日。
// 选它的原因（2026-12-26 实测）：
//   · 无需 API Key、无需 Referer、返回 Access-Control-Allow-Origin: *，纯前端可直接调用；
//   · 1 分钟序列每天 241 根（09:30 集合竞价 + 09:31~11:30 + 13:01~15:00），
//     与同花顺软件一致；
//   · 002005 与同花顺网页版 all.js 的收盘价 241/241 完全一致（BOLL 只用收盘价）。
//
// §5：唯一数据入口。组件 / composable 不直接 fetch。
// §32：同 symbol 的并发请求合并（单飞）+ 短缓存，避免多个行重复打同一只票。
// ===========================================================================

import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../supabase-client.js';

/** 腾讯单次能返回的最大 1 分钟根数（实测 640；1000/2000 会回退 320） */
export const TENCENT_MINUTE_MAX = 640;

const CACHE_MS_LIVE = 30 * 1000;       // 盘中：30 秒
const CACHE_MS_IDLE = 5 * 60 * 1000;   // 非盘中：5 分钟

const THS_CACHE_MS = 6 * 60 * 60 * 1000; // 同花顺历史（约 2 个月）盘中基本不变：6 小时

const _cache = new Map();    // symbol -> { at, rows }
const _inflight = new Map(); // symbol -> Promise
const _thsCache = new Map(); // code -> { at, rows }
const _thsInflight = new Map(); // code -> Promise

/** 6 位 A 股代码 -> 腾讯前缀（sh / sz / bj） */
export function toTencentSymbol(code) {
    const c = String(code || '').trim();
    if (!/^\d{6}$/.test(c)) return '';
    // 北交所：920xxx / 43xxxx / 83xxxx / 87xxxx / 88xxxx
    if (/^(920|43|83|87|88)/.test(c)) return 'bj' + c;
    // 沪市：6xxxxx / 900xxx（B股）
    if (/^(6|900)/.test(c)) return 'sh' + c;
    // 深市：0 / 1 / 2 / 3 开头（含 000/001/002/003/300/301/200 B股）
    return 'sz' + c;
}

/** 北京时间是否处于早盘 09:25~09:45（盘中才需要 30 秒缓存 / 轮询） */
function _isLiveWindow() {
    const now = new Date();
    const bj = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000);
    const hm = bj.getHours() * 60 + bj.getMinutes();
    return hm >= 9 * 60 + 25 && hm <= 9 * 60 + 45;
}

async function _fetchTencent(symbol) {
    const url = 'https://ifzq.gtimg.cn/appstock/app/kline/mkline?param=' + symbol + ',m1,,' + TENCENT_MINUTE_MAX;
    let res;
    try {
        res = await fetch(url, { headers: { Accept: 'application/json' } });
    } catch (e) {
        const err = new Error('网络请求失败：' + ((e && e.message) || String(e)));
        err.code = 'network';
        throw err;
    }
    if (!res.ok) {
        const err = new Error('HTTP ' + res.status);
        err.code = 'http-' + res.status;
        throw err;
    }
    let json;
    try {
        json = await res.json();
    } catch (e) {
        const err = new Error('返回非 JSON');
        err.code = 'bad-json';
        throw err;
    }
    const block = json && json.data && json.data[symbol];
    const arr = block && block.m1;
    if (!Array.isArray(arr) || arr.length === 0) {
        const err = new Error('无分钟数据（停牌或数据源未返回）');
        err.code = 'no-m1-data';
        throw err;
    }
    const rows = [];
    for (const x of arr) {
        if (!x || x.length < 6) continue;
        const o = Number(x[1]);
        const c = Number(x[2]);
        const h = Number(x[3]);
        const l = Number(x[4]);
        if (![o, c, h, l].every(Number.isFinite)) continue;
        rows.push({
            t: String(x[0]),
            o: o,
            c: c,
            h: h,
            l: l,
            v: Number(x[5]) || 0
        });
    }
    if (rows.length === 0) {
        const err = new Error('分钟数据解析为空');
        err.code = 'empty-rows';
        throw err;
    }
    return rows;
}

/**
 * 拉取某只 A 股的 1 分钟 K 线（腾讯 m1，最多 640 根）。
 * 同 symbol 并发合并；盘中缓存 30 秒，非盘中缓存 5 分钟。
 * @returns {Promise<Array<{t:string,o:number,c:number,h:number,l:number,v:number}>>}
 */
export async function fetchTencentMinute(code) {
    const symbol = toTencentSymbol(code);
    if (!symbol) {
        const err = new Error('非法股票代码：' + code);
        err.code = 'invalid-code';
        throw err;
    }
    const ttl = _isLiveWindow() ? CACHE_MS_LIVE : CACHE_MS_IDLE;
    const hit = _cache.get(symbol);
    if (hit && Date.now() - hit.at < ttl) return hit.rows;
    if (_inflight.has(symbol)) return _inflight.get(symbol);
    const p = _fetchTencent(symbol)
        .then(function(rows) {
            _cache.set(symbol, { at: Date.now(), rows: rows });
            return rows;
        })
        .finally(function() {
            _inflight.delete(symbol);
        });
    _inflight.set(symbol, p);
    return p;
}

// ===========================================================================
// 同花顺 61/all.js 历史（约 2 个月）—— 补 BOLL 面板更早日期
// ===========================================================================

/**
 * 解析同花顺 61/all.js 压缩格式（与 ths-line-proxy 内的 parseAll 同一口径）。
 * price 每 4 个值 = [low, open-low, high-low, close-low] × priceFactor；volumn = 股。
 * 纯函数，便于单元测试；⛔ 不依赖缓存/网络。
 */
export function parseThsLineAll(text) {
    const m = String(text || '').match(/^[^(]+\(([\s\S]*)\)\s*$/);
    if (!m) {
        const err = new Error('同花顺 all.js 格式不匹配');
        err.code = 'bad-ths-format';
        throw err;
    }
    const j = JSON.parse(m[1]);
    const f = Number(j.priceFactor) || 100;
    const dates = String(j.dates || '').split(',');
    const prices = String(j.price || '').split(',');
    const vols = String(j.volumn || '').split(',');
    const years = Array.isArray(j.sortYear) ? j.sortYear : [];
    const yearOf = new Array(dates.length);
    let acc = 0;
    for (const pair of years) {
        const y = Number(pair[0]);
        const cnt = Number(pair[1]);
        for (let i = 0; i < cnt && acc < dates.length; i++) yearOf[acc++] = y;
    }
    const rows = [];
    for (let i = 0; i < dates.length; i++) {
        const d = String(dates[i] || '').padStart(8, '0');
        if (d.length !== 8) continue;
        const y = yearOf[i] || 2026;
        const low = Number(prices[i * 4]) / f;
        const open = low + Number(prices[i * 4 + 1]) / f;
        const high = low + Number(prices[i * 4 + 2]) / f;
        const close = low + Number(prices[i * 4 + 3]) / f;
        if (![open, high, low, close].every(Number.isFinite)) continue;
        rows.push({ t: `${y}${d}`, o: open, h: high, l: low, c: close, v: Number(vols[i]) || 0 });
    }
    if (rows.length === 0) {
        const err = new Error('同花顺 all.js 解析结果为空');
        err.code = 'empty-ths-rows';
        throw err;
    }
    return rows;
}

/** 开发环境（localhost）可直接请求同花顺；生产必须走 ths-line-proxy（同花顺只放行 localhost/同花顺 Referer） */
function _isDevEnv() {
    try {
        if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.DEV) return true;
    } catch (e) { /* ignore */ }
    return typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
}

async function _fetchThsDirect(code) {
    const url = 'https://d.10jqka.com.cn/v6/line/hs_' + code + '/61/all.js';
    let res;
    try {
        res = await fetch(url, { headers: { Accept: 'text/plain' } });
    } catch (e) {
        const err = new Error('同花顺历史请求失败：' + ((e && e.message) || String(e)));
        err.code = 'network';
        throw err;
    }
    if (!res.ok) {
        const err = new Error('同花顺历史 HTTP ' + res.status);
        err.code = 'http-' + res.status;
        throw err;
    }
    return parseThsLineAll(await res.text());
}

async function _fetchThsProxy(code) {
    const url = SUPABASE_URL + '/functions/v1/ths-line-proxy?code=' + encodeURIComponent(code);
    let res;
    try {
        res = await fetch(url, {
            headers: {
                'apikey': SUPABASE_ANON_KEY,
                'Authorization': 'Bearer ' + SUPABASE_ANON_KEY
            }
        });
    } catch (e) {
        const err = new Error('历史代理请求失败：' + ((e && e.message) || String(e)));
        err.code = 'network';
        throw err;
    }
    if (!res.ok) {
        const err = new Error('历史代理 HTTP ' + res.status + '（请确认已部署 ths-line-proxy）');
        err.code = 'proxy-http-' + res.status;
        throw err;
    }
    let j;
    try {
        j = await res.json();
    } catch (e) {
        const err = new Error('历史代理返回非 JSON');
        err.code = 'bad-json';
        throw err;
    }
    if (!j || j.ok !== true || !Array.isArray(j.rows)) {
        const err = new Error((j && j.error) || '历史代理返回异常');
        err.code = 'proxy-bad-body';
        throw err;
    }
    return j.rows;
}

/** 拉同花顺 61/all.js 历史（约 43~49 个交易日 ≈ 2 个月）；同 code 单飞 + 6 小时缓存 */
export async function fetchThsHistory(code) {
    const c = String(code || '').trim();
    if (!/^\d{6}$/.test(c)) {
        const err = new Error('非法股票代码：' + code);
        err.code = 'invalid-code';
        throw err;
    }
    const hit = _thsCache.get(c);
    if (hit && Date.now() - hit.at < THS_CACHE_MS) return hit.rows;
    if (_thsInflight.has(c)) return _thsInflight.get(c);
    const p = (_isDevEnv() ? _fetchThsDirect(c) : _fetchThsProxy(c))
        .then(function(rows) {
            _thsCache.set(c, { at: Date.now(), rows: rows });
            return rows;
        })
        .finally(function() {
            _thsInflight.delete(c);
        });
    _thsInflight.set(c, p);
    return p;
}

function _mergeRows(primary, extra) {
    const map = new Map();
    (primary || []).forEach(function(r) { if (r && r.t) map.set(String(r.t), r); });
    (extra || []).forEach(function(r) { if (r && r.t) map.set(String(r.t), r); });
    return Array.from(map.values()).sort(function(a, b) {
        return String(a.t).localeCompare(String(b.t));
    });
}

/**
 * BOLL 面板统一取数：
 *   · 目标日在腾讯最近 2.6 天内 → 直接用腾讯（盘中更快，30 秒缓存）；
 *   · 目标日更早 → 拉同花顺 all.js 历史（约 2 个月）并与腾讯合并。
 */
export async function fetchBollMinuteRows(code, targetDate) {
    const td = String(targetDate || '').replace(/-/g, '');
    let tencent = [];
    let tencentErr = null;
    try {
        tencent = await fetchTencentMinute(code);
    } catch (e) {
        tencentErr = e;
    }
    if (!td) {
        if (tencent.length) return tencent;
        throw tencentErr || new Error('无分钟数据');
    }
    // 关键：必须判断「目标日 09:30~09:40 窗口」是否存在，而不是「目标日有没有任意数据」。
    // 腾讯 640 根从昨天 10:53 起：12-23 可能只有 10:53 以后，09:30 窗口缺失 ⇒ 必须走历史。
    const hasTargetWindow = tencent.some(function(r) {
        const t = String(r.t);
        const hm = t.slice(8);
        return t.slice(0, 8) === td && hm >= '0930' && hm <= '0940';
    });
    if (hasTargetWindow) return tencent;
    try {
        const ths = await fetchThsHistory(code);
        return _mergeRows(ths, tencent);
    } catch (e) {
        if (tencent.length === 0 && tencentErr) throw tencentErr;
        throw e;
    }
}

/** 仅测试用：清空缓存与单飞（生产代码不要调用） */
export function _clearBollSignalCache() {
    _cache.clear();
    _inflight.clear();
    _thsCache.clear();
    _thsInflight.clear();
}