// ladder-recheck.js — 北京 09:26 云端「最近多板 883410」二次确认 + 新进成分股竞价数据补抓
//
// ============================================================================
// [P0-2 2026-11-06 用户要求] 「最近多板源头也要修好」「全部改用云端的」「最迟 9 点 26 分」
// ----------------------------------------------------------------------------
// 事故回顾：11-06 09:25 上游 `Data source unavailable` ⇒ 9:25 那轮降级，
//   auction_watchlist 只剩 17 行观察组壳行 ⇒ 常规组全空（应用最重要的数据入口没了）。
//   09:4x 手工拨测同一个 883410 接口就恢复了（HTTP 200 / 2790ms / 57 只）。
//   ⇒ 单靠「9:25 内重试」不够：上游可能在 9:25:xx ~ 9:26 之间才恢复。
//
// 本模块 = 一条独立的云端 cron（wrangler `26 1 * * 2-6`，Cloudflare 免费额度 3/5），
//   在 09:26（开盘前 4 分钟）做三件事，全部幂等：
//     ① 9:25 已写入足量【真实 883410 名单】⇒ 直接跳过，0 网络请求、0 猫抓额度（§32）；
//     ② 否则再问一次真实名单源：恢复 ⇒ 写今天真实名单；仍不可用 ⇒ 一行都不写（⛔ 无兜底名单）；
//     ③ 对「真实名单里有、但今天 market_metrics 还没数据 / 缺竞价量比」的票，
//        用【猫抓 daily_auc】一次性补上（1 次额度，按请求次数算不按股票数算）。
//
// ⛔⛔ 竞价量比唯一来源 = 猫抓 `daily_auc.auc_vol_ratio`（9:25 竞价时间段口径）。
//    同花顺 `auction_volume_ratio` 是开盘后口径，**任何时段、任何路径、兜底也不许用**。
//    本文件不 import 任何同花顺快照函数，就是为了从依赖上把这条路封死（用户 2026-11-06 原话）。
//
// 【成本上限】上游名单源 1 次（自带 12s 预算）+ 猫抓 1 次 + 少量 Supabase REST；
//  9:26:00 起跑，最坏 9:26:20 完成，仍在用户「最迟 9:26 获取完」的竞价窗口内。
// 【数据安全】§10 读取失败一律停止；§11 删除只针对【历史遗留】的当日 `source='worker-fallback'`
//  行（新版本已不再产生兜底行，保留清理只为迁移旧数据），且必须发生在
//  「真实名单写入成功 + 重读复核达标」之后，删除后再复核一次。
// ============================================================================
// [WL-CANDIDATES 2026-11-19 事故修复] 「9:26/9:27 补抓空转 + 谎报齐全」时序盲区
// ----------------------------------------------------------------------------
// 11-19 实测（bidding_fetch_log 取证）：
//   ① 9:25 morning：猫抓两把 key 全 403「今日调用额度已用完」⇒ daily_auc 一行没拿到，
//      auction_watchlist 29 行名单写成功（行情列全空），market_metrics 当日 0 行 ⇒ ok=false；
//   ② 9:26 ladder26：883410 只回 29 只（<30）⇒ 判残缺 ⇒ ladderForAuc=null；
//      fillAucFromNumcat 读 market_metrics = 0 行 ⇒ symbols=0 ⇒
//      日志「✅ 当日 9:25 名单竞价量比齐全 → 0 次猫抓请求」——实际量比 0/38 全空，纯假话；
//   ③ 9:27 snapshot：同样 metrics 0 行 ⇒ 同样谎报；
//   ④ 9:29 前端 ths-patch 才把 38 行行情壳写进 metrics（竞价量/竞价涨幅来自同花顺，
//      量比按红线留空）⇒ 但云端兜底时点已全部过完，量比/昨量/涨幅整天无人再补。
// 修复三件事（全部幂等，正常日行为不变）：
//   A. fillAucFromNumcat 把今日 auction_watchlist 正式成员（带 6 位 code）纳入补抓候选
//      —— metrics 0 行时名单就是唯一可靠的目标来源；
//   B. pickNumcatTargets 返回 checked（真实审过的候选数），日志区分「齐全」与「无候选」；
//   C. ratioOnly 从「只补量比一列」扩为「量比 + 该行当前为空的 FULL_FIELDS 字段」
//      （supabase-write.js#readMarketMetricsSnapshotFieldsForDate 同步扩列），
//      yest_volume / change_pct 与量比同源（猫抓 daily_auc 权威输出），只填空不覆盖（§11）。
// ============================================================================
import { beijingNow, beijingToday } from '../../_shared-source/date-utils.js';
import { fetchLadderConstituents } from '../data/fuyao-api.js';
import { numcatDailyAuc } from '../data/numcat-api.js';
import {
  readAuctionWatchlistForDate,
  readMarketMetricsSnapshotFieldsForDate,
  readPreviousAuctionWatchlist,
  readRange20TopForDate,
  readRange30TopForDate,
  readStockCodeMapByNames,
  readCodesFromMetricsByNames,
  upsertAuctionWatchlist,
  upsertMarketMetrics,
  deleteLadderFallbackRows,
} from '../data/supabase-write.js';
import {
  MIN_LADDER_ROWS,
  isMorningWindow,
  buildLadderWatchlistRows,
} from './ladder-heal.js';
// ★★ [RANGE-BONUS-CANDIDATES 2026-12-08] 补位票的取数只数复用 9:25 的同一份常量（§6）：
//   9:25 并进抓取名单的是「前一交易日完整榜前 25 / 前 50」，9:26 兜底必须用同一把尺子。
import { parseNumcatToMetrics, RANGE20_FETCH_TOP_N, RANGE30_FETCH_TOP_N } from './morning-workflow.js';

/** 今日正式成员里「真实 883410 名单」的条数（⛔ 兜底名单不算达标） */
export function countRealLadderRows(todayRows) {
  return (todayRows || []).filter(function (r) {
    return r && !r.obs_auto_added
      && String(r.source || '').trim() === 'worker'
      && /^\d{6}$/.test(String(r.code || '').trim());
  }).length;
}

/**
 * 纯函数：要不要在这一趟重查名单？
 * 只有「真实名单条数 < 门槛」才跑 —— 正常日 9:25 已写 55~95 行 ⇒ 恒跳过，零副作用。
 */
export function needsLadderRecheck(todayRows, minRows) {
  const need = minRows === undefined ? MIN_LADDER_ROWS : minRows;
  return countRealLadderRows(todayRows) < need;
}

function hasValue(v) {
  return v !== null && v !== undefined && String(v).trim() !== '';
}

// ★ [VOL-HEAL 2026-12-03 用户报障「12-02 没获取到昨日成交量」]
//   volume(竞价量)/yest_volume(昨日成交量) 的 0 与空等价：都代表上游 auc_vol 未结算。
//   ⛔ 不能把「有 0」当成「已补齐」，否则 9:26/9:27 的兜底会 0 请求，白白错过重抓窗口。
function isZeroish(v) {
  if (v === null || v === undefined || String(v).trim() === '') return true;
  const n = Number(v);
  return isFinite(n) && n === 0;
}

/**
 * 纯函数：算出这一趟需要猫抓补哪些票。
 *   · 库里今天连行都没有 ⇒ 需要写【整行】；
 *   · 有行但 auc_vol_ratio 为空 ⇒ 补量比 + 该行【其它为空字段】（见下方 [FULLFIELDS]）；
 *   · 已有量比 ⇒ 完全不碰（幂等，避免重复写库）。
 * 只认 6 位代码；按 code 去重；不会返回空 symbols 让调用方白烧额度。
 *
 * ★★ [WL-CANDIDATES 2026-11-19] 新增 `opts.extraCandidates`（今日 auction_watchlist 正式成员，
 *   {name, code}）：修复 11-19 事故里的【时序盲区误判】——
 *   9:25 morning 猫抓 403 额度用尽 ⇒ market_metrics 当日 0 行 ⇒ 9:26/9:27 兜底读 metrics
 *   也是 0 行 + ladder 又被判残缺（null）⇒ symbols=0 ⇒ 日志谎报「竞价量比齐全 → 0 次猫抓请求」，
 *   实际上名单里 29 只正式成员全都缺量比。⇒ 候选源必须把【正式名单】也算上：
 *   名单行有 code、缺量比 ⇒ 照样进入补抓（metrics 0 行时走 fullRows 整行补写）。
 *   正常日（morning 成功）名单成员的量比都在 ⇒ 全部被 `已有量比 ⇒ 不碰` 挡掉 ⇒ 仍然 0 请求（§32）。
 */
export function pickNumcatTargets(ladder, metricsRows, opts) {
  const byName = new Map();
  (metricsRows || []).forEach(function (r) {
    if (r && r.name) byName.set(String(r.name).trim(), r);
  });
  const seenCode = new Set();
  const fullRows = [];
  const ratioOnly = [];
  const symbols = [];
  let checked = 0;   // 本趟真正审过的「有 6 位 code」的候选数（供日志如实区分「齐全」与「无候选」）
  const add = function (name, code, existing) {
    if (!name || !/^\d{6}$/.test(code) || seenCode.has(code)) return;
    const m = existing !== undefined ? existing : byName.get(name);
    checked++;
    // ★ [VOL-HEAL 2026-12-03] 旧判据「已有量比 ⇒ 不碰」会把「量比齐全但竞价量/昨日成交量
    //   整片为空」的残状态当成已补齐（12-02 现场：量比 222/222、竞价量 1/222）。
    //   ⇒ 只有「量比 + 竞价量>0 + 昨日成交量>0」三者都有值，才算齐全；缺任一就重抓 1 次。
    if (m && hasValue(m.auc_vol_ratio) && !isZeroish(m.volume) && !isZeroish(m.yest_volume)) return;
    seenCode.add(code);
    symbols.push(code);
    if (!m) fullRows.push({ name: name, code: code });
    else ratioOnly.push({ name: name, code: code, existing: m }); // 有行缺量比 ⇒ 补量比 + 空字段（§11）
  };
  (ladder || []).forEach(function (c) {
    if (!c) return;
    add(String(c.name || '').trim(), String(c.code || '').trim());
  });
  // ★ [WL-CANDIDATES 2026-11-19] 正式名单候选（在 ladder 之后追加；同名同码被 seenCode 去重）。
  //   ⛔ 只收正式成员（观察壳行 / 无 code 行在 add() 里被 6 位码判据挡掉，这里再显式滤一遍）。
  ((opts && opts.extraCandidates) || []).forEach(function (c) {
    if (!c || c.obs_auto_added) return;
    add(String(c.name || '').trim(), String(c.code || '').trim());
  });
  // ★ [RANGE20-RATIO-HEAL 2026-11-11] 旧实现只遍历 `ladder`（883410 真实成分股），
  //   ⇒ 20 日涨幅补位票（不写 watchlist、不在 ladder 里）即便当天有 market_metrics 行、
  //     缺 `auc_vol_ratio`，9:26 也永远补不到 ⇒ 只能等 16:30 收盘后回填（用户竞价时间看不到）。
  //   11-11 实测「青岛食品」就是这个形状：9:27 前端补出 ths-patch 壳行、量比永久为空，
  //   而同为补位票的「海洋王」9:25 就抓到量比 1.94。
  //   ⇒ 打开本开关后，把「当日已有行但缺量比」的票一并纳入 ratioOnly。
  //   ⚠️ 仍然只在 `symbols.length > 0` 时才发 1 次猫抓请求；9:25 全抓全时 0 请求、0 额度（§32）。
  if (opts && opts.includeAllRows) {
    (metricsRows || []).forEach(function (r) {
      if (!r) return;
      add(String(r.name || '').trim(), String(r.code || '').trim());
    });
  }
  return { symbols: symbols, fullRows: fullRows, ratioOnly: ratioOnly, checked: checked };
}

const FULL_FIELDS = [
  'volume', 'change_pct', 'yest_volume', 'auc_pct_chg',
  'um_vol', 'open_bid_pct', 'auc_vol_ratio', 'auc_turnover',
];

/**
 * 纯函数：把 parseNumcatToMetrics 的当天结果转成写库行。
 * 复用主流程的解析器（假 0 守卫 / 越界闸门 / 量纲换算全一致，§6 单一真相），
 * 但按 pickNumcatTargets 的分类决定「整行」还是「只补量比一列」。
 */
export function buildAucMetricsWriteRows(parsedToday, today, nowIso, targets) {
  const byName = new Map();
  (parsedToday || []).forEach(function (m) {
    if (m && m.stock) byName.set(String(m.stock).trim(), m);
  });
  const rows = [];
  (targets.fullRows || []).forEach(function (t) {
    const m = byName.get(t.name);
    if (!m) return;
    const row = {
      date: today,
      stock: t.name,
      code: t.code,
      scope: 'auction',
      source: 'worker',
      updated_at: nowIso,
      updated_by: 'auto-fetch-worker',
    };
    let got = 0;
    FULL_FIELDS.forEach(function (k) {
      if (hasValue(m[k])) { row[k] = m[k]; got++; }
    });
    // ⛔ 一只字段都没拿到就别建空行：建了只会让「有行但全空」伪装成「已抓到」，
    //    题材量比闸门会把它算进分母却拿不到量比（§10 宁缺勿错，等 16:30 云端回填）。
    if (got > 0) rows.push(row);
  });
  (targets.ratioOnly || []).forEach(function (t) {
    const m = byName.get(t.name);
    // ★ [VOL-HEAL 2026-12-03] 目标也可能是「量比有、竞价量/昨日成交量缺」的行：
    //   这时上游返回的 auc_vol 必须能写进去，否则重抓一趟还是不修。三列任一新值即可写行。
    if (!m) return;
    const gotRatio = hasValue(m.auc_vol_ratio);
    // ⛔ 猫抓没回量比 ⇒ 一行都不写（旧口径保留：⛔ 不拿同花顺顶替、不写残行）；
    //   12-02 的 VOL-HEAL 场景是「量比有、竞价量缺」⇒ gotRatio=true 仍可写。
    if (!gotRatio) return;
    // ★ [FULLFIELDS 2026-11-19] 旧实现只带 auc_vol_ratio 一列 ⇒ 11-19 事故里已有行的
    //   yest_volume / change_pct 全空却永远补不上（昨成交量列 / 当天涨幅列整天空白）。
    //   现改为「量比 + 该行【当前为空】的 FULL_FIELDS 字段」：
    //     · 只填空：t.existing 是写库前刚读的行快照（readMarketMetricsSnapshotFieldsForDate
    //       已扩展到 FULL_FIELDS 全集），非空字段绝不出现在 payload ⇒ merge-duplicates 不会覆盖（§11）；
    //     · 数据源仍是猫抓 daily_auc（yest_volume / change_pct 本来就是它的权威输出，
    //       与 9:25 morning 整行写入同源同口径，⛔ 不引入同花顺）；
    //     · 兼容：t.existing 缺失（旧调用方 / 测试直接手造 targets）⇒ 退回只补量比一列。
    const existing = t.existing || null;
    const row = {
      date: today,
      stock: t.name,
      scope: 'auction',
      updated_at: nowIso,
      updated_by: 'auto-fetch-worker',
    };
    // ★ [VOL-HEAL 2026-12-03] 量比有值才带（上游残响应时可能缺这列，⛔ 不写 undefined）
    if (gotRatio) row.auc_vol_ratio = m.auc_vol_ratio;
    // ⛔ 没有 existing（拿不到行内现状）⇒ 绝不敢写其它字段：只能补量比一列
    //    （merge-duplicates 是 SET col=EXCLUDED.col，盲写会把 worker 已写好的值抹掉，§11）。
    if (existing) {
      FULL_FIELDS.forEach(function (k) {
        if (k === 'auc_vol_ratio') return;               // 上面已处理
        // ★ [VOL-HEAL 2026-12-03] volume / yest_volume 的旧 0 视作空：
        //   12-02 就是「有行、有量比、竞价量留空/0」的残状态，必须允许用本次真值覆盖 0。
        const zeroable = (k === 'volume' || k === 'yest_volume');
        if (zeroable) {
          if (!isZeroish(existing[k])) return;           // 已有 >0 真值 ⇒ 绝不覆盖（§11）
        } else if (hasValue(existing[k])) return;        // 其它字段：已有值 ⇒ 绝不覆盖（§11）
        if (!hasValue(m[k])) return;                     // 猫抓没给值 ⇒ 不写空
        if (zeroable && isZeroish(m[k])) return;         // 猫抓还是 0 ⇒ 不拿 0 覆盖（假 0 守卫）
        row[k] = m[k];
      });
    }
    rows.push(row);
  });
  return rows;
}

/**
 * ★★★ [RANGE-BONUS-CANDIDATES 2026-12-08 用户报障「7 只股票没有竞价量比」] 补位票候选。
 *
 * 🔴 事故原型（2026-12-08，逐环取证）：
 *   ① 9:25 `daily_auc` 连续两次超时（12s + 8s）⇒ 当日 `market_metrics` **0 行**；
 *   ② 9:26 补抓的候选集 = 「883410 名单 + auction_watchlist + 当日已有 metrics 行」，
 *      而 **20/30 日补位票按设计不写 watchlist**（见 morning-workflow#mergeRankedStocksIntoConstituents）
 *      且当时没有 metrics 行 ⇒ 整批不可见 ⇒ 只补了 883410 的 52 只；
 *   ③ 9:27 snapshot 候选集同形 ⇒ 0 次请求；
 *   ④ 09:28 浏览器 `ths-patch` 用同花顺给这 7 只建行（竞价量/昨量/涨幅），
 *      而红线「同花顺永不许补竞价量比」⇒ 7 只竞价量比全天为空（16:00 收盘也不补量比）。
 *   实测名单：北特科技 603009 / 华懋科技 603306 / 华正新材 603186 / 汉鑫科技 920092 /
 *            神州数码 000034 / 金沃股份 300984 / 飞亚达 000026（12-07 它们都有量比，说明是「本该有」）。
 *
 * 为什么读【前一交易日】的榜：9:26 时今天的榜还没算出来（当天榜要收盘后才完整，r20-prefill 也晚于本函数），
 *   这与 9:25 并名单的口径**完全一致**（同一份榜、同一个 N，见 morning-workflow 的两个常量）。
 *
 * 成本：**0 猫抓额度**（候选并进同一次 daily_auc 请求，额度按请求次数算、不按股票数算），
 *   只多 3~4 次 Supabase REST 读（前一交易日 1 次 + 两张榜各 1 次 + 按名补 code 1~2 次）。
 * §10：读榜/补 code 失败一律降级为「不加候选」并留痕，⛔ 不许把「读失败」伪装成「没有补位票」。
 *
 * @returns {Promise<Array<{name:string, code:string}>>} 只返回带 6 位 code 的票（⛔ 不猜代码）
 */
async function readRangeBonusCandidates(env, today, logs) {
  const out = [];
  let prevDate = '';
  try {
    const prev = await readPreviousAuctionWatchlist(env, today);
    prevDate = (prev && prev.date) ? String(prev.date).slice(0, 10) : '';
  } catch (e) {
    logs.push('[ladder26] ⚠️ 读取前一交易日失败（本次不加 20/30 日补位票候选）: ' + ((e && e.message) || e));
    return out;
  }
  if (!prevDate) {
    logs.push('[ladder26] ⚠️ 库里找不到前一交易日名单 ⇒ 本次不加 20/30 日补位票候选');
    return out;
  }
  const names = [];
  const collect = function (rows) {
    (rows || []).forEach(function (r) {
      const n = r && r.name ? String(r.name).trim() : '';
      if (n) names.push(n);
    });
  };
  // 两张榜互不依赖 ⇒ 并行读；任一张失败只少那一张的候选（不连坐）
  const [r20, r30] = await Promise.all([
    readRange20TopForDate(env, prevDate, RANGE20_FETCH_TOP_N).then(
      function (v) { return { ok: true, v: v }; },
      function (e) { return { ok: false, e: e }; }),
    readRange30TopForDate(env, prevDate, RANGE30_FETCH_TOP_N).then(
      function (v) { return { ok: true, v: v }; },
      function (e) { return { ok: false, e: e }; }),
  ]);
  if (!r20.ok) logs.push('[ladder26] ⚠️ 读取 ' + prevDate + ' 20 日涨幅榜失败（非致命）: ' + ((r20.e && r20.e.message) || r20.e));
  if (!r30.ok) logs.push('[ladder26] ⚠️ 读取 ' + prevDate + ' 30 日涨幅榜失败（非致命）: ' + ((r30.e && r30.e.message) || r30.e));
  collect(r20.ok ? r20.v : []);
  collect(r30.ok ? r30.v : []);
  const uniq = Array.from(new Set(names));
  if (uniq.length === 0) return out;
  // 两张榜都没有 code 列 ⇒ 走 9:25 同一条两段补码链（stockcodemap → market_metrics 历史行）
  let codeMap = {};
  try {
    codeMap = (await readStockCodeMapByNames(env, uniq)) || {};
  } catch (e) {
    codeMap = {};
  }
  const missed = uniq.filter(function (n) { return !/^\d{6}$/.test(String(codeMap[n] || '').trim()); });
  if (missed.length > 0) {
    try {
      const more = (await readCodesFromMetricsByNames(env, missed)) || {};
      Object.keys(more).forEach(function (n) { if (!codeMap[n]) codeMap[n] = more[n]; });
    } catch (e) {
      // 兜底层失败只降级，不影响其余候选
    }
  }
  const noCode = [];
  uniq.forEach(function (n) {
    const c = String(codeMap[n] || '').trim();
    if (/^\d{6}$/.test(c)) out.push({ name: n, code: c });
    else noCode.push(n);
  });
  logs.push('[ladder26] 20/30 日补位票候选（基于 ' + prevDate + ' 完整榜）: ' + out.length + ' 只带 code' +
    (noCode.length > 0 ? '，' + noCode.length + ' 只查不到 code 已跳过（' + noCode.join('、') + '）' : ''));
  return out;
}

/**
 * 用猫抓 daily_auc 补「真实名单里的新票 / 缺量比的票」。
 * ⛔ 整个函数最多 1 次 numcat 请求；额度用尽直接优雅退出，不重试（§32）。
 *
 * ★★ [AUC-RATIO-0927 2026-11-12] 现在有【两个调用点】：
 *   ① 9:26 `runLadderRecheck` 的所有「数据可读」返回路径（走 finish()，ladder 可能是 null）；
 *   ② 9:27 `snapshot` 兜底（index.js，ladder 恒 null）——开盘前最后一个云端时点。
 *   两处都是【有缺口才发请求】：量比齐全 ⇒ 0 请求 0 额度；写入只带 auc_vol_ratio 一列（§11）。
 */
export async function fillAucFromNumcat(env, today, ladder, logs) {
  const out = { attempted: false, symbols: 0, written: 0, names: [], skipped: '', error: '' };
  let metricsRows;
  try {
    metricsRows = await readMarketMetricsSnapshotFieldsForDate(env, today);
  } catch (e) {
    out.error = '读取当日 market_metrics 失败 → 停止补抓（§10 不把读失败当空表）: ' + (e && e.message ? e.message : String(e));
    logs.push('[ladder26] ❌ ' + out.error);
    return out;
  }
  // ★★ [WL-CANDIDATES 2026-11-19] 把今日 auction_watchlist 正式成员也纳入候选（⛔ 失败不阻断）：
  //   修复「metrics 0 行 + ladder 残缺 ⇒ symbols=0 ⇒ 谎报量比齐全」的时序盲区（11-19 实测）。
  //   morning 整轮 403 / 超时失败时，metrics 一行都没有，但名单 9:25 已落库（含 code）——
  //   名单成员就是这趟该补的对象。读失败只降级为「metrics 候选」，与旧行为一致。
  let extraCandidates = [];
  try {
    const wl = await readAuctionWatchlistForDate(env, today);
    extraCandidates = (wl || []).filter(function (r) {
      return r && !r.obs_auto_added && /^\d{6}$/.test(String(r.code || '').trim());
    });
  } catch (e) {
    logs.push('[ladder26] ⚠️ 读取当日 auction_watchlist 失败（候选退化为仅 metrics 行）: ' +
      ((e && e.message) || String(e)));
  }
  // ★ [RANGE20-RATIO-HEAL 2026-11-11] 打开「当日已有行但缺量比」的补抓（含 20 日补位票）。
  //   仍严格只在有缺口时才发 1 次请求；9:25 全抓全时 0 请求、0 猫抓额度（§32）。
  // ★★ [RANGE-BONUS-CANDIDATES 2026-12-08] 再把「20/30 日补位票」本身并进候选：
  //   它们**连 metrics 行都没有**时（9:25 整轮失败），上面三条候选源全都看不见它们
  //   ⇒ 9:26/9:27 0 请求 ⇒ 只能等浏览器同花顺补行（量比按红线永远补不了）。
  //   候选多几张票 = 同一次请求，0 额外额度。
  const bonusCandidates = await readRangeBonusCandidates(env, today, logs);
  const allExtraCandidates = extraCandidates.concat(bonusCandidates);
  const targets = pickNumcatTargets(ladder, metricsRows, { includeAllRows: true, extraCandidates: allExtraCandidates });
  out.symbols = targets.symbols.length;
  if (targets.symbols.length === 0) {
    // ★ [WL-CANDIDATES 2026-11-19] 日志必须如实区分「真齐全」与「根本没候选」——
    //   11-19 的「量比齐全」就是一条掩盖了空转的假话（§10）。
    out.skipped = targets.checked > 0
      ? '当日 ' + targets.checked + ' 只候选「竞价量比 + 竞价量 + 昨日成交量」齐全 → 0 次猫抓请求'
      : '当日无带 6 位 code 的候选（metrics 行与正式名单均为空）→ 0 次猫抓请求';
    logs.push('[ladder26] ✅ ' + out.skipped);
    return out;
  }
  out.attempted = true;
  const ymd = String(today).replace(/-/g, '');
  let data;
  try {
    data = await numcatDailyAuc(env, targets.symbols.join(','), ymd, ymd, logs);
  } catch (e) {
    out.error = (e && e.message ? e.message : String(e));
    logs.push('[ladder26] ❌ 猫抓 daily_auc 补抓失败（本次不重试、不连坐名单写入）: ' + out.error);
    return out;
  }
  const fields = (data && data.fields) || [];
  const items = (data && data.items) || [];
  if (fields.indexOf('symbol') < 0 || fields.indexOf('auc_vol_ratio') < 0 || items.length === 0) {
    out.skipped = '猫抓本次未返回 symbol/auc_vol_ratio（或 0 行）→ 不写任何行，量比留空待 16:30 云端回填';
    logs.push('[ladder26] ⚠️ ' + out.skipped);
    return out;
  }
  // ★ [RANGE20-RATIO-HEAL 2026-11-11] 解析白名单要覆盖「补抓目标」而不只是 ladder：
  //   `parseNumcatToMetrics` 用 codeToName 把猫抓 code 映射回库里的股票名， ladder 为 null
  //   （9:25 名单已足、只补缺量比票）时不能传 null（会 .forEach 崩），也不能只靠猫抓返回的
  //   name 兜底（别名/简繁不一致 ⇒ buildAucMetricsWriteRows 按库名匹配不上 ⇒ 白补一趟）。
  const allowList = (ladder || []).concat(targets.fullRows || [], targets.ratioOnly || [])
    .map(function (t) { return { name: t.name, code: t.code }; });
  const parsed = parseNumcatToMetrics(items, fields, allowList, logs, today);
  const rows = buildAucMetricsWriteRows(parsed.metricsByDate[today] || [], today, new Date().toISOString(), targets);
  if (rows.length === 0) {
    out.skipped = '猫抓返回 ' + items.length + ' 行但无一行可写（名单/字段不匹配）→ 留空不猜';
    logs.push('[ladder26] ⚠️ ' + out.skipped);
    return out;
  }
  try {
    await upsertMarketMetrics(env, rows);   // 内部按「键集签名」分桶，⛔ 不会 PGRST102
  } catch (e) {
    out.error = 'market_metrics 写入失败: ' + (e && e.message ? e.message : String(e));
    logs.push('[ladder26] ❌ ' + out.error);
    return out;
  }
  out.written = rows.length;
  // ★★ [LADDER26-TIMING 2026-11-12] 记下「这次到底补了哪几只」。
  //   用户报障是「青岛食品没量比，同是补位标签的海洋王却有」⇒ 只有条数不足以核对，
  //   必须能一眼看到补写名单里有没有那只票。纯记录，⛔ 不影响写入行为。
  out.names = rows.map(function (r) { return r.stock; }).filter(Boolean);
  logs.push('[ladder26] ✅ 猫抓 daily_auc 1 次请求 → 写入 market_metrics ' + rows.length +
    ' 行（新票整行 / 已有票只补 auc_vol_ratio，来源=猫抓竞价时间段）' +
    (out.names.length ? '：' + out.names.slice(0, 15).join(',') + (out.names.length > 15 ? ' …共 ' + out.names.length + ' 只' : '') : ''));
  return out;
}

/**
 * 9:26 云端二次确认主入口。
 * @returns {Promise<{ok:boolean,today:string,skipped:boolean,recovered:boolean,written:number,fallbackCleared:number,ladderCount:number|null,auc:object,logs:string[]}>}
 */
export async function runLadderRecheck(env, opts) {
  const o = opts || {};
  const logs = o.logs || [];
  const today = o.today || beijingToday();
  const nowIso = new Date().toISOString();
  const out = {
    ok: false, today: today, skipped: false, recovered: false,
    written: 0, fallbackCleared: 0, ladderCount: null,
    auc: { attempted: false, symbols: 0, written: 0, skipped: '', error: '' },
    logs: logs,
  };

  // ★★ [RANGE20-RATIO-HEAL 2026-11-11] 「名单二次确认」和「竞价量比补缺」是两件事。
  //   旧实现只在 ⑥（名单恢复成功路径）末尾补量比，而【9:25 名单足量】时 ① 就直接 return
  //   ⇒ 20 日涨幅补位票 / stockcodemap 缺票 即便当天已有 market_metrics 行、只是缺
  //     `auc_vol_ratio`，也永远补不到。11-11「青岛食品」就是这么丢的：9:25 名单 77 行足量
  //     ⇒ 9:26 走 skipped 分支、0 次猫抓请求，全天量比为空（海洋王因 9:25 就在名单里有 1.94）。
  //   ⇒ 统一收敛到 finish()：所有「数据可读」的返回路径都补一次，整轮最多 1 次猫抓，
  //     且仅在确有缺口时发请求（9:25 全抓全时 0 请求、0 额度，§32）。
  //   ⚠️ ladderForAuc：名单恢复成功时传真实 883410 名单（保留原有「新进成分股整行补写」）；
  //     否则传 null ⇒ pickNumcatTargets 只靠 includeAllRows 覆盖「当日已有行但缺量比」的票。
  let ladderForAuc = null;
  const finish = async function () {
    if (out.auc.attempted || out.auc.skipped || out.auc.error) return out;
    out.auc = await fillAucFromNumcat(env, today, ladderForAuc, logs);
    return out;
  };

  // ① 当日名单现状。读取失败必须停（§10），绝不把它当「空名单」往下写。
  let todayRows;
  try {
    todayRows = await readAuctionWatchlistForDate(env, today);
  } catch (e) {
    logs.push('[ladder26] ❌ 读取当日 auction_watchlist 失败 → 停止: ' + (e && e.message ? e.message : String(e)));
    return out;
  }
  if (!needsLadderRecheck(todayRows, MIN_LADDER_ROWS)) {
    out.ok = true;
    out.skipped = true;
    logs.push('[ladder26] ✅ 9:25 已写入 ' + countRealLadderRows(todayRows) +
      ' 行真实 883410 名单（≥' + MIN_LADDER_ROWS + '）→ 不重查名单（0 上游请求）；' +
      '仅检查当日缺竞价量比的行（含 20 日补位票），无缺口则 0 猫抓额度');
    return finish();
  }

  const officialNames = new Set(todayRows.filter(r => !r.obs_auto_added).map(r => r.name));
  const inWin = isMorningWindow(beijingNow());
  logs.push('[ladder26] 当日真实名单 ' + countRealLadderRows(todayRows) + ' 行（<' + MIN_LADDER_ROWS +
    '）⇒ 重查 883410；9:25 窗口=' + inWin);

  // ② 再问一次真实名单源（fetchLadderConstituents 自带 4 次 / 12s 预算，不会顶穿 9:26）
  let ladder = null;
  try {
    const raw = await fetchLadderConstituents(env);
    if (Array.isArray(raw) && raw.length >= MIN_LADDER_ROWS) {
      ladder = raw;
      ladderForAuc = raw;
      out.recovered = true;
      out.ladderCount = raw.length;
      logs.push('[ladder26] ✅ 883410 恢复，拿到 ' + raw.length + ' 只');
    } else {
      logs.push('[ladder26] ⚠️ 883410 只返回 ' + (Array.isArray(raw) ? raw.length : 0) +
        ' 只（<' + MIN_LADDER_ROWS + '）→ 视为残缺，不写正式名单');
    }
  } catch (e) {
    logs.push('[ladder26] ⚠️ 883410 仍不可用: ' + (e && e.message ? e.message : String(e)));
  }

  // ③ 名单源仍挂 ⇒ 一行都不写（⛔ 不再写前一日兜底名单）。
  //    当日已有正式成员则原样保留；没有就保持空名单 + ladderDegraded=true（前端显示 `--`）。
  //    龙头组 / 观察组 / 20日补 / 30日补 的行情补抓仍然继续（见 finish）。
  if (!ladder) {
    if (officialNames.size > 0) {
      logs.push('[ladder26] 名单源未恢复，但当日已有 ' + officialNames.size +
        ' 行正式成员 ⇒ 保留现状，⛔ 不覆盖、不删除');
      out.ok = true;
    } else {
      logs.push('[ladder26] ⛔ 名单源未恢复且当日名单为空 → 不写任何名单行（不写兜底；' +
        '第一页源条数显示 `--`，上游恢复后手动 /fetch?point=ladder 补真实名单）');
    }
    return finish();
  }

  // ④ 写真实名单。非 9:25 窗口且当日已有正式成员 ⇒ 名单锁定，只更新已存在的行。
  let rows = buildLadderWatchlistRows(ladder, today, nowIso, 'worker');
  if (!inWin && officialNames.size > 0) {
    const before = rows.length;
    rows = rows.filter(r => officialNames.has(r.stock));
    logs.push('[ladder26] 非 9:25 窗口：名单锁定，只更新已存在的 ' + rows.length +
      ' 行，跳过 ' + (before - rows.length) + ' 只新成分股');
  }
  if (rows.length === 0) {
    logs.push('[ladder26] 名单锁定后无行可写 → 不写');
    return finish();
  }
  try {
    await upsertAuctionWatchlist(env, rows);
    out.written = rows.length;
    out.ok = true;
    logs.push('[ladder26] ✅ auction_watchlist 写入真实 883410 名单 ' + rows.length + ' 行');
  } catch (e) {
    logs.push('[ladder26] ❌ 真实名单写入失败 → 停止（⛔ 不清兜底、不补行情）: ' +
      (e && e.message ? e.message : String(e)));
    return out;
  }

  // ⑤ 清掉 9:25 写入的兜底行：必须「写入成功 + 重读复核达标」后才允许删（§11）
  let after;
  try {
    after = await readAuctionWatchlistForDate(env, today);
  } catch (e) {
    logs.push('[ladder26] ⚠️ 写入后重读失败 → 不删除任何兜底行: ' + (e && e.message ? e.message : String(e)));
    after = [];
  }
  if (countRealLadderRows(after) >= MIN_LADDER_ROWS) {
    try {
      const deleted = await deleteLadderFallbackRows(env, today);
      out.fallbackCleared = deleted;
      logs.push('[ladder26] ✅ 清理历史遗留的 source=worker-fallback 行 ' + deleted + ' 行（带结果确认）');
      // [CLOUD-0927-HEAL 2026-11-11] readAuctionWatchlistForDate 现在读失败会抛错（§10）。
      //   删除后的复核必须单独接住，否则「复核读失败」会被下面那条 catch 误报成「清理兜底行失败」。
      try {
        const verify = await readAuctionWatchlistForDate(env, today);
        if (countRealLadderRows(verify) < MIN_LADDER_ROWS) {
          logs.push('[ladder26] ❌ 删除后复核：真实名单不足 ' + MIN_LADDER_ROWS + ' 行 → 报警，请人工检查');
          out.ok = false;
        }
      } catch (ve) {
        logs.push('[ladder26] ⚠️ 删除后复核读取失败（删除动作已成功，结果未确认）: ' +
          ((ve && ve.message) || String(ve)));
      }
    } catch (e) {
      logs.push('[ladder26] ⚠️ 清理兜底行失败（不影响刚写入的真实名单）: ' +
        (e && e.message ? e.message : String(e)));
    }
  } else {
    logs.push('[ladder26] ⚠️ 写入后复核未达标 → ⛔ 不删除任何兜底行（宁可多留几行，也不清空名单）');
  }

  // ⑥ 猫抓补新进票 / 缺量比票。失败只记日志，绝不影响已写好的真实名单。
  //    [RANGE20-RATIO-HEAL] 统一走 finish()：ladderForAuc 带真实名单 ⇒ 既补新进成分股整行，
  //    也靠 includeAllRows 补「当日已有行但缺 auc_vol_ratio」的 20 日补位票。
  return finish();
}
