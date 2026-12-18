#!/usr/bin/env node
// compute-range30-pct.mjs — 云端计算「30日涨幅」并落库 stock_range30_pct（leg='close'），可反复重跑
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 为什么必须搬到云端算（2026-11-18 用户原话）
//   「你是不是只在本地运行了，我一直要求在云端运行的，关了电脑也能够在手机正常看到线上应用正常运行」
//
// 病根（实测）：
//   原来 30 日涨幅**只由手机浏览器**现打腾讯日线现算。而腾讯这个接口对「短时间内一批并发请求」
//   会直接回 WAF 拦截页（HTTP 501 + HTML，不是 JSON）——`db/scripts/backfill-range20-pct.mjs`
//   里早就记了同一条教训（830 个请求十几秒打完 ⇒ 整批 414 只全废）。
//   于是：用户点开 toggle ⇒ 32 只并发打过去 ⇒ 被拦 ⇒ 全部判不出 ⇒ 行上空白、也不排序；
//        而且关掉电脑/换设备都救不回来，因为库表里一条记录都没有。
//
// 修法：把「取价 + 算比值 + 落库」搬到云端定时任务，前端只读 `stock_range30_pct`。
//   ⇒ 手机不再需要连腾讯；与 20 日涨幅（stock_range20_pct）同一条「读表」路径。
//   ★ [R30-EDGE 2026-12-11] 宽池主路径已迁到 Supabase pg_cron → Edge Function
//     `range30-precompute`（supabase/functions/range30-precompute/index.ts，
//      定时见 db/create_range30_cron.sql：北京 09:28 截至昨收 / 16:40 收盘覆盖）。
//     本脚本现在有两个用途：① .github/workflows/range30-cloud.yml 的 09:35 **兜底**；
//     ② 人工补历史（--date / --days / --asOf）。⛔ 别再把 Actions 当宽池主源。
//
// 口径（⛔ 与前端 range30.js 公用同一份纯函数，别在这里复制公式）：
//   · 窗口 = 含 T 在内往前 30 个交易日；baseDate = 窗口首日的前一个交易日；
//   · 30 日涨幅 = 期末收盘 / 期初前收盘 − 1（一次性比值，等价于逐日连乘但少一层舍入）；
//   · 停牌等价：取「≤ 目标日的最后一根 bar」；次新股 / 腿数 < 10 一律判不出（§10 不补 0）。
//   数学部分 import `src/logic/auction/range30-math.js`（前端/云端唯一一份）。
//
// 候选池（2026-11-18 第二次报障后修正，⛔ 别改回「只算当天名单」）：
//   30日涨幅 toggle 下看板渲染的不只是当天正式名单，还有「30天」补位 / 「20天」补位 / 龙头组
//   这三类**注入行**——它们不在当天的 auction_watchlist 里。只算当天 32 只 ⇒ 这些行查不到值 ⇒
//   用户看到「带 20天/30天 标签的行、灰色行 股票名后面一片空白」(原话)。
//   ⇒ 候选池 = 当天名单 ∪ 近 40 个交易日名单（实测去重 318 只，约 2 分钟跑完）。
//   40 > 30（30天补位窗口）+ 龙头名册回看余量；即使通道中途被限流，当天名单也排在最前面先算完。
//
// 数据源（2026-11-18 用户口径，⛔ 别改回只用腾讯）
//   「同花顺接口不是更稳定吗？因为一直都在用。竞价口径和收盘口径都可以随时拿到。」
//   ⇒ 首选 **同花顺 `/api/a-share/prices/historical-batch`**（走 Supabase 边缘函数 fuyao-proxy）：
//     · 原生批量：单次最多 10 只 ⇒ 364 只只要 37 个请求（腾讯是 364 个）；
//     · 收盘后**立刻**有当天那根日线（实测 16:40 就拿到 11-18 收盘价）；
//       腾讯的前复权日线 16:20 还没有当天那根 ⇒ `days` 只能是 29，算出来的是「截至昨收」；
//     · 与看板其它涨幅（十日 / 20 日 / 涨停）同一个上游、同一个前复权口径 ⇒ 用户能逐票对账；
//     · 官方口径「不限制累计调用次数」，只有瞬时限流（HTTP 429 / code=4001）。
//   腾讯保留为**兜底**：同花顺整批失败或某只拿不到时，逐只回退（10-30 那次 fuyao 整条断掉的教训）。
//
// 交易日历：用【上证指数】日线日期当真实交易日序列（指数永不停止交易，bar 日期就是真值）。
//   同花顺 `000001.SH` 优先（同样收盘后就有当天），失败回退腾讯 `sh000001`。
//   为什么不用 weekday 近似：长假/调休会错位。
//
// 用法
//   node db/scripts/compute-range30-pct.mjs                     # 干跑：只报能算出几只（不写库）
//   node db/scripts/compute-range30-pct.mjs --run               # 真跑：算今天（北京）并落库
//   node db/scripts/compute-range30-pct.mjs --run --date=2026-11-18
//   node db/scripts/compute-range30-pct.mjs --run --date=2026-11-18 --overwrite   # 覆盖已有行
//   node db/scripts/compute-range30-pct.mjs --run --days=10     # 回填最近 10 个交易日
//   node db/scripts/compute-range30-pct.mjs --run --date=2026-12-11 --asOf=2026-12-10
//   node db/scripts/compute-range30-pct.mjs --run --asOf=prev       # 今天这行写「截至上一个交易日」
// ══════════════════════════════════════════════════════════════════════════════════════
//
// ──【两个日期别混】--date（落库日） vs --asOf（窗口末日）— 2026-12-11 新增 ──────────────
//   · `--date`  = 落库日期 `stock_range30_pct.date`，同时是候选池/名单的取数日；
//   · `--asOf`  = 30 日窗口的**末日**（期末收盘取到哪一天），省略时 = `--date`；
//                也可以写 `--asOf=prev`（= `--date` 之前最后一个交易日，自动按交易日历算）。
//   ⇒ 省略 `--asOf`（默认）= 「当天真实收盘口径」，收盘后跑这一种；
//     显式给 `--asOf` 早于 `--date` = 「截至 asOf 收盘口径」，开盘前补当天跑这一种：
//         --date=2026-12-11 --asOf=2026-12-10      （或直接 --asOf=prev）
//     为什么开盘前补「截至昨收」是对的（不是凑数）：
//       竞价口径是在收盘口径上把「今天那一根腿」换回 9:25 竞价涨幅（auction-leg-pct.js），
//       而 15:00 前那一根腿本来就没有收盘价 ⇒ 反解为 no-op ⇒ 前端读「截至昨收」正是竞价口径要的值。
//   窗口/取价一律按 `asOf` 构造；名单/候选池一律按 `date` 取（今天新冒出来的票也要算进去）。
// ══════════════════════════════════════════════════════════════════════════════════════

import { windowFromTradingDays, range30InWindow, RANGE30_WINDOW_DAYS, RANGE30_MIN_LEGS } from '../../src/logic/auction/range30-math.js';

const SB = process.env.SUPABASE_URL || 'https://tonqfgeyxnnwicjopshn.supabase.co';
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY
  || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvbnFmZ2V5eG5ud2ljam9wc2huIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NjY3NzEsImV4cCI6MjA5NDI0Mjc3MX0.el-W10JIjr9iQXEKNxV7nLNdhZfOQp6waTY7ZSH27Jg';

// ── 腾讯通道（**兜底**，不是首选；见文件头「数据源」）────────────────────────────────
const QT_HOSTS = ['https://ifzq.gtimg.cn', 'https://web.ifzq.gtimg.cn'];
const QT_PATH = '/appstock/app/fqkline/get';
const QT_GAP_MS = 300;          // 单请求最小间隔：打太快必被 WAF 拦（见文件头）
const CIRCUIT_LIMIT = 5;        // 连续这么多只拿不到 ⇒ 判通道不可用，本轮停止再打上游
const QT_PROBE_DAYS = 60;       // 自然日跨度（30 交易日 ≈ 42 自然日 + 长假余量）

const ARGS = process.argv.slice(2);
const RUN = ARGS.includes('--run');
const OVERWRITE = ARGS.includes('--overwrite');
const argOf = (name) => {
  const hit = ARGS.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.split('=').slice(1).join('=') : '';
};
/**
 * 窗口末日（见文件头「两个日期别混」）。空 = 用 --date 当窗口末日（当天真实收盘口径）。
 * ⛔ 别把它当成「落库日期」用：落库日期永远是 --date。
 */
const ASOF = argOf('asOf');

const pad = (n) => String(n).padStart(2, '0');
function beijingToday() {
  // +8h 后用 UTC 字段读数，避免本机时区影响（与 worker 的 beijingToday 同口径）
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
}
function shiftYmd(ymd, n) {
  const t = Date.parse(String(ymd).slice(0, 10) + 'T00:00:00Z');
  return new Date(t + n * 86400000).toISOString().slice(0, 10);
}
const symOf = (code) => {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length !== 6) return '';
  return (/^(6|9)/.test(c) ? 'sh' : (/^(4|8|92)/.test(c) ? 'bj' : 'sz')) + c;
};

// ── Supabase REST ────────────────────────────────────────────────────────────────
const sbHeaders = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
async function sbGet(path) {
  const r = await fetch(SB + '/rest/v1/' + path, { headers: sbHeaders });
  if (!r.ok) throw new Error('GET ' + path + ' → HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return r.json();
}
async function sbUpsert(table, onConflict, rows) {
  if (!rows.length) return 0;
  const r = await fetch(SB + '/rest/v1/' + table + '?on_conflict=' + onConflict, {
    method: 'POST',
    headers: Object.assign({}, sbHeaders, { Prefer: 'resolution=merge-duplicates, return=minimal' }),
    body: JSON.stringify(rows)
  });
  if (!r.ok) throw new Error('upsert ' + table + ' → HTTP ' + r.status + ' ' + (await r.text()).slice(0, 300));
  return rows.length;
}

// ── 同花顺通道（首选）────────────────────────────────────────────────────────────
// 走 Supabase 边缘函数 fuyao-proxy（与前端 `src/data/api/fuyao-proxy.js` 同一条路）。
// ⚠️ 前端那个 FUYAO_OFF 总闸是**前端专用**的（防浏览器无超时请求占满标签页网络），
//   本脚本是服务端批量任务，每个请求都带超时，不受它约束、也不需要改它。
const FY_PROXY = (process.env.FUYAO_PROXY_URL || (SB + '/functions/v1/fuyao-proxy')).replace(/\/+$/, '');
const FY_BATCH_MAX = 10;        // 官方上限：单次最多 10 个代码
const FY_TIMEOUT_MS = 25000;    // 单请求超时（实测一次 10 只 ≈ 1.5~2.5s）
const FY_GAP_MS = 250;          // 批次之间的最小间隔（官方：瞬时高并发会 429 / code=4001）
const FY_CONCURRENCY = 3;       // 并发批次数（worker 实测：再高会返回被截断的少数几根 K 线）

let _fyNextAt = 0;

/**
 * 6 位代码 → 同花顺 thscode。
 * ⚠️ 与 `src/data/api/fuyao-proxy.js#tickerToThscode` **逐字同款**（§6：同一套代码映射规则）。
 *   重点是 `92` 段必须排在 `9` 之前 —— 北交所 920xxx 落到 .SH 会 K 线恒空。
 */
function thscodeOf(code) {
  const t = String(code || '').replace(/\D/g, '');
  if (t.length !== 6) return '';
  if (t.charAt(0) === '6') return t + '.SH';
  if (t.charAt(0) === '0' || t.charAt(0) === '3') return t + '.SZ';
  if (t.charAt(0) === '8' || t.charAt(0) === '4') return t + '.BJ';
  if (t.slice(0, 2) === '92') return t + '.BJ';
  if (t.charAt(0) === '9') return t + '.SH';
  return t + '.SZ';
}

/** date_ms（北京时间零点的 UTC 毫秒） → 'YYYY-MM-DD' */
function msToYmd(ms) {
  return new Date(Number(ms) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 调 fuyao-proxy，返回 data；信封 code !== 0 视为失败（调用方决定回退） */
async function fyGet(path, params) {
  const url = new URL(FY_PROXY);
  url.searchParams.set('path', path);
  for (const k in params) {
    if (params[k] !== undefined && params[k] !== null) url.searchParams.set(k, params[k]);
  }
  // ★ [R30-RATE 2026-12-18] 上游限流会回「Rate limit exceeded … Retry after N ms」；
  //   必须按它给的等待时长重试（最多 4 次），⛔ 直接抛错会让整批票缺 30 日涨幅。
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await fetch(url.toString(), { headers: sbHeaders, signal: AbortSignal.timeout(FY_TIMEOUT_MS) });
    if (!r.ok) {
      lastErr = new Error('fuyao-proxy HTTP ' + r.status);
      await new Promise((res) => setTimeout(res, 400 * (attempt + 1)));
      continue;
    }
    const j = await r.json();
    if (!j || j.code !== 0) {
      const msg = 'fuyao code=' + (j && j.code) + ' ' + ((j && j.message) || '');
      lastErr = new Error(msg);
      const m = /Retry after\s+(\d+)\s*ms/i.exec(msg);
      const wait = m ? Number(m[1]) : 0;
      if (wait > 0 && attempt < 4) {
        await new Promise((res) => setTimeout(res, Math.min(wait + 300, 45000)));
        continue;
      }
      break;
    }
    return j.data || {};
  }
  throw lastErr || new Error('fuyao 调用失败');
}

/** 同花顺 item 数组 → [{ymd, close}]（只要 close>0 的合法 bar） */
function fyBarsOf(items) {
  const out = [];
  for (const it of items || []) {
    if (!it || it.date_ms === null || it.date_ms === undefined) continue;
    const close = Number(it.close_price);
    if (!isFinite(close) || close <= 0) continue;
    out.push({ ymd: msToYmd(it.date_ms), close: close });
  }
  return out;
}

/** 批量取前复权日线：一次最多 10 只 → Map<6位代码, [{ymd,close}]> */
async function fyBatchBars(codes, startMs, endMs) {
  const data = await fyGet('/api/a-share/prices/historical-batch', {
    thscodes: codes.map(thscodeOf).join(','),
    interval: '1d',
    start: String(startMs),
    end: String(endMs),
    adjust: 'forward'
  });
  const out = new Map();
  for (const g of data.item || []) {
    const code = String(g.thscode || '').slice(0, 6).replace(/\D/g, '');
    if (code.length === 6) out.set(code, fyBarsOf(g.item));
  }
  return out;
}

// ── 腾讯日线（host 失败切换 + 请求间隔 + 连续失败熔断）───────────────────────────
let _hostIdx = 0;
let _nextAt = 0;
let _consecFail = 0;

async function qtJson(qs, timeoutMs) {
  let lastErr = null;
  for (let k = 0; k < QT_HOSTS.length; k++) {
    const idx = (_hostIdx + k) % QT_HOSTS.length;
    const url = QT_HOSTS[idx] + QT_PATH + '?' + qs;
    // 节流：与上一次请求至少间隔 QT_GAP_MS
    const wait = _nextAt - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    _nextAt = Date.now() + QT_GAP_MS;
    try {
      const resp = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://gu.qq.com/' },
        signal: AbortSignal.timeout(timeoutMs || 9000)
      });
      if (!resp.ok) { lastErr = new Error('HTTP ' + resp.status); continue; }
      const text = await resp.text();
      // WAF 拦截页：HTML / 非 `{` 开头 ⇒ 换 host（⛔ 不能只看 resp.ok，软拦截也可能是 200）
      if (text.charAt(0) !== '{' || text.indexOf('waf.tencent.com') >= 0) {
        lastErr = new Error('非 JSON 响应（疑似 WAF 拦截页，host=' + QT_HOSTS[idx] + '）');
        continue;
      }
      _hostIdx = idx;
      return JSON.parse(text);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('腾讯日线不可用');
}

/** 拉一只票的前复权日线 → [{ymd, close}]（失败抛错，由调用方记「取不到」） */
async function qtBars(code, fromYmd, toYmd) {
  const sym = symOf(code);
  if (!sym) throw new Error('代码非法: ' + code);
  return qtBarsBySym(sym, fromYmd, toYmd);
}

/** 按【已带前缀的 symbol】拉日线（指数用：'sh000001'；⚠️ 别拿 000001 走 symOf，那是平安银行） */
async function qtBarsBySym(sym, fromYmd, toYmd) {
  const j = await qtJson('param=' + sym + ',day,' + fromYmd + ',' + toYmd + ',320,qfq');
  const d = (j && j.data && j.data[sym]) || {};
  const rows = d.qfqday || d.day || [];
  const bars = [];
  for (const b of rows) {
    if (!Array.isArray(b) || !b[0]) continue;
    const close = Number(b[2]);
    if (!isFinite(close) || close <= 0) continue;
    bars.push({ ymd: String(b[0]).slice(0, 10), close: close });
  }
  return bars;
}

// ── 主流程 ──────────────────────────────────────────────────────────────────────

/**
 * 取交易日序列。同花顺上证指数优先（收盘后就有当天那根），失败回退腾讯。
 * @returns {Promise<string[]>} 升序 'YYYY-MM-DD'，已过滤到 ≤ d
 */
async function tradingCalendar(d, logs) {
  const startMs = Date.parse(shiftYmd(d, -180) + 'T00:00:00Z');
  const endMs = Date.parse(d + 'T00:00:00Z') + 86400000 - 1;
  try {
    const data = await fyGet('/api/a-share-index/prices/historical', {
      thscode: '000001.SH', interval: '1d', start: String(startMs), end: String(endMs), adjust: 'none'
    });
    const cal = fyBarsOf(data.item).map((b) => b.ymd).filter((x) => x <= d).sort();
    // 需要 31 天才能构造「30 日窗口 + 基准日」，不够就回退
    if (cal.length >= RANGE30_WINDOW_DAYS + 1) {
      logs.push('交易日历：同花顺 000001.SH（' + cal.length + ' 天，最新 ' + cal[cal.length - 1] + '）');
      return cal;
    }
    logs.push('同花顺交易日历只有 ' + cal.length + ' 天，回退腾讯');
  } catch (e) {
    logs.push('同花顺交易日历失败，回退腾讯: ' + e.message);
  }
  const qt = await qtBarsBySym('sh000001', shiftYmd(d, -180), d).catch(() => []);
  const cal = qt.map((b) => b.ymd).filter((x) => x <= d).sort();
  logs.push('交易日历：腾讯 sh000001（' + cal.length + ' 天，最新 ' + (cal[cal.length - 1] || '-') + '）');
  return cal;
}

/**
 * 批量取前复权日线：同花顺批次优先，缺的逐只回退腾讯。
 * @returns {Promise<{map:Map<string,Array>, fy:number, qt:number, miss:number}>}
 */
async function fetchBarsAll(codes, d, logs) {
  const startMs = Date.parse(shiftYmd(d, -QT_PROBE_DAYS) + 'T00:00:00Z');
  const endMs = Date.parse(d + 'T00:00:00Z') + 86400000 - 1;
  const uniq = Array.from(new Set(codes.filter((c) => c && c.length === 6)));
  const map = new Map();
  if (uniq.length === 0) return { map, fy: 0, qt: 0, miss: 0 };

  // ① 同花顺：10 只一批，分批并发（批内不并发，批间 FY_CONCURRENCY）
  const chunks = [];
  for (let i = 0; i < uniq.length; i += FY_BATCH_MAX) chunks.push(uniq.slice(i, i + FY_BATCH_MAX));
  let fyOk = 0, fyFailChunk = 0;
  for (let i = 0; i < chunks.length; i += FY_CONCURRENCY) {
    const batch = chunks.slice(i, i + FY_CONCURRENCY);
    await Promise.all(batch.map(async (ch) => {
      const wait = _fyNextAt - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      _fyNextAt = Date.now() + FY_GAP_MS;
      try {
        const got = await fyBatchBars(ch, startMs, endMs);
        ch.forEach((c) => {
          const bars = got.get(c);
          if (bars && bars.length) { map.set(c, bars); fyOk++; }
        });
      } catch (e) {
        fyFailChunk++;
        logs.push('同花顺批量失败（' + ch.length + ' 只）: ' + e.message);
      }
    }));
  }
  logs.push('同花顺取价 ' + fyOk + '/' + uniq.length + ' 只（' + chunks.length + ' 批，失败 ' + fyFailChunk + ' 批）');

  // ② 兜底：同花顺没给的逐只回退腾讯（10-30 fuyao 整条断掉的教训，⛔ 别删这段）
  const missing = uniq.filter((c) => !map.has(c));
  let qtOk = 0;
  for (const c of missing) {
    if (_consecFail >= CIRCUIT_LIMIT) {
      logs.push('腾讯兜底连续 ' + CIRCUIT_LIMIT + ' 只失败 ⇒ 停止兜底（已补 ' + qtOk + ' 只）');
      break;
    }
    try {
      const bars = await qtBars(c, shiftYmd(d, -QT_PROBE_DAYS), d);
      _consecFail = 0;
      if (bars && bars.length) { map.set(c, bars); qtOk++; }
    } catch (e) {
      _consecFail++;
    }
  }
  if (missing.length) logs.push('腾讯兜底取价 ' + qtOk + '/' + missing.length + ' 只');
  return { map, fy: fyOk, qt: qtOk, miss: uniq.length - map.size };
}

/**
 * 候选池深度（交易日）。为什么不是「只算当天名单的 32 只」：
 *   早盘竞价看板在 30日涨幅 toggle 下渲染的不只是当天正式名单，还有三类【注入行】——
 *     · 「30天」补位（近 30 个交易日名单里 30 日涨幅前五、但今天不在名单）；
 *     · 「20天」补位（近 20 个交易日名单里 20 日涨幅前五）；
 *     · 龙头组（来自前一交易日的龙头名册，名册又来自更早的名单）。
 *   这三类票【不在当天的 auction_watchlist 里】，只算 32 只的话它们查不到值 ⇒
 *   用户看到的就是「带 20天/30天 标签的行、灰色行 股票名后面一片空白」（2026-11-18 报障）。
 *   ⇒ 候选池改为「今天 ∪ 近 N 个交易日名单」，超集覆盖上述三类，一次算完全月复用。
 *   40 > 30（30天补位窗口）+ 龙头名册回看余量。
 */
const UNIVERSE_TRADING_DAYS = 40;

/**
 * 取「今天名单 ∪ 近 N 个交易日名单」作为候选池。
 * 行内 code 是真值（auction_watchlist.code 实测 32/32 有值）；同名多行时优先保留有 code 的那行。
 * 失败 ⇒ 退化为「只要今天名单」（保持旧行为，不因为候选池查询失败就整天不出值）。
 */
async function buildUniverse(d, cal, logs) {
  const names = new Map();          // stock -> code（'' = 还没有）
  const pushRows = (rows) => {
    for (const r of rows || []) {
      const n = String(r.stock || '').trim();
      if (!n) continue;
      const c = String(r.code || '').replace(/\D/g, '');
      const old = names.get(n);
      if (old === undefined) names.set(n, c.length === 6 ? c : '');
      else if (old.length !== 6 && c.length === 6) names.set(n, c);
    }
  };

  try {
    pushRows(await sbGet('auction_watchlist?date=eq.' + encodeURIComponent(d) + '&select=stock,code'));
  } catch (e) {
    logs.push('当天名单读取失败: ' + e.message);
  }

  const uniStart = cal.length > UNIVERSE_TRADING_DAYS
    ? cal[cal.length - UNIVERSE_TRADING_DAYS]
    : (cal[0] || d);
  try {
    // PostgREST 单页上限 1000 行 ⇒ 翻页取全（40 个交易日 × ~40 只 ≈ 1600 行）
    for (let off = 0; off < 20000; off += 1000) {
      const page = await sbGet('auction_watchlist?date=gte.' + encodeURIComponent(uniStart)
        + '&date=lte.' + encodeURIComponent(d) + '&select=stock,code'
        + '&limit=1000&offset=' + off);
      pushRows(page);
      if (!page || page.length < 1000) break;
    }
    logs.push('候选池 ' + uniStart + '~' + d + '（近 ' + UNIVERSE_TRADING_DAYS + ' 个交易日名单）');
  } catch (e) {
    logs.push('候选池读取失败（退化为只要今天名单）: ' + e.message);
  }

  return Array.from(names.entries()).map(([stock, code]) => ({ stock, code }));
}

async function computeOneDay(date, asOf) {
  const d = date;
  const logs = [];

  // ① 交易日历（取到 d 为止：候选池切窗 与 「上一个交易日」解析 都要用它）
  const cal = await tradingCalendar(d, logs);
  // 窗口末日：'prev' = d 之前最后一个交易日；YYYY-MM-DD = 指定那天；空 = d 本身。
  let winEnd = d;
  if (asOf === 'prev') {
    const prev = cal.filter((x) => x < d).pop();
    if (!prev) return { ok: false, date: d, asOf: '', reason: '日历里找不到 ' + d + ' 之前的交易日', logs };
    winEnd = prev;
  } else if (asOf) {
    winEnd = String(asOf).slice(0, 10);
    if (winEnd > d) return { ok: false, date: d, asOf: winEnd, reason: '--asOf 不能晚于 --date（窗口末日应在落库日之前或当天）', logs };
  }
  const win = windowFromTradingDays(cal, winEnd, RANGE30_WINDOW_DAYS);
  if (!win || !win.baseDate) return { ok: false, date: d, asOf: winEnd, reason: '交易日历不足（同花顺/腾讯指数日线都拿不到）', logs };
  logs.push('窗口 ' + win.start + '~' + win.end + '，基准日 ' + win.baseDate);
  logs.push('口径：' + (winEnd === d
    ? '收盘（窗口末日 = 落库日 ' + d + '）'
    : '截至 ' + winEnd + ' 收盘（落库日 ' + d + '，开盘前用）'));

  // ② 候选池（今天名单 ∪ 近 N 个交易日名单 —— 覆盖 30天/20天 补位与龙头组这三类注入行）
  const targets = await buildUniverse(d, cal, logs);
  if (targets.length === 0) return { ok: false, date: d, asOf: winEnd, reason: '当天名单为空', logs };

  // ③ 代码补全（缺 code 的才回退 stockcodemap；分块，避免 in.(...) URL 过长）
  const missingCode = targets.filter((t) => t.code.length !== 6).map((t) => t.stock);
  if (missingCode.length) {
    for (let i = 0; i < missingCode.length; i += 100) {
      const chunk = missingCode.slice(i, i + 100);
      const inList = chunk.map((n) => '%22' + encodeURIComponent(n) + '%22').join(',');
      try {
        const rows = await sbGet('stockcodemap?select=stock,code&stock=in.(' + inList + ')');
        const map = new Map(rows.map((r) => [String(r.stock || '').trim(), String(r.code || '').replace(/\D/g, '')]));
        targets.forEach((t) => {
          if (t.code.length !== 6) {
            const c = map.get(t.stock) || '';
            if (c.length === 6) t.code = c;
          }
        });
      } catch (e) {
        logs.push('stockcodemap 读取失败（该批票按判不出处理）: ' + e.message);
      }
    }
  }

  // ④ 已有行（不覆盖；--overwrite 才重算）
  let existing = new Set();
  if (!OVERWRITE) {
    const rows = await sbGet('stock_range30_pct?date=eq.' + encodeURIComponent(d) + '&select=stock');
    existing = new Set(rows.map((r) => String(r.stock || '').trim()));
  }
  const todo = targets.filter((t) => !existing.has(t.stock));
  if (todo.length === 0) return { ok: true, date: d, asOf: winEnd, targets: targets.length, computed: 0, written: 0, skipped: targets.length, logs };

  // ⑤ 批量取价（同花顺 10 只/批优先，缺的兜底腾讯）→ 逐只套用同一个算式
  //   ⚠️ 取价上界是 winEnd（窗口末日），⛔ 不是 d：asOf 早于 d 时不该把「当天还没收盘的那根」算进来。
  const codes = todo.filter((t) => t.code.length === 6).map((t) => t.code);
  const barsInfo = await fetchBarsAll(codes, winEnd, logs);
  const writeRows = [];
  const failed = [];
  for (const t of todo) {
    if (t.code.length !== 6) { failed.push(t.stock + '(无代码)'); continue; }
    const bars = barsInfo.map.get(t.code);
    if (!bars) { failed.push(t.stock + '(无日线)'); continue; }
    const got = range30InWindow(bars, win, {});
    if (!got) { failed.push(t.stock + '(判不出)'); continue; }
    writeRows.push({
      date: d,
      stock: t.stock,
      pct: got.pct.toFixed(2),
      days: got.days,
      leg: 'close',
      updated_at: new Date().toISOString()
    });
  }

  let written = 0;
  if (RUN && writeRows.length) written = await sbUpsert('stock_range30_pct', 'date,stock,leg', writeRows);
  return {
    ok: true,
    date: d,
    asOf: winEnd,
    window: win.start + '~' + win.end,
    baseDate: win.baseDate,
    targets: targets.length,
    todo: todo.length,
    source: { fuyao: barsInfo.fy, tencent: barsInfo.qt, noBars: barsInfo.miss },
    computed: writeRows.length,
    written: written,
    skipped: existing.size,
    failed: failed.length,
    // 判不出的票名只留前 25 个（候选池 400+ 时全打印会把日志撑爆）
    failedSample: failed.slice(0, 25),
    sample: writeRows.slice(0, 5).map((r) => r.stock + ' ' + r.pct + '%'),
    logs
  };
}

(async function main() {
  const today = beijingToday();
  const single = argOf('date');
  const days = Number(argOf('days') || 0) || 1;
  const YMD = /^\d{4}-\d{2}-\d{2}$/;
  // --asOf 只配「单日」使用：回填多天时每天的窗口末日各不相同，给一个全局值必然张冠李戴。
  if (ASOF && ASOF !== 'prev' && !YMD.test(ASOF)) {
    console.error('❌ --asOf 必须是 YYYY-MM-DD 或 prev，收到: ' + ASOF);
    process.exit(1);
  }
  if (ASOF && argOf('days')) {
    console.error('❌ --asOf 不能和 --days 一起用（回填多天时窗口末日应各自等于落库日；单日可用 --date 或默认今天）');
    process.exit(1);
  }
  const dates = [];
  if (single) dates.push(single);
  else {
    // 未指定日期：默认今天；--days=N 时回填最近 N 个【日历日】里有名单的那些天
    for (let i = 0; i < days; i++) dates.push(shiftYmd(today, -i));
  }
  console.log((RUN ? '【真跑】' : '【干跑】') + ' 目标日: ' + dates.join(', ') +
    (ASOF ? ' 窗口末日: ' + (ASOF === 'prev' ? '上一个交易日' : ASOF) + '（截至该日收盘口径）' : ' 窗口末日 = 落库日（收盘口径）') +
    '（30 日窗口 / 腿数门槛 ' + RANGE30_MIN_LEGS + '）');
  for (const d of dates) {
    try {
      const r = await computeOneDay(d, ASOF || undefined);
      console.log(JSON.stringify(r, null, 1));
      if (!r.ok && r.reason === '当天名单为空') continue;
    } catch (e) {
      console.error('❌ ' + d + ' 失败: ' + (e && e.message));
      process.exitCode = 1;
    }
  }
})();
