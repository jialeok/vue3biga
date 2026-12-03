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

// 调用猫抓 numcat-proxy（POST），返回 data 字段
// opts.force=true ⇒ 用户手动触发，跳过「9:26 前额度保留」保护
export async function numcatApiPost(apiname, fields, params, pathOverride, opts) {
    if (!(opts && opts.force === true) && _isQuotaReservedNow()) {
        throw new Error('猫抓额度保留中：9:25 云端早盘抓取优先使用猫抓额度（每天仅 10 次），' +
            '9:26 后自动恢复。若要现在手动抓取，请点页面上的手动按钮（会消耗额度）。');
    }
    const body = { apiname: apiname, fields: fields, params: params || {} };
    if (pathOverride) body.path = pathOverride;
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
        // [FIX 2026-09-09] 猫抓免费额度每天仅 10 次，用尽后所有猫抓类按钮都会失败。
        // 此前只抛原始 message（"今日调用额度已用完"），用户无法判断是「代码坏了」还是「额度没了」，
        // 也不知道替代方案 → 这里补上可执行的处置建议。
        if (data.code === 403 || (data.message || '').indexOf('额度') >= 0) {
            throw new Error('猫抓今日额度已用完（免费额度每天 10 次，北京时间 0 点重置）：' +
                (data.message || '') + '。请改用「同花顺接口」组按钮，或明天再试。');
        }
        throw new Error(data.message || ('numcat 接口错误 code=' + data.code));
    }
    return data.data;
}