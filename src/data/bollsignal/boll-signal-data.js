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

/** 腾讯单次能返回的最大 1 分钟根数（实测 640；1000/2000 会回退 320） */
export const TENCENT_MINUTE_MAX = 640;

const CACHE_MS_LIVE = 30 * 1000;       // 盘中：30 秒
const CACHE_MS_IDLE = 5 * 60 * 1000;   // 非盘中：5 分钟

const _cache = new Map();    // symbol -> { at, rows }
const _inflight = new Map(); // symbol -> Promise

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

/** 仅测试用：清空缓存与单飞（生产代码不要调用） */
export function _clearBollSignalCache() {
    _cache.clear();
    _inflight.clear();
}