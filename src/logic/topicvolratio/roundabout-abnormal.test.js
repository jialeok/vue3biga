// roundabout-abnormal.test.js — [ROUNDABOUT 2026-11-29 用户口径，逐字] 第三十九条【绕异动成功】
//
// 用户原话：「只是主板的，非主板的不适合这条规则」「前面两天有没有连续两天竞价口径逼近红线的，
//   当天又高开的……当天的竞价口径偏离值是脱离红线的」「竞价大于0%就行」「（要求跌停）这个不用要求」
//   「你就单独开一条规则给这类特殊情况」「灰化范围现在阶段是题材块，其它不是」。
//
// 两条实现各测一遍：
//   ① `judgeRoundaboutHit`（纯函数）—— 国芳命中；九阳 / 新华 / 非主板 / 多票 不命中；
//   ② `_applyRoundaboutSuccess`（规则层收口）—— 只灰题材块、剔出 buyNames、独立块、第三十四条让位。
import { describe, it, expect } from 'vitest';
import { judgeRoundaboutHit } from './roundabout-abnormal.js';
import { _applyRoundaboutSuccess, _buildRoundaboutBuyBlock } from './tvrb-blocks.js';
import { ROUNDABOUT_RULE_NO, ROUNDABOUT_BUY_TAG, ROUNDABOUT_GRAY_TAG } from './tvrb-constants.js';
import { isMainBoardRankEligible } from '../auction/limit-up.js';

function fact(o) {
  return Object.assign({
    ok: true,
    dev10: null,
    dev30: null,
    thr10: 100,
    thr30: 200
  }, o || {});
}

// 全市场主板判据（真实实现，避免在测试里重写一套「300/688 不是主板」）
function mainBoardOf(name) {
  const CODE = { 国芳集团: '601086', 九阳股份: '002242', 新华传媒: '600825', 创业板票: '300001', 科创板票: '688001' };
  return isMainBoardRankEligible(CODE[name] || '');
}

function mapOf(entries) {
  const m = new Map();
  Object.keys(entries).forEach(function(name) { m.set(name, entries[name]); });
  return m;
}

describe('第三十九条 · 绕异动成功 · 纯函数判定', () => {
  it('国芳集团 9/11：10日 96.87 → 92.06 → 86.28，竞价 +2.58% ⇒ 命中', function() {
    const r = judgeRoundaboutHit({
      p2Map: mapOf({ 国芳集团: fact({ dev10: 96.87, dev30: 120, code: '601086' }) }),
      p1Map: mapOf({ 国芳集团: fact({ dev10: 92.06, dev30: 125, code: '601086' }) }),
      t0Map: mapOf({ 国芳集团: fact({ dev10: 86.28, dev30: 118, code: '601086' }) }),
      aucPctMap: new Map([['国芳集团', 2.58]]),
      mainBoardOf: mainBoardOf
    });
    expect(r.hit).toBeTruthy();
    expect(r.hit.name).toBe('国芳集团');
    expect(r.hit.window).toBe(10);
    expect(r.hit.devP2).toBe(96.87);
    expect(r.hit.devP1).toBe(92.06);
    expect(r.hit.dev0).toBe(86.28);
    expect(r.hits.length).toBe(1);
    expect(r.note).toBe('');
  });

  it('九阳股份 11/17：30日已脱离，但竞价 -1.36%（低开）⇒ 不命中', function() {
    const r = judgeRoundaboutHit({
      p2Map: mapOf({ 九阳股份: fact({ dev10: 50, dev30: 195, code: '002242' }) }),
      p1Map: mapOf({ 九阳股份: fact({ dev10: 55, dev30: 190, code: '002242' }) }),
      t0Map: mapOf({ 九阳股份: fact({ dev10: 60, dev30: 163.63, code: '002242' }) }),
      aucPctMap: new Map([['九阳股份', -1.36]]),
      mainBoardOf: mainBoardOf
    });
    expect(r.hit).toBeNull();
    expect(r.hits).toEqual([]);
  });

  it('新华传媒 10/14：脱离日竞价 0.00% ⇒ 不满足「> 0」', function() {
    const r = judgeRoundaboutHit({
      p2Map: mapOf({ 新华传媒: fact({ dev10: 60, dev30: 181.34, code: '600825' }) }),
      p1Map: mapOf({ 新华传媒: fact({ dev10: 62, dev30: 184.59, code: '600825' }) }),
      t0Map: mapOf({ 新华传媒: fact({ dev10: 65, dev30: 177.37, code: '600825' }) }),
      aucPctMap: new Map([['新华传媒', 0]]),
      mainBoardOf: mainBoardOf
    });
    expect(r.hit).toBeNull();
  });

  it('新华传媒 10/19 / 10/30：脱离日竞价 -1.06% / -9.97% ⇒ 不命中', function() {
    [['-1.06', 78.26, 99.52, 99.79], ['-9.97', 158.81, 185.2, 188.6]].forEach(function(row) {
      const r = judgeRoundaboutHit({
        p2Map: mapOf({ 新华传媒: fact({ dev10: row[2], dev30: row[1], code: '600825' }) }),
        p1Map: mapOf({ 新华传媒: fact({ dev10: row[3], dev30: row[1], code: '600825' }) }),
        t0Map: mapOf({ 新华传媒: fact({ dev10: row[2] < 90 ? row[2] : 70, dev30: row[1], code: '600825' }) }),
        aucPctMap: new Map([['新华传媒', Number(row[0])]]),
        mainBoardOf: mainBoardOf
      });
      expect(r.hit).toBeNull();
    });
  });

  it('非主板（创业板 / 科创板）⇒ 不命中', function() {
    const r = judgeRoundaboutHit({
      p2Map: mapOf({
        创业板票: fact({ dev10: 96, code: '300001' }),
        科创板票: fact({ dev10: 97, code: '688001' })
      }),
      p1Map: mapOf({
        创业板票: fact({ dev10: 93, code: '300001' }),
        科创板票: fact({ dev10: 92, code: '688001' })
      }),
      t0Map: mapOf({
        创业板票: fact({ dev10: 80, code: '300001' }),
        科创板票: fact({ dev10: 80, code: '688001' })
      }),
      aucPctMap: new Map([['创业板票', 3], ['科创板票', 3]]),
      mainBoardOf: mainBoardOf
    });
    expect(r.hit).toBeNull();
    expect(r.hits).toEqual([]);
  });

  it('「同一天必须同一窗口」：10日 + 30日 拆开各逼近一天 ⇒ 不命中', function() {
    const r = judgeRoundaboutHit({
      p2Map: mapOf({ 国芳集团: fact({ dev10: 96, dev30: 120, code: '601086' }) }),
      p1Map: mapOf({ 国芳集团: fact({ dev10: 60, dev30: 190, code: '601086' }) }),
      t0Map: mapOf({ 国芳集团: fact({ dev10: 80, dev30: 150, code: '601086' }) }),
      aucPctMap: new Map([['国芳集团', 2]]),
      mainBoardOf: mainBoardOf
    });
    expect(r.hit).toBeNull();
  });

  it('当天仍在逼近（没脱离）⇒ 不命中', function() {
    const r = judgeRoundaboutHit({
      p2Map: mapOf({ 国芳集团: fact({ dev10: 96, code: '601086' }) }),
      p1Map: mapOf({ 国芳集团: fact({ dev10: 92, code: '601086' }) }),
      t0Map: mapOf({ 国芳集团: fact({ dev10: 91, code: '601086' }) }),
      aucPctMap: new Map([['国芳集团', 2]]),
      mainBoardOf: mainBoardOf
    });
    expect(r.hit).toBeNull();
  });

  it('命中 ≥2 只 ⇒ 不接管（hit:null）+ 说明列出全部', function() {
    const r = judgeRoundaboutHit({
      p2Map: mapOf({
        国芳集团: fact({ dev10: 96, code: '601086' }),
        九阳股份: fact({ dev10: 97, code: '002242' })
      }),
      p1Map: mapOf({
        国芳集团: fact({ dev10: 92, code: '601086' }),
        九阳股份: fact({ dev10: 93, code: '002242' })
      }),
      t0Map: mapOf({
        国芳集团: fact({ dev10: 80, code: '601086' }),
        九阳股份: fact({ dev10: 85, code: '002242' })
      }),
      aucPctMap: new Map([['国芳集团', 2], ['九阳股份', 1]]),
      mainBoardOf: mainBoardOf
    });
    expect(r.hit).toBeNull();
    expect(r.hits.length).toBe(2);
    expect(r.note).toContain('唯一');
  });

  it('三天里缺一天事实 ⇒ 这只判不出（不猜）', function() {
    const r = judgeRoundaboutHit({
      p2Map: mapOf({ 国芳集团: fact({ dev10: 96, code: '601086' }) }),
      p1Map: new Map(),
      t0Map: mapOf({ 国芳集团: fact({ dev10: 80, code: '601086' }) }),
      aucPctMap: new Map([['国芳集团', 2]]),
      mainBoardOf: mainBoardOf
    });
    expect(r.hit).toBeNull();
  });
});

describe('第三十九条 · 规则层收口（只灰题材块）', () => {
  const HIT = {
    name: '国芳集团', code: '601086', window: 10,
    devP2: 96.87, devP1: 92.06, dev0: 86.28, thr: 100, aucPct: 2.58
  };

  function outOf(picks, opts) {
    return Object.assign({
      abnormal: { show: false },
      blocks: [{ topic: '电力新能源', picks: picks.slice(0, 1), notes: [] }, { topic: '农业', picks: picks.slice(1), notes: [] }],
      buyNames: new Set(picks.map(function(p) { return p.name; })),
      notes: [],
      roundaboutBuy: null,
      buy: { roundaboutBuy: null }
    }, opts || {});
  }

  it('命中股不在块里 ⇒ 云煤能源 / 新农开发 全灰、剔出 buyNames、新增独立块', function() {
    const out = outOf([
      { name: '云煤能源', buyActionTag: '竞价买', position: '重仓' },
      { name: '新农开发', buyActionTag: '竞价买', position: '重仓' }
    ]);
    const res = _applyRoundaboutSuccess(out, HIT, {}, []);
    expect(res.count).toBe(2);
    expect(res.inBlock).toBe(false);
    expect(res.block).toBeTruthy();

    const by = {};
    out.blocks[0].picks.concat(out.blocks[1].picks).forEach(function(p) { by[p.name] = p; });
    expect(by['云煤能源'].buyActionTag).toBe(ROUNDABOUT_GRAY_TAG);
    expect(by['云煤能源'].noBuyRowGray).toBe(true);
    expect(by['云煤能源'].position).toBe('');
    expect(by['新农开发'].buyActionTag).toBe(ROUNDABOUT_GRAY_TAG);
    expect(out.buyNames.has('云煤能源')).toBe(false);
    expect(out.buyNames.has('新农开发')).toBe(false);

    expect(out.roundaboutBuy).toBeTruthy();
    expect(out.buy.roundaboutBuy).toBe(out.roundaboutBuy);
    expect(out.roundaboutBuy.picks[0].name).toBe('国芳集团');
    expect(out.roundaboutBuy.picks[0].buyActionTag).toBe(ROUNDABOUT_BUY_TAG);
    expect(out.roundaboutBuy.ruleNo).toBe(ROUNDABOUT_RULE_NO);
    expect(out.roundaboutBuy.picks[0].actionNote).toContain('96.87');
    expect(out.buyNames.has('国芳集团')).toBe(true);
    expect(out.blocks[1].notes.join('\n')).toContain('第' + ROUNDABOUT_RULE_NO + '条');
  });

  it('命中股已在块里 ⇒ 就地打标签、不重复开块；同块其它票灰化', function() {
    const out = outOf([
      { name: '国芳集团', buyActionTag: '竞价买' },
      { name: '新农开发', buyActionTag: '竞价买' }
    ]);
    const res = _applyRoundaboutSuccess(out, HIT, {}, []);
    expect(res.inBlock).toBe(true);
    expect(res.block).toBeNull();
    expect(out.roundaboutBuy).toBeNull();

    const by = {};
    out.blocks[0].picks.concat(out.blocks[1].picks).forEach(function(p) { by[p.name] = p; });
    expect(by['国芳集团'].buyActionTag).toBe(ROUNDABOUT_BUY_TAG);
    expect(by['国芳集团'].roundaboutBuy).toBe(true);
    expect(by['新农开发'].buyActionTag).toBe(ROUNDABOUT_GRAY_TAG);
    expect(out.buyNames.has('国芳集团')).toBe(true);
    expect(out.buyNames.has('新农开发')).toBe(false);
  });

  it('已经是「不买」的票不重复改写（保留更具体的原因）', function() {
    const out = outOf([
      { name: '云煤能源', buyActionTag: '逼近红线不买', noBuyRowGray: true }
    ]);
    _applyRoundaboutSuccess(out, HIT, {}, []);
    expect(out.blocks[0].picks[0].buyActionTag).toBe('逼近红线不买');
    expect(out.blocks[0].picks[0].roundaboutGray).toBeUndefined();
  });

  it('第三十四条全场空仓 ⇒ 本条让位（零副作用）', function() {
    const out = outOf([{ name: '云煤能源', buyActionTag: '竞价买' }], { abnormal: { show: true } });
    const res = _applyRoundaboutSuccess(out, HIT, {}, []);
    expect(res.count).toBe(0);
    expect(out.blocks[0].picks[0].buyActionTag).toBe('竞价买');
    expect(out.roundaboutBuy).toBeNull();
  });

  it('未命中（hit=null）⇒ 零副作用', function() {
    const out = outOf([{ name: '云煤能源', buyActionTag: '竞价买' }]);
    const res = _applyRoundaboutSuccess(out, null, {}, []);
    expect(res.count).toBe(0);
    expect(out.blocks[0].picks[0].buyActionTag).toBe('竞价买');
  });

  it('独立块：标题 / 标签 / 三条事实 / 不在块里的占比留空说明', function() {
    const blk = _buildRoundaboutBuyBlock(HIT, [], {});
    expect(blk).toBeTruthy();
    expect(blk.block.topic).toContain('绕异动成功');
    expect(blk.picks[0].buyActionTag).toBe(ROUNDABOUT_BUY_TAG);
    const all = [blk.reason].concat(blk.notes).join('\n');
    expect(all).toContain('96.87');
    expect(all).toContain('92.06');
    expect(all).toContain('86.28');
    expect(all).toContain('+2.58%');
    expect(all).toContain('只认主板');
    expect(blk.notes.join('\n')).toContain('占比');
  });
});
