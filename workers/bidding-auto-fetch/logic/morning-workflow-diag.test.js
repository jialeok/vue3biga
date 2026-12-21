// morning-workflow-diag.test.js — [CLOUD-0927-HEAL 2026-11-11] 锁住「完整性汇总引用作用域外变量」
//
// 事故复盘：给 9:25 的 buildCompletenessSummary 加组B 读失败判据时，直接写了
//   `const groupBReadFailures = [prevWlRes, todayWlRes, tagRes, dragonRes, range20Res]...`
//   但这 5 个 settled 结果是 **fetchAndWriteWatchlist 内部的局部变量**，runMorning 作用域里
//   根本不存在 ⇒ 线上 9:25 一跑到汇总就 ReferenceError ⇒ 整轮早盘崩、一张表都不写。
//   worker 侧单测没覆盖 runMorning 主路径，vitest 全绿；是 `eslint no-undef` 抓到的。
//
// 契约：组B 的诊断只能由 fetchAndWriteWatchlist 通过返回值 `groupBDiag` 显式带出，
//   runMorning 从 watchlistResult 解构使用；⛔ 不许在 runMorning 里直接引用组B 局部变量。
//
// 本文件用纯文本静态锁（不 import morning-workflow.js，避免拉起整张 Worker 依赖图），
// 与 cron-map.test.js 同一套路。CI 另有一道 `npx eslint src workers --quiet` 兜底。

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, 'morning-workflow.js'), 'utf8');
const AT = SRC.indexOf('export async function runMorning');
const HELPERS = SRC.slice(0, AT);          // fetchAndWriteWatchlist 等辅助函数
const RUN_MORNING = SRC.slice(AT);         // runMorning 是文件里最后一个顶层函数

// [R30-FETCH 2026-11-23] 组B 扩到 6 路（新增 range30Res）—— 新局部变量必须同步进这份黑名单，
//   否则「runMorning 里误引用组B 局部变量」这条守卫对新增的 30 日那一路就失效了。
const GROUP_B_LOCALS = ['prevWlRes', 'todayWlRes', 'tagRes', 'dragonRes', 'range20Res', 'range30Res'];

describe('9:25 组B 诊断的跨函数契约（防 ReferenceError 整轮崩）', () => {
  it('① runMorning 存在且是文件最后一个顶层函数（切片前提成立）', () => {
    expect(AT).toBeGreaterThan(0);
    expect(RUN_MORNING).toContain('buildCompletenessSummary(');
  });

  it('② fetchAndWriteWatchlist 必须把组B 诊断装进 groupBDiag 并显式带出', () => {
    expect(HELPERS).toContain('const groupBDiag = {');
    expect(HELPERS).toContain('groupBReadFailures: groupBReadFailures');
    expect(HELPERS).toContain('dragonRosterEmpty: dragonRosterEmpty');
    // 三个正常/降级返回点都要带出（error 分支也带，共 4 处引用）
    const carried = HELPERS.match(/groupBReadFailures: groupBDiag\.groupBReadFailures/g) || [];
    expect(carried.length).toBeGreaterThanOrEqual(3);
  });

  it('③ runMorning 必须从 watchlistResult 解构这三项，而不是自己重算', () => {
    expect(RUN_MORNING).toMatch(/const \{[^}]*groupBReadFailures,\s*dragonRosterEmpty,\s*prevDay[^}]*\}\s*=\s*watchlistResult/s);
    expect(RUN_MORNING).toContain('groupBReadFailures: groupBReadFailures');
  });

  it('④ ★ runMorning 里绝不许出现 fetchAndWriteWatchlist 的组B 局部变量', () => {
    GROUP_B_LOCALS.forEach(name => {
      // 注释里提到名字可以（事故复盘注释），但代码引用（标识符后跟 . / , / [ / ) / 空格比较符）不行。
      const codeUse = new RegExp('(^|[^A-Za-z0-9_./\'-])' + name + '\\s*(?:\\.|,|\\]|\\)|===|!==|&&|\\|\\|)', 'm');
      expect(RUN_MORNING.match(codeUse)).toBeNull();
    });
  });

  it('⑤ 组B 读失败/龙头空必须真的进完整性汇总，不能只打日志', () => {
    expect(RUN_MORNING).toContain('groupBReadFailures: groupBReadFailures');
    expect(RUN_MORNING).toContain('dragonRosterEmpty: dragonRosterEmpty');
    expect(HELPERS).toContain('x.groupBReadFailures');
  });
});

// ============================================================================
// [NARROW-RETRY / COVERAGE 2026-11-28] 2026-11-27 事故的两条静态锁
//
// 事故：09:29 的重试拿到一份【残响应】（只回当天一行 + 缺 um_vol/open_bid_pct/
//   auc_vol_ratio 三列），旧代码 `items = retryItems` 整体替换 ⇒ 当天量比整列空白、
//   历史行当轮全丢，而日志只有一句 ℹ️，完整性汇总仍是 ✅。
// 契约：
//   ① 重试只能【并集合并】，永远不许整体替换 items / fields；
//   ② 覆盖率（今天有行但量比 0 只）必须是 ❌ 判据，不能只打日志；
//   ③ 覆盖率要进 result ⇒ 由 index.js 写进 bidding_fetch_log.detail。
// ============================================================================
// ============================================================================
// [VOL-COVERAGE 2026-12-03 用户报障「昨天12月2日没获取到昨日成交量」]
// 现场：12-02 日志「竞价量 1 / 222、抢筹幅度 0」，但完整性汇总仍 ✅；
//   9:26 ladder 又以「竞价量比齐全」⇒ 0 请求，整天补不回来。
// 契约：
//   ① 覆盖率必须同时统计 竞价量(volume>0) / 昨日成交量(yest_volume>0)；
//   ② 竞价量整列为空 ⇒ 完整性汇总 ❌（不能只打 ⚠️ 一行）；
//   ③ 覆盖率要进 result（bidding_fetch_log 可见）。
// ============================================================================
describe('[VOL-COVERAGE 2026-12-03] 竞价量/昨日成交量 空列必须 ❌', () => {
  it('① 覆盖率同时统计 volume / yest_volume 的 >0 行数', () => {
    expect(SRC).toContain('volumePositive');
    expect(SRC).toContain('yestVolPositive');
    expect(SRC).toContain("countPositive('volume')");
    expect(SRC).toContain("countPositive('yest_volume')");
  });

  it('② 竞价量整列为空 ⇒ 完整性汇总 ❌', () => {
    expect(SRC).toContain('❌ 今天竞价量(volume，含昨日成交量)');
  });

  it('③ 覆盖率写进 result', () => {
    expect(RUN_MORNING).toContain('todayVolumePositive: todayCov.volumePositive');
    expect(RUN_MORNING).toContain('todayOpenBidFilled: todayCov.openBidFilled');
  });
});

describe('[R30-MORNING 2026-12-21] 当天名单 30 日涨幅必须在 9:25 主流程内补齐', () => {
  it('顺序：今天 market_metrics 落库 → runRange30Fill → P1 历史/十日任务', () => {
    const atMetrics = RUN_MORNING.indexOf('const todayWrite = await writeMetricsForDates');
    const atR30 = RUN_MORNING.indexOf('range30 = await runRange30OpenFill');
    const atP1 = RUN_MORNING.indexOf('mergeHistoricalAndBuildRange(');
    expect(atMetrics).toBeGreaterThan(-1);
    expect(atR30).toBeGreaterThan(atMetrics);
    expect(atP1).toBeGreaterThan(atR30);
    expect(RUN_MORNING.slice(atR30, atP1)).toContain('maxStocks: 40');
  });

  it('ready / written / remaining 全部进运行结果和完整性汇总，禁止部分覆盖假成功', () => {
    expect(RUN_MORNING).toContain('range30Ready: range30.ready === true');
    expect(RUN_MORNING).toContain('range30Remaining: range30.remaining');
    expect(HELPERS).toContain('if (x.range30Ready === false)');
  });
});

describe('[NARROW-RETRY 2026-11-28] 残响应不许抹掉量比整列', () => {
  it('① 重试必须走 mergeNumcatData 列级并集（⛔ 不许整体替换）', () => {
    expect(SRC).toContain('export function mergeNumcatData');
    expect(SRC).toContain('mergeNumcatData({ fields: fields, items: items }, retryData)');
    // 旧写法必须彻底消失
    expect(SRC).not.toContain('items = retryItems');
    expect(SRC).not.toContain('fields = retryFields');
  });

  it('② 列级并集必须按 (symbol, tradedate) 对齐、字段取并集', () => {
    const fn = SRC.slice(SRC.indexOf('export function mergeNumcatData'));
    expect(fn).toContain('fields.indexOf(f) < 0');
    expect(fn).toContain("'symbol'");
    expect(fn).toContain("'tradedate'");
  });

  it('③ 今天有行但竞价量比 0 只 ⇒ 完整性汇总必须 ❌（不能只打 ℹ️）', () => {
    expect(SRC).toContain('function buildTodayCoverage');
    expect(SRC).toContain('todayRatioFilled');
    expect(SRC).toContain('今天竞价量比(auc_vol_ratio)');
    expect(SRC).toContain('整列为空');
  });

  it('④ 覆盖率必须写进 result（否则 bidding_fetch_log 看不到事实）', () => {
    expect(RUN_MORNING).toContain('todayRatioFilled: todayCov.ratioFilled');
    expect(RUN_MORNING).toContain('todayRatioTotal: todayCov.total');
  });
});
