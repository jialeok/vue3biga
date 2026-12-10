// single-limitdown-apply.test.js — 第四十六条【规则层收口 + 显示层叠加】的行为锁
//
// 为什么单独一份：判定纯函数（single-limitdown-low-open.test.js）通过 ≠ 屏幕上生效。
// 这里锁三件事（对应 stock-rule-guard 铁律 5 / 6）：
//   ① 命中行：灰化 + 标签 + 说明 + 剔出 buyNames；
//   ② 已被别的规则灰化的行：并列追加标签（⛔ 不覆盖），说明前置；
//   ③ 历史日显示层叠加：不改写存档、幂等、只在命中时返回新对象。
import { describe, it, expect } from 'vitest';
import { _applySingleLimitDownNoBuy } from './tvrb-blocks.js';
import { applySingleLimitDownOverlay } from './single-limitdown-overlay.js';
import { SINGLE_LD_NO_BUY_TAG } from './tvrb-constants.js';

// 真实案例（2026-12-10 用户点名）
const FES_DATE = '2026-04-09';
const FES_OPT = {
  prevDate: '2026-04-08', prev2Date: '2026-04-07',
  closePctOf: function (d, n) {
    if (n !== '法尔胜') return null;
    if (d === '2026-04-08') return -9.88;
    if (d === '2026-04-07') return 9.99;
    return null;
  },
  auctionPctOf: function () { return -3.02; },
  codeOf: function () { return '000890'; }
};

function _plan(rows) {
  const block = { topic: '电子/通信/算力', picks: rows, notes: [] };
  return { blocks: [block], buy: { heavy: block }, buyNames: new Set(rows.map(r => r.name)), sell: [], notes: [], pickCount: rows.length };
}

describe('第四十六条 · 规则层收口', function () {
  it('04-09 法尔胜：灰化 + 标签 + 说明 + 剔出 buyNames', function () {
    const out = _plan([{ name: '法尔胜', code: '000890', aucPct: -3.02, buyActionTag: '尾盘买', actionNote: '原说明' }]);
    const res = _applySingleLimitDownNoBuy(out, FES_OPT);
    const p = out.blocks[0].picks[0];
    expect(res.count).toBe(1);
    expect(p.buyActionTag).toBe(SINGLE_LD_NO_BUY_TAG);
    expect(p.noBuyRowGray).toBe(true);
    expect(p.actionNote).toContain('不买');
    expect(p.actionNote).toContain('-9.88');
    expect(out.buyNames.has('法尔胜')).toBe(false);
  });

  it('已被别的规则灰化的行：并列追加标签，原标签与说明保留（铁律 5）', function () {
    const out = _plan([{ name: '法尔胜', code: '000890', aucPct: -3.02, buyActionTag: '抱团不成立 · 竞价跌停', actionNote: '旧规则说明' }]);
    const res = _applySingleLimitDownNoBuy(out, FES_OPT);
    const p = out.blocks[0].picks[0];
    expect(res.stacked).toEqual(['法尔胜']);
    expect(p.buyActionTag).toBe('抱团不成立 · 竞价跌停');
    expect(p.extraActionTags.map(t => t.tag)).toContain(SINGLE_LD_NO_BUY_TAG);
    expect(p.actionNote).toContain('不买');
    expect(p.actionNote).toContain('旧规则说明');
  });

  it('幂等：同一条规则对同一行只叠一次', function () {
    const out = _plan([{ name: '法尔胜', code: '000890', aucPct: -3.02 }]);
    expect(_applySingleLimitDownNoBuy(out, FES_OPT).count).toBe(1);
    expect(_applySingleLimitDownNoBuy(out, FES_OPT).count).toBe(0);
  });

  it('D-2 也是跌停（两连跌）⇒ 不命中', function () {
    const out = _plan([{ name: '金时科技', code: '002951', aucPct: -6.32 }]);
    const res = _applySingleLimitDownNoBuy(out, {
      prevDate: '2026-06-08', prev2Date: '2026-06-05',
      closePctOf: function (d) { return d === '2026-06-08' ? -10.0 : -10.0; },
      auctionPctOf: function () { return -6.32; }
    });
    expect(res.count).toBe(0);
    expect(out.blocks[0].picks[0].noBuyRowGray).toBeUndefined();
  });

  it('§10 数据读不到 ⇒ 判不出、不施加限制', function () {
    const out = _plan([{ name: '法尔胜', aucPct: -3.02 }]);
    const res = _applySingleLimitDownNoBuy(out, {
      prevDate: '2026-04-08', prev2Date: '2026-04-07',
      closePctOf: function () { return null; },
      auctionPctOf: function () { return -3.02; }
    });
    expect(res.count).toBe(0);
    expect(res.unknown).toContain('法尔胜');
  });
});

describe('第四十六条 · 显示层叠加（历史日期）', function () {
  it('存档不被改写、返回新对象；命中行带标签', function () {
    const archive = _plan([{ name: '法尔胜', code: '000890', aucPct: -3.02, buyActionTag: '尾盘买', actionNote: '存档原文' }]);
    const seen = applySingleLimitDownOverlay(archive, FES_OPT);
    expect(seen).not.toBe(archive);
    expect(archive.blocks[0].picks[0].buyActionTag).toBe('尾盘买');      // 存档原样
    expect(seen.blocks[0].picks[0].buyActionTag).toBe(SINGLE_LD_NO_BUY_TAG);
    expect(seen.notes.join('')).toContain('显示层叠加');
  });

  it('幂等：对已叠过的那一份再叠 ⇒ 原样返回（同一个引用）', function () {
    const archive = _plan([{ name: '法尔胜', code: '000890', aucPct: -3.02 }]);
    const once = applySingleLimitDownOverlay(archive, FES_OPT);
    expect(applySingleLimitDownOverlay(once, FES_OPT)).toBe(once);
  });

  it('零命中 ⇒ 原样返回同一个引用', function () {
    const archive = _plan([{ name: '无关票', code: '600000', aucPct: 1.2 }]);
    expect(applySingleLimitDownOverlay(archive, FES_OPT)).toBe(archive);
  });

  it('全场空仓（abnormal.show）⇒ 不叠', function () {
    const archive = _plan([{ name: '法尔胜', code: '000890', aucPct: -3.02 }]);
    archive.abnormal = { show: true };
    expect(applySingleLimitDownOverlay(archive, FES_OPT)).toBe(archive);
  });
});
