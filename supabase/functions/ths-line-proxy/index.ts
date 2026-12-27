// ===========================================================================
// ths-line-proxy — Supabase Edge Function (Deno)
// 代理「同花顺网页版」1 分钟 K 线（61/all.js），给 BOLL 面板补约 2 个月历史。
//
// 为什么必须代理：
//   · 同花顺 d.10jqka.com.cn 会校验 Referer：只放行 localhost / 同花顺页面；
//     GitHub Pages（jialeok.github.io）直接请求实测 403；
//   · 浏览器又无法伪造 Referer ⇒ 只能由服务端代取，再返回给前端。
//
// 前端调用契约（src/data/bollsignal/boll-signal-data.js）：
//   GET /functions/v1/ths-line-proxy?code=002005
//   成功：{ ok: true, code, total, rows: [{ t, o, h, l, c, v }] }
//   失败：{ ok: false, error: '...' }
//
// 上游：https://d.10jqka.com.cn/v6/line/hs_<code>/61/all.js
//   · 返回 quotebridge_v6_line_hs_<code>_61_all({...})，压缩列：
//     dates（MMDDHHMM）、price（每根 4 个：low、open-low、high-low、close-low，均 ×priceFactor）、
//     volumn（股）、priceFactor、sortYear。
//   · 已用 002005 2026-12-25 与腾讯 m1 241/241 根收盘价核对一致。
//
// 部署（二选一）：
//   A. GitHub Actions → Deploy Edge Function（ths-line-proxy）→ Run workflow
//   B. Supabase Dashboard → Edge Functions → 新建 ths-line-proxy → 粘贴本文件保存
// 函数设置：verify_jwt = true（前端带 anon key 调用，anon key 是合法 JWT）。
// ===========================================================================

const THS_BASE = 'https://d.10jqka.com.cn';

const CORS_HEADERS: Record<string, string> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

type Row = { t: string; o: number; h: number; l: number; c: number; v: number };

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
    });
}

/**
 * 解析同花顺 61/all.js 的压缩格式 → 标准 OHLCV rows。
 * 纯函数，便于回放 / 排查；⛔ 不依赖任何全局状态。
 */
function parseAll(text: string): Row[] {
    const m = text.match(/^[^(]+\(([\s\S]*)\)\s*$/);
    if (!m) throw new Error('all.js 格式不匹配（不是 quotebridge(...)）');
    const j = JSON.parse(m[1]);
    const f = Number(j.priceFactor) || 100;
    const dates = String(j.dates || '').split(',');
    const prices = String(j.price || '').split(',');
    const vols = String(j.volumn || '').split(',');
    const years: Array<[number, number]> = Array.isArray(j.sortYear) ? j.sortYear : [];
    const yearOf = new Array<number>(dates.length);
    let acc = 0;
    for (const pair of years) {
        const y = Number(pair[0]);
        const cnt = Number(pair[1]);
        for (let i = 0; i < cnt && acc < dates.length; i++) yearOf[acc++] = y;
    }
    const rows: Row[] = [];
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
    if (rows.length === 0) throw new Error('all.js 解析结果为空');
    return rows;
}

Deno.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });

    const url = new URL(req.url);
    if (url.searchParams.get('ping') === '1') {
        return json({ ok: true, service: 'ths-line-proxy' });
    }

    let code = String(url.searchParams.get('code') || '').trim();
    if (req.method === 'POST') {
        try {
            const body = await req.json();
            if (!code) code = String(body?.code || '').trim();
        } catch { /* body 不是 JSON 就忽略，继续用 query code */ }
    }
    if (!/^\d{6}$/.test(code)) {
        return json({ ok: false, error: 'code 必须是 6 位数字' }, 400);
    }

    const upstreamUrl = `${THS_BASE}/v6/line/hs_${code}/61/all.js`;
    let upstream: Response;
    try {
        upstream = await fetch(upstreamUrl, {
            headers: {
                'User-Agent': 'Mozilla/5.0',
                'Referer': 'https://stockpage.10jqka.com.cn/',
            },
        });
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return json({ ok: false, error: '同花顺上游请求失败：' + msg }, 502);
    }
    if (!upstream.ok) {
        return json({ ok: false, error: '同花顺上游 HTTP ' + upstream.status }, 502);
    }

    const text = await upstream.text();
    if (url.searchParams.get('debug') === '1') {
        return json({ ok: true, code, textLength: text.length, head: text.slice(0, 120) });
    }

    try {
        const rows = parseAll(text);
        return new Response(JSON.stringify({
            ok: true,
            code: code,
            total: rows.length,
            start: rows[0]?.t || '',
            end: rows[rows.length - 1]?.t || '',
            rows: rows,
        }), {
            status: 200,
            headers: {
                'Content-Type': 'application/json; charset=utf-8',
                // 历史分钟线盘中/盘后变化很小：缓存 1 小时，避免同花顺被打爆
                'Cache-Control': 'public, max-age=3600',
                ...CORS_HEADERS,
            },
        });
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return json({ ok: false, error: 'all.js 解析失败：' + msg }, 502);
    }
});