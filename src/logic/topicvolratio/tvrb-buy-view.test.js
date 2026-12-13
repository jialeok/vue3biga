// tvrb-buy-view.test.js — [OFF-BOARD-VIEW 2026-12-13] 买点侧展示派生（看板外剔除）单测
//
// 为什么单独一个文件：这条判据从「计划构建」搬到「展示派生」是**第三次重做**，
// 前两次（候选池收窄 / 通道闸门 / 出口过滤 + 就绪门）都因为把判据塞进计划层而和
// 「看板行集什么时候到齐」耦合 ⇒ 4-10 的长飞光纤剔不掉、6-12 的买点侧被整块清空。
// 这里锁住三件在真机上验过的事：**剔得对、不误剔、判不出就一只都不动。**
import { describe, it, expect } from 'vitest';
import { buildTvrbBuyView, clonePlanShallow, offBoardPendingNote } from './tvrb-buy-view.js';

const mkBlock = (topic, names) => {
  const picks = names.map((n) => ({ name: n, buyActionTag: '竞价买' }));
  return { block: { topic: topic }, topic: topic, picks: picks, pickCount: picks.length };
};
// 与 `buildTopicVolRatioPlan` 的结论形状对齐（关键：blocks[0] 与 buy.heavy 是**同一对象**）
const mkPlan = (blocks) => {
  const buy = {
    heavy: blocks[0] || null,
    light: blocks[1] || null,
    candidates: blocks.slice(2),
    smallTopic: null,
    bigTopic: null,
    noYizi: null
  };
  return {
    date: '2026-06-12',
    blocks: blocks,
    buy: buy,
    notes: [],
    pickCount: blocks.reduce((n, b) => n + b.picks.length, 0)
  };
};

// 6-12 真实看板行（浏览器实拍）：红星发展在【20日强势补位】里 ⇒ 必须在屏；
//   XD火炬电 / 沃格光电 当天【都不在任何看板行】⇒ 必须被剔。
const BOARD_0612 = new Set(['XD红星发', '泰坦股份', 'XD宿迁联']);
// 4-10 真实看板行（88 行里的关键几只；长飞光纤【不在】⇒ 必须被剔）
const BOARD_0410 = new Set(['华盛昌', '汇源通信', '华远控股', '九州一轨', '津药药业']);

describe('tvrb · [OFF-BOARD-VIEW 2026-12-13] 买点侧展示派生只认当天看板行', function() {
  it('★ §10：行集判不出（null / 空集合 / 不是 Set）⇒ 原样返回，一只都不动', function() {
    const p = mkPlan([mkBlock('半导体', ['沃格光电'])]);
    [null, undefined, new Set(), [], {}].forEach(function(bad) {
      const v = buildTvrbBuyView(p, bad, true);
      expect(v.applied).toBe(false);
      expect(v.dropped).toEqual([]);
      expect(v.plan).toBe(p);            // 零拷贝：同一个引用
      expect(v.plan.pickCount).toBe(1);
    });
    expect(new Set().size).toBe(0);      // 空集合是「判不出」，⛔ 不是「一只都不在屏上」
  });

  it('★ 行集还没定稿（settled === false）⇒ 本帧不剔，只留「等行集」的说明', function() {
    const p = mkPlan([mkBlock('半导体', ['沃格光电'])]);
    const v = buildTvrbBuyView(p, BOARD_0612, false);
    expect(v.applied).toBe(false);
    expect(v.dropped).toEqual([]);
    expect(v.plan).toBe(p);
    // 说明文案必须点明「暂不剔除」与「装载完成后自动消失」（§10 不静默）
    const note = offBoardPendingNote();
    expect(note).toContain('看板外剔除');
    expect(note).toContain('20日/30日');
  });

  it('★ 4-10 现场：长飞光纤不在看板 ⇒ 剔掉；华盛昌 / 汇源通信 在屏 ⇒ 留下', function() {
    const p = mkPlan([mkBlock('通信', ['华盛昌', '长飞光纤', '汇源通信'])]);
    const v = buildTvrbBuyView(p, BOARD_0410, true);
    expect(v.applied).toBe(true);
    expect(v.dropped).toEqual(['长飞光纤']);
    expect(v.plan.blocks).toHaveLength(1);
    expect(v.plan.blocks[0].picks.map((x) => x.name)).toEqual(['华盛昌', '汇源通信']);
    // 「选股 N 只」必须跟着重算（⛔ 否则屏幕 2 只、摘要 3 只）
    expect(v.plan.pickCount).toBe(2);
    expect(v.plan.blocks[0].pickCount).toBe(2);
    expect(v.plan.notes.join('\n')).toContain('长飞光纤');
  });

  it('★ 6-12 现场：沃格光电 / 火炬电 被剔、红星发 留下（买点侧⛔ 不能被清空）', function() {
    const p = mkPlan([mkBlock('半导体', ['XD红星发', 'XD火炬电', '沃格光电'])]);
    const v = buildTvrbBuyView(p, BOARD_0612, true);
    expect(v.dropped).toEqual(['XD火炬电', '沃格光电']);
    expect(v.plan.blocks).toHaveLength(1);                       // 块不因剔票被摘掉
    expect(v.plan.blocks[0].picks.map((x) => x.name)).toEqual(['XD红星发']);
    expect(v.plan.pickCount).toBe(1);
  });

  it('★ 计划是冻结结论：⛔ 不原地改入参（改的是副本）', function() {
    const b = mkBlock('半导体', ['XD红星发', '沃格光电']);
    const p = mkPlan([b]);
    const before = JSON.stringify(p);
    const v = buildTvrbBuyView(p, BOARD_0612, true);
    expect(JSON.stringify(p)).toBe(before);      // 入参一字不变
    expect(p.blocks[0].picks).toHaveLength(2);
    expect(p.pickCount).toBe(2);
    expect(v.plan).not.toBe(p);
    expect(v.plan.blocks[0]).not.toBe(p.blocks[0]);
  });

  it('★ 别名必须保住：副本里 blocks[0] 与 buy.heavy 仍是同一对象（否则过滤做两次、槽位留空壳）', function() {
    const b = mkBlock('半导体', ['沃格光电']);
    const p = mkPlan([b]);
    const c = clonePlanShallow(p);
    expect(c.blocks[0]).toBe(c.buy.heavy);        // 别名关系不变
    expect(c.blocks[0]).not.toBe(p.blocks[0]);    // 但是新对象
    // 剔空 ⇒ 块被摘、heavy 跟着变 null（⛔ 不能留一个 picks: [] 的空壳挂在 buy.heavy 上）
    const v = buildTvrbBuyView(p, BOARD_0612, true);
    expect(v.plan.blocks).toHaveLength(0);
    expect(v.plan.buy.heavy).toBe(null);
    expect(v.plan.pickCount).toBe(0);
  });

  it('★ 独立槽位同一把尺子 + 别名保住：剔空后 out[k] 与 buy[k] 同时清掉', function() {
    const p = mkPlan([]);
    const slot = { block: { topic: '补涨题材' }, picks: [{ name: '沃格光电', buyActionTag: '竞价买' }] };
    p.catchUp = slot;
    p.buy.catchUp = slot;                          // 计划里是同一对象
    const v = buildTvrbBuyView(p, BOARD_0612, true);
    expect(v.dropped).toEqual(['沃格光电']);
    expect(v.plan.catchUp).toBe(null);
    expect(v.plan.buy.catchUp).toBe(null);
    expect(p.catchUp).toBe(slot);                  // 入参没被改
  });

  it('★ 全在屏上 ⇒ 一只不剔、结论等价（§11：正常日期零行为变化）', function() {
    const p = mkPlan([mkBlock('通信', ['华盛昌', '汇源通信'])]);
    const v = buildTvrbBuyView(p, BOARD_0410, true);
    expect(v.dropped).toEqual([]);
    expect(v.plan.pickCount).toBe(2);
    expect(v.plan.blocks[0].picks.map((x) => x.name)).toEqual(['华盛昌', '汇源通信']);
    expect(v.plan.notes.join('\n')).not.toContain('看板外排除');
  });
});
