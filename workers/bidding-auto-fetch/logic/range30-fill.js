// range30-fill.js — 北京 09:26 / 09:27 / 16:03 云端补「当天名单」的 30 日涨幅
//
// ============================================================================
// [R30-CLOUD 2026-11-20 用户报障] 「30 日涨幅 toggle 有些股票后面的数值没有显示，空的」
// ----------------------------------------------------------------------------
// 生产取证（不是渲染 bug，是**数据供给缺口**）：
//   30 日涨幅原来只由 GitHub Actions `compute-range30-pct.mjs` 写。它的定时并不可靠：
//     cron 配的是北京 09:28 / 16:45 / 18:30，实测跑在 **北京 01:43 / 03:07 / 02:59**，
//     而且经常丢 —— 11-20 当天那三趟【一趟都没跑】。
//   凌晨那几趟跑的时候，当天的 `auction_watchlist` 还没生成（9:25 才写）⇒ 日志原文
//     「候选池 2026-09-17~2026-11-20（近 40 个交易日名单）」+「交易日历最新 2026-11-19」
//   ⇒ 候选池退化成「历史名单」，**当天首次出现的票整天没有 30 日涨幅**。
//   11-20 实测：京蓝科技 / 华升股份 / 格林达 / 江化微 / 海立股份 5 只全空，其余 492 行有值。
//   而这 5 只在同花顺批量日线里**都能拿到 42 根 bar**（含 11-20）⇒ 上游没问题，是漏算。
//
// 分工（⛔ 别让两边重复算同一批票，也别把 Worker 的 50 次 subrequest 配额顶爆）：
//   · 本模块 = **当天名单 ∪ 当天行情**里的票（实测 33 只 ⇒ 同花顺批量 4 次请求）；
//     ⇒ 专治「今天新冒出来的票」。
//   · Supabase Edge Function `range30-precompute`（supabase/functions/range30-precompute/index.ts，
//     pg_cron 北京 09:05 / 09:20 / 16:40 触发，见 db/create_range30_cron.sql）= 近 40 个交易日宽池
//     （约 680 只），⇒ 专治「30天/20天补位、龙头组」这些**不在当天名单**的注入行。
//     ★ [R30-EDGE 2026-12-11] 宽池原来的写入方是 GitHub Actions（compute-range30-pct.mjs
//       随 .github/workflows/range30-cloud.yml 定时），因 Actions schedule 漂移数小时 / 整趟丢失、
//       且算成「含当天实时价」的第三种口径，已迁到 pg_cron + Edge Function；
//       那个 workflow 现在只留 09:35 一趟「只填空」的兜底，⛔ 别再当成宽池主路径。
//   两边都是幂等 upsert（主键 date,stock,leg），重叠部分算出同一个值。
//
// 口径（⛔ 不在这里另写公式，import `src/logic/auction/range30-math.js`）：
//   · 30 日涨幅 = 期末收盘 / 期初前收盘 − 1（一次性比值，与逐日连乘数学等价）；
//   · 停牌等价：取「≤ 目标日的最后一根 bar」；次新 / 腿数 < 10 一律判不出（§10 不补 0）。
//
// 开盘前 runRange30OpenFill 同时写两腿：close=截至昨收；auc=窗口包含今天、末端为 09:25 竞价价。
// 收盘后（16:03）只覆盖 close 为当天真实收盘；auc 保留早盘定稿，供复盘对照。
//
// §10 读取失败立即停、不写；§11 只 upsert 本轮真算出来的行，算不出绝不写空。
// ============================================================================
import { beijingNow, beijingToday } from '../../_shared-source/date-utils.js';
import {
  windowFromTradingDays,
  range30InWindow,
  range30AuctionInWindow,
  RANGE30_WINDOW_DAYS,
} from '../../../src/logic/auction/range30-math.js';
import {
  readAuctionWatchlistForDate,
  readMarketMetricsForDate,
  readRange30StocksForDate,
  readRecentTradeDates,
  upsertRange30Rows,
} from '../data/supabase-write.js';
import { fetchFuyaoBatchBars } from '../data/fuyao-api.js';
import { CONFIG } from '../config.js';

/** 拉日线时向前多留的自然日（要拿到 baseDate 那根 bar，长假也够） */
const R30_BAR_BUFFER_DAYS = 20;

/**
 * 单趟最多补多少只。
 *
 * ★ [R30-CAP 2026-11-30 用户报障「30 日涨幅那一列全空」] 80 → 200。
 *
 *   🔴 旧值 80 是按「当天名单通常 33 只」估的，但名单实际早已过百：
 *     11-30 实测 `auction_watchlist` **103 只** ⇒ `need.slice(0, 80)` 把后 23 只**静默丢掉**
 *     （联域股份 / 荣联科技 / 襄阳轴承… 全都没值），而且被丢的那批永远轮不到下一趟 ——
 *     下一趟算 `need` 时它们仍然缺，但依然排在 80 之后 ⇒ 天天缺同样那 23 只。
 *   ⇒ 上限改 200（≈ 20 次同花顺批量请求，仍在单次 invocation 50 次配额内留足余量），
 *     并且**真的触顶时必须往日志里写清楚丢了几只**（§10 禁止静默）。
 *   ⚠️ 真要突破 200（名单规模翻倍）时，应该改成「按批分多次 invocation」，⛔ 不建议继续抬这个数。
 */
const R30_MAX_STOCKS = 200;

// ⚠️ 单文件打包共作用域 ⇒ 顶层名必须全局唯一（_bundle.mjs 会体检拦截）
function r30ShiftDays(dateStr, delta) {
  return new Date(Date.parse(dateStr + 'T00:00:00Z') + delta * 86400000).toISOString().slice(0, 10);
}

/** 北京 15:00 后 = 当天已有收盘价（允许把 today 当窗口末日） */
function r30IsAfterClose(nowBj) {
  return nowBj.getUTCHours() > 15 || (nowBj.getUTCHours() === 15 && nowBj.getUTCMinutes() >= 5);
}

/**
 * 云端补「当天名单」的 30 日涨幅。
 *
 * @param {object} env
 * @param {{date?:string, overwrite?:boolean, endAtDate?:boolean, logs?:string[], maxStocks?:number,
 *   leg?:'close'|'auc'}} opts
 *   - date      目标日（默认北京今天）
 *   - overwrite true = 重算并覆盖当天已有行（16:03 收盘口径必须开；09:26 必须关）
 *   - endAtDate true = 窗口末日取 date 当天（收盘后）；false = 取 date 之前最后一个交易日（开盘前）
 *   - leg       auc = 使用当天 09:25 竞价腿，窗口包含 date；close = 原收盘口径
 * @returns {Promise<{ok:boolean,ready:boolean,date:string,leg:string,targets:number,covered:number,need:number,
 *   remaining:number,computed:number,written:number,noBars:number,failed:number,skipped:string,error:string,logs:string[]}>}
 *   ok = 本轮执行没有硬错误；ready = 当天目标已全覆盖。部分补写时 ok:true、ready:false，⛔ 不许假报完整。
 */
export async function runRange30Fill(env, opts) {
  const o = opts || {};
  const logs = o.logs || [];
  const date = o.date || beijingToday();
  const leg = o.leg === 'auc' ? 'auc' : 'close';
  const isAuction = leg === 'auc';
  const endAtDate = isAuction || (o.endAtDate === undefined ? r30IsAfterClose(beijingNow()) : !!o.endAtDate);
  const out = {
    ok: false, ready: false, date: date, leg: leg, targets: 0, covered: 0, need: 0, remaining: null,
    computed: 0, written: 0, noBars: 0, failed: 0, skipped: '', error: '', logs: logs
  };

  // ① 当天名单 + 当天行情（code 的真值在这两处）
  let wl, metrics;
  try {
    wl = await readAuctionWatchlistForDate(env, date);
    metrics = await readMarketMetricsForDate(env, date, 'auction');
  } catch (e) {
    out.error = '读取当日名单/行情失败: ' + ((e && e.message) || e);
    logs.push('[r30-fill] ❌ ' + out.error);
    return out;
  }
  const codeByStock = new Map();
  const aucPctByStock = new Map();
  metrics.forEach(function (r) {
    if (!r || !r.name) return;
    const c = String(r.code || '').replace(/\D/g, '');
    if (c.length === 6) codeByStock.set(r.name, c);
    const raw = r.auc_pct_chg;
    const pct = raw === null || raw === undefined || String(raw).trim() === ''
      ? NaN
      : Number(String(raw).replace('%', '').replace('+', '').trim());
    if (Number.isFinite(pct)) aucPctByStock.set(r.name, pct);
  });
  const targets = Array.from(new Set(
    wl.map(r => r.name).concat(metrics.map(r => r.name)).filter(Boolean)
  ));
  out.targets = targets.length;
  if (targets.length === 0) {
    out.skipped = '当日名单与行情都为空 ⇒ 不写（§10 不把「读不到」当成「没有票」）';
    logs.push('[r30-fill] ⚠️ ' + out.skipped);
    return out;
  }

  // ② 已有行（09:26 一律不覆盖；16:03 才允许重算覆盖）
  let have = new Set();
  try {
    have = await readRange30StocksForDate(env, date, leg);
  } catch (e) {
    out.error = '读取 stock_range30_pct 失败: ' + ((e && e.message) || e);
    logs.push('[r30-fill] ❌ ' + out.error);
    return out;
  }
  targets.forEach(function (s) { if (have.has(s)) out.covered++; });
  const need = o.overwrite ? targets.slice() : targets.filter(function (s) { return !have.has(s); });
  out.need = need.length;
  out.remaining = need.length;
  if (need.length === 0) {
    out.ok = true;
    out.ready = true;
    out.skipped = '当天 ' + targets.length + ' 只云端已全覆盖 ⇒ 0 写入';
    logs.push('[r30-fill] ✅ ' + out.skipped);
    return out;
  }

  // ③ 交易日历（market_metrics 的日期是真值；⛔ 不用 auction_watchlist.date）
  //   要 30 个交易日窗口 + 1 个基准日 ⇒ 至少 31 天；多取 2 天留余量。
  let cal;
  try {
    cal = await readRecentTradeDates(env, date, RANGE30_WINDOW_DAYS + 2);
  } catch (e) {
    out.error = '读取交易日序列失败: ' + ((e && e.message) || e);
    logs.push('[r30-fill] ❌ ' + out.error);
    return out;
  }
  const calUse = endAtDate ? cal.concat([date]) : cal;
  const win = windowFromTradingDays(calUse, date, RANGE30_WINDOW_DAYS);
  if (!win || !win.baseDate) {
    out.ok = true;
    out.skipped = '交易日序列仅 ' + cal.length + ' 天，构造不出 30 日窗口 ⇒ 本趟不写';
    logs.push('[r30-fill] ⚠️ ' + out.skipped);
    return out;
  }

  // ④ 批量取日线（10 只/批）→ 逐只套用同一份纯函数
  const cap = Math.max(1, Number(o.maxStocks) || R30_MAX_STOCKS);
  const limited = need.slice(0, cap);
  // ★ [R30-CAP 2026-11-30] 触顶必须留痕：静默丢票 = 「某些票永远没有 30 日涨幅」且查不出原因。
  if (need.length > limited.length) {
    logs.push('[r30-fill] ⚠️ 待补 ' + need.length + ' 只，超过单趟上限 ' + cap +
      ' ⇒ 本次只补前 ' + limited.length + ' 只，剩 ' + (need.length - limited.length) +
      ' 只留给下一趟（名单规模已超过上限，需分批）');
  }
  const codes = [];
  const noCode = [];
  limited.forEach(function (s) {
    const c = codeByStock.get(s) || '';
    if (/^\d{6}$/.test(c)) codes.push(c); else noCode.push(s);
  });
  if (codes.length === 0) {
    out.ok = true;
    out.skipped = '待补 ' + limited.length + ' 只全部没有 6 位代码 ⇒ 无法取日线';
    logs.push('[r30-fill] ⚠️ ' + out.skipped);
    return out;
  }
  let bars;
  try {
    bars = await fetchFuyaoBatchBars(
      env, codes,
      r30ShiftDays(win.start, -R30_BAR_BUFFER_DAYS),
      win.end
    );
  } catch (e) {
    out.error = '批量日线失败: ' + ((e && e.message) || e);
    logs.push('[r30-fill] ❌ ' + out.error);
    return out;
  }

  const nowIso = new Date().toISOString();
  const rows = [];
  let noBars = 0, undecidable = 0;
  limited.forEach(function (s) {
    const c = codeByStock.get(s) || '';
    if (!/^\d{6}$/.test(c)) { out.failed++; return; }
    const b = bars.get(c);
    if (!b || b.length === 0) { noBars++; return; }
    const got = isAuction
      ? range30AuctionInWindow(b, win, aucPctByStock.get(s), {})
      : range30InWindow(b, win, {});
    if (!got) { undecidable++; return; }
    rows.push({
      date: date,
      stock: s,
      pct: got.pct.toFixed(2),
      days: got.days,
      leg: leg,
      updated_at: nowIso
    });
  });
  out.noBars = noBars;
  if (rows.length === 0) {
    out.ok = true;
    out.skipped = '待补 ' + limited.length + ' 只：无日线 ' + noBars + ' / 判不出 ' + undecidable +
      '/ 无代码 ' + noCode.length + ' ⇒ 一只都不写（§10 宁缺勿错）';
    logs.push('[r30-fill] ⚠️ ' + out.skipped);
    return out;
  }

  // ⑤ 一次分桶 upsert（键集一致，⛔ 不会 PGRST102）
  try {
    await upsertRange30Rows(env, rows);
  } catch (e) {
    out.error = 'stock_range30_pct 写入失败: ' + ((e && e.message) || e);
    logs.push('[r30-fill] ❌ ' + out.error);
    return out;
  }
  out.computed = rows.length;
  out.written = rows.length;
  out.ok = true;
  logs.push('[r30-fill] ✅ ' + date + ' 云端补 30 日涨幅 ' + rows.length + ' 行（窗口 ' +
    win.start + '~' + win.end + '，基准 ' + win.baseDate +
    '；目标 ' + out.targets + ' 已有 ' + out.covered + ' 待补 ' + out.need +
    ' 取价 ' + bars.size + '/' + codes.length + ' 只' +
    (noBars ? ' 无日线 ' + noBars : '') + (undecidable ? ' 判不出 ' + undecidable : '') +
    '；' + (o.overwrite ? '覆盖模式' : '只填空') + '）');
  out.covered = o.overwrite ? rows.length : out.covered + rows.length;
  out.remaining = Math.max(0, out.targets - out.covered);
  out.ready = out.remaining === 0;
  if (!out.ready) logs.push('[r30-fill] ⚠️ 当天仍有 ' + out.remaining + ' 只未覆盖 ⇒ ready=false（下一趟继续只补缺）');
  return out;
}
/** 开盘前一次补齐 close（截至昨收）与 auc（今天 09:25 竞价腿）；两腿分别核对，缺一腿都不算 ready。 */
export async function runRange30OpenFill(env, opts) {
  const o = opts || {};
  const common = {
    date: o.date,
    maxStocks: o.maxStocks,
    overwrite: false,
    logs: []
  };
  const close = await runRange30Fill(env, Object.assign({}, common, { leg: 'close', endAtDate: false }));
  const auction = await runRange30Fill(env, Object.assign({}, common, { leg: 'auc', endAtDate: true }));
  const knownRemaining = typeof close.remaining === 'number' && typeof auction.remaining === 'number';
  const logs = (close.logs || []).map(l => '[r30-open][close] ' + l)
    .concat((auction.logs || []).map(l => '[r30-open][auc] ' + l));
  if (o.logs) logs.forEach(l => o.logs.push(l));
  return Object.assign({}, close, {
    ok: close.ok === true && auction.ok === true,
    ready: close.ready === true && auction.ready === true,
    written: (close.written || 0) + (auction.written || 0),
    remaining: knownRemaining ? close.remaining + auction.remaining : null,
    logs: logs,
    close: close,
    auction: auction,
    auctionReady: auction.ready === true,
    auctionWritten: auction.written || 0,
    auctionRemaining: auction.remaining
  });
}
