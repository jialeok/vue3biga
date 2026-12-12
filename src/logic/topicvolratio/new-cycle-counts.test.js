import { describe, it, expect } from 'vitest';
import {
  buildNewCycleCounts, scanNewCycleCountsBackward, countSourceOf,
  COUNT_SOURCE_TOTAL, COUNT_SOURCE_SHULIANG
} from './new-cycle-counts.js';
import { NEW_CYCLE_TODAY_MIN, NEW_CYCLE_PREV_BELOW } from './tvrb-constants.js';
import { resolveNewCyclePhase } from './new-cycle-continue.js';

// [NEW-CYCLE-TOTAL-COUNT 2026-12-12 用户口径] 第40~43条的计数必须是看板「合计 N 行」（正式成员 + 自动补），
//   ⛔ 不是同花顺「最近多板」条数。12-07 实测：条数 77、合计 93 —— 用错口径整天方法论都换。

function _mk(rows, totalMap, opts) {
  const o = opts || {};
  return buildNewCycleCounts({
    rows: rows,
    totalOf: function (d) { return Object.prototype.hasOwnProperty.call(totalMap, d) ? totalMap[d] : null; },
    isTradingDay: o.isTradingDay
  });
}

describe('计数口径：合计优先', function () {
  it('合计能算出来 ⇒ 用合计，不用同花顺条数', function () {
    const b = _mk([{ date: '2026-12-07', shuliang: '77' }], { '2026-12-07': 93 });
    expect(b.counts.get('2026-12-07')).toBe(93);
    expect(b.sources.get('2026-12-07')).toBe(COUNT_SOURCE_TOTAL);
    expect(b.fallbackDates).toEqual([]);
  });

  it('合计判不出（null）⇒ 退回同花顺条数，并记进 fallbackDates', function () {
    const b = _mk([{ date: '2026-08-11', shuliang: '120' }], { '2026-08-11': null });
    expect(b.counts.get('2026-08-11')).toBe(120);
    expect(b.sources.get('2026-08-11')).toBe(COUNT_SOURCE_SHULIANG);
    expect(b.fallbackDates).toEqual(['2026-08-11']);
  });

  it('合计返回 0 也算「判不出」（0 行可能是没加载）⇒ 退回同花顺条数', function () {
    const b = _mk([{ date: '2026-12-08', shuliang: '52' }], { '2026-12-08': 0 });
    expect(b.counts.get('2026-12-08')).toBe(52);
    expect(b.sources.get('2026-12-08')).toBe(COUNT_SOURCE_SHULIANG);
  });

  it('两处都没有 ⇒ null（判不出，⛔ 不写 0）', function () {
    const b = _mk([{ date: '2026-12-09', shuliang: '' }], {});
    expect(b.counts.get('2026-12-09')).toBeNull();
    expect(b.sources.get('2026-12-09')).toBeNull();
    expect(b.fallbackDates).toEqual([]);
  });

  it('周末 / 节假日污染行必须剔除（不进 counts）', function () {
    const b = _mk(
      [{ date: '2026-08-08', shuliang: '116' }, { date: '2026-08-11', shuliang: '150' }],
      { '2026-08-08': 130, '2026-08-11': 168 },
      { isTradingDay: function (d) { return d !== '2026-08-08'; } }
    );
    expect(b.counts.has('2026-08-08')).toBe(false);
    expect(b.counts.get('2026-08-11')).toBe(168);
  });

  it('totalOf 抛错 ⇒ 当判不出处理（不拖垮计数表）', function () {
    const b = buildNewCycleCounts({
      rows: [{ date: '2026-12-10', shuliang: '50' }],
      totalOf: function () { throw new Error('boom'); }
    });
    expect(b.counts.get('2026-12-10')).toBe(50);
  });

  it('countSourceOf 读来源；缺日期 ⇒ null', function () {
    const b = _mk([{ date: '2026-12-07', shuliang: '77' }], { '2026-12-07': 93 });
    expect(countSourceOf(b, '2026-12-07')).toBe(COUNT_SOURCE_TOTAL);
    expect(countSourceOf(b, '2026-01-01')).toBeNull();
    expect(countSourceOf(null, '2026-12-07')).toBeNull();
  });
});

describe('★ 12-07 golden case：合计 93 ⇒ 窗口不关（同花顺条数 77 会误判关闭）', function () {
  it('12-07 合计 = 93，来源 = total', function () {
    const b = _mk([{ date: '2026-12-07', shuliang: '77' }], { '2026-12-07': 93 });
    expect(b.counts.get('2026-12-07')).toBe(93);
    expect(b.sources.get('2026-12-07')).toBe(COUNT_SOURCE_TOTAL);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// scanNewCycleCountsBackward：从今天沿交易日链回溯到「最近一次首日破百」
// ─────────────────────────────────────────────────────────────────────────────

function _scan(chain, today, totalMap, opts) {
  const o = opts || {};
  const idx = new Map();
  chain.forEach(function (d, i) { idx.set(d, i); });
  return scanNewCycleCountsBackward({
    today: today,
    prevOf: function (d) {
      if (!idx.has(d)) return null;
      const i = idx.get(d);
      return i > 0 ? chain[i - 1] : null;
    },
    totalOf: function (d) { return Object.prototype.hasOwnProperty.call(totalMap, d) ? totalMap[d] : null; },
    shuliangOf: function (d) { return o.shuliang ? o.shuliang[d] : null; },
    isTradingDay: o.isTradingDay,
    todayMin: NEW_CYCLE_TODAY_MIN,
    prevBelow: NEW_CYCLE_PREV_BELOW
  });
}

describe('回溯扫描：只算到「最近一次首日破百」为止（等价于全表 lastCross）', function () {
  // 真实链路：11-27=60 → 11-30=103（首日破百 D）→ 12-01=184 → … → 12-07=93（合计）
  //   ⇒ 从 12-07 往回扫到 11-27（D 的前一交易日）就停，11-26 之后一律不算。
  const CHAIN = ['2026-11-27', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'];
  const TOTAL = {
    '2026-11-27': 60, '2026-11-30': 103, '2026-12-01': 184,
    '2026-12-02': 180, '2026-12-03': 187, '2026-12-04': 193, '2026-12-07': 93
  };

  it('12-07 回溯 ⇒ firstDay=11-30，成本 = 窗口长度 + 1（不是全表 239 天）', function () {
    let calls = 0;
    const s = scanNewCycleCountsBackward({
      today: '2026-12-07',
      prevOf: function (d) {
        const i = CHAIN.indexOf(d);
        return i > 0 ? CHAIN[i - 1] : null;
      },
      totalOf: function (d) { calls++; return TOTAL[d]; },
      shuliangOf: function () { return 77; },
      todayMin: NEW_CYCLE_TODAY_MIN,
      prevBelow: NEW_CYCLE_PREV_BELOW
    });
    expect(s.crossed).toBe(true);
    expect(s.firstDay).toBe('2026-11-30');
    expect(calls).toBe(7);                       // 12-07 … 11-27，一共 7 天
    expect(s.counts.get('2026-12-07')).toBe(93);
    expect(s.counts.get('2026-11-27')).toBe(60);
  });

  it('条数 77 但合计 93 ⇒ 破百链用同一把尺子，仍认 11-30 为 D', function () {
    const s = _scan(CHAIN, '2026-12-07', TOTAL, {
      shuliang: { '2026-12-07': 77, '2026-11-27': 60, '2026-11-30': 103 }
    });
    expect(s.firstDay).toBe('2026-11-30');
    expect(s.counts.get('2026-12-07')).toBe(93);
    expect(s.sources.get('2026-12-07')).toBe(COUNT_SOURCE_TOTAL);
  });

  it('★ 若退化成旧口径（条数 77）⇒ 窗口起点仍是 11-30，但 12-07 会读成 77（<80 ⇒ 窗口关）', function () {
    const s = _scan(CHAIN, '2026-12-07', {}, {
      shuliang: { '2026-11-27': 60, '2026-11-30': 103, '2026-12-01': 184, '2026-12-02': 180,
        '2026-12-03': 187, '2026-12-04': 187, '2026-12-07': 77 }
    });
    expect(s.firstDay).toBe('2026-11-30');
    expect(s.counts.get('2026-12-07')).toBe(77);   // 这就是被用户否掉的旧口径
    expect(s.sources.get('2026-12-07')).toBe(COUNT_SOURCE_SHULIANG);
  });

  it('链里没有破百 ⇒ crossed=false、firstDay=null，但仍给出每天的计数', function () {
    const TOTAL2 = { '2026-12-01': 60, '2026-12-02': 70, '2026-12-03': 75, '2026-12-04': 78 };
    const s = _scan(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], '2026-12-04', TOTAL2, {});
    expect(s.crossed).toBe(false);
    expect(s.firstDay).toBeNull();
    expect(s.counts.get('2026-12-01')).toBe(60);
  });

  it('合计缺失 ⇒ 该日回落条数；整条链都靠条数也能认出破百', function () {
    const s = _scan(CHAIN, '2026-12-07', {}, {
      shuliang: { '2026-11-27': 60, '2026-11-30': 103, '2026-12-01': 184, '2026-12-02': 180,
        '2026-12-03': 187, '2026-12-04': 187, '2026-12-07': 77 }
    });
    expect(s.firstDay).toBe('2026-11-30');
    expect(s.sources.get('2026-12-07')).toBe(COUNT_SOURCE_SHULIANG);
    expect(s.fallbackDates.indexOf('2026-12-07') >= 0).toBe(true);
  });

  it('prevOf 返回 null（链断）⇒ 立刻停，不抛错', function () {
    const s = scanNewCycleCountsBackward({
      today: '2026-12-07',
      prevOf: function () { return null; },
      totalOf: function () { return 93; },
      shuliangOf: function () { return null; },
      todayMin: NEW_CYCLE_TODAY_MIN,
      prevBelow: NEW_CYCLE_PREV_BELOW
    });
    expect(s.crossed).toBe(false);
    expect(s.counts.size).toBe(1);
  });

  it('prevOf 不前进（返回同一天）⇒ 不死循环', function () {
    const s = scanNewCycleCountsBackward({
      today: '2026-12-07',
      prevOf: function (d) { return d; },
      totalOf: function () { return 93; },
      shuliangOf: function () { return null; },
      todayMin: NEW_CYCLE_TODAY_MIN,
      prevBelow: NEW_CYCLE_PREV_BELOW
    });
    expect(s.counts.size).toBe(1);
  });

  it('周末污染日不参与破百判定（isTradingDay 过滤）', function () {
    // 08-08 周六 116、08-07 周五 78、08-11 周二 150
    const CHAIN2 = ['2026-08-07', '2026-08-08', '2026-08-11'];
    const s = scanNewCycleCountsBackward({
      today: '2026-08-11',
      prevOf: function (d) {
        const i = CHAIN2.indexOf(d);
        return i > 0 ? CHAIN2[i - 1] : null;
      },
      totalOf: function (d) { return { '2026-08-07': 78, '2026-08-08': 116, '2026-08-11': 150 }[d]; },
      shuliangOf: function () { return null; },
      isTradingDay: function (d) { return d !== '2026-08-08'; },
      todayMin: NEW_CYCLE_TODAY_MIN,
      prevBelow: NEW_CYCLE_PREV_BELOW
    });
    expect(s.crossed).toBe(true);
    expect(s.firstDay).toBe('2026-08-11');
    expect(s.counts.has('2026-08-08')).toBe(false);
  });

  it('今天是空的 ⇒ 直接返回空表（⛔ 拿昨天顶替）', function () {
    const s = scanNewCycleCountsBackward({ today: '', prevOf: function () { return null; } });
    expect(s.counts.size).toBe(0);
    expect(s.crossed).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 端到端金标：12-07 在【合计】口径下必须是第43条（旧【条数】口径会掉回规则①）
// ─────────────────────────────────────────────────────────────────────────────
describe('★ 端到端：12-07 合计口径 ⇒ 第43条（旧条数口径 ⇒ 窗口关闭 ⇒ 规则①）', function () {
  const CHAIN = ['2026-11-27', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'];
  const TOTAL = {
    '2026-11-27': 60, '2026-11-30': 103, '2026-12-01': 184,
    '2026-12-02': 180, '2026-12-03': 187, '2026-12-04': 193, '2026-12-07': 93
  };
  const SHULIANG = {
    '2026-11-27': 60, '2026-11-30': 103, '2026-12-01': 184,
    '2026-12-02': 180, '2026-12-03': 187, '2026-12-04': 187, '2026-12-07': 77
  };

  function _phase(totalMap) {
    const s = scanNewCycleCountsBackward({
      today: '2026-12-07',
      prevOf: function (d) { const i = CHAIN.indexOf(d); return i > 0 ? CHAIN[i - 1] : null; },
      totalOf: function (d) { return Object.prototype.hasOwnProperty.call(totalMap, d) ? totalMap[d] : null; },
      shuliangOf: function (d) { return SHULIANG[d]; },
      todayMin: NEW_CYCLE_TODAY_MIN,
      prevBelow: NEW_CYCLE_PREV_BELOW
    });
    const ph = resolveNewCyclePhase(s.counts, '2026-12-07');
    ph.countSource = s.sources.get('2026-12-07') || null;
    return ph;
  }

  it('合计口径：D=11-30、今天 = D+5 ⇒ phase=continue（第43条），窗口未关', function () {
    const ph = _phase(TOTAL);
    expect(ph.ok).toBe(true);
    expect(ph.phase).toBe('continue');
    expect(ph.firstDay).toBe('2026-11-30');
    expect(ph.dayIndex).toBe(5);
    expect(ph.todayCount).toBe(93);
    expect(ph.countSource).toBe(COUNT_SOURCE_TOTAL);
    expect(ph.closedAt).toBeNull();
  });

  it('旧条数口径：12-07 = 77 ＜ 80 ⇒ 窗口关闭（phase=none、closedAt=12-07）—— 这就是被用户否掉的结果', function () {
    const ph = _phase({});
    expect(ph.phase).toBe('none');
    expect(ph.closedAt).toBe('2026-12-07');
    expect(ph.closedCount).toBe(77);
    expect(ph.todayCount).toBe(77);
  });

  it('合计 93 ⇒ 第43条；合计 79 ⇒ 窗口关闭（边界：严格 ＜ 80）', function () {
    const t2 = Object.assign({}, TOTAL, { '2026-12-07': 79 });
    const ph = _phase(t2);
    expect(ph.phase).toBe('none');
    expect(ph.closedAt).toBe('2026-12-07');
  });
});
