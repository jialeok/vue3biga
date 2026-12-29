// nextday-buy.test.js — 第二十八条【次日买 / 次日承接】的判据与接线（规则手册八修）
//
// 用户口径（2026-11-27 逐字）：
//   「第二十八条选票是对的，但是买点不对，应该是在次日买……次日要继承下第二十八条次日买的票……
//     重要的是注意下灰色行的股票不要继承，这个非常重要，不然会误买，因为灰色行的票的现在是错误的，
//     没有买入的硬逻辑。只继承一天啊，不要无限继承，不要乱继承。」
//
// 本文件锁三件事（§6 单一真相 / §10 不许静默降级）：
//   ① 灰行不继承（`finalizeNextDayBuy` 的名单过滤）；
//   ② 只继承一天（承接块自己不再产出 `nextDayBuy`）；
//   ③ 三个契约同时存在：Logic 旗子 → 视图删除符 → CSS 渲染 + 承接组件挂载。

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  NEXT_DAY_BUY_NOTE,
  markNextDayBuy,
  finalizeNextDayBuy,
  pruneNextDayBuyToPicks,
  buildNextDayCarryBlock,
  collectNextDayBuy
} from './nextday-buy.js';
import { NEXT_DAY_BUY_TAG, NEXT_DAY_CARRY_TAG } from './tvrb-constants.js';

describe('第二十八条 · 次日买（nextday-buy）', () => {
  // ── ① 灰行不继承 ───────────────────────────────────────────────────────────
  it('finalizeNextDayBuy：灰行（禁买 / 退潮牵连 / 逼近红线）一只都不进名单', () => {
    const out = {
      notes: [],
      newDragon: {
        picks: [
          { name: '华东重机', buyActionTag: NEXT_DAY_BUY_TAG, buyNextDay: true },
          // 退潮牵连（第二十六条）：标签换成【题材退潮不选】+ 行灰 ⇒ 明天也不买
          { name: '华胜天成', buyActionTag: '题材退潮不选', noBuyRowGray: true, buyNextDay: true },
          // 逼近红线（第三十六条）：只挂灰行旗子
          { name: '北纬科技', buyActionTag: NEXT_DAY_BUY_TAG, noBuyRowGray: true, buyNextDay: true }
        ]
      }
    };
    const nb = finalizeNextDayBuy(out, '2026-11-19');
    expect(nb).not.toBeNull();
    expect(nb.names).toEqual(['华东重机']);
    expect(nb.date).toBe('2026-11-19');
    expect(nb.note).toBe(NEXT_DAY_BUY_NOTE);
  });

  it('finalizeNextDayBuy：全被灰掉 ⇒ nextDayBuy = null，并如实写一条说明（⛔ 不静默）', () => {
    const out = {
      notes: [],
      newDragon: { picks: [{ name: '光洋股份', buyActionTag: '题材退潮不选', noBuyRowGray: true }] }
    };
    expect(finalizeNextDayBuy(out, '2026-11-18')).toBeNull();
    expect(out.newDragon.nextDayBuy).toBeNull();
    expect(out.notes.join('\n')).toContain('光洋股份');
    expect(out.notes.join('\n')).toContain('绝不继承');
  });

  it('markNextDayBuy：只改标签 / 旗子 / 文案，⛔ 一个票都不增删', () => {
    const block = {
      picks: [{ name: '冰山冷热', buyActionTag: '新龙买', actionNote: '（原文）' }],
      notes: []
    };
    const ret = markNextDayBuy(block, { date: '2026-10-22' });
    expect(ret).toBe(block);
    expect(block.picks).toHaveLength(1);                       // ⛔ 不增删
    const p = block.picks[0];
    expect(p.buyActionTag).toBe(NEXT_DAY_BUY_TAG);
    expect(p.buyNextDay).toBe(true);
    expect(p.nameDel).toBe(true);
    expect(p.actionNote).toContain('（原文）');                 // 原说明保留
    expect(p.actionNote).toContain('次日买');
    expect(block.notes.join('\n')).toContain('第二天才买');
  });

  // ── ② 只继承一天 ───────────────────────────────────────────────────────────
  it('buildNextDayCarryBlock：承接块自己【没有】nextDayBuy 字段（结构上不可能链式继承）', () => {
    const blk = buildNextDayCarryBlock({ date: '2026-11-18', names: ['光洋股份'] }, []);
    expect(blk).not.toBeNull();
    expect(blk.isNextDayCarry).toBe(true);
    expect(blk.nextDayBuy).toBeUndefined();
    expect(blk.picks[0].buyNextDay).toBeUndefined();           // ⛔ 不会二次传递
    expect(blk.picks[0].buyActionTag).toBe(NEXT_DAY_CARRY_TAG); // ★ 九修：【继承买】= 昨天选、今天买
    expect(String(blk.reason) + blk.notes.join('\n')).toContain('第三天');
  });

  it('buildNextDayCarryBlock：空名单 ⇒ null（⛔ 不渲染空壳）', () => {
    expect(buildNextDayCarryBlock({ date: '2026-11-18', names: [] }, [])).toBeNull();
    expect(buildNextDayCarryBlock(null, [])).toBeNull();
  });

  it('collectNextDayBuy：只认 newDragon.nextDayBuy（⛔ 不从 picks 里凑一份）', () => {
    expect(collectNextDayBuy({ newDragon: { picks: [{ name: 'A' }] } })).toBeNull();
    const got = collectNextDayBuy({ newDragon: { nextDayBuy: { date: '2026-11-19', names: ['A', 'B'], note: 'x' } } });
    expect(got).toEqual({ date: '2026-11-19', names: ['A', 'B'], note: 'x' });
  });

  it('collectNextDayBuy(withPicks)：旧快照没有 nextDayBuy.picks 时，从 newDragon.picks 回填 code', () => {
    const got = collectNextDayBuy({
      newDragon: {
        picks: [
          { name: '新疆火炬', code: '603080' },
          { name: '灰票', code: '000001', noBuyRowGray: true }
        ],
        nextDayBuy: { date: '2026-12-21', names: ['新疆火炬'], note: 'x' }
      }
    }, { withPicks: true });
    expect(got.picks).toEqual([{ name: '新疆火炬', code: '603080' }]);
  });

  it('buildNextDayCarryBlock：今日题材查不到时，用承接名单自带 code 回填（新疆火炬场景）', () => {
    const blk = buildNextDayCarryBlock({
      date: '2026-12-21',
      names: ['新疆火炬'],
      picks: [{ name: '新疆火炬', code: '603080' }]
    }, []);
    expect(blk.picks[0].code).toBe('603080');
  });

  it('finalizeNextDayBuy：把 code 写进 nextDayBuy.picks', () => {
    const out = {
      notes: [],
      newDragon: {
        picks: [{ name: '新疆火炬', code: '603080', buyActionTag: NEXT_DAY_BUY_TAG, buyNextDay: true }]
      }
    };
    const nb = finalizeNextDayBuy(out, '2026-12-21');
    expect(nb.picks).toEqual([{ name: '新疆火炬', code: '603080' }]);
  });

  // ── ④ [NEXT-DAY-BUY-OFFBOARD 2026-12-29] 看板外剔除的票不得残留进次日承接名单 ─────────────
  //   事故：12-28 华翔股份在 finalizeNextDayBuy 时还在 newDragon.picks 里 ⇒ 写进 nextDayBuy；
  //   随后 _applyOffBoardPickFilter 把它整只剔出买点侧（当天不在看板行内）⇒ 存档 picks 没有它、
  //   nextDayBuy 却有它 ⇒ 12-29 买点侧凭空出现【次日承接 · 继承买】华翔股份。
  it('★ 12-28 华翔股份复现：nextDayBuy 残留一只已不在 newDragon.picks 里的票 ⇒ collectNextDayBuy 返回 null', () => {
    const plan = {
      newDragon: {
        // 看板外剔除后的最终 picks：只剩被灰的新疆火炬
        picks: [{ name: '新疆火炬', code: '603080', buyActionTag: '题材退潮不选', noBuyRowGray: true }],
        nextDayBuy: {
          date: '2026-12-28',
          names: ['华翔股份'],
          picks: [{ name: '华翔股份', code: '603112' }],
          note: NEXT_DAY_BUY_NOTE
        }
      }
    };
    expect(collectNextDayBuy(plan)).toBeNull();
    expect(collectNextDayBuy(plan, { withPicks: true })).toBeNull();
  });

  it('★ collectNextDayBuy：混有已剔除 / 已灰的名字 ⇒ 只保留仍在 picks 且今天能买的', () => {
    const got = collectNextDayBuy({
      newDragon: {
        picks: [
          { name: '新疆火炬', code: '603080', buyActionTag: NEXT_DAY_BUY_TAG, buyNextDay: true },
          { name: '灰票', code: '000001', noBuyRowGray: true }
        ],
        nextDayBuy: {
          date: '2026-12-28',
          names: ['华翔股份', '新疆火炬', '灰票'],
          picks: [
            { name: '华翔股份', code: '603112' },
            { name: '新疆火炬', code: '603080' },
            { name: '灰票', code: '000001' }
          ],
          note: 'x'
        }
      }
    }, { withPicks: true });
    expect(got.names).toEqual(['新疆火炬']);
    expect(got.picks).toEqual([{ name: '新疆火炬', code: '603080' }]);
  });

  it('★ pruneNextDayBuyToPicks：剔出 / 灰行从 nextDayBuy 里移除；空了置 null；不原地改旧对象', () => {
    const old = {
      date: '2026-12-28',
      names: ['华翔股份', '新疆火炬'],
      picks: [{ name: '华翔股份', code: '603112' }, { name: '新疆火炬', code: '603080' }],
      note: 'x',
      ruleNo: '二十八'
    };
    const nd = {
      picks: [
        { name: '新疆火炬', code: '603080', buyActionTag: NEXT_DAY_BUY_TAG, buyNextDay: true },
        { name: '华翔股份', code: '603112', buyActionTag: NEXT_DAY_BUY_TAG, buyNextDay: true }
      ],
      nextDayBuy: old
    };
    // 模拟看板外剔除：华翔股份 从 picks 里被拿掉
    nd.picks = nd.picks.filter((p) => p.name !== '华翔股份');
    const nb = pruneNextDayBuyToPicks(nd);
    expect(nb.names).toEqual(['新疆火炬']);
    expect(nb.picks).toEqual([{ name: '新疆火炬', code: '603080' }]);
    expect(nb.note).toBe('x');
    expect(nb.ruleNo).toBe('二十八');
    // ⛔ 不原地改旧对象（展示层 clonePlanShallow 共享 nextDayBuy 引用）
    expect(old.names).toEqual(['华翔股份', '新疆火炬']);

    // 全部不可买 ⇒ nextDayBuy = null
    nd.picks = [{ name: '新疆火炬', noBuyRowGray: true }];
    expect(pruneNextDayBuyToPicks(nd)).toBeNull();
    expect(nd.nextDayBuy).toBeNull();

    // §10：picks 不是数组（判不出）⇒ 原样不动
    const nd2 = { picks: null, nextDayBuy: { date: 'd', names: ['A'], note: 'x' } };
    expect(pruneNextDayBuyToPicks(nd2)).toBe(nd2.nextDayBuy);
  });

  // ── ③ 接线（Logic 旗子 → 视图 → CSS / 组件挂载）────────────────────────────
  it('契约闭环：Logic 调用 → 视图删除符 → CSS 渲染 → 承接组件挂载', () => {
    const plan = readFileSync('src/logic/topicvolratio/tvrb-plan.js', 'utf8');
    expect(plan).toContain('markNextDayBuy(out.newDragon');
    expect(plan).toContain('finalizeNextDayBuy(out');
    // ⛔ 新龙不再进 buyNames（今天不买），进的是承接块
    expect(plan).not.toContain("out.newDragon.picks || []).forEach(function(p) { if (p && p.name) out.buyNames.add(p.name); });");

    const buy = readFileSync('src/components/topicvolratio/TvrbBuyBlock.vue', 'utf8');
    expect(buy).toContain("'tvrb-name-del': p.nameDel");

    const css = readFileSync('src/assets/css/topic-vol-ratio-board.css', 'utf8');
    expect(css).toContain('.tvrb-name.tvrb-name-del');
    expect(css).toContain('line-through');

    const vue = readFileSync('src/views/TopicVolRatioBoard.vue', 'utf8');
    expect(vue).toContain('<TvrbNextDayCarryBlock');
    expect(vue).toContain('  nextDayCarry,\n');

    const carry = readFileSync('src/components/topicvolratio/TvrbNextDayCarryBlock.vue', 'utf8');
    // 2026-11-28「简洁美观」：标题/日期拆开成独立字段，说明收进可展开面板（三行卡片）
    expect(carry).toContain('nextDayCarrySrcDate');
    expect(carry).toContain('为什么是今天买？');

    // 承接块必须进「买点块清单」⇒ 装饰器 / 卖点继承 / 存档遍历都能看到它
    const ov = readFileSync('src/logic/topicvolratio/plan-live-overlay.js', 'utf8');
    expect(ov).toContain("'nextDayCarry'");
    // ⛔ 次日买的票不算「今天买过」⇒ 不许进次日卖点侧
    expect(ov).toContain('if (p.buyNextDay === true) return;');

    // ★★ [NEXT-DAY-BUY-3 / -4 2026-11-28 用户报障·11-20 +「加载变慢」]
    //   承接块必须在**【展示层】**补算（存档里没有也要能看到），⛔ 不许再进规则层
    //   （异步跨日输入一旦成为 plan 依赖 ⇒ 每次切日期都全量重算两次）。
    const comp = readFileSync('src/composables/useTopicVolRatioBoard.js', 'utf8');
    expect(comp).toContain('buildNextDayCarryBlock(v, list)');
    expect(comp).not.toContain('prevNextDayBuy: prevNextDayBuyForDay.value');
    expect(plan).not.toContain('buildNextDayCarryBlock(');
  });
});
