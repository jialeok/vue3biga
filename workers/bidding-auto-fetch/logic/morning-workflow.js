// morning-workflow.js — 早盘竞价抓取主流程（runMorning 拆分为若干子函数）
import { beijingNow, beijingToday, compactToDateStr } from '../../_shared-source/date-utils.js';
// [TRADING-DAY 2026-09-29] 交易日判定不再各写各的：统一走 _shared-source/trading-day.js。
//   它把「用户在前端顶栏标的假期（Supabase 覆盖表）」放在最高优先级，其次才周末 / fuyao 日历 / 硬编码表。
import { resolveIsTradingDay } from '../../_shared-source/trading-day.js';
import { CONFIG } from '../config.js';
import { fetchLadderConstituents, fuyaoCalendarTradingDays } from '../data/fuyao-api.js';
// [KEY-FALLBACK 2026-09-28] configuredKeys/maskKey 只用于把「key 候选链」回显到日志：
//   小号 Secret 没配时兜底会静默失效，必须在日志里一眼看见（§10 禁止静默失败）。
import { numcatDailyAuc, numcatDaily, configuredKeys, maskKey } from '../data/numcat-api.js';
import { upsertAuctionWatchlist, upsertMarketMetrics, upsertStockRangePct, readAuctionWatchlistForDate, readAuctionTagsForDate, readDragonLeadersForDate, readRange20TopForDate, readRange30TopForDate, readStockCodeMap, readStockCodeMapByNames, readCodesFromMetricsByNames, readMarketMetricsSnapshotFieldsForDate } from '../data/supabase-write.js';
import { getRecentTradingDays } from './holiday-check.js';
// [EXTRAS-PATCH 2026-09-11] 竞价四要素补漏。早盘放在【最后】跑一次（不阻塞 P0/P1/P2）：
// 猫抓当日行给不给四要素由接口决定（09-11 那天没给，11-05 那天 58/58 全给）——
// P0 写入时已按当次响应如实落库，所以这里通常零请求返回；
// 真正的兜底是 16:00 close 与次日窗口重刷。
import { runAuctionExtrasPatch, runTodaySnapshotPatch } from './extras-workflow.js';
// [R30-MORNING 2026-12-21] 当天名单/行情落库后立即补 30 日，不能把 09:26 的完整性交给下一条 cron。
import { runRange30OpenFill } from './range30-fill.js';
// [LADDER-FALLBACK 2026-11-06] 883410 名单源失败 ⇒ 常规组一只票都没有（P0）。
//   降级不再「干脆不写名单」，改为末尾自愈：重试拿真实名单 / 仍失败写前一日正式成员兜底。
import { healLadderWatchlist } from './ladder-heal.js';
// [PLAN-A 2026-09-10] 区间涨幅口径复用前端同一份纯函数（单一真相 §6）：
// 窗口天数 / 复利累乘 / T 腿竞价占位判定 全部只此一份，前后端不会算出两个结果。
// ⚠️ 跨目录引用会让 workers/_bundle.mjs 把该文件一并打进单文件产物（Cloudflare 复制粘贴部署），
//    因此 src/logic/auction/range-window.js 必须保持「零 import 的纯函数」，不得引入 Vue / DOM 依赖。
import { RANGE_WINDOW_DAYS, parsePct, buildRangeRows, isAuctionLegActive, RANGE20_MIN_TARGETS } from '../../../src/logic/auction/range-window.js';
// [AUC-SANE 2026-10-12 用户口径] 竞价涨幅【物理越界】闸门 —— 唯一实现在 limit-up.js（§6），
//   前端 isAuctionYiZi 用的是同一份判据。本文件只负责「写入前丢了它」。
//   为什么必须放在 worker（用户原话：「直接改上游自动获取数据那里…彻底从根源解决掉」）：
//     numcat 偶尔把「昨收」取错一个交易日 ⇒ 竞价涨幅被整体放大（时代万恒 真值 +6.12% 被写成 +16.74%）
//     ⇒ 前端按「≥ 涨停幅度即一字」判成【竞价一字·买不进】⇒ 真龙一被跳过、龙二顶替。
//   闸门只管一件事：**物理不可能的值绝不落库**（丢弃 + 告警），值本身不猜（§10）。
import { isAucPctOutOfRange, getLimitUpPct } from '../../../src/logic/auction/limit-up.js';

/** 与 range-window.RANGE_WINDOW_DAYS 同源；显式断言避免有人改动窗口天数后 worker 静默失配 */
const RANGE_DAYS = RANGE_WINDOW_DAYS;

// ============================================================================
// [LATENCY 2026-09-11] 9:25 必须「尽早落库」，不是「最终一致」
// ----------------------------------------------------------------------------
// 用户操作节奏要求：9:26 之前必须能在看板上看到当天的竞价数据，晚一分钟就乱了。
// 但实测 market_metrics 的 created_at（= 当天首批行的落库时刻，北京时间）在持续退化：
//     2026-09-09 → 09:25:19   ✅
//     2026-09-10 → 09:26:18   ⚠️
//     2026-09-11 → 09:29:56   ❌（第二批甚至到 09:30:03）
// 本地逐段实测（.tmpdiag/probe_morning_latency.mjs，只读）显示旧链路是【纯串行】的：
//   步骤1  成分股 2.8s → 代码表 1.2s → 交易日历 1.4s → 前日名单 0.5s → 代码表 1.2s
//          → 今日名单 0.5s → 代码表 1.2s → 交易日历 1.4s → 前日标签 0.8s → 写名单 0.6s ≈ 11.6s
//          （其中交易日历接口实测返回空、每次都要回退本地日历，白耗 1.4s × 4 次）
//   步骤3  交易日历 1.4s → numcat daily_auc 2.0s →【今天缺失时 sleep 20s + 40s = 60s】
//   步骤5  交易日历 1.4s → numcat daily 1.2s
//   步骤6  market_metrics 按「日期 × 字段形状桶」串行 upsert，实测单次 ≈7s，十几批就是 1~2 分钟
// 结论：慢的不是某一个接口，而是「串行 + 重复请求 + 无关步骤挡在 P0 前面」。
//
// 改造原则：**今天的数据（名单 + 竞价指标）是 P0，必须在最早的时间点写下去**；
//           历史日 change_pct、10 日区间涨幅是 P1/P2，允许晚几十秒，绝不能挡在 P0 前面。
// ============================================================================

/** 今天数据缺失时的重试等待（秒）。原 [20, 40] 最坏 60s —— 单这一项就能把落库推到 09:26 之后。
 *  猫抓 daily_auc 当日数据实测 9:25:10 前后就绪，25 秒窗口足够，且保证最后一次请求
 *  不晚于 09:25:30 发出，给写入留出时间。
 *
 *  ★★ [QUOTA-RETRY-CUT 2026-12-03 用户报障「早上额度就被用完」] [5, 8, 12] → [5, 12] ★★
 *
 *  为什么砍掉一次：**每一次重试 = 再向上游发一次请求 = 再扣 1 次额度**，而猫抓免费额度
 *  **每天只有 10 次**。本函数在「今天这一行没拿到」时会整轮重抓，原配置 1 次主抓 + 3 次重抓
 *  = 单是这个环节就能吃掉 4/10 —— 加上 9:25 还有一条 numcatDaily('daily')（十日涨幅腿）、
 *  16:00 收盘腿、16:03 记忘腿、15:05 range20 补腿，10 次根本不够分。
 *
 *  为什么砍到 2 次不担心丢数据：本文件 780 行的取证已经写明 ——
 *  猫抓对【当日】这一行「可能给、也可能不给」（9-11 那天 0/67，11-05 那天 58/58），
 *  对「就是不给」的那天，多试第 3 次和第 2 次的结果一样是拿不到，纯粹白烧 1 次额度。
 *  而真的只是上游慢了几秒的情况，[5, 12]（累计 17s，末次 09:25:17）仍然覆盖得住。
 *
 *  ⚠️ 不要改成 [5]（只 1 次）：第一次 5s 太紧，上游 9:25:10 才就绪时容易误判成「今天没有」，
 *     那会导致当天 market_metrics 一行都不写（比多烧 1 次额度严重得多）。
 *  ⚠️ 撞 403 时循环里有 break，不会因为次数变少而少退让 —— 那条短路逻辑原样保留。 */
const TODAY_RETRY_DELAYS_SEC = [5, 12];

// ============================================================================
// [LATENCY 2026-09-30] P0 硬截止 —— 「等到什么时候就必须收手」
// ----------------------------------------------------------------------------
// 事故：2026-09-30 早盘竞价看板 9:26 打开时当天数据全空，9:30 才出现。
// 取证（Supabase 落库时间戳，北京时间）：
//     · auction_watchlist 当日 39 行 created_at = 09:29:44.090（== 本轮 nowIso，即 P0-① 结束）
//     · market_metrics  当日 60 行 created_at = 09:29:46.022（== P0-③ 落库）
//   ⇒ cron 09:25:00 → P0-① 结束共 **284 秒**；而 P0-②③/P1/P2 的全部写库只用了 **2.08 秒**。
//   慢的不是计算，是 P0-① 里的上游请求挂起（两个 fuyao 调用原本没有超时，见 fuyao-api.js）。
//
// 同类顶穿并非孤例（market_metrics 当天首行落库时刻）：
//   9/10 09:26:18 ｜ 9/11 09:29:56 ｜ 9/17 09:26:08 ｜ 9/28 09:30:24 ｜ 9/30 09:29:46
//
// 结构性根因：整条链路**没有截止时间** —— 任何一步（含重试退避）都可以无限往后推。
// 因此这里给 P0（今天的数据）一个绝对上限：到点就用手上已有的数据落库，
// 宁可少等一轮重试，也不许看板空白到 9:30。
//
// 预算（09:25:00 触发）：checkTradingDay + P0-① 约 ≤21s，P0-② 受此截止约束，P0-③ ≤2s
//   ⇒ 最坏 09:25:45 前落库，给 9:26 留足余量。
// ============================================================================
const P0_DEADLINE_BJ_SEC = 9 * 3600 + 25 * 60 + 45;   // 09:25:45
const P0_DEADLINE_LABEL = '09:25:45';
/** 当前北京时间的「当日秒数」（0~86399）。beijingNow() 已做 +8h 位移，故取 UTC 分量 */
function bjSecondsOfDay() {
  const d = beijingNow();
  return d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds();
}
/** 距离 P0 截止还剩多少毫秒（负数 = 已超时） */
function p0DeadlineLeftMs() {
  return (P0_DEADLINE_BJ_SEC - bjSecondsOfDay()) * 1000;
}
/** 北京时钟 HH:MM:SS，仅用于把埋点写得可读（落库日志里不必再自己换算 UTC） */
function bjClock() {
  const d = beijingNow();
  return String(d.getUTCHours()).padStart(2, '0') + ':' +
    String(d.getUTCMinutes()).padStart(2, '0') + ':' +
    String(d.getUTCSeconds()).padStart(2, '0');
}

// ---------------------------------------------------------------------------
// 单次 runMorning 内的轻量 memo：消除「同一份数据被串行请求 3~4 次」
// ---------------------------------------------------------------------------
function createRunCache() {
  return { _tdAll: null, _tdPending: null, _fuyaoDates: null };
}

/** 取截止 today（含）最近 n 个交易日。整轮只发一次交易日历请求（失败抛错时返回 []） */
async function recentTradingDays(cache, env, today, n) {
  if (!cache._tdPending) {
    cache._tdPending = (async function () {
      // [LATENCY 2026-09-30] checkTradingDay 已经取过一次 fuyao 日历 → 直接复用，
      //   不再重复请求（§32 禁止无意义请求；也把 P0-① 的最坏耗时砍掉一轮 5s）。
      //   ⚠️ 只在「确实拿到过日历」时复用；拿不到仍然回退 getRecentTradingDays 的本地推算。
      if (cache._fuyaoDates && cache._fuyaoDates.length > 0) {
        const upToToday = cache._fuyaoDates.filter(function (d) { return d <= today; });
        if (upToToday.length > 0) return upToToday;
      }
      return await getRecentTradingDays(env, today, RANGE_DAYS);
    })().catch(function (e) {
      console.warn('[MORNING] getRecentTradingDays 失败:', e && e.message);
      return [];
    });
  }
  const all = await cache._tdPending;
  if (!all || all.length === 0) return [];
  return n >= all.length ? all.slice() : all.slice(-n);
}

function settled(p) {
  return p.then(function (v) { return { ok: true, v: v }; }, function (e) { return { ok: false, e: e }; });
}

// ---------------------------------------------------------------------------
// [2026-09-11] 「竞价四要素」= 未匹配量 / 抢筹幅度 / 竞价量比 / 真换手率
//   这四个是趋势图右侧展示的核心指标，也是「量比抢筹高光」的判据。
//
//   🔴 [EXTRAS-TRUTH 2026-11-05] 下面这条老结论已作废，别再照它推：
//      「猫抓 daily_auc 对当日这一行不返回这四个字段」 —— **不成立**。
//      2026-11-05 生产实测：`numcat 返回 fields=[..., "auc_vol_ratio","auc_turnover"] items=290 行`，
//      9:25 写入的 58 只 **58/58 全部带 auc_vol_ratio**。
//      2026-09-11 当时观测到的 0/67 是**那天的接口响应就没带这些字段**（`hasFields=false`），
//      属于接口侧当时的行为，不能推广成「猫抓对当日永远不给」。
//
//   ⚠️ 但有一条**永远成立**的约束，改代码时别推翻它：
//      ⛔ 不许把「四要素是否就绪」当成 9:25 的**阻塞条件**。
//         行为不可控（接口可能某天就不给），而等它必然顶穿 9:26 硬指标；
//         判据只能是「今天这个日期出现没」。见 fetchNumcatWithRetry 里那段注释。
//   ✅ 正确做法就是现在的写法：**有就写、没有就空着**。
//      写入路径直接用 `fields.indexOf('auc_vol_ratio')`（见下方 metric 组装），
//      与 todayAuctionExtras 的统计结果**无耦合**；后者只用于打日志和回报，从不参与拦截。
// ---------------------------------------------------------------------------
const AUCTION_EXTRA_FIELDS = ['um_vol', 'open_bid_pct', 'auc_vol_ratio', 'auc_turnover'];

/**
 * 判断某批 daily_auc 响应里「今天」的行是否已带竞价四要素。
 * @returns {{ok:boolean, hasFields:boolean, filled:number, total:number}}
 *   ok        = 今天至少有行，且至少 60% 的行带上了四要素（剩余少数可能是停牌/无竞价）
 *   hasFields = numcat 本次响应里是否存在这四个字段（false 说明接口层就没给）
 */
function todayAuctionExtras(rows, flds, today) {
  const list = rows || [];
  const fs = flds || [];
  const dateI = fs.indexOf('tradedate');
  const idxs = AUCTION_EXTRA_FIELDS.map(f => fs.indexOf(f));
  const hasFields = idxs.some(i => i >= 0);
  const out = { ok: false, hasFields: hasFields, filled: 0, total: 0 };
  if (dateI < 0) return out;
  list.forEach(row => {
    if (compactToDateStr(String(row[dateI] || '').trim()) !== today) return;
    out.total++;
    const filled = idxs.some(i => i >= 0 && row[i] !== null && row[i] !== undefined && String(row[i]).trim() !== '');
    if (filled) out.filled++;
  });
  // 门槛 60%：允许少量停牌 / 无竞价成交的票天然为空，但绝不允许「整批为空」被当成正常
  out.ok = out.total > 0 && hasFields && (out.filled / out.total) >= 0.6;
  return out;
}

// 1. 检查是否交易日
// [TRADING-DAY 2026-09-29] 原实现是 `isWeekend(today) || !localIsTradingDay(today)` —— 只看
//   workers/_shared-source/holidays.js 的硬编码表，连 fuyao 都不看。三个已发生的后果：
//     ① 用户在前端顶栏标红的假期（只存在浏览器 localStorage）对 worker 【零影响】；
//     ② 硬编码表漏了 9/25（中秋）→ 把休市日当交易日跑整轮，写出脏名单并把 9/25 算进
//        「最近交易日」窗口 → 9/28 的 prevDay 错位；
//     ③ 硬编码表多了 10/08 → 开市日被判「非交易日」→ 早盘 + 收盘两轮【整轮 skip】，
//        当天四个趋势图与十日涨幅全空。
//   现在改为三源合并（用户覆盖表 > 周末 > fuyao 日历 > 硬编码表），语义见 trading-day.js 文件头。
// [LATENCY 2026-09-30] 多接一个 cache 参数：把这里取到的 fuyao 日历顺手存进本轮 memo，
//   P0-① 的 recentTradingDays 直接复用，省掉一次上游请求（也少一次可能挂起的机会）。
async function checkTradingDay(env, today, cache, logs) {
  let fuyaoDates = null;
  try {
    fuyaoDates = await fuyaoCalendarTradingDays(env);
    if (cache && fuyaoDates && fuyaoDates.length > 0) cache._fuyaoDates = fuyaoDates;
  } catch (e) {
    // §10：拿不到日历 ≠ 今天不是交易日 —— 该层弃权，继续用「用户设置 / 硬编码表」判。
    logs.push('⚠️ fuyao 交易日历不可用（该层弃权，改用用户设置 / 硬编码表判定）: ' + (e && e.message));
  }
  const ok = await resolveIsTradingDay(
    env,
    CONFIG.SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY,
    today,
    fuyaoDates,
    logs
  );
  if (!ok) {
    logs.push('非交易日，跳过');
    return { ok: true, today, skipped: true, reason: '非交易日', logs };
  }
  return null;
}

/**
 * [RANGE20-FETCH 2026-11-05 用户口径] 「20日涨幅补位票」并入 9:25 抓取名单的只数。
 *
 * 用户原话（本轮）：「我不是让你把 20 日补票放进 worker 吗？这样不是更方便，怎么又没有竞价量比了呢？
 *   也就是和那些最近多板源一起用猫抓数据接口一起获取，也是消耗一个额度。但前提是先要算出 20 日涨幅，
 *   算出排名后，统一获取就可以了。这是逻辑和常识啊」。
 *
 * ⇒ 完全成立：猫抓 `daily_auc` 一次请求一批 symbols，**额度按请求次数算、不按股票数算**，
 *   所以名单里多这 25 只 → 0 额外额度（只是同一次请求里多 25 个 symbol）。
 *
 * 取 25 只（不是 5 只）的理由 —— 前端三处用量的最大值是 10，再留余量吸收「昨日榜 → 今日榜」的换血：
 *   · 展示用前五       `RANGE20_LEADER_TOP_N = 5`   （20日涨幅 toggle / 补位区块 / 总龙一~五）
 *   · 宽口径前八       `RANGE20_LEADER_WIDE_N = 8`  （退潮买点候补）
 *   · 题材榜前十       `RANGE20_MAIN_TOP_N = 10`    （题材量比「候补」规则）
 *   · 前端自己的粗筛池 `RANGE20_LEADER_PRESELECT = 25` ← 本常量取同一个数，口径对齐
 *   实测（11-05 回放）：取前 5 只覆盖缺量比 3/28，前 20 覆盖 10/28，前 25 覆盖 13/28。
 *
 * ⚠️ 口径：用【前一交易日】完整榜（当天榜要等收盘后才算出来 —— 11-05 实测 79 行全部 16:38 写入，
 *    9:25 时一行都没有）。这天然自愈，但要接受一个【结构性一天延迟】：
 *    今天才涨进前 N 的票，今天 9:25 不可能预知，明天 9:25 才落在「昨日完整榜」里被抓到。
 *    11-05 回放里 28 只缺量比中有 10 只属于这种「今日新进榜」，任何「截至昨收」的排名都算不出来。
 */
// ★★ [RANGE-BONUS-CANDIDATES 2026-12-08] 这两个常量必须 export：9:26 `ladder-recheck.js`
//   要用【同一份榜、同一个 N】把补位票补进猫抓候选（§6 一处定义，两处消费）。
//   ⛔ 别在 ladder-recheck 里另写 25/50 —— 两处数字一旦漂移，就会出现「9:25 抓了、9:26 补不到」。
export const RANGE20_FETCH_TOP_N = 25;

/**
 * ★★ [R30-FETCH 2026-11-23 用户报障] 30 日涨幅榜并进 9:25 抓取名单的取数只数 ——
 *   `RANGE20_FETCH_TOP_N` 的对称常量（用户原话：「30日强势补位……获取数据的标准和20日强势补位一样」）。
 *
 * 🔴 为什么 30 日必须取 50，而 20 日只用 25（**实测数字，不是凭感觉**）：
 *   30 日涨幅是「期末收盘 ÷ 期初前收盘」的【一次性比值】，窗口每天滚动一天 —— 期初那天滚出窗口时，
 *   如果滚出的是一根大涨 / 大跌的日子，30 日涨幅会**整体跳一大截**，名次抖得远比 20 日（逐日复利、
 *   平滑）厉害。真实库实测（2026-11-20 的 30 日榜，502 行）：
 *     · 第 15 名 慈文传媒 33.45%（在 25 名以内 ⇒ 按 20 日的 25 这个数能覆盖）
 *     · 第 45 名 百洋股份  9.77% ← ⛔ 25 名覆盖不到
 *   而 11-23 用户截图里的「30日强势补位」第一名**正好就是百洋股份 +70.10%**
 *   （它 11-21 的 30 日值还是 −8.88%，一天之内因为期初日滚出而翻到 +70% ⇒ 名次从第 45 跳到补位第一）。
 *   ⇒ 取 25 等于「修了代码但修不好用户看到的那只票」。取 50（该日门槛 7.28%）才真正兜住这批票。
 *
 * ⛔ 成本仍然是 0：`fetchNumcatWithRetry` 把整个名单的 code 用逗号拼成**一次**请求
 *   （`numcatDailyAuc(env, symbols, ...)`，见该函数 `symbols = constituents.map(c => c.code).join(',')`），
 *   猫抓额度按【请求次数】算、不按 symbols 个数算 ⇒ 名单多 25 个 code 不多烧一次额度。
 */
export const RANGE30_FETCH_TOP_N = 50;

// 2. 获取最近多板成分股 + 写入 auction_watchlist
// [LATENCY 2026-09-11] 原来这一步是 9 次串行网络调用（≈11.6s），现改为 3 组并行（≈3s）：
//   组A：成分股 ∥ 代码表 ∥ 交易日历       ← 三者互不依赖
//   组B：前日名单 ∥ 今日名单 ∥ 前日标签 ∥ 前日龙头 ∥ 前日20日涨幅榜 ∥ 前日30日涨幅榜  ← 只依赖组A的交易日历
//   组C：仅对「仍缺 code 的名字」做一次按名精确补码（通常 0 次或 1 次小请求）

/**
 * ★★ [R30-FETCH 2026-11-23] 把「涨幅榜类」候选（20 日 / 30 日）并入 9:25 抓取名单 —— 唯一实现（§6）。
 *
 * 为什么需要一个共用函数：20 日与 30 日两张结果表**形状完全一样**
 *   （`stock_range20_pct` / `stock_range30_pct` 都只有 stock/pct/days/leg，没有 code 列），
 *   合并动作也完全一样（按名查 code、按 code 去重、查不到 code 的逐只留痕）。
 *   本轮事故正是「20 日加了、30 日没加」这个**类根因** ⇒ 抄成两份必然还会漏第二份。
 *
 * 【红线】
 *   · ⛔ 只并入 `constituents`（= market_metrics 抓取名单），⛔ 不写 `auction_watchlist`：
 *     补位票是视图注入壳行，写进名单会破坏「当日名单 = 9:25 快照」的锁定口径（§6）。
 *   · ⛔ 成本 = 0：猫抓 `daily_auc` 一次请求一批 symbols，额度按【请求次数】算、不按股票数算。
 *   · §10 查不到 code 的票【必须逐只打印】，⛔ 不许静默 return —— 青岛食品（11-11）就是这么
 *     全天无量比而无人知晓的（`[RANGE20-CODE-FALLBACK]`）。
 *
 * @param {Array<{name:string,code:string}>} constituents 当前抓取名单（不修改，返回新数组）
 * @param {Array<{name:string,pct:number,days:number,leg:string}>} ranked 榜单前 N（来自 supabase-write）
 * @param {Object<string,string>} codeMap 股票名 → code（已被组C 按名补码增强过）
 * @param {{label:string, prevDay:string, logs:string[]}} o label 是日志里的统一前缀
 *        （'20日涨幅补位' / '30日涨幅补位'），⛔ 别在调用处再拼一次
 * @returns {Array<{name:string,code:string}>} 合并后的名单（无新增时原样返回）
 */
export function mergeRankedStocksIntoConstituents(constituents, ranked, codeMap, o) {
  const list = Array.isArray(ranked) ? ranked : [];
  const logs = (o && o.logs) || [];
  const label = (o && o.label) || '涨幅补位';
  if (list.length === 0) return constituents;
  const existingNames = new Set(constituents.map(c => c.name));
  const existingCodes = new Set(constituents.map(c => c.code));
  const extra = [];
  const noCodeNames = [];
  list.forEach(function (r) {
    if (!r || !r.name || existingNames.has(r.name)) return;
    const code = codeMap[r.name] || '';
    if (!code) { noCodeNames.push(r.name); return; }          // §10 留痕，见函数头红线
    if (existingCodes.has(code)) return;
    existingNames.add(r.name);
    existingCodes.add(code);
    extra.push({ name: r.name, code: code });
  });
  if (extra.length > 0) {
    logs.push(label + '(基于 ' + o.prevDay + ' 完整榜, 前 ' + list.length + ' 名): ' +
      extra.length + ' 只，合并到抓取名单（不写 watchlist，0 猫抓额度）');
  } else {
    logs.push(label + ': 榜上前 ' + list.length + ' 名均已在抓取名单内');
  }
  if (noCodeNames.length > 0) {
    logs.push('⚠️ ' + label + '有 ' + noCodeNames.length + ' 只查不到 code ⇒ 未进 9:25 抓取名单' +
      '（当天竞价量比必然为空，需补 stockcodemap 或等 16:30 云端回填）: ' + noCodeNames.join('、'));
  }
  return extra.length > 0 ? constituents.concat(extra) : constituents;
}

async function fetchAndWriteWatchlist(env, today, cache, logs) {
  logs.push('步骤1：并行获取 成分股 / 代码表 / 交易日历...');
  const [ladderRes, codeMapRes, tdRes] = await Promise.all([
    settled(fetchLadderConstituents(env)),
    settled(readStockCodeMap(env)),
    settled(recentTradingDays(cache, env, today, 2))
  ]);

  // [DEGRADE 2026-09-15] 名单源（883410 成分股）失败【绝不】中断整轮早盘抓取。
  //
  //   事故（2026-09-15）：9:25 那一轮，本请求撞上 fuyao `429 Global request rate limit exceeded`，
  //   旧代码 `return { error }` → runMorning 直接返回 → auction_watchlist / market_metrics /
  //   stock_range_pct **一张表都没写** → 用户 9:25~9:39 看板「第一页全空、无法买卖操作」。
  //
  //   新行为：降级为「前一日名单 ∪ 打标签股票 ∪ 龙头名册」（三者都来自 Supabase，不依赖 fuyao）
  //   继续跑完 P0-②③ / P1 / P2，保证【当天的竞价数据仍能落库】——看板不空白是最高优先级。
  //   ⚠️ [LADDER-FALLBACK 2026-11-06] 降级时本步不写 auction_watchlist（不伪造残缺名册），
  //      但【整轮末尾必须补名单】：重试真实 883410，仍失败则写明确标注的前一日正式成员兜底。
  //      旧实现「降级就整轮不写名单」会让常规组全空，是最重要数据入口的 P0 事故。
  let ladderDegraded = false;
  const ladderConstituents = ladderRes.ok ? (ladderRes.v || []) : [];
  if (!ladderRes.ok) {
    ladderDegraded = true;
    // [RETRY-CLASSIFY 2026-11-06] 旧文案写死「（已重试）」是**假日志**：11-06 的
    //   `Data source unavailable` 被旧正则判成不可重试，第 1 次就 break，根本没重试过。
    //   现在是否重试由 data/fuyao-api.js#isRetriableFuyaoError 决定，那里会打印真实结论；
    //   这里只如实记「失败」，⛔ 不替上游声明做过没做过的事（§10 可观测性）。
    logs.push('⚠️ 883410 成分股获取失败: ' + ladderRes.e.message +
      ' → 【降级】改用「前一日名单 ∪ 打标签 ∪ 龙头名册」继续抓取，不中断整轮早盘流程');
  }
  logs.push('成分股数量: ' + ladderConstituents.length + (ladderDegraded ? '（⬇️ 降级模式：名单源不可用）' : ''));
  // [LADDER-SRC 2026-11-03 用户口径] 把「同花顺最近多板(883410) 源数据条数」抽成【结构化字段】带走。
  //   用户要拿它对齐炒股软件（原话：「这个才是重点……这个是源数据」）。
  //   ⚠️ 与下方 constituents.length 不是一回事：那个是「前一日名单 ∪ 打标签 ∪ 龙头名册」并进来的
  //      【抓取名单】，会比源数据多；源数据只有 ladderConstituents.length 这一个数。
  //   ⚠️ 降级运行（名单源不可用）时它是 0，但那个 0 的含义是「没抓到」⇒ 由 ladderDegraded 表达，
  //      前端看到 ladderDegraded=true 就显示 `--` 而不是「0 只」（§10 读失败≠空数据）。
  const ladderCount = ladderConstituents.length;

  const codeMap = (codeMapRes.ok && codeMapRes.v) || {};
  if (!codeMapRes.ok) logs.push('读取 stockcodemap 失败(非致命): ' + codeMapRes.e.message);
  const recentDays = (tdRes.ok && tdRes.v) || [];
  const prevDay = recentDays.length >= 2 ? recentDays[recentDays.length - 2] : null;

  // 组B：名单来源并行（原来串行 3 次 + 中间夹着 2 次重复的代码表读取）
  logs.push('步骤1b：并行读取 前日名单 / 今日名单 / 前日标签 / 前日龙头 / 20日涨幅榜 / 30日涨幅榜...');
  const [prevWlRes, todayWlRes, tagRes, dragonRes, range20Res, range30Res] = await Promise.all([
    settled(prevDay ? readAuctionWatchlistForDate(env, prevDay) : Promise.resolve([])),
    settled(readAuctionWatchlistForDate(env, today)),
    settled(prevDay ? readAuctionTagsForDate(env, prevDay) : Promise.resolve([])),
    // [DRAGON-GROUP 2026-09-14] 前一交易日评选出的龙头名册（供「龙头组数据完整获取」，需求 2）
    settled(prevDay ? readDragonLeadersForDate(env, prevDay) : Promise.resolve([])),
    // [RANGE20-FETCH 2026-11-05] 前一交易日的 20 日涨幅榜（供「20日补位组」数据完整获取）。
    //   放进组B 并行，是为了【不增加任何额外延迟】—— 它和上面 4 个读互不依赖。
    settled(prevDay ? readRange20TopForDate(env, prevDay, RANGE20_FETCH_TOP_N) : Promise.resolve([])),
    // ★★ [R30-FETCH 2026-11-23 用户报障] 前一交易日的 30 日涨幅榜（供「30日补位组」数据完整获取）。
    //   用户原话：「30日强势补位的票为什么没有显示完整数据……我之前要求它获取数据的标准和
    //   20日强势补位一样，20日的强势补位票是放到worker中的，和同花顺最近多板源股票一起获取数据」。
    //   ★ 审查结论：此前【完全没有这一路】—— 30 日榜从没进过 9:25 抓取名单，所以 30天补位票
    //     当天在 market_metrics 无行、量比（唯一来源=猫抓，§1）永远补不上。
    //   ⛔ 同样放进组B 并行：与上面 5 个读互不依赖，0 额外延迟、0 猫抓额度。
    settled(prevDay ? readRange30TopForDate(env, prevDay, RANGE30_FETCH_TOP_N) : Promise.resolve([]))
  ]);
  // 20日补位候选：只有名字+涨幅，code 由下方 codeMap / 按名补码 两路补（该表没有 code 列）
  const range20Stocks = (range20Res.ok && range20Res.v) || [];
  if (range20Res.e) logs.push('读取 20 日涨幅榜失败(非致命): ' + range20Res.e.message);
  // 30日补位候选：同上（只有名字+涨幅，code 由 codeMap / 按名补码补）
  const range30Stocks = (range30Res.ok && range30Res.v) || [];
  if (range30Res.e) logs.push('读取 30 日涨幅榜失败(非致命): ' + range30Res.e.message);

  // [CLOUD-0927-HEAL 2026-11-11 §10] 组B 六路并行读的诊断结果随返回值带出给 runMorning，
  //   让完整性汇总能看见「读失败」和「龙头名册为空」；⛔ 不在汇总处重复读、不引全局变量。
  //   （这几个 settled 结果是本函数局部变量，runMorning 作用域里拿不到，必须显式传出。）
  const groupBReadFailures = [prevWlRes, todayWlRes, tagRes, dragonRes, range20Res, range30Res]
    .filter(r => r && r.ok === false).length;
  const dragonRosterEmpty = !!(dragonRes && dragonRes.ok && Array.isArray(dragonRes.v) && dragonRes.v.length === 0);
  const groupBDiag = {
    groupBReadFailures: groupBReadFailures,
    dragonRosterEmpty: dragonRosterEmpty,
    prevDay: prevDay
  };

  let constituents = ladderConstituents;

  // [BUG-FIX] 合并前一日 auction_watchlist 表里的额外股票（打标签/观察组），
  // 确保 worker 也为它们抓取竞价数据，否则观察组股票早上没有数据
  if (prevWlRes.ok && prevWlRes.v && prevWlRes.v.length > 0) {
    const prevStocks = prevWlRes.v;
    const existingCodes = new Set(constituents.map(c => c.code));
    const extraStocks = prevStocks.filter(s => {
      const code = s.code || codeMap[s.name] || '';
      return code && !existingCodes.has(code);
    }).map(s => ({ name: s.name, code: s.code || codeMap[s.name] || '' }));
    if (extraStocks.length > 0) {
      logs.push('前一日额外股票(打标签/观察组): ' + extraStocks.length + ' 只，合并到抓取名单');
      constituents = constituents.concat(extraStocks);
    }
  } else if (prevWlRes.e) {
    logs.push('读取前一日 watchlist 失败(非致命): ' + prevWlRes.e.message);
  }

  // [BUG-FIX] 也读今日 auction_watchlist，合并用户在前端提前打开页面时已加入的股票
  const todayStocks = (todayWlRes.ok && todayWlRes.v) || [];
  if (todayWlRes.e) logs.push('读取今日 watchlist 失败(非致命): ' + todayWlRes.e.message);
  if (todayStocks.length > 0) {
    const existingCodes = new Set(constituents.map(c => c.code));
    const todayExtra = todayStocks.filter(s => {
      const code = s.code || codeMap[s.name] || '';
      return code && !existingCodes.has(code);
    }).map(s => ({ name: s.name, code: s.code || codeMap[s.name] || '' }));
    if (todayExtra.length > 0) {
      logs.push('今日 watchlist 额外股票(前端提前继承): ' + todayExtra.length + ' 只，合并到抓取名单');
      constituents = constituents.concat(todayExtra);
    }
  }

  // [FEAT 2026-09-08] 合并「上一交易日打过标签（买/卖/持有）」的股票到抓取名单。
  // 只并入 constituents（抓取名单），不写 auction_watchlist → 不破坏「当日名单 = 9:25 快照」的锁定口径（§6）。
  if (tagRes.ok && tagRes.v && tagRes.v.length > 0) {
    const existingNames = new Set(constituents.map(c => c.name));
    const existingCodes = new Set(constituents.map(c => c.code));
    const tagExtra = [];
    tagRes.v.forEach(function (t) {
      if (existingNames.has(t.name)) return;
      const code = codeMap[t.name] || '';
      if (!code || existingCodes.has(code)) return;
      existingNames.add(t.name);
      existingCodes.add(code);
      tagExtra.push({ name: t.name, code: code });
    });
    if (tagExtra.length > 0) {
      logs.push('前一日(' + prevDay + ')打标签股票(买/卖/持有): ' + tagExtra.length +
        ' 只，合并到抓取名单（不写 watchlist）');
      constituents = constituents.concat(tagExtra);
    }
  } else if (tagRes.e) {
    logs.push('读取前一日打标签股票失败(非致命): ' + tagRes.e.message);
  }

  // 组C：仍缺 code 的名字，按名精确补一次（全表读被 1000 行上限截断的兜底）
  // 注意：这里只补「名单里已经确定要抓」的名字，不补 watchlist 行本身的 code。
  const dragonStocks = (dragonRes.ok && dragonRes.v) || [];
  if (dragonRes.e) logs.push('读取前一交易日龙头名册失败(非致命): ' + dragonRes.e.message);
  const nameless = todayStocks.concat(prevWlRes.ok && prevWlRes.v ? prevWlRes.v : [])
    .concat(dragonStocks)
    // [RANGE20-FETCH 2026-11-05] 20日涨幅榜只有名字（表内无 code 列），且这些票
    //   **恰好最容易不在 stockcodemap 里**（它们多半不在 883410 成分股内）。
    //   不放进这里按名补码 ⇒ 下方 `if (!code) return` 会把它们整批丢掉，等于没做。
    .concat(range20Stocks)
    // ★ [R30-FETCH 2026-11-23] 30 日榜同理：该表也没有 code 列，且「30天补位票」同样大概率
    //   不在 stockcodemap（多半不在 883410 成分股内）⇒ 不一起按名补码就会被 `if (!code)` 整批丢掉。
    .concat(range30Stocks)
    .map(s => s.name)
    .filter(n => n && !codeMap[n]);
  if (nameless.length > 0) {
    const uniqNames = Array.from(new Set(nameless));
    // ★★ [RANGE20-CODE-FALLBACK 2026-11-11] 两路补码【并行】，0 额外串行延迟、0 猫抓额度。
    //   stockcodemap 是权威代码表，但它**会整只票缺行**（11-11 实测「青岛食品」「奥飞娱乐」
    //   不在表里）；market_metrics 自带 code 列且这些票都在历史 9:25 名单里出现过。
    //   ⇒ 先用权威表、再用行情表补缺，⛔ 别让「代码表没这一行」把 20 日补位票整批丢掉。
    //   ⚠️ 两路都是兜底层：读失败各返回 {}，不抛错、不阻断 9:25（§10）。
    const [extraMap, metricsMap] = await Promise.all([
      settled(readStockCodeMapByNames(env, uniqNames)),
      settled(readCodesFromMetricsByNames(env, uniqNames))
    ]);
    const extra = (extraMap.ok && extraMap.v) || {};
    const fromMetrics = (metricsMap.ok && metricsMap.v) || {};
    let fromMetricsAdded = 0;
    Object.keys(fromMetrics).forEach(function (n) {
      if (!extra[n] && !codeMap[n]) { extra[n] = fromMetrics[n]; fromMetricsAdded++; }
    });
    const added = Object.keys(extra).length;
    if (added > 0) {
      Object.keys(extra).forEach(n => { codeMap[n] = extra[n]; });
      logs.push('按名精确补 code: ' + added + ' 只（stockcodemap 全表读 1000 行截断兜底 ' +
        (added - fromMetricsAdded) + ' 只 / market_metrics.code 二级兜底 ' + fromMetricsAdded + ' 只）');
      // 用补到的 code 再并入一次名单
      const existingCodes = new Set(constituents.map(c => c.code));
      const existingNames = new Set(constituents.map(c => c.name));
      const more = [];
      todayStocks.forEach(s => {
        if (existingNames.has(s.name)) return;
        const code = s.code || codeMap[s.name] || '';
        if (!code || existingCodes.has(code)) return;
        existingNames.add(s.name); existingCodes.add(code);
        more.push({ name: s.name, code: code });
      });
      if (more.length > 0) {
        constituents = constituents.concat(more);
        logs.push('补码后新增抓取标的: ' + more.length + ' 只');
      }
    }
  }

  // [DRAGON-GROUP 2026-09-14] 合并「前一交易日评选出的龙头」到抓取名单（需求 2：龙头组数据要像正式列表一样
  // 自动、完整获取）。放在组C【之后】执行：此时 codeMap 已被按名补码增强，龙头最不容易因缺 code 被漏掉。
  // 与打标签股票同一处理：只并入 constituents（= market_metrics 抓取名单），不写 auction_watchlist
  // → 不破坏「当日名单 = 9:25 快照」的锁定口径（§6）。
  //
  // ⚠️ 为什么必须并入：龙头可能「昨日在正式列表、今日不在」（需求 4）—— 它不在今天的成分股里，
  //    若不并入，9:25 就不会为它抓当天行情 → 龙头组区块显示空白。名册由前端评选落库（逻辑唯一真相 §6）。
  if (dragonStocks.length > 0) {
    const existingNames = new Set(constituents.map(c => c.name));
    const existingCodes = new Set(constituents.map(c => c.code));
    const dragonExtra = [];
    dragonStocks.forEach(function (d) {
      if (!d || !d.name || existingNames.has(d.name)) return;
      const code = d.code || codeMap[d.name] || '';
      if (!code || existingCodes.has(code)) return;
      existingNames.add(d.name);
      existingCodes.add(code);
      dragonExtra.push({ name: d.name, code: code });
    });
    if (dragonExtra.length > 0) {
      logs.push('前一交易日(' + prevDay + ')龙头: ' + dragonExtra.length +
        ' 只，合并到抓取名单（不写 watchlist）');
      constituents = constituents.concat(dragonExtra);
    }
  }

  // [RANGE20-FETCH 2026-11-05 用户口径] 合并「20日涨幅补位票」到抓取名单。
  //
  //   为什么必须并入（用户本轮明确指出）：20日补位票是**视图注入壳行**（`*AutoAdded`，不写 watchlist），
  //   如果 9:25 不为它们抓当天行情，它们的 `market_metrics` 行就不存在 ⇒
  //   ① 第一页竞价量整列 `-`；② 竞价量比空 ⇒ 题材平均量比分母缺失；③ 收盘后才补进来的行只有收盘数据。
  //   2026-11-05 实测就是这个形状：86 行里 28 只没量比，28 只全部不是 9:25 那轮写的。
  //
  //   ⛔ 成本 = 0：猫抓 `daily_auc` 一次请求一批 symbols，额度按【请求次数】算。
  //   ⛔ 不写 auction_watchlist：与打标签/龙头同一处理，只并入 constituents，
  //      不破坏「当日名单 = 9:25 快照」的锁定口径（§6）。
  //
  // ★★ [R30-FETCH 2026-11-23] 20 日 / 30 日两条榜的合并逻辑本来一模一样（只有名字+涨幅、没有
  //   code 列、都要按名补码、都要逐只留痕被丢的名字）⇒ 抽成 `mergeRankedStocksIntoConstituents`
  //   一份实现（§6）。⛔ 别再把其中一条抄成第二份 —— 抄一份就会漏一份的修复（本轮 30 日缺抓
  //   就是「20 日加了、30 日没加」这个类根因）。
  constituents = mergeRankedStocksIntoConstituents(constituents, range20Stocks, codeMap, {
    label: '20日涨幅补位', prevDay: prevDay, logs: logs
  });

  // ★★ [R30-FETCH 2026-11-23 用户报障] 合并「30日涨幅补位票」到抓取名单（与上面 20 日同一条通道）。
  //
  //   用户原话：「30日强势补位的票为什么没有显示完整数据，五日趋势图几乎是空白，只有当天三个数据，
  //   其余都没数据……我之前要求它获取数据的标准和20日强势补位一样，20日的强势补位票是放到worker中的，
  //   和同花顺最近多板源股票一起获取数据，这样就是消耗同一个额度……你审查下30日强势补位的票是不是
  //   这个逻辑，如果不是的话，要完善下。」
  //
  //   ★ 审查结论：此前【不是】。组B 只读了 20 日榜，30 日榜从没进来过 ⇒ 30天补位票当天
  //     `market_metrics` 无行 ⇒ 竞价量比（唯一来源=猫抓，§1 铁律）整列 `-`；
  //     前端 `trend-patch.js` 只能用腾讯日线/实时行情补「涨幅/竞价涨幅/昨日量」三项 ⇒
  //     用户看到的正是「当天三个数据 + 两个 -」。
  //   ⇒ 现在与 20 日完全同标准：并入 constituents，与最近多板 883410 同批抓取，
  //     0 额外额度、⛔ 不写 auction_watchlist（当日名单仍 = 9:25 快照，§6）。
  constituents = mergeRankedStocksIntoConstituents(constituents, range30Stocks, codeMap, {
    label: '30日涨幅补位', prevDay: prevDay, logs: logs
  });

  // [DEGRADE 2026-09-15] 降级后仍要求「有可抓取的标的」，否则整轮无从下手（§10 读失败≠空）
  if (constituents.length === 0) {
    return { error: '抓取名单为空：883410 成分股不可用，且前一日名单/打标签/龙头名册/20日涨幅榜/30日涨幅榜均无可用标的',
      groupBReadFailures: groupBDiag.groupBReadFailures,
      dragonRosterEmpty: groupBDiag.dragonRosterEmpty,
      prevDay: groupBDiag.prevDay };
  }

  // [DEGRADE 2026-09-15] 降级时【不在这里】写 auction_watchlist：绝不把残缺名册当 9:25 快照。
  // ⚠️ [NO-FALLBACK 2026-12-07 用户口径] 降级时也【不再写前一日兜底名单】：
  //   兜底名单会让「昨天最近多板」冒充「今天最近多板」（12-07 用户报障 200+ 只）。
  //   ⇒ 名单源不可用就保持当天名单为空 + ladderDegraded=true（第一页显示 `--`），
  //     等上游恢复后手动 /fetch?point=ladder 补真实名单。
  //   ✅ 前一日名单 / 打标签 / 龙头名册 / 20日榜 / 30日榜 仍然只用于【抓行情】，
  //     不写进 auction_watchlist（继承组的行情数据照常）。
  if (ladderDegraded) {
    logs.push('步骤2：⬇️ 降级模式 → 本步跳过名单落库；P0 行情照常落库，末尾再重试一次真实名单');
    return {
      constituents, watchlistRows: [], nowIso: new Date().toISOString(),
      ladderDegraded: true, ladderCount,
      groupBReadFailures: groupBDiag.groupBReadFailures,
      dragonRosterEmpty: groupBDiag.dragonRosterEmpty,
      prevDay: groupBDiag.prevDay
    };
  }

  // 【BUG-FIX】不写 volume/yest_volume/change_pct/note/topics 字段：
  // 这些字段的真实值由步骤4写入 market_metrics 表。
  logs.push('步骤2：写入 auction_watchlist...');
  const nowIso = new Date().toISOString();
  const watchlistRows = ladderConstituents.map(c => ({
    date: today,
    stock: c.name,
    code: c.code,
    source: 'worker',
    obs_auto_added: false,
    updated_at: nowIso,
    updated_by: 'auto-fetch-worker'
  }));
  // 【9:25 名单锁定 2026-09-07】当日名单只允许由 9:25 那一轮抓取确定，窗口外绝不新增。
  const nowBj = beijingNow();
  const bjMinutes = nowBj.getUTCHours() * 60 + nowBj.getUTCMinutes();
  const inMorningWindow = bjMinutes >= 9 * 60 + 25 && bjMinutes <= 9 * 60 + 40;
  let rowsToWrite = watchlistRows;
  if (!inMorningWindow) {
    // [9:25-LOCK 2026-09-15] 只把【正式成员】当作「名单已存在」。
    //   观察组壳行（obs_auto_added=true，前端打开页面时自己写的 source=manual）必须排除，
    //   否则「9:25 那轮没成功」会被误判成「已成功」→ 重跑时 rowsToWrite 被过滤成 0 行，
    //   名单永远补不回来（2026-09-15 P0 修复现场实测：当日仅有 8 行观察组壳行）。
    let existingNames = new Set(todayStocks.filter(s => !s.obs_auto_added).map(s => s.name));
    if (existingNames.size === 0) {
      logs.push('非 9:25 抓取窗口，但当日【正式名单】为空（观察组壳行不算）→ 视为 9:25 那轮未成功，允许全量写入 ' +
        rowsToWrite.length + ' 行');
    } else {
      const before = rowsToWrite.length;
      rowsToWrite = rowsToWrite.filter(r => existingNames.has(r.stock));
      logs.push('非 9:25 抓取窗口（当前北京 ' + String(nowBj.getUTCHours()).padStart(2, '0') + ':' +
        String(nowBj.getUTCMinutes()).padStart(2, '0') + '）：当日名单锁定为 9:25 快照，只更新已存在的 ' +
        rowsToWrite.length + ' 行，跳过 ' + (before - rowsToWrite.length) + ' 只新成分股');
    }
  }
  try {
    await upsertAuctionWatchlist(env, rowsToWrite);
    logs.push('auction_watchlist 写入 ' + rowsToWrite.length + ' 行');
  } catch (e) {
    logs.push('写入 auction_watchlist 失败: ' + e.message);
    return { error: '写入 auction_watchlist 失败: ' + e.message };
  }
  return {
    constituents, watchlistRows, nowIso, ladderCount,
    groupBReadFailures: groupBDiag.groupBReadFailures,
    dragonRosterEmpty: groupBDiag.dragonRosterEmpty,
    prevDay: groupBDiag.prevDay
  };
}

// ============================================================================
// ★★ [NARROW-RETRY 2026-11-28] 两次 daily_auc 响应必须【列级并集】合并，⛔ 不许整体替换
// ----------------------------------------------------------------------------
// 事故现场（2026-11-27，bidding_fetch_log 09:29 那一轮）：
//   9:25 首次响应正常（宽表：四要素 + 历史 5 天都在），但当天那一行还没结算 ⇒ 触发重试；
//   09:29 重试拿到今天了，可它是一份【残响应】：
//     · 只回当天一行，11-23~11-26 的追溯行 0 条；
//     · 缺 um_vol / open_bid_pct / auc_vol_ratio 三列。
//   旧代码直接把重试结果整体替换进内存（items/fields 一把换掉）⇒
//     ① 历史上那些「本该被刷新」的行当轮全丢；
//     ② 列索引全部按残响应重建 ⇒ 即便别的行有量比也读不到；
//     ③ 当天 auc_vol_ratio 整列为空 ⇒ 题材量比选股侧直接报错、当天没选出票。
//   ⇒ 现在按「(symbol, tradedate) 行对齐 + 字段取并集 + 单元格谁有值用谁」合并：
//     重试只能【补】，永远不会让数据集变窄（§10：宁可少一次请求，也不能把已有数据抹掉）。
// ⚠️ 纯内存运算，零新增请求、零额外延迟（不碰 9:26 硬指标）。
// ============================================================================
/**
 * 列级并集合并两份 numcat daily_auc 响应（纯函数，可单测）。
 * @param {{fields:string[],items:Array<Array>}} base 先到的一份（通常是首次请求）
 * @param {{fields:string[],items:Array<Array>}} next 后到的一份（通常是重试）
 * @returns {{fields:string[],items:Array<Array>}} 合并结果；next 为空 ⇒ 原样返回 base
 */
export function mergeNumcatData(base, next) {
  const bf = (base && Array.isArray(base.fields)) ? base.fields : [];
  const bn = (base && Array.isArray(base.items)) ? base.items : [];
  const nf = (next && Array.isArray(next.fields)) ? next.fields : [];
  const ni = (next && Array.isArray(next.items)) ? next.items : [];
  if (nf.length === 0 || ni.length === 0) return { fields: bf.slice(), items: bn.slice() };

  // ① 字段并集：base 的顺序在前（列索引稳定），next 的新列追加在后
  const fields = bf.slice();
  nf.forEach(f => { if (fields.indexOf(f) < 0) fields.push(f); });

  const bSym = bf.indexOf('symbol');
  const bDate = bf.indexOf('tradedate');
  const nSym = nf.indexOf('symbol');
  const nDate = nf.indexOf('tradedate');

  const blankRow = () => {
    const a = new Array(fields.length);
    for (let i = 0; i < a.length; i++) a[i] = '';
    return a;
  };
  // 按字段名把一行搬到合并后的列序上；⛔ 空值不覆盖已有值（§10 缺值 ≠ 0）
  const put = (out, srcRow, srcFields) => {
    for (let i = 0; i < srcFields.length; i++) {
      const ti = fields.indexOf(srcFields[i]);
      if (ti < 0) continue;
      const v = srcRow[i];
      if (v === null || v === undefined) continue;
      if (String(v).trim() === '') continue;
      out[ti] = v;
    }
  };
  const keyOf = (row, symI, dateI) => {
    if (symI < 0 || dateI < 0) return '';
    const s = String(row[symI] === undefined || row[symI] === null ? '' : row[symI]).trim();
    const d = String(row[dateI] === undefined || row[dateI] === null ? '' : row[dateI]).trim();
    return s && d ? (s + '|' + d) : '';
  };

  const map = new Map();
  const out = [];
  bn.forEach(row => {
    const k = keyOf(row, bSym, bDate);
    if (!k) { const r = blankRow(); put(r, row, bf); out.push(r); return; }
    let r = map.get(k);
    if (!r) { r = blankRow(); map.set(k, r); out.push(r); }
    put(r, row, bf);
  });
  ni.forEach(row => {
    const k = keyOf(row, nSym, nDate);
    if (!k) return;   // 无主键的行不参与合并（写了也是脏行）
    let r = map.get(k);
    if (!r) { r = blankRow(); map.set(k, r); out.push(r); }
    put(r, row, nf);
  });
  return { fields: fields, items: out };
}

// 3. 调 numcat daily_auc 获取竞价数据（含"今天缺失"延迟重试）
async function fetchNumcatWithRetry(env, constituents, today, cache, logs) {
  const expectedDates = await recentTradingDays(cache, env, today, CONFIG.NUMCAT_RECENT_DAYS);
  logs.push('步骤3：预期交易日=' + JSON.stringify(expectedDates));
  if (expectedDates.length === 0 || expectedDates[expectedDates.length - 1] !== today) {
    logs.push('⚠️ 预期交易日列表不包含今天(' + today + ')，交易日历可能有问题，仍继续尝试');
  }
  const startYMD = expectedDates.length > 0 ? expectedDates[0].replace(/-/g, '') : today.replace(/-/g, '');
  const endYMD = today.replace(/-/g, '');
  logs.push('步骤3：调用 numcat daily_auc (startdate=' + startYMD + ' enddate=' + endYMD + ')...');
  const symbols = constituents.map(c => c.code).join(',');
  let numcatData;
  try {
    // [KEY-FALLBACK 2026-09-28] 主账号额度用尽会自动退回小号（见 data/numcat-api.js 文件头）
    // ★ [TIMEOUT-NORETRY 2026-12-08] P0 路径禁止「超时后再重试」：12s + 8s = 20s 正好吃满
    //   23s 预算，12-08 实测两次都超时、0 数据、白烧 2 次额度。失败交给 9:26/9:27 兜底。
    numcatData = await numcatDailyAuc(env, symbols, startYMD, endYMD, logs, { noRetryAfterTimeout: true });
  } catch (e) {
    logs.push('numcat 调用失败: ' + e.message);
    return { error: 'numcat 调用失败: ' + e.message };
  }

  // ⚠️ 必须 let：重试返回的列/行会用 mergeNumcatData 并进内存（⛔ 不是整体替换，见上方长注释）
  let fields = numcatData.fields || [];
  let items = numcatData.items || [];
  logs.push('numcat 返回 fields=' + JSON.stringify(fields) + ' items=' + items.length + '行');

  const dateIdxPre = fields.indexOf('tradedate');
  const computeGotDates = (rows, flds) => {
    const di = flds ? flds.indexOf('tradedate') : dateIdxPre;
    if (di < 0) return new Set();
    return new Set(rows.map(row => compactToDateStr(String(row[di] || '').trim())).filter(Boolean));
  };
  let missingDatesAfterNumcat = [];
  let curExtras = { ok: false, hasFields: false, filled: 0, total: 0 };
  if (dateIdxPre >= 0) {
    let gotDates = computeGotDates(items, fields);
    let missingDates = expectedDates.filter(d => !gotDates.has(d));
    if (missingDates.length > 0) {
      logs.push('⚠️ numcat 缺失交易日: ' + JSON.stringify(missingDates));
    } else {
      logs.push('numcat 覆盖了全部 ' + expectedDates.length + ' 个预期交易日');
    }

    // 【LATENCY 2026-09-11】重试等待 20s+40s → 5s+8s+12s。9:26 硬指标。
    //
    // ⚠️ 判据【只能】是「今天这个日期出现没」，绝不要把「竞价四要素是否就绪」塞进阻塞条件。
    //    取证（2026-09-11，.tmpdiag/diag_last_write.mjs）：
    //      · 同一轮写入（9/11 01:30:03）里 9/10 = 60/67 有四要素，9/11 = 0/67 全空；
    //      · 全表唯一「最后一个写入时刻 = 当天」的日期就是 9/11，它四要素为 0；
    //      · 8/07 起的每个历史日，四要素都是在【后续几天的窗口重刷】时才出现的。
    //    ⇒ 猫抓 daily_auc 对【当日】这一行的四要素**可能**不给（2026-09-11 那天就是 0/67），
    //      但 **也可能给**（2026-11-05 实测 58/58 全带 auc_vol_ratio）——接口行为不由我们决定。
    //      ⛔ 所以拿它当阻塞条件 = 每天白等 25s，撞上不给的那天还永远等不到，
    //      反而把 P0 落库顶穿 9:26。
    //      ✅ 现在的口径：**有就写、没有就空着**（写入路径与今日无关的字段索引，不做就绪判断）；
    //      缺的部分由 P3 补漏任务负责（runAuctionExtrasPatch）。
    if (missingDates.includes(today)) {
      for (let attempt = 0; attempt < TODAY_RETRY_DELAYS_SEC.length && missingDates.includes(today); attempt++) {
        // [LATENCY 2026-09-30] P0 硬截止：到点就用手上已有的数据落库，绝不再等。
        //   下面是 9/30 事故的正面修复 —— 原来的循环只按「次数」限制，没有时间上限。
        const leftMs = p0DeadlineLeftMs();
        if (leftMs < 1500) {
          logs.push('🛑 已到 P0 截止 ' + P0_DEADLINE_LABEL + '（剩余 ' + Math.round(leftMs) +
            'ms）→ 停止等待今天数据，立即用现有数据落库（不再重试，避免顶穿 9:26）');
          break;
        }
        const waitSec = TODAY_RETRY_DELAYS_SEC[attempt];
        // 退避也不能越过截止时间：宁可缩短等待，也不许把落库推到 9:26 之后
        const waitMs = Math.max(0, Math.min(waitSec * 1000, leftMs - 1500));
        logs.push('⏳ 今天(' + today + ')数据缺失，' + Math.round(waitMs / 1000) + '秒后重试第' + (attempt + 1) +
          '次...（P0 剩余 ' + Math.round(leftMs / 1000) + 's）');
        await new Promise(r => setTimeout(r, waitMs));
        try {
          const retryData = await numcatDailyAuc(env, symbols, startYMD, endYMD, logs, { noRetryAfterTimeout: true });
          // [NARROW-RETRY 2026-11-28] 列级并集合并，⛔ 绝不整体替换：
          //   11-27 09:29 那份「只有当天一行 + 缺三列」的残响应就是这么把当天量比抹成整列空白的。
          const merged = mergeNumcatData({ fields: fields, items: items }, retryData);
          const retryGotDates = computeGotDates(merged.items, merged.fields);
          const beforeRows = items.length;
          const beforeCols = fields.length;
          items = merged.items;
          fields = merged.fields;
          gotDates = retryGotDates;
          missingDates = expectedDates.filter(d => !gotDates.has(d));
          if (gotDates.has(today)) {
            logs.push('✅ 重试第' + (attempt + 1) + '次成功拿到今天数据，items=' + items.length + '行' +
              '（列级并集：行 ' + beforeRows + '→' + items.length + '，列 ' + beforeCols + '→' + fields.length + '）');
          } else {
            logs.push('第' + (attempt + 1) + '次重试仍未拿到今天数据（合并后 items=' + items.length + '行' +
              '，列 ' + beforeCols + '→' + fields.length + '）');
          }
        } catch (e) {
          logs.push('第' + (attempt + 1) + '次重试请求失败: ' + e.message);
          // [KEY-FALLBACK 2026-09-28] 主账号 + 小号**都**额度用尽 → 立即停止重试。
          //   重试同样拿不到，而 TODAY_RETRY_DELAYS_SEC 加起来 25s，白等只会顶穿 9:26 硬指标。
          if (e && e.quotaExhausted) {
            logs.push('🛑 所有猫抓 key 当日额度均已用尽 → 不再重试（重试也拿不到，只会白等顶穿 9:26）');
            break;
          }
        }
      }
      if (missingDates.includes(today)) {
        logs.push('❌ 重试后今天(' + today + ')数据仍缺失，本次不会写入今天的 market_metrics，需要手动补抓');
      }
    }
    // 四要素【只统计、不阻塞】。当日为空**不是**猫抓的既定行为（11-05 实测 58/58 都带），
    // 而是「那天接口没给 / 个别票无竞价」，所以这里只如实打一行日志，不做任何拦截；
    // 缺的部分交给 runAuctionExtrasPatch（16:00 close 跑 / 手动 /fetch?point=extras）。
    curExtras = todayAuctionExtras(items, fields, today);
    if (!curExtras.ok) {
      logs.push('ℹ️ 今天(' + today + ')的「竞价四要素」不全（' + curExtras.filled + '/' + curExtras.total +
        ' 只非空' + (curExtras.hasFields ? '' : '，numcat 本次未返回这些字段') +
        '）——只统计不拦截，P0 落库不受影响；' +
        '缺的部分由补漏任务写回（runAuctionExtrasPatch / 次日早盘窗口重刷）。');
    }
    missingDatesAfterNumcat = missingDates;
  }

  const symIdx = fields.indexOf('symbol');
  const nameIdx = fields.indexOf('name');
  const dateIdx = fields.indexOf('tradedate');
  const volIdx = fields.indexOf('auc_vol');
  const pctIdx = fields.indexOf('auc_pct_chg');
  const ratioIdx = fields.indexOf('auc_to_pre_vol_pct');

  if (symIdx < 0 || dateIdx < 0 || volIdx < 0) {
    return { error: 'numcat 返回字段不完整: ' + JSON.stringify(fields) };
  }

  return { expectedDates, items, fields, symIdx, nameIdx, dateIdx, volIdx, pctIdx, ratioIdx, missingDatesAfterNumcat, extras: curExtras };
}

// 3b. [LATENCY 2026-09-11] numcat daily（收盘涨幅）独立成一步，与 daily_auc 并发发出。
//     原来它串在 daily_auc 之后，白白多等 1.2s；而且它只服务 P1/P2（区间涨幅 / 历史日涨幅），
//     绝不能挡在「今天的竞价指标落库」前面。
async function fetchDailyWindow(env, constituents, today, expectedDates, cache, logs) {
  let rangeDates = await recentTradingDays(cache, env, today, RANGE_DAYS);
  if (rangeDates.length === 0 || rangeDates[rangeDates.length - 1] !== today) {
    logs.push('⚠️ 区间涨幅窗口交易日历异常(' + JSON.stringify(rangeDates) + ')，回退为竞价窗口 ' + JSON.stringify(expectedDates));
    rangeDates = expectedDates.slice();
  }
  rangeDates.sort();

  if (rangeDates.length === 0) {
    logs.push('步骤5：无可用交易日，跳过 numcat daily');
    return { ok: false, dailyByCode: {}, pctByDate: {}, rangeDates: [] };
  }

  const startYMD = rangeDates[0].replace(/-/g, '');
  const endYMD = rangeDates[rangeDates.length - 1].replace(/-/g, '');
  const symbols = constituents.map(c => c.code).join(',');
  logs.push('步骤5：numcat daily ' + rangeDates.length + ' 天窗口（与 daily_auc 并发）...');

  try {
    // [KEY-FALLBACK 2026-09-28] 同上：主账号额度用尽会自动退回小号
    const dailyData = await numcatDaily(env, symbols, startYMD, endYMD, logs);
    const dailyFields = dailyData.fields || [];
    const dailyItems = dailyData.items || [];
    const dSymIdx = dailyFields.indexOf('symbol');
    const dDateIdx = dailyFields.indexOf('tradedate');
    const dPctIdx = dailyFields.indexOf('pct_chg');
    if (dSymIdx < 0 || dDateIdx < 0 || dPctIdx < 0) {
      logs.push('numcat daily 返回字段不完整: ' + JSON.stringify(dailyFields));
      return { ok: false, dailyByCode: {}, pctByDate: {}, rangeDates: rangeDates };
    }
    const pctByDate = {};
    const dailyByCode = {};
    let totalPctCount = 0;
    dailyItems.forEach(row => {
      const code = String(row[dSymIdx] || '').trim();
      const tradedate = String(row[dDateIdx] || '').trim();
      const rawPct = row[dPctIdx];
      if (!code || !tradedate || rawPct === null || rawPct === undefined || rawPct === '') return;
      const dateStr = compactToDateStr(tradedate);
      if (!dateStr) return;
      const n = Number(rawPct);
      if (isNaN(n)) return;
      if (!pctByDate[dateStr]) pctByDate[dateStr] = {};
      pctByDate[dateStr][code] = (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
      if (!dailyByCode[code]) dailyByCode[code] = {};
      dailyByCode[code][dateStr.replace(/-/g, '')] = n;
      totalPctCount++;
    });
    logs.push('numcat daily 返回 ' + totalPctCount + ' 条，涉及 ' + Object.keys(pctByDate).length + ' 个交易日');
    return { ok: true, dailyByCode: dailyByCode, pctByDate: pctByDate, rangeDates: rangeDates };
  } catch (e) {
    logs.push('numcat daily 失败（今天的竞价数据不受影响，仅区间涨幅/历史涨幅本次不更新）: ' + e.message);
    return { ok: false, dailyByCode: {}, pctByDate: {}, rangeDates: rangeDates };
  }
}

// 4. 解析 numcat 数据 → 按 date 分组 → metricsByDate
// [AUC-SANE 2026-10-12] 导出仅为单测（纯函数，零网络）：越界闸门必须有回归测试钉住，
//   否则「竞价涨幅越界」这类上游坏值又会被静默写进库（无测试 = 无防线）。
export function parseNumcatToMetrics(items, fields, constituents, logs, today) {
  const symIdx = fields.indexOf('symbol');
  const nameIdx = fields.indexOf('name');
  const dateIdx = fields.indexOf('tradedate');
  const volIdx = fields.indexOf('auc_vol');
  const pctIdx = fields.indexOf('auc_pct_chg');
  const ratioIdx = fields.indexOf('auc_to_pre_vol_pct');
  const umIdx = fields.indexOf('um_vol');
  const obpIdx = fields.indexOf('open_bid_pct');
  const avrIdx = fields.indexOf('auc_vol_ratio');
  const atrIdx = fields.indexOf('auc_turnover');

  logs.push('步骤4：解析数据...');
  // [AUCPCT-GUARD 2026-09-14] auc_pct_chg 缺失以前是【完全静默】的：
  //   pctIdx<0 → changePctStr='' 且 aucPctChgStr='' → 当天 change_pct（=当日竞价副本）
  //   与 auc_pct_chg 一起留空，趋势图「五日竞价涨幅」曲线上出现永久空洞，
  //   而日志里连一行提示都没有（只有四要素那条 ⚠️，不含 auc_pct_chg）。
  //   2026-09-14 实测：新进正式成员 9/8~9/11 的追溯行 auc_pct_chg 全空 → 用户看到前 4 腿空白。
  //   这里必须显式报警（§10 禁止静默失败），补写交给 runAuctionExtrasPatch（已含 auc_pct_chg）。
  if (pctIdx < 0) {
    logs.push('❌ numcat daily_auc 未返回 auc_pct_chg 字段（idx=-1）→ 本次所有行的「竞价涨幅 / 当天 change_pct」' +
      '会一起留空（趋势图五日竞价涨幅曲线出现空洞）。请检查猫抓返回字段是否被上游裁剪；' +
      '缺口由 runAuctionExtrasPatch 在结算后补写（16:00 close 自动跑 / 手动 /fetch?point=extras）。');
  }
  // [2026-09-11] numcat 若未返回竞价四要素字段，这里必须显式报警：
  // 否则界面表现为「趋势图只有涨幅、四项竞价指标全空」，且日志里毫无痕迹，极难定位。
  if (umIdx < 0 || obpIdx < 0 || avrIdx < 0 || atrIdx < 0) {
    logs.push('⚠️ numcat daily_auc 未返回全部竞价四要素字段: ' + JSON.stringify({
      um_vol: umIdx, open_bid_pct: obpIdx, auc_vol_ratio: avrIdx, auc_turnover: atrIdx
    }) + '（idx=-1 表示该字段本次不存在）→ 这些字段本次留空');
  }
  const codeToName = {};
  constituents.forEach(c => { codeToName[c.code] = c.name; });

  const metricsByDate = {};
  let parsedCount = 0;
  let yestVolDerivedCount = 0;
  // [AUC-VOL-GUARD 2026-11-04] 被判定为「竞价量 0 但量比>0（上游未就绪）」而留空的条数 —— 只用于日志留痕
  let suspiciousVolZero = 0;
  // [AUC-SANE 2026-10-12] 被闸门丢弃的越界竞价涨幅（只登记，真值由 repairOutOfRangeAucPct 补）
  const outOfRange = [];

  items.forEach(row => {
    const code = String(row[symIdx] || '').trim();
    const tradedate = String(row[dateIdx] || '').trim();
    const aucVol = row[volIdx];
    const apiName = nameIdx >= 0 ? String(row[nameIdx] || '').trim() : '';
    if (!code || !tradedate || aucVol === null || aucVol === undefined) return;

    const dateStr = compactToDateStr(tradedate);
    if (!dateStr) return;

    const stockName = codeToName[code] || apiName || '';
    if (!stockName) return;

    // volume(万) = auc_vol(手) / 100
    // ★★ [AUC-VOL-GUARD 2026-11-04 用户报障「竞价量全部显示 0，这是不可能的」]
    //   实测 2026-11-04：47 只名单里 25 只（53%）volume='0'，而同行的 auc_vol_ratio 却是
    //   5.43 / 15.29 / 144.88。**量比 = 竞价量 ÷ 基准量，分子为 0 则量比必为 0** ——
    //   两者同时出现说明上游 numcat 当日 auc_vol 还没结算，返回的是占位 0，
    //   旧代码原样写进库 ⇒ 前端趋势图/竞价量列全是 0，用户据此判断竞价强度会直接判错。
    //   ⇒ 判定为「自相矛盾的 0」时不写数字（留空），让前端显示 '-'/断点（§10 缺值必须可见）。
    //   ⛔ 不是把 0 一律抹掉：量比与占比也都是 0/空 时，0 就是事实，照常写。
    const volNum = Number(aucVol);
    let volumeStr = '';
    if (!isNaN(volNum)) {
      const _ratioPct = ratioIdx >= 0 ? Number(row[ratioIdx]) : NaN;      // auc_to_pre_vol_pct
      const _volRatio = avrIdx >= 0 ? Number(row[avrIdx]) : NaN;          // auc_vol_ratio
      const _contradicts = volNum <= 0
        && ((isFinite(_ratioPct) && _ratioPct > 0) || (isFinite(_volRatio) && _volRatio > 0));
      if (!_contradicts) {
        // 保留 1 位小数：旧写法 Math.round(手/100) 会把 <50 手（0.5 万）抹成 0，
        // 一字板/小盘股的竞价量本来就小，抹成 0 同样会造成「假 0」。
        volumeStr = String(Math.round((volNum / 100) * 10) / 10);
      } else {
        suspiciousVolZero++;
      }
    }

    // changePct = "+X.XX%"
    // [AUC-SANE 2026-10-12] aucRaw 单独留一份【数字】，供下面越界闸门判定；
    //   changePctStr 仍按原口径原样保留（今日 change_pct = 竞价副本，16:00 收盘覆盖）。
    let changePctStr = '';
    let aucRaw = null;
    if (pctIdx >= 0) {
      const pct = row[pctIdx];
      if (pct !== null && pct !== undefined && pct !== '') {
        const n = Number(pct);
        if (!isNaN(n)) {
          changePctStr = (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
          aucRaw = n;
        }
      }
    }

    // yestVolume(万) = auc_vol(手) / auc_to_pre_vol_pct
    let yestVolumeStr = '';
    if (ratioIdx >= 0) {
      const ratio = row[ratioIdx];
      if (ratio !== null && ratio !== undefined && ratio !== '') {
        const r = Number(ratio);
        if (!isNaN(r) && r > 0 && volNum > 0) {
          yestVolumeStr = String(Math.round(volNum / r));
          yestVolDerivedCount++;
        }
      }
    }

    // auc_pct_chg（竞价涨幅）：与 change_pct 同源（均取自 auc_pct_chg 字段），
    // 但后续会用 numcat daily 的收盘涨幅覆盖【历史日】的 change_pct，
    // 这里单独保存纯竞价涨幅，供「五日竞价涨幅」趋势图使用（不被覆盖）。
    //
    // 🔴 [AUC-SANE 2026-10-12] 越界闸门：|竞价涨幅| > 该股涨停幅度 + 0.5 ⇒ 物理不可能，必为坏值。
    //   处理 = **丢弃**（该字段留空，绝不写进库）：留空只让趋势图少一个点，
    //   写进去却会让前端判出【假一字】→ 真龙一被跳过（用户 2026-10-12 实际损失）。
    //   真值由紧随其后的「越界修复」用同花顺快照补（见 repairOutOfRangeAucPct）——
    //   所以这里的留空是【临时】的，不是永久丢数据。
    //   ⛔ 只丢 auc_pct_chg，**不动 change_pct**：那是今日收盘涨幅的占位（竞价副本），
    //     16:00 会被 close-workflow 用真收盘价覆盖，且今日 T 腿在 9:25 走的是竞价口径。
    let aucPctChgStr = changePctStr;
    if (aucRaw !== null && isAucPctOutOfRange(aucRaw, code, stockName)) {
      aucPctChgStr = '';
      outOfRange.push({
        date: dateStr,
        code: code,
        name: stockName,
        pct: aucRaw,
        limit: getLimitUpPct(code, stockName)
      });
    }

    // um_vol（未匹配量，手）→ 万手（与 volume 同口径 ÷100），展示 "251w"
    let umVolStr = '';
    if (umIdx >= 0) {
      const um = row[umIdx];
      if (um !== null && um !== undefined && um !== '') {
        const n = Number(um);
        if (!isNaN(n)) umVolStr = String(Math.round(n / 100));
      }
    }

    // open_bid_pct（抢筹幅度 %）
    let openBidPctStr = '';
    if (obpIdx >= 0) {
      const v = row[obpIdx];
      if (v !== null && v !== undefined && v !== '') {
        const n = Number(v);
        if (!isNaN(n)) openBidPctStr = n.toFixed(2);
      }
    }

    // auc_vol_ratio（竞价量比）
    let aucVolRatioStr = '';
    if (avrIdx >= 0) {
      const v = row[avrIdx];
      if (v !== null && v !== undefined && v !== '') {
        const n = Number(v);
        if (!isNaN(n)) aucVolRatioStr = n.toFixed(2);
      }
    }

    // auc_turnover（真换手率 %）
    let aucTurnoverStr = '';
    if (atrIdx >= 0) {
      const v = row[atrIdx];
      if (v !== null && v !== undefined && v !== '') {
        const n = Number(v);
        if (!isNaN(n)) aucTurnoverStr = n.toFixed(2);
      }
    }

    if (!metricsByDate[dateStr]) metricsByDate[dateStr] = [];
    metricsByDate[dateStr].push({
      stock: stockName,
      code: code,
      volume: volumeStr,
      change_pct: changePctStr,
      yest_volume: yestVolumeStr,
      auc_pct_chg: aucPctChgStr,
      um_vol: umVolStr,
      open_bid_pct: openBidPctStr,
      auc_vol_ratio: aucVolRatioStr,
      auc_turnover: aucTurnoverStr
    });
    parsedCount++;
  });

  logs.push('解析完成: ' + parsedCount + '条, 涉及 ' + Object.keys(metricsByDate).length + ' 个交易日, 反推昨日成交量 ' + yestVolDerivedCount + ' 条');
  // [AUC-VOL-GUARD 2026-11-04] 假 0 必须可见（§10）：上游当日 auc_vol 未结算时会出现
  //   「竞价量 0 但量比>0」的自相矛盾值，上面已留空不写 —— 这里把条数打出来，方便对数。
  if (suspiciousVolZero > 0) {
    logs.push('⚠️ 竞价量异常: ' + suspiciousVolZero + ' 条的 auc_vol=0 但量比>0（上游未就绪），已留空不写 0');
  }
  // [AUC-SANE 2026-10-12] 越界必须【可见】（§10 禁止静默丢弃）：把每只票的「坏值 / 该股涨停上界」都打出来，
  //   排障时一眼看出「是上游错了多少」，不用再去反推。
  if (outOfRange.length > 0) {
    const byDate = {};
    outOfRange.forEach(x => { (byDate[x.date] = byDate[x.date] || []).push(x); });
    Object.keys(byDate).sort().forEach(d => {
      const arr = byDate[d];
      logs.push('🚫 [AUC-SANE] ' + d + ' 有 ' + arr.length + ' 只票的竞价涨幅【物理越界】（超过该股涨停幅度），已丢弃坏值：' +
        arr.map(x => x.name + '(' + (x.pct >= 0 ? '+' : '') + x.pct.toFixed(2) + '%，该股涨停 ' + x.limit + '%)').join('、') +
        (d === today ? '；其中【今天】的会立刻用同花顺快照取真值补回' : '；历史日按 §10 留空（不猜）'));
    });
  }
  return { metricsByDate, parsedCount, yestVolDerivedCount, outOfRange };
}

// 5. 历史日收盘涨幅合并（纯内存）+ 计算区间涨幅行
//    原 fetchAndMergeHistoricalPct 的网络部分已拆到 fetchDailyWindow（与 daily_auc 并发）。
function mergeHistoricalAndBuildRange(constituents, expectedDates, today, metricsByDate, daily, logs) {
  const { dailyByCode, pctByDate, rangeDates, ok } = daily;
  const numcatCoveredDates = new Set(Object.keys(metricsByDate));
  const historicalDates = expectedDates.filter(d => d < today).sort();
  const phantomDates = historicalDates.filter(d => !numcatCoveredDates.has(d));
  if (phantomDates.length > 0) {
    logs.push('⚠️ numcat daily_auc 完全未返回以下历史交易日: ' + JSON.stringify(phantomDates));
  }
  if (!ok) return { phantomDates: phantomDates, rangeRows: [] };

  // ① 历史日 change_pct 合并（口径保持改造前不变：只覆盖历史日，今天不动）
  let mergedCount = 0;
  let phantomFilledCount = 0;
  historicalDates.forEach(d => {
    const pctMap = pctByDate[d] || {};
    if (metricsByDate[d]) {
      metricsByDate[d].forEach(m => {
        if (pctMap[m.code]) {
          m.change_pct = pctMap[m.code];
          mergedCount++;
        }
      });
    } else if (Object.keys(pctMap).length > 0) {
      metricsByDate[d] = constituents
        .filter(c => pctMap[c.code])
        .map(c => ({ stock: c.name, code: c.code, volume: '', yest_volume: '', change_pct: pctMap[c.code] }));
      phantomFilledCount += metricsByDate[d].length;
    }
  });
  logs.push('历史涨幅合并 ' + mergedCount + ' 条' + (phantomFilledCount > 0 ? '，补齐 daily_auc 完全缺失日期 ' + phantomFilledCount + ' 条' : ''));

  // ② 区间涨幅（T 腿 = 9:25 竞价涨幅；15:00 后手动补抓时为收盘涨幅）
  const rangeRows = buildRangePctRows(constituents, rangeDates, dailyByCode, metricsByDate, today, logs);
  return { phantomDates: phantomDates, rangeRows: rangeRows };
}

/**
 * [PLAN-A] 计算「近 N 个交易日区间涨幅」行（供写入 stock_range_pct）。
 * 口径与前端完全一致（复用 src/logic/auction/range-window.js）。
 */
function buildRangePctRows(constituents, rangeDates, dailyByCode, metricsByDate, today, logs) {
  if (!rangeDates || rangeDates.length === 0) return [];

  const auctionPctByCode = {};
  const changePctByCode = {};
  (metricsByDate[today] || []).forEach(m => {
    if (!m || !m.code) return;
    const a = parsePct(m.auc_pct_chg);
    if (a !== null) auctionPctByCode[m.code] = a;
    const c = parsePct(m.change_pct);
    if (c !== null) changePctByCode[m.code] = c;
  });

  const afterClose = beijingNow().getUTCHours() >= 15;
  const useAuctionLeg = isAuctionLegActive(today, today, afterClose);
  const tYmd = today.replace(/-/g, '');

  // 只做「取 T 腿」这一步（口径由 useAuctionLeg 决定）；窗口/复利/组装全部交给 range-window.buildRangeRows
  const tLegByCode = {};
  constituents.forEach(c => {
    if (!c || !c.code) return;
    let v;
    if (useAuctionLeg) {
      v = auctionPctByCode[c.code];
    } else {
      const dm = dailyByCode[c.code];
      v = dm && Object.prototype.hasOwnProperty.call(dm, tYmd) ? dm[tYmd] : changePctByCode[c.code];
    }
    if (v !== null && v !== undefined && isFinite(v)) tLegByCode[c.code] = Number(v);
  });

  // [RANGE-FULL-LEG 2026-09-11 / 次日继承票「十日涨幅不更新」根因修复]
  //   拿不到【当天 T 腿】的票一律【不写行】，而不是让 buildRangeRows 把它跳过 T 腿继续算。
  //   原因：跳过 T 腿会产出一条 days=窗口-1 的「残缺行」，它看起来有涨幅却系统性偏低；
  //   更糟的是前端 close-pct-cover 的 T 腿代数换腿会假定「已存值含竞价腿」而把它算得更错，
  //   并刷新 updated_at 使 worker 16:00 的降级通道认定「已是收盘口径」→ 错值被永久冻结。
  //   实测（2026-09-11）：国芳集团 只累乘历史 9 天 = 81.17%，换腿后 91.11%，正确应为 96.04%。
  //   不写行是安全的：前端 dragon-rank「云端没有该行」的兜底会重算，worker 16:00 整段重算也会补上。
  const eligibleTargets = [];
  let noTLegCount = 0;
  constituents.forEach(c => {
    if (!c || !c.code) return;
    if (tLegByCode[c.code] === undefined) { noTLegCount++; return; }
    eligibleTargets.push(c);
  });

  const built = buildRangeRows(eligibleTargets, rangeDates, dailyByCode, tLegByCode);
  const nowIso = new Date().toISOString();
  const rows = built.map(r => ({
    date: today,
    stock: r.stock,
    range_pct: Number(r.pct).toFixed(2),
    days: r.days,
    updated_at: nowIso
  }));
  logs.push('步骤5b：区间涨幅计算完成 ' + rows.length + '/' + eligibleTargets.length + ' 只（T 腿口径=' +
    (useAuctionLeg ? '9:25 竞价涨幅' : '当日收盘涨幅') + '）' +
    (noTLegCount > 0 ? '；' + noTLegCount + ' 只无当天 T 腿 → 本次不写行（交由权威整段重算补齐）' : ''));
  return rows;
}

// 6. 写入 market_metrics
// [LATENCY 2026-09-11] 原来是「for 日期 { for 字段形状桶 { await upsert } }」全串行，
//   实测单次 upsert ≈7s、十几批就是 1~2 分钟 —— 这是 9/11 拖到 09:29:56 的主因之一。
//   现在：① 形状桶跨【日期】合并（冲突键是 date,stock,scope，不同日期可以同批），
//        批次数从「日期数 × 桶数」降到「桶数」；② 同一批内并发写出；
//        ③ 调用方按 P0(今天) / P2(历史日) 分两次调用，保证今天先落库。
async function writeMetricsForDates(env, metricsByDate, dateFilter, nowIso, logs) {
  const buckets = {};
  let totalMetricsWritten = 0;
  let metricsWriteFailures = 0;
  const dateKeys = Object.keys(metricsByDate).filter(dateFilter);
  if (dateKeys.length === 0) return { totalMetricsWritten: 0, metricsWriteFailures: 0, dateKeys: [] };

  dateKeys.forEach(dateStr => {
    metricsByDate[dateStr].forEach(m => {
      const hasVolume = m.volume !== '';
      const hasYestVolume = m.yest_volume !== '';
      const hasChangePct = m.change_pct !== '';
      const hasAucPctChg = m.auc_pct_chg !== '';
      const hasUmVol = m.um_vol !== '';
      const hasOpenBidPct = m.open_bid_pct !== '';
      const hasAucVolRatio = m.auc_vol_ratio !== '';
      const hasAucTurnover = m.auc_turnover !== '';
      const shapeKey = (hasVolume ? 'v' : '') + (hasYestVolume ? 'y' : '') + (hasChangePct ? 'p' : '')
        + (hasAucPctChg ? 'a' : '') + (hasUmVol ? 'u' : '') + (hasOpenBidPct ? 'o' : '')
        + (hasAucVolRatio ? 'r' : '') + (hasAucTurnover ? 't' : '');
      const row = {
        date: dateStr,
        stock: m.stock,
        code: m.code,
        scope: 'auction',
        source: 'worker',
        updated_at: nowIso,
        updated_by: 'auto-fetch-worker'
      };
      if (hasVolume) row.volume = m.volume;
      if (hasYestVolume) row.yest_volume = m.yest_volume;
      if (hasChangePct) row.change_pct = m.change_pct;
      if (hasAucPctChg) row.auc_pct_chg = m.auc_pct_chg;
      if (hasUmVol) row.um_vol = m.um_vol;
      if (hasOpenBidPct) row.open_bid_pct = m.open_bid_pct;
      if (hasAucVolRatio) row.auc_vol_ratio = m.auc_vol_ratio;
      if (hasAucTurnover) row.auc_turnover = m.auc_turnover;
      if (!buckets[shapeKey]) buckets[shapeKey] = [];
      buckets[shapeKey].push(row);
    });
  });

  const jobs = Object.keys(buckets).map(shapeKey => {
    const rows = buckets[shapeKey];
    return upsertMarketMetrics(env, rows)
      .then(function () { return { ok: true, n: rows.length }; })
      .catch(function (e) {
        logs.push('  market_metrics 形状桶 ' + shapeKey + ' 写入失败: ' + e.message);
        return { ok: false, n: 0, err: e.message };
      });
  });
  const results = await Promise.all(jobs);
  results.forEach(function (r) {
    if (r.ok) totalMetricsWritten += r.n;
    else metricsWriteFailures++;
  });
  logs.push('  market_metrics 写入 ' + totalMetricsWritten + ' 行（' + dateKeys.length + ' 个日期 / ' +
    Object.keys(buckets).length + ' 个字段形状批，并发）');
  return { totalMetricsWritten, metricsWriteFailures, dateKeys };
}

// 7b. [COVERAGE 2026-11-28] 今天这批 market_metrics 行的「关键列覆盖率」统计。
//   纯内存统计，零请求、零额外延迟（不碰 9:26 硬指标）。
//   为什么必须有：2026-11-27 当天 auc_vol_ratio 是 0/65 整列空白，可日志里只有一句
//   ℹ️「四要素不全」，完整性汇总依旧是 ✅ ⇒ 用户 9:26 打开题材量比才发现选不出票。
//   ⇒ 覆盖率要进汇总（❌/⚠️）并写进 bidding_fetch_log，让「上游残响应」当场可见。
function buildTodayCoverage(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const count = (f) => {
    let n = 0;
    list.forEach(m => {
      if (!m) return;
      const v = (m[f] === undefined || m[f] === null) ? '' : m[f];
      if (String(v).trim() !== '') n++;
    });
    return n;
  };
  // ★ [VOL-COVERAGE 2026-12-03 用户报障「昨天12月2日没获取到昨日成交量」]
  //   12-02 的日志「竞价量 1 / 222、抢筹幅度 0」但完整性汇总仍打 ✅ —— 用户整天看不到
  //   竞价量 / 昨日成交量 / 抢筹幅度。⇒ 这四列必须和竞价量比一样进覆盖率与汇总。
  //   注意：volume=竞价量(万)、yest_volume=昨日成交量(万)，两者都来自上游 auc_vol；
  //   auc_vol=0 时解析器会「留空不写 0」（见 parseNumcatToMetrics 的假 0 守卫）。
  const countPositive = (f) => {
    let n = 0;
    list.forEach(m => {
      if (!m) return;
      const v = (m[f] === undefined || m[f] === null) ? '' : String(m[f]).trim();
      if (v === '' || v === '0' || v === '0.00' || Number(v) === 0) return;
      n++;
    });
    return n;
  };
  return {
    total: list.length,
    ratioFilled: count('auc_vol_ratio'),
    umVolFilled: count('um_vol'),
    openBidFilled: count('open_bid_pct'),
    volumeFilled: count('volume'),
    yestVolFilled: count('yest_volume'),
    // 竞价量/昨日成交量用「>0」口径：0 就等同上游未结算（假 0 已被解析器留空，这里兜脏历史行）
    volumePositive: countPositive('volume'),
    yestVolPositive: countPositive('yest_volume')
  };
}

// 7. 构建数据完整性汇总
//
// 🔴 [CLOUD-0927-HEAL 2026-11-11] 原版只看 3 项（今天这个「日期」在不在 daily_auc /
//    phantomDates / market_metrics 写入失败批次），**不看任何行数、不看量比覆盖、不看
//    stock_range_pct 有没有写进去、也不看组B 那些「非致命」读失败**。
//    结果：11-10 日志写着「✅ 数据完整性汇总」，但 9:26 仍要补 54 行、9:27 又得再兜一次；
//    运维拿着 ok=true + ✅ 根本看不出上游是残缺的（前端不读这个字段，纯日志，改它无副作用）。
//    ⇒ 补 4 条硬判据，让 ✅ 真的代表「上游够 9:26/9:27 用」。
function buildCompletenessSummary(today, missingDatesAfterNumcat, phantomDates, metricsWriteFailures, expectedDates, logs, extra) {
  const todayMissing = missingDatesAfterNumcat.includes(today);
  const x = extra || {};
  const summaryParts = [];
  if (todayMissing) summaryParts.push('❌ 今天(' + today + ')竞价数据缺失，需手动补抓');
  if (phantomDates.length > 0) summaryParts.push('⚠️ 历史日 volume/yest_volume 缺失: ' + phantomDates.join(', '));
  if (metricsWriteFailures > 0) summaryParts.push('❌ market_metrics 写入失败 ' + metricsWriteFailures + ' 个批次');
  // ① 今天竞价行情行数：9:26 / 9:27 的补位闸门以 RANGE20_MIN_TARGETS 为下限，
  //    低于它 ⇒ 那两趟会明确拒写，✅ 必须是假的。
  const todayRows = Number(x.todayMetricsRows);
  if (isFinite(todayRows) && todayRows < RANGE20_MIN_TARGETS) {
    summaryParts.push('❌ 今天 market_metrics 仅 ' + todayRows + ' 行（<' + RANGE20_MIN_TARGETS +
      '）⇒ 9:26 / 9:27 补位会拒写');
  }
  // ② 十日涨幅是否真的落库（题材量比的排序依据）
  const rangeRows = Number(x.rangeRows);
  if (isFinite(rangeRows) && rangeRows <= 0) {
    summaryParts.push('❌ 今天 stock_range_pct 写入 0 行 ⇒ 题材量比排序缺依据，等 9:27 自愈');
  } else if (x.rangeWriteFailed) {
    summaryParts.push('⚠️ 今天 stock_range_pct 部分批次写入失败');
  }
  // ③ 组B 非致命读失败：以前只散落在 logs 里，汇总仍是 ✅
  const groupBFail = Number(x.groupBReadFailures) || 0;
  if (groupBFail > 0) summaryParts.push('⚠️ 名单上游 ' + groupBFail + ' 路读取失败（已降级，名单可能不全）');
  // ④ 前一交易日龙头名册为空：设计上是「盘后无人打开看板」导致的，
  //    以前完全不可见，次日龙头组整组缺数据却没人知道（标 ⚠️ 不标 ❌，它可能是正常空）。
  if (x.dragonRosterEmpty === true) {
    summaryParts.push('⚠️ 前一交易日 dragon_leaders 为空 ⇒ 龙头组不进今日抓取名单（前端评选未执行或读失败）');
  }
  // ⑤ [COVERAGE 2026-11-28] 竞价量比【整列为空】—— 2026-11-27 事故的直接判据。
  //   用户后果不是「难看」，而是「不能买」：题材量比选股侧直接报错、当天选不出票。
  //   ⇒ 只要今天有行、而 auc_vol_ratio 一只都没有，就必须 ❌，⛔ 不许被「✅ 数据完整」盖住。
  const ratioTotal = Number(x.todayRatioTotal);
  const ratioFilled = Number(x.todayRatioFilled);
  if (isFinite(ratioTotal) && ratioTotal > 0) {
    if (ratioFilled === 0) {
      summaryParts.push('❌ 今天竞价量比(auc_vol_ratio) 0/' + ratioTotal +
        ' 整列为空 ⇒ 题材量比选股侧会报错；9:26/9:27 兜底若仍失败，需手动 /fetch?point=extras&today=1（1 次额度）');
    } else if (ratioFilled / ratioTotal < 0.6) {
      summaryParts.push('⚠️ 今天竞价量比仅 ' + ratioFilled + '/' + ratioTotal + ' 只非空（<60%，上游可能是残响应）');
    }
  }
  // ⑦ [VOL-COVERAGE 2026-12-03 用户报障] 竞价量 / 昨日成交量 / 抢筹幅度 整片为空也必须 ❌。
  //   12-02 现场：auc_vol 全为 0（上游未结算）⇒ 解析器留空不写；日志只有一句 ⚠️，
  //   完整性汇总照样 ✅，用户整天看到「竞价量 / 昨日成交量」空白却不知道要补。
  const volTotal = Number(x.todayVolumeTotal);
  const volPositive = Number(x.todayVolumePositive);
  if (isFinite(volTotal) && volTotal > 0 && isFinite(volPositive)) {
    if (volPositive === 0) {
      summaryParts.push('❌ 今天竞价量(volume，含昨日成交量) 0/' + volTotal +
        ' 整列为空 —— 上游 auc_vol 未结算（假 0 已被留空）⇒ 9:26 ladder26 / 9:27 snapshot 会重抓；' +
        '仍为空需手动 /fetch?point=morning 或点「获取当天竞价量」');
    } else if (volPositive / volTotal < 0.3) {
      summaryParts.push('⚠️ 今天竞价量仅 ' + volPositive + '/' + volTotal +
        ' 只 >0（<30%，上游 auc_vol 可能未结算完；昨日成交量同步受影响）');
    }
  }
  const obpTotal = Number(x.todayOpenBidTotal);
  const obpFilled = Number(x.todayOpenBidFilled);
  if (isFinite(obpTotal) && obpTotal > 0 && isFinite(obpFilled) && obpFilled === 0) {
    summaryParts.push('⚠️ 今天抢筹幅度(open_bid_pct) 0/' + obpTotal + ' 整列为空（上游未就绪；9:26/9:27 会再抓）');
  }
  // ⑧ [R30-MORNING 2026-12-21] 30 日涨幅必须按「当天名单 ∪ 行情」验收，不能只看宽池已有几百行。
  if (x.range30Ready === false) {
    const remaining = typeof x.range30Remaining === 'number' ? String(x.range30Remaining) : '未知';
    summaryParts.push('❌ 今天 30 日涨幅 close/auc 仍有 ' + remaining +
      ' 项未覆盖 ⇒ ready=false；09:26 Supabase / 09:27 Worker 会继续只补缺');
  }
  // ⑥ [COVERAGE 2026-11-28] 窗口只回 1 个交易日 —— 11-27 那份残响应的另一特征。
  const returnedDates = Number(x.numcatDatesReturned);
  const expectedN = Number(expectedDates && expectedDates.length);
  if (isFinite(returnedDates) && isFinite(expectedN) && returnedDates === 1 && expectedN >= 3) {
    summaryParts.push('⚠️ numcat 本次只返回 1 个交易日（窗口 ' + expectedN +
      ' 天）⇒ 历史行本轮未刷新，大概率是上游残响应（次日窗口重刷会补）');
  }
  const completenessSummary = summaryParts.length > 0 ? summaryParts.join('；') : '✅ 本次 ' + expectedDates.length + ' 个交易日数据完整';
  logs.push('数据完整性汇总: ' + completenessSummary);
  return { completenessSummary, todayMissing };
}

/**
 * [AUC-SANE 2026-10-12 用户口径] 【越界竞价涨幅】的真值修复（只处理【今天】）。
 *
 * 用户原话：「你要么直接改上游自动获取数据那里，要谨慎改，把那个时代万恒的竞价涨幅 16.7%
 *   彻底从根源解决掉，这样就不会错误选择紫竹高科龙二了。导致真的龙一没有被选到。」
 *
 * 三条链路，复用既有实现、零新增数据源（§6 §32）：
 *   ① 解析时已把越界值【丢弃】（≈库内该字段留空）；
 *   ② 本函数调 runTodaySnapshotPatch —— 那是「同花顺竞价快照补当日字段」的既有唯一实现
 *      （免费、不限次数、自带「服务端日期 == 今天 + data_status=final」双重闸门）；
 *      它只补「库内为空」的字段 ⇒ 恰好只补上被我们丢空的那几个（幂等，绝不覆盖已有值）；
 *   ③ 从库里【重读】这几个字段回内存 metricsByDate ⇒ 紧随其后的区间涨幅(T 腿)用的是真值。
 *   ★ ③ 的入库口径 = **同花顺给什么就写什么**（权威源，即使仍超涨跌停幅度也照写 ——
 *     那只能是新股上市前 5 个交易日不设限，如实入库；详见本函数内 [AUC-SANE-FIX] 注释）。
 *     ⛔ 绝不对权威源的值二次丢弃：那会把【真数据】变成空数据（原实现如此，已纠正）。
 *
 * ⚠️ 为什么必须回内存（而不是只写库就完）：`stock_range_pct` 的 T 腿取自
 *   `metricsByDate[today]` 的 auc_pct_chg（见 buildRangePctRows）。只修库不回内存，
 *   今天的 T 腿依旧是「空」⇒ 该股今天没有十日涨幅 ⇒ 前端 dragon-rank 在早盘
 *   09:00~09:45 有 morningGuard（连本地重算都不跑）⇒ 龙位算不出来 ⇒ **真龙一照样选不到**。
 *
 * ⛔ 放在 P0（今天的 market_metrics）落库【之后】：P0 是 9:26 硬指标的关键路径，
 *    本函数要发一次同花顺请求（慢调用超时 10s），绝不能挡在它前面。
 * ⛔ 整段 try/catch：任何失败都只留日志，最坏结果 = 该字段本次留空
 *    （下一轮 / 16:00 close 的同花顺补漏会再试一次；§10 宁缺勿错），
 *    绝不让「修复失败」演变成「整轮早盘抓取失败」。
 *
 * @param {object} env worker env
 * @param {object} metricsByDate 内存解析结果（会被【就地修改】）
 * @param {string} today 北京今天 YYYY-MM-DD
 * @param {Array<{date:string,code:string,name:string,pct:number}>} outOfRange 越界登记表
 * @param {string[]} logs
 * @returns {Promise<{wanted:number, fixed:number}>} 仅用于结果上报
 */
async function repairOutOfRangeAucPct(env, metricsByDate, today, outOfRange, logs) {
  const list = (outOfRange || []).filter(x => x && x.date === today && /^\d{6}$/.test(String(x.code || '')));
  if (list.length === 0) return { wanted: 0, fixed: 0 };
  try {
    // ② 复用既有同花顺补漏（只补「空」字段 → 只补我们刚丢空的那几个）
    const snap = await runTodaySnapshotPatch(env, { logs: logs });
    if (!snap || !snap.ok || snap.patched === 0) {
      logs.push('[AUC-SANE] ⚠️ 越界真值补写未生效（patched=' + ((snap && snap.patched) || 0) + '）→ ' +
        list.map(x => x.name).join('、') + ' 的竞价涨幅本次留空（§10 不猜值）；' +
        '趋势图该点为空，选股按「无竞价涨幅」处理（不会被误判成一字）');
      return { wanted: list.length, fixed: 0 };
    }
    // ③ 从库重读 → 回内存（只认本次真补上的那些 code）
    const rows = await readMarketMetricsSnapshotFieldsForDate(env, today);
    const byCode = new Map();
    (rows || []).forEach(r => { if (r && r.code) byCode.set(String(r.code).trim(), r); });
    const todayRows = metricsByDate[today] || [];
    const rowByCode = new Map();
    todayRows.forEach(m => { if (m && m.code) rowByCode.set(String(m.code).trim(), m); });
    let fixed = 0;
    const fixedNames = [];
    const stillBad = [];
    const authoritativeOut = [];
    list.forEach(x => {
      const r = byCode.get(String(x.code));
      const v = r ? String(r.auc_pct_chg || '').trim() : '';
      if (!v) { stillBad.push(x.name); return; }
      // 🔴 [AUC-SANE-FIX 2026-10-12] 这里【故意不再】对同花顺的值重复过闸门（原实现见 git 历史）。
      //   理由（全库 54914 行实测）：本闸门唯一的「假阳性」类别 = 新股/次新股【上市后前 5 个交易日
      //   不设涨跌幅限制】（全面注册制后主板同样适用）—— 全库恰好 6 行，全部是真值：
      //     长裕集团 603407 05-12 −12.89%（05-11 首日 +562.63%）
      //     嘉德利   603435 05-22 +458.38% / 05-25 −15.41%（05-22 首日 +710.15%）
      //     惠康科技 001237 05-22 +87.74%  / 05-25 −11.45%（05-22 首日 +109.91%）
      //     托伦斯   301583 07-10 +800.00%（创业板首日 +858.85%）
      //   ★ 关键区分：numcat 与同花顺是【两条独立链路】。前者可疑 ⇒ 可以丢（随后由本次补写换真值）；
      //     后者是权威源 ⇒ 它写多少就是真值多少，**再越界也只能如实入库**（这不是「猜」，是照抄权威源，§10）。
      //   ⚠️ 与「不被误判成一字」解耦：那道闸门在前端 limit-up.js#isAucPctOutOfRange 单独把守，
      //     本处只负责「把库里的值修对」，绝不因为「怕误判」而丢真数据（原实现正是这么丢的，已纠正）。
      const m = rowByCode.get(String(x.code));
      if (m) {
        m.auc_pct_chg = v;
        fixed++;
        fixedNames.push(x.name + '→' + v);
        if (isAucPctOutOfRange(v, x.code, x.name)) authoritativeOut.push(x.name + '=' + v);
      }
    });
    logs.push('[AUC-SANE] ✅ 越界竞价涨幅已用同花顺快照取回真值 ' + fixed + '/' + list.length + ' 只：' +
      fixedNames.join('、') + (stillBad.length > 0 ? '；仍留空：' + stillBad.join('、') : ''));
    if (authoritativeOut.length > 0) {
      logs.push('[AUC-SANE] ℹ️ 其中 ' + authoritativeOut.length + ' 只按权威源如实采纳（仍超涨跌停幅度 ⇒ ' +
        '只可能是新股上市前 5 个交易日不设限，已入库、⛔ 未被误丢）：' + authoritativeOut.join('、'));
    }
    return { wanted: list.length, fixed: fixed };
  } catch (e) {
    logs.push('[AUC-SANE] ❌ 越界真值修复失败（不影响本轮其它数据）: ' + (e && e.message ? e.message : String(e)));
    return { wanted: list.length, fixed: 0 };
  }
}

// 主流程
export async function runMorning(env) {
  const logs = [];
  const _t0 = Date.now();
  // [LATENCY 2026-09-30] 埋点带上北京时钟：这一步是给「落库日志」看的（见 index.js），
  //   以后排查「9:26 为什么没数据」不用再从 created_at 反推 UTC 偏移。
  const mark = (label) => { logs.push('⏱ ' + label + ' +' + (Date.now() - _t0) + 'ms @' + bjClock()); };
  const today = beijingToday();
  const cache = createRunCache();
  logs.push('today=' + today + ' 启动@' + bjClock() + '（P0 硬截止 ' + P0_DEADLINE_LABEL + '，剩余 ' +
    Math.round(p0DeadlineLeftMs() / 1000) + 's）');

  // [KEY-FALLBACK 2026-09-28] 回显 key 候选链：主账号 → 小号。
  //   小号 Secret 没配 = 兜底静默失效，必须在日志里一眼看见（§10 禁止静默失败）。
  const _keys = configuredKeys(env);
  logs.push('🔑 猫抓 key 候选链: ' + (_keys.length
    ? _keys.map(k => k.name + '(' + maskKey(k.key) + ')').join(' → ') +
      (_keys.length > 1 ? '｜主账号额度用尽会自动退回小号' : '｜⚠️ 只配了 1 把 key：主账号用尽则无兜底')
    : '（无！请设置 Secret NUMCAT_API_KEY）'));

  const skipResult = await checkTradingDay(env, today, cache, logs);
  if (skipResult) return skipResult;

  // ---- P0-① 名单（并行取数，写完即可让前端看到当天的票）----
  const watchlistResult = await fetchAndWriteWatchlist(env, today, cache, logs);
  if (watchlistResult.error) {
    return { ok: false, today, error: watchlistResult.error, logs };
  }
  // [CLOUD-0927-HEAL 2026-11-11 §10] 组B 诊断由 fetchAndWriteWatchlist 显式带出（该函数内的
  //   settled 结果是局部作用域，这里⛔ 不能直接引用，否则 ReferenceError 整轮早盘崩）。
  const { constituents, watchlistRows, nowIso, ladderDegraded, ladderCount,
    groupBReadFailures, dragonRosterEmpty, prevDay } = watchlistResult;
  mark('名单落库' + (ladderDegraded ? '（⬇️ 降级：名单源不可用）' : ''));

  // ---- P0-② 竞价 daily_auc 与 收盘 daily【并发】（两者互不依赖）----
  const [numcatResult, dailyResult] = await Promise.all([
    fetchNumcatWithRetry(env, constituents, today, cache, logs),
    // 预期交易日在这里也要用到，先拿一次（memo 后几乎零成本）
    recentTradingDays(cache, env, today, CONFIG.NUMCAT_RECENT_DAYS)
      .then(expected => fetchDailyWindow(env, constituents, today, expected, cache, logs))
  ]);
  mark('numcat 取数完成');

  if (numcatResult.error) {
    return { ok: false, today, error: numcatResult.error, logs };
  }
  const { expectedDates, items, fields, missingDatesAfterNumcat, extras } = numcatResult;

  const { metricsByDate, yestVolDerivedCount, outOfRange } = parseNumcatToMetrics(items, fields, constituents, logs, today);

  // ---- P0-③ 【今天】的 market_metrics 立刻落库 —— 不等区间涨幅、不等历史日 ----
  // 正确性：历史日合并只改 d < today 的行，今天的行在此刻已是最终值
  // （change_pct = auc_pct_chg 的 9:25 竞价副本，正是早盘口径）。
  const todayWrite = await writeMetricsForDates(env, metricsByDate, d => d === today, nowIso, logs);
  mark('今天 market_metrics 落库 ' + todayWrite.totalMetricsWritten + ' 行');
  // [AUC-SANE 2026-10-12] 「是否顶穿 9:26 硬指标」必须在【P0 落库这一刻】判定。
  //   原实现放在 return 前算（那时后面还跑过 P1/P2/P3 + 越界修复），会把「后续步骤慢」
  //   误报成「P0 顶穿」——那正是排障日志里最不能失真的一个字段。
  const p0Overrun = todayWrite.totalMetricsWritten > 0 && bjSecondsOfDay() > P0_DEADLINE_BJ_SEC;

  // ---- P0-③a [R30-MORNING 2026-12-21] 当天名单 30 日涨幅立即补缺 ----
  // 09:05/09:20 的宽池不可能包含 09:25 才首次出现的票；必须在这条已经成功的 morning 主流程里直接补，
  // 而不是等另一条可能未投递的 Cloudflare cron。已有行不覆盖，正常日只读确认后秒退。
  let range30 = { ok: false, ready: false, written: 0, remaining: null, logs: ['[r30-morning] 未执行'] };
  try {
    range30 = await runRange30OpenFill(env, {
      date: today, logs: [], maxStocks: 40
    });
    (range30.logs || []).forEach(l => logs.push('[r30-morning] ' + l));
    mark('30日涨幅当天名单补缺 ready=' + (range30.ready === true) + ' 写入=' + (range30.written || 0));
  } catch (e) {
    range30 = {
      ok: false, ready: false, written: 0, remaining: null,
      logs: ['[r30-morning] 异常: ' + ((e && e.message) || e)]
    };
    logs.push(range30.logs[0]);
  }

  // ---- P0-③b [COVERAGE 2026-11-28] 落库后的覆盖率硬校验（纯内存统计，零请求）----
  //   判据落地在 buildCompletenessSummary ⑤⑥：整列为空 ⇒ ❌，窗口只回 1 天 ⇒ ⚠️。
  const todayCov = buildTodayCoverage(metricsByDate[today]);
  logs.push('今天列覆盖率（' + todayCov.total + ' 行）: 竞价量比 ' + todayCov.ratioFilled +
    '｜未匹配量 ' + todayCov.umVolFilled + '｜抢筹幅度 ' + todayCov.openBidFilled +
    '｜竞价量 ' + todayCov.volumeFilled + '（>0: ' + todayCov.volumePositive + '）' +
    '｜昨日成交量 ' + todayCov.yestVolFilled + '（>0: ' + todayCov.yestVolPositive + '）');
  if (todayCov.total > 0 && todayCov.ratioFilled === 0) {
    logs.push('❌ 今天竞价量比整列为空（0/' + todayCov.total + '）⇒ 题材量比选股侧会报错、当天选不出票；' +
      '上游本次大概率是残响应（见下方 9:26/9:27 兜底与 P3 补漏日志）');
  }

  // ---- P0-④ [AUC-SANE 2026-10-12] 越界竞价涨幅的真值修复（只在检测到越界时才付代价）----
  //   必须在 P1（区间涨幅）之前：T 腿取自 metricsByDate[today].auc_pct_chg，
  //   修晚了该股今天就拿不到十日涨幅 ⇒ 龙位算不出 ⇒ 真龙一照样被漏选（见函数头长注释）。
  //   ⛔ 已落在 P0 落库之后，不占用 9:26 硬指标的关键路径。平时零请求、零耗时。
  const aucRepair = await repairOutOfRangeAucPct(env, metricsByDate, today, outOfRange, logs);
  if (aucRepair.wanted > 0) mark('越界竞价涨幅修复 ' + aucRepair.fixed + '/' + aucRepair.wanted);

  // ---- P1 历史日合并 + 10 日区间涨幅（纯内存计算后落库）----
  const { phantomDates, rangeRows } = mergeHistoricalAndBuildRange(constituents, expectedDates, today, metricsByDate, dailyResult, logs);

  let rangeWritten = 0;
  let rangeWriteFailed = false;
  if (rangeRows.length > 0) {
    try {
      await upsertStockRangePct(env, rangeRows);
      rangeWritten = rangeRows.length;
      logs.push('步骤6：stock_range_pct 写入 ' + rangeWritten + ' 行');
    } catch (e) {
      rangeWriteFailed = true;
      logs.push('❌ stock_range_pct 写入失败: ' + e.message);
    }
  } else {
    logs.push('⚠️ 区间涨幅无结果可写（numcat daily 不可用或名单为空），本次 stock_range_pct 未更新');
  }
  mark('区间涨幅落库');

  // ---- P2 历史日 market_metrics（允许晚一点，不阻塞今天的可用性）----
  const histWrite = await writeMetricsForDates(env, metricsByDate, d => d !== today, nowIso, logs);
  mark('历史日 market_metrics 落库 ' + histWrite.totalMetricsWritten + ' 行');

  // ---- P3 竞价四要素补漏（保留为「零请求」安全网，最后跑，绝不挡在 P0 前面）----
  // [QUOTA 2026-09-11] 这一步以前带 dates:[today] 会真发一次猫抓请求，但**今天能拿到的四要素
  // 在 P0 写入时就已经落库了**（P0 按当次响应如实写：有就写、没有就空）⇒ 再补一次等于
  // 复写同样的值，最坏情况是白烧 1 次额度/天（占日额度 1/10）。
  // ⚠️ [EXTRAS-TRUTH 2026-11-05] 这里旧文案写的是「猫抓对当日行永远不返回四要素」——**不成立**
  // （11-05 实测 9:25 写入的 58 只 58/58 全带 auc_vol_ratio）。结论（默认不回补今天）不变，
  // 但理由要换成上面这句「P0 已经写过」，而不是「反正拿不到」。
  // 现在 runAuctionExtrasPatch 默认 includeToday=false：dates 只剩今天
  // → 立即零请求返回，只留一条日志。
  // 结算后的缺口由 16:00 close（自动排除今天）与次日早盘窗口重刷补齐。
  // 保留这个调用点是刻意的：万一哪天 P0 那轮没跑成，这里仍能按需补一次。
  let extrasPatched = 0;
  if (extras && !extras.ok) {
    try {
      const ex = await runAuctionExtrasPatch(env, { logs: logs, dates: [today] });
      extrasPatched = ex.patched || 0;
    } catch (e) {
      logs.push('竞价四要素补漏失败（非致命）: ' + e.message);
    }
    mark('竞价四要素补漏 ' + extrasPatched + ' 行');
  }

  const metricsWriteFailures = todayWrite.metricsWriteFailures + histWrite.metricsWriteFailures;
  const totalMetricsWritten = todayWrite.totalMetricsWritten + histWrite.totalMetricsWritten;
  const dateKeys = todayWrite.dateKeys.concat(histWrite.dateKeys);

  // [CLOUD-0927-HEAL 2026-11-11] 组B 的五路并行读以前失败只散落在 logs 里，汇总仍打 ✅；
  //   这里把「几路读失败」和「龙头名册为空」也变成汇总判据（§10 失败可见）。
  const { completenessSummary, todayMissing } = buildCompletenessSummary(
    today, missingDatesAfterNumcat, phantomDates, metricsWriteFailures, expectedDates, logs,
    {
      todayMetricsRows: todayWrite.totalMetricsWritten,
      rangeRows: rangeWritten,
      rangeWriteFailed: !!rangeWriteFailed,
      groupBReadFailures: groupBReadFailures,
      dragonRosterEmpty: dragonRosterEmpty,
      // [COVERAGE 2026-11-28] 今天关键列的覆盖率 + 本次真正回了几个交易日
      todayRatioFilled: todayCov.ratioFilled,
      todayRatioTotal: todayCov.total,
      // [VOL-COVERAGE 2026-12-03] 竞价量 / 昨日成交量 / 抢筹幅度 也必须进完整性汇总
      todayVolumePositive: todayCov.volumePositive,
      todayVolumeTotal: todayCov.total,
      todayOpenBidFilled: todayCov.openBidFilled,
      todayOpenBidTotal: todayCov.total,
      range30Ready: range30.ready === true,
      range30Remaining: range30.remaining,
      numcatDatesReturned: expectedDates.length - missingDatesAfterNumcat.length
    }
  );
  if (groupBReadFailures > 0) {
    logs.push('⚠️ 名单上游读取失败 ' + groupBReadFailures + ' 路（降级不中断，但今日抓取名单可能不全）');
  }
  if (dragonRosterEmpty) {
    logs.push('⚠️ 前一交易日(' + (prevDay || '-') + ') dragon_leaders 为空 ⇒ ' +
      '龙头组不进今日抓取名单；名册由前端在收盘后评选，⛔ 电脑关机时这是已知边界');
  }

  // ---- P4 名单自愈（只在降级轮执行）----
  // 放在 P0/P1/P2/P3 之后：竞价数据/区间涨幅已经全部落库，这一步再慢也不会顶穿 9:26 硬指标。
  // ① 名单源在这几十秒内恢复 ⇒ 写今天真实 883410 名单；
  // ② 仍不可用 ⇒ ⛔ 不写任何名单（严格空着），保持 ladderDegraded=true，第一页显示 `名单源不可用`。
  //
  // ★★ [NO-FALLBACK 2026-12-07 用户口径 · 反转 2026-11-06 的 LADDER-FALLBACK]
  //   用户原话：「如果抓不到数据，就要空着……把昨天和明天的最近多板合并才算出当天完整数据，
  //   但那只是历史复盘时用，当天实时抓取是不能这样的，不然就会搞混数据源。」
  //
  //   🔴 11-06 那次为什么写兜底：当天 883410 全挂 ⇒ 常规组整块空白 ⇒ 用户报障「没有票」，
  //      于是放宽成「读前一日正式成员兜底（source=worker-fallback）」。
  //   🔴 12-07 实测后果：883410 超时 ⇒ 落库 187 行【前一交易日 12-04 的名单】，
  //      第一页源条数显示 `名单源不可用`，但常规组仍显示 187 只 ⇒ 与会同花顺软件的真实数量对不上，
  //      名单里全是昨天的票 ⇒ 复盘/选股全部基于错误数据源。混数据源比空着更危险。
  //   ✅ 现在：抓不到就空着。空着是"如实告知没有"，兜底是"假装有但其实是昨天的"。
  //      要补名单走手动入口 `/fetch?point=ladder`（只在 883410 恢复时写真实名单，从不写兜底）。
  //   ⚠️ 若将来又出现「常规组空白」报障，⛔ 不许改回写兜底；正解是修 883410 取数链路
  //      （超时/重试/上游可用性），而不是用别日名单冒充今日。
  let ladderHeal = null;
  if (ladderDegraded) {
    try {
      // ★ [NO-FALLBACK 2026-12-07 用户口径] ⛔ 绝不写「前一日名单」冒充今天（混数据源）。
      //   抓不到 883410 ⇒ 名单留空 ⇒ 前端常规组空着、第一页显示「名单源不可用」。
      ladderHeal = await healLadderWatchlist(env, {
        today: today,
        logs: logs
      });
      mark('名单自愈 ' + (ladderHeal.recovered ? '真实名单' : '未补'));
    } catch (e) {
      logs.push('❌ 名单自愈异常（非致命，竞价数据不受影响）: ' + (e && e.message ? e.message : String(e)));
    }
    if (!ladderHeal || !ladderHeal.ok) {
      logs.push('⬇️ 降级运行：883410 名单源不可用且本轮名单自愈未成功；竞价数据已正常落库。' +
        '上游恢复后可手动补跑 /fetch?point=ladder（只补名单，不重算行情、不烧猫抓额度）。');
    }
  }
  const finalLadderCount = ladderHeal && ladderHeal.recovered ? ladderHeal.ladderCount : ladderCount;
  const finalLadderDegraded = ladderDegraded && !(ladderHeal && ladderHeal.recovered);
  const finalWatchlistRows = watchlistRows.length + (ladderHeal ? ladderHeal.written : 0);
  // ★ [NO-FALLBACK 2026-12-07] 兜底名单能力已删除，ladderHeal 只有「真实名单 / 未补」两种结果。
  const ladderNote = !ladderDegraded ? ''
    : (ladderHeal && ladderHeal.recovered)
      ? '✅ 名单源二次尝试已恢复（真实 883410 ' + finalLadderCount + ' 只）；'
      : '⬇️ 降级运行（883410 名单源不可用 ⇒ 今日名单留空，未用别日名单冒充）；';

  logs.push('完成: auction_watchlist ' + finalWatchlistRows + ' 行, market_metrics ' + totalMetricsWritten + ' 行, stock_range_pct ' + rangeWritten + ' 行');
  mark('全流程结束');
  // [LATENCY 2026-09-30] 把「是否顶穿 9:26」直接算成布尔值放进结果，
  //   由 index.js 落库到 bidding_fetch_log，排查时一眼可判（不用再换算 UTC）。
  // [LATENCY 2026-09-30] 「是否顶穿 9:26」已在 P0 落库那一刻算好（见 P0-③ 之后），
  //   这里不再重算 —— 否则会把 P1/P2/P3/越界修复耗时误报成「P0 顶穿」（排查时最不能失真的字段）。
  logs.push(p0Overrun
    ? '🔴 P0 落库时刻已晚于硬截止 ' + P0_DEADLINE_LABEL + '（9:26 硬指标未达成）'
    : '🟢 P0 落库时刻达标（硬截止 ' + P0_DEADLINE_LABEL + '）');
  return {
    ok: metricsWriteFailures === 0 || totalMetricsWritten > 0,
    today,
    // [LADDER-SRC 2026-11-03 用户口径] 同花顺「最近多板」(883410) 源数据条数 —— 前端第一页直接显示，
    //   用户拿它对齐炒股软件。⚠️ 与 constituentsCount（并入打标签/龙头后的抓取名单）是两个数。
    ladderCount: finalLadderCount,
    constituentsCount: constituents.length,
    numcatItems: items.length,
    metricsDates: dateKeys.length,
    metricsWritten: totalMetricsWritten,
    todayMetricsWritten: todayWrite.totalMetricsWritten,
    // [COVERAGE 2026-11-28] 今天竞价量比覆盖率（进 bidding_fetch_log.detail，事后可核验）
    todayRatioFilled: todayCov.ratioFilled,
    todayRatioTotal: todayCov.total,
    todayUmVolFilled: todayCov.umVolFilled,
    todayOpenBidFilled: todayCov.openBidFilled,
    numcatDatesReturned: expectedDates.length - missingDatesAfterNumcat.length,
    numcatExpectedDates: expectedDates.length,
    elapsedMs: Date.now() - _t0,
    p0Overrun: p0Overrun,
    finishedAtBj: bjClock(),
    rangeWritten: rangeWritten,
    rangeWriteFailed: rangeWriteFailed,
    range30: range30,
    range30Ready: range30.ready === true,
    range30Written: range30.written || 0,
    range30Remaining: typeof range30.remaining === 'number' ? range30.remaining : null,
    range30AuctionReady: range30.auctionReady === true,
    yestVolDerived: yestVolDerivedCount,
    metricsWriteFailures: metricsWriteFailures,
    expectedDates: expectedDates,
    todayDataMissing: todayMissing,
    historicalDatesMissingFromNumcat: phantomDates,
    // 竞价四要素在「当日」拿不到是猫抓的既定行为，这里只做可观测性上报，不影响 ok
    auctionExtrasToday: (extras && extras.filled + '/' + extras.total) || '0/0',
    extrasPatched: extrasPatched,
    // [AUC-SANE 2026-10-12] 竞价涨幅越界闸门的可观测性：0 = 本次上游数据干净（常态）
    aucPctOutOfRange: outOfRange.length,
    aucPctRepaired: aucRepair.fixed,
    ladderDegraded: !!finalLadderDegraded,
    // [NO-FALLBACK 2026-12-07] 兜底名单能力已删除；ladderHealFallback 恒 false，仅兼容旧日志读取方。
    ladderHealRecovered: !!(ladderHeal && ladderHeal.recovered),
    ladderHealFallback: false,
    ladderHealWritten: ladderHeal ? ladderHeal.written : 0,
    watchlistRowsWritten: finalWatchlistRows,
    completenessSummary: ladderNote + completenessSummary,
    logs
  };
}
