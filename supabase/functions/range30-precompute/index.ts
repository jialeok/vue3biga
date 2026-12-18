// ============================================================================
// range30-precompute — 「30 日涨幅 · 宽池」云端预计算（Supabase Edge Function）
// ============================================================================
//
// ── 一句话职责 ──────────────────────────────────────────────────────────────
//   把「近 40 个交易日名单」这一整片池子的 30 日涨幅算出来、写进
//   `stock_range30_pct`（**只写 leg='close'**）。定时由 pg_cron 触发，
//   见 `db/create_range30_cron.sql`（北京 09:05 / 09:20 / 16:40）。
//
// ── 为什么要有它（2026-12-11 用户口径）─────────────────────────────────────
//   「把 30 日宽池加进同一个函数（或另起 range30-precompute + 一条 pg_cron）成本最低。
//    这个更可靠些，因为 20 日每天都能正常获取，高效。」
//   取证：宽池原来只由 GitHub Actions（.github/workflows/range30-cloud.yml）算。Actions 的
//   schedule 是「尽力而为」：2026-12-11 那趟 cron 定的是北京 09:28，实际落地 10:02，
//   而且算的是「含今天那根实时价」的口径（既不是竞价口径也不是收盘口径）；
//   11-20 更是三趟全丢 ⇒ 当天 30 日涨幅整列空白。20 日涨幅走 Supabase pg_cron 却天天准点。
//   ⇒ 宽池迁移到本函数 + pg_cron，与 20 日同一条「云端定时 + 读表」路径。
//
// ── 谁写 stock_range30_pct（leg='close'）—— 三个写入方，职责不重叠 ────────────
//   ① 本函数（**主路径 · 宽池**，≈680 只）
//        · 候选池 = 当天名单 ∪ 近 40 个交易日名单（覆盖「30天补位 / 20天补位 / 龙头组」注入行）
//        · 北京 **09:05**（mode=open）：窗口末日 = 上一个交易日 ⇒ 写「截至昨收」；只填空、不覆盖
//          ⇒ 用户硬指标「9:26 全部拿到数据」靠这一趟（≈60s，09:06 前落库）
//        · 北京 **09:20**（mode=open，补漏）：同一口径，只补 09:05 漏掉的；已齐就 3 次请求秒退
//        · 北京 **16:40**（mode=close）：窗口末日 = 今天 ⇒ 写当天真实收盘；覆盖当天所有行
//   ② Cloudflare Worker（`workers/bidding-auto-fetch/logic/range30-fill.js`，只算当天名单 ≈100 只）
//        · 09:26 / 09:27 只填空（同为「截至昨收」口径，值与本函数相同）；16:03 收盘覆盖
//        · 它的意义是「9:25 名单刚落库、宽池里还没有今天的新面孔」那几分钟的兜底，是①的子集
//   ③ 前端 `src/logic/auction/range30.js`（浏览器现算，只是缓存加速层；仅在读表不可用时用）
//   ⇒ 三者都按主键 (date,stock,leg) 幂等 upsert，重叠部分算出同一个值。
//   ⛔ 不要新增第四个写入方；⛔ 本函数不写 leg='auc'（30 日不落竞价腿，竞价口径由前端
//      `range30-auction-leg.js` 用 recoverAuctionLeg 实时反解）。
//
// ── 为什么不跟别人抢上游（2026-12-11 用户口径「不能和其它冲突」）────────────────
//   09:05 / 09:20 这两趟刻意避开 09:25（20 日涨幅 auc 轮，数百次请求）与 09:25~09:27
//   （Worker 抓名单/量比）。16:40 与 Worker 16:03 收盘轮隔 37 分钟。
//   ⇒ 09:26 打开「30日涨幅」toggle 时，宽池的值已经在表里（本函数 09:05 就写完了）。
//
// ── 口径（⛔ 不许在这里另写第二套公式）──────────────────────────────────────
//   公式与 `src/logic/auction/range30-math.js` **逐字一致**（下面是它的自包含副本，
//   因为 Edge Function 不能 import 仓库里带浏览器依赖的文件）：
//     · 窗口 = 含 asOf 在内往前 30 个交易日；baseDate = 窗口首日的前一个交易日；
//     · 30 日涨幅 = 期末收盘 / 期初前收盘 − 1（一次性比值，等价于逐日连乘但少一层舍入）；
//     · 停牌等价：取「≤ 目标日的最后一根 bar」；次新 / 面内成交腿 < 10 根 ⇒ 判不出（§10 不补 0）。
//   ★ 改公式必须两处同步，否则云端与前端会给出两个数。
//
// ── 数据源（与 worker / 前端同一条上游，0 猫抓额度）─────────────────────────
//   · 日线：同花顺 `/api/a-share/prices/historical-batch`（原生批量 10 只/次，
//     经既有 fuyao-proxy Edge Function 代理，**不新增任何密钥、不消耗猫抓额度**）；
//   · 交易日历：同花顺上证指数 `000001.SH`（指数不停牌，bar 日期就是真值；⛔ 别用 weekday 近似）。
//
// ── 参数（pg_cron 只需带 token + mode）─────────────────────────────────────
//   token=range30-cron-2026            必填，防匿名滥用烧上游（与 SQL 里保持一致）
//   mode=open|close|auto               缺省 auto：北京 ≥15:00 判 close，否则 open
//   date=YYYY-MM-DD                    缺省北京今天（可用于补历史某天）
//   overwrite=1|0                      close 模式默认 1（收盘覆盖），open 模式默认 0（只填空）
//   dry=1                              只算不写
//   ping=1                             只回 pong（部署后连通性检查，不打上游）
//
// ── 红线 ────────────────────────────────────────────────────────────────────
//   §10 读失败 ≠ 空数据：名单/日历读不到 ⇒ 整轮停止（ok:false），⛔ 不写任何行；
//       算不出的票一律不写（⛔ 不补 0）；
//   §11 逐批写库：每批（10 只）算完立刻 upsert ⇒ 即使函数被 wall clock 打断，已算部分也在库里；
//   §32 幂等：任何时候重跑都不会产生重复行或错值。
// ============================================================================

const VERSION = 'r30-edge-2026-12-18';

const TOKEN = 'range30-cron-2026'; // 与 db/create_range30_cron.sql 一致

const SB_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const FUYAO_PROXY = SB_URL.replace(/\/$/, '') + '/functions/v1/fuyao-proxy';

const BATCH_PATH = '/api/a-share/prices/historical-batch'; // 同花顺批量日线（10 只/次）
const INDEX_PATH = '/api/a-share-index/prices/historical'; // 同花顺指数日线（交易日历）

const WINDOW_DAYS = 30; // 与 src/logic/auction/range30-math.js#RANGE30_WINDOW_DAYS 一致
const MIN_LEGS = 10; // 与 #RANGE30_MIN_LEGS 一致
const UNIVERSE_TRADING_DAYS = 40; // 候选池深度（> 30 的「30天补位」窗口 + 龙头名册回看余量）
const BAR_BUFFER_DAYS = 20; // 取日线时向前多留的自然日（要拿到 baseDate 那根，长假也够）

const BATCH_MAX = 10; // 同花顺批量上限
const CONCURRENCY = 3; // 实测：再高会返回被截断的少数几根 K 线
const GAP_MS = 250; // 批间最小间隔（上游瞬时高并发会 429 / code=4001）
const REQ_TIMEOUT_MS = 25000;
const ATTEMPTS = 3;

const TOTAL_BUDGET_MS = 105000; // 总预算：超时就停手，已写部分保留（§11）；留 15s 给 pg_net 的 120s 超时
const WATCHLIST_WAIT_MS = 40000; // 仅「09:25 之后」的 open 跑才等名单落库（09:05/09:20 那两趟不等）
const WATCHLIST_POLL_MS = 5000;
const PAGE = 1000; // PostgREST 单次响应上限（静默截断，必须分页）

interface Bar {
  ymd: string;
  close: number;
}

interface Win {
  dates: string[];
  start: string;
  end: string;
  baseDate: string;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── 时间（中国无夏令时，恒 +8h）──────────────────────────────────────────────
function beijingNow(): Date {
  return new Date(Date.now() + 8 * 3600 * 1000);
}
function todayYmd(): string {
  return beijingNow().toISOString().slice(0, 10);
}
function beijingHhmm(): string {
  return beijingNow().toISOString().slice(11, 16);
}
function shiftYmd(ymd: string, deltaDays: number): string {
  return new Date(Date.parse(ymd + 'T00:00:00Z') + deltaDays * 86400000).toISOString().slice(0, 10);
}

// ── Supabase REST（anon key；表都是 RLS allow_all，与前端同权限）──────────────
async function sbRest(
  method: string,
  path: string,
  body?: unknown,
  range?: [number, number],
): Promise<unknown> {
  const headers: Record<string, string> = {
    apikey: ANON_KEY,
    Authorization: 'Bearer ' + ANON_KEY,
    'Content-Type': 'application/json',
  };
  if (method === 'POST') headers['Prefer'] = 'resolution=merge-duplicates,return=minimal';
  if (range) {
    headers['Range'] = range[0] + '-' + range[1];
    headers['Range-Unit'] = 'items';
  }
  const resp = await fetch(SB_URL.replace(/\/$/, '') + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!resp.ok) {
    const t = await resp.text().catch(() => '');
    throw new Error('REST ' + method + ' ' + path + ' -> HTTP ' + resp.status + ' ' + t.slice(0, 200));
  }
  if (method === 'GET') {
    try {
      return await resp.json();
    } catch {
      return [];
    }
  }
  return null;
}

/** 分页读全（PostgREST 单次最多 1000 行，超出会静默截断） */
async function sbGetAll(path: string): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for (let off = 0; off < 40000; off += PAGE) {
    const part = await sbRest('GET', path + '&limit=' + PAGE + '&offset=' + off);
    const arr = Array.isArray(part) ? (part as Array<Record<string, unknown>>) : [];
    out.push(...arr);
    if (arr.length < PAGE) break;
  }
  return out;
}

// ── 同花顺（经 fuyao-proxy；不新增密钥、不消耗猫抓额度）─────────────────────
/** 6 位代码 → thscode（与 src/data/api/fuyao-proxy.js#tickerToThscode 逐字一致；92 段必须在 9 之前） */
function thscode(ticker: string): string {
  const t = String(ticker ?? '').trim();
  if (!t || t.indexOf('.') >= 0) return t;
  if (t.length !== 6) return t;
  if (t.charAt(0) === '6') return t + '.SH';
  if (t.charAt(0) === '0' || t.charAt(0) === '3') return t + '.SZ';
  if (t.charAt(0) === '8' || t.charAt(0) === '4') return t + '.BJ';
  if (t.slice(0, 2) === '92') return t + '.BJ';
  if (t.charAt(0) === '9') return t + '.SH';
  return t + '.SZ';
}

/** date_ms（北京零点的 UTC 毫秒） → 'YYYY-MM-DD' */
function msToYmd(ms: number): string {
  return new Date(Number(ms) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 同花顺 item 数组 → Bar[]（只留 close>0 的合法 bar） */
function barsOf(items: unknown): Bar[] {
  const out: Bar[] = [];
  for (const it of (Array.isArray(items) ? items : []) as Array<Record<string, unknown>>) {
    if (!it || it.date_ms === null || it.date_ms === undefined) continue;
    const close = Number(it.close_price);
    if (!Number.isFinite(close) || close <= 0) continue;
    out.push({ ymd: msToYmd(Number(it.date_ms)), close });
  }
  return out;
}

/** 从上游错误文案里取「Retry after N ms」（fuyao-proxy 限流时会给精确等待时长） */
function retryAfterMsOf(msg: string): number {
  const m = /Retry after\s+(\d+)\s*ms/i.exec(msg || '');
  const n = m ? Number(m[1]) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 调 fuyao-proxy（超时 + 重试 + 退避）；信封 code !== 0 视为失败 */
async function fyGet(path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const url = new URL(FUYAO_PROXY);
  url.searchParams.set('path', path);
  for (const k of Object.keys(params)) url.searchParams.set(k, params[k]);
  let lastErr: unknown = null;
  // ★ [R30-RATE 2026-12-18] 上游限流（实测：`Rate limit exceeded … Retry after 37184ms`）必须按它给的
  //   Retry after 等待再重试；旧版只有 300ms 退避 ⇒ 12-18 只算成 290/702 只、宽池大面积缺失。
  //   额外给 3 次机会专供限流重试；普通错误仍按 ATTEMPTS 次。
  const maxAttempts = ATTEMPTS + 3;
  let pause = 0;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (pause > 0) { await sleep(pause); pause = 0; }
    else if (attempt > 0) await sleep(300 * attempt);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQ_TIMEOUT_MS);
    try {
      const resp = await fetch(url.toString(), {
        headers: { Authorization: 'Bearer ' + ANON_KEY },
        signal: ctrl.signal,
      });
      if (!resp.ok) throw new Error('fuyao-proxy HTTP ' + resp.status);
      const json = await resp.json();
      if (!json || json.code !== 0) {
        throw new Error('fuyao code=' + String(json && json.code) + ' ' + String((json && json.message) || ''));
      }
      return (json.data ?? {}) as Record<string, unknown>;
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : String(e);
      const wait = retryAfterMsOf(msg);
      if (wait > 0 && attempt < maxAttempts - 1) pause = Math.min(wait + 300, 45000);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

// ════════════════════════════════════════════════════════════════════════════
// 纯计算（与 src/logic/auction/range30-math.js 逐字同口径；★ 改公式必须两处同步）
// ════════════════════════════════════════════════════════════════════════════
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

function normalizeBars(bars: Bar[]): Bar[] {
  const byDate = new Map<string, Bar>();
  (bars || []).forEach((b) => {
    if (!b) return;
    const ymd = String(b.ymd || '').slice(0, 10);
    if (!YMD_RE.test(ymd)) return;
    const close = Number(b.close);
    if (!Number.isFinite(close) || close <= 0) return;
    byDate.set(ymd, { ymd, close });
  });
  return Array.from(byDate.values()).sort((a, b) => (a.ymd < b.ymd ? -1 : a.ymd > b.ymd ? 1 : 0));
}

function barOnOrBefore(series: Bar[], ymd: string): Bar | null {
  if (!ymd || !Array.isArray(series)) return null;
  let out: Bar | null = null;
  for (let i = 0; i < series.length; i++) {
    if (series[i].ymd <= ymd) out = series[i];
    else break;
  }
  return out;
}

function windowFromTradingDays(tradingDays: string[], asOf: string, n: number): Win | null {
  const want = Math.max(1, Number(n) || WINDOW_DAYS);
  const end = String(asOf || '').slice(0, 10);
  if (!YMD_RE.test(end)) return null;
  const days = (tradingDays || [])
    .filter((d) => YMD_RE.test(String(d || '')))
    .map((d) => String(d).slice(0, 10));
  if (days.length < want) return null;
  let endIdx = -1;
  for (let i = 0; i < days.length; i++) {
    if (days[i] <= end) endIdx = i;
    else break;
  }
  if (endIdx < 0) return null;
  const startIdx = endIdx - want + 1;
  if (startIdx < 0) return null;
  const baseIdx = startIdx - 1;
  return {
    dates: days.slice(startIdx, endIdx + 1),
    start: days[startIdx],
    end: days[endIdx],
    baseDate: baseIdx >= 0 ? days[baseIdx] : '',
  };
}

function range30InWindow(bars: Bar[], win: Win): { pct: number; days: number } | null {
  if (!win || !win.baseDate || !win.start || !win.end) return null;
  const series = normalizeBars(bars);
  if (series.length === 0) return null;
  const endBar = barOnOrBefore(series, win.end);
  const baseBar = barOnOrBefore(series, win.baseDate);
  if (!endBar || !baseBar) return null; // 次新股天然落这里（⛔ 不拿上市首日凑数）
  if (endBar.ymd <= baseBar.ymd) return null; // 区间内完全没成交
  let legs = 0;
  for (let i = 0; i < series.length; i++) {
    const d = series[i].ymd;
    if (d >= win.start && d <= win.end) legs++;
  }
  if (legs < MIN_LEGS) return null;
  const pct = (endBar.close / baseBar.close - 1) * 100;
  if (!Number.isFinite(pct)) return null;
  return { pct, days: legs };
}

// ════════════════════════════════════════════════════════════════════════════
// 数据读取
// ════════════════════════════════════════════════════════════════════════════
/** 交易日历：上证指数日线日期（升序，已过滤 ≤ endYmd） */
async function tradingCalendar(endYmd: string, logs: string[]): Promise<string[]> {
  const startMs = Date.parse(shiftYmd(endYmd, -180) + 'T00:00:00Z');
  const endMs = Date.parse(endYmd + 'T00:00:00Z') + 86400000 - 1;
  const data = await fyGet(INDEX_PATH, {
    thscode: '000001.SH',
    interval: '1d',
    start: String(startMs),
    end: String(endMs),
    adjust: 'none',
  });
  const cal = barsOf(data.item).map((b) => b.ymd).filter((d) => d <= endYmd).sort();
  logs.push('交易日历：同花顺 000001.SH ' + cal.length + ' 天，最新 ' + (cal[cal.length - 1] ?? '-'));
  return cal;
}

/** 等 9:25 名单落库（open 模式且目标日=今天时才等；⛔ 等到超时也照常往下走，只是池子会小） */
async function waitForWatchlist(date: string, logs: string[]): Promise<void> {
  const deadline = Date.now() + WATCHLIST_WAIT_MS;
  for (;;) {
    const rows = await sbRest(
      'GET',
      '/rest/v1/auction_watchlist?select=stock&date=eq.' + date + '&limit=1',
    );
    if (Array.isArray(rows) && rows.length > 0) return;
    if (Date.now() >= deadline) {
      logs.push('⚠️ 等待 ' + Math.round(WATCHLIST_WAIT_MS / 1000) + 's 仍未见 ' + date + ' 的 auction_watchlist');
      return;
    }
    await sleep(WATCHLIST_POLL_MS);
  }
}

/**
 * 候选池 = 当天名单 ∪ 近 N 个交易日名单。
 * ⛔ 别改成「只算当天名单」：30日涨幅 toggle 下还有 30天补位 / 20天补位 / 龙头组
 *   三类**注入行**，它们不在当天名单里（2026-11-18 报障「带 20天/30天 标签的行名字后面一片空白」）。
 */
async function buildUniverse(
  date: string,
  cal: string[],
  logs: string[],
): Promise<Array<{ stock: string; code: string }>> {
  const names = new Map<string, string>(); // stock -> code（'' = 还没有）
  const pushRows = (rows: Array<Record<string, unknown>>) => {
    for (const r of rows || []) {
      const n = String(r.stock ?? '').trim();
      if (!n) continue;
      const c = String(r.code ?? '').replace(/\D/g, '');
      const old = names.get(n);
      if (old === undefined) names.set(n, c.length === 6 ? c : '');
      else if (old.length !== 6 && c.length === 6) names.set(n, c);
    }
  };

  try {
    pushRows(await sbGetAll('/rest/v1/auction_watchlist?select=stock,code&date=eq.' + date));
  } catch (e) {
    logs.push('当天名单读取失败: ' + (e instanceof Error ? e.message : String(e)));
  }

  const uniStart = cal.length > UNIVERSE_TRADING_DAYS
    ? cal[cal.length - UNIVERSE_TRADING_DAYS]
    : (cal[0] ?? date);
  try {
    pushRows(
      await sbGetAll(
        '/rest/v1/auction_watchlist?select=stock,code&date=gte.' + uniStart + '&date=lte.' + date,
      ),
    );
    logs.push('候选池 ' + uniStart + '~' + date + '（近 ' + UNIVERSE_TRADING_DAYS + ' 个交易日名单）');
  } catch (e) {
    logs.push('候选池读取失败（退化为只要当天名单）: ' + (e instanceof Error ? e.message : String(e)));
  }

  return Array.from(names.entries()).map(([stock, code]) => ({ stock, code }));
}

/** 缺 code 的回退 stockcodemap（分块，避免 in.(...) URL 过长） */
async function fillCodes(targets: Array<{ stock: string; code: string }>, logs: string[]): Promise<void> {
  const missing = targets.filter((t) => t.code.length !== 6).map((t) => t.stock);
  for (let i = 0; i < missing.length; i += 100) {
    const chunk = missing.slice(i, i + 100);
    const inList = chunk.map((n) => '%22' + encodeURIComponent(n) + '%22').join(',');
    try {
      const rows = (await sbRest(
        'GET',
        '/rest/v1/stockcodemap?select=stock,code&stock=in.(' + inList + ')',
      )) as Array<Record<string, unknown>>;
      const map = new Map(rows.map((r) => [String(r.stock ?? '').trim(), String(r.code ?? '').replace(/\D/g, '')]));
      targets.forEach((t) => {
        if (t.code.length !== 6) {
          const c = map.get(t.stock) ?? '';
          if (c.length === 6) t.code = c;
        }
      });
    } catch (e) {
      logs.push('stockcodemap 读取失败（该批按判不出处理）: ' + (e instanceof Error ? e.message : String(e)));
    }
  }
}

/** 当天已有行（open 模式「只填空」的判据） */
async function existingStocks(date: string): Promise<Set<string>> {
  const rows = await sbGetAll('/rest/v1/stock_range30_pct?select=stock&date=eq.' + date);
  return new Set(rows.map((r) => String(r.stock ?? '').trim()).filter(Boolean));
}

/** 批量取前复权日线 → Map<6位代码, Bar[]>（10 只/批，批间并发 CONCURRENCY） */
async function fetchBarsBatch(codes: string[], startMs: number, endMs: number): Promise<Map<string, Bar[]>> {
  const out = new Map<string, Bar[]>();
  const data = await fyGet(BATCH_PATH, {
    thscodes: codes.map(thscode).join(','),
    interval: '1d',
    start: String(startMs),
    end: String(endMs),
    adjust: 'forward',
  });
  for (const g of (Array.isArray(data.item) ? data.item : []) as Array<Record<string, unknown>>) {
    const code = String(g.thscode ?? '').slice(0, 6).replace(/\D/g, '');
    if (code.length === 6) out.set(code, barsOf(g.item));
  }
  return out;
}

/** 幂等 upsert（主键 date,stock,leg；键集必须一致，否则 PostgREST 直接 400 PGRST102） */
async function upsertRows(rows: Array<Record<string, unknown>>): Promise<void> {
  if (rows.length === 0) return;
  for (let i = 0; i < rows.length; i += 300) {
    await sbRest('POST', '/rest/v1/stock_range30_pct?on_conflict=date,stock,leg', rows.slice(i, i + 300));
  }
}

// ════════════════════════════════════════════════════════════════════════════
// 主流程
// ════════════════════════════════════════════════════════════════════════════
interface RunOpts {
  date: string;
  mode: 'open' | 'close';
  overwrite: boolean;
  dry: boolean;
}

async function runRange30Precompute(o: RunOpts): Promise<Record<string, unknown>> {
  const t0 = Date.now();
  const logs: string[] = [];
  const stat = {
    ok: false,
    version: VERSION,
    date: o.date,
    mode: o.mode,
    asOf: '',
    overwrite: o.overwrite,
    dry: o.dry,
    window: '',
    targets: 0,
    existing: 0,
    need: 0,
    computed: 0,
    written: 0,
    noBars: 0,
    undecidable: 0,
    noCode: 0,
    batches: 0,
    stopped: '',
    reason: '',
    logs,
    ms: 0,
  };

  // ① 交易日历（必须能构造出 30 日窗口 + 基准日 ⇒ 至少 31 天）
  let cal: string[];
  try {
    cal = await tradingCalendar(o.date, logs);
  } catch (e) {
    stat.reason = '交易日历失败（同花顺 000001.SH 取不到）: ' + (e instanceof Error ? e.message : String(e));
    return stat;
  }
  if (cal.length < WINDOW_DAYS + 1) {
    stat.reason = '交易日历只有 ' + cal.length + ' 天，构造不出 30 日窗口 + 基准日';
    return stat;
  }

  // ② 窗口末日 asOf：open = 上一个交易日（截至昨收）；close = 今天（当天收盘）
  let asOf: string;
  if (o.mode === 'close') {
    asOf = o.date;
  } else {
    const prev = cal.filter((d) => d < o.date).pop();
    if (!prev) {
      stat.reason = '日历里找不到 ' + o.date + ' 之前的交易日';
      return stat;
    }
    asOf = prev;
  }
  const win = windowFromTradingDays(cal, asOf, WINDOW_DAYS);
  if (!win || !win.baseDate) {
    stat.reason = '窗口构造失败（asOf=' + asOf + '）';
    return stat;
  }
  stat.asOf = asOf;
  stat.window = win.start + '~' + win.end;
  logs.push(
    '[range30-precompute] ' + o.date + ' mode=' + o.mode + ' 窗口 ' + win.start + '~' + win.end +
      '（基准 ' + win.baseDate + '）' + (o.mode === 'open' ? ' ⇒ 截至昨收口径' : ' ⇒ 当天收盘口径'),
  );

  // ③ 名单：09:05 / 09:20 这两趟**不等** today 名单 —— 那一刻 9:25 名单还没生成（物理上不存在），
  //    宽池用「近 40 个交易日名单」就够；今天的新面孔由 Worker 09:26 / 09:27 补（4 次批量请求）。
  //    只有「09:25 之后」才值得等几秒，避免拿到空名单（手动补跑 / 延迟的重试）。
  if (o.mode === 'open' && o.date === todayYmd() && beijingHhmm() >= '09:25') {
    await waitForWatchlist(o.date, logs);
  }

  // ④ 候选池 + code 补全
  const targets = await buildUniverse(o.date, cal, logs);
  if (targets.length === 0) {
    stat.reason = '候选池为空（当天名单与近 40 个交易日名单都没有数据）—— §10 不把「读不到」当「没有票」';
    return stat;
  }
  stat.targets = targets.length;
  await fillCodes(targets, logs);

  // ⑤ 已有行 ⇒ 决定本次要算哪些
  let todo = targets;
  if (!o.overwrite) {
    let have: Set<string>;
    try {
      have = await existingStocks(o.date);
    } catch (e) {
      stat.reason = '读取 stock_range30_pct 失败: ' + (e instanceof Error ? e.message : String(e));
      return stat;
    }
    stat.existing = have.size;
    todo = targets.filter((t) => !have.has(t.stock));
  }
  stat.need = todo.length;
  if (todo.length === 0) {
    stat.ok = true;
    stat.stopped = '当天 ' + targets.length + ' 只已全覆盖 ⇒ 0 写入（open 模式只填空）';
    logs.push('[range30-precompute] ✅ ' + stat.stopped);
    stat.ms = Date.now() - t0;
    return stat;
  }

  // ⑥ 分批取价 + 逐只套同一份纯函数 + 逐批写库（§11 被打断也保住已算部分）
  const codes: string[] = [];
  todo.forEach((t) => {
    if (/^\d{6}$/.test(t.code)) codes.push(t.code);
    else stat.noCode++;
  });
  const want = todo.filter((t) => /^\d{6}$/.test(t.code)).map((t) => t.stock);
  if (want.length === 0) {
    stat.ok = true;
    stat.stopped = '待算 ' + todo.length + ' 只全部没有 6 位代码 ⇒ 无法取日线';
    logs.push('[range30-precompute] ⚠️ ' + stat.stopped);
    stat.ms = Date.now() - t0;
    return stat;
  }

  const barsStartMs = Date.parse(shiftYmd(win.start, -BAR_BUFFER_DAYS) + 'T00:00:00Z');
  const barsEndMs = Date.parse(win.end + 'T00:00:00Z') + 86400000 - 1;
  const nowIso = new Date().toISOString();
  const nameByCode = new Map<string, string>();
  todo.forEach((t) => {
    if (/^\d{6}$/.test(t.code)) nameByCode.set(t.code, t.stock);
  });

  const chunks: string[][] = [];
  for (let i = 0; i < codes.length; i += BATCH_MAX) chunks.push(codes.slice(i, i + BATCH_MAX));

  let done = 0;
  for (let i = 0; i < chunks.length; i += CONCURRENCY) {
    if (Date.now() - t0 > TOTAL_BUDGET_MS) {
      stat.stopped = '总预算 ' + Math.round(TOTAL_BUDGET_MS / 1000) + 's 用尽 ⇒ 停止取价（已算部分已落库，下一趟接着补）';
      logs.push('[range30-precompute] ⏱️ ' + stat.stopped);
      break;
    }
    const wave = chunks.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      wave.map(async (ch) => {
        try {
          return await fetchBarsBatch(ch, barsStartMs, barsEndMs);
        } catch (e) {
          logs.push('同花顺批量失败（' + ch.length + ' 只）: ' + (e instanceof Error ? e.message : String(e)));
          return new Map<string, Bar[]>();
        }
      }),
    );
    stat.batches += wave.length;
    const rows: Array<Record<string, unknown>> = [];
    for (const got of results) {
      got.forEach((bars, code) => {
        const stock = nameByCode.get(code);
        if (!stock) return;
        done++;
        if (!bars || bars.length === 0) {
          stat.noBars++;
          return;
        }
        const r = range30InWindow(bars, win);
        if (!r) {
          stat.undecidable++;
          return;
        }
        rows.push({
          date: o.date,
          stock,
          pct: r.pct.toFixed(2),
          days: r.days,
          leg: 'close',
          updated_at: nowIso,
        });
      });
    }
    if (rows.length > 0) {
      if (!o.dry) {
        try {
          await upsertRows(rows);
        } catch (e) {
          stat.reason = 'stock_range30_pct 写入失败: ' + (e instanceof Error ? e.message : String(e));
          logs.push('[range30-precompute] ❌ ' + stat.reason);
          stat.ms = Date.now() - t0;
          return stat;
        }
      }
      stat.computed += rows.length;
      if (!o.dry) stat.written += rows.length;
    }
    if (i + CONCURRENCY < chunks.length) await sleep(GAP_MS);
  }

  stat.ok = stat.reason === '';
  logs.push(
    '[range30-precompute] ✅ ' + o.date + '（asOf=' + asOf + '）目标 ' + stat.targets +
      ' 已有 ' + stat.existing + ' 待算 ' + stat.need + ' 取价 ' + done + '/' + codes.length +
      ' 算成 ' + stat.computed + ' 写入 ' + stat.written +
      (stat.noBars ? ' 无日线 ' + stat.noBars : '') +
      (stat.undecidable ? ' 判不出 ' + stat.undecidable : '') +
      (stat.noCode ? ' 无代码 ' + stat.noCode : '') +
      (o.dry ? '（干跑）' : '') + ' 用时 ' + Math.round((Date.now() - t0) / 1000) + 's',
  );
  stat.ms = Date.now() - t0;
  return stat;
}

// ════════════════════════════════════════════════════════════════════════════
// HTTP 入口
// ════════════════════════════════════════════════════════════════════════════
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const json = (obj: unknown, status = 200) =>
    new Response(JSON.stringify(obj), {
      status,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });

  try {
    const url = new URL(req.url);

    // 部署后连通性检查（不碰上游、不写库）：curl '<URL>?token=...&ping=1'
    if (url.searchParams.get('ping') === '1') {
      return json({ ok: true, version: VERSION, hhmm: beijingHhmm(), today: todayYmd() });
    }

    if (url.searchParams.get('token') !== TOKEN) {
      return json({ ok: false, reason: 'token mismatch' }, 403);
    }
    if (!SB_URL || !ANON_KEY) {
      return json({ ok: false, reason: '缺少 SUPABASE_URL / SUPABASE_ANON_KEY（Edge runtime 应自动注入）' }, 500);
    }

    const rawDate = String(url.searchParams.get('date') ?? '').trim();
    const date = YMD_RE.test(rawDate) ? rawDate : todayYmd();
    const modeParam = String(url.searchParams.get('mode') ?? 'auto').trim();
    const mode: 'open' | 'close' = modeParam === 'open' || modeParam === 'close'
      ? modeParam
      : (beijingHhmm() >= '15:00' ? 'close' : 'open');
    const overwriteParam = String(url.searchParams.get('overwrite') ?? '').trim();
    const overwrite = overwriteParam === '1' || overwriteParam === '0'
      ? overwriteParam === '1'
      : mode === 'close'; // 收盘轮默认覆盖；开盘轮默认只填空
    const dry = url.searchParams.get('dry') === '1';

    const stat = await runRange30Precompute({ date, mode, overwrite, dry });
    console.log('[range30-precompute] ' + JSON.stringify(stat).slice(0, 4000));
    return json(stat, stat.ok ? 200 : 500);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[range30-precompute] 未捕获异常: ' + msg);
    return json({ ok: false, reason: '未捕获异常: ' + msg }, 500);
  }
});
