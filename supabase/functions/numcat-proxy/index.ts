// ===========================================================================
// numcat-proxy — Supabase Edge Function (Deno)
// 代理「猫抓 numcat」行情 / 情绪 / 选股接口，隐藏 API key（仅从 Deno.env 读取，绝不明文硬编码）。
//
// 前端调用契约（src/data/api/numcat-proxy.js）：
//   POST /functions/v1/numcat-proxy
//   请求体：{ apiname, fields, params, path?, force? }
//   成功返回：{ code: 200, message: 'ok', data: <上游原始 JSON> }
//   失败返回：{ code: <非零>, message, data: null }  ← 前端据此 throw
//
// 上游（猫抓 numcat reference-proxy）：
//   POST https://numcat.net/api/reference-proxy/<path>
//   请求体：{ apiname, apikey, params, fields }
//   响应：  { code: 200, message, fields, items, ... }（成功码为 200）
//
// 部署（二选一）：
//   A. Dashboard：Functions → 新建 numcat-proxy → 粘贴本文件全部内容。
//   B. CLI：supabase functions deploy numcat-proxy  （本文件位置即 supabase/functions/numcat-proxy/index.ts）
// 部署后务必在 Secrets 里设置 NUMCAT_API_KEY（NUMCAT_BASE_URL 可选，默认 https://numcat.net/api/reference-proxy）。
// 函数设置：按需要决定是否关闭 Verify JWT（前端用 anon key 调用）。
// ===========================================================================
//
// ★★ [QUOTA-EDGE-LOG 2026-12-03 用户追问「额度到底被谁花了，有没有限制」] ★★
//
//   两个已证实的窟窿，本文件一次补掉：
//
//   ①【零留痕】此前本函数一条日志都不写 ⇒ 所有「服务端调猫抓」的调用方
//     （range20-precompute 的 15:05 补腿、以及本代理自身）在 bidding_fetch_log 里
//     完全不可见。用户 12-03 追问「9:25 一开盘就 403，谁烧的？」时，只能靠代码推演。
//     ⇒ 现在每次调用都写一行 bidding_fetch_log（job='numcat-proxy-edge'，fire-and-forget，
//       失败绝不影响主请求），带 apiname / ok / 上游 code / 调用方 / 只数 / 期间 /
//       距零点第几分钟。这样「谁在 0:00–09:25 之间调过猫抓」一查就有。
//
//   ②【无上限】此前前端「补十日涨幅腿」（apiname='daily'）没有次数上限：
//     12-03 实测 10:20 与 11:45 共 3 次真打到上游被 403 打回（code=403、page=/、forced=false）。
//     猫抓免费额度**每天仅 10 次**，云端 9:25 必须占 2 次（daily_auc + daily）。
//     ⇒ 这里加服务端每日上限：apiname='daily' 且非 force，当天成功次数 ≥ DAILY_LEG_CAP
//       （默认 3）就直接拒（code=4290），一次上游都不发。
//
//   ⚠️ 为什么上限做在【服务端】而不是浏览器：浏览器内存计数刷新页面就归零；
//     写 localStorage 又违反项目 §8「禁止 localStorage」。服务端按 bidding_fetch_log
//     实际落库行数计数，刷新/换设备/换浏览器都算数，且对 range20 等其它调用方一视同仁。
//
//   ⚠️ 只限 'daily'，⛔ 不限 daily_auc：量比与竞价量是选股命门（§1 唯一来源 = 猫抓），
//     且 range20 的 15:05 补腿也要用 daily_auc —— 一刀切会把正经补数挡死。
// ===========================================================================

const NUMCAT_BASE_URL = (Deno.env.get('NUMCAT_BASE_URL') || 'https://numcat.net/api/reference-proxy').replace(/\/$/, '');
const NUMCAT_API_KEY = Deno.env.get('NUMCAT_API_KEY') || '';

const SB_URL = (Deno.env.get('SUPABASE_URL') || '').replace(/\/$/, '');
const SB_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_ANON_KEY') || '';

/**
 * 前端「补十日涨幅腿」（apiname='daily'）的每日成功次数上限。
 * 依据：猫抓免费额度每天 10 次；云端 9:25 固定占 2 次（daily_auc + daily），
 *      16:00 收盘腿与 16:03 记忘腿再占 2 次，15:05 range20 补腿占 1 次
 *      ⇒ 网页端只留 3 次余量，超了就等于抢云端额度。
 * 要放宽：Supabase Secrets 设 NUMCAT_PROXY_DAILY_CAP（⛔ 不建议超过 4）。
 */
const DAILY_LEG_CAP = Math.max(0, Number(Deno.env.get('NUMCAT_PROXY_DAILY_CAP') || '3'));

// apiname → 上游 reference-proxy 子路径映射（来自仓库 worker 配置与前端调用）
const API_PATH_MAP: Record<string, string> = {
  daily_auc: 'stock/daily_auc',        // 竞价量（前端 numcatApiPost('daily_auc', ...)）
  daily: 'stock/daily',                // 收盘涨幅（前端 numcatApiPost('daily', ...)）
  emoindic_daily: 'market/emoindic-daily', // 情绪周期（worker B fetchNumCatEmotionFull）
  // TODO: 核实 screening / point_monitor 在 numcat reference-proxy 下的真实路径，
  //       当前按基准推测为 stock/screening、stock/point_monitor（前端确有 numcatApiPost('screening'/'point_monitor') 调用）。
  screening: 'stock/screening',
  point_monitor: 'stock/point_monitor',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// --------------------------- 北京时间工具 ---------------------------
// 与前端 numcat-proxy.js / worker 的 logCall 口径一致：一律北京时区，⛔ 不用 UTC。
function bjParts() {
  const bj = new Date(Date.now() + 8 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return {
    ymd: bj.getUTCFullYear() + '-' + p(bj.getUTCMonth() + 1) + '-' + p(bj.getUTCDate()),
    hm: p(bj.getUTCHours()) + ':' + p(bj.getUTCMinutes()),
    minutes: bj.getUTCHours() * 60 + bj.getUTCMinutes(),
  };
}

function countSymbols(symbols: unknown): number {
  if (!symbols) return 0;
  return String(symbols).split(',').filter((s) => s.trim()).length;
}

/** 写一行额度日志（fire-and-forget，⛔ 绝不因日志失败影响主请求） */
function logCall(entry: {
  apiname: string;
  ok: boolean;
  code: unknown;
  message: string;
  caller: string;
  symbols?: unknown;
  startdate?: string;
  enddate?: string;
}): void {
  if (!SB_URL || !SB_KEY) return;
  try {
    const t = bjParts();
    const detail = {
      apiname: entry.apiname,
      code: String(entry.code ?? ''),
      message: String(entry.message || '').slice(0, 160),
      caller: entry.caller,
      hu: t.minutes,                       // 距北京 0 点的分钟数：一眼看出是不是「开盘前烧的」
      symbols_count: countSymbols(entry.symbols),
      startdate: entry.startdate || '',
      enddate: entry.enddate || '',
      via: 'edge',
    };
    const p = fetch(SB_URL + '/rest/v1/bidding_fetch_log', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SB_KEY,
        Authorization: 'Bearer ' + SB_KEY,
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        run_date: t.ymd,
        time_point: t.hm,
        job: 'numcat-proxy-edge',
        source: 'edge',
        ok: entry.ok === true,
        detail,
      }),
    }).catch(() => { /* 静默：日志不能挡住取数 */ });

    // ⚠️⚠️ [EDGE-WAITUNTIL 2026-12-03] 不能只裸 fetch！
    //   Supabase Edge Function 只要 `return new Response(...)`，运行时就可能在
    //   微秒级回收 isolate，未完成的 fetch 直接被掐断 ⇒ 日志「时有时无」，
    //   比不写更坑（查不到就以为没调用）。必须交给 EdgeRuntime.waitUntil 挂住。
    //   EdgeRuntime 是 Supabase 运行时注入的全局对象，TS 里没有声明 ⇒ 走 globalThis。
    const er = (globalThis as unknown as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
    if (er && typeof er.waitUntil === 'function') er.waitUntil(p);
  } catch {
    /* 同上 */
  }
}

/**
 * 今天某个 apiname 已经【成功】调了几次（以 bidding_fetch_log 的实际落库行数为准）。
 * @returns number = 已用次数；null = 读不到（RLS/网络），此时调用方按「不确定 ⇒ 放行」处理。
 */
async function usedToday(apiname: string): Promise<number | null> {
  if (!SB_URL || !SB_KEY) return null;
  try {
    const t = bjParts();
    const q = SB_URL + '/rest/v1/bidding_fetch_log'
      + '?select=id'
      + '&run_date=eq.' + encodeURIComponent(t.ymd)
      + '&job=eq.numcat-proxy-edge'
      + '&ok=is.true'
      + '&detail->>apiname=eq.' + encodeURIComponent(apiname);
    const resp = await fetch(q, {
      method: 'GET',
      headers: {
        apikey: SB_KEY,
        Authorization: 'Bearer ' + SB_KEY,
        // 只要总数，不要行内容 ⇒ 走 HEAD 语义（Range 0-0 + count=exact）
        Prefer: 'count=exact',
        Range: '0-0',
      },
    });
    if (!resp.ok) return null;
    // Content-Range: 0-0/7  或  */7
    const cr = resp.headers.get('content-range') || '';
    const total = Number(cr.split('/')[1]);
    return Number.isFinite(total) ? total : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  // ⚠️ [PATH-WARN 2026-12-03] Supabase 传入的 pathname 是完整路径
  //   `/functions/v1/numcat-proxy/...`，所以 ⛔ 不能用 `=== '/health'` 判等
  //   （旧写法一直没生效，纯属摆设）。统一用 endsWith + query 双通道，
  //   这样不管网关是否剥离子路径，`?quota=1` 这条路一定通。
  if (url.pathname.endsWith('/health') || url.searchParams.has('health')) {
    return json({ ok: true, service: 'numcat-proxy', dailyLegCap: DAILY_LEG_CAP });
  }

  // ★ [QUOTA-EDGE-LOG] 额度自查口：GET .../numcat-proxy/quota 或 ...?quota=1
  //   ⇒ 今天每个 apiname 已用几次（以 bidding_fetch_log 实际落库行数为准）。
  //   用途：用户/我排查「额度到底是谁花的」时，一条 curl 就能看到，不必翻日志表。
  if (url.pathname.endsWith('/quota') || url.searchParams.has('quota')) {
    const names = ['daily', 'daily_auc', 'emoindic_daily'];
    const out: Record<string, unknown> = { date: bjParts().ymd, dailyLegCap: DAILY_LEG_CAP };
    for (const n of names) out[n] = await usedToday(n);
    return json(out);
  }

  if (req.method !== 'POST') {
    return json({ code: -1, message: 'method not allowed', data: null }, 405);
  }

  if (!NUMCAT_API_KEY) {
    return json({ code: -1, message: 'NUMCAT_API_KEY 未配置（请在 Supabase Secrets 设置）', data: null }, 500);
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ code: -1, message: 'invalid JSON body', data: null }, 400);
  }

  const apiname = body.apiname;
  const fields = body.fields;
  const params = body.params || {};
  const pathOverride = body.path;
  const force = body.force === true;
  // 调用方标识：⛔ 优先读 body.caller（前端放 body 里传，见 CORS-HDR-FIX 2026-12-03）。
  //   绝不能要求前端用自定义请求头 x-caller —— Supabase 网关的 CORS 白名单
  //   只有 `authorization, x-client-info, apikey, content-type`，
  //   多一个自定义头就会让浏览器预检失败、请求根本发不出去。
  //   这里仍保留 header 兜底，兼容旧客户端。
  const caller = String(
    (body && body.caller) || req.headers.get('x-caller') || req.headers.get('referer') || '-'
  ).slice(0, 120);

  if (!apiname && !pathOverride) {
    return json({ code: -1, message: 'apiname or path is required', data: null }, 400);
  }

  // path 优先；否则按 apiname 映射到上游子路径
  const upstreamPath = pathOverride || API_PATH_MAP[apiname as string];
  if (!upstreamPath) {
    return json({ code: -1, message: 'unknown apiname: ' + apiname + '（未配置上游路径映射）', data: null }, 400);
  }

  // ★ [QUOTA-EDGE-LOG ②] 每日上限：只限 daily（前端补十日涨幅腿），⛔ 不限 daily_auc。
  if (apiname === 'daily' && !force && DAILY_LEG_CAP > 0) {
    const used = await usedToday('daily');
    if (used !== null && used >= DAILY_LEG_CAP) {
      const msg = '前端「补十日涨幅腿」(daily) 今日已达上限 ' + DAILY_LEG_CAP + ' 次'
        + '（猫抓每天仅 10 次，必须优先留给 9:25 早盘抓取 / 16:00 收盘腿）。'
        + '需要更多请点页面上的手动按钮（会带 force 放行），或明天再试。';
      logCall({
        apiname: 'daily', ok: false, code: 'daily-cap', message: msg, caller,
        symbols: params.symbols, startdate: params.startdate, enddate: params.enddate,
      });
      return json({ code: 4290, message: msg, data: null }, 200);
    }
  }

  const upstreamUrl = NUMCAT_BASE_URL + '/' + upstreamPath.replace(/^\//, '');
  // 上游请求体：apikey 来自 env（不暴露给前端），其余透传前端传入
  const upstreamBody = {
    apiname: apiname,
    apikey: NUMCAT_API_KEY,
    params: params,
    fields: fields,
  };

  const logCtx = {
    apiname: String(apiname || pathOverride || ''),
    caller,
    symbols: params.symbols,
    startdate: params.startdate,
    enddate: params.enddate,
  };

  let upstreamResp: Response;
  try {
    upstreamResp = await fetch(upstreamUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(upstreamBody),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logCall({ ...logCtx, ok: false, code: 'fetch-failed', message: msg });
    return json({ code: -1, message: 'numcat upstream fetch failed: ' + msg, data: null }, 502);
  }

  let upstreamJson: any;
  try {
    upstreamJson = await upstreamResp.json();
  } catch {
    const text = await upstreamResp.text().catch(() => '');
    logCall({ ...logCtx, ok: false, code: 'non-json', message: text.slice(0, 160) });
    return json({ code: -1, message: 'numcat upstream returned non-JSON: ' + text.slice(0, 200), data: null }, 502);
  }

  const code = (typeof upstreamJson?.code === 'number') ? upstreamJson.code : (upstreamResp.ok ? 200 : upstreamResp.status);
  // 上游业务错误（code !== 200）：透传 code/message，前端会 throw
  if (code !== 200) {
    const msg = upstreamJson?.message || 'numcat error';
    logCall({ ...logCtx, ok: false, code: code, message: msg });
    return json({ code, message: msg, data: null }, 200);
  }

  // 前端期望 response.data 上携带 fields / items，因此把上游整体作为 data 透传；
  // 若上游本身已包在 data 字段，则优先用 data（兼容两种响应结构）。
  const payload = (upstreamJson && typeof upstreamJson === 'object' && 'data' in upstreamJson && upstreamJson.data != null)
    ? upstreamJson.data
    : upstreamJson;

  logCall({ ...logCtx, ok: true, code: 200, message: '' });
  return json({ code: 200, message: upstreamJson?.message || 'ok', data: payload });
});
