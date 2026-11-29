// roundabout-abnormal-fact.js — 第三十九条【绕异动成功】的唯一取数入口（Data 层，§5）
//
// 只做一件事：把「当天 + 前两个交易日」的【9:25 竞价口径官方偏离值】读回来，交给纯函数判定。
//
// 原料（全部复用现成能力，⛔ 不另写算法）：
//   ① 三天的 `market_metrics(scope='auction')` 行（含 `code` / `auc_pct_chg`）—— 按 (date,scope) memo；
//   ② 候选票的逐日收盘腿 —— `readDailyPctRowsFor` 的子集缓存；
//   ③ 对应指数逐日腿 —— `readIndexLegsForDates` + `indexLegsOf`；
//   ④ 偏离值计算 —— `buildDeviationMap`（竞价口径：当日腿换成竞价涨幅、指数当日强制按 0）。
//
// ⚠️ §10 红线：任何一步读失败 / 某天竞价行还没到货 ⇒ 返回 `ok:false`，⛔ 绝不把「读不到」当成
//    「今天没有绕异动票」。（组合式据此写「判不出」并放行，不施加限制。）
// ⚠️ 候选池 = 当日 9:25 竞价名单（用户口径「看当天列表所有的成员」），不是 5000 只全市场。

import { readDailyPctRowsFor } from './stock-daily-pct.js';
import { readIndexLegsForDates, indexLegsOf, shiftYmd } from './index-daily-pct.js';
import { readMarketMetricsForDate } from './market-metrics.js';
import { buildDeviationMap, pickBaseIndexForCode } from '../logic/auction/abnormal-deviation.js';
import { isMainBoardRankEligible } from '../logic/auction/limit-up.js';
import { judgeRoundaboutHit } from '../logic/topicvolratio/roundabout-abnormal.js';
import { numOfText } from '../logic/util/num-text.js';

/** 会话缓存：key = asOf|pd|pd2 → Promise<fact>（只缓存成功，失败可重试） */
const _cache = new Map();

/** from~to 之间的工作日（粗略交易日候选；真实交易日由指数腿自己决定） */
function _weekdaysBetween(from, to) {
  const out = [];
  const end = Date.parse(String(to) + 'T00:00:00Z');
  let t = Date.parse(String(from) + 'T00:00:00Z');
  if (!isFinite(t) || !isFinite(end)) return out;
  for (; t <= end; t += 86400000) {
    const d = new Date(t);
    const w = d.getUTCDay();
    if (w === 0 || w === 6) continue;
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/** 某日竞价行 → Map<name, {pct, code}>（缺涨幅的行跳过，⛔ 不拿 0 顶替） */
function _auctionMapOf(rows) {
  const m = new Map();
  (rows || []).forEach(function (r) {
    if (!r || !r.stock) return;
    const name = String(r.stock).trim();
    if (!name || m.has(name)) return;
    const pct = numOfText(r.auc_pct_chg);
    if (pct === null) return;
    m.set(name, { pct: pct, code: String(r.code || '').trim() });
  });
  return m;
}

function _empty(status, date, pd, pd2, error, note) {
  return {
    status: status || 'done',
    ok: false,
    date: String(date || ''),
    pd: String(pd || ''),
    pd2: String(pd2 || ''),
    hit: null,
    hits: [],
    note: String(note || ''),
    error: String(error || '')
  };
}

async function _fetch(asOf, pd, pd2) {
  // ① 三天竞价行（同一份 memo 缓存 ⇒ 与其它看板共享，不重复请求）
  const rows = await Promise.all([
    readMarketMetricsForDate(pd2, 'auction'),
    readMarketMetricsForDate(pd, 'auction'),
    readMarketMetricsForDate(asOf, 'auction')
  ]);
  const m2 = _auctionMapOf(rows[0]);
  const m1 = _auctionMapOf(rows[1]);
  const m0 = _auctionMapOf(rows[2]);
  if (m2.size === 0 || m1.size === 0 || m0.size === 0) {
    return _empty('done', asOf, pd, pd2, '', '三天里有竞价行还没到货 ⇒ 本次判不出（§10）');
  }

  // ② 候选 = 三天都有竞价涨幅的票（只留主板）
  const codeOf = new Map();
  const names = [];
  m0.forEach(function (v, name) {
    if (!m1.has(name) || !m2.has(name)) return;
    const code = String(v.code || (m1.get(name) && m1.get(name).code) || (m2.get(name) && m2.get(name).code) || '').trim();
    if (!isMainBoardRankEligible(code)) return;
    codeOf.set(name, code);
    names.push(name);
  });
  if (names.length === 0) {
    return Object.assign(_empty('done', asOf, pd, pd2, '', ''), { ok: true });
  }

  // ③ 候选的逐日收盘腿 ‖ 对应指数逐日腿【并行读】（互不依赖，★ 定稿前能并行就并行）
  const idxCodes = Array.from(new Set(names.map(function (n) {
    const info = pickBaseIndexForCode(codeOf.get(n) || '');
    return info ? info.code : '';
  }).filter(Boolean)));
  const idxDates = _weekdaysBetween(shiftYmd(asOf, -70), asOf);
  const dailyPromise = readDailyPctRowsFor(names, shiftYmd(asOf, -60), asOf);
  const idxPromise = readIndexLegsForDates(idxDates, idxCodes.length ? { codes: idxCodes, allowQt: false } : { allowQt: false });
  const both = await Promise.all([dailyPromise, idxPromise]);
  const daily = both[0];
  const idxRes = both[1];
  if (!daily) return _empty('done', asOf, pd, pd2, '逐日腿读取失败', '个股逐日涨幅腿读不到 ⇒ 本次判不出（§10）');
  if (!idxRes || !idxRes.ready) {
    return _empty('done', asOf, pd, pd2, (idxRes && idxRes.error) || '指数腿未就绪',
      '对应指数逐日腿没读到 ⇒ 本次判不出（§10）');
  }

  // ⑤ 三天各算一次竞价口径偏离（同一份逐日腿，只换窗口末日 + 当日竞价涨幅）
  const dayAuc = [m2, m1, m0];
  const dayDates = [pd2, pd, asOf];
  const maps = dayDates.map(function (d, i) {
    const idxLegs = new Map();
    idxRes.map.forEach(function (_m, code) { idxLegs.set(code, indexLegsOf(idxRes.map, code, d)); });
    const aucMap = dayAuc[i];
    const built = buildDeviationMap({
      names: names,
      dailyByStock: daily,
      indexLegs: idxLegs,
      codeOf: function (n) { return codeOf.get(n) || ''; },
      asOf: d,
      basis: 'auction',
      todayPctOf: function (n) { return aucMap.has(n) ? aucMap.get(n).pct : null; },
      indexTodayFlat: true,
      withTrigger: false
    });
    return built.map;
  });

  // ⑥ 纯函数判定
  const auc0 = new Map();
  m0.forEach(function (v, name) { auc0.set(name, v.pct); });
  const judged = judgeRoundaboutHit({
    p2Map: maps[0],
    p1Map: maps[1],
    t0Map: maps[2],
    aucPctMap: auc0,
    mainBoardOf: function (name) { return isMainBoardRankEligible(codeOf.get(name) || ''); }
  });

  return {
    status: 'done',
    ok: true,
    date: asOf,
    pd: pd,
    pd2: pd2,
    hit: judged.hit,
    hits: judged.hits,
    note: judged.note,
    error: ''
  };
}

/**
 * 读取某一天的「绕异动成功」事实。
 *
 * @param {object} o
 * @param {string} o.asOf 展示日 'YYYY-MM-DD'
 * @param {string} o.pd   前一交易日
 * @param {string} o.pd2  前二交易日
 * @returns {Promise<{status:string, ok:boolean, date:string, pd:string, pd2:string,
 *                    hit:object|null, hits:object[], note:string, error:string}>}
 *   `status:'done'` 恒成立（失败也是 done + ok:false），⛔ 不让调用方停在 loading。
 */
export async function readRoundaboutAbnormalFact(o) {
  const x = o || {};
  const asOf = String(x.asOf || '').slice(0, 10);
  const pd = String(x.pd || '').slice(0, 10);
  const pd2 = String(x.pd2 || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !/^\d{4}-\d{2}-\d{2}$/.test(pd) || !/^\d{4}-\d{2}-\d{2}$/.test(pd2)) {
    return _empty('done', asOf, pd, pd2, '缺少交易日', '缺少展示日 / 前两个交易日 ⇒ 本次判不出（§10）');
  }
  const key = asOf + '|' + pd + '|' + pd2;
  if (_cache.has(key)) return _cache.get(key);
  const p = _fetch(asOf, pd, pd2).catch(function (e) {
    _cache.delete(key);                       // 失败不缓存 ⇒ 下次还能重试
    return _empty('done', asOf, pd, pd2, String((e && e.message) || e), '取数异常 ⇒ 本次判不出（§10）');
  });
  _cache.set(key, p);
  return p;
}

/** 单测 / 诊断用：清缓存 */
export function _resetRoundaboutAbnormalCache() {
  _cache.clear();
}
