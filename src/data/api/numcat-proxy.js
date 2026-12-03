import { state } from '../../logic/app-state.js';
// numcat-proxy.js — 猫抓（numcat）接口代理（data/api/ 层）
// 从 app-core.js 抽离，纯数据层：不碰 DOM，只负责 HTTP 请求和错误处理

import { SUPABASE_ANON_KEY } from '../supabase-client.js';
import { _dbgLog } from '../debug-log.js';

const NUMCAT_PROXY_URL = 'https://tonqfgeyxnnwicjopshn.supabase.co/functions/v1/numcat-proxy';


// ★★ [QUOTA-MORNING-GUARD 2026-12-03 用户报障「早上额度就被用完」] ★★
//   猫抓免费额度每天只有 10 次（北京时间 0 点重置），而云端 worker 9:25 早盘抓取
//   必须占用其中 2 次（daily_auc + daily）。此前网页端（题材量比看板的区间涨幅自愈、
//   龙头历史回填等）会在 0:00–9:25 之间悄悄把额度花光，9:25 worker 一调就 403，
//   整天的竞价量 / 昨日成交量 / 竞价量比 / 抢筹幅度全空 —— 用户看到的现象。
//   ⇒ 9:26 前，【自动】猫抓请求一律拒绝（明确报错，不静默）；用户手动点的按钮
//   传 `{ force: true }` 放行（用户知情、且会看到额度提示）。
const QUOTA_RESERVE_UNTIL_MIN = 9 * 60 + 26;
function _bjMinutesNow() {
    const now = new Date();
    const bj = new Date(now.getTime() + 8 * 3600 * 1000);
    return bj.getUTCHours() * 60 + bj.getUTCMinutes();
}
function _isQuotaReservedNow() {
    return _bjMinutesNow() < QUOTA_RESERVE_UNTIL_MIN;
}

// ★★ [QUOTA-AUDIT 2026-12-03 用户追问「具体是哪个项目花的额度」] ★★
//   云端 worker 的猫抓调用都写 `bidding_fetch_log`，但网页端走 numcat-proxy 的调用
//   此前【一点日志都没有】⇒ 额度被谁花掉查不到。这里补一条「谁在什么时候调了什么接口」
//   的落库留痕（fire-and-forget，失败不影响主请求）：job='numcat-proxy-web'。
//   次日对照 9:25 是否 403，即可点名具体调用方；若 0 条却仍被扣额度 ⇒ 是仓库外的项目共用 key。
function _logNumcatWebCall(apiname, params, ok, code, message, force) {
    try {
        const now = new Date();
        const bj = new Date(now.getTime() + 8 * 3600 * 1000);
        const pad = n => String(n).padStart(2, '0');
        const ymd = bj.getUTCFullYear() + '-' + pad(bj.getUTCMonth() + 1) + '-' + pad(bj.getUTCDate());
        const hm = pad(bj.getUTCHours()) + ':' + pad(bj.getUTCMinutes());
        const p = params || {};
        const detail = {
            apiname: apiname,
            code: code,
            message: String(message || '').slice(0, 160),
            force: force === true,
            symbols_count: p.symbols ? String(p.symbols).split(',').filter(Boolean).length : 0,
            startdate: p.startdate || '',
            enddate: p.enddate || '',
            page: (typeof location !== 'undefined' && location.pathname) || ''
        };
        fetch('https://tonqfgeyxnnwicjopshn.supabase.co/rest/v1/bidding_fetch_log', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'apikey': SUPABASE_ANON_KEY,
                'Authorization': 'Bearer ' + SUPABASE_ANON_KEY
            },
            body: JSON.stringify({ run_date: ymd, time_point: hm, job: 'numcat-proxy-web', ok: ok === true, detail: detail })
        }).catch(function() {});
    } catch (e) {}
}

// 调用猫抓 numcat-proxy（POST），返回 data 字段
// opts.force=true ⇒ 用户手动触发，跳过「9:26 前额度保留」保护
export async function numcatApiPost(apiname, fields, params, pathOverride, opts) {
    if (!(opts && opts.force === true) && _isQuotaReservedNow()) {
        _logNumcatWebCall(apiname, params, false, 'quota-reserved', '9:26 前自动调用被拦（额度保留给云端 9:25）', false);
        throw new Error('猫抓额度保留中：9:25 云端早盘抓取优先使用猫抓额度（每天仅 10 次），' +
            '9:26 后自动恢复。若要现在手动抓取，请点页面上的手动按钮（会消耗额度）。');
    }
    const _forceFlag = (opts && opts.force === true);
    const body = { apiname: apiname, fields: fields, params: params || {} };
    if (pathOverride) body.path = pathOverride;
    // ★ [QUOTA-EDGE-LOG 2026-12-03] force 必须【传到服务端】：
    //   服务端对 apiname='daily'（补十日涨幅腿）有每日上限，force=手动按钮 ⇒ 放行。
    //   ⛔ 以前 force 只在浏览器本地用来跳过 9:26 闸门，服务端根本不知道，等于没传。
    if (_forceFlag) body.force = true;
    // ★★ [CORS-HDR-FIX 2026-12-03] ⛔ 绝对不要用自定义请求头传 caller！
    //   早前版本在这里加了 `'x-caller': location.pathname` —— 致命：
    //   自定义头会升级 CORS 预检的 Access-Control-Request-Headers，
    //   而 Supabase Edge Function 网关的白名单只有
    //   `authorization, x-client-info, apikey, content-type`，**不含 x-caller**
    //   ⇒ 浏览器预检失败，整个请求根本发不出去（fetch 直接 reject）。
    //   ⇒ 改为放进 body（Content-Type: application/json 本来就已触发预检，
    //     加字段不会改变预检形态），服务端从 body.caller 读。
    body.caller = (typeof location !== 'undefined' && location.pathname) || '-';
    let resp;
    try {
        resp = await fetch(NUMCAT_PROXY_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + SUPABASE_ANON_KEY
            },
            body: JSON.stringify(body)
        });
    } catch (netErr) {
        _dbgLog('[NUMCAT-NET-ERR] ' + apiname + ': ' + (netErr && netErr.message || netErr));
        throw new Error('代理请求失败（网络层）：' + (netErr && netErr.message || '未知错误') + '。请确认 numcat-proxy Edge Function 已部署且 NUMCAT_API_KEY 已设置');
    }
    if (!resp.ok) {
        let errBody = '';
        try { errBody = await resp.text(); } catch (e) {}
        _logNumcatWebCall(apiname, params, false, 'http-' + resp.status, errBody, _forceFlag);
        _dbgLog('[NUMCAT-HTTP-ERR] ' + apiname + ': HTTP ' + resp.status + ' ' + resp.statusText + ' body=' + errBody.slice(0, 200));
        if (resp.status === 404) {
            throw new Error('numcat-proxy Edge Function 未部署（HTTP 404）。请在 Supabase Dashboard 部署 numcat-proxy 并设置 NUMCAT_API_KEY');
        }
        if (resp.status === 401 || resp.status === 403) {
            throw new Error('numcat-proxy 鉴权失败（HTTP ' + resp.status + '）。请检查 state.SUPABASE_ANON_KEY 配置');
        }
        if (resp.status === 500) {
            throw new Error('numcat-proxy 内部错误（HTTP 500）：' + errBody.slice(0, 150) + '。请检查 NUMCAT_API_KEY 是否设置');
        }
        throw new Error('numcat-proxy HTTP ' + resp.status + '：' + errBody.slice(0, 100));
    }
    let data;
    try {
        data = await resp.json();
    } catch (jsonErr) {
        let rawBody = '';
        try { rawBody = await resp.text(); } catch (e) {}
        _dbgLog('[NUMCAT-JSON-ERR] ' + apiname + ': 响应非 JSON，body=' + rawBody.slice(0, 200));
        throw new Error('numcat-proxy 返回非 JSON 响应：' + rawBody.slice(0, 100));
    }
    if (data.code !== 200) {
        _logNumcatWebCall(apiname, params, false, data.code, data.message, _forceFlag);
        // ★ [QUOTA-EDGE-LOG 2026-12-03] 服务端每日上限（只对 daily）：
        //   这不是故障，是「额度要留给盘中」的保护。前端如实转述，⛔ 不要让用户以为是代码坏了。
        if (data.code === 4290) {
            throw new Error(data.message || ('前端「补十日涨幅腿」今日已达服务端上限'));
        }
        // [FIX 2026-09-09] 猫抓免费额度每天仅 10 次，用尽后所有猫抓类按钮都会失败。
        // 此前只抛原始 message（"今日调用额度已用完"），用户无法判断是「代码坏了」还是「额度没了」，
        // 也不知道替代方案 → 这里补上可执行的处置建议。
        if (data.code === 403 || (data.message || '').indexOf('额度') >= 0) {
            throw new Error('猫抓今日额度已用完（免费额度每天 10 次，北京时间 0 点重置）：' +
                (data.message || '') + '。请改用「同花顺接口」组按钮，或明天再试。');
        }
        throw new Error(data.message || ('numcat 接口错误 code=' + data.code));
    }
    _logNumcatWebCall(apiname, params, true, 200, '', _forceFlag);
    return data.data;
}