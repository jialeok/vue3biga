// fetch-health.js — 「今天行情为什么没到」的诊断（Logic 层）
//
// 【用户口径来源】2026-10-26 用户报障原话：
//   「早盘竞价看板今天没有数据……是不是早上我打开，发现没有加载成功然后一直刷新导致，
//     一直刷新，把数据刷新没了？你要修复下，下面很多看板都是数据在加载中，一直没有加载出来」
//
// 实测结论（云端 + bidding_fetch_log，2026-10-26）：
//   · auction_watchlist 今天 50 行 —— 名单完好，**不是刷新刷没的**
//   · market_metrics(scope=auction) 今天 **0 行** —— 行情一条都没写进来
//   · bidding_fetch_log 09:25 那条 ok=false，detail.logs 明确写着
//     「numcat daily_auc … 今日调用额度已用完（上游 code=403）」，两把 key 都耗尽
//
// ⇒ 用户看到的「一直加载中」是【如实反映】—— 数据真的没到。缺的不是修复数据本身
//   （那是外部额度，代码变不出来），缺的是【把原因说清楚】：
//   否则用户只能反复刷新、怀疑自己操作，越刷越慢（每次刷新都要重跑一遍历史补齐）。
//
// 【§10 三段式】本模块严格区分三种状态，⛔ 绝不合并：
//   ① 读不到日志（异常）      → 不说原因，只报事实「今日行情未到」（不猜）
//   ② 读到了、没有记录（[]）  → 抓取**根本没跑**（与"跑了但失败"完全不同）
//   ③ 读到了、ok=false        → 抓取**跑了但失败**，且能给出具体原因
import { fetchMorningFetchLog } from '../../data/fetch-log.js';
import { _todayDataArrived } from './morning-sync.js';
import { beijingTodayStr } from './auction-pull-window.js';
import { isTradingDay } from '../date/trading-day-helpers.js';
import { state } from '../app-state.js';
import { _dbgLog } from '../../data/debug-log.js';
import { computeAuctionBoardTotal } from './board-total-count.js';

/** 额度类失败的关键词（上游返回 403「今日调用额度已用完」） */
const QUOTA_KEYS = ['额度', 'quota', 'Quota', '403'];

/** 从 detail.logs 里挑最能说明问题的一行（优先额度类，其次通用 error）
 *  ⚠️ 导出仅供单测（下划线前缀 = 内部函数，⛔ 业务代码不要直接调）。 */
export function _reasonFromDetail(detail) {
  if (!detail || typeof detail !== 'object') return '';
  if (detail.error) return String(detail.error);
  const logs = Array.isArray(detail.logs) ? detail.logs.map(String) : [];
  if (logs.length === 0) return '';
  // ① 先找「额度用尽 / 403」这类根因行 —— 它是整条链失败的源头，比后面的连带错误有用
  for (let i = 0; i < logs.length; i++) {
    if (QUOTA_KEYS.some(function(k) { return logs[i].indexOf(k) !== -1; })) return logs[i];
  }
  // ② 再找明确带失败标记的行
  for (let i = logs.length - 1; i >= 0; i--) {
    if (logs[i].indexOf('失败') !== -1 || logs[i].indexOf('错误') !== -1) return logs[i];
  }
  return '';
}

/** 一句话结论：把长日志压成用户能读懂的一句（⛔ 不糊成"网络错误"这种无信息量的话）
 *  ⚠️ 导出仅供单测。 */
export function _humanize(reason) {
  if (!reason) return '';
  if (QUOTA_KEYS.some(function(k) { return reason.indexOf(k) !== -1; })) {
    return '数据源（猫抓 numcat）今日调用额度已用尽，所有 key 都返回 403';
  }
  // 去掉 worker 日志前缀噪音，保留可读部分
  let t = String(reason).replace(/^⚠️?\s*/, '').replace(/^numcat\s+/, 'numcat ');
  if (t.length > 100) t = t.slice(0, 100) + '…';
  return t;
}

/**
 * 诊断「今天早盘竞价行情为什么没有」。
 *
 * @param {string} date 展示日（YYYY-MM-DD）
 * @returns {Promise<{need:boolean, level:string, title:string, text:string}>}
 *          need=false ⇒ 不需要提示（数据已到 / 不是今天 / 非交易日 / 今天压根没有任何行）
 *          level: 'warn'（抓取失败）| 'info'（抓取未执行）
 */
export async function diagnoseTodayAuction(date) {
  const none = { need: false, level: '', title: '', text: '' };
  if (!date) return none;
  // 只诊断「今天」：历史日的缺数据由按天补拉兜底，不吃"今日抓取失败"这套解释
  if (date !== beijingTodayStr()) return none;
  try {
    if (!isTradingDay(date)) return none;
  } catch (e) {
    // 日历读不到 ⇒ 不拦（§10 不因为辅助数据缺失就闭嘴），继续诊断
  }
  // 今天一行都没有 ⇒ 可能只是还没拉，这种情况下"名单未到"另有提示，不叠加本模块
  const rows = (state._auctionMemCache && state._auctionMemCache[date]) || [];
  if (rows.length === 0) return none;
  // 行情【主字段】到齐 ⇒ 无需提示（保留「竞价量/竞价涨幅/当天涨幅」这套既有语义，
  // ⛔ 不动 morning-sync 的轮询停止判据，§11 默认无行为）。
  const masterArrived = _todayDataArrived(date);
  // ★ [YEST-COL 2026-11-19] 但「到齐」还要看【昨日成交量】这一列：
  //   11-19 实测 morning 猫抓两把 key 403 ⇒ market_metrics 38 行全靠 9:29 前端 ths-patch
  //   的快照腿补了竞价量+竞价涨幅 ⇒ 旧判据认定「已到齐」⇒ 提示条/「用同花顺补今日」按钮
  //   【根本不出现】⇒ K 线腿（腾讯 qfq，0 猫抓额度）永远没机会补昨量 ⇒ 第一页「昨成交量」
  //   与「占比」两列整天都是 '-'，题材量比也跟着拿不到基准。
  //   ⇒ 主字段到齐、但昨量整列缺失时，仍要给提示（文案与按钮由 UI 层呈现），
  //     用户点一次「用同花顺补今日」即可走完整 K 线腿补昨量。
  //   ⚠️ 覆盖率判据（与 buy-data-gate 同款）：低于 30% 才算「整列缺失」；
  //      个别票（新股/停牌）天然没有昨量 ⇒ 不误报（§10 缺失不伪装）。
  if (masterArrived) {
    // ★★ [BOARD-DENOM 2026-12-22] 昨量覆盖率的分母 =【当天看板实际展示行】，
    //   ⛔ 不再用 state._auctionMemCache[date] 的全表并集（§6 单一数据源：与顶部「合计 N 行」
    //   同源 computeAuctionBoardTotal，纯读内存、0 请求、0 写库、0 副作用）。
    //   根因取证（12-22）：15:07 的 20/30 日涨幅池补建往 market_metrics 塞了 232 行
    //   【不在今日名单里、也不写 yest_volume】的池子行；9:25 名单+补位行的昨量 76/77 全齐，
    //   却被全表分母稀释为 79/311=25.4% < 30% ⇒ 傍晚误弹「今日行情未到」+
    //   「用同花顺补今日」。收窄到展示行后：展示行齐 ⇒ 不提示；展示行昨量真缺
    //   （如 11-19 猫抓 403、昨量整列空）⇒ 照常提示，补数入口不丢。
    //   §10：展示行判不出（total=null / 抛错）⇒ 保守回退全表，宁可多提示也不漏提示。
    let checkRows = rows;
    try {
      const total = computeAuctionBoardTotal(date);
      if (total && Array.isArray(total.rows) && total.rows.length > 0) checkRows = total.rows;
    } catch (e) { /* 展示行判不出 ⇒ 保守回退全表，诊断不闭嘴 */ }
    const hasYest = checkRows.filter(function(r) {
      return r && (_hasVal(r.yestVolume) || _hasVal(r.yest_volume));
    }).length;
    if (checkRows.length > 0 && hasYest / checkRows.length >= 0.3) return none;
    return {
      need: true,
      level: 'info',
      title: '今日竞价量已到，昨日成交量整列缺失',
      text: '9:25 自动抓取的行情未包含昨日成交量（竞价量比仍只认猫抓，额度用尽就留空）。' +
        '点右侧「用同花顺补今日」可用 K 线数据补上昨量与占比（0 猫抓额度，不动竞价量比）。',
    };
  }

  const covered = rows.length;
  const head = '今日竞价行情尚未抓取到（名单已就绪 ' + covered + ' 只）';

  let logs;
  try {
    logs = await fetchMorningFetchLog(date);
  } catch (e) {
    // ① 读不到日志 ⇒ 只说事实，⛔ 不猜原因
    return {
      need: true,
      level: 'info',
      title: head,
      text: '抓取日志暂时读不到，无法确定原因。可稍后刷新一次再看；数据到齐会自动显示。',
    };
  }

  // ② 有日志
  if (Array.isArray(logs) && logs.length > 0) {
    const row = logs[0];
    if (row && row.ok === false) {
      const reason = _humanize(_reasonFromDetail(row.detail));
      return {
        need: true,
        level: 'warn',
        title: head,
        text: (reason ? reason + '。' : '自动抓取失败。')
          + '这是后台数据源的问题，不是你操作或网速的问题，反复刷新不会让它变好（刷新还会重跑一遍历史补齐，反而更卡）。',
      };
    }
    // ok=true 但行情仍没到 ⇒ 抓到的是别的时点 / 数据还在写入，如实说"再等等"
    return {
      need: true,
      level: 'info',
      title: head,
      text: '后台抓取记录显示成功，行情可能还在写入，稍等一会儿；到齐后会自动刷新。',
    };
  }

  // ③ 没有任何记录 ⇒ 抓取没跑（与"跑了但失败"不同，⛔ 别混成一句）
  return {
    need: true,
    level: 'info',
    title: head,
    text: '今天还没有自动抓取记录（定时任务可能未触发）。这不是你的操作问题，稍后再刷新一次即可。',
  };
}

function _hasVal(v) {
  return v !== null && v !== undefined && String(v).trim() !== '';
}

/** 仅供测试 / 诊断 */
export function _resetFetchHealthForTest() {
  _dbgLog('[FETCH-HEALTH] 重置（测试用）');
}
