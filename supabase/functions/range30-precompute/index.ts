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
//   heal=1                             自动检测 + 自动补：最近 HEAL_DAYS 个交易日宽池缺行就补（只补缺）
//   range20auc=1                       20 日宽池 · 竞价口径（09:26 / 09:40 跑，只补缺）
//
// ── [R30-R20WIDE 2026-12-19 用户口径] 顺手写 `stock_range20_pct` 宽池 ──────────
//   「20 日那边要不要同一批做（需要扩云端补位池）？都要的，放在云端自动检测，自动运行补就可以了」。
//   · close 轮（16:40）：用同一批同花顺前复权日线顺手算 20 日宽池 leg='close'（只补缺、⛔ 不覆盖）；
//   · `?range20auc=1`（09:26 / 09:40）：历史腿同一批日线 + T 腿 = 9:25 竞价涨幅 → leg='auc'；
//   · 池 = 近 20 交易日名单并集（20 日补位候选池 ≈225 只）—— 原来 range20-precompute 只算
//     「当天名单 + 最强 40 只」⇒ 池里大半票没云端值 ⇒ 前端退回逐日腿近似（缺腿就错）。
//   ⛔ 20 日公式与 `range20-precompute#computeRange20` / 前端 `compound20` 逐字同口径。
//
// ── 红线 ────────────────────────────────────────────────────────────────────
//   §10 读失败 ≠ 空数据：名单/日历读不到 ⇒ 整轮停止（ok:false），⛔ 不写任何行；
//       算不出的票一律不写（⛔ 不补 0）；
//   §11 逐批写库：每批（10 只）算完立刻 upsert ⇒ 即使函数被 wall clock 打断，已算部分也在库里；
//   §32 幂等：任何时候重跑都不会产生重复行或错值。
// ============================================================================

const VERSION = 'r30-edge-2026-12-21-real-auc';

const TOKEN = 'range30-cron-2026'; // 与 db/create_range30_cron.sql 一致

const SB_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const FUYAO_PROXY = SB_URL.replace(/\/$/, '') + '/functions/v1/fuyao-proxy';

const BATCH_PATH = '/api/a-share/prices/historical-batch'; // 同花顺批量日线（10 只/次）
const INDEX_PATH = '/api/a-share-index/prices/historical'; // 同花顺指数日线（交易日历）

const WINDOW_DAYS = 30; // 与 src/logic/auction/range30-math.js#RANGE30_WINDOW_DAYS 一致
const MIN_LEGS = 10; // 与 #RANGE30_MIN_LEGS 一致
const UNIVERSE_TRADING_DAYS = 40; // 候选池深度（> 30 的「30天补位」窗口 + 龙头名册回看余量）

// ── 20 日涨幅（宽池）—— 与 src/logic/auction/range20.js#RANGE20_WINDOW_DAYS / 20日补位门槛同口径 ──
//   [R30-R20WIDE 2026-12-19 用户口径] 「20 日那边要不要同一批做（需要扩云端补位池）？都要的，
//     放在云端自动检测，自动运行补就可以了」。
//   20 日补位的候选池 = 近 20 个交易日名单并集（≈225 只），而 range20-precompute 只算
//   「当天名单 + 最强 40 只」⇒ 池里大半票没有云端值 ⇒ 前端退回逐日腿近似（缺腿就错）。
//   ⇒ 本函数顺手把 20 日宽池也写进 `stock_range20_pct`（只补缺、不覆盖已有行）：
//     · 16:40 close 轮：用同一批同花顺前复权日线算 leg='close'（收盘口径）；
//     · 09:26 `?range20auc=1`：用同一批日线 + 9:25 竞价涨幅算 leg='auc'（竞价口径）。
//   ⛔ 公式与 `range20-precompute#computeRange20` / 前端 `compound20` 逐字同口径（19 根历史腿 + T 腿）。
const WINDOW20_DAYS = 20; // = RANGE20_WINDOW_DAYS
const MIN_LEGS20 = 6; // = RANGE20_LEADER_MIN_LEGS（20日补位门槛）
const UNIVERSE20_TRADING_DAYS = 20; // 20 日补位候选池 = 近 20 个交易日名单并集
const HEAL_DAYS = 6; // heal 轮检查最近几个交易日（含今天）
// [R30-HEAL-BUDGET 2026-12-19] heal 总预算 70s（比主路径 105s 小）：heal 逐日串行 + 写库，
//   实测 105s 预算实跑会被 Edge 运行时长限制掐掉（HTTP 546 WORKER_RESOURCE_LIMIT）⇒ 留足余量。
const HEAL_BUDGET_MS = 70000;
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
  // [R20AUC-OPEN 2026-12-19] 开盘价（9:25 竞价成交价）：20 日竞价口径的 T 腿要用
  open?: number | null;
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
    const openRaw = it.open_price === null || it.open_price === undefined ? null : Number(it.open_price);
    const open = openRaw !== null && Number.isFinite(openRaw) && openRaw > 0 ? openRaw : null;
    out.push({ ymd: msToYmd(Number(it.date_ms)), close, open });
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
async function fyGet(
  path: string,
  params: Record<string, string>,
  deadlineMs?: number,
): Promise<Record<string, unknown>> {
  const deadline = typeof deadlineMs === 'number' && Number.isFinite(deadlineMs) ? deadlineMs : Infinity;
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
    const beforeWait = deadline - Date.now();
    if (beforeWait <= 0) throw new Error('fuyao 请求已到达本轮绝对截止时间，停止重试');
    const sleepMs = pause > 0 ? pause : (attempt > 0 ? 300 * attempt : 0);
    if (sleepMs > 0) await sleep(Math.min(sleepMs, beforeWait));
    pause = 0;
    const leftMs = deadline - Date.now();
    if (leftMs <= 0) throw new Error('fuyao 请求已到达本轮绝对截止时间，停止重试');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(REQ_TIMEOUT_MS, leftMs));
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
    const openRaw = b.open === null || b.open === undefined ? null : Number(b.open);
    const open = openRaw !== null && Number.isFinite(openRaw) && openRaw > 0 ? openRaw : null;
    byDate.set(ymd, { ymd, close, open });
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

/** 30 日竞价口径：窗口包含 T，末端价 = 前一交易日收盘 × (1 + 9:25 竞价涨幅)。 */
function range30AuctionInWindow(bars: Bar[], win: Win, auctionPct: number | null): { pct: number; days: number } | null {
  if (!win || !win.baseDate || win.dates.length < 2 || win.dates[win.dates.length - 1] !== win.end) return null;
  if (auctionPct === null || !Number.isFinite(auctionPct)) return null;
  const prevDate = win.dates[win.dates.length - 2];
  const series = normalizeBars(bars);
  const baseBar = barOnOrBefore(series, win.baseDate);
  const prevBar = barOnOrBefore(series, prevDate);
  if (!baseBar || !prevBar || prevBar.ymd <= baseBar.ymd) return null;
  const endClose = prevBar.close * (1 + auctionPct / 100);
  if (!Number.isFinite(endClose) || endClose <= 0) return null;
  let legs = 1;
  for (const b of series) {
    if (b.ymd >= win.start && b.ymd <= prevDate) legs++;
  }
  if (legs < MIN_LEGS) return null;
  const pct = (endClose / baseBar.close - 1) * 100;
  return Number.isFinite(pct) ? { pct, days: legs } : null;
}

/**
 * 【纯函数】20 日涨幅（逐日复利，与 `range20-precompute#computeRange20` / 前端 `compound20` 同口径）。
 *   历史腿 = 该票自己最近 19 根相邻收盘腿（停牌自然跳过，days 如实 < 20）；T 腿由调用方给。
 *   `T` 那根 bar 一律不进历史腿（竞价时点它可能是盘中半根）。
 *   days < MIN_LEGS20 ⇒ null（§10 算不出不写，⛔ 不补 0）。
 */
function range20FromBars(bars: Bar[], T: string, tLegPct: number | null): { pct: number; days: number } | null {
  if (tLegPct === null || !Number.isFinite(tLegPct)) return null;
  const series = normalizeBars(bars);
  if (series.length < 2) return null;
  const idx = series.findIndex((b) => b.ymd === T);
  const hist = idx >= 0 ? series.slice(0, idx) : series;
  if (hist.length < 2) return null;
  const legs: number[] = [];
  for (let i = 1; i < hist.length; i++) {
    const prev = hist[i - 1].close;
    if (!(prev > 0)) continue;
    legs.push((hist[i].close / prev - 1) * 100);
  }
  const win = legs.slice(-(WINDOW20_DAYS - 1));
  win.push(tLegPct);
  if (win.length < MIN_LEGS20) return null;
  let acc = 1;
  for (const p of win) acc *= (1 + p / 100);
  const pct = (acc - 1) * 100;
  if (!Number.isFinite(pct)) return null;
  return { pct, days: win.length };
}

/** 【纯函数】20 日涨幅 · 收盘口径：T 腿 = 今天 bar 收盘 / 前一根 bar 收盘 − 1（今天没 bar ⇒ null，⛔ 不拿竞价腿冒充） */
function range20Close(bars: Bar[], T: string): { pct: number; days: number } | null {
  const series = normalizeBars(bars);
  const idx = series.findIndex((b) => b.ymd === T);
  if (idx <= 0) return null;
  const prev = series[idx - 1].close;
  if (!(prev > 0)) return null;
  const tLeg = (series[idx].close / prev - 1) * 100;
  return range20FromBars(bars, T, tLeg);
}

/** 【纯函数】20 日涨幅 · 竞价口径：T 腿 = 9:25 竞价涨幅
 *  [R20AUC-OPEN 2026-12-19] 取数顺序（与 db/edge/range20-precompute#computeRange20 同口径）：
 *    ① 调用方给的竞价涨幅（今天 9:26 的终态快照 / 名单 change_pct）；
 *    ② 没给 ⇒ 用日线当天 bar 的 open / 前一根 close − 1（开盘价就是 9:25 竞价成交价）。
 *       ⇒ 历史日也能补 auc 腿（否则 20 日宽池只有 close 腿，竞价成员榜会 cover-low 回落收盘口径）。
 */
function range20Auc(bars: Bar[], T: string, aucPct: number | null): { pct: number; days: number } | null {
  if (aucPct !== null && Number.isFinite(aucPct)) return range20FromBars(bars, T, aucPct);
  const series = normalizeBars(bars);
  const idx = series.findIndex((b) => b.ymd === T);
  if (idx <= 0) return null;
  const prev = series[idx - 1].close;
  const open = series[idx].open;
  if (!(prev > 0) || open === null || open === undefined || !(open > 0)) return null;
  return range20FromBars(bars, T, (open / prev - 1) * 100);
}

// ════════════════════════════════════════════════════════════════════════════
// 数据读取
// ════════════════════════════════════════════════════════════════════════════
/** 交易日历：上证指数日线日期（升序，已过滤 ≤ endYmd） */
async function tradingCalendar(endYmd: string, logs: string[], deadlineMs?: number): Promise<string[]> {
  const startMs = Date.parse(shiftYmd(endYmd, -180) + 'T00:00:00Z');
  const endMs = Date.parse(endYmd + 'T00:00:00Z') + 86400000 - 1;
  const data = await fyGet(INDEX_PATH, {
    thscode: '000001.SH',
    interval: '1d',
    start: String(startMs),
    end: String(endMs),
    adjust: 'none',
  }, deadlineMs);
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
  days: number = UNIVERSE_TRADING_DAYS,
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
  // 当天行情含 20/30 日补位等「只在 market_metrics、不在正式 watchlist」的票，必须并入同一候选池。
  try {
    pushRows(await sbGetAll(
      '/rest/v1/market_metrics?select=stock,code&date=eq.' + date + '&scope=eq.auction',
    ));
  } catch (e) {
    logs.push('当天行情读取失败: ' + (e instanceof Error ? e.message : String(e)));
  }

  const uniStart = cal.length > days
    ? cal[cal.length - days]
    : (cal[0] ?? date);
  try {
    pushRows(
      await sbGetAll(
        '/rest/v1/auction_watchlist?select=stock,code&date=gte.' + uniStart + '&date=lte.' + date,
      ),
    );
    logs.push('候选池 ' + uniStart + '~' + date + '（近 ' + days + ' 个交易日名单）');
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

/** 当天指定口径的有效行（空 pct / 其它 leg 都不算已覆盖） */
async function existingStocks(date: string, leg: 'close' | 'auc' = 'close'): Promise<Set<string>> {
  const rows = await sbGetAll(
    '/rest/v1/stock_range30_pct?select=stock,pct&date=eq.' + date + '&leg=eq.' + leg,
  );
  return new Set(rows
    .filter((r) => parsePctOf(r.pct) !== null)
    .map((r) => String(r.stock ?? '').trim())
    .filter(Boolean));
}

/** 批量取前复权日线 → Map<6位代码, Bar[]>（10 只/批，批间并发 CONCURRENCY） */
async function fetchBarsBatch(
  codes: string[],
  startMs: number,
  endMs: number,
  deadlineMs?: number,
): Promise<Map<string, Bar[]>> {
  const out = new Map<string, Bar[]>();
  const data = await fyGet(BATCH_PATH, {
    thscodes: codes.map(thscode).join(','),
    interval: '1d',
    start: String(startMs),
    end: String(endMs),
    adjust: 'forward',
  }, deadlineMs);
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

/** 某日 `stock_range20_pct` 已有行（按 leg 过滤；只补缺的判据） */
async function existingStocks20(date: string, leg: string): Promise<Set<string>> {
  const rows = await sbGetAll(
    '/rest/v1/stock_range20_pct?select=stock&date=eq.' + date + '&leg=eq.' + encodeURIComponent(leg),
  );
  return new Set(rows.map((r) => String(r.stock ?? '').trim()).filter(Boolean));
}

/** 20 日结果表幂等 upsert（主键 date,stock,leg） */
async function upsertRows20(rows: Array<Record<string, unknown>>): Promise<void> {
  if (rows.length === 0) return;
  for (let i = 0; i < rows.length; i += 300) {
    await sbRest('POST', '/rest/v1/stock_range20_pct?on_conflict=date,stock,leg', rows.slice(i, i + 300));
  }
}

/** 9:25 竞价涨幅（%）解析（与前端 parsePct 同口径：空/非数 ⇒ null，⛔ 不当 0） */
function parsePctOf(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().replace(/%$/, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * 批量取当日竞价终态快照（同花顺 auction/snapshot，一次 ≤40 个 thscode）。
 * 只认 data_status==='final' 且服务端日期 === 目标日（⛔ 否则可能把上一交易日的竞价写到今天头上）。
 */
async function fetchAuctionSnap(
  codes: string[],
  deadlineMs?: number,
): Promise<{ pctByCode: Map<string, number>; final: boolean; serverYmd: string; error: string }> {
  const pctByCode = new Map<string, number>();
  const list = codes.slice(0, 40);
  if (list.length === 0) return { pctByCode, final: false, serverYmd: '', error: '' };
  const deadline = typeof deadlineMs === 'number' && Number.isFinite(deadlineMs) ? deadlineMs : Infinity;
  const leftMs = deadline - Date.now();
  if (leftMs <= 0) return { pctByCode, final: false, serverYmd: '', error: '竞价快照已超过本轮截止时间' };
  try {
    const url = new URL(FUYAO_PROXY);
    url.searchParams.set('path', '/api/a-share/auction/snapshot');
    url.searchParams.set('thscodes', list.map(thscode).join(','));
    url.searchParams.set('stage', 'final');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(REQ_TIMEOUT_MS, leftMs));
    let json: Record<string, unknown> | null = null;
    try {
      const resp = await fetch(url.toString(), {
        headers: { Authorization: 'Bearer ' + ANON_KEY },
        signal: ctrl.signal,
      });
      if (!resp.ok) throw new Error('fuyao-proxy HTTP ' + resp.status);
      json = await resp.json();
    } finally {
      clearTimeout(timer);
    }
    if (!json || json.code !== 0) throw new Error('fuyao code=' + String(json && json.code) + ' ' + String((json && json.message) || ''));
    const data = (json.data ?? {}) as Record<string, unknown>;
    const final = String(data.data_status ?? '') === 'final';
    const ts = Number(data.timestamp) || 0;
    const serverYmd = ts > 0 ? new Date(ts + 8 * 3600 * 1000).toISOString().slice(0, 10) : '';
    for (const it of (Array.isArray(data.item) ? data.item : []) as Array<Record<string, unknown>>) {
      const raw = String((it && it.thscode) ?? '');
      const bare = raw.split('.')[0].replace(/\D/g, '');
      if (bare.length !== 6) continue;
      const v = parsePctOf((it as Record<string, unknown>).auction_pct);
      if (v !== null) pctByCode.set(bare, v);
    }
    return { pctByCode, final, serverYmd, error: '' };
  } catch (e) {
    return { pctByCode, final: false, serverYmd: '', error: e instanceof Error ? e.message : String(e) };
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
  // [R30-HEAL 2026-12-19] heal 分两趟用：skip20=只查 30 日；skip30=只补 20 日 close 宽池
  skip20?: boolean;
  skip30?: boolean;
  // [R30-HEAL-BUDGET 2026-12-19] 本次调用的总预算（毫秒）。heal 用更小的预算，避免 105s + 写库
  //   超过 Edge 函数最长运行时间（实测 12-19 实跑 heal → HTTP 546 WORKER_RESOURCE_LIMIT）。
  budgetMs?: number;
}

async function runRange30Precompute(o: RunOpts): Promise<Record<string, unknown>> {
  const t0 = Date.now();
  const BUDGET = (typeof o.budgetMs === 'number' && o.budgetMs > 0) ? o.budgetMs : TOTAL_BUDGET_MS;
  const logs: string[] = [];
  const stat = {
    ok: false,
    ready: false,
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
    remaining: null as number | null,
    computed: 0,
    written: 0,
    noBars: 0,
    undecidable: 0,
    noCode: 0,
    batches: 0,
    r20Targets: 0,
    r20Existing: 0,
    r20Need: 0,
    r20Computed: 0,
    r20Written: 0,
    r20Undecidable: 0,
    stopped: '',
    reason: '',
    logs,
    ms: 0,
  };

  // ① 交易日历（必须能构造出 30 日窗口 + 基准日 ⇒ 至少 31 天）
  let cal: string[];
  try {
    cal = await tradingCalendar(o.date, logs, t0 + BUDGET);
  } catch (e) {
    stat.reason = '交易日历失败（同花顺 000001.SH 取不到）: ' + (e instanceof Error ? e.message : String(e));
    return stat;
  }
  if (cal.length < WINDOW_DAYS + 1) {
    stat.reason = '交易日历只有 ' + cal.length + ' 天，构造不出 30 日窗口 + 基准日';
    return stat;
  }
  // 自动当天 open 轮在周末/节假日空转，⛔ 不写休市日期的脏行；显式历史日回补不受此闸影响。
  if (o.mode === 'open' && o.date === todayYmd() && cal[cal.length - 1] !== o.date) {
    stat.ok = true;
    stat.ready = true;
    stat.stopped = '非交易日（日历最新 ' + cal[cal.length - 1] + '）⇒ 空转';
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

  // ④.5 [R30-R20WIDE 2026-12-19] 20 日宽池（近 20 交易日名单并集）：close 轮顺手补 leg='close'
  //   只补缺、⛔ 不覆盖（已有行由 range20-precompute / 本函数先前写过，值同口径）。
  let need20 = new Set<string>();
  // [R20AUC-OPEN 2026-12-19] 20 日宽池的 auc 腿与 close 腿只差 T 腿（open/昨收-1）⇒ close 轮
  //   用同一批日线顺手把缺的 auc 腿也补上（⛔ 否则只扩 close 腿 ⇒ 竞价成员榜 cover-low 回落收盘口径，
  //   12-18 补位成员会从「…北特科技…」变成「…格尔软件…」）。
  let need20auc = new Set<string>();
  if (o.mode === 'close' && !o.skip20) {
    try {
      const pool20 = await buildUniverse(o.date, cal, logs, UNIVERSE20_TRADING_DAYS);
      await fillCodes(pool20, logs);
      const have20 = await existingStocks20(o.date, 'close');
      pool20.forEach((t) => {
        if (!have20.has(t.stock) && /^\d{6}$/.test(t.code)) need20.add(t.stock);
      });
      const have20auc = await existingStocks20(o.date, 'auc');
      pool20.forEach((t) => {
        if (!have20auc.has(t.stock) && /^\d{6}$/.test(t.code)) need20auc.add(t.stock);
      });
      stat.r20Targets = pool20.length;
      stat.r20Existing = have20.size;
      stat.r20Need = need20.size;
      logs.push('[range20-wide] 池 ' + pool20.length + ' 已有 close ' + have20.size + ' 待补 ' + need20.size
        + ' ｜已有 auc ' + have20auc.size + ' 待补 ' + need20auc.size);
    } catch (e) {
      logs.push('20 日宽池读取失败（本次只算 30 日）: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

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
  // 20 日宽池待补的票也要进 todo（它可能已经有 30 日行 ⇒ 上面的过滤会把它漏掉）
  if (need20.size > 0 || need20auc.size > 0) {
    const inTodo = new Set(todo.map((t) => t.stock));
    targets.forEach((t) => {
      if ((need20.has(t.stock) || need20auc.has(t.stock)) && !inTodo.has(t.stock)) {
        todo.push(t);
        inTodo.add(t.stock);
      }
    });
  }
  // skip30（heal 第②趟）：只算 20 日宽池待补的票，⛔ 不白烧 30 日的取价
  if (o.skip30) todo = todo.filter((t) => need20.has(t.stock) || need20auc.has(t.stock));
  stat.need = todo.length;
  stat.remaining = todo.length;
  if (todo.length === 0) {
    stat.ok = true;
    stat.ready = true;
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
    if (Date.now() - t0 > BUDGET) {
      stat.stopped = '总预算 ' + Math.round(BUDGET / 1000) + 's 用尽 ⇒ 停止取价（已算部分已落库，下一趟接着补）';
      logs.push('[range30-precompute] ⏱️ ' + stat.stopped);
      break;
    }
    const wave = chunks.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      wave.map(async (ch) => {
        try {
          return await fetchBarsBatch(ch, barsStartMs, barsEndMs, t0 + BUDGET);
        } catch (e) {
          logs.push('同花顺批量失败（' + ch.length + ' 只）: ' + (e instanceof Error ? e.message : String(e)));
          return new Map<string, Bar[]>();
        }
      }),
    );
    stat.batches += wave.length;
    const rows: Array<Record<string, unknown>> = [];
    const r20rows: Array<Record<string, unknown>> = [];
    for (const got of results) {
      got.forEach((bars, code) => {
        const stock = nameByCode.get(code);
        if (!stock) return;
        done++;
        if (!bars || bars.length === 0) {
          stat.noBars++;
          if (need20.has(stock)) stat.r20Undecidable++;
          return;
        }
        if (!o.skip30) {
          const r = range30InWindow(bars, win);
          if (!r) {
            stat.undecidable++;
          } else {
            rows.push({
              date: o.date,
              stock,
              pct: r.pct.toFixed(2),
              days: r.days,
              leg: 'close',
              updated_at: nowIso,
            });
          }
        }
        // 20 日宽池（close 轮）：同一批日线顺手算，⛔ 零额外上游请求
        if (need20.has(stock)) {
          const r20 = range20Close(bars, o.date);
          if (!r20) {
            stat.r20Undecidable++;
          } else {
            r20rows.push({
              date: o.date,
              stock,
              pct: r20.pct.toFixed(2),
              days: r20.days,
              leg: 'close',
              updated_at: nowIso,
            });
          }
        }
        // [R20AUC-OPEN 2026-12-19] 20 日竞价腿（同一批日线，T 腿 = 开盘价/昨收-1）⇒ 与 close 腿同步补齐
        if (need20auc.has(stock)) {
          const r20a = range20Auc(bars, o.date, null);
          if (!r20a) {
            stat.r20Undecidable++;
          } else {
            r20rows.push({
              date: o.date,
              stock,
              pct: r20a.pct.toFixed(2),
              days: r20a.days,
              leg: 'auc',
              updated_at: nowIso,
            });
          }
        }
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
    if (r20rows.length > 0) {
      if (!o.dry) {
        try {
          await upsertRows20(r20rows);
        } catch (e) {
          // 20 日宽池是增强项：写失败不拖垮 30 日（§10 失败可见、不静默）
          logs.push('[range20-wide] ❌ 写入失败（30 日不受影响）: ' + (e instanceof Error ? e.message : String(e)));
        }
      }
      stat.r20Computed += r20rows.length;
      if (!o.dry) stat.r20Written += r20rows.length;
    }
    if (i + CONCURRENCY < chunks.length) await sleep(GAP_MS);
  }

  stat.ok = stat.reason === '';
  // dry 只模拟、不写库：remaining 保持本轮 need，不能用 computed 假装缺口已减少。
  if (!o.dry) stat.remaining = Math.max(0, stat.need - stat.computed);
  // ok 只代表执行无硬错误；ready 必须代表目标全部算出并落库。部分写库/判不出/超时都不能假报完整。
  stat.ready = stat.ok && !stat.stopped && stat.remaining === 0 && !o.dry;
  logs.push(
    '[range30-precompute] ✅ ' + o.date + '（asOf=' + asOf + '）目标 ' + stat.targets +
      ' 已有 ' + stat.existing + ' 待算 ' + stat.need + ' 取价 ' + done + '/' + codes.length +
      ' 算成 ' + stat.computed + ' 写入 ' + stat.written +
      (stat.noBars ? ' 无日线 ' + stat.noBars : '') +
      (stat.undecidable ? ' 判不出 ' + stat.undecidable : '') +
      (stat.noCode ? ' 无代码 ' + stat.noCode : '') +
      (stat.r20Need ? ' ｜20日宽池 待补 ' + stat.r20Need + ' 写入 ' + stat.r20Written : '') +
      (o.dry ? '（干跑）' : '') + ' 用时 ' + Math.round((Date.now() - t0) / 1000) + 's',
  );
  stat.ms = Date.now() - t0;
  return stat;
}

// ════════════════════════════════════════════════════════════════════════════
// [R30-R20AUC 2026-12-19] 20 日宽池 · 竞价口径（leg='auc'）—— 09:26 / 09:40 跑
//   用户口径：「都要的，放在云端自动检测，自动运行补就可以了」。
//   · 池 = 近 20 交易日名单并集（20 日补位候选池）；
//   · 历史 19 根腿 = 同花顺前复权日线（批量 10 只/次）；T 腿 = 9:25 竞价涨幅：
//       ① 同花顺竞价终态快照（≤40 只/次，stage=final，且必须 data_status=final
//          且服务端日期 = 目标日 —— ⛔ 否则宁可不写，绝不把上一交易日的竞价写到今天头上）；
//       ② 兜底仅限「今天 + 09:32 之前 + 快照没给值」才用名单 `auction_watchlist.change_pct`
//          （该列盘中/收盘会被覆盖成当时涨幅，⛔ 09:32 之后不再当竞价用）。
//   · 只补缺（已有 auc 行跳过）；算不出不写（§10 不补 0）。
// ════════════════════════════════════════════════════════════════════════════
async function runRange20Auc(o: { date: string; dry: boolean; budgetMs?: number }): Promise<Record<string, unknown>> {
  const t0 = Date.now();
  const BUDGET = typeof o.budgetMs === 'number' && o.budgetMs > 0 ? o.budgetMs : TOTAL_BUDGET_MS;
  const logs: string[] = [];
  const stat = {
    ok: false,
    version: VERSION,
    date: o.date,
    mode: 'range20auc',
    dry: o.dry,
    targets: 0,
    existing: 0,
    need: 0,
    computed: 0,
    written: 0,
    noAuc: 0,
    noBars: 0,
    undecidable: 0,
    r20Ready: false,
    r20Remaining: null as number | null,
    r30Existing: 0,
    r30Need: 0,
    r30Computed: 0,
    r30Written: 0,
    r30Undecidable: 0,
    r30Ready: false,
    r30Remaining: null as number | null,
    reason: '',
    logs,
    ms: 0,
  };
  let cal: string[];
  try {
    cal = await tradingCalendar(o.date, logs, t0 + BUDGET);
  } catch (e) {
    stat.reason = '交易日历失败: ' + (e instanceof Error ? e.message : String(e));
    return stat;
  }
  // 只在交易日跑（周末 / 节假日直接空转）
  if (cal.length === 0 || cal[cal.length - 1] !== o.date) {
    stat.ok = true;
    stat.r20Ready = true;
    stat.r20Remaining = 0;
    stat.r30Ready = true;
    stat.r30Remaining = 0;
    stat.reason = '非交易日（日历最新 ' + (cal[cal.length - 1] ?? '-') + '）⇒ 空转';
    stat.ms = Date.now() - t0;
    return stat;
  }
  if (o.date === todayYmd() && beijingHhmm() < '09:25') {
    stat.ok = true;
    stat.reason = '未到 09:25 竞价终态 ⇒ 空转（本入口只跑竞价口径）';
    stat.ms = Date.now() - t0;
    return stat;
  }

  let pool: Array<{ stock: string; code: string }>;
  try {
    pool = await buildUniverse(o.date, cal, logs, UNIVERSE20_TRADING_DAYS);
    await fillCodes(pool, logs);
  } catch (e) {
    stat.reason = '候选池读取失败: ' + (e instanceof Error ? e.message : String(e));
    return stat;
  }
  if (pool.length === 0) {
    stat.reason = '候选池为空 ⇒ 不产出';
    return stat;
  }
  stat.targets = pool.length;

  let have: Set<string>;
  let have30: Set<string>;
  try {
    [have, have30] = await Promise.all([
      existingStocks20(o.date, 'auc'),
      existingStocks(o.date, 'auc'),
    ]);
  } catch (e) {
    stat.reason = '读取 20/30 日竞价结果表失败: ' + (e instanceof Error ? e.message : String(e));
    return stat;
  }
  stat.existing = have.size;
  stat.r30Existing = have30.size;
  // 缺代码也属于缺数据：先按「有没有有效行」算缺口，代码只限制实际取价，不能从分母删掉。
  const need20 = new Set(pool.filter((t) => !have.has(t.stock)).map((t) => t.stock));
  const need30 = new Set(pool.filter((t) => !have30.has(t.stock)).map((t) => t.stock));
  const todo = pool.filter((t) => (need20.has(t.stock) || need30.has(t.stock)) && /^\d{6}$/.test(t.code));
  stat.need = need20.size;
  stat.r20Remaining = need20.size;
  stat.r30Need = need30.size;
  stat.r30Remaining = need30.size;
  if (need20.size === 0 && need30.size === 0) {
    stat.ok = true;
    stat.r20Ready = true;
    stat.r20Remaining = 0;
    stat.r30Ready = true;
    stat.r30Remaining = 0;
    stat.reason = '20/30 日竞价宽池已全覆盖 ⇒ 0 写入';
    logs.push('[range20auc] ✅ ' + stat.reason);
    stat.ms = Date.now() - t0;
    return stat;
  }

  // T 腿（9:25 竞价涨幅）：**一律先走竞价终态快照**（权威口径，不依赖名单是否已写）
  //   ⛔ [R30-R20AUC 2026-12-19 收紧] 不再「先读名单 change_pct」：
  //     名单的 change_pct 盘中/收盘会被覆盖成当时涨幅，09:40 重试那一趟若把它当竞价涨幅 ⇒
  //     写进去的是「盘中涨幅冒充竞价」。⇒ 快照为主，名单只在「今天 + 09:32 之前 + 快照没给值」兜底。
  const aucOf = new Map<string, number>();
  // ⛔ 只有「今天」才打竞价终态快照：历史日的 T 腿由日线当天 bar 的 open / 前收 − 1 给出
  //   （见 range20Auc；快照只反映当下，拿它冒充历史竞价就是错数据）。
  if (o.date === todayYmd()) {
    const codeToStock = new Map<string, string>();
    todo.forEach((t) => codeToStock.set(t.code, t.stock));
    const codes = todo.map((t) => t.code);
    for (let i = 0; i < codes.length; i += 40) {
      if (Date.now() - t0 > BUDGET) {
        logs.push('[range20auc] ⏱️ 总预算用尽 ⇒ 停止取快照（已写部分保留）');
        break;
      }
      const chunk = codes.slice(i, i + 40);
      let snap = await fetchAuctionSnap(chunk, t0 + BUDGET);
      if (!snap.error && (!snap.final || snap.serverYmd !== o.date)) {
        await sleep(2000);
        snap = await fetchAuctionSnap(chunk, t0 + BUDGET);
      }
      if (snap.error) {
        logs.push('[range20auc] 快照失败（' + chunk.length + ' 只）: ' + snap.error);
      } else if (!snap.final || snap.serverYmd !== o.date) {
        logs.push('[range20auc] ⚠️ 快照未达终态 / 日期不符（final=' + String(snap.final)
          + ' ymd=' + snap.serverYmd + '）⇒ 该批不写（⛔ 不拿旧竞价冒充）');
      } else {
        snap.pctByCode.forEach((v, code) => {
          const stock = codeToStock.get(code);
          if (stock) aucOf.set(stock, v);
        });
      }
      if (i + 40 < codes.length) await sleep(GAP_MS);
    }
  }
  // 兜底：只有【今天 + 仍在 09:32 之前】才允许拿名单 change_pct 当竞价涨幅（此后它会被盘中值覆盖）
  const snapMiss = todo.filter((t) => !aucOf.has(t.stock));
  if (snapMiss.length > 0 && o.date === todayYmd() && beijingHhmm() < '09:32') {
    try {
      const wl = await sbGetAll(
        '/rest/v1/auction_watchlist?select=stock,change_pct&date=eq.' + o.date,
      );
      for (const r of wl) {
        const n = String((r && r.stock) ?? '').trim();
        const v = parsePctOf(r && r.change_pct);
        if (n && v !== null && !aucOf.has(n)) aucOf.set(n, v);
      }
      logs.push('[range20auc] 快照缺口 ' + snapMiss.length + ' 只 ⇒ 09:32 前用名单 change_pct 兜底');
    } catch (e) {
      logs.push('[range20auc] 名单兜底读取失败: ' + (e instanceof Error ? e.message : String(e)));
    }
  }
  // 全部待补票都进计算：今天靠快照（拿不到且日线无当天 bar ⇒ 判不出、不写）；历史日靠日线 open
  const withAuc = todo;
  stat.noAuc = 0;

  // 取历史日线（批量 10 只/次）
  const barsStartMs = Date.parse(shiftYmd(o.date, -70) + 'T00:00:00Z');
  const barsEndMs = Date.parse(o.date + 'T00:00:00Z') + 86400000 - 1;
  const nameByCode = new Map<string, string>();
  withAuc.forEach((t) => nameByCode.set(t.code, t.stock));
  const codes = withAuc.map((t) => t.code);
  const chunks: string[][] = [];
  for (let i = 0; i < codes.length; i += BATCH_MAX) chunks.push(codes.slice(i, i + BATCH_MAX));
  const nowIso = new Date().toISOString();
  const win30 = windowFromTradingDays(cal, o.date, WINDOW_DAYS);
  let done = 0;
  for (let i = 0; i < chunks.length; i += CONCURRENCY) {
    if (Date.now() - t0 > BUDGET) {
      logs.push('[range20auc] ⏱️ 总预算用尽 ⇒ 停止取价（已写部分保留）');
      break;
    }
    const wave = chunks.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      wave.map(async (ch) => {
        try {
          return await fetchBarsBatch(ch, barsStartMs, barsEndMs, t0 + BUDGET);
        } catch (e) {
          logs.push('[range20auc] 同花顺批量失败（' + ch.length + ' 只）: ' + (e instanceof Error ? e.message : String(e)));
          return new Map<string, Bar[]>();
        }
      }),
    );
    const rows: Array<Record<string, unknown>> = [];
    const rows30: Array<Record<string, unknown>> = [];
    for (const got of results) {
      got.forEach((bars, code) => {
        const stock = nameByCode.get(code);
        if (!stock) return;
        done++;
        if (!bars || bars.length === 0) {
          stat.noBars++;
          return;
        }
        if (need20.has(stock)) {
          const r = range20Auc(bars, o.date, aucOf.get(stock) ?? null);
          if (!r) stat.undecidable++;
          else {
            rows.push({
              date: o.date,
              stock,
              pct: r.pct.toFixed(2),
              days: r.days,
              leg: 'auc',
              updated_at: nowIso,
            });
          }
        }
        if (need30.has(stock)) {
          const r30 = win30 ? range30AuctionInWindow(bars, win30, aucOf.get(stock) ?? null) : null;
          if (!r30) stat.r30Undecidable++;
          else {
            rows30.push({
              date: o.date,
              stock,
              pct: r30.pct.toFixed(2),
              days: r30.days,
              leg: 'auc',
              updated_at: nowIso,
            });
          }
        }
      });
    }
    if (rows.length > 0) {
      if (!o.dry) {
        try {
          await upsertRows20(rows);
        } catch (e) {
          stat.reason = 'stock_range20_pct 写入失败: ' + (e instanceof Error ? e.message : String(e));
          logs.push('[range20auc] ❌ ' + stat.reason);
          stat.ms = Date.now() - t0;
          return stat;
        }
      }
      stat.computed += rows.length;
      if (!o.dry) stat.written += rows.length;
    }
    if (rows30.length > 0) {
      if (!o.dry) {
        try {
          await upsertRows(rows30);
        } catch (e) {
          stat.reason = 'stock_range30_pct(auc) 写入失败: ' + (e instanceof Error ? e.message : String(e));
          logs.push('[range30auc] ❌ ' + stat.reason);
          stat.ms = Date.now() - t0;
          return stat;
        }
      }
      stat.r30Computed += rows30.length;
      if (!o.dry) stat.r30Written += rows30.length;
    }
    if (i + CONCURRENCY < chunks.length) await sleep(GAP_MS);
  }
  stat.ok = stat.reason === '';
  if (!o.dry) {
    stat.r20Remaining = Math.max(0, stat.need - stat.computed);
    stat.r30Remaining = Math.max(0, stat.r30Need - stat.r30Computed);
  }
  stat.r20Ready = !o.dry && stat.r20Remaining === 0;
  stat.r30Ready = !o.dry && stat.r30Remaining === 0;
  logs.push('[range20auc] ✅ ' + o.date + ' 池 ' + stat.targets + ' 已有 ' + stat.existing + ' 待补 ' + stat.need
    + ' 取价 ' + done + '/' + codes.length + ' 写入 ' + stat.written
    + (stat.noAuc ? ' 无竞价 ' + stat.noAuc : '') + (stat.noBars ? ' 无日线 ' + stat.noBars : '')
    + (stat.undecidable ? ' 判不出 ' + stat.undecidable : '')
    + '｜30日竞价 待补 ' + stat.r30Need + ' 写入 ' + stat.r30Written
    + (stat.r30Undecidable ? ' 判不出 ' + stat.r30Undecidable : '')
    + ' 用时 ' + Math.round((Date.now() - t0) / 1000) + 's');
  stat.ms = Date.now() - t0;
  return stat;
}

// ════════════════════════════════════════════════════════════════════════════
// [R30-HEAL 2026-12-19] 自动检测 + 自动补：最近 HEAL_DAYS 个交易日里，宽池缺行的日子逐日补
//   用户口径：「放在云端自动检测，自动运行补就可以了，按照之前的思路没错」。
//   场景：限流 / 漏跑导致某天宽池只有几十行（实测 12-14 只有 98 行，正常 ≈700）。
//   做法：**分两趟**（2026-12-19 修：原来一趟同时补 30 日 + 20 日，20 日宽池一补就是几百只，
//     会把总预算吃光 ⇒ 后面几天的 30 日体检永远轮不到）：
//       ① skip20：逐日只查/只补 30 日缺行（最重要）；
//       ② skip30：预算还有剩才补 20 日 close 宽池（扩补位池）。
//     两趟都 `overwrite=false`（只补缺）、每天幂等；总预算用尽就停，下一趟接着补。
// ════════════════════════════════════════════════════════════════════════════
async function runHeal(o: { date: string; dry: boolean }): Promise<Record<string, unknown>> {
  const t0 = Date.now();
  const logs: string[] = [];
  const stat: Record<string, unknown> = {
    ok: false,
    version: VERSION,
    mode: 'heal',
    date: o.date,
    days: [] as Array<Record<string, unknown>>,
    logs,
    ms: 0,
  };
  let cal: string[];
  try {
    cal = await tradingCalendar(o.date, logs, t0 + HEAL_BUDGET_MS);
  } catch (e) {
    stat.reason = '交易日历失败: ' + (e instanceof Error ? e.message : String(e));
    return stat;
  }
  const days = cal.filter((d) => d <= o.date).slice(-HEAL_DAYS).reverse();
  let errors = 0;
  const pushDay = (d: string, sub: Record<string, unknown>, pass: string) => {
    (stat.days as Array<Record<string, unknown>>).push({
      date: d,
      pass,
      ok: sub.ok === true,
      targets: sub.targets,
      existing: sub.existing,
      need: sub.need,
      written: sub.written,
      r20Need: sub.r20Need,
      r20Written: sub.r20Written,
      ms: sub.ms,
    });
    if (sub.ok !== true) errors++;
    logs.push('[range30-heal][' + pass + '] ' + d + ' 待补 ' + String(sub.need) + ' 写 ' + String(sub.written)
      + ' ｜20日 待补 ' + String(sub.r20Need) + ' 写 ' + String(sub.r20Written));
  };
  // 第 ① 趟：只查/只补 30 日缺行（最重要：漏天会让 30 日补位整块缺票）
  for (const d of days) {
    const left = HEAL_BUDGET_MS - (Date.now() - t0);
    if (left < 5000) {
      logs.push('[range30-heal] ⏱️ 预算用尽 ⇒ 30 日剩余日期留到下一趟');
      break;
    }
    try {
      const sub = await runRange30Precompute({ date: d, mode: 'close', overwrite: false, dry: o.dry, skip20: true, budgetMs: left });
      pushDay(d, sub, 'r30');
    } catch (e) {
      errors++;
      logs.push('[range30-heal][r30] ' + d + ' 异常: ' + (e instanceof Error ? e.message : String(e)));
    }
  }
  // 第 ② 趟：预算还有剩才补 20 日 close 宽池（扩补位池；⛔ 不挤占第 ① 趟的 30 日体检）
  for (const d of days) {
    const left = HEAL_BUDGET_MS - (Date.now() - t0);
    if (left < 8000) {
      logs.push('[range30-heal] ⏱️ 预算用尽 ⇒ 20 日剩余日期留到下一趟');
      break;
    }
    try {
      const sub = await runRange30Precompute({ date: d, mode: 'close', overwrite: false, dry: o.dry, skip30: true, budgetMs: left });
      pushDay(d, sub, 'r20');
    } catch (e) {
      errors++;
      logs.push('[range30-heal][r20] ' + d + ' 异常: ' + (e instanceof Error ? e.message : String(e)));
    }
  }
  stat.ok = errors === 0;
  if (errors > 0) stat.reason = '有 ' + errors + ' 天失败（详见 logs）';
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
    const dry = url.searchParams.get('dry') === '1';

    // ★ [R30-HEAL 2026-12-19] 自动检测 + 自动补：最近几天宽池缺行就补（只补缺、不覆盖）
    if (url.searchParams.get('heal') === '1') {
      const hstat = await runHeal({ date, dry });
      console.log('[range30-precompute][heal] ' + JSON.stringify(hstat).slice(0, 4000));
      return json(hstat, hstat.ok ? 200 : 500);
    }
    // ★ [R30-R20AUC 2026-12-19 / R30-0926 2026-12-21]
    // 复用已登记的 09:26 pg_cron：先顺序补 30 日当天新面孔，再算 20 日竞价宽池。
    // 这样既不与 20 日同时抢上游，也不要求为了 09:26 硬指标另新增一条 SQL cron。
    if (url.searchParams.get('range20auc') === '1') {
      const started = Date.now();
      const totalBudgetMs = 85000; // 给 pg_net 120s 留出在飞请求/尾批写库余量
      const r30stat = await runRange30Precompute({
        date, mode: 'open', overwrite: false, dry, skip20: true, budgetMs: totalBudgetMs,
      });
      const remainingMs = totalBudgetMs - (Date.now() - started);
      let astat: Record<string, unknown>;
      if (remainingMs < 5000) {
        astat = { ok: false, r30Ready: false, reason: '共享预算耗尽，20/30 日竞价阶段留到下一趟补漏' };
      } else {
        astat = await runRange20Auc({ date, dry, budgetMs: remainingMs });
      }
      const executionOk = astat.ok === true && r30stat.ok === true;
      const ready = executionOk && r30stat.ready === true && astat.r20Ready === true && astat.r30Ready === true;
      const reason = [r30stat.reason, astat.reason].filter(Boolean).join('；');
      const combined = Object.assign({}, astat, {
        ok: executionOk,
        ready,
        reason,
        range30Open: r30stat,
        range20Ready: astat.r20Ready === true,
        range20Remaining: astat.r20Remaining,
        range30Ready: r30stat.ready === true,
        range30AuctionReady: astat.r30Ready === true,
        range30Remaining: r30stat.remaining,
        range30AuctionRemaining: astat.r30Remaining,
      });
      console.log('[range30-precompute][range20auc+r30open] ' + JSON.stringify(combined).slice(0, 4000));
      return json(combined, executionOk && (dry || ready) ? 200 : 500);
    }

    const modeParam = String(url.searchParams.get('mode') ?? 'auto').trim();
    const mode: 'open' | 'close' = modeParam === 'open' || modeParam === 'close'
      ? modeParam
      : (beijingHhmm() >= '15:00' ? 'close' : 'open');
    const overwriteParam = String(url.searchParams.get('overwrite') ?? '').trim();
    const overwrite = overwriteParam === '1' || overwriteParam === '0'
      ? overwriteParam === '1'
      : mode === 'close'; // 收盘轮默认覆盖；开盘轮默认只填空

    const stat = await runRange30Precompute({ date, mode, overwrite, dry });
    console.log('[range30-precompute] ' + JSON.stringify(stat).slice(0, 4000));
    return json(stat, stat.ok ? 200 : 500);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[range30-precompute] 未捕获异常: ' + msg);
    return json({ ok: false, reason: '未捕获异常: ' + msg }, 500);
  }
});
