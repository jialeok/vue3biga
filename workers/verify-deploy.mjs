// [FAKE-GREEN 2026-11-06] 部署后线上复核
//   CI 报 success ≠ Cloudflare 真的换了脚本。曾出现过：wrangler 因 Node 20 直接退出，
//   但 `... | tee` 返回 0 ⇒ 三个 job 全绿、线上仍是旧版（2 条 cron、无新函数）。
//   本脚本直接读 Cloudflare API 的「线上脚本内容」+「线上 cron」，断言与仓库 toml 一致。
//
//   本地也能跑：
//     CLOUDFLARE_API_TOKEN=xxx CLOUDFLARE_ACCOUNT_ID=xxx node workers/verify-deploy.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOKEN = process.env.CLOUDFLARE_API_TOKEN || process.env.CF_TOKEN;
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || process.env.CF_ACCOUNT;
const SCRIPT = 'bidding-auto-fetch';
const API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/${SCRIPT}`;

if (!TOKEN || !ACCOUNT) {
  console.error('::error::缺少 CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID');
  process.exit(1);
}

// toml 的 [triggers] 是唯一真相；从文件读，避免复核脚本与 toml 各写一份迟早漂移
function expectedCrons() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const toml = fs.readFileSync(path.join(here, 'wrangler-bidding-auto-fetch.toml'), 'utf8');
  const m = /crons\s*=\s*\[([^\]]+)\]/.exec(toml);
  if (!m) throw new Error('wrangler-bidding-auto-fetch.toml 里找不到 [triggers] crons');
  return [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1]).sort();
}

// 本次上线必须能在【线上脚本】里看到的标识符。
// ⛔ 只写本轮新增、且线上目前确实没有的项 —— 才能证明真的换了版本，而不是读到缓存旧脚本。
const REQUIRED = [
  // ★★ [LEGS/R30-CLOUD 2026-11-20] 本轮新增的四个硬证据（全是打包后仍在产物里的实体）：
  //   函数名（被 index.js 调用，压缩不删）+ 日志前缀 / src 标记的字符串字面量。
  //   ⛔ 不能用注释里的字：esbuild 会删注释，那样就证明不了线上真的换了版本。
  'runRange30Fill',          // 30 日涨幅：Worker 9:26 填空 + 16:03 收盘覆盖
  'fillLegsFromKline',       // 20 日涨幅：腿不足时用同花顺批量日线在云端补腿
  '[legs-fill]',             // 补腿日志（可观测「新面孔为什么空白」）
  '[r30-fill]',              // 30 日补位日志（可观测「Actions 漂移」后谁接了盘）
  'fuyao_kline',             // 新腿来源标记（与 metrics_close / 本机 metrics 区分）
  'historical-batch',        // 批量日线接口（10 只/批，0 配额打穿）
  'runLadderRecheck',       // 9:26 最近多板 883410 二次确认 + 猫抓补新进票
  'runRange20Prefill',      // 9:26 云端补 20 日涨幅（0 上游请求）
  'runDailyLegsHeal',       // 逐日腿云端补齐，替掉本机 08:00 定时任务
  'isRetriableFuyaoError',  // 883410「Data source unavailable」现在会被重试
  'ladder26',               // 新 cron 分发点
  'metrics_close',          // 云端收盘腿标记（本机脚本写的是 src='metrics'）
  'runBiddingCloseWrite',   // [2026-11-07] 竞价变化看板「收盘」列纯云端幂等落库
  'computeBiddingCloseValues', // 收盘取值口径：前端 / Worker 共用同一份纯函数
  'runJiwangCloseWrite',    // [2026-11-08] 昨收盘结果(跌:涨) 云端落库 + 10 日窗口回补
  'alignWindowTargets',     // 用真实交易日窗口推「下一交易日」，0 额外请求
  // [JIWANG-MON 2026-11-23] 「每到周一三个字段全空」的两个缺陷修复证据：
  //   ① pickWindowRows   —— 盘中(<15:05)的「今天」整行剔除，⛔ 不把盘中家数当收盘值写进明天；
  //   ② skipIfTodayFilled —— 9:27 兜底轮前置判「今天已有值 ⇒ 0 次猫抓」，对象键压缩后仍在。
  'pickWindowRows',
  'skipIfTodayFilled',
  // [2026-11-10] 20 日涨幅逐日腿改 Range 分页（根治 limit=1000 静默截断 ⇒ 冰山冷热迟到）。
  // ⚠️ 它是 supabase-write.js 错误消息里的字符串字面量 ⇒ 打包/压缩后仍在线上脚本里，
  //    能硬证明这次真的换了版本（⛔ 别换成注释里的标记，注释会被 esbuild 删掉）。
  '[R20-LEGS-PAGED]',
  // [2026-11-11] 9:27 云端自愈 cron + 20 日涨幅二次补缺 + 半截名单闸门。
  //   ⚠️ 字符串字面量（在 index.js 的 console.log / range20-prefill.js 的日志里），
  //      注释会被 esbuild 删掉，只有它能证明「这一版真的上线了」。
  //   ⚠️ cron 条数由 expectedCrons() 直读 toml 断言，不需要在这里列第 4 条。
  '[CLOUD-0927-HEAL]',
  // [ABN-DEV 2026-11-14] 官方「对应指数」逐日腿（market_metrics, scope='index'），
  //   closepost(16:03) 独立一轮写入 —— 前端「交易所偏离值」的唯一云端来源。
  //   ⚠️ 两条都是「打包后仍在产物里」的实体：函数名（跨文件被 index.js 调用，压缩不删）
  //      + 日志前缀字面量（⛔ 不能用注释，esbuild 会删）。
  'runIndexLegsWrite',
  '[index-legs]',
  // [DDL-LEG / RANGE20-RATIO-HEAL 2026-11-11] 第二批：DDL 已把主键改成 (date,stock,leg)，
  //   线上脚本必须同时具备「写结果表带 leg」和「9:26 补抓覆盖当日全部缺量比行」。
  //   ⚠️ 全部是【字符串字面量 / 不被 mangle 的属性名】，打包压缩后仍在线上脚本里；
  //      注释会被 esbuild 删掉，⛔ 别拿注释里的标记来断言。
  //   缺第 1 项 ⇒ 9:26/9:27 r20-prefill 全部 400/42P10 ⇒ 当天结果表 0 行 ⇒ 出票慢；
  //   缺后两项 ⇒ 20 日补位票（青岛食品）全天没有竞价量比。
  'on_conflict=date,stock,leg',
  'includeAllRows',
  'readCodesFromMetricsByNames',
  // [LADDER26-TIMING 2026-11-12] 用户硬指标「9:26 完成、不超过 9:27」的度量必须上线。
  //   实测缺口：11-09/10/11 三天的 ladder26 记录里 elapsedMs / finishedAtBj 全是 null
  //   ⇒ 「是否超 9:27」无从核对；猫抓补量比也只有条数、没有补写名单。
  //   ⚠️ 前者是 console.log 的字符串字面量，后者是不被 mangle 的对象字段名。
  'ladder26 时序:',
  'deadlineBj',
  // [AUC-RATIO-0927 2026-11-12] 9:27 必须兜一次竞价量比 —— 9:25/9:26 两次猫抓一旦都失手，
  //   量比就要等到 16:30 收盘才回填，竞价期间用户看到的是一只没有量比的补位票（11-11 青岛食品）。
  //   ⚠️ 前者是 console.log 的字符串字面量，后者是持久化字段名（都不被 mangle）。
  '[AUC-RATIO-0927]',
  'aucRatioWritten',
  // [LD-CLOUD 2026-11-13] 第二十五条「总龙分歧」云端预计算（9:27 intraday + 16:00 close）。
  //   缺这些 ⇒ 前端读不到 tvrb_leader_diverge 的行，「二次分歧 ⇒ 等同退潮」永久不生效，
  //   而且不会有任何报错（前端按 §11 静默退回旧口径）。
  //   ⚠️ 'runLeaderDivergeDays' 是函数名（wrangler 不 mangle），'divergedays' 是分发点字符串，
  //      'tvrb_leader_diverge' 是 upsert 里不被 mangle 的表名字面量 —— 都不靠注释。
  'runLeaderDivergeDays',
  'divergedays',
  'tvrb_leader_diverge',
  // [CLOSE-POST 2026-11-13] 收盘列空了两天 = 16:00 主轮把单次 invocation 的 50 次
  //   subrequest 配额跑爆 ⇒ 收盘列 / 记忘 / LD / 运行日志全部发不出去。
  //   ⚠️ 'closepost' 是 point / time_point 的字符串字面量，'leaderDivergeCloseWritten'
  //      是不被 mangle 的对象字段名；⛔ 都不能换成注释里的标记（esbuild 会删注释）。
  //   ⚠️ cron 条数由 expectedCrons() 直读 toml 断言 ⇒ 第 5 条会自动被核对。
  'closepost',
  'leaderDivergeCloseWritten',
  // [ETF-TENCENT 2026-11-13] 「大盘ETF / 板块ETF」收盘列长期为空的根因是【数据源错配】：
  //   Worker 把 49 只 ETF 混进同花顺 `/api/a-share/prices/snapshot`，而该接口对 ETF
  //   一律回 `code=3001 Target not found`（`.SH` / `.SZ` 完全一样，混批时静默丢弃）
  //   ⇒ 日志只剩 `个股/ETF 快照可用 61/110`，61 = 883410(51) + 883901(10)，差正好 49 只 ETF。
  //   前端一直正常，是因为它的 ETF 走腾讯行情。现在 Worker 与前端同口径。
  //   ⚠️ 'qt.gtimg.cn' / 'ETF 快照可用（腾讯）' 都是字符串字面量，⛔ 不靠注释断言。
  'fetchTencentSnapshotPcts',
  'qt.gtimg.cn',
  'ETF 快照可用（腾讯）',
  // [JIWANG-SLOT 2026-11-13] 记忘必须是 16:00 主轮第一步（16:03 再要额度就没了）。
  'jiwangShouguWritten',
  // [OVERWRITE 2026-11-13] 「已有非空 close 不覆盖」是红线，但错值一旦落库就永久冻住
  //   （11-13 板块ETF 被旧逻辑写成 0、正确值 8）。留一个【显式且默认关闭】的口子：
  //   只有人手动 `&overwrite=1` 才能改写，cron 恒 false。
  'overwrite',
  // [PRESENCE-0926 2026-11-16] 第二十九条的必需输入「十日涨幅在列次数」必须在 09:27 定稿前就位。
  //   原来只由 pg_cron 在北京 09:30 生成 ⇒ 定稿时恒缺 ⇒ 规则每天被 §10「数据没到就放行」跳过
  //   ⇒ 早上多选一个题材，等表到货后页面一重算就翻脸（11-16：3 只 → 1 只）。
  //   现在 ladder26 直接调 RPC 算一遍。
  //   ⚠️ 前者是函数名（跨文件被 index.js 调用，压缩不删），后者是日志字符串字面量；
  //      ⛔ 都不能换成注释里的标记（esbuild 会删注释）。
  'runPresenceRecompute',
  '[presence] ✅ 在列次数',
  // [WL-CANDIDATES 2026-11-19] ladder26 名单扩到候选池全集：观察组成员走
  //   _getAuctionFormalRowsForDate 的 obs 继承行进入候选，20/30 天补候选池量纲收敛为
  //   RANGE20/30_WINDOW_DAYS（45/60 只用于取腿粗筛）。
  //   ⚠️ 'extraCandidates' 是不被 mangle 的对象属性名（ladder-recheck.js 持久化字段），
  //      打包后仍在产物里；⛔ 不能用注释标记断言（esbuild 会删注释）。
  'extraCandidates',
  // [R30-FETCH 2026-11-23 用户报障] 「30日强势补位的票五日趋势几乎空白、量比整列 '-'」的根因是
  //   9:25 抓取名单里**从来没有 30 日榜**（只有 20 日榜）⇒ 补位票当天在 market_metrics 无行。
  //   本轮把组B 扩到 6 路并让两条榜走同一个合并函数（mergeRankedStocksIntoConstituents）。
  //   ⚠️ '[R30-FETCH]' 是 supabase-write.js#readRange30TopForDate 抛错消息里的字符串字面量、
  //      'readRange30TopForDate' 是跨文件被 morning-workflow.js 调用的函数名 —— 打包压缩后都还在。
  //      ⛔ 不能换成注释里的标记（esbuild 会删注释）。
  'readRange30TopForDate',
  '[R30-FETCH]',
  // [R30-METRICS-HEAL 2026-11-23 用户口径「今天不能重补下30日强势补位票的数据吗？……能补吗？」]
  //   补位票在历史日【整行都不存在】（百洋股份 11-17~11-20 零行），extras 只补已存在行的字段 ⇒
  //   必须有一条能**新建行**的云端链路。point=r30backfill 走这里。
  //   ⚠️ 函数名（被 index.js 跨文件调用，压缩不删）+ 日志字面量（⛔ 不能靠注释，esbuild 会删）。
  'runInjectedMetricsBackfill',
  '[r30backfill]',
  // [NARROW-RETRY 2026-11-28] 2026-11-27 事故：09:29 的重试返回【残响应】（只回当天一行 +
  //   缺 um_vol/open_bid_pct/auc_vol_ratio 三列），旧代码整体替换 items/fields ⇒ 当天竞价量比
  //   整列空白（0/65）⇒ 题材量比选股侧报错、当天没选出票，而日志只有一句 ℹ️。
  //   ⚠️ 'mergeNumcatData' 是函数名（跨作用域被调用，压缩不删）；'todayRatioFilled' 是
  //      写进 bidding_fetch_log.detail 的字段名（不被 mangle）。⛔ 别换成注释里的标记。
  'mergeNumcatData',
  'todayRatioFilled',
  // [BONUS-CANDIDATES / TIMEOUT-NORETRY 2026-12-08] 12-08 事故（9:25 daily_auc 两次超时 ⇒ 当日
  //   market_metrics 0 行；9:26/9:27 候选集看不见 20/30 日补位票 ⇒ 北特科技等 7 只量比全天空白）
  //   的两个修复必须能在【线上脚本】里被证明。⛔ 只断字符串字面量：函数名/导出常量在打包压缩后
  //   可能被改名甚至内联，注释更是会被 esbuild 整段删掉 —— 只有日志字面量是硬证据。
  //   缺前两条 ⇒ 补位票没进 9:26 候选（12-08 原样复发）；缺第三条 ⇒ 9:25 又回去「超时再烧 8s 重试」。
  '[ladder26] 20/30 日补位票候选（基于 ',
  '只查不到 code 已跳过',
  '⇒ 不再重试：'
];

async function cf(url, accept) {
  const headers = { Authorization: 'Bearer ' + TOKEN };
  if (accept) headers.Accept = accept;
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url} → ${text.slice(0, 200)}`);
  return text;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const want = expectedCrons();
  console.log('期望 cron  :', JSON.stringify(want));
  console.log('必需标识符:', JSON.stringify(REQUIRED));

  // Cloudflare 部署后 API 有秒级传播延迟 ⇒ 最多等 3 轮，每轮间隔 10s
  let lastErr = null;
  for (let i = 1; i <= 3; i++) {
    try {
      const script = await cf(API);
      const missing = REQUIRED.filter(k => !script.includes(k));
      console.log(`第 ${i} 轮：线上脚本 ${script.length} 字节，缺标识符 ${JSON.stringify(missing)}`);
      if (missing.length === 0) {
        const raw = await cf(API + '/schedules', 'application/json');
        const json = JSON.parse(raw);
        const holder = (json && json.result) || {};
        const list = Array.isArray(holder) ? holder : (holder.schedules || []);
        const got = list.map(s => s.cron).filter(Boolean).sort();
        console.log('线上 cron  :', JSON.stringify(got));
        if (JSON.stringify(got) !== JSON.stringify(want)) {
          throw new Error('cron 不一致：期望 ' + JSON.stringify(want) + ' 实得 ' + JSON.stringify(got));
        }
        console.log(`✅ 线上复核通过：脚本含全部 ${REQUIRED.length} 个新标识符，cron ${got.length} 条与 toml 一致`);
        return;
      }
      lastErr = new Error('线上脚本仍缺 ' + JSON.stringify(missing) + '（部署未生效或读到旧版本）');
    } catch (e) {
      lastErr = e;
    }
    if (i < 3) { console.log('  10s 后重试…'); await sleep(10000); }
  }
  throw lastErr;
}

main().catch(e => {
  console.error('::error::线上复核失败：' + (e && e.message ? e.message : String(e)));
  console.error('  ⇒ CI 不能判绿。检查顺序：deploy 步骤日志 → API Token 是否具备 Workers Scripts:Read → 线上脚本版本');
  process.exit(1);
});
