// sub-new-ban.test.js — 第四十九条【次新股不选】的判定 + 规则层收口 + 显示层叠加 行为锁
//
// 覆盖（对应 stock-rule-guard 铁律 4 / 5 / 6 与 §10）：
//   ① 判定：展示日 − 上市日 < 365 自然日 ⇒ 次新（同花顺 885598 口径）；满 365 天不算；
//      读不到上市日期 / 上市日晚于展示日 ⇒ 判不出（⛔ 不猜）。
//   ② 规则层收口：命中行 灰化 + 标签 + 说明 + 剔出 buyNames；已被别的规则灰化的行 并列追加标签（⛔ 不覆盖）；
//      幂等；整块命中写块 notes；§10 判不出写 notes 不施加限制。
//   ③ 显示层叠加：不改写存档、返回新对象、幂等、零命中/全场空仓 原样返回。
//   ④ 常量登记：不买标签必须在 NO_BUY_ACTION_TAGS（否则「选股 N 只」计数虚高）；手册有条目。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  judgeSubNew, subNewNoBuyNote, subNewSellNote,
  SUBNEW_LISTING_DAYS, SUBNEW_RULE_NO,
  SUBNEW_STATUS_HIT, SUBNEW_STATUS_NOT_SUBNEW, SUBNEW_STATUS_DATE_UNKNOWN, SUBNEW_STATUS_LISTING_UNKNOWN
} from './sub-new-ban.js';
import { _applySubNewNoBuy } from './tvrb-blocks.js';
import { applySubNewOverlay } from './sub-new-overlay.js';
import { SUBNEW_NO_BUY_TAG, SUBNEW_SELL_TAG, NO_BUY_ACTION_TAGS } from './tvrb-constants.js';

const HERE = dirname(fileURLToPath(import.meta.url));

// 真实案例（2026-12-24 用户点名）
const AITEKE = { date: '2026-12-23', listingDate: '2026-04-16' };   // 251 天
const JIANGSHUN = { date: '2026-01-26', listingDate: '2025-04-24' }; // 277 天

function _plan(rows) {
  const block = { topic: '十日周期候补 · 新能源汽车', picks: rows, notes: [] };
  return {
    blocks: [block],
    buy: { heavy: block },
    buyNames: new Set(rows.map((r) => r.name)),
    sell: [],
    notes: [],
    pickCount: rows.length
  };
}

describe('第四十九条 · 判定纯函数（judgeSubNew）', function () {
  it('2026-12-23 埃泰克（2026-04-16 上市）⇒ 251 天 ⇒ 命中', function () {
    const j = judgeSubNew(AITEKE);
    expect(j.hit).toBe(true);
    expect(j.status).toBe(SUBNEW_STATUS_HIT);
    expect(j.days).toBe(251);
    expect(j.date).toBe('2026-12-23');
    expect(j.listingDate).toBe('2026-04-16');
  });

  it('2026-01-26 江顺科技（2025-04-24 上市）⇒ 277 天 ⇒ 命中', function () {
    const j = judgeSubNew(JIANGSHUN);
    expect(j.hit).toBe(true);
    expect(j.status).toBe(SUBNEW_STATUS_HIT);
    expect(j.days).toBe(277);
  });

  it('边界：364 天命中、365 天不命中（同花顺口径「小于 365 天」）', function () {
    const j364 = judgeSubNew({ date: '2026-12-31', listingDate: '2026-01-01' }); // 364 天
    expect(j364.days).toBe(364);
    expect(j364.hit).toBe(true);
    const j365 = judgeSubNew({ date: '2027-01-01', listingDate: '2026-01-01' }); // 365 天
    expect(j365.days).toBe(365);
    expect(j365.hit).toBe(false);
    expect(j365.status).toBe(SUBNEW_STATUS_NOT_SUBNEW);
    expect(SUBNEW_LISTING_DAYS).toBe(365);
  });

  it('老股不命中（粤宏远Ａ 1994-08-15 上市）', function () {
    const j = judgeSubNew({ date: '2026-12-23', listingDate: '1994-08-15' });
    expect(j.hit).toBe(false);
    expect(j.status).toBe(SUBNEW_STATUS_NOT_SUBNEW);
  });

  it('§10：上市日期读不到 ⇒ 判不出（hit=false, listing-unknown）', function () {
    const j = judgeSubNew({ date: '2026-12-23', listingDate: '' });
    expect(j.hit).toBe(false);
    expect(j.status).toBe(SUBNEW_STATUS_LISTING_UNKNOWN);
  });

  it('§10：展示日读不到 / 非法 ⇒ 判不出（date-unknown）', function () {
    expect(judgeSubNew({ date: '', listingDate: '2026-04-16' }).status).toBe(SUBNEW_STATUS_DATE_UNKNOWN);
    expect(judgeSubNew({ date: '2026-13-40', listingDate: '2026-04-16' }).status).toBe(SUBNEW_STATUS_DATE_UNKNOWN);
  });

  it('§10：上市日晚于展示日（数据异常）⇒ 判不出（⛔ 不猜成次新/不是次新）', function () {
    const j = judgeSubNew({ date: '2026-04-15', listingDate: '2026-04-16' });
    expect(j.hit).toBe(false);
    expect(j.status).toBe(SUBNEW_STATUS_LISTING_UNKNOWN);
  });

  it('容忍时间戳形态（东财 LISTING_DATE = "2026-04-16 00:00:00"）', function () {
    const j = judgeSubNew({ date: '2026-12-23', listingDate: '2026-04-16 00:00:00' });
    expect(j.hit).toBe(true);
    expect(j.listingDate).toBe('2026-04-16');
    expect(j.days).toBe(251);
  });

  it('行内说明写清 上市日期 / 天数 / 为什么不能买 / 不替补不顺延', function () {
    const j = judgeSubNew(AITEKE);
    const note = subNewNoBuyNote(AITEKE, j);
    expect(note).toContain('第' + SUBNEW_RULE_NO + '条');
    expect(note).toContain('2026-04-16');
    expect(note).toContain('251');
    expect(note).toContain('365');
    expect(note).toContain('不买');
    expect(note).toContain('不替补');
    expect(note).toContain('不顺延');
  });

  it('卖点侧说明同源（铁律 4：⛔ 不能还标【持有】）', function () {
    const sellNote = subNewSellNote(judgeSubNew(AITEKE));
    expect(sellNote).toContain('第' + SUBNEW_RULE_NO + '条');
    expect(sellNote).toContain('251');
    expect(sellNote).toContain('不买');
    expect(sellNote).toContain('持有');
  });
});

describe('第四十九条 · 规则层收口（_applySubNewNoBuy）', function () {
  const optOf = function (map) {
    return {
      date: '2026-12-23',
      listingDateOf: function (n) { return map[n] || ''; }
    };
  };

  it('12-23 埃泰克：灰化 + 标签 + 说明 + 剔出 buyNames；同块老股照常可买', function () {
    const out = _plan([
      { name: '埃泰克', code: '603293', buyActionTag: '十日候补', actionNote: '原说明' },
      { name: '粤宏远Ａ', code: '000573', buyActionTag: '十日候补', actionNote: '原说明' }
    ]);
    const res = _applySubNewNoBuy(out, optOf({ '埃泰克': '2026-04-16', '粤宏远Ａ': '1994-08-15' }));
    const p = out.blocks[0].picks[0];
    const other = out.blocks[0].picks[1];
    expect(res.count).toBe(1);
    expect(res.names).toEqual(['埃泰克']);
    expect(p.buyActionTag).toBe(SUBNEW_NO_BUY_TAG);
    expect(p.noBuyRowGray).toBe(true);
    expect(p.subNewNoBuy).toBe(true);
    expect(p.position).toBe('');
    expect(p.holdTag).toBe('');
    expect(p.actionNote).toContain('2026-04-16');
    expect(p.actionNote).toContain('251');
    expect(out.buyNames.has('埃泰克')).toBe(false);
    expect(out.buyNames.has('粤宏远Ａ')).toBe(true);
    expect(other.noBuyRowGray).toBeUndefined();
    expect(other.buyActionTag).toBe('十日候补');
    expect(out.notes.join('')).toContain('第' + SUBNEW_RULE_NO + '条');
  });

  it('已被别的规则灰化的行：并列追加标签 + 前置说明，原标签与说明保留（铁律 5）', function () {
    const out = _plan([
      { name: '埃泰克', code: '603293', buyActionTag: '退潮不买', actionNote: '旧规则说明' }
    ]);
    const res = _applySubNewNoBuy(out, optOf({ '埃泰克': '2026-04-16' }));
    const p = out.blocks[0].picks[0];
    expect(res.count).toBe(1);
    expect(res.names).toEqual([]);
    expect(res.stacked).toEqual(['埃泰克']);
    expect(p.buyActionTag).toBe('退潮不买');
    expect(p.extraActionTags.map((t) => t.tag)).toContain(SUBNEW_NO_BUY_TAG);
    expect(p.actionNote).toContain('251');
    expect(p.actionNote).toContain('旧规则说明');
  });

  it('幂等：同一条规则对同一行只叠一次', function () {
    const out = _plan([{ name: '埃泰克', code: '603293' }]);
    expect(_applySubNewNoBuy(out, optOf({ '埃泰克': '2026-04-16' })).count).toBe(1);
    expect(_applySubNewNoBuy(out, optOf({ '埃泰克': '2026-04-16' })).count).toBe(0);
  });

  it('整块全命中 ⇒ 写 b.notes + b.subNewGray', function () {
    const out = _plan([{ name: '埃泰克', code: '603293' }]);
    _applySubNewNoBuy(out, optOf({ '埃泰克': '2026-04-16' }));
    expect(out.blocks[0].subNewGray).toBe(true);
    expect(out.blocks[0].notes.join('')).toContain('次新股');
  });

  it('§10：上市日期读不到 ⇒ 判不出、不施加限制，并写进 notes', function () {
    const out = _plan([{ name: '某票', code: '600000' }]);
    const res = _applySubNewNoBuy(out, optOf({}));
    expect(res.count).toBe(0);
    expect(res.unknown).toContain('某票');
    expect(out.blocks[0].picks[0].noBuyRowGray).toBeUndefined();
    expect(out.buyNames.has('某票')).toBe(true);
    expect(out.notes.join('')).toContain('判不出');
  });

  it('§10：展示日缺 / 取值器缺 ⇒ 零行为（不写 notes）', function () {
    const out = _plan([{ name: '埃泰克', code: '603293' }]);
    expect(_applySubNewNoBuy(out, { date: '', listingDateOf: function () { return '2026-04-16'; } }).count).toBe(0);
    expect(_applySubNewNoBuy(out, { date: '2026-12-23' }).count).toBe(0);
    expect(out.notes.length).toBe(0);
    expect(out.buyNames.has('埃泰克')).toBe(true);
  });

  it('老股（上市已满 365 天）⇒ 零命中、不改任何字段', function () {
    const out = _plan([{ name: '粤宏远Ａ', code: '000573', buyActionTag: '十日候补' }]);
    const res = _applySubNewNoBuy(out, optOf({ '粤宏远Ａ': '1994-08-15' }));
    expect(res.count).toBe(0);
    expect(res.unknown).toEqual([]);
    expect(out.blocks[0].picks[0].buyActionTag).toBe('十日候补');
    expect(out.buyNames.has('粤宏远Ａ')).toBe(true);
  });
});

describe('第四十九条 · 显示层叠加（历史日期存档）', function () {
  const optOf = function () {
    return { date: '2026-12-23', listingDateOf: function (n) { return n === '埃泰克' ? '2026-04-16' : ''; } };
  };

  it('存档不被改写、返回新对象；命中行带标签 + 叠加说明 + pickCount 扣减', function () {
    const archive = _plan([{ name: '埃泰克', code: '603293', buyActionTag: '十日候补', actionNote: '存档原文' }]);
    const seen = applySubNewOverlay(archive, optOf());
    expect(seen).not.toBe(archive);
    expect(archive.blocks[0].picks[0].buyActionTag).toBe('十日候补');   // 存档原样
    expect(seen.blocks[0].picks[0].buyActionTag).toBe(SUBNEW_NO_BUY_TAG);
    expect(seen.blocks[0].picks[0].actionNote).toContain('251');
    expect(seen.notes.join('')).toContain('显示层叠加');
    expect(seen.pickCount).toBe(0);
  });

  it('幂等：对已叠过的那一份再叠 ⇒ 原样返回（同一个引用）', function () {
    const archive = _plan([{ name: '埃泰克', code: '603293' }]);
    const once = applySubNewOverlay(archive, optOf());
    expect(applySubNewOverlay(once, optOf())).toBe(once);
  });

  it('零命中 / 读不到上市日期 ⇒ 原样返回同一个引用', function () {
    const archive = _plan([{ name: '粤宏远Ａ', code: '000573' }]);
    expect(applySubNewOverlay(archive, optOf())).toBe(archive);
    const archive2 = _plan([{ name: '某票', code: '600000' }]);
    expect(applySubNewOverlay(archive2, optOf())).toBe(archive2);
  });

  it('全场空仓（abnormal.show）/ 数据闸门 ⇒ 不叠', function () {
    const a1 = _plan([{ name: '埃泰克', code: '603293' }]);
    a1.abnormal = { show: true };
    expect(applySubNewOverlay(a1, optOf())).toBe(a1);
    const a2 = _plan([{ name: '埃泰克', code: '603293' }]);
    a2.buyDataGate = { blocked: true };
    expect(applySubNewOverlay(a2, optOf())).toBe(a2);
  });
});

describe('第四十九条 · 常量登记 / 手册 / 静态锁', function () {
  it('不买标签必须并入 NO_BUY_ACTION_TAGS（否则「选股 N 只」计数虚高）', function () {
    expect(NO_BUY_ACTION_TAGS).toContain(SUBNEW_NO_BUY_TAG);
  });

  it('编号 / 标签一致', function () {
    expect(SUBNEW_RULE_NO).toBe('四十九');
    expect(SUBNEW_NO_BUY_TAG).toContain('次新股');
    expect(SUBNEW_SELL_TAG).toContain('次新股');
  });

  it('手册有第四十九条条目（编号取自常量，⛔ 不写死 365）', function () {
    const src = readFileSync(join(HERE, 'tvrb-rules-lines.js'), 'utf8');
    expect(src).toContain('四十九条、【次新股不选】');
    expect(src).toContain('SUBNEW_LISTING_DAYS');
    expect(src).toContain('SUBNEW_NO_BUY_TAG');
    expect(src).toContain('SUBNEW_SELL_TAG');
  });

  it('规则层收口 / 卖点同步 / 显示层叠加 接线锁（形态锁，不锁注释）', function () {
    const plan = readFileSync(join(HERE, 'tvrb-plan.js'), 'utf8');
    expect(plan).toContain('out.subNewBan = _applySubNewNoBuy(out,');
    expect(plan).toContain('SUBNEW_SELL_TAG');
    expect(plan).toContain('subNewSellNote(');
    const board = readFileSync(join(HERE, '../../composables/useTopicVolRatioBoard.js'), 'utf8');
    expect(board).toContain('applySubNewOverlay(');
    expect(board).toContain('getListingDate(');
  });
});
