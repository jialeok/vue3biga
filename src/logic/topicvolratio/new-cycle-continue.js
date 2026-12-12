// 新周期窗口（第四十二 / 四十三条）—— 纯函数，无副作用。
//
// 用户口径（2026-12-03）：
//   「首日破百次的次日（D+2），如12月2日，题材选股票数量最多的，从20日涨幅竞价口径中选题材总龙
//     也就是排名最靠前的那只 + 同题材连板票最高的那只，一共两只，如果题材总龙也是连板最高的票，
//     那么就选这只就可以了。之后的规则就是按照这个方法选股，直到早盘竞价看板股票数量小于80后，
//     恢复原来的规则选股。」
//
// 阶段（按交易日链，不是自然日）：
//   D      = 首日破百（count > 100，且前一交易日 < 100）      ⇒ 第四十条
//   D+1    = 次日                                          ⇒ 第四十一条（持有/买入昨日龙）
//   D+2 起 = 新周期延续（第42条是 D+2，D+3 以后是第43条）    ⇒ 本文
//   结束   = 从 D+2 起，任意一天 count < 80 ⇒ 恢复旧规则（第43条）
//
// ★ [NEW-CYCLE-RELAX 2026-12-07 用户口径] 首日破百不再要求「前两日 < 80」：
//   只看「前一交易日 < 100 且 当天 > 100」。连续过百不会重复触发；回落到 100 以下后再破百 ⇒ 新首日。
//   ⚠️ countsByDate 必须只含【真实交易日】（周末 / 节假日的污染行由组合式先行过滤）。
//
// ⚠️ 今天的计数没到（`countsByDate` 里没有今天）⇒ `ok:false`，⛔ 不许拿昨天顶替。

import { NEW_CYCLE_PREV_BELOW, NEW_CYCLE_TODAY_MIN, NEW_CYCLE_WINDOW_END_BELOW } from './tvrb-constants.js';

const END_BELOW = NEW_CYCLE_WINDOW_END_BELOW;

function _num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * @param {Map<string, any>|object} countsByDate 交易日 → 数量
 *   ⚠️ [NEW-CYCLE-TOTAL-COUNT 2026-12-12] 值是【看板合计行数】优先（`new-cycle-counts.js` 已归一），
 *      ⛔ 不再直接吃 `recent_multi_data.shuliang`（那是同花顺条数，12-07 会差 16 行、把窗口误判关闭）。
 * @param {string} today 展示日 YYYY-MM-DD
 * @returns {{ok:boolean, phase:'none'|'trigger'|'cash'|'continue', dayIndex:number|null,
 *            firstDay:string|null, todayCount:number|null, note:string,
 *            closedAt:string|null, closedCount:number|null}}
 *   `closedAt` = 窗口内第一个「＜ END_BELOW」的交易日（phase 因此变 none）；没关闭 ⇒ null。
 */
export function resolveNewCyclePhase(countsByDate, today) {
  const d = String(today || '').trim();
  const map = countsByDate instanceof Map ? countsByDate : null;
  if (!d || !map || !map.size) {
    return { ok: false, phase: 'none', dayIndex: null, firstDay: null, todayCount: null,
      closedAt: null, closedCount: null, note: '「最近多板」计数未就绪 ⇒ 新周期窗口判不出。' };
  }
  const rows = [];
  map.forEach(function(v, k) {
    const date = String(k || '').trim();
    const n = _num(v);
    if (!date || n === null || date > d) return;
    rows.push({ d: date, v: n });
  });
  rows.sort(function(a, b) { return a.d < b.d ? -1 : (a.d > b.d ? 1 : 0); });
  const t = rows.length - 1;
  if (t < 0 || rows[t].d !== d) {
    return { ok: false, phase: 'none', dayIndex: null, firstDay: null, todayCount: null,
      closedAt: null, closedCount: null, note: '今天的「最近多板」计数未到 ⇒ 新周期窗口判不出。' };
  }
  const todayCount = rows[t].v;

  // 找【最近一次】首日破百（2026-12-07 放宽：前一交易日 < 100 即可，不要求前两日 < 80）
  let lastCross = -1;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].v > NEW_CYCLE_TODAY_MIN && rows[i - 1].v < NEW_CYCLE_PREV_BELOW) lastCross = i;
  }
  if (lastCross < 0) {
    return { ok: true, phase: 'none', dayIndex: null, firstDay: null, todayCount: todayCount,
      closedAt: null, closedCount: null, note: '' };
  }
  const firstDay = rows[lastCross].d;
  const dayIndex = t - lastCross;
  if (dayIndex === 0) {
    return { ok: true, phase: 'trigger', dayIndex: 0, firstDay: firstDay, todayCount: todayCount,
      closedAt: null, closedCount: null, note: '' };
  }
  if (dayIndex === 1) {
    return { ok: true, phase: 'cash', dayIndex: 1, firstDay: firstDay, todayCount: todayCount,
      closedAt: null, closedCount: null, note: '' };
  }
  // D+2 起：只要窗口内（D+2..今天）有一天 < 80 ⇒ 窗口结束、恢复旧规则
  for (let i = lastCross + 2; i <= t; i++) {
    if (rows[i].v < END_BELOW) {
      return { ok: true, phase: 'none', dayIndex: null, firstDay: firstDay, todayCount: todayCount,
        closedAt: rows[i].d, closedCount: rows[i].v, note: '' };
    }
  }
  return { ok: true, phase: 'continue', dayIndex: dayIndex, firstDay: firstDay, todayCount: todayCount,
    closedAt: null, closedCount: null, note: '' };
}

/**
 * 新周期延续选票（第42/43条）：
 *   ① 数量最多的题材；
 *   ② 该题材里【20日涨幅竞价口径】名次最靠前的那只 = 题材总龙；
 *   ③ 该题材里【连板票最高】的那只；
 *   ④ 两只相同 ⇒ 只买 1 只。
 * 只主板（沿用第40条口径）。
 * ★★ [YIZI-KEEP 2026-12-03 用户口径] 竞价一字【照常选进、只打标签】（「竞价一字涨停，等下杀买」），
 *   ⛔ 不再排除 / 不顺延 —— 用户原话：「这个规则不用排除竞价一字了，因为题材比较稳定了，
 *   接下来小于80只那个规则也不要排除一字，一字照选，添加上标签（那个旧规则标签一样）」。
 * 连板并列 ⇒ 20日名次更靠前优先。
 *
 * @param {{members:Array, streakOf:Function, rank20Of:Function, pctOf:Function, mainBoardOf:Function}} o
 * @returns {{ok:boolean, dragon:object|null, streakTop:object|null, picks:Array, note:string,
 *            pools:{ranked:Array, streak:Array}}}
 */
export function pickNewCycleContinue(o) {
  const x = o || {};
  const members = Array.isArray(x.members) ? x.members : [];
  const candidates = [];
  members.forEach(function(m) {
    const name = String((m && m.name) || '').trim();
    if (!name) return;
    // ★ [YIZI-KEEP 2026-12-03] 竞价一字不再排除：照常进候选，选中后由调用方打「等下杀买」标签。
    const code = String(m.code || '').trim();
    if (typeof x.mainBoardOf === 'function' && !x.mainBoardOf(code, name)) return;
    const r20 = (typeof x.rank20Of === 'function' ? x.rank20Of(name, m) : null) || {};
    const p10 = (typeof x.pctOf === 'function' ? x.pctOf(name, m) : null) || {};
    candidates.push({
      name: name,
      code: code,
      streak: _num(x.streakOf ? x.streakOf(name) : null),
      r20pct: _num(r20.pct),
      r20rank: _num(r20.rank),
      r20basis: String(r20.basis || 'auction'),
      pct10: _num(p10.pct),
      pct10basis: String(p10.basis || 'close'),
      // 竞价一字（选中后只打标签「等下杀买」，⛔ 不排除 / 不顺延）
      isYizi: m.isYizi === true
    });
  });

  const ranked = candidates.filter(function(c) {
    return c.r20rank !== null && c.r20rank > 0;
  }).sort(function(a, b) {
    if (a.r20rank !== b.r20rank) return a.r20rank - b.r20rank;
    if (b.r20pct !== a.r20pct) return (b.r20pct || 0) - (a.r20pct || 0);
    return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
  });

  const streakPool = candidates.filter(function(c) {
    return c.streak !== null && c.streak >= 2;
  }).sort(function(a, b) {
    if (b.streak !== a.streak) return b.streak - a.streak;
    const ra = a.r20rank === null ? 999999 : a.r20rank;
    const rb = b.r20rank === null ? 999999 : b.r20rank;
    if (ra !== rb) return ra - rb;
    return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
  });

  const dragon = ranked[0] || null;
  const streakTop = streakPool[0] || null;
  const picks = [];
  if (dragon) picks.push(dragon);
  if (streakTop && (!dragon || streakTop.name !== dragon.name)) picks.push(streakTop);

  let note = '';
  if (!dragon) {
    // ★ [MISSING-DATA 2026-12-03 用户口径] 缺什么必须写出来：
    //   「20日名次判不出 ⇒ 当天不接管（旧规则照常）。是的，你写提示说缺什么数据，
    //    旧规则好像缺这个数据也提示不出票的。」
    //   ⇒ 明确点名缺失的输入（20日涨幅 9:26 竞价榜 / 名次），并说明旧规则缺这份数据同样出不了票。
    const hasCand = candidates.length > 0;
    note = hasCand
      ? '该题材的票里没有可判「20日涨幅 · 9:26 竞价口径名次」的（20日竞价榜 / 名单未就绪）⇒ 判不出题材总龙，当天不出票；旧规则缺这份数据同样提示不出票。'
      : '该题材里没有主板可判的票（只主板）⇒ 判不出题材总龙，当天不出票。';
  } else if (!streakTop) {
    note = '该题材里没有连板票（≥2 板）⇒ 只买总龙 1 只。';
  } else if (dragon.name === streakTop.name) {
    note = '题材总龙同时就是连板最高的票 ⇒ 只买这 1 只。';
  }

  return {
    ok: !!dragon,
    dragon: dragon,
    streakTop: streakTop,
    picks: picks,
    note: note,
    pools: { ranked: ranked, streak: streakPool }
  };
}
