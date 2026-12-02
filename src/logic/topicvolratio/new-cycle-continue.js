// 新周期窗口（第四十二 / 四十三条）—— 纯函数，无副作用。
//
// 用户口径（2026-12-03）：
//   「首日破百次的次日（D+2），如12月2日，题材选股票数量最多的，从20日涨幅竞价口径中选题材总龙
//     也就是排名最靠前的那只 + 同题材连板票最高的那只，一共两只，如果题材总龙也是连板最高的票，
//     那么就选这只就可以了。之后的规则就是按照这个方法选股，直到早盘竞价看板股票数量小于80后，
//     恢复原来的规则选股。」
//
// 阶段（按交易日链，不是自然日）：
//   D      = 首日破百（count > 100，且前两日 < 80）          ⇒ 第四十条
//   D+1    = 次日                                          ⇒ 第四十一条（全场空仓）
//   D+2 起 = 新周期延续（第42条是 D+2，D+3 以后是第43条）    ⇒ 本文
//   结束   = 从 D+2 起，任意一天 count < 80 ⇒ 恢复旧规则（第43条）
//
// ⚠️ 今天的计数没到（`countsByDate` 里没有今天）⇒ `ok:false`，⛔ 不许拿昨天顶替。

const END_BELOW = 80;

function _num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * @param {Map<string, any>|object} countsByDate 交易日 → 数量（`recent_multi_data.shuliang`，缺交易日自动跳过）
 * @param {string} today 展示日 YYYY-MM-DD
 * @returns {{ok:boolean, phase:'none'|'trigger'|'cash'|'continue', dayIndex:number|null,
 *            firstDay:string|null, todayCount:number|null, note:string}}
 */
export function resolveNewCyclePhase(countsByDate, today) {
  const d = String(today || '').trim();
  const map = countsByDate instanceof Map ? countsByDate : null;
  if (!d || !map || !map.size) {
    return { ok: false, phase: 'none', dayIndex: null, firstDay: null, todayCount: null, note: '「最近多板」计数未就绪 ⇒ 新周期窗口判不出。' };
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
    return { ok: false, phase: 'none', dayIndex: null, firstDay: null, todayCount: null, note: '今天的「最近多板」计数未到 ⇒ 新周期窗口判不出。' };
  }
  const todayCount = rows[t].v;

  // 找【最近一次】首日破百
  let lastCross = -1;
  for (let i = 2; i < rows.length; i++) {
    if (rows[i].v > 100 && rows[i - 1].v < END_BELOW && rows[i - 2].v < END_BELOW) lastCross = i;
  }
  if (lastCross < 0) {
    return { ok: true, phase: 'none', dayIndex: null, firstDay: null, todayCount: todayCount, note: '' };
  }
  const firstDay = rows[lastCross].d;
  const dayIndex = t - lastCross;
  if (dayIndex === 0) {
    return { ok: true, phase: 'trigger', dayIndex: 0, firstDay: firstDay, todayCount: todayCount, note: '' };
  }
  if (dayIndex === 1) {
    return { ok: true, phase: 'cash', dayIndex: 1, firstDay: firstDay, todayCount: todayCount, note: '' };
  }
  // D+2 起：只要窗口内（D+2..今天）有一天 < 80 ⇒ 窗口结束、恢复旧规则
  for (let i = lastCross + 2; i <= t; i++) {
    if (rows[i].v < END_BELOW) {
      return { ok: true, phase: 'none', dayIndex: null, firstDay: firstDay, todayCount: todayCount, note: '' };
    }
  }
  return { ok: true, phase: 'continue', dayIndex: dayIndex, firstDay: firstDay, todayCount: todayCount, note: '' };
}

/**
 * 新周期延续选票（第42/43条）：
 *   ① 数量最多的题材；
 *   ② 该题材里【20日涨幅竞价口径】名次最靠前的那只 = 题材总龙；
 *   ③ 该题材里【连板票最高】的那只；
 *   ④ 两只相同 ⇒ 只买 1 只。
 * 只主板、排除竞价一字（沿用第40条口径）。连板并列 ⇒ 20日名次更靠前优先。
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
    if (m.isYizi === true) return;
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
      pct10basis: String(p10.basis || 'close')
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
    note = '该题材里没有可判「20日涨幅名次」的票（竞价榜未就绪 / 只主板）⇒ 判不出总龙，当天不出票。';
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
