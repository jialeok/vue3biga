// prev-reversal-overlay.test.js — 第四十五条【抢购高潮 · 反包未封板不买】的收口 + 显示层叠加单测
//
// ★ 本文件是 2026-12-09 用户验收报障后补的（原话，逐字）：
//   「金牛化工3月19日还是正常显示啊，显示35条抱团规则，也没有灰化，8月21日一鸣食品买点侧也没有说明，
//     还是之前那个竞价一字跌停起作用灰化，应该还要加上这个新规则灰化标签并添加上说明，
//     **这个可以叠加的不冲突**。这样我才知道是那条规则同时生效。」
//   「要确保一切正常才能交付任务，要有一套从你们的写代码逻辑，到用户体验完全吻合需求才算完成。」
//
// 覆盖六层：
//   ① 金牛化工 03-19（真库数字）· 第三十五条【30日涨幅抱团】的可买行 ⇒ 灰化 + 标签 + 说明 + 出计数；
//   ② 一鸣食品 08-21（真库数字）· 已被第三十二条灰化的行 ⇒ **并列追加**本规则标签 + 前置说明，
//      原标签 / 原说明原样保留（用户口径「可以叠加的不冲突」）；
//   ③ 反包日封住涨停（京能电力 05-21 那种）⇒ ⛔ 不拦（不算命中）；
//   ④ 判不出（逐日涨幅读不到）⇒ 原样返回，⛔ 不灰、⛔ 不猜；
//   ⑤ 幂等：对叠加结果再叠一次 ⇒ 原样返回（⛔ 不出现第二枚同名标签）；
//   ⑥ 显示层必须真的接上（静态锁）：`useTopicVolRatioBoard.js` 必须 import 并调用
//      `applyPrevReversalOverlay` —— 这次报障的根因就是「规则层算了，屏幕没接」。

import { describe, it, expect } from 'vitest';
import { applyPrevReversalOverlay } from './prev-reversal-overlay.js';
import {
  PREV_REVERSAL_NO_BUY_TAG, NO_BUY_ACTION_TAGS
} from './tvrb-constants.js';
import { _applyPrevReversalNoBuy } from './tvrb-blocks.js';
import { _isBuyablePick } from './tvrb-utils.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** 逐日取值器：dates = { '2026-03-18': { 金牛化工: { close: -10, auc: -3.11 } } } */
function gettersFactory(dates) {
  const read = function (date, name, key) {
    const m = dates[date];
    if (!m) return null;
    const row = m[name];
    if (!row) return null;
    const v = row[key];
    return (v === undefined) ? null : v;
  };
  return {
    codeOf: function () { return ''; },
    closePctOf: function (d, n) { return read(d, n, 'close'); },
    auctionPctOf: function (d, n) { return read(d, n, 'auc'); }
  };
}

// ── 金牛化工 2026-03-19：真库 `market_metrics(scope=auction)` 原值 ────────────────
//   03-16 收 +8.62 / 竞 +0.00 ｜ 03-17 收 +4.89 / 竞 −5.71（大反包、没封板）
//   03-18 收 −10.00（跌停） ｜ 03-19 收 +3.22 / 竞 +6.51
const JINNIU = {
  '2026-03-18': { 金牛化工: { close: -10.00, auc: -3.11 } },
  '2026-03-17': { 金牛化工: { close: 4.89, auc: -5.71 } },
  '2026-03-16': { 金牛化工: { close: 8.62, auc: 0 } },
  '2026-03-19': { 金牛化工: { close: 3.22, auc: 6.51 } }
};
const JINNIU_OPT = Object.assign({
  prevDate: '2026-03-18', prev2Date: '2026-03-17', prev3Date: '2026-03-16'
}, gettersFactory(JINNIU));

// ── 一鸣食品 2026-08-21：真库原值 ────────────────────────────────────────────────
//   08-18 收 +10.00 / 竞 +0.00 ｜ 08-19 收 −10.00（跌停）/ 竞 −10.00
//   08-20 收 +0.86 / 竞 −9.99（大反包、没封板）｜ 08-21 收 −9.99 / 竞 −9.96
const YIMING = {
  '2026-08-20': { 一鸣食品: { close: 0.86, auc: -9.99 } },
  '2026-08-19': { 一鸣食品: { close: -10.00, auc: -10.00 } },
  '2026-08-18': { 一鸣食品: { close: 10.00, auc: 0 } },
  '2026-08-21': { 一鸣食品: { close: -9.99, auc: -9.96 } }
};
const YIMING_OPT = Object.assign({
  prevDate: '2026-08-20', prev2Date: '2026-08-19', prev3Date: '2026-08-18'
}, gettersFactory(YIMING));

/** 第三十五条那种「独立买点块」（不在 plan.blocks 里，走 EXTRA_BLOCK_KEYS） */
function top30Out(row) {
  const block = { block: { topic: '化工' }, ruleNo: '三十五', picks: [row], notes: [] };
  return {
    blocks: [],
    buy: {},
    top30Huddle: block,
    notes: [],
    buyNames: new Set([row.name]),
    pickCount: 1
  };
}

describe('第四十五条 · 金牛化工 2026-03-19（第三十五条抱团的可买行 ⇒ 灰化）', () => {
  function row() {
    return {
      name: '金牛化工',
      buyActionTag: '30日涨幅抱团',
      buyActionTone: 'newdragon',
      actionNote: '【第三十五条 · 30日涨幅抱团】…可以买…'
    };
  }

  it('命中 ⇒ 标签 / 灰化 / 说明 / 出计数 / 剔出 buyNames', function () {
    const out = top30Out(row());
    const res = _applyPrevReversalNoBuy(out, JINNIU_OPT);
    expect(res.count).toBe(1);
    expect(res.names).toEqual(['金牛化工']);
    expect(res.stacked).toEqual([]);
    const p = out.top30Huddle.picks[0];
    expect(p.buyActionTag).toBe(PREV_REVERSAL_NO_BUY_TAG);
    expect(p.noBuyRowGray).toBe(true);
    expect(p.prevReversalNoLimit).toBe(true);
    expect(p.actionNote).toContain('第');                             // 说明是 Logic 层拼好的整句
    expect(p.actionNote).toContain('2026-03-18 收盘 -10.00%（跌停）');
    expect(p.actionNote).toContain('2026-03-17 竞价 -5.71% → 收盘 +4.89%');
    expect(out.buyNames.has('金牛化工')).toBe(false);
    // 计数口径：命中行不再算「能下单」
    expect(_isBuyablePick(p)).toBe(false);
    expect(NO_BUY_ACTION_TAGS).toContain(PREV_REVERSAL_NO_BUY_TAG);
  });

  it('显示层叠加：pickCount 跟着减 1；原始存档对象一个字都不改', function () {
    const out = top30Out(row());
    const shown = applyPrevReversalOverlay(out, JINNIU_OPT);
    expect(shown).not.toBe(out);                                    // 返回新对象（⛔ 不污染存档）
    expect(shown.pickCount).toBe(0);
    expect(out.pickCount).toBe(1);
    expect(out.top30Huddle.picks[0].buyActionTag).toBe('30日涨幅抱团');   // 存档原样
    expect(out.top30Huddle.picks[0].noBuyRowGray).toBeUndefined();
    expect(shown.top30Huddle.picks[0].buyActionTag).toBe(PREV_REVERSAL_NO_BUY_TAG);
    expect(shown.notes.join('｜')).toContain('显示层叠加');
  });
});

describe('第四十五条 · 一鸣食品 2026-08-21（已被第三十二条灰化 ⇒ 并列叠加，不覆盖）', () => {
  function yimingOut() {
    const block = {
      block: { topic: '医药' },
      ruleNo: '三十二',
      picks: [{
        name: '一鸣食品',
        buyActionTag: '抱团不成立 · 竞价跌停',
        buyActionTone: 'ebb',
        noBuyRowGray: true,
        actionNote: '【第三十二条 · 弱势切抱团】本股今天 9:25 竞价涨幅 -9.96% = 【竞价跌停】…'
      }],
      notes: []
    };
    return { blocks: [block], buy: {}, notes: [], buyNames: new Set(), pickCount: 0 };
  }

  it('原标签保留 + 并列追加本规则标签 + 本规则说明前置、原说明保留', function () {
    const out = yimingOut();
    const res = _applyPrevReversalNoBuy(out, YIMING_OPT);
    expect(res.count).toBe(1);
    expect(res.stacked).toEqual(['一鸣食品']);       // ★ 用户口径：叠加、不跳过
    expect(res.names).toEqual([]);
    const p = out.blocks[0].picks[0];
    expect(p.buyActionTag).toBe('抱团不成立 · 竞价跌停');            // ⛔ 不覆盖原标签
    expect(Array.isArray(p.extraActionTags)).toBe(true);
    expect(p.extraActionTags.map(function (t) { return t.tag; })).toEqual([PREV_REVERSAL_NO_BUY_TAG]);
    expect(p.noBuyRowGray).toBe(true);
    expect(p.actionNote.indexOf('第四十五条')).toBeGreaterThan(-1);
    expect(p.actionNote.indexOf('第四十五条')).toBeLessThan(p.actionNote.indexOf('第三十二条')); // 新规则说明在前
    expect(p.actionNote).toContain('同时');
    expect(p.actionNote).toContain('原说明：');
    expect(p.actionNote).toContain('2026-08-20 竞价 -9.99% → 收盘 +0.86%');
    // 顶部说明如实交代「其中 1 只本来就已经不买」
    expect(out.notes.join('｜')).toContain('本来就已被别的规则判为不买');
  });

  it('幂等：再叠一次不再追加第二枚标签、不改说明', function () {
    const out = yimingOut();
    const shown1 = applyPrevReversalOverlay(out, YIMING_OPT);
    const tags1 = shown1.blocks[0].picks[0].extraActionTags.length;
    const note1 = shown1.blocks[0].picks[0].actionNote;
    const shown2 = applyPrevReversalOverlay(shown1, YIMING_OPT);
    expect(shown2).toBe(shown1);                                     // 零命中 ⇒ 原样返回（不制造新对象）
    expect(shown2.blocks[0].picks[0].extraActionTags.length).toBe(tags1);
    expect(shown2.blocks[0].picks[0].actionNote).toBe(note1);
  });
});

describe('第四十五条 · 不该拦的', () => {
  it('反包日封住涨停（京能电力 05-21 竞 −5.64% → 收 +10.18%）⇒ 不算命中', function () {
    const out = top30Out({ name: '京能电力', buyActionTag: '竞价买', actionNote: 'x' });
    const opt = Object.assign({
      prevDate: '2026-05-22', prev2Date: '2026-05-21', prev3Date: '2026-05-20'
    }, gettersFactory({
      '2026-05-22': { 京能电力: { close: -10.00, auc: -2.00 } },
      '2026-05-21': { 京能电力: { close: 10.18, auc: -5.64 } },
      '2026-05-20': { 京能电力: { close: 3.00, auc: 1.00 } }
    }));
    const shown = applyPrevReversalOverlay(out, opt);
    expect(shown).toBe(out);                                        // 原样返回
    expect(out.top30Huddle.picks[0].buyActionTag).toBe('竞价买');
    expect(out.top30Huddle.picks[0].noBuyRowGray).toBeUndefined();
  });

  it('逐日涨幅读不到 ⇒ 判不出 ⇒ 原样返回（§10 不猜）', function () {
    const out = top30Out({ name: '某票', buyActionTag: '竞价买', actionNote: 'x' });
    const opt = Object.assign({
      prevDate: '2026-03-18', prev2Date: '2026-03-17', prev3Date: '2026-03-16'
    }, gettersFactory({}));
    const res = _applyPrevReversalNoBuy(out, opt);
    expect(res.count).toBe(0);
    expect(res.unknown).toEqual(['某票']);
    expect(out.top30Huddle.picks[0].buyActionTag).toBe('竞价买');
    expect(out.notes.join('｜')).toContain('判不出');
  });

  it('全场空仓（第三十四条 abnormal.show）⇒ 不叠（那一片已经是另一套文案）', function () {
    const out = top30Out({ name: '金牛化工', buyActionTag: '异动不买', actionNote: 'x' });
    out.abnormal = { show: true };
    expect(applyPrevReversalOverlay(out, JINNIU_OPT)).toBe(out);
  });

  it('占位帧（buyPending）⇒ 不叠', function () {
    const out = top30Out({ name: '金牛化工', buyActionTag: '竞价买', actionNote: 'x' });
    out.buyPending = true;
    expect(applyPrevReversalOverlay(out, JINNIU_OPT)).toBe(out);
  });
});

describe('第四十五条 · 显示层必须真的接上（静态锁，本轮报障的根因）', () => {
  const src = fs.readFileSync(path.join(HERE, '..', '..', 'composables', 'useTopicVolRatioBoard.js'), 'utf8');

  it('composable 导入了 applyPrevReversalOverlay', function () {
    expect(src).toContain("import { applyPrevReversalOverlay } from '../logic/topicvolratio/prev-reversal-overlay.js';");
  });

  it('_displayPlanBase 的出口真的调用了它（⛔ 不许只 import 不用）', function () {
    const i = src.indexOf('const _displayPlanBase = computed(');
    expect(i).toBeGreaterThan(0);
    const seg = src.slice(i, i + 4000);
    // ★ [SINGLE-LIMITDOWN-OVERLAY 2026-12-10] 出口变成「总约束 → 45 → 46」三层链：
    //   45 仍然是上屏链路上的一环（只是从 return 变成中转变量），本锁的意图不变。
    expect(seg).toContain('applyPrevReversalOverlay(');
    expect(seg).toMatch(/const _ldPlan = applySingleLimitDownOverlay\(_prvPlan,/);
  });
});

describe('规则模块的「import 了不存在的导出」必须被测试拦住（上一版就是这么把 build 搞挂的）', () => {
  // 2026-12-09 事故（两处，同一类）：
  //   ① `tvrb-plan.js` 从 `prev-reversal-no-limit.js` import `PREV_REVERSAL_SELL_TAG`
  //   ② `tvrb-rules-lines.js` 从 `prev-limitdown-low-open.js` import `PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG`
  //   两个标签都定义在 `tvrb-constants.js` ⇒ `vite build` 报「is not exported」⇒ **线上 bundle 没更新**
  //   ⇒ 用户看到的还是旧规则（真库取证：03-19 存档 `rules_sig=v79`，比第 44 / 45 条都早）。
  // ⇒ 本用例静态校验：src 里所有从「规则判定模块」import 的符号，那个模块必须真的导出。
  const RULE_MODULES = ['./prev-reversal-no-limit.js', './prev-limitdown-low-open.js'];

  it('src 全量 import 的符号全部真实存在', async function () {
    const SRC = path.join(HERE, '..', '..');
    const files = [];
    (function walk(dir) {
      fs.readdirSync(dir, { withFileTypes: true }).forEach(function (e) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.js') && !e.name.includes('.test.')) files.push(p);
      });
    })(SRC);
    let checked = 0;
    for (const f of files) {
      const txt = fs.readFileSync(f, 'utf8');
      for (const modName of RULE_MODULES) {
        const mod = await import(modName);
        const base = modName.replace('./', '').replace(/\.js$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp('import\\s*\\{([^}]+)\\}\\s*from\\s*[\'"]\\./' + base + '\\.js[\'"]', 'g');
        let m;
        while ((m = re.exec(txt)) !== null) {
          m[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
            .split(',').map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (spec) {
              const n = spec.split(/\s+as\s+/)[0].trim();
              checked++;
              expect(Object.prototype.hasOwnProperty.call(mod, n),
                path.basename(f) + ' 从 ' + modName + ' import 了不存在的导出：' + n).toBe(true);
            });
        }
      }
    }
    expect(checked).toBeGreaterThan(0);       // =0 ⇒ 正则失效，⛔ 别当 PASS
  });
});
