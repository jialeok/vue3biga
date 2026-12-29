// topic-vol-ratio-rules.test.js — 「题材量比」看板纯规则的单元测试
//
// 覆盖用户 2026-10-11 给出的口径与举例（【第一轮 · 选股】）：
//   · 档位边界：< 4 只不入选 / 4~8 只取 1 只 / > 8 只取 2 只；
//   · 平均竞价量比（含灰行、全缺值 → null）；
//   · 举例：机器人 3 只（排 1）排除 → AI应用 5 只（排 2，取 1）→ 大消费 10 只（排 3，取 2）；
//   · 龙位顺延：龙一竞价涨停 ⇒ 看龙二（⛔ 与决策看板「占名次不递补」不同，本看板要顺延）；
//   · 无龙位（创业板 / 科创板）的成员不进候选。
//
// 覆盖【第二轮 · 完善】的口径：
//   · 买点块 = 【决策看板形状】+ finishBuyBlock 收口（本看板没有第二套标签实现）；
//   · 无 ctx ⇒ 持有 / 昨有买入 / N 次入选【一枚都不打】（§10：未知 ≠ 没有）；
//   · 有 ctx ⇒ 打出来的值与决策看板的常量【逐字一致】；
//   · 占比达标 ⇒ 动作标签 = 决策看板的【竞价买】；
//   · buy 槽位 heavy / light（通用装饰器按它遍历）；
//   · 卖点段 = buildSellPlan 的同一份实现（「今天又进买点 ⇒ 持有」用本看板自己的名单）；
//   · 规则文案扩到 14 条且口径齐全。
//
// 覆盖【第四轮 · 空仓提醒】（2026-10-13 用户口径）：
//   · 能入选的排名第一题材 平均竞价量比 < 25 ⇒ cashAlert.show = true（判据看【能入选的】，
//     量比更高但数量不足被排除的题材不算）；
//   · 边界 25 不触发（用户说的是「小于 25」）；缺量比 / 无入选题材都不触发（§10）；
//   · ★ 命中提醒时【选股行未改】（票名 / 档位 / notes 与量比达标时逐项一致）。
//     ★★ [BUYABLE-COUNT 2026-11-19 用户口径] 例外：顶部「选股 N 只」改为【今天能下单的只数】，
//        命中提醒时每行都是【分歧日不买】⇒ 计数为 0（选股行本身一行未改，只是不给买点）。
//
// 覆盖【第十六轮 · 空仓提醒下的买点改写】（2026-10-16 用户口径）：
//   · 命中空仓提醒（非退潮日）⇒ 买点侧每行的动作标签【覆盖式】改写成【分歧日不买】
//     （含原本的【持有】/ 竞价买 / 尾盘买…），仓位槽与行尾【持有】一并清空；
//   · ⛔ 卖点侧一行不动；⛔ 客观数据（十日涨幅 / 涨幅 / 量比 / 占比 / 龙标 / 连板 / 封单）逐项保留；
//   · ★ 优先级：退潮首日 > 空仓提醒（退潮日标签仍是【退潮不买】，⛔ 不被【分歧日不买】盖掉）。
//
// 覆盖【第五轮 · 退潮首日】（2026-10-13 用户口径）：
//   · 判据：市场总龙（昨日十日涨幅第一）今日【停牌】或【占比不达标】⇒ 退潮（二者有一即算）；
//     占比缺数据 ⇒ 不判（§10）；两条都不成立 ⇒ null（不是退潮日）；
//   · 两只「看分笔卖」：同题材可用龙位（顺延）× 市场总龙二（不顺延，必须正好涨幅第二）；
//   · 其余（含原本【持有】）一律【竞价卖】；只改动作标签、客观数据逐项保留；
//   · 买点侧改走退潮口径的空仓标语，选股一行未改（灰化只是视觉）。
//
// ⚠️ 断言里刻意【引用 decision-rules 的常量】而不是手写中文字面量：
//   本看板的口径就是「标签与决策看板完全同一套」⇒ 决策看板改名时两边要一起动，
//   手写字面量会让这个测试变成「挡住正确改名」的绊脚石。

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  TVRB_MIN_COUNT,
  TVRB_MID_MAX,
  TVRB_PICK_MID,
  TVRB_PICK_BIG,
  TVRB_TOPIC_LIMIT,
  // ★★ [SMALL-TOPIC 2026-10-24 用户口径] 排名第一 + 数量 4~6 只的收紧上界
  TVRB_SMALL_TOPIC_MAX,
  TVRB_CASH_ALERT_AVG_VR,
  EBB_PICK_TAG,
  EBB_PICK_TONE,
  EBB_NO_BUY_TAG,
  EBB_NO_BUY_TONE,
  EBB_SECOND_BUY_TAG,
  EBB_SECOND_BUY_TONE,
  EBB_SECOND_RULE_NO,
  CASH_NO_BUY_TAG,
  CASH_NO_BUY_TONE,
  DIVERGE_DIP_TAG,
  DIVERGE_FOLLOW_TAG,
  DIVERGE_NO_BUY_TAG,
  DIVERGE_RULE_NO,
  resolveTvrbTier,
  avgVolRatioOf,
  formatAvgVolRatio,
  buildCashAlert,
  detectEbbDay,
  // ★★ [EBB-MAIN-TOPIC 2026-10-25] 主线题材 / 轮动行情的唯一判据（纯函数）
  classifyMainTopic,
  EBB_MAIN_TOPIC_TOP_N,
  EBB_MAIN_TOPIC_MIN_COUNT,
  EBB_DIVERGE_MIN_STREAK,
  buildEbbDayRecord,
  buildTopicVolRatioPlan,
  // ★★★ [OFF-BOARD-PICK 2026-12-13 四修 用户口径] 买点出口的「看板外」过滤器（唯一出口）
  _applyOffBoardPickFilter,
  buildTvrbRulesLines,
  secondEbbTopicOfPrevDay,
  // ★ [SWITCH 2026-10-22] 第二十八条【新龙 / 新题材切换日】
  SWITCH_RULE_NO,
  NEW_DRAGON_TAG,
  NEW_DRAGON_TONE,
  // ★★ [NEXT-DAY-BUY 2026-11-27 用户口径·八修] 第二十八条买点顺延到次日
  NEXT_DAY_BUY_TAG,
  NEXT_DAY_BUY_TONE,
  // ★ 九修：次日承接块的标签 = 【继承买】
  NEXT_DAY_CARRY_TAG,
  NEW_DRAGON_TOP_N,
  NEW_DRAGON_LOOKBACK_DAYS,
  NEW_DRAGON_CERTIFY_TOP_N,
  // ★★ [NEW-DRAGON-FAMILY 2026-11-12] 新题材（字号/字辈）门槛
  NEW_DRAGON_FAMILY_MIN_COUNT,
  detectSwitchDay,
  pickNewDragon,
  // ★★ [EBB-20D 2026-10-22] 退潮事件计数窗口（用户「时间太短没有检查到10月13日那天」）
  EBB_EVENT_WINDOW_DAYS,
  // ★★ [R10-BACKUP 2026-10-24 用户口径] 第二十九条【十日涨幅 · 在列次数候补】
  RANGE10_BACKUP_TAG,
  RANGE10_BACKUP_TONE,
  RANGE10_BACKUP_RULE_NO,
  // ★★ [R29-TOPIC-GATE 2026-11-29 用户口径] 候选题材只数 / 均量比 双不达标 ⇒ 灰化不选
  R29_TOPIC_GATE_NO_BUY_TAG,
  // ★★ [WEAK-HUDDLE 2026-10-27 用户口径] 第三十条【弱势切抱团】
  WEAK_HUDDLE_RULE_NO,
  WEAK_HUDDLE_TAG,
  WEAK_HUDDLE_TONE,
  // ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 用户口径] 抱团票自己竞价跌停 ⇒ 抱团不成立
  WEAK_HUDDLE_LIMITDOWN_NO_BUY_TAG,
  WEAK_HUDDLE_BLOCK_TOPIC,
  WEAK_HUDDLE_TOP_N,
  // ★★ [RULE-35 2026-11-18 用户口径] 第三十五条【30日涨幅抱团（补涨让路版）】
  TOP30_HUDDLE_RULE_NO,
  TOP30_HUDDLE_TAG,
  // ★★ [CATCH-UP 2026-10-27 用户口径] 第三十一条【补涨题材】
  CATCH_UP_RULE_NO,
  CATCH_UP_TAG,
  CATCH_UP_TONE,
  CATCH_UP_BLOCK_TOPIC,
  CATCH_UP_RANK_FROM,
  CATCH_UP_RANK_TO,
  CATCH_UP_MIN_COUNT,
  CATCH_UP_MAX_COUNT,
  CATCH_UP_MIN_STREAK,
  // ★★ [LEADER-LIMITDOWN 2026-11-02 用户口径] 第三十二条【题材龙一竞价跌停 ⇒ 弱势切抱团】
  TOPIC_LEADER_LIMITDOWN_RULE_NO,
  TOPIC_LEADER_LIMITDOWN_TAG,
  TOPIC_LEADER_LIMITDOWN_BLOCK_TOPIC,
  TOPIC_LEADER_LIMITDOWN_NO_BUY_TAG,
  TOPIC_LEADER_LIMITDOWN_NO_BUY_TONE,
  // ★★ [TOPIC-INNER-SELECT 2026-11-17 用户口径] 第二十九条【灰块】标签
  SECOND_TOPIC_VOLWEAK_NO_BUY_TAG
} from './topic-vol-ratio-rules.js';
// ★★ [CORE-CAT 2026-10-22] 「题材 → 核心词大类」归一的唯一实现（文化传媒 ⇒ AI应用）
import { makeCoreTopicResolver } from '../topic/core-category.js';
// ★★ [EBB-TOPIC-MEMBER 2026-11-27] 退潮题材【票级】判据（第二十条粒度细化）的唯一实现
import { makeEbbTopicBan, ebbBanTopicsOf, buildLeaderEventTimeline } from './tvrb-utils.js';
// ★ [EBB-TOPIC-MEMBER 2026-11-27] 退潮题材字段级灰化的区别标签
import { EBB_TOPIC_BAN_TAG } from './tvrb-constants.js';
import { _applyEbbTopicBan } from './tvrb-blocks.js';
// ★ [AUCTION-YIZI-UNIFY 2026-11-16] 一字标签唯一来源（断言必须比对常量，⛔ 不写字面量）
import { AUCTION_YIZI_WAIT_TAG } from './auction-yizi-tag.js';
import {
  RULE_NO,
  HOLD_TAG,
  BUY_NOW_TAG,
  BUY_LATE_SWAP_TAG,
  DRAGON_YIZI_HOLD_TAG,
  SELL_OUT_TAG,
  TOPIC_PREV_BOUGHT_TAG,
  topicStreakText,
  rankDragonsWithPctMap
} from '../decision/decision-rules.js';

// ── 夹具 ─────────────────────────────────────────────────────────────────────────────────
function m(name, opts) {
  const o = opts || {};
  const row = Object.assign({
    name: name,
    isYizi: false,
    pct: 20,
    aucPct: 5,
    aucVolRatio: 5,
    aucShare: null,
    volRatioDir: '',
    code: '000001',
    countable: true,
    inheritSold: false
  }, o);
  // ★ [YIZI-FIXTURE 2026-11-20] `isYizi: true` ⇒ 竞价涨幅必须同时到涨停幅度（默认主板 10%）。
  //   真实数据里这两件事【同源】：`isYizi` 就是「aucPct 打到涨停」的结论，不可能只标 true 而涨幅 5%。
  //   ⚠️ 为什么必须补：竞价一字标签的唯一判据是 `auction-yizi-tag.js#isAuctionYiziPick`
  //   （读 aucLimitUp / aucPct + 代码分板块），只写 `isYizi: true` 它【判不出】⇒ 标签为空 ⇒
  //   断言「照选 + 挂标签」时会假红（[YIZI-NO-SHIFT] 改造中实际踩过一次）。
  if (row.isYizi && o.aucPct === undefined) row.aucPct = 10;
  return row;
}

function block(topic, rank, members) {
  return {
    topic: topic,
    rank: rank,
    count: members.length,
    yiziCount: members.filter(function(x) { return x.isYizi; }).length,
    members: members
  };
}

/** 龙位名册：name → rank（_buyCandidates 只读 .rank） */
function dragonMap(entries) {
  const map = new Map();
  entries.forEach(function(e) { map.set(e[0], { rank: e[1], topic: '', groupSize: 0, pct: 20 }); });
  return map;
}

// ── 档位 ─────────────────────────────────────────────────────────────────────────────────
describe('tvrb · resolveTvrbTier 档位', function() {
  it('常量与用户口径逐字一致（<4 / 4~8 / >8）', function() {
    expect(TVRB_MIN_COUNT).toBe(4);
    expect(TVRB_MID_MAX).toBe(8);
    expect(TVRB_PICK_MID).toBe(1);
    expect(TVRB_PICK_BIG).toBe(2);
    expect(TVRB_TOPIC_LIMIT).toBe(2);
  });

  it('< 4 只 ⇒ none（不入选）', function() {
    [0, 1, 2, 3].forEach(function(c) {
      const t = resolveTvrbTier(c);
      expect(t.tier).toBe('none');
      expect(t.pickCount).toBe(0);
    });
  });

  it('4 ~ 8 只 ⇒ mid（取 1 只）', function() {
    [4, 5, 6, 7, 8].forEach(function(c) {
      const t = resolveTvrbTier(c);
      expect(t.tier).toBe('mid');
      expect(t.pickCount).toBe(1);
    });
  });

  it('> 8 只 ⇒ big（取 2 只）', function() {
    [9, 10, 25].forEach(function(c) {
      const t = resolveTvrbTier(c);
      expect(t.tier).toBe('big');
      expect(t.pickCount).toBe(2);
    });
  });

  it('§10：缺值 / 非法 → 落到 none（绝不假装是大题材）', function() {
    [null, undefined, '', 'abc', NaN, -1].forEach(function(c) {
      expect(resolveTvrbTier(c).tier).toBe('none');
    });
    // 字符串数字照常解析
    expect(resolveTvrbTier('10').tier).toBe('big');
  });
});

// ── 平均竞价量比 ─────────────────────────────────────────────────────────────────────────
describe('tvrb · avgVolRatioOf', function() {
  it('= 有值行的算术平均（含灰行 countable=false）', function() {
    const b = block('AI应用', 1, [
      m('A', { aucVolRatio: 60 }),
      m('B', { aucVolRatio: 80 }),
      m('C', { aucVolRatio: '100', countable: false })   // 灰行也计入分母
    ]);
    expect(avgVolRatioOf(b)).toBe(80);
  });

  it('§10：缺量比的行【不计入分母】（不是当 0 算）', function() {
    const b = block('X', 1, [
      m('A', { aucVolRatio: 60 }),
      m('B', { aucVolRatio: null }),
      m('C', { aucVolRatio: '' })
    ]);
    expect(avgVolRatioOf(b)).toBe(60);
  });

  it('§10：全部缺值 ⇒ null（绝不返回 0）', function() {
    const b = block('X', 1, [m('A', { aucVolRatio: null }), m('B', { aucVolRatio: '' })]);
    expect(avgVolRatioOf(b)).toBeNull();
    expect(formatAvgVolRatio(null)).toBe('—');
  });

  it('formatAvgVolRatio 保留 2 位小数', function() {
    expect(formatAvgVolRatio(78)).toBe('78.00');
    expect(formatAvgVolRatio(68.456)).toBe('68.46');
  });
});

// ── 用户举例（核心口径） ─────────────────────────────────────────────────────────────────
describe('tvrb · buildTopicVolRatioPlan（用户 2026-10-11 举例）', function() {
  // 机器人 3 只（平均量比 78，排 1，数量不够 ⇒ 排除）
  const robot = block('机器人', 1, [
    m('中大力德', { aucVolRatio: 78 }),
    m('双环传动', { aucVolRatio: 78 }),
    m('巨轮智能', { aucVolRatio: 78 })
  ]);
  // AI应用 5 只（平均量比 68，排 2 ⇒ 取 1 只）；龙一竞价涨停 ⇒ 顺延龙二
  const ai = block('AI应用', 2, [
    m('金山办公', { aucVolRatio: 100, isYizi: true, aucPct: 10 }),
    m('三六零', { aucVolRatio: 60 }),
    m('昆仑万维', { aucVolRatio: 60 }),
    m('万兴科技', { aucVolRatio: 60 }),
    m('汤姆猫', { aucVolRatio: 60 })
  ]);
  // 大消费 10 只（平均量比 45，排 3 ⇒ 取 2 只）；龙一竞价涨停 ⇒ 顺延龙二、龙三
  const cons = block('大消费', 3, [
    m('贵州茅台', { aucVolRatio: 45, isYizi: true, aucPct: 10 }),
    m('五粮液', { aucVolRatio: 45 }),
    m('泸州老窖', { aucVolRatio: 45 }),
    m('洋河股份', { aucVolRatio: 45 }),
    m('山西汾酒', { aucVolRatio: 45 }),
    m('古井贡酒', { aucVolRatio: 45 }),
    m('今世缘', { aucVolRatio: 45 }),
    m('舍得酒业', { aucVolRatio: 45 }),
    m('水井坊', { aucVolRatio: 45 }),
    m('迎驾贡酒', { aucVolRatio: 45 })
  ]);

  const topics = [robot, ai, cons];
  const dmap = dragonMap([
    ['中大力德', 1], ['双环传动', 2], ['巨轮智能', 3],
    ['金山办公', 1], ['三六零', 2], ['昆仑万维', 3], ['万兴科技', 4], ['汤姆猫', 5],
    ['贵州茅台', 1], ['五粮液', 2], ['泸州老窖', 3], ['洋河股份', 4], ['山西汾酒', 5],
    ['古井贡酒', 6], ['今世缘', 7], ['舍得酒业', 8], ['水井坊', 9], ['迎驾贡酒', 10]
  ]);

  const plan = buildTopicVolRatioPlan(topics, dmap, {});

  it('排除数量不足 4 只的题材，并顺延到下一题材', function() {
    expect(plan.excludedTopics.map(function(t) { return t.topic; })).toEqual(['机器人']);
    expect(plan.blocks.map(function(b) { return b.topic; })).toEqual(['AI应用', '大消费']);
  });

  it('AI应用（5 只 → mid）：龙一竞价一字 ⇒ 【照选 + 打标签】，⛔ 不再顺延龙二', function() {
    const aiBlk = plan.blocks[0];
    expect(aiBlk.tier).toBe('mid');
    expect(aiBlk.pickCount).toBe(1);
    // ★ [YIZI-NO-SHIFT 2026-11-20 用户口径] 一字照选 + 占一档（旧口径「顺延取龙二 三六零」已废除）
    expect(aiBlk.picks.map(function(p) { return p.name; })).toEqual(['金山办公']);
    expect(aiBlk.picks[0].dragonLabel).toBe('龙一');
    // 标签唯一来源 = auction-yizi-tag.js（plan 层 annotateAuctionYizi 统一挂）
    expect(aiBlk.picks[0].auctionYiziTag).toBeTruthy();
  });

  it('大消费（10 只 → big）：龙一竞价一字 ⇒ 照选占一档，另一只取龙二', function() {
    const cBlk = plan.blocks[1];
    expect(cBlk.tier).toBe('big');
    expect(cBlk.pickCount).toBe(2);
    // 名额还是 2 只（用户「选股数量要求还是和原来一样」）⇒ 龙一（一字）+ 龙二
    expect(cBlk.picks.map(function(p) { return p.name; })).toEqual(['贵州茅台', '五粮液']);
    expect(cBlk.picks.map(function(p) { return p.dragonLabel; })).toEqual(['龙一', '龙二']);
  });

  it('序号连续（1 起）；一字不再进 skippedNames', function() {
    expect(plan.blocks[0].picks[0].seq).toBe(1);
    expect(plan.blocks[1].picks.map(function(p) { return p.seq; })).toEqual([1, 2]);
    // ⛔ 旧口径「被顺延的竞价涨停票写进 skippedNames」已废除：一字照选，skipped 恒空
    expect(plan.blocks[0].skippedNames).toEqual([]);
    expect(plan.blocks[1].skippedNames).toEqual([]);
  });

  it('平均量比按【有值行的均值】算出并写进块', function() {
    expect(plan.blocks[0].avgVolRatio).toBe(68);
    expect(plan.blocks[0].avgVolRatioText).toBe('68.00');
    expect(plan.blocks[1].avgVolRatio).toBe(45);
  });

  it('pickCount 汇总 + 看板级说明含被排除题材', function() {
    expect(plan.pickCount).toBe(3);
    expect(plan.notes.join('\n')).toContain('机器人');
    expect(plan.notes.join('\n')).toContain('不足 4 只');
  });

  it('topics 里保留全部参与排名的题材（含被排除的）', function() {
    expect(plan.topics.map(function(t) { return t.topic; })).toEqual(['机器人', 'AI应用', '大消费']);
  });
});

// ── 边界与 §10 ───────────────────────────────────────────────────────────────────────────
describe('tvrb · 边界与 §10', function() {
  it('题材内成员全部竞价涨停 ⇒ 照常选（全挂待下杀买标签），⛔ 不再判「没有可买的票」', function() {
    // ⚠️ 量比给 60（≥ 25）：本条要验的是【一字能不能被选出来】。若沿用夹具默认的 5 会触发
    //    空仓提醒（每个题材的平均竞价量比 < 25）⇒ 每行改标【分歧日不买】⇒ 「选股 N 只」按
    //    可下单只数计就是 0，与「一字照选」这件事纠缠在一起，测不出本条要验的口径。
    const b = block('X', 1, [
      m('甲', { isYizi: true, aucVolRatio: 60 }), m('乙', { isYizi: true, aucVolRatio: 60 }),
      m('丙', { isYizi: true, aucVolRatio: 60 }), m('丁', { isYizi: true, aucVolRatio: 60 })
    ]);
    const plan = buildTopicVolRatioPlan([b], dragonMap([['甲', 1], ['乙', 2], ['丙', 3], ['丁', 4]]), {});
    // ★ [YIZI-NO-SHIFT 2026-11-20] 一字算可买 ⇒ 4 只（mid 档）取 1 只 = 龙一，且带标签。
    //   旧口径「qualified=false / picks 为空」已废除（那正是用户 11-20 否掉的「顺延不出票」）。
    expect(plan.blocks[0].qualified).toBe(true);
    expect(plan.blocks[0].picks.map(function(p) { return p.name; })).toEqual(['甲']);
    expect(plan.blocks[0].picks[0].auctionYiziTag).toBe(AUCTION_YIZI_WAIT_TAG);
    expect(plan.pickCount).toBe(1);
  });

  it('无龙位（创业板 / 科创板）的成员不进候选', function() {
    // rank 为 null 的成员（未进 dragonMap）被 topicCandidates 剔除
    const b = block('Y', 1, [
      m('主板甲'), m('主板乙'), m('创业丙'), m('创业丁')
    ]);
    const plan = buildTopicVolRatioPlan([b], dragonMap([['主板甲', 1], ['主板乙', 2]]), {});
    expect(plan.blocks[0].picks.map(function(p) { return p.name; })).toEqual(['主板甲']);
  });

  it('big 档名额 2 只：一字【算可买】⇒ 龙一（一字）+ 龙二买满，⛔ 不再因一字「少取」', function() {
    // ★ [YIZI-NO-SHIFT 2026-11-20] 旧口径只数「非一字」的票 ⇒ 以为只有 1 只可买 ⇒ 少取。
    //   现在一字照选占一档 ⇒ 名额照旧买满 2 只（用户「选股数量要求还是和原来一样」）。
    const b = block('Z', 1, [
      m('龙一', { isYizi: true }), m('龙二'), m('龙三', { isYizi: true }),
      m('龙四', { isYizi: true }), m('龙五', { isYizi: true }),
      m('龙六', { isYizi: true }), m('龙七', { isYizi: true }),
      m('龙八', { isYizi: true }), m('龙九', { isYizi: true })
    ]);
    const dm = dragonMap([['龙一', 1], ['龙二', 2], ['龙三', 3], ['龙四', 4], ['龙五', 5],
      ['龙六', 6], ['龙七', 7], ['龙八', 8], ['龙九', 9]]);
    const plan = buildTopicVolRatioPlan([b], dm, {});
    expect(plan.blocks[0].tier).toBe('big');
    expect(plan.blocks[0].picks.map(function(p) { return p.name; })).toEqual(['龙一', '龙二']);
    expect(plan.blocks[0].notes.join('\n')).not.toContain('不足 2 只');
  });

  it('【连续停牌】仍占档不补位（与一字的差异是本轮刻意保留的）', function() {
    // 龙一停牌 ⇒ 占掉一档 ⇒ big 档 2 只名额只剩 1 个 ⇒ 只取龙二
    const b = block('S', 1, [
      m('停一'), m('龙二'), m('龙三'), m('龙四'), m('龙五'),
      m('龙六'), m('龙七'), m('龙八'), m('龙九')
    ]);
    const dm = dragonMap([['停一', 1], ['龙二', 2], ['龙三', 3], ['龙四', 4], ['龙五', 5],
      ['龙六', 6], ['龙七', 7], ['龙八', 8], ['龙九', 9]]);
    const plan = buildTopicVolRatioPlan([b], dm, { buySkipNames: new Set(['停一']) });
    expect(plan.blocks[0].picks.map(function(p) { return p.name; })).toEqual(['龙二']);
    expect(plan.blocks[0].notes.join('\n')).toContain('连续停牌');
  });

  it('空题材列表 ⇒ 空计划（不抛错）', function() {
    const plan = buildTopicVolRatioPlan([], new Map(), {});
    expect(plan.blocks).toEqual([]);
    expect(plan.pickCount).toBe(0);
    expect(plan.topics).toEqual([]);
  });

  it('入选题材少于 2 个时给出说明', function() {
    const b = block('唯一', 1, [m('甲'), m('乙'), m('丙'), m('丁')]);
    const plan = buildTopicVolRatioPlan([b], dragonMap([['甲', 1], ['乙', 2], ['丙', 3], ['丁', 4]]), {});
    expect(plan.blocks).toHaveLength(1);
    expect(plan.notes.join('\n')).toContain('不足 2 个');
  });
});

// ── 第二轮 · 买点块 = 决策看板形状 + finishBuyBlock 收口 ────────────────────────────────────
describe('tvrb · 买点块由决策看板的收口函数打标签', function() {
  // AI应用 4 只（mid 档 ⇒ 取 1 只）：龙位最前 = 龙一【三六零】
  //
  // ★★ [YIZI-NO-SHIFT 2026-11-20] 本组夹具刻意让【龙一】是普通票、不是竞价一字，两个原因：
  //   ① 一字那一路（照选 + 占一档 + 挂「竞价一字涨停 · 等下杀买」）已由本文件前两组用例验完
  //      （「AI应用 mid」「题材内成员全部竞价涨停」「big 档名额买满」）；
  //   ② 这里要验的是【决策看板收口函数在常规买点行上打的占比 / 动作标签】。龙一若是一字，
  //      它同时会带「竞价一字涨停 · 等下杀买」这枚展示标签，本组断言会被两套措辞纠缠。
  //   ⚠️ 金山办公保留在本题材里但【不给龙位】（真实数据里是 688 科创板，本来就没龙位）
  //      ⇒ 顺带锁住「无龙位的成员不进候选」这条既有口径。
  function aiTopic() {
    return block('AI应用', 1, [
      m('三六零', { aucVolRatio: 60, aucShare: 9, code: '601360' }),
      m('昆仑万维', { aucVolRatio: 60, aucShare: 6, code: '300418' }),
      m('汤姆猫', { aucVolRatio: 60, aucShare: 6, code: '300459' }),
      m('金山办公', { aucVolRatio: 60, aucShare: 6, code: '688111' })
    ]);
  }
  const dm = dragonMap([['三六零', 1], ['昆仑万维', 2], ['汤姆猫', 3]]);

  /** 一个完整的标记上下文（= decision-collect#_actionContext 的出口形状） */
  function fullCtx(over) {
    return Object.assign({
      prevDragonNames: new Set(['三六零']),
      prevBuyNames: new Set(['三六零']),
      prevBought: new Set(),
      prevBoughtTopics: new Set(['AI应用']),
      topicStreakPast: new Map([['AI应用', 2]])
    }, over || {});
  }

  it('块形状与决策看板一致（收口要读的字段一个都不能少）', function() {
    const plan = buildTopicVolRatioPlan([aiTopic()], dm, {});
    const b = plan.blocks[0];
    // ⭐ 少了 block.topic / block.members，_markTopicPrevBought / _markTopicStreak 会【静默】不打标记
    expect(b.block).toBeTruthy();
    expect(b.block.topic).toBe('AI应用');
    expect(b.block.members).toHaveLength(4);
    // picks 上必须预置 aucShare / dragonRank（收口跑在派生徽标之前，缺了就判不出先卖后买）
    expect(b.picks[0].name).toBe('三六零');
    expect(b.picks[0].dragonRank).toBe(1);
    expect(b.picks[0].aucShare).toBe(9);
    expect(b.picks[0].code).toBe('601360');
    // 规则编号借决策看板买点段的 ①（⛔ 不另立一套编号）
    expect(b.ruleNo).toBe(RULE_NO.FIRST);
  });

  it('§10：没有 ctx ⇒ 持有 / 昨有买入 / N 次入选【一枚都不打】', function() {
    const plan = buildTopicVolRatioPlan([aiTopic()], dm, {});
    const b = plan.blocks[0];
    const p = b.picks[0];
    expect(b.prevBoughtTag || '').toBe('');   // 题材「昨有买入」
    expect(b.streakTag || '').toBe('');       // 题材「N 次入选」
    expect(p.holdTag || '').toBe('');         // 个股「持有」（③）
    expect(p.position).toBe('');              // 行尾仓位（本看板无仓位口径 ⇒ 恒空）
  });

  it('有 ctx ⇒ 打出来的值与 decision-rules 的常量逐字一致', function() {
    const plan = buildTopicVolRatioPlan([aiTopic()], dm, { ctx: fullCtx() });
    const b = plan.blocks[0];
    const p = b.picks[0];
    expect(b.prevBoughtTag).toBe(TOPIC_PREV_BOUGHT_TAG);   // '昨有买入'
    expect(b.streakTag).toBe(topicStreakText(3));          // pastCounts 2 + 今天这次 = 三次入选
    expect(b.topicStreakN).toBe(3);
    expect(p.holdTag).toBe(HOLD_TAG);                      // ③ 上一个交易日也在买点里 ⇒ 强势股
    expect(p.position).toBe('');                           // 本看板无仓位口径
    // 说明文字也必须落到块上（§10 理由必须可见），而不是被静默吞掉
    expect(b.notes.join('\n')).toContain(HOLD_TAG);
  });

  it('昨天真买过 ⇒ 行尾仓位改标【持有】、③ 的【持有】让位（决策看板同一口径）', function() {
    const plan = buildTopicVolRatioPlan([aiTopic()], dm, {
      ctx: fullCtx({ prevBought: new Set(['三六零']) })
    });
    const p = plan.blocks[0].picks[0];
    expect(p.position).toBe('持有');
    expect(p.positionTone).toBe('hold');
    // [HOLD-UNIFY] 同一行不出现两个【持有】
    expect(p.holdTag || '').toBe('');
  });

  it('占比达标 ⇒ 动作标签 = 决策看板的【竞价买】', function() {
    const plan = buildTopicVolRatioPlan([aiTopic()], dm, { ctx: fullCtx() });
    const p = plan.blocks[0].picks[0];
    expect(p.aucShareText).toBe('9.0%');       // 占比展示（1 位小数，缺数据才不渲染）
    expect(p.aucShareTone).toBe('strong');
    expect(p.aucSharePass).toBe(true);
    expect(p.buyActionTag).toBe(BUY_NOW_TAG);
    expect(p.buyActionTone).toBe('now');
  });

  it('占比不达标 + 昨天真买过 ⇒ 【尾盘买（先卖后买）】（先卖后买档，⛔ 不标持有）', function() {
    // ⚠️ 刻意【不给龙一龙位】：金山办公在真实数据里是 688 科创板，本来就没有龙位。
    //    若给它 rank 1 且标成竞价一字，这一档会被【龙一字持有】接管（见下一条用例）——
    //    那条是另一条规则，本用例要验的是【纯先卖后买】。
    const topics = [block('AI应用', 1, [
      m('金山办公', { aucVolRatio: 60, aucShare: 9 }),
      m('三六零', { aucVolRatio: 60, aucShare: 0.4 }),
      m('昆仑万维', { aucVolRatio: 60, aucShare: 0.4 }),
      m('汤姆猫', { aucVolRatio: 60, aucShare: 0.4 })
    ])];
    const noLeader = dragonMap([['三六零', 2], ['昆仑万维', 3], ['汤姆猫', 4]]);
    const plan = buildTopicVolRatioPlan(topics, noLeader, {
      ctx: fullCtx({ prevDragonNames: null, prevBought: new Set(['三六零']) })
    });
    const p = plan.blocks[0].picks[0];
    expect(p.name).toBe('三六零');
    expect(p.aucSharePass).toBe(false);
    expect(p.buyActionTag).toBe(BUY_LATE_SWAP_TAG);
    expect(p.holdTag || '').toBe('');
    expect(p.position).toBe('');
  });

  it('同题材今日龙一竞价一字 ⇒ 后排改标【龙一字持有】（同一份规则的另一档，自动生效）', function() {
    // ★★ [YIZI-NO-SHIFT 2026-11-20] 一字【照选】之后，买点里会【同时】有龙一和龙二（big 档 2 只）：
    //   · picks[0] = 龙一 金山办公（一字本身，照选占一档）；
    //   · picks[1] = 龙二 三六零（占比 0.4% 不达标 + 昨天真买过 ⇒ 原本该给【尾盘买（先卖后买）】）。
    //   这一档落在【龙二】身上：`_isDragonYiziHoldPick` 要求「本股不是龙一」
    //   ⇒ 龙一自己不会被本档接管（它也不会被判成「被龙一带上去的后排」）。
    //   ⚠️ 改口径前这条用例是 mid 档（龙一被跳过、只剩龙二 1 只）⇒ 现在必须 big 档才能同时拿到两只。
    const topics = [block('AI应用', 1, [
      m('金山办公', { aucVolRatio: 60, isYizi: true, aucShare: 9 }),
      m('三六零', { aucVolRatio: 60, aucShare: 0.4 }),
      m('昆仑万维', { aucVolRatio: 60, aucShare: 0.4 }),
      m('汤姆猫', { aucVolRatio: 60, aucShare: 0.4 }),
      m('甲股', { aucVolRatio: 60 }), m('乙股', { aucVolRatio: 60 }),
      m('丙股', { aucVolRatio: 60 }), m('丁股', { aucVolRatio: 60 }), m('戊股', { aucVolRatio: 60 })
    ])];
    const bigDm = dragonMap([
      ['金山办公', 1], ['三六零', 2], ['昆仑万维', 3], ['汤姆猫', 4],
      ['甲股', 5], ['乙股', 6], ['丙股', 7], ['丁股', 8], ['戊股', 9]
    ]);
    const plan = buildTopicVolRatioPlan(topics, bigDm, {
      ctx: fullCtx({ prevBought: new Set(['三六零']) })
    });
    const blk = plan.blocks[0];
    expect(blk.tier).toBe('big');
    expect(blk.picks.map(function(x) { return x.name; })).toEqual(['金山办公', '三六零']);
    // 龙一（一字）自己：照选 + 挂「等下杀买」标签，⛔ 不会被【龙一字持有】接管
    expect(blk.picks[0].auctionYiziTag).toBe(AUCTION_YIZI_WAIT_TAG);
    expect(blk.picks[0].buyActionTag).not.toBe(DRAGON_YIZI_HOLD_TAG);
    // 后排（龙二）：占比不达标，但被一字封板的龙一带上去 ⇒ 标【龙一字持有】，不改【先卖后买】
    const back = blk.picks[1];
    expect(back.aucSharePass).toBe(false);
    expect(back.buyActionTag).toBe(DRAGON_YIZI_HOLD_TAG);
  });

  it('buy 槽位：第 1 块 → heavy、第 2 块 → light；三个兜底槽位恒 null（形状契约）', function() {
    // ⚠️ 两个题材的量比都给 60（达标）：[TOPIC-CASCADE 2026-10-28] 之后第一题材 ＜ 25 会把第二块摘掉，
    //   而本用例考的是【槽位接线】，不是量比闸门（闸门另有专门的用例）。
    const t1 = block('甲题材', 1, [
      m('甲一', { aucVolRatio: 60 }), m('甲二', { aucVolRatio: 60 }),
      m('甲三', { aucVolRatio: 60 }), m('甲四', { aucVolRatio: 60 })
    ]);
    const t2 = block('乙题材', 2, [
      m('乙一', { aucVolRatio: 60 }), m('乙二', { aucVolRatio: 60 }),
      m('乙三', { aucVolRatio: 60 }), m('乙四', { aucVolRatio: 60 })
    ]);
    const d = dragonMap([
      ['甲一', 1], ['甲二', 2], ['甲三', 3], ['甲四', 4],
      ['乙一', 1], ['乙二', 2], ['乙三', 3], ['乙四', 4]
    ]);
    const plan = buildTopicVolRatioPlan([t1, t2], d, {});
    expect(plan.buy.heavy).toBe(plan.blocks[0]);
    expect(plan.buy.light).toBe(plan.blocks[1]);
    expect(plan.buy.candidates).toEqual([]);
    expect(plan.buy.noYizi).toBeNull();
    expect(plan.buy.smallTopic).toBeNull();
    expect(plan.buy.bigTopic).toBeNull();
  });

  it('buyNames = 本次选出的票（喂给卖点判「今天又进买点 ⇒ 持有」）', function() {
    const plan = buildTopicVolRatioPlan([aiTopic()], dm, { ctx: fullCtx() });
    expect(Array.from(plan.buyNames)).toEqual(['三六零']);
  });
});

// ── 第二轮 · 卖点段（decision-rules#buildSellPlan 的同一份实现）────────────────────────────
describe('tvrb · 卖点段复用决策看板的卖点计划', function() {
  // ⚠️ 与买点段同款处理：题材里的龙一（金山办公，688 科创板）【本来就没有龙位】。
  //    若给它 rank 1 且标成竞价一字，「龙一一字 ⇒ 全题材龙一字持有」这一档会盖掉所有其它档
  //    （那是 decision-rules 的既有规则，不是本看板的），本组用例要验的是常规卖出分档。
  const topics = [block('AI应用', 1, [
    m('金山办公', { aucVolRatio: 60, aucShare: 9 }),
    m('三六零', { aucVolRatio: 60, aucShare: 6, code: '601360' }),
    m('昆仑万维', { aucVolRatio: 60, aucShare: 6, code: '300418' }),
    m('汤姆猫', { aucVolRatio: 60, aucShare: 6, code: '300459' })
  ])];
  const dm = dragonMap([['三六零', 2], ['昆仑万维', 3], ['汤姆猫', 4]]);

  function sellRow(name, over) {
    return Object.assign({
      name: name,
      topic: 'AI应用',
      pct: 20,
      code: '601360',
      aucPct: 3,
      volRatioDir: '',
      volRatioTimes: null,
      aucShare: 1,
      inTodayList: true
    }, over || {});
  }

  it('没有卖点候选 ⇒ 不产卖点段（⛔ 不伪造一个空分组）', function() {
    const plan = buildTopicVolRatioPlan(topics, dm, {});
    expect(plan.sell).toEqual([]);
  });

  it('有候选 ⇒ 按题材分组，分组字段齐全（UI 直接拿来当 key / 题材行）', function() {
    const plan = buildTopicVolRatioPlan(topics, dm, { sellRows: [sellRow('昆仑万维')] });
    expect(plan.sell).toHaveLength(1);
    const g = plan.sell[0];
    expect(g.groupKey).toBeTruthy();
    expect(g.topic).toBe('AI应用');
    expect(g.topicRank).toBe(1);
    expect(g.items.map(function(x) { return x.name; })).toEqual(['昆仑万维']);
    // 卖出理由由 decision-rules 的同一份文案给（⛔ 本看板不另写一份「为什么卖」）
    expect(typeof g.reason).toBe('string');
    expect(g.reason.length).toBeGreaterThan(0);
    // §21：十日涨幅文案由 Logic 层补好，⛔ 组件不再 format 一次
    expect(g.items[0].pctText).toBe('+20%');
    // ★ [SELL-AVG-VR 2026-10-11 用户报障] 卖点侧的题材标题行也要有【平均竞价量比】——
    //   原先漏传 ⇒ 组件回落到 '—'（用户原话「题材的平均量比数值没有显示出来，只出现 -」）。
    //   值必须与买点侧同源（同一个 avgVolRatioOf）：本组 4 只成员量比都是 60 ⇒ 60.00
    expect(g.avgVolRatioText).toBe('60.00');
    expect(g.avgVolRatioText).toBe(plan.blocks[0].avgVolRatioText);
  });

  it('卖点题材【今日未成组】⇒ 平均量比如实给「—」（§10 ⛔ 不编 0.00 / 不默认为空）', function() {
    const plan = buildTopicVolRatioPlan(topics, dm, {
      sellRows: [sellRow('昆仑万维', { topic: '昨日已散题材' })]
    });
    expect(plan.sell).toHaveLength(1);
    expect(plan.sell[0].topic).toBe('昨日已散题材');
    expect(plan.sell[0].avgVolRatioText).toBe('—');
  });

  it('今天又进【本看板】买点 ⇒ 卖点标【持有】（而不是竞价卖）', function() {
    const plan = buildTopicVolRatioPlan(topics, dm, {
      sellRows: [sellRow('三六零', { aucShare: 6 })]
    });
    const it0 = plan.sell[0].items[0];
    expect(it0.name).toBe('三六零');
    expect(it0.sellActionTag).toBe(HOLD_TAG);
    expect(it0.sellActionTone).toBe('hold');
  });

  it('没进买点且占比不达标 ⇒ 卖点标【竞价卖】（走决策看板同一批判据）', function() {
    const plan = buildTopicVolRatioPlan(topics, dm, { sellRows: [sellRow('昆仑万维')] });
    const it0 = plan.sell[0].items[0];
    expect(it0.aucShareText).toBe('1.0%');
    expect(it0.sellActionTag).toBe(SELL_OUT_TAG);
    expect(it0.sellActionTone).toBe('out');
  });

  it('卖点段出场时把口径写进看板级说明（§10 理由必须可见）', function() {
    const plan = buildTopicVolRatioPlan(topics, dm, { sellRows: [sellRow('昆仑万维')] });
    expect(plan.notes.join('\n')).toContain('卖点候选');
  });
});

// ── 第四轮 · 空仓提醒（2026-10-13 用户口径）─────────────────────────────────────────────
describe('tvrb · 空仓提醒（入选题材里排名第一 平均量比 < 25 ⇒ 买点侧提示空仓）', function() {
  it('常量 = 25（用户原话的阈值，⛔ 不是推导值；改它等于改「今天开不开仓」）', function() {
    expect(TVRB_CASH_ALERT_AVG_VR).toBe(25);
  });

  /** 四个成员、量比全等于 v 的题材（平均量比 = v） */
  function flatTopic(topic, rank, v, n) {
    const members = [];
    const ranks = [];
    const cnt = n || 4;
    for (let i = 1; i <= cnt; i++) {
      const nm = topic + '票' + i;
      members.push(m(nm, { aucVolRatio: v }));
      if (i <= 3) ranks.push([nm, i]);
    }
    return { b: block(topic, rank, members), ranks: ranks };
  }

  /**
   * 用户 2026-10-13 的真实例子：
   *   电力新能源 3 只（平均量比 45.92，排 1，数量不足 4 只 ⇒ 排除）
   *   AI应用 14 只（平均量比 21.51，排 2 ⇒ 正常入选，成为「能入选的」排名第一）
   */
  function todayFixtures(aiRatio) {
    const power = flatTopic('电力新能源', 1, 45.92, 3);
    const ai = flatTopic('AI应用', 2, aiRatio === undefined ? 21.51 : aiRatio, 14);
    const dm = new Map();
    power.ranks.concat(ai.ranks).forEach(function(e) { dm.set(e[0], { rank: e[1], topic: '', groupSize: 0, pct: 20 }); });
    return { topics: [power.b, ai.b], dm: dm };
  }

  it('★ 用户今天的例子：量比最高的题材被排除 ⇒ 判据看【能入选的】排名第一 ⇒ 提示空仓', function() {
    const f = todayFixtures();
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {});
    // 选股照旧：电力新能源排除、AI应用入选（下面「选股照常」用例还会逐项钉一遍）
    expect(plan.excludedTopics.map(function(t) { return t.topic; })).toEqual(['电力新能源']);
    expect(plan.blocks.map(function(b) { return b.topic; })).toEqual(['AI应用']);
    // 提醒
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.cashAlert.topic).toBe('AI应用');            // ⛔ 不是被排除的电力新能源
    expect(plan.cashAlert.rank).toBe(2);
    expect(plan.cashAlert.avgVolRatio).toBeCloseTo(21.51, 10);
    expect(plan.cashAlert.avgVolRatioText).toBe('21.51');
    expect(plan.cashAlert.threshold).toBe(25);
    // 文案：大字标语 + 说明（字数不是重点，关键是「空仓」二字与「照常列出」的口径）
    expect(plan.cashAlert.headline).toContain('空仓');
    expect(plan.cashAlert.detail).toContain('21.51');
    expect(plan.cashAlert.detail).toContain(String(TVRB_CASH_ALERT_AVG_VR));
    expect(plan.cashAlert.detail).toContain('照常列出');
  });

  it('边界：恰好 25 ⇒ 不提示（用户口径是「小于 25」）；再低 0.01 就提示', function() {
    const eq = buildTopicVolRatioPlan(todayFixtures(25).topics, todayFixtures(25).dm, {});
    expect(eq.cashAlert.show).toBe(false);

    const hi = buildTopicVolRatioPlan(todayFixtures(25.01).topics, todayFixtures(25.01).dm, {});
    expect(hi.cashAlert.show).toBe(false);

    const lo = buildTopicVolRatioPlan(todayFixtures(24.99).topics, todayFixtures(24.99).dm, {});
    expect(lo.cashAlert.show).toBe(true);
    expect(lo.cashAlert.avgVolRatioText).toBe('24.99');
  });

  it('能入选的排名第一量比达标 ⇒ 不提示（⛔ 排名第二再低也不提示：它只会更低）', function() {
    const a = flatTopic('强题材', 1, 30);
    const b = flatTopic('弱题材', 2, 10);
    const dm = new Map();
    a.ranks.concat(b.ranks).forEach(function(e) { dm.set(e[0], { rank: e[1], topic: '', groupSize: 0, pct: 20 }); });
    const plan = buildTopicVolRatioPlan([a.b, b.b], dm, {});
    expect(plan.blocks.map(function(x) { return x.topic; })).toEqual(['强题材', '弱题材']);
    expect(plan.cashAlert.show).toBe(false);   // 第一达标 ⇒ 不提示（哪怕第二只有 10）
  });

  it('§10：平均量比读不出来（该题材一行量比都没有）⇒ 不提示（未知 ≠ 低）', function() {
    const b = block('无量比题材', 1, [
      m('甲', { aucVolRatio: null }), m('乙', { aucVolRatio: '' }),
      m('丙', { aucVolRatio: null }), m('丁', { aucVolRatio: undefined })
    ]);
    const plan = buildTopicVolRatioPlan([b], dragonMap([['甲', 1], ['乙', 2], ['丙', 3], ['丁', 4]]), {});
    expect(avgVolRatioOf(b)).toBeNull();
    expect(plan.cashAlert.show).toBe(false);
    expect(plan.cashAlert.avgVolRatioText).toBe('—');
  });

  it('一个题材都没入选 ⇒ 不提示（那是「没有合格题材」，看板另有说明，⛔ 不拿这条冒充）', function() {
    const b = flatTopic('只有三只', 1, 5, 3);
    const plan = buildTopicVolRatioPlan([b.b], dragonMap(b.ranks), {});
    expect(plan.blocks).toEqual([]);
    expect(plan.cashAlert.show).toBe(false);
    expect(plan.cashAlert).toEqual(buildCashAlert(null));
  });

  // ★★ [BUYABLE-COUNT 2026-11-19 用户口径] 标题与「只数」断言改了，但**选股行仍然一行未改**：
  //   「选股 N 只」现在数的是【今天真能下单】的只数（判据 `_isBuyablePick`）——
  //   命中空仓提醒时每一行都挂着【分歧日不买】⇒ 一只都不能下单 ⇒ 计数必然是 0。
  //   ⚠️ 这是用户明确要的口径（「可以改下计数那里」），⛔ 不是选股行变了：
  //     块档位 / 块名额 / 票名 / 客观数据 仍然逐项一致（下面继续断言）。
  it('★ 命中提醒时【选股行未改】：档位 / 票名 / notes 一致；但「能下单只数」按新口径为 0', function() {
    const low = todayFixtures(21.51);
    const ok = todayFixtures(30);
    const pLow = buildTopicVolRatioPlan(low.topics, low.dm, {});
    const pOk = buildTopicVolRatioPlan(ok.topics, ok.dm, {});
    // 提醒：一个开一个不开
    expect(pLow.cashAlert.show).toBe(true);
    expect(pOk.cashAlert.show).toBe(false);
    // 选股：完全一致（AI应用 14 只 ⇒ big 档 ⇒ 取 2 只）
    expect(pLow.blocks.map(function(b) { return b.topic + '|' + b.tier + '|' + b.pickCount; }))
      .toEqual(pOk.blocks.map(function(b) { return b.topic + '|' + b.tier + '|' + b.pickCount; }));
    expect(pLow.blocks[0].picks.map(function(p) { return p.name; }))
      .toEqual(pOk.blocks[0].picks.map(function(p) { return p.name; }));
    // ★★ [BUYABLE-COUNT 2026-11-19] 「选股 N 只」= 今天能下单的只数：
    //   命中提醒 ⇒ 两行都被覆盖成【分歧日不买】⇒ 0 只；未命中 ⇒ 2 只（big 档取 2）。
    expect(pLow.pickCount).toBe(0);
    expect(pOk.pickCount).toBe(2);
    // 说明文字：★★ [WEAK-HUDDLE 2026-10-27] 命中提醒时说明区【只多一条】第三十条的留痕
    //   （用户口径要求本条必须写明「判不出 / 仍然空仓」，所以「提醒不进 notes」这条旧契约放宽为
    //     「常规选股说明一行未改、只追加第三十条那一条」）；未命中时那条不出现。
    // ★★ [TOPIC-CASCADE 2026-10-28] 命中提醒时说明区【多两条】：第三十条的留痕 +
    //   第二十九条「第一题材不达标 ⇒ 本通道不启用」的留痕（用户要求如实说明，
    //   ⛔ 沉默会被读成「今天本来就没有十日涨幅候补」）。其余说明仍与达标时逐项一致。
    const _isR10GateNote = function(s) {
      return String(s).indexOf('· 十日涨幅候补】排名第一的入选题材') >= 0;
    };
    // ★★ [RULE-35 2026-11-18] 第三十五条的留痕也算「额外说明」（空仓日必然产出一条：
    //   要么「判不出 ⇒ 不接管」，要么「前三没有同题材 ⇒ 回到三十一条」）。
    //   ⚠️ 这一条【必须写在 _isWhNote 之前】：35 的说明文本里会提到「第三十条」三个字
    //      （「第三十条/第三十一条/第三十二条照常生效」），宽松匹配会把它误算进第三十条那一条。
    const _isT30Note = function(s) {
      return String(s).indexOf('第' + TOP30_HUDDLE_RULE_NO + '条') >= 0;
    };
    const _isWhNote = function(s) {
      // ⚠️ 精确到【第三十条 · 弱势切抱团】这个带标签的形状，⛔ 不用宽松的「含第N条」——
      //   宽松匹配会被别的规则说明里顺口提到的「第三十条」污染（本轮已实测踩到）。
      return !_isR10GateNote(s) && !_isT30Note(s) &&
        String(s).indexOf('【第' + WEAK_HUDDLE_RULE_NO + '条 · ') >= 0;
    };
    const _isExtra = function(s) { return _isWhNote(s) || _isR10GateNote(s) || _isT30Note(s); };
    expect(pLow.notes.filter(function(s) { return !_isExtra(s); })).toEqual(pOk.notes);
    expect(pLow.notes.filter(_isWhNote)).toHaveLength(1);
    expect(pLow.notes.filter(_isR10GateNote)).toHaveLength(1);
    // ⛔ 常规说明里仍然不出现「空仓」（只有那两条留痕会提到它）
    expect(pLow.notes.filter(function(s) { return !_isExtra(s); }).join('\n')).not.toContain('空仓');
    // ⚠️ ⛔ 标签【不再】逐项一致 —— 第十六轮用户口径：命中提醒时买点动作改成【分歧日不买】
    //   （逐项钉在下面「第十六轮 · 空仓提醒下的买点改写」那一段，这里只钉「选股没变」）。
    expect(pOk.blocks[0].picks[0].buyActionTag).not.toBe(CASH_NO_BUY_TAG);
    expect(pLow.blocks[0].picks[0].buyActionTag).toBe(CASH_NO_BUY_TAG);
  });

  it('buildCashAlert 直接调用：空块 / 缺均值都返回同一份「不提示」冻结常量', function() {
    expect(buildCashAlert(null)).toBe(buildCashAlert(undefined));
    expect(buildCashAlert(null).show).toBe(false);
    expect(TVRB_CASH_ALERT_AVG_VR).toBe(25);
  });
});

// ── 第十六轮 · 空仓提醒下的买点改写（2026-10-16 用户口径）─────────────────────────────────
// 用户原话：「题材量比有这个提示时：⚠️ 今日建议空仓 · 不开仓……这个提示下的买点侧，全部变成灰色
//   （卖点侧不变），买点侧股票标签改成"分歧日不买"。那个灰色的样式类似 10月13日的退潮首日那个
//   买点侧整版灰色，你可以参考下。其它不变。」
//   ⚠️ 本测试只覆盖【Logic 层】：整段灰化是【视图层】挂同一个 `.tvrb-ebb` 类的视觉行为，
//      条件同样取 cashAlert.show（含退潮首日）—— 见 views/TopicVolRatioBoard.vue。
describe('tvrb · 空仓提醒下的买点改写（非退潮日 ⇒ 分歧日不买）', function() {
  // AI应用 10 只（> 8 ⇒ big 档 ⇒ 取 2 只：甲一 / 甲二），量比由参数控制（< 25 触发提醒）
  const names = ['甲一', '甲二', '甲三', '甲四', '甲五', '甲六', '甲七', '甲八', '甲九', '甲十'];
  function topicsWith(vr) {
    return [block('AI应用', 1, names.map(function(n, i) {
      return m(n, {
        aucVolRatio: vr, aucShare: 6,
        code: '6000' + (i < 9 ? '0' + (i + 1) : (i + 1))
      });
    }))];
  }
  const dm = dragonMap(names.map(function(n, i) { return [n, i + 1]; }));

  function sellRow(name, over) {
    return Object.assign({
      name: name, topic: 'AI应用', pct: 20, code: '600001',
      aucPct: 3, volRatioDir: '', volRatioTimes: null, aucShare: 1, inTodayList: true
    }, over || {});
  }
  const rows = [sellRow('甲一', { aucShare: 6 }), sellRow('甲三', { aucShare: 1 })];

  // 退潮首日的事实（总龙 = 甲一 停牌 ⇒ ebb 成立），★ 它同时让 cashAlert.show = true
  const EBB_CTX = {
    ready: true,
    leader: { name: '甲一', pct: 159.51, topic: 'AI应用', code: '600001', rank: 1, isYizi: false },
    second: { name: '时代万恒', pct: 80.98, topic: '新能源汽车' },
    leaderSuspended: true,
    leaderShare: null,
    siblingDragons: [{ name: '甲二', rank: 2, isYizi: false, suspended: false }],
    secondInfo: {
      name: '时代万恒', pct: 80.98, topic: '新能源汽车',
      rank: 1, isYizi: false, suspended: false
    }
  };

  it('常量：标签 = 分歧日不买；配色档与【退潮不买】同档（灰化容器下唯一可读档，⛔ 不新造第二套 CSS）', function() {
    expect(CASH_NO_BUY_TAG).toBe('分歧日不买');
    expect(CASH_NO_BUY_TONE).toBe(EBB_NO_BUY_TONE);
  });

  it('★ 命中提醒（非退潮日）⇒ 每行动作标签改【分歧日不买】+ 仓位槽 / 行尾【持有】一并清空', function() {
    const p = buildTopicVolRatioPlan(topicsWith(10), dm, {});
    expect(p.ebb).toBe(null);                  // 没有 ebbCtx ⇒ 不是退潮日（只有空仓提醒这一种成因）
    expect(p.cashAlert.show).toBe(true);
    expect(p.cashAlert.avgVolRatioText).toBe('10.00');
    // 选股照旧：AI应用 10 只 ⇒ big 档 ⇒ 取 2 只（行照常列出）
    expect(p.blocks[0].picks.map(function(x) { return x.name; })).toEqual(['甲一', '甲二']);
    // ★★ [BUYABLE-COUNT 2026-11-19 用户口径] 但「选股 N 只」数的是【今天能下单的只数】：
    //   两行都被覆盖成【分歧日不买】⇒ 一只都不能下单 ⇒ 0（旧断言写的是 2，即数行数）。
    expect(p.pickCount).toBe(0);
    p.blocks[0].picks.forEach(function(x) {
      expect(x.buyActionTag).toBe(CASH_NO_BUY_TAG);
      expect(x.buyActionTone).toBe(CASH_NO_BUY_TONE);
      expect(x.position).toBe('');             // ⛔ 不再可能出现【持有】落在仓位槽
      expect(x.holdTag).toBe('');              // ⛔ 行尾【持有】也清空
      // 行内说明：把「为什么」「照常列出」讲清（文案在 Logic 层，§21 模板零计算）
      expect(x.actionNote).toContain('分歧日');
      expect(x.actionNote).toContain('AI应用');
      expect(x.actionNote).toContain('10.00'); // 平均量比按 formatAvgVolRatio 给（两位小数）
      expect(x.actionNote).toContain(String(TVRB_CASH_ALERT_AVG_VR));
      expect(x.actionNote).toContain('照常列出');
    });
  });

  it('⛔ 客观数据一行未动：十日涨幅 / 龙标 / 票名 / 序位 / 选股理由 逐项保留（§11）', function() {
    const p = buildTopicVolRatioPlan(topicsWith(10), dm, {});
    const p0 = p.blocks[0].picks[0];
    expect(p0.name).toBe('甲一');
    expect(p0.seq).toBe(1);
    expect(p0.dragonLabel).toBe('龙一');
    expect(p0.dragonRank).toBe(1);
    expect(p0.pctText).toBe('+20%');
    // 选股理由（题材级）不因提醒而变化 —— 提醒只改「今天买不买」，不改「为什么选它」
    expect(p.blocks[0].reason).toContain('平均竞价量比 10.00');
    expect(p.blocks[0].qualified).toBe(true);
  });

  it('§11 未命中（量比达标 30 ⇒ 不提示）⇒ 标签保持 finishBuyBlock 的原值，一行未改', function() {
    const p = buildTopicVolRatioPlan(topicsWith(30), dm, {});
    expect(p.cashAlert.show).toBe(false);
    expect(p.blocks[0].picks[0].buyActionTag).toBe(BUY_NOW_TAG);   // 占比 6% 达标 ⇒ 竞价买
    expect(p.blocks[0].picks[0].buyActionTag).not.toBe(CASH_NO_BUY_TAG);
    expect(p.blocks[0].picks[1].buyActionTag).toBe(BUY_NOW_TAG);
    expect(p.blocks[0].picks[0].actionNote).not.toContain('分歧日');
  });

  it('★ 优先级：退潮首日 > 空仓提醒 ⇒ 标签仍是【退潮不买】，⛔ 不被【分歧日不买】盖掉', function() {
    // 这一组：量比 10（< 25）⇒ cashAlert.show = true；同时 ebbCtx 成立 ⇒ ebb 也成立（两者同时为真）
    const p = buildTopicVolRatioPlan(topicsWith(10), dm, { ebbCtx: EBB_CTX });
    expect(p.ebb).not.toBe(null);                    // 确实是退潮首日
    expect(p.cashAlert.show).toBe(true);             // 提醒也确实在（走退潮口径的标语）
    expect(p.blocks[0].picks.length).toBeGreaterThan(0);
    p.blocks[0].picks.forEach(function(x) {
      expect(x.buyActionTag).toBe(EBB_NO_BUY_TAG);   // ★ 更具体的那一枚赢
      expect(x.buyActionTag).not.toBe(CASH_NO_BUY_TAG);
      // [EBB-R20] 提示语已阶段化：无历史 ⇒ 首次退潮（题材名进标题）
      expect(x.actionNote).toContain('主线AI应用首次退潮');
    });
  });

  it('⛔ 卖点侧一行不动：命中提醒与量比达标时，卖点【动作标签 / 时机 / 说明】逐项一致（用户「卖点侧不变」）', function() {
    const hit = buildTopicVolRatioPlan(topicsWith(10), dm, { sellRows: rows });
    const ok = buildTopicVolRatioPlan(topicsWith(30), dm, { sellRows: rows });
    expect(hit.cashAlert.show).toBe(true);
    expect(ok.cashAlert.show).toBe(false);
    expect(hit.sell.length).toBeGreaterThan(0);
    expect(hit.sell.length).toBe(ok.sell.length);
    // ★ 逐行深比较（名牌 / 动作标签 / 配色档 / 时机 / 说明…）—— 卖点段在两种情形下【逐字相同】
    expect(hit.sell.map(function(g) { return g.items; }))
      .toEqual(ok.sell.map(function(g) { return g.items; }));
    // ⚠️ ⛔ 只比【行】不比【题材块头】：卖点分组头上的 avgVolRatioText 是【客观数据】，
    //   两个夹具的题材量比本来就不同（10 vs 30，为了让一个命中一个不命中）⇒ 那块差异与规则无关。
    expect(hit.sell[0].avgVolRatioText).not.toBe(ok.sell[0].avgVolRatioText);
  });

  it('规则手册：第十九条必须写清「整段灰化 + 标签改分歧日不买 + 卖点侧不变 + 退潮优先」', function() {
    const all = buildTvrbRulesLines().join('\n');
    expect(all).toContain(CASH_NO_BUY_TAG);
    expect(all).toContain('整段变灰');
    expect(all).toContain('卖点侧一行不变');
    expect(all).toContain(EBB_NO_BUY_TAG);
    expect(all).toContain('优先');
  });
});

// ── 第五轮 · 退潮首日（2026-10-13 用户口径）──────────────────────────────────────────────
// 用户原话：「市场上十日涨幅最高的那只股票所在的题材，在题材退潮首日（龙一停牌或者占比不达标），
//   卖点侧同题材龙二可以看分笔卖出……还有不同题材的龙一也可以这样，但要有条件，不同题材的龙一
//   必须是总市场的龙二……相当于选出两只可以等开盘卖出的。……其它普通股票都可以竞价卖，降低风险。」
// 用户拍板的 4 条口径：涨幅排名用【昨日】/ 其余票连【持有】也一起改竞价卖 / 龙位【顺延】下一个 /
//   买点侧【整体全灰】。
describe('tvrb · 退潮首日 detectEbbDay（判据）', function() {
  /** 用户 2026-10-13 的真实例子：新华传媒（AI应用，昨日 159.51%）+ 时代万恒（新能源汽车龙一，80.98%） */
  function ebb(over) {
    return Object.assign({
      ready: true,
      leader: { name: '新华传媒', pct: 159.51, topic: 'AI应用', code: '600825', rank: 1, isYizi: false },
      second: { name: '时代万恒', pct: 80.98, topic: '新能源汽车' },
      leaderSuspended: false,
      leaderShare: 1.2,
      siblingDragons: [
        { name: '新华文轩', rank: 2, isYizi: false, suspended: false },
        { name: '皖新传媒', rank: 3, isYizi: false, suspended: false }
      ],
      secondInfo: {
        name: '时代万恒', pct: 80.98, topic: '新能源汽车',
        rank: 1, isYizi: false, suspended: false
      }
    }, over || {});
  }

  it('§10：事实未就绪 / 缺 leader / 缺涨幅 ⇒ null（未知 ≠ 不是退潮日）', function() {
    expect(detectEbbDay(null)).toBe(null);
    expect(detectEbbDay(undefined)).toBe(null);
    expect(detectEbbDay({ ready: false, leader: null })).toBe(null);
    expect(detectEbbDay({ ready: true, leader: null })).toBe(null);
    expect(detectEbbDay(ebb({ leader: { name: '新华传媒', pct: null, topic: 'AI应用' } }))).toBe(null);
  });

  it('★ 判据①：总龙今日【停牌】⇒ 退潮（reason = suspend）', function() {
    const e = detectEbbDay(ebb({ leaderSuspended: true }));
    expect(e).not.toBe(null);
    expect(e.reason).toBe('suspend');
    expect(e.leaderName).toBe('新华传媒');
    expect(e.leaderTopic).toBe('AI应用');
    // ⚠️ 十日涨幅的展示口径 = decision-rules#formatRangePct（取整，与行内「+160%」逐字一致，§6）
    expect(e.leaderPctText).toBe('+160%');
    expect(e.whyText).toContain('停牌');
  });

  it('★ 判据②：总龙【占比不达标】⇒ 退潮（reason = share）；达标 ⇒ 不是退潮日', function() {
    const bad = detectEbbDay(ebb({ leaderShare: 1.2 }));
    expect(bad.reason).toBe('share');
    expect(bad.whyText).toContain('1.2%');

    // 它是今日龙一 ⇒ 走【龙头门槛 3.5%】：恰好 3.5 达标 ⇒ 不退潮
    expect(detectEbbDay(ebb({ leaderShare: 3.5 }))).toBe(null);
    expect(detectEbbDay(ebb({ leaderShare: 9 }))).toBe(null);
  });

  it('§10：占比【缺数据】⇒ 不判退潮（未知 ≠ 不达标）', function() {
    expect(detectEbbDay(ebb({ leaderShare: null }))).toBe(null);
  });

  it('★ 允许【看分笔卖】的两只 = 同题材可用龙位 + 市场总龙二', function() {
    const e = detectEbbDay(ebb({ leaderSuspended: true }));
    expect(EBB_PICK_TAG).toBe('看分笔卖');
    expect(EBB_PICK_TONE).toBe('pen');
    expect(e.siblingName).toBe('新华文轩');
    expect(e.siblingRank).toBe(2);
    expect(e.siblingLabel).toBe('龙二');
    expect(e.secondName).toBe('时代万恒');
    expect(e.secondTopic).toBe('新能源汽车');
    expect(e.secondPctText).toBe('+81%');
    // 「说明」里必须把两只是谁 + 其余怎么办都写清（用户要「改下标签和说明」）
    expect(e.detail).toContain('新华文轩');
    expect(e.detail).toContain('时代万恒');
    expect(e.detail).toContain(EBB_PICK_TAG);
    expect(e.detail).toContain(SELL_OUT_TAG);
    expect(e.detail).toContain('退潮');
    // 买点侧走退潮口径的空仓标语（[EBB-R20] 提示语已阶段化：无历史 ⇒ 首次退潮）
    expect(e.buyHeadline).toContain('首次退潮');
    expect(e.buyHeadline).toContain('空仓');
  });

  it('★ 同题材龙位【顺延】：龙二停牌 / 龙二一字 ⇒ 都取龙三（用户拍板「顺延下一个」）', function() {
    const susp = detectEbbDay(ebb({
      leaderSuspended: true,
      siblingDragons: [
        { name: '新华文轩', rank: 2, isYizi: false, suspended: true },
        { name: '皖新传媒', rank: 3, isYizi: false, suspended: false }
      ]
    }));
    expect(susp.siblingName).toBe('皖新传媒');
    expect(susp.siblingRank).toBe(3);
    expect(susp.siblingLabel).toBe('龙三');

    const yizi = detectEbbDay(ebb({
      leaderSuspended: true,
      siblingDragons: [
        { name: '新华文轩', rank: 2, isYizi: true, suspended: false },
        { name: '皖新传媒', rank: 3, isYizi: false, suspended: false }
      ]
    }));
    expect(yizi.siblingName).toBe('皖新传媒');
  });

  it('★ 同题材龙位全不可用 ⇒ 该只不成立（⛔ 不回落到总龙自己、也不收无龙位票）', function() {
    const e = detectEbbDay(ebb({
      leaderSuspended: true,
      siblingDragons: [
        { name: '新华文轩', rank: 2, isYizi: true, suspended: true },
        { name: '创票', rank: null, isYizi: false, suspended: false }
      ]
    }));
    expect(e.siblingName).toBe('');
    expect(e.siblingRank).toBe(null);
    expect(e.picksText).toContain('时代万恒');   // 另一只（市场总龙二）仍在
  });

  it('★ 市场总龙二【不顺延】：不是它题材的龙一 / 一字 / 停牌 / 与总龙同题材 ⇒ 一律不成立', function() {
    const cases = [
      { rank: 3, isYizi: false, suspended: false, topic: '新能源汽车' },   // 不是龙一
      { rank: null, isYizi: false, suspended: false, topic: '新能源汽车' },// 无龙位
      { rank: 1, isYizi: true, suspended: false, topic: '新能源汽车' },    // 竞价一字
      { rank: 1, isYizi: false, suspended: true, topic: '新能源汽车' },    // 停牌
      { rank: 1, isYizi: false, suspended: false, topic: 'AI应用' }        // 与总龙同题材
    ];
    cases.forEach(function(over) {
      const e = detectEbbDay(ebb({
        leaderSuspended: true,
        secondInfo: Object.assign({ name: '时代万恒', pct: 80.98 }, over)
      }));
      expect(e.secondName).toBe('');
    });
    // 两只都不成立 ⇒ 如实说「本日无符合条件的票」
    const none = detectEbbDay(ebb({
      leaderSuspended: true,
      siblingDragons: [],
      secondInfo: { name: '时代万恒', pct: 80.98, topic: '新能源汽车', rank: 3, isYizi: false, suspended: false }
    }));
    expect(none.picksText).toContain('无符合条件');
    expect(none.detail).toContain('今天没有符合条件');
  });

  it('★ [EBB-R20] 总龙一恒按【龙头门槛 3.5%】判占比（⛔ 不因十日龙位不是龙一而降到 2% 档）', function() {
    // 10-20 实测根因：总龙新华传媒 20日全市场第一，但当日十日口径里是 AI应用 龙三 ⇒
    //   旧逻辑落到 2% 档 ⇒ 2.5% 被误判「达标」⇒ 用户拍板的退潮整条静默失效。
    //   修后：总龙一就是市场龙头，2.5% < 3.5% ⇒ 退潮（reason = share）。
    const e = detectEbbDay(ebb({
      leader: { name: '创票', pct: 159.51, topic: 'AI应用', code: '300001', rank: null, isYizi: false },
      leaderShare: 2.5
    }));
    expect(e).not.toBe(null);
    expect(e.reason).toBe('share');
    expect(e.detail).toContain('龙头门槛');
    // 恰好 3.5% 达标 ⇒ 不退潮（与龙头门槛同一把尺子）
    expect(detectEbbDay(ebb({ leaderShare: 3.5 }))).toBe(null);
    expect(detectEbbDay(ebb({ leaderShare: 9 }))).toBe(null);
  });
});

describe('tvrb · 退潮首日的卖点改写（经 buildTopicVolRatioPlan）', function() {
  // AI应用 10 只（> 8 ⇒ big 档 ⇒ 取 2 只：甲一 / 甲二）⇒ 买点名单 = 甲一 / 甲二
  const names = ['甲一', '甲二', '甲三', '甲四', '甲五', '甲六', '甲七', '甲八', '甲九', '甲十'];
  const topics = [block('AI应用', 1, names.map(function(n, i) {
    return m(n, { aucVolRatio: 60, aucShare: 6, code: '6000' + (i < 9 ? '0' + (i + 1) : (i + 1)) });
  }))];
  const dm = dragonMap(names.map(function(n, i) { return [n, i + 1]; }));

  function sellRow(name, over) {
    return Object.assign({
      name: name, topic: 'AI应用', pct: 20, code: '600001',
      aucPct: 3, volRatioDir: '', volRatioTimes: null, aucShare: 1, inTodayList: true
    }, over || {});
  }
  // 退潮首日的事实：总龙 = 甲一（停牌）；同题材可用龙位 = 甲二；市场总龙二 = 时代万恒
  const EBB_CTX = {
    ready: true,
    leader: { name: '甲一', pct: 159.51, topic: 'AI应用', code: '600001', rank: 1, isYizi: false },
    second: { name: '时代万恒', pct: 80.98, topic: '新能源汽车' },
    leaderSuspended: true,
    leaderShare: null,
    siblingDragons: [{ name: '甲二', rank: 2, isYizi: false, suspended: false }],
    secondInfo: {
      name: '时代万恒', pct: 80.98, topic: '新能源汽车',
      rank: 1, isYizi: false, suspended: false
    }
  };
  const rows = [
    sellRow('甲二', { aucShare: 6 }),                                // 可用龙位（原本占比达标 + 今天又进买点 ⇒ 持有）
    sellRow('甲一', { aucShare: 6 }),                                // 总龙自己（原本也是持有）
    sellRow('甲五', { aucShare: 1 }),                                // 普通票（原本尾盘卖 / 竞价卖）
    sellRow('时代万恒', { topic: '新能源汽车', aucShare: null })       // 市场总龙二
  ];

  function findItem(plan, name) {
    for (let i = 0; i < plan.sell.length; i++) {
      const items = plan.sell[i].items || [];
      for (let k = 0; k < items.length; k++) if (items[k].name === name) return items[k];
    }
    return null;
  }

  it('不传 ebbCtx ⇒ 卖点完全走原口径（ebb 恒为 null，⛔ 不误判成退潮日）', function() {
    const p = buildTopicVolRatioPlan(topics, dm, { sellRows: rows });
    expect(p.ebb).toBe(null);
    expect(findItem(p, '甲二').sellActionTag).toBe(HOLD_TAG);   // 原本是【持有】
  });

  it('ebbCtx 未就绪（昨日涨幅还没读回来）⇒ 同「不是退潮日」（§10 不猜）', function() {
    const p = buildTopicVolRatioPlan(topics, dm, {
      sellRows: rows, ebbCtx: { ready: false, leader: null }
    });
    expect(p.ebb).toBe(null);
    expect(findItem(p, '甲二').sellActionTag).toBe(HOLD_TAG);
  });

  it('★ 退潮首日：那两只标【看分笔卖】，其余（含原本【持有】的）一律【竞价卖】', function() {
    const p = buildTopicVolRatioPlan(topics, dm, { sellRows: rows, ebbCtx: EBB_CTX });
    expect(p.ebb).not.toBe(null);
    expect(p.ebb.reason).toBe('suspend');

    // ① 同题材可用龙位
    const sib = findItem(p, '甲二');
    expect(sib.sellActionTag).toBe(EBB_PICK_TAG);
    expect(sib.sellActionTone).toBe(EBB_PICK_TONE);
    expect(sib.holdTag).toBe('');                 // 与「看分笔卖」互斥（原口径的持有让路）
    // ② 市场总龙二
    expect(findItem(p, '时代万恒').sellActionTag).toBe(EBB_PICK_TAG);
    // ③ 其余：总龙自己 + 普通票 —— 用户拍板「连持有也一起改竞价卖」
    const one = findItem(p, '甲一');
    expect(one.sellActionTag).toBe(SELL_OUT_TAG);
    expect(one.sellActionTone).toBe('out');
    expect(one.holdTag).toBe('');
    expect(findItem(p, '甲五').sellActionTag).toBe(SELL_OUT_TAG);
  });

  it('★ 只改【动作标签】：客观数据（涨幅 / 占比 / 龙标）逐项保留', function() {
    const base = buildTopicVolRatioPlan(topics, dm, { sellRows: rows });
    const ebbP = buildTopicVolRatioPlan(topics, dm, { sellRows: rows, ebbCtx: EBB_CTX });
    ['甲一', '甲二', '甲五'].forEach(function(n) {
      const a = findItem(base, n);
      const b = findItem(ebbP, n);
      expect(b.pctText).toBe(a.pctText);
      expect(b.aucShareText).toBe(a.aucShareText);
      expect(b.aucShareTone).toBe(a.aucShareTone);
      expect(b.dragonLabel).toBe(a.dragonLabel);
      expect(b.aucPctText).toBe(a.aucPctText);
    });
  });

  it('★ 退潮首日的行内说明写清「为什么是这两只 / 其余为什么竞价卖 / 不看占比」', function() {
    const p = buildTopicVolRatioPlan(topics, dm, { sellRows: rows, ebbCtx: EBB_CTX });
    expect(findItem(p, '甲二').actionNote).toContain('主线AI应用首次退潮');
    expect(findItem(p, '甲二').actionNote).toContain('市场总龙');
    expect(findItem(p, '甲二').actionNote).toContain('分笔成交');
    expect(findItem(p, '时代万恒').actionNote).toContain('市场总龙二');
    expect(findItem(p, '甲五').actionNote).toContain('降低风险');
    expect(findItem(p, '甲五').actionNote).toContain('不看');
  });

  it('★ 买点侧改走【退潮口径】的空仓标语，且【选股一行未改】', function() {
    const base = buildTopicVolRatioPlan(topics, dm, { sellRows: rows });
    const p = buildTopicVolRatioPlan(topics, dm, { sellRows: rows, ebbCtx: EBB_CTX });
    // 平时不提示（本组平均量比 60 ≥ 25）
    expect(base.cashAlert.show).toBe(false);
    // 退潮日 ⇒ 提示，且是退潮口径（[EBB-R20] 阶段化提示语：无历史 ⇒ 首次退潮）
    expect(p.cashAlert.show).toBe(true);
    expect(p.cashAlert.headline).toContain('首次退潮');
    expect(p.cashAlert.headline).toContain('空仓');
    // 选股（档位 / 只数 / 票名）与平时逐项一致 —— 灰化只是视觉，⛔ 不动数据
    expect(p.blocks.map(function(b) { return b.topic + '|' + b.tier + '|' + b.pickCount; }))
      .toEqual(base.blocks.map(function(b) { return b.topic + '|' + b.tier + '|' + b.pickCount; }));
    expect(p.blocks[0].picks.map(function(x) { return x.name; }))
      .toEqual(base.blocks[0].picks.map(function(x) { return x.name; }));
  });

  // ── ★ [第六轮 2026-10-13 用户口径] 买点侧「退潮不买」────────────────────────────────────
  //   用户原话：「退潮当天，只有卖没有买吗？新华文轩买点侧还标有 持有 竞价买，应该标的是，
  //     『退潮不买』……还是我说的规则，标签改变下。其它不变。」
  it('不传 ebbCtx ⇒ 买点标签完全走原口径（⛔ 不把「不是退潮日」写成「退潮不买」）', function() {
    const p = buildTopicVolRatioPlan(topics, dm, { sellRows: rows });
    expect(p.ebb).toBe(null);
    const picks = p.blocks[0].picks;
    // 甲一 / 甲二：占比达标 ⇒ 决策看板的【竞价买】（挡位原样）
    expect(picks.map(function(x) { return x.buyActionTag; })).toContain(BUY_NOW_TAG);
    expect(picks.every(function(x) { return x.buyActionTag !== EBB_NO_BUY_TAG; })).toBe(true);
  });

  it('ebbCtx 未就绪 ⇒ 买点同样走原口径（§10 不猜）', function() {
    const p = buildTopicVolRatioPlan(topics, dm, {
      sellRows: rows, ebbCtx: { ready: false, leader: null }
    });
    expect(p.ebb).toBe(null);
    expect(p.blocks[0].picks.every(function(x) { return x.buyActionTag !== EBB_NO_BUY_TAG; })).toBe(true);
  });

  it('★ 退潮首日：买点侧每一只的标签一律【退潮不买】（用户「只有卖没有买」）', function() {
    const p = buildTopicVolRatioPlan(topics, dm, { sellRows: rows, ebbCtx: EBB_CTX });
    expect(p.ebb).not.toBe(null);
    p.blocks.forEach(function(b) {
      b.picks.forEach(function(x) {
        expect(x.buyActionTag).toBe(EBB_NO_BUY_TAG);
        expect(x.buyActionTone).toBe(EBB_NO_BUY_TONE);
      });
    });
  });

  it('★ 买点侧：原本的【持有】/ 仓位槽被清掉（同一行不会既【退潮不买】又【持有】）', function() {
    // 用带「昨天真买过」的 ctx ⇒ 平时 buying 侧的甲一 / 甲二 会被标【持有】
    const ctx = { prevBought: new Set(['甲一', '甲二']), prevDragonNames: new Set() };
    const base = buildTopicVolRatioPlan(topics, dm, { sellRows: rows, ctx: ctx });
    const eb = buildTopicVolRatioPlan(topics, dm, { sellRows: rows, ctx: ctx, ebbCtx: EBB_CTX });
    // 平时：仓位槽 / 行尾持有至少有一处写着【持有】
    const baseHold = base.blocks[0].picks.some(function(x) {
      return x.holdTag === HOLD_TAG || x.position === HOLD_TAG;
    });
    expect(baseHold).toBe(true);
    // 退潮日：两处都被清空，只剩【退潮不买】
    eb.blocks[0].picks.forEach(function(x) {
      expect(x.holdTag).toBe('');
      expect(x.position).toBe('');
      expect(x.buyActionTag).toBe(EBB_NO_BUY_TAG);
    });
  });

  it('★ 买点侧只改【标签与说明】：客观数据（十日涨幅 / 竞价涨幅 / 量比 / 占比 / 龙标）逐项保留', function() {
    const base = buildTopicVolRatioPlan(topics, dm, { sellRows: rows });
    const eb = buildTopicVolRatioPlan(topics, dm, { sellRows: rows, ebbCtx: EBB_CTX });
    base.blocks[0].picks.forEach(function(a, i) {
      const b = eb.blocks[0].picks[i];
      expect(b.name).toBe(a.name);
      expect(b.pctText).toBe(a.pctText);
      expect(b.aucPctText).toBe(a.aucPctText);
      expect(b.volRatioText).toBe(a.volRatioText);
      expect(b.aucShareText).toBe(a.aucShareText);
      expect(b.dragonLabel).toBe(a.dragonLabel);
      expect(b.seq).toBe(a.seq);
    });
  });

  it('★ 买点侧的逐行说明讲清「为什么今天不买 / 原信号作废 / ⛔ 不动买卖点本身」', function() {
    const eb = buildTopicVolRatioPlan(topics, dm, { sellRows: rows, ebbCtx: EBB_CTX });
    const note = eb.blocks[0].picks[0].actionNote;
    expect(note).toContain('首次退潮');
    expect(note).toContain('市场总龙');
    expect(note).toContain('不开新仓');
    expect(note).toContain(HOLD_TAG);      // 原信号作废（点名【持有】）
    expect(note).toContain('作废');
  });
});

// ── 规则文案 ─────────────────────────────────────────────────────────────────────────────
describe('tvrb · buildTvrbRulesLines 规则文案', function() {
  const lines = buildTvrbRulesLines();

  it('是逐行数组，且条数 ≥ 10（选股 7 条 + 第二轮补的买卖标签 / 卖点 / 分笔 / 数据来源等）', function() {
    expect(Array.isArray(lines)).toBe(true);
    expect(lines.length).toBeGreaterThanOrEqual(10);
    lines.forEach(function(l) { expect(typeof l).toBe('string'); });
  });

  it('第三轮补的【操作纪律】必须写进规则（用户要求：写进规范，起提醒作用 + 规范自己的交易行为）', function() {
    const all = lines.join('\n');
    // 八条操作纪律：买点侧 / 卖点侧各一条（用户 2026-10-11 原话交代的实盘流程）
    expect(all).toContain('操作纪律');
    expect(all).toContain('9:26');        // 竞价看到【竞价买】⇒ 9:26 左右先买一笔
    expect(all).toContain('9:31');        // 9:31 左右看分笔成交的结论
    expect(all).toContain('补一笔');      // 分笔提示【下杀买】⇒ 再补一笔摊低成本
    expect(all).toContain('拉低持仓成本');
    expect(all).toContain('再补');        // 【立刻买】⇒ 不再补（两个买点吻合）
    expect(all).toContain('卖半仓');      // 【竞价卖】⇒ 竞价期间先卖半仓
    expect(all).toContain('冲高再清');    // 【冲高卖】⇒ 等冲高再清
    expect(all).toContain('止损');        // 【立刻卖】⇒ 止损
    // 上游成交笔数的口径也要写进规则（用户提问：4190 是什么意思）
    expect(all).toContain('上游成交笔数');
    expect(all).toContain('快照');
  });

  it('含标题与关键口径，且数字来自常量（不是写死）', function() {
    const all = lines.join('\n');
    expect(all).toContain('题材量比');
    expect(all).toContain('平均竞价量比');
    expect(all).toContain('龙一');
    expect(all).toContain('竞价涨停');
    // 档位数字与常量一致
    expect(all).toContain(String(TVRB_MIN_COUNT));
    expect(all).toContain(String(TVRB_MID_MAX));
    expect(all).toContain(String(TVRB_TOPIC_LIMIT));
  });

  it('第二轮补齐的口径必须都写进规则（买卖标签同源 / 卖点段 / 无仓位 / 分笔图 / 不抓数据）', function() {
    const all = lines.join('\n');
    expect(all).toContain('决策看板完全同一套');   // 八：买点 / 卖点标签复用同一份实现
    expect(all).toContain('卖点段');               // 九：卖点候选与动作
    expect(all).toContain('不标重仓');             // 十：本看板没有仓位口径
    expect(all).toContain('分笔');                 // 十一：展开面板 = 分笔明细
    expect(all).toContain('不抓数据');             // 十三：不额外消耗额度
  });

  it('第四轮补的【空仓提醒】必须写进规则（阈值取常量，⛔ 不写死；口径要写清「不改选股」）', function() {
    const all = lines.join('\n');
    expect(all).toContain('空仓提醒');
    expect(all).toContain(String(TVRB_CASH_ALERT_AVG_VR));
    expect(all).toContain('不改变选股');
  });

  it('第五轮补的【退潮首日】必须写进规则（判据 / 两只 / 其余竞价卖 / 买点侧空仓）', function() {
    const all = lines.join('\n');
    expect(all).toContain('退潮首日');
    expect(all).toContain('市场总龙');
    expect(all).toContain(EBB_PICK_TAG);
    expect(all).toContain('顺延');            // 同题材龙位可顺延
    expect(all).toContain('不顺延');          // 市场总龙二不顺延
    expect(all).toContain('昨日');            // 涨幅口径必须是昨日
    expect(all).toContain('竞价卖');          // 其余一律竞价卖
  });

  it('第六轮补的【退潮不买】必须写进规则（买点侧除替补外没有买点）', function() {
    const all = lines.join('\n');
    expect(all).toContain(EBB_NO_BUY_TAG);
    expect(all).toContain('除替补外没有买点');
  });

  it('第七轮的【总龙排除口径】必须写进规则（非主板排除：创业板 / 科创板 / 北交所一律不要）', function() {
    const all = lines.join('\n');
    expect(all).toContain('非主板');     // 总龙一~五替补的排除口径（[EBB-R20]）
    expect(all).toContain('创业板');      // 讲清被排除的是哪一类（300/301）
    expect(all).toContain('科创板');      // 以及 688/689
  });
});


// ── 第八轮 · 退潮「只在首日生效」闸门（2026-10-14 用户口径）──────────────────────────────────
// 用户原话：「我说的规则是，市场总龙头【首日】出现停牌或者占比不达标的情况下，这个规则才有效，
//   又比如明天可能新华传媒又停牌，那就不算了，我说的是首日注意了。」
// 用户拍板：昨日状态【优先读落库的判定】（tvrb_ebb_days 表），读不到用昨日行情行推断，
//   两处都取不到 ⇒ 按首日处理（宁可多提醒一次）。
describe('tvrb · 第八轮 · 退潮「只在首日生效」闸门', function() {
  function ctx(over) {
    return Object.assign({
      ready: true,
      leader: { name: '新华传媒', pct: 159.51, topic: 'AI应用', code: '600825', rank: 1, isYizi: false },
      leaderSuspended: true,
      leaderShare: null,
      siblingDragons: [],
      secondInfo: null,
      buySecond: null,
      // 退路用的【昨日行情行】事实（落库判定缺失时才会被读）
      prevLeader: { volume: 0, share: null, suspendedLike: true, shareFail: false, bad: true }
    }, over || {});
  }

  it('§10：昨日状态两处都取不到 ⇒ 按【可触发】处理（宁可多提醒一次，不漏掉风险）', function() {
    const e = detectEbbDay(ctx({ prevLeader: null }), null);
    expect(e).not.toBe(null);
    expect(e.firstDay).toBe(true);
    expect(e.firstDaySource).toBe('unknown');
    expect(e.detail).toContain('按【可触发】处理');
  });

  it('★ 落库判定：昨日同一只总龙【已经退潮】⇒ 今天不是首日 ⇒ 规则不生效（返回 null）', function() {
    expect(detectEbbDay(ctx(), { leader_stock: '新华传媒', ebb: true })).toBe(null);
  });

  it('★ 落库判定：昨日同一只总龙【没退潮】⇒ 今天是首日（正常生效）', function() {
    const e = detectEbbDay(ctx(), { leader_stock: '新华传媒', ebb: false });
    expect(e).not.toBe(null);
    expect(e.firstDaySource).toBe('table');
    expect(e.detail).toContain('落库判定');
  });

  it('★ 落库判定：昨日总龙是【别的票】⇒ 对今天这只是首日（只认同一只总龙）', function() {
    const e = detectEbbDay(ctx(), { leader_stock: '别的龙', ebb: true });
    expect(e).not.toBe(null);
    expect(e.firstDaySource).toBe('table');
    expect(e.detail).toContain('不是同一只');
  });

  it('★ 表里没有昨天 ⇒ 退化为【昨日行情行推断】：竞价量 0 ⇒ 已在坏状态 ⇒ 今天不算首日', function() {
    expect(detectEbbDay(ctx({ prevLeader: { volume: 0, share: null, bad: true } }), null)).toBe(null);
  });

  it('★ 推断：昨日行情行状态正常（有竞价 + 占比达标）⇒ 今天是首日', function() {
    const e = detectEbbDay(ctx({ prevLeader: { volume: 12345, share: 5, bad: false } }), null);
    expect(e).not.toBe(null);
    expect(e.firstDaySource).toBe('inferred');
    expect(e.detail).toContain('行情行推断');
  });
});

// ── ★ [EBB-R20 2026-10-20 用户口径] 买点侧替补（≤2 只）—— 旧【总龙二买】的升级版 ────────────
//   用户原话（本轮）：「从20日涨幅中的总龙一到总龙五选出两只排名靠前的。而且是不同总龙一题材的
//   股票……从这五只中，要判断是不是创业板，科创板，北交所等非主板的股票，如果是先排除，
//   剩下的看是不是和总龙一是同题材，是也排除，剩下的就选排名靠前的那两只。只选好两只，
//   已经完成任务，后面不选了。」
describe('tvrb · 买点侧替补（≤2 只，20日涨幅总龙一~五里选）', function() {
  /** 10-20 的真实例子：九阳股份 002242 = 总龙二（20日涨幅 106.51%） */
  const SECOND = {
    name: '九阳股份', pct: 106.51, topic: '大消费', code: '002242',
    rank20: 2, days: 20, isYizi: false, suspended: false
  };

  function ctx(over) {
    return Object.assign({
      ready: true,
      leader: { name: '新华传媒', pct: 159.51, topic: 'AI应用', code: '600825', rank: 1, isYizi: false },
      leaderSuspended: true,
      leaderShare: null,
      siblingDragons: [],
      secondInfo: null,
      prevLeader: null,        // 两处都取不到 ⇒ 按可触发处理（闸门放行）
      buyPicks: [SECOND],      // [EBB-R20] 采集层选好的替补（≤2 只）
      buyTrail: [
        { name: '新华传媒', rank20: 1, topic: 'AI应用', pct: 159.51, picked: false, reason: '总龙一本人，正是被判定退潮的那只 ⇒ 不买' },
        { name: '九阳股份', rank20: 2, topic: '大消费', pct: 106.51, picked: true, reason: '主板、与总龙一不同题材 ⇒ 入选' }
      ]
    }, over || {});
  }

  it('★ 有替补 ⇒ 买点标语改口径，别名兼容字段 = 第一只替补（总龙N 标签与「20日涨幅」toggle 同源）', function() {
    const e = detectEbbDay(ctx(), null);
    expect(e.buyPicksOn).toBe(true);
    expect(e.buySecondOn).toBe(true);            // 兼容别名 = 第一只替补
    expect(e.buySecondName).toBe('九阳股份');
    expect(e.buySecondLabel).toBe('总龙二');      // totalDragonLabel(2)，§6 同一份实现
    expect(e.buySecondPctText).toBe('+107%');     // formatRangePct 取整（106.51 ⇒ +107%）
    expect(e.buySecondTopic).toBe('大消费');
    expect(e.buySecondCode).toBe('002242');
    expect(e.buyPickNames).toEqual(['九阳股份']);
    expect(e.buyHeadline).toContain(EBB_SECOND_BUY_TAG);
    expect(e.buyHeadline).toContain('1 只');
    // 五只去留留痕（判定可追溯）
    expect(e.buyTrailText).toContain('总龙一本人');
    expect(e.buyTrailText).toContain('九阳股份');
    expect(e.buyDetail).toContain('九阳股份');
    expect(e.buyDetail).toContain('总龙二');
    expect(e.buyDetail).toContain('五只去留');
    expect(e.buyDetail).toContain(EBB_NO_BUY_TAG);   // 其余入选票一律【退潮不买】
  });

  it('§10：20日前五没算出来 / 一只替补都选不出 ⇒ 标语如实改空仓口径（⛔ 不拿别的票顶替）', function() {
    const e = detectEbbDay(ctx({ buyPicks: [], buyTrail: [] }), null);
    expect(e.buySecondOn).toBe(false);
    expect(e.buySecondName).toBe('');
    expect(e.buyHeadline).toContain('空仓');
    expect(e.buySecondTrouble).toContain('选不出');
    // 退潮本身仍然成立（卖点侧照旧收紧），只是买点侧给不出替补
    expect(e.reason).toBe('suspend');
  });

  it('它今日停牌 / 竞价一字 ⇒ 照样列出来并如实标注（⛔ 不顺延到第五名之外）', function() {
    const s = detectEbbDay(ctx({ buyPicks: [Object.assign({}, SECOND, { suspended: true })] }), null);
    expect(s.buySecondOn).toBe(true);
    expect(s.buySecondTrouble).toContain('停牌');
    const y = detectEbbDay(ctx({ buyPicks: [Object.assign({}, SECOND, { isYizi: true })] }), null);
    expect(y.buySecondOn).toBe(true);
    expect(y.buySecondTrouble).toContain('一字');
  });
});

// ── ★ [EBB-R20 2026-10-20 用户口径] 首次 / 二次确认 / 无第三次（近 10 个交易日的退潮事件计数）──
//   用户原话：「判断是不是首日要看它最近10天的表现，如果十天内出现首日退潮，那今天就不能算是
//   首日了，而是确认主线退潮……注意没有第三次了，退潮后基本不看了这个题材了。」
//   ⚠️ 本 describe 经 detectEbbDay 的第 3 参（ebbHistory）钉 _ebbPhaseOf 的行为（§6 不直接测私有函数）。
describe('tvrb · [EBB-R20] 首次 / 二次确认 / 无第三次（退潮事件计数）', function() {
  function ctx(over) {
    return Object.assign({
      ready: true,
      leader: { name: '新华传媒', pct: 159.51, topic: 'AI应用', code: '600825', rank: 1, isYizi: false },
      leaderSuspended: true,
      leaderShare: null,
      siblingDragons: [],
      secondInfo: null,
      prevLeader: null,
      buyPicks: [],
      buyTrail: []
    }, over || {});
  }
  /** 一条 tvrb_ebb_days 历史行（date / prevDate 由组合式链好 —— 与 useTopicVolRatioBoard 注入的形状一致） */
  function h(date, prevDate, over) {
    return Object.assign({
      date: date, prevDate: prevDate,
      leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true
    }, over || {});
  }

  it('§10：ebbHistory 缺省 / 空 ⇒ 计 0 次 ⇒ 首次退潮（与「取不到就按可触发处理」同一拍板）', function() {
    const e = detectEbbDay(ctx(), null, null);
    expect(e).not.toBe(null);
    expect(e.phase).toBe('first');
    expect(e.phaseCount).toBe(0);
    expect(e.phaseTitle).toBe('主线AI应用首次退潮');   // 用户原话示例的格式
    expect(e.firstDay).toBe(true);
    const e2 = detectEbbDay(ctx(), null, []);
    expect(e2.phaseTitle).toBe('主线AI应用首次退潮');
  });

  it('★ 近 10 天里有 1 次同题材退潮事件 ⇒ 二次确认退潮（用户原话示例：AI应用二次确认退潮）', function() {
    const hist = [h('2026-10-13', '2026-10-12')];      // 10-13 首次退潮落库
    const e = detectEbbDay(ctx(), null, hist);
    expect(e).not.toBe(null);
    expect(e.phase).toBe('second');
    expect(e.phaseCount).toBe(1);
    expect(e.phaseTitle).toBe('AI应用二次确认退潮');
    expect(e.firstDay).toBe(false);
    expect(e.phaseNote).toContain('2026-10-13');       // 最近一次事件的日期如实写出
  });

  it('★ 近 10 天里已有 2 次事件 ⇒ 没有第三次 ⇒ 返回 null（按平常日子选股）', function() {
    const hist = [h('2026-10-08', '2026-10-07'), h('2026-10-13', '2026-10-12')];
    expect(detectEbbDay(ctx(), null, hist)).toBe(null);
  });

  it('★ 【事件】≠【天数】：连续多日退潮只算一次（次日的前一交易日也有同题材记录 ⇒ 延续不计数）', function() {
    const hist = [
      h('2026-10-13', '2026-10-12'),   // 事件起点
      h('2026-10-14', '2026-10-13'),   // 前一交易日也在退潮 ⇒ 延续
      h('2026-10-15', '2026-10-14')    // 同上
    ];
    const e = detectEbbDay(ctx(), null, hist);
    expect(e).not.toBe(null);
    expect(e.phaseCount).toBe(1);
    expect(e.phase).toBe('second');
  });

  it('★ 只认【同题材】：别的题材的退潮不计入本题材（ebb=false 的行同样不计）', function() {
    const hist = [
      h('2026-10-13', '2026-10-12', { leaderTopic: '新能源汽车', leaderStock: '别的龙' }),
      h('2026-10-15', '2026-10-14', { ebb: false })
    ];
    const e = detectEbbDay(ctx(), null, hist);
    expect(e.phaseCount).toBe(0);
    expect(e.phaseTitle).toBe('主线AI应用首次退潮');
  });

  it('★ 题材取不到时退回按【同一只总龙】认（⛔ 不乱认亲）', function() {
    const noTopicCtx = ctx({
      leader: { name: '新华传媒', pct: 159.51, topic: '', code: '600825', rank: 1, isYizi: false }
    });
    // 按总龙名认到了 ⇒ 二次确认
    const e = detectEbbDay(noTopicCtx, null, [h('2026-10-13', '2026-10-12')]);
    expect(e.phaseCount).toBe(1);
    expect(e.phase).toBe('second');
    // 昨天退潮的是【别的票】⇒ 认不到 ⇒ 首次
    const e2 = detectEbbDay(noTopicCtx, null, [
      h('2026-10-13', '2026-10-12', { leaderStock: '别的龙' })
    ]);
    expect(e2.phaseCount).toBe(0);
    expect(e2.phaseTitle).toBe('主线总龙题材首次退潮');
  });
});

// ── ★ [EBB-R20] 退潮替补【两只】块（10-20 真实例子：九阳股份 + 澳弘电子）───────────────────
describe('tvrb · [EBB-R20] 退潮替补 · 两只替补块（经 buildTopicVolRatioPlan）', function() {
  const names = ['甲一', '甲二', '甲三', '甲四', '甲五', '甲六', '甲七', '甲八', '甲九', '甲十'];
  const topics = [block('AI应用', 1, names.map(function(n, i) {
    return m(n, { aucVolRatio: 60, aucShare: 6, code: '6000' + (i < 9 ? '0' + (i + 1) : (i + 1)) });
  }))];
  const dm = dragonMap(names.map(function(n, i) { return [n, i + 1]; }));

  const PICKS = [
    { name: '九阳股份', pct: 106.51, topic: '大消费', code: '002242', rank20: 2, days: 20, isYizi: false, suspended: false },
    { name: '澳弘电子', pct: 90.73, topic: '电子/通信/算力', code: '605733', rank20: 4, days: 20, isYizi: false, suspended: false }
  ];
  const EBB_CTX2 = {
    ready: true,
    leader: { name: '甲一', pct: 159.51, topic: 'AI应用', code: '600001', rank: 1, isYizi: false },
    leaderSuspended: true,
    leaderShare: null,
    siblingDragons: [],
    secondInfo: null,
    prevLeader: null,
    buyPicks: PICKS,
    buyTrail: [
      { name: '甲一', rank20: 1, topic: 'AI应用', pct: 159.51, picked: false, reason: '总龙一本人，正是被判定退潮的那只 ⇒ 不买' },
      { name: '九阳股份', rank20: 2, topic: '大消费', pct: 106.51, picked: true, reason: '主板、与总龙一不同题材 ⇒ 入选' },
      { name: '澳弘电子', rank20: 4, topic: '电子/通信/算力', pct: 90.73, picked: true, reason: '主板、与总龙一不同题材 ⇒ 入选' }
    ]
  };

  it('★ 两只替补都渲染【退潮替补买】，总龙N 标签与容器标语写明「只有这 2 只」', function() {
    const p = buildTopicVolRatioPlan(topics, dm, { ebbCtx: EBB_CTX2 });
    expect(p.ebbBuy).not.toBe(null);
    expect(p.ebbBuy.picks.length).toBe(2);
    p.ebbBuy.picks.forEach(function(x) {
      expect(x.buyActionTag).toBe(EBB_SECOND_BUY_TAG);
      expect(x.buyActionTone).toBe(EBB_SECOND_BUY_TONE);
      expect(x.holdTag).toBe('');
      expect(x.position).toBe('');
    });
    // 排名顺序 = 采集层给定的顺序（20日涨幅降序）+ 总龙N 标签（§6 与「20日涨幅」toggle 同源）
    expect(p.ebbBuy.picks[0].name).toBe('九阳股份');
    expect(p.ebbBuy.picks[0].dragonLabel).toBe('总龙二');
    expect(p.ebbBuy.picks[1].name).toBe('澳弘电子');
    expect(p.ebbBuy.picks[1].dragonLabel).toBe('总龙四');
    expect(p.ebb.buyHeadline).toContain('2 只');
    expect(p.ebb.buyOnlyLabelText).toContain('2 只');
    expect(p.ebb.buyPickNames).toEqual(['九阳股份', '澳弘电子']);
    // 两只都进买点名单（卖点侧放行的尺子）
    expect(p.buyNames.has('九阳股份')).toBe(true);
    expect(p.buyNames.has('澳弘电子')).toBe(true);
  });

  // ★★ [R20-926 2026-10-24 用户口径] 买点侧【20日涨幅通道】的入选票，说明区要写出
  //   「9:26 那一刻的涨幅 + 第几名」，而且**只列事实、不解释**（用户原话「你不要解释，
  //   在上面说明时间他们的涨幅是多少排名第几就行了」）。
  it('★ 9:26 口径：给 range20Auc ⇒ 说明区并列两个口径的涨幅 + 名次；不给 / 判不出 ⇒ 一个字都不写', function() {
    const ctxAuc = Object.assign({}, EBB_CTX2, {
      top5: [
        { name: '九阳股份', pct: 106.51, rank20: 2, topic: '大消费', code: '002242' },
        { name: '澳弘电子', pct: 90.73, rank20: 4, topic: '电子/通信/算力', code: '605733' }
      ],
      newDragonPool: []
    });
    const auc = new Map([
      ['九阳股份', { pct: 88.20, days: 20, rank: 2 }],
      ['澳弘电子', { pct: 77.10, days: 20, rank: 4 }]
    ]);
    const p = buildTopicVolRatioPlan(topics, dm, { ebbCtx: ctxAuc, range20Auc: auc });
    const txt = p.notes.join('\n');
    expect(txt).toContain('买点侧【20日涨幅通道】');
    expect(txt).toContain('〔9:26 竞价口径〕九阳股份 +88.20% 第 2 名；澳弘电子 +77.10% 第 4 名');
    expect(txt).toContain('〔收盘口径〕九阳股份 +106.51% 第 2 名；澳弘电子 +90.73% 第 4 名');

    // §11：没注入 range20Auc ⇒ 零噪声（行为与加这条之前逐字相同）
    expect(buildTopicVolRatioPlan(topics, dm, { ebbCtx: EBB_CTX2 }).notes.join('\n'))
      .not.toContain('20日涨幅通道');
    // §10：注入的 9:26 口径里没有这两只票 ⇒ ⛔ 不猜名次、不拿收盘口径冒充
    const other = new Map([['别的票', { pct: 1, days: 20, rank: 1 }]]);
    expect(buildTopicVolRatioPlan(topics, dm, { ebbCtx: ctxAuc, range20Auc: other }).notes.join('\n'))
      .not.toContain('20日涨幅通道');
  });

  it('★ 行内说明 / notes：20日涨幅名次 + 常规买点信号 + 五只去留 + 客观数据 一枚不丢', function() {
    const p = buildTopicVolRatioPlan(topics, dm, { ebbCtx: EBB_CTX2 });
    const note = p.ebbBuy.picks[1].actionNote;
    expect(note).toContain('主线AI应用首次退潮');
    expect(note).toContain('20日涨幅全市场排名第 4');
    expect(note).toContain('澳弘电子');
    expect(note).toContain(EBB_NO_BUY_TAG);
    const notes = p.ebbBuy.notes.join('\n');
    expect(notes).toContain('五只去留');
    expect(notes).toContain('总龙一本人');
    expect(notes).toContain('非主板');
    expect(notes).toContain('20日涨幅');
  });

  it('§10 替补混进停牌 / 一字 ⇒ 照样列出并如实标注（⛔ 不顺延第五名之外 —— 用户「只选两只」）', function() {
    const p = buildTopicVolRatioPlan(topics, dm, {
      ebbCtx: Object.assign({}, EBB_CTX2, {
        buyPicks: [
          Object.assign({}, PICKS[0], { suspended: true }),
          Object.assign({}, PICKS[1], { isYizi: true })
        ]
      })
    });
    expect(p.ebbBuy).not.toBe(null);
    expect(p.ebbBuy.picks.length).toBe(2);
    expect(p.ebb.buySecondTrouble).toContain('停牌');
    expect(p.ebb.buySecondTrouble).toContain('一字');
    const notes = p.ebbBuy.notes.join('\n');
    expect(notes).toContain('停牌');
    expect(notes).toContain('竞价一字');
  });
});

// ── ★ [EBB-R20b 2026-10-20 用户口径] 二次确认退潮 ⇒ 先常规选股（排除退潮题材），兜底才替补 ──────
//   用户原话：「二次确认退潮的时候，应该先看常规选股，就是按题材平均量比选股（注意是新题材，
//   不是退潮那个题材，即使是退潮时这个题材还符合常规选股，但是毕竟它退潮了，所以不选这个题材），
//   如果符合平均量比的新题材……就按照常规选股就行了。如果排名前二的新题材都没有符合条件，
//   兜底就是选总市场的排名前面的龙，所以才回到20日涨幅选股法。如果常规选股题材量比符合，
//   从常规中选出股票，说明文字那里该加一句，主线AI应用二次确认退潮，作为补涨题材选出的股票。」
describe('tvrb · [EBB-R20b] 二次确认退潮 ⇒ 先常规选股（排除退潮题材），兜底才替补', function() {
  // 题材排名（数组顺序 = 平均量比降序）：AI应用（退潮题材）→ 商业航天（合格新题材）→ 电力（数量不足）
  function mkTopics() {
    return [
      block('AI应用', 1, ['甲一', '甲二', '甲三', '甲四', '甲五', '甲六'].map(function(n, i) {
        return m(n, { aucVolRatio: 60, aucShare: 6, code: '6000' + (i < 9 ? '0' + (i + 1) : (i + 1)) });
      })),
      block('商业航天', 2, ['海一', '海二', '海三', '海四', '海五'].map(function(n, i) {
        return m(n, { aucVolRatio: 50, aucShare: 6, code: '6010' + (i + 1) });
      })),
      block('电力', 3, ['电一', '电二', '电三'].map(function(n, i) {
        return m(n, { aucVolRatio: 40, aucShare: 6, code: '6003' + (i + 1) });
      }))
    ];
  }
  const dm = dragonMap([['甲一', 1], ['甲二', 2], ['海一', 1]]);

  function ebbCtx(over) {
    return Object.assign({
      ready: true,
      leader: { name: '新华传媒', pct: 159.51, topic: 'AI应用', code: '600825', rank: 1, isYizi: false },
      leaderSuspended: false,
      leaderShare: 2.5,            // ＜ 龙头门槛 3.5% ⇒ 判据②（占比不达标）
      siblingDragons: [],
      secondInfo: null,
      prevLeader: null,
      buyPicks: [],
      buyTrail: []
    }, over || {});
  }
  /** 近 10 天里已有一次 AI应用 退潮事件（10-13）⇒ 今天 = 二次确认 */
  const HIST = [{ date: '2026-10-13', prevDate: '2026-10-12', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true }];

  it('★ 二次确认 + 有合格新题材 ⇒ 常规选股照常（退潮题材剔除顺延）、行内说明加注、⛔ 不灰化不退潮不买', function() {
    const p = buildTopicVolRatioPlan(mkTopics(), dm, { ebbCtx: ebbCtx(), ebbHistory: HIST });
    expect(p.ebb).not.toBe(null);
    expect(p.ebb.phase).toBe('second');
    // 退潮题材被剔除：blocks 里没有 AI应用，商业航天顶上
    expect(p.blocks.map(function(b) { return b.topic; })).not.toContain('AI应用');
    expect(p.blocks.map(function(b) { return b.topic; })).toContain('商业航天');
    // 常规标签照旧（占比 6% 达标 ⇒ 竞价买），⛔ 不是【退潮不买】
    const pick = p.blocks[0].picks[0];
    expect(pick.name).toBe('海一');
    expect(pick.buyActionTag).toBe(BUY_NOW_TAG);
    expect(pick.buyActionTag).not.toBe(EBB_NO_BUY_TAG);
    // 行内说明加注（用户原话句式）
    expect(pick.actionNote).toContain('主线AI应用二次确认退潮，作为补涨题材选出的股票');
    // ★ [EBB-WHY 2026-10-22] 判定依据事实句（与卖点侧横幅同款）：买点侧必须写清「为什么退潮、怎么判定」
    expect(pick.actionNote).toContain('判定依据：市场总龙【');
    expect(pick.actionNote).toContain('⇒ 判定为【AI应用二次确认退潮】');
    expect(pick.actionNote).toContain('（题材退潮：总龙停牌 / 占比不符 ⇒ 整个题材的股票预期走势差）');
    // 替补兜底不启用
    expect(p.ebbBuy).toBe(null);
    expect(p.buy.ebbSecond).toBe(null);
    // ★ [EBB-R20c] 买点侧顶部的【节点说明】横幅（文案全在 Logic 层）
    expect(p.ebbNodeNote).not.toBe(null);
    expect(p.ebbNodeNote.headline).toContain('退潮节点');
    expect(p.ebbNodeNote.headline).toContain('AI应用');
    // ★ [EBB-WHY 2026-10-22] 节点横幅句首同样带判定依据事实句
    expect(p.ebbNodeNote.detail).toContain('判定依据：市场总龙【');
    expect(p.ebbNodeNote.detail).toContain('补涨题材');
    expect(p.ebbNodeNote.detail).toContain('轮动行情');
    expect(p.ebbNodeNote.detail).toContain('常规选股规则');
    // 不灰化（常规第一题材量比 50 ≥ 25 ⇒ cashAlert 走常规判据不提示）
    expect(p.cashAlert.show).toBe(false);
    // 剔除原因如实写进 notes
    expect(p.notes.join('\n')).toContain('不参与买点选股');
    expect(p.notes.join('\n')).toContain('二次确认退潮');
  });

  it('★ 二次确认 + 排名前二的新题材都不符合条件（一个都选不出）⇒ 兜底替补（退潮口径接管）', function() {
    const picks2 = [
      { name: '九阳股份', pct: 106.51, topic: '大消费', code: '002242', rank20: 2, days: 20, isYizi: false, suspended: false },
      { name: '澳弘电子', pct: 93.07, topic: '电子/通信/算力', code: '605733', rank20: 3, days: 20, isYizi: false, suspended: false }
    ];
    // 只有退潮题材合格 + 一个数量不足的题材 ⇒ 排除后常规选不出 ⇒ 兜底
    const topics2 = [
      block('AI应用', 1, ['甲一', '甲二', '甲三', '甲四', '甲五', '甲六'].map(function(n, i) {
        return m(n, { aucVolRatio: 60, aucShare: 6, code: '6000' + (i < 9 ? '0' + (i + 1) : (i + 1)) });
      })),
      block('电力', 2, ['电一', '电二', '电三'].map(function(n, i) {
        return m(n, { aucVolRatio: 40, aucShare: 6, code: '6003' + (i + 1) });
      }))
    ];
    const p = buildTopicVolRatioPlan(topics2, dm, {
      ebbCtx: ebbCtx({ buyPicks: picks2, buyTrail: [] }),
      ebbHistory: HIST
    });
    expect(p.blocks.length).toBe(0);
    expect(p.ebbBuy).not.toBe(null);
    expect(p.ebbBuy.picks.length).toBe(2);
    expect(p.ebbBuy.picks.every(function(x) { return x.buyActionTag === EBB_SECOND_BUY_TAG; })).toBe(true);
    // 退潮口径接管 cashAlert（灰化 + 替补标语）
    expect(p.cashAlert.show).toBe(true);
    expect(p.cashAlert.headline).toContain('二次确认退潮');
  });

  it('★ 首次退潮不走常规选股（同 ctx 无历史）⇒ 全部【退潮不买】+ 替补照旧（旧口径一行不变）', function() {
    const picks1 = [
      { name: '九阳股份', pct: 106.51, topic: '大消费', code: '002242', rank20: 2, days: 20, isYizi: false, suspended: false }
    ];
    const p = buildTopicVolRatioPlan(mkTopics(), dm, {
      ebbCtx: ebbCtx({ buyPicks: picks1, buyTrail: [] })
    });
    expect(p.ebb.phase).toBe('first');
    // 首次退潮：退潮题材【不剔除】（旧口径）⇒ blocks 含 AI应用，全部退潮不买
    expect(p.blocks.map(function(b) { return b.topic; })).toContain('AI应用');
    p.blocks.forEach(function(b) {
      b.picks.forEach(function(x) { expect(x.buyActionTag).toBe(EBB_NO_BUY_TAG); });
    });
    expect(p.ebbBuy).not.toBe(null);
    expect(p.ebbBuy.picks[0].name).toBe('九阳股份');
  });

  it('★ 卖点侧：二次确认常规选出 + 昨天买过今天又进买点 ⇒ 保持持有（放行）；退潮题材票照旧竞价卖', function() {
    const sellRows = [{
      name: '海一', topic: '商业航天', pct: 30, code: '60101',
      aucPct: 3, volRatioDir: '', volRatioTimes: null, aucShare: 6, inTodayList: true
    }];
    const p = buildTopicVolRatioPlan(mkTopics(), dm, { sellRows: sellRows, ebbCtx: ebbCtx(), ebbHistory: HIST });
    let found = null;
    p.sell.forEach(function(g) { (g.items || []).forEach(function(x) { if (x.name === '海一') found = x; }); });
    expect(found).not.toBe(null);
    expect(found.sellActionTag).toBe(HOLD_TAG);       // 今天又进买点 ⇒ 持有（放行，⛔ 不改竞价卖）

    const sellRows2 = [{
      name: '甲一', topic: 'AI应用', pct: 30, code: '600001',
      aucPct: 3, volRatioDir: '', volRatioTimes: null, aucShare: 6, inTodayList: true
    }];
    const p2 = buildTopicVolRatioPlan(mkTopics(), dm, { sellRows: sellRows2, ebbCtx: ebbCtx(), ebbHistory: HIST });
    let found2 = null;
    p2.sell.forEach(function(g) { (g.items || []).forEach(function(x) { if (x.name === '甲一') found2 = x; }); });
    expect(found2).not.toBe(null);
    expect(found2.sellActionTag).toBe(SELL_OUT_TAG);  // 退潮题材、非今日买点 ⇒ 一律竞价卖（收紧不变）
  });

  it('规则面板：二十/二十一条必须写清「二次确认先常规选股 + 兜底才替补 + 补涨题材加注」', function() {
    const all = buildTvrbRulesLines().join('\n');
    expect(all).toContain('先按常规选股');
    expect(all).toContain('作为补涨题材选出的股票');
    expect(all).toContain('兜底');
    expect(all).toContain('排除退潮题材本身');
    // ★ [EBB-R20c] 节点概念（退潮节点 / 补涨题材 / 轮动行情）也要写进规则面板
    expect(all).toContain('退潮节点');
    expect(all).toContain('轮动行情');
    expect(all).toContain('节点说明横幅');
  });

  it('★ [EBB-R20c] 节点说明横幅只在「二次确认 ∧ 常规选出」时出现：首次退潮 / 二次兜底 / 非退潮日 ⇒ null', function() {
    // 首次退潮（同一 ctx、无历史）⇒ null（卖点横幅 + 灰化已把状态说满，不再叠一条）
    const p1 = buildTopicVolRatioPlan(mkTopics(), dm, {
      ebbCtx: ebbCtx({ buyPicks: [{ name: '九阳股份', pct: 106.51, topic: '大消费', code: '002242', rank20: 2, days: 20, isYizi: false, suspended: false }], buyTrail: [] })
    });
    expect(p1.ebb.phase).toBe('first');
    expect(p1.ebbNodeNote).toBe(null);
    // 二次确认 + 常规选不出（兜底替补）⇒ null
    const topics2 = [
      block('AI应用', 1, ['甲一', '甲二', '甲三', '甲四', '甲五', '甲六'].map(function(n, i) {
        return m(n, { aucVolRatio: 60, aucShare: 6, code: '6000' + (i < 9 ? '0' + (i + 1) : (i + 1)) });
      })),
      block('电力', 2, ['电一', '电二', '电三'].map(function(n, i) {
        return m(n, { aucVolRatio: 40, aucShare: 6, code: '6003' + (i + 1) });
      }))
    ];
    const picks2 = [
      { name: '九阳股份', pct: 106.51, topic: '大消费', code: '002242', rank20: 2, days: 20, isYizi: false, suspended: false },
      { name: '澳弘电子', pct: 93.07, topic: '电子/通信/算力', code: '605733', rank20: 3, days: 20, isYizi: false, suspended: false }
    ];
    const p2 = buildTopicVolRatioPlan(topics2, dm, {
      ebbCtx: ebbCtx({ buyPicks: picks2, buyTrail: [] }),
      ebbHistory: HIST
    });
    expect(p2.blocks.length).toBe(0);
    expect(p2.ebbBuy).not.toBe(null);
    expect(p2.ebbNodeNote).toBe(null);
    // 非退潮日 ⇒ null（绝不能拿出一个「猜的」节点说明，§10）
    const p0 = buildTopicVolRatioPlan(mkTopics(), dm, {});
    expect(p0.ebb).toBe(null);
    expect(p0.ebbNodeNote).toBe(null);
  });
});

// ── ★ [DIVERGE 2026-10-20 用户口径] 市场总龙一首次分歧 ⇒ 分歧买点（下杀买 + 高标跟随 ≤2 只）────
//   用户原话：「市场总龙一，第一次出现分歧的时候，是买点……标签应该是下杀买。也就是题材量比
//   买点侧只有市场总龙一，还有其它不同题材的两只高标股票（20日涨幅前五的），同题材的不要……最多三只。」
describe('tvrb · [DIVERGE] 总龙首次分歧 ⇒ 分歧买点', function() {
  // 复用 EBB-R20b 的夹具形状：AI应用（退潮题材之外的场景里是普通题材）+ 商业航天 + 电力
  function mkTopics() {
    return [
      block('AI应用', 1, ['甲一', '甲二', '甲三', '甲四', '甲五', '甲六'].map(function(n, i) {
        return m(n, { aucVolRatio: 60, aucShare: 6, code: '6000' + (i < 9 ? '0' + (i + 1) : (i + 1)) });
      })),
      block('商业航天', 2, ['海一', '海二', '海三', '海四', '海五'].map(function(n, i) {
        return m(n, { aucVolRatio: 50, aucShare: 6, code: '6010' + (i + 1) });
      })),
      block('电力', 3, ['电一', '电二', '电三'].map(function(n, i) {
        return m(n, { aucVolRatio: 40, aucShare: 6, code: '6003' + (i + 1) });
      }))
    ];
  }
  const dm = dragonMap([['甲一', 1], ['甲二', 2], ['海一', 1]]);
  // 复刻用户 10-19 实例的 top5 结构：总龙三同题材淘汰、总龙五非主板淘汰
  const LD = {
    todayFirst: true,
    firstBoardYmd: '2026-09-21',
    firstDivergenceYmd: '2026-10-19',
    aucPctText: '-1.06%',
    leaderName: '甲一',
    leaderCode: '600001',
    leaderPct: 210.98,
    leaderPctText: '+210.98%',
    leaderTopic: 'AI应用',
    top5: [
      { name: '甲一', code: '600001', topic: 'AI应用', rank20: 1, pct: 210.98 },
      { name: '海一', code: '601001', topic: '商业航天', rank20: 2, pct: 117.38 },
      { name: '甲三', code: '600003', topic: 'AI应用', rank20: 3, pct: 116.68 },
      { name: '电一', code: '600301', topic: '电力', rank20: 4, pct: 91.89 },
      { name: '莱美药业', code: '300006', topic: '医药', rank20: 5, pct: 79.10 }
    ]
  };

  it('★ 分歧日：分歧买点块 = 总龙一【下杀买】+ 不同题材主板高标 ≤2 只【高标跟随买】', function() {
    const p = buildTopicVolRatioPlan(mkTopics(), dm, { leaderDiverge: LD });
    expect(p.ebb).toBe(null);
    expect(p.divergeBuy).not.toBe(null);
    expect(p.divergeBuy.ruleNo).toBe(DIVERGE_RULE_NO);
    const picks = p.divergeBuy.picks;
    expect(picks.length).toBe(3);
    expect(picks[0].name).toBe('甲一');
    expect(picks[0].buyActionTag).toBe(DIVERGE_DIP_TAG);           // 下杀买（用户原话）
    expect(picks.map(function(x) { return x.name; })).toContain('海一');
    expect(picks.map(function(x) { return x.name; })).toContain('电一');
    picks.slice(1).forEach(function(x) {
      expect(x.buyActionTag).toBe(DIVERGE_FOLLOW_TAG);             // 高标跟随买
    });
    // 同题材 / 非主板被排除
    expect(picks.map(function(x) { return x.name; })).not.toContain('甲三');
    expect(picks.map(function(x) { return x.name; })).not.toContain('莱美药业');
    // 五只去留留痕
    expect(p.divergeBuy.notes.join('\n')).toContain('同题材');
    expect(p.divergeBuy.notes.join('\n')).toContain('非主板');
  });

  it('★ 分歧日其余入选票【总龙分歧不买】+ 大字标语接管（灰化走 cashAlert.show 既有通道）', function() {
    const p = buildTopicVolRatioPlan(mkTopics(), dm, { leaderDiverge: LD });
    expect(p.cashAlert.show).toBe(true);
    expect(p.cashAlert.headline).toContain('首次分歧');
    expect(p.cashAlert.headline).toContain('甲一');
    p.blocks.forEach(function(b) {
      b.picks.forEach(function(x) {
        expect(x.buyActionTag).toBe(DIVERGE_NO_BUY_TAG);
        expect(x.holdTag).toBe('');
        expect(x.position).toBe('');
      });
    });
    // notes 有分歧说明
    expect(p.notes.join('\n')).toContain('总龙首次分歧');
  });

  it('★ 优先级：退潮日接管（ebb ≠ null）⇒ 分歧规则让位（divergeBuy 恒 null）', function() {
    // ebbCtx 与 EBB-R20b describe 同款：占比 2.5% ＜ 龙头门槛 3.5% ⇒ 判据②命中 ⇒ 首次退潮
    const ebbCtx = function() {
      return {
        ready: true,
        leader: { name: '甲一', pct: 210.98, topic: 'AI应用', code: '600001', rank: 1, isYizi: false },
        leaderSuspended: false,
        leaderShare: 2.5,
        siblingDragons: [],
        secondInfo: null,
        prevLeader: null,
        buyPicks: [],
        buyTrail: []
      };
    };
    const p = buildTopicVolRatioPlan(mkTopics(), dm, { leaderDiverge: LD, ebbCtx: ebbCtx() });
    expect(p.ebb).not.toBe(null);
    expect(p.divergeBuy).toBe(null);
    p.blocks.forEach(function(b) {
      b.picks.forEach(function(x) { expect(x.buyActionTag).toBe(EBB_NO_BUY_TAG); });
    });
  });

  it('★ 非首次分歧日（todayFirst=false / ld 缺省）⇒ 零行为（§11 缺省不变）', function() {
    const notFirst = buildTopicVolRatioPlan(mkTopics(), dm, {
      leaderDiverge: Object.assign({}, LD, { todayFirst: false })
    });
    expect(notFirst.divergeBuy).toBe(null);
    expect(notFirst.cashAlert.show).toBe(false);
    const none = buildTopicVolRatioPlan(mkTopics(), dm, {});
    expect(none.divergeBuy).toBe(null);
  });

  it('规则面板：第二十五条必须写清 首板 / 首次分歧 / 分歧转一致 / 下杀买 + 高标跟随 / 优先级', function() {
    const all = buildTvrbRulesLines().join('\n');
    expect(all).toContain('首板');
    expect(all).toContain('首次分歧');
    expect(all).toContain('分歧转一致');
    expect(all).toContain('下杀买');
    expect(all).toContain('高标跟随买');
    expect(all).toContain('总龙分歧不买');
    expect(all).toContain('退潮（第二十/二十一条）> 总龙首次分歧');
  });
});

describe('tvrb · 买点侧替补那一行接进 buildTopicVolRatioPlan', function() {
  // ⚠️ 刻意把【家电】放在第 3 位：本看板只取排名最靠前的 2 个题材（TVRB_TOPIC_LIMIT）⇒
  //    家电【不会成为常规入选块】，九阳股份也就【不可能靠常规通路】进 buyNames。
  //    这样「九阳股份在 buyNames 里」这条断言才真正证明【是替补接线放进去的】，而不是被常规选股顺带带入。
  const names = ['甲一', '甲二', '甲三', '甲四', '甲五', '甲六', '甲七', '甲八', '甲九', '甲十'];
  const bNames = ['乙一', '乙二', '乙三', '乙四', '乙五', '乙六', '乙七', '乙八', '乙九', '乙十'];
  const jdNames = ['九阳股份', '家电乙', '家电丙', '家电丁', '家电戊'];
  const topics = [
    block('AI应用', 1, names.map(function(n, i) {
      return m(n, { aucVolRatio: 60, aucShare: 6, code: '6000' + (i < 9 ? '0' + (i + 1) : (i + 1)) });
    })),
    block('电力新能源', 2, bNames.map(function(n, i) {
      return m(n, { aucVolRatio: 50, aucShare: 6, code: '6001' + (i < 9 ? '0' + (i + 1) : (i + 1)) });
    })),
    block('家电', 3, jdNames.map(function(n, i) {
      return m(n, { aucVolRatio: 30, aucShare: 3, code: '00224' + i });
    }))
  ];
  const dm = dragonMap(names.map(function(n, i) { return [n, i + 1]; }));
  bNames.forEach(function(n, i) { dm.set(n, { rank: i + 1, topic: '电力新能源', groupSize: 10, pct: 40 }); });
  dm.set('九阳股份', { rank: 2, topic: '家电', groupSize: 5, pct: 86 });

  const EBB_CTX2 = {
    ready: true,
    leader: { name: '甲一', pct: 159.51, topic: 'AI应用', code: '600001', rank: 1, isYizi: false },
    leaderSuspended: true,
    leaderShare: null,
    siblingDragons: [],
    secondInfo: null,
    prevLeader: null,
    buyPicks: [{
      name: '九阳股份', pct: 86, topic: '家电', code: '002242',
      rank20: 2, days: 20, isYizi: false, suspended: false
    }],
    buyTrail: []
  };

  it('★ 产出 out.ebbBuy：替补票 + 专属标签 + 槽位同步 + 进买点名单', function() {
    const p = buildTopicVolRatioPlan(topics, dm, { ebbCtx: EBB_CTX2 });
    expect(p.ebb).not.toBe(null);
    expect(p.ebbBuy).not.toBe(null);
    expect(p.ebbBuy.isEbbSecond).toBe(true);
    expect(p.ebbBuy.picks.length).toBe(1);
    const pick = p.ebbBuy.picks[0];
    expect(pick.name).toBe('九阳股份');
    expect(pick.buyActionTag).toBe(EBB_SECOND_BUY_TAG);
    expect(pick.buyActionTone).toBe(EBB_SECOND_BUY_TONE);
    expect(pick.holdTag).toBe('');
    expect(pick.position).toBe('');
    expect(p.ebbBuy.ruleNo).toBe(EBB_SECOND_RULE_NO);
    // 槽位同步 ⇒ 四个装饰器（量比趋势 / 名次变化 / 封单额 / 停牌）经 buyBlocksFlat 遍历得到它
    expect(p.buy.ebbSecond).toBe(p.ebbBuy);
    // 买点名单 ⇒ 它若同时在卖点侧，卖点标【持有】而不是被要求清仓
    expect(p.buyNames.has('九阳股份')).toBe(true);
    // 用户拍板：常规题材块照旧列出来（灰化空仓视觉保留），只是不再有买点
    expect(p.blocks[0].picks.every(function(x) { return x.buyActionTag === EBB_NO_BUY_TAG; })).toBe(true);
    expect(p.blocks[0].picks.length).toBeGreaterThan(0);
  });

  it('★ 行内说明：写出它的常规买点信号（占比达标 ⇒ 竞价买）+ 20日涨幅名次，信息一枚不丢', function() {
    const p = buildTopicVolRatioPlan(topics, dm, { ebbCtx: EBB_CTX2 });
    const note = p.ebbBuy.picks[0].actionNote;
    expect(note).toContain('总龙二');
    expect(note).toContain('20日涨幅全市场排名第 2');
    expect(note).toContain(EBB_SECOND_BUY_TAG);
    expect(note).toContain(EBB_NO_BUY_TAG);
    expect(note).toContain('常规买点信号');
  });

  it('§10：算不出替补（20日前五未就绪）⇒ 没有这一行、没有槽位、也不进买点名单（⛔ 不拿别的票顶替）', function() {
    const p = buildTopicVolRatioPlan(topics, dm, {
      ebbCtx: Object.assign({}, EBB_CTX2, { buyPicks: [], buyTrail: [] })
    });
    expect(p.ebb).not.toBe(null);          // 退潮本身仍成立（卖点侧照旧收紧）
    expect(p.ebbBuy).toBe(null);
    expect(p.buy.ebbSecond).toBe(null);
    // 家电没进 blocks ⇒ 九阳股份本就【不可能】靠常规通路进名单 ⇒ 这一条挂掉只可能是接线出的错
    expect(p.buyNames.has('九阳股份')).toBe(false);
    // 全计划里【一枚】总龙二买的标签都不该出现
    const allTags = [];
    p.blocks.forEach(function(b) {
      (b.picks || []).forEach(function(x) { allTags.push(x.buyActionTag); });
    });
    expect(allTags).not.toContain(EBB_SECOND_BUY_TAG);
  });

  it('不是退潮日 / ebbCtx 未就绪 ⇒ 没有 ebbBuy（⛔ 不误给一只票）', function() {
    expect(buildTopicVolRatioPlan(topics, dm, {}).ebbBuy).toBe(null);
    expect(buildTopicVolRatioPlan(topics, dm, { ebbCtx: { ready: false, leader: null } }).ebbBuy).toBe(null);
  });

  it('★ 它同时在卖点侧（昨天买过）⇒ 卖点标签不被改写成【竞价卖】（今天又进买点 ⇒ 持有）', function() {
    const sellRows = [{
      name: '九阳股份', topic: '家电', pct: 30, code: '002242',
      aucPct: 3, volRatioDir: '', volRatioTimes: null, aucShare: 6, inTodayList: true
    }];
    const p = buildTopicVolRatioPlan(topics, dm, { sellRows: sellRows, ebbCtx: EBB_CTX2 });
    let found = null;
    p.sell.forEach(function(g) {
      (g.items || []).forEach(function(x) { if (x.name === '九阳股份') found = x; });
    });
    expect(found).not.toBe(null);
    // 放行 ⇒ 保持 buildSellPlan 自己的结论（今天又进买点 ⇒ 持有），⛔ 不是 SELL_OUT_TAG
    expect(found.sellActionTag).not.toBe(SELL_OUT_TAG);
    expect(found.sellActionTag).toBe(HOLD_TAG);
  });
});

// ── 第八轮 · 落库行 buildEbbDayRecord（次日判首日的输入）──────────────────────────────────
// 用户原话：「你应该把数据存起来啊，做一个表也行，不然很难判断出来，因为现在的逻辑是通过判断
//   没有竞价量等判断出来的，是缓存吧？你要完善这点」
describe('tvrb · 第八轮 · buildEbbDayRecord 落库行', function() {
  it('§10：事实未就绪 / 缺日期 ⇒ null（⛔ 绝不落一行猜的判定，明天会拿它判首日）', function() {
    expect(buildEbbDayRecord(null, null, '2026-10-13')).toBe(null);
    expect(buildEbbDayRecord(null, { ready: false, leader: null }, '2026-10-13')).toBe(null);
    expect(buildEbbDayRecord(null, { ready: true, leader: null }, '2026-10-13')).toBe(null);
    expect(buildEbbDayRecord(null, {
      ready: true, leader: { name: '甲一', pct: 1, topic: 'x', rank: 1 }
    }, '')).toBe(null);
  });

  it('★【不带首日闸门】：ebb = 停牌 or 占比不达标（这正是次日判首日的输入）', function() {
    const row = buildEbbDayRecord(null, {
      ready: true,
      leader: { name: '新华传媒', pct: 159.51, topic: 'AI应用', rank: 1 },
      leaderSuspended: true,
      leaderShare: null
    }, '2026-10-13');
    expect(row.date).toBe('2026-10-13');
    expect(row.leaderStock).toBe('新华传媒');
    expect(row.leaderTopic).toBe('AI应用');
    expect(row.suspended).toBe(true);
    expect(row.shareFail).toBe(false);
    expect(row.ebb).toBe(true);          // ⚠️ 即使 detectEbbDay 因首日闸门会返 null，这一行仍是 true
    expect(row.buySecond).toBe('');      // 没传 ebb ⇒ 不写买点侧那只
    expect(row.source).toBe('tvrb-board');
  });

  it('★ 买点侧那一只只在【今天确实算出退潮首日】时才写进去（留痕供复核）', function() {
    const ctx = {
      ready: true,
      leader: { name: '甲一', pct: 1, topic: 'x', rank: 1 },
      leaderSuspended: true,
      leaderShare: null
    };
    const off = buildEbbDayRecord(null, ctx, '2026-10-13');
    expect(off.ebb).toBe(true);
    expect(off.buySecond).toBe('');
    const on = buildEbbDayRecord({ buySecondName: '九阳股份', buySecondPct: 86 }, ctx, '2026-10-13');
    expect(on.buySecond).toBe('九阳股份');
    expect(on.buySecondPct).toBe(86);
  });

  it('占比不达标（非停牌）也算「处在坏状态」', function() {
    const row = buildEbbDayRecord(null, {
      ready: true,
      leader: { name: '甲一', pct: 1, topic: 'x', rank: 1 },
      leaderSuspended: false,
      leaderShare: 1.2
    }, '2026-10-13');
    expect(row.shareFail).toBe(true);
    expect(row.ebb).toBe(true);
  });

  it('§10：占比缺数据 / 停牌且无占比 ⇒ 不判不达标（ebb 仍可为 true，但 share_fail 必须是 false）', function() {
    const row = buildEbbDayRecord(null, {
      ready: true,
      leader: { name: '甲一', pct: 1, topic: 'x', rank: 1 },
      leaderSuspended: true,
      leaderShare: null
    }, '2026-10-13');
    expect(row.shareFail).toBe(false);
    expect(row.share).toBe(null);
    expect(row.ebb).toBe(true);
  });

  it('两条都不成立（没停牌 + 占比达标）⇒ ebb = false（次日读到它 ⇒ 今天是首日）', function() {
    const row = buildEbbDayRecord(null, {
      ready: true,
      leader: { name: '甲一', pct: 1, topic: 'x', rank: 1 },
      leaderSuspended: false,
      leaderShare: 9
    }, '2026-10-13');
    expect(row.ebb).toBe(false);
  });
});

describe('tvrb · 第八轮规则文案（首日限定 + 总龙二买）', function() {
  const all = buildTvrbRulesLines().join('\n');

  it('【只在首次 / 二次确认生效】必须写进规则（含取数来源与「只认同一只总龙」）', function() {
    expect(all).toContain('只在首次');
    expect(all).toContain('没有第三次');
    expect(all).toContain('tvrb_ebb_days');
    expect(all).toContain('推断');
    expect(all).toContain('同一只总龙');
  });

  it('第二十一条【退潮替补买】必须写进规则（20日涨幅口径 / 非主板与同题材排除 / 只选前两只）', function() {
    expect(all).toContain(EBB_SECOND_RULE_NO);
    expect(all).toContain(EBB_SECOND_BUY_TAG);
    expect(all).toContain('当日 20日涨幅');   // 与总龙的同一列（[EBB-R20] 改 20日口径）
    expect(all).toContain('非主板');         // 排除创业板 / 科创板 / 北交所
    expect(all).toContain('前两只');         // 用户口径「只选两只，后面不选了」
  });
});

// ── ★ [MANTRA 2026-10-14 第九轮用户口径] 用户要求「在那个提示文字板上加上一句口诀」──────
//   原话：「买在分歧，卖在一致。弱势切抱团，分歧切核心。今天是总市场龙一分歧，核心就是
//          总市场龙二。龙一分歧时，就切到龙二。」
//   ⛔ 用户的口诀必须逐字在规则面板里（他要的就是这几句），并且要和第二十一条【总龙二买】互相指得着。
describe('tvrb · 第九轮规则文案（口诀：分歧切龙二）', function() {
  const all = buildTvrbRulesLines().join('\n');

  it('口诀原话必须逐句写进规则（买在分歧 / 卖在一致 / 弱势切抱团 / 分歧切核心）', function() {
    expect(all).toContain('买在分歧，卖在一致');
    expect(all).toContain('弱势切抱团，分歧切核心');
  });

  it('「市场总龙一分歧 ⇒ 核心就是市场总龙二 / 龙一分歧就切到龙二」必须写进去，并指向第二十一条', function() {
    expect(all).toContain('总市场龙一分歧');
    expect(all).toContain('核心就是总市场龙二');
    expect(all).toContain('龙一分歧时，就切到龙二');
    expect(all).toContain(EBB_SECOND_RULE_NO);   // 口诀 ⇄ 第二十一条【总龙二买】互相指得着
  });
});

// ── ★★ [TVRB-926 2026-10-14 用户口径] 买点侧选股固定用【9:26 口径】的十日涨幅 ──────────────────
//   用户原话：「题材量比看板选股买点侧，为什么早上的，和收盘的不一样，我只想要早上 9 点 26 分的……
//             因为我对照历史日期的时候就对不上，比如今天我明明买了某只股票，过些时间我再翻开那个时期，
//             又成另外一只股票，非常不合理。」
//   根因 = 区间涨幅的 T 腿在 15:00 后被由竞价涨幅换成收盘涨幅 ⇒ 组内十日涨幅重排 ⇒ 龙一换人。
//   实测事故（2026-10-13）：可比题材组 7 个里【5 个】龙一换人。
describe('tvrb · ★ 买点侧选股用【9:26 口径】的十日涨幅（TVRB-926）', function() {
  // 5 只 ⇒ mid（取 1 只）。成员自带 pct = 收盘口径（甲最高）；9:26 口径里乙最高 ⇒ 龙一换人。
  const mk = function() {
    return block('AI应用', 1, [
      m('甲票', { pct: 50, code: '600001' }),
      m('乙票', { pct: 40, code: '600002' }),
      m('丙票', { pct: 30, code: '600003' }),
      m('丁票', { pct: 20, code: '600004' }),
      m('戊票', { pct: 10, code: '600005' })
    ]);
  };
  const p926 = new Map([
    ['甲票', { pct: 10 }], ['乙票', { pct: 45 }], ['丙票', { pct: 30 }],
    ['丁票', { pct: 20 }], ['戊票', { pct: 5 }]
  ]);

  it('rankDragonsWithPctMap：与 rankDragons 同一把尺子，只换「算龙位用的十日涨幅」', function() {
    const topics = [mk()];
    const closeDragon = rankDragonsWithPctMap(topics, null);      // 传 null ⇒ 等价 rankDragons
    const buyDragon = rankDragonsWithPctMap(topics, p926);
    expect(closeDragon.get('甲票').rank).toBe(1);                 // 收盘口径：甲龙一
    expect(closeDragon.get('乙票').rank).toBe(2);
    expect(buyDragon.get('乙票').rank).toBe(1);                   // 9:26 口径：乙龙一（换人）
    expect(buyDragon.get('甲票').rank).toBe(4);   // 9:26 口径下甲退到第 4（乙45 > 丙30 > 丁20 > 甲10）
    // ⭐ 只发主板龙标签这条闸门仍在（创业板 rank 恒 null）—— 与决策看板共用 computeDragonRankMap
    const withGrowth = block('AI应用', 1, [
      m('创业板票', { pct: 99, code: '300001' }),
      m('主板甲', { pct: 50, code: '600001' }),
      m('主板乙', { pct: 40, code: '600002' }),
      m('主板丙', { pct: 30, code: '600003' })
    ]);
    const dmGrowth = rankDragonsWithPctMap([withGrowth], new Map([['创业板票', { pct: 99 }]]));
    expect(dmGrowth.get('创业板票').rank).toBeNull();
    expect(dmGrowth.get('主板甲').rank).toBe(1);
  });

  it('★ 选股与行上十日涨幅【同口径】：选的是 9:26 的龙一，数值也是 9:26 那份', function() {
    const topics = [mk()];
    const closeDragon = rankDragonsWithPctMap(topics, null);
    const buyDragon = rankDragonsWithPctMap(topics, p926);
    const plan = buildTopicVolRatioPlan(topics, closeDragon, { buyDragonMap: buyDragon, pctMap: p926 });
    const b = plan.blocks[0];
    expect(b.picks.map(function(p) { return p.name; })).toEqual(['乙票']);
    expect(b.picks[0].dragonLabel).toBe('龙一');
    expect(b.picks[0].pct).toBe(45);
    expect(b.picks[0].pctText).toContain('45');
    // ⛔ 内部自洽：绝不让「龙一」的标签配着收盘口径的数值（40 是甲的收盘口径值，50 是甲的）
    expect(b.picks[0].pct).not.toBe(40);
  });

  it('缺省 buyDragonMap / pctMap ⇒ 逐字回到旧行为（§11 默认零行为变化）', function() {
    const topics = [mk()];
    const closeDragon = rankDragonsWithPctMap(topics, null);
    const plan = buildTopicVolRatioPlan(topics, closeDragon, {});
    expect(plan.blocks[0].picks.map(function(p) { return p.name; })).toEqual(['甲票']);
    expect(plan.blocks[0].picks[0].pct).toBe(50);
    // 空 Map 同样按缺省处理（不做「空集合 ⇒ 全员无龙位」那种悄悄改变选股的降级）
    const plan2 = buildTopicVolRatioPlan(topics, closeDragon, { buyDragonMap: new Map(), pctMap: new Map() });
    expect(plan2.blocks[0].picks.map(function(p) { return p.name; })).toEqual(['甲票']);
  });

  it('§10 某只票在 9:26 那份里没有值 ⇒ 退回成员自带 pct（⛔ 不补 0、不改名次来源）', function() {
    const topics = [mk()];
    const partial = new Map([['乙票', { pct: 45 }]]);          // 甲/丙/丁/戊 都没读到
    const dm2 = rankDragonsWithPctMap(topics, partial);
    const plan = buildTopicVolRatioPlan(topics, dm2, { buyDragonMap: dm2, pctMap: partial });
    expect(plan.blocks[0].picks.map(function(p) { return p.name; })).toEqual(['甲票']);
    expect(plan.blocks[0].picks[0].pct).toBe(50);               // 甲自己的值，不是 0
  });

  it('规则面板必须写明「买点侧选股用 9:26 口径」（§6 文案与口径同处一处）', function() {
    const all = buildTvrbRulesLines().join('\n');
    expect(all).toContain('二十三');
    expect(all).toContain('9:26');
    expect(all).toContain('买点侧选股');
  });
});

// ══════════════════════════════════════════════════════════════════════════════════════
// 第六轮 · 【连续停牌的票买不进】（2026-10-14 用户口径 · SUSPEND-NOBUY）
// ══════════════════════════════════════════════════════════════════════════════════════
// 用户原话：
//   「10月14日的新华传媒是停牌（非首日），不应该选进买点侧，因为停牌的股票根本不能买，也买不进。
//     昨日还可以入选因为是首日停牌。新华传媒如果今天复牌，有成交量，有占比等数据，选进去理所当然，
//     所以改变下规则，停牌首日可选入（已实现），次日还是停牌（没有竞价涨幅，竞价量，昨日成交量等），
//     就不要选进去了，相当于一字买不进，因为当天有 14 只，选 2 只，退到龙二，龙三，
//     买点侧的这个题材应该是今天早上的龙二，龙三（因为能买进）。」
// ⇒ 买点侧遇到【连续停牌】（第 2 天及以上）的龙位，与「竞价一字」走同一条【跳过并顺延】路径。
// ⛔ 只改「买点侧选谁」：题材只数（档位）照旧按全部成员算；退潮 / 总龙 / 卖点一律不看它（§11）。
// ⚠️ 本 describe 只钉【规则层对 buySkipNames 的响应】；「哪些票算连续停牌」在
//    decision-collect.test.js#nonFirstDaySuspendNames 里钉（那是数据层职责，§6）。
describe('tvrb · ★ 买点侧【连续停牌】占掉名额、不再补位（SUSPEND-OCCUPY）', function() {
  /** 14 只 ⇒ big 档 = 取 2 只（与用户举例「当天有 14 只，选 2 只」逐字对齐） */
  const mkBig = function() {
    const members = [];
    for (let i = 1; i <= 14; i++) {
      const n = (i < 10 ? '0' : '') + i;
      // ⚠️ [CAP-97 2026-11-13 晚间] 涨幅刻意为 89…76：本 describe 钉的是【连续停牌】语义，
      //   不能让十日涨幅撞上第三十四条的 97% 禁选线（旧值 100-i 会让 票01~03 落在 99~97 边界被顺延）。
      members.push(m('票' + n, { pct: 90 - i, code: '6000' + n }));
    }
    return block('AI应用', 1, members);
  };

  it('★★ [用户口径 2026-10-15] 龙一连续停牌 ⇒ 占掉一个名额、只买龙二 1 只（10-14 AI应用 逐字复现）', function() {
    const topics = [mkBig()];
    const dm = rankDragonsWithPctMap(topics, null);
    // 对照组：不跳的时候确实取龙一 + 龙二（证明下面的差异只来自 buySkipNames）
    const before = buildTopicVolRatioPlan(topics, dm, {});
    expect(before.blocks[0].picks.map(function(p) { return p.name; })).toEqual(['票01', '票02']);
    // 龙一（票01）连续停牌 ⇒ 买不进 ⇒ 该名额作废 ⇒ 只剩 1 个名额 ⇒ 只买龙二（票02）1 只
    const plan = buildTopicVolRatioPlan(topics, dm, { buySkipNames: new Set(['票01']) });
    expect(plan.blocks[0].picks.map(function(p) { return p.name; })).toEqual(['票02']);
    expect(plan.blocks[0].picks.map(function(p) { return p.dragonLabel; })).toEqual(['龙二']);
    // §10 说明区必须如实写出「不补位 / 少取」
    const notes = plan.blocks[0].notes.join('\n');
    expect(notes).toContain('不再补位');
    expect(notes).toContain('实际取 1 只');
  });

  it('★ 题材只数（档位）不因停牌而变：仍按全部成员 14 只算 ⇒ 取 2 只', function() {
    const topics = [mkBig()];
    const dm = rankDragonsWithPctMap(topics, null);
    const plan = buildTopicVolRatioPlan(topics, dm, { buySkipNames: new Set(['票01', '票02']) });
    expect(plan.blocks[0].block.count).toBe(14);
    // 前两名都停牌 ⇒ 2 个名额全被占掉 ⇒ 实际一只都不取（⛔ 不往下补位）
    expect(plan.blocks[0].picks.map(function(p) { return p.name; })).toEqual([]);
  });

  it('§11 不传 / 传 null / 传空 Set ⇒ 逐字回到旧行为（停牌票照旧可入选）', function() {
    const topics = [mkBig()];
    const dm = rankDragonsWithPctMap(topics, null);
    const a = buildTopicVolRatioPlan(topics, dm, {});
    const b = buildTopicVolRatioPlan(topics, dm, { buySkipNames: null });
    const c = buildTopicVolRatioPlan(topics, dm, { buySkipNames: new Set() });
    const names = function(p) { return p.blocks[0].picks.map(function(x) { return x.name; }); };
    expect(names(a)).toEqual(['票01', '票02']);
    expect(names(b)).toEqual(names(a));
    expect(names(c)).toEqual(names(a));
  });

  it('停牌的票【不在】前排龙位 ⇒ 取票结果不变（名额早已用满，轮不到它）', function() {
    const topics = [mkBig()];
    const dm = rankDragonsWithPctMap(topics, null);
    const plan = buildTopicVolRatioPlan(topics, dm, { buySkipNames: new Set(['票05']) });
    expect(plan.blocks[0].picks.map(function(p) { return p.name; })).toEqual(['票01', '票02']);
  });

  it('★ 与【竞价一字】并存 ⇒ 语义不同：一字【占一档并出票】、停牌【占一档不出票】', function() {
    const members = [
      m('一字票', { pct: 90, isYizi: true, code: '600001' }),   // 龙一：一字 ⇒ 照选、占一档、出票
      m('停牌票', { pct: 80, code: '600002' }),                  // 龙二：连续停牌 ⇒ 吃掉 1 个名额，但不出票
      m('正常甲', { pct: 70, code: '600003' }),                  // 龙三：名额已用满 ⇒ 轮不到
      m('正常乙', { pct: 60, code: '600004' })
    ];
    for (let i = 5; i <= 14; i++) members.push(m('票' + i, { pct: 60 - i, code: '6000' + i }));
    const topics = [block('AI应用', 1, members)];
    const dm = rankDragonsWithPctMap(topics, null);
    const plan = buildTopicVolRatioPlan(topics, dm, { buySkipNames: new Set(['停牌票']) });
    // ★★ [YIZI-NO-SHIFT 2026-11-20] 旧口径是「一字不占名额 ⇒ 只剩正常甲」；现在：
    //   一字【占一档 + 出票 + 挂「等下杀买」】，停牌【占一档但不出票】⇒ 2 档用尽 ⇒ 只有一字那一只。
    //   两件事的差别不再是「占不占名额」，而是【出不出票】—— 这正是用户 11-20 要的口径：
    //   名额不被一白白浪费，也不再顺延到后排（顺延 = 可能买进后排票）。
    expect(plan.blocks[0].picks.map(function(p) { return p.name; })).toEqual(['一字票']);
    expect(plan.blocks[0].picks[0].auctionYiziTag).toBe(AUCTION_YIZI_WAIT_TAG);
    const notes = plan.blocks[0].notes.join('\n');
    expect(notes).toContain('竞价一字涨停');
    expect(notes).toContain('连续停牌');
  });

  it('§10 说明区如实写出「连续停牌 ⇒ 买不进 ⇒ 不再补位」，且点明【首日不跳】', function() {
    const topics = [mkBig()];
    const dm = rankDragonsWithPctMap(topics, null);
    const plan = buildTopicVolRatioPlan(topics, dm, { buySkipNames: new Set(['票01']) });
    const notes = plan.blocks[0].notes.join('\n');
    expect(notes).toContain('连续停牌');
    expect(notes).toContain('不再补位');
    expect(notes).toContain('票01');
    expect(notes).toContain('首日');
  });

  it('规则面板必须写明第二十四条（§6 文案与口径同处一处）', function() {
    const all = buildTvrbRulesLines().join('\n');
    expect(all).toContain('二十四');
    expect(all).toContain('连续停牌');
    expect(all).toContain('买不进');
    expect(all).toContain('不再补位');
  });
});

// ── ★ [EBB-D1 2026-10-21 用户口径] 昨日二次确认退潮 ⇒ 次日禁入买点侧（第二十六条）──────────
//   用户原话：「主线题材如果昨天已经二次确认退潮了，次日就不要进入买点侧了，也就是说次日即使
//     这个题材符合平均量比的条件，题材平均量比排名第二，也不应该买了，因为风险很高。其它题材可以。
//     ……你把买点侧的主线题材入选的票的区域，变成灰色，不用去掉，其它题材不变。」
//   （10-21 实例：AI应用 10-20 二次确认退潮，10-21 它平均量比排第二、慈文传媒进了买点侧 ⇒ 不合理。）
describe('tvrb · [EBB-D1] secondEbbTopicOfPrevDay（昨日二次确认退潮判据）', function() {
  // 事件链：10-13 首次退潮（AI应用）……10-20 二次确认退潮（AI应用）
  const HIST = [
    { date: '2026-10-13', prevDate: '2026-10-12', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
    { date: '2026-10-20', prevDate: '2026-10-16', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true }
  ];

  it('昨日那笔退潮 = 起点前已有 1 次同题材事件 ⇒ 判【二次确认】并返回题材', function() {
    const r = secondEbbTopicOfPrevDay(HIST, '2026-10-20');
    expect(r).not.toBeNull();
    expect(r.topic).toBe('AI应用');
    expect(r.leaderName).toBe('新华传媒');
    expect(r.since).toBe('2026-10-20');
  });

  it('昨日是【首次】退潮（起点前 0 次事件）⇒ null（首次退潮次日不在本规则内）', function() {
    const r = secondEbbTopicOfPrevDay([HIST[0]], '2026-10-13');
    expect(r).toBeNull();
  });

  it('昨日无退潮行 / 昨日 ebb=false ⇒ null', function() {
    expect(secondEbbTopicOfPrevDay(HIST, '2026-10-16')).toBeNull();          // 那天没有行
    expect(secondEbbTopicOfPrevDay([
      { date: '2026-10-13', prevDate: '2026-10-12', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
      { date: '2026-10-20', prevDate: '2026-10-16', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: false }
    ], '2026-10-20')).toBeNull();
  });

  it('⛔ 防御：prevDate 缺省 / history 缺省 ⇒ null（§10 判不出 ≠ 昨天没退潮，但也绝不误禁）', function() {
    expect(secondEbbTopicOfPrevDay(HIST, '')).toBeNull();
    expect(secondEbbTopicOfPrevDay(null, '2026-10-20')).toBeNull();
    expect(secondEbbTopicOfPrevDay([], '2026-10-20')).toBeNull();
  });

  it('连续退潮日合并为一次事件：昨日与前一交易日同题材都退潮 ⇒ 起点合并，事件序数不变', function() {
    // 10-19 与 10-20 连续退潮（同题材）⇒ 走回连续链找到起点 10-19；10-19 前已有 1 次事件 ⇒ 仍是二次确认
    const rows = [
      { date: '2026-10-13', prevDate: '2026-10-12', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
      { date: '2026-10-19', prevDate: '2026-10-16', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
      { date: '2026-10-20', prevDate: '2026-10-19', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true }
    ];
    const r = secondEbbTopicOfPrevDay(rows, '2026-10-20');
    expect(r).not.toBeNull();
    expect(r.since).toBe('2026-10-19');
  });

  it('起点前已有 ≥2 次事件 ⇒ null（无第三次，连这条禁入规则也不再适用）', function() {
    const rows = [
      { date: '2026-10-09', prevDate: '2026-10-08', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
      { date: '2026-10-13', prevDate: '2026-10-12', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
      { date: '2026-10-20', prevDate: '2026-10-16', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true }
    ];
    expect(secondEbbTopicOfPrevDay(rows, '2026-10-20')).toBeNull();
  });

  it('认亲按【题材】：昨日退潮行是别的题材 ⇒ 与本题材无关 ⇒ null', function() {
    const rows = [
      { date: '2026-10-13', prevDate: '2026-10-12', leaderStock: 'XX龙一', leaderTopic: '机器人', ebb: true },
      { date: '2026-10-20', prevDate: '2026-10-16', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true }
    ];
    // AI应用 起点=10-20，之前没有 AI应用 的事件 ⇒ 首次 ⇒ null
    expect(secondEbbTopicOfPrevDay(rows, '2026-10-20')).toBeNull();
  });
});

describe('tvrb · [EBB-D1] 经 buildTopicVolRatioPlan：昨日二次确认退潮题材灰化保留（第二十六条）', function() {
  /** 高量比题材（平均量比 ≥ 25 ⇒ 不触发空仓提醒，隔离本规则的效果） */
  function hiBlock(topic, rank, names) {
    const members = names.map(function(n, i) {
      return m(n, { aucVolRatio: 60 - i, pct: 60 - i, code: '6000' + (i + 1) });
    });
    return block(topic, rank, members);
  }
  const HIST = [
    { date: '2026-10-13', prevDate: '2026-10-12', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
    { date: '2026-10-20', prevDate: '2026-10-16', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true }
  ];

  function build() {
    const topics = [
      hiBlock('AI应用', 1, ['新华传媒', '慈文传媒', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9']),
      hiBlock('机器人', 2, ['B1', 'B2', 'B3', 'B4'])
    ];
    const dm = rankDragonsWithPctMap(topics, null);
    return buildTopicVolRatioPlan(topics, dm, { prevDate: '2026-10-20', ebbHistory: HIST });
  }

  it('命中题材：整块灰化旗 + 照常入选（不删）+ 标签一律【退潮不买】+ 持有/仓位清空', function() {
    const plan = build();
    const ai = plan.blocks.filter(function(b) { return b.block.topic === 'AI应用'; })[0];
    expect(ai).toBeDefined();                       // ⛔ 不删：题材块照常入选占位
    expect(ai.prevEbbGray).toBe(true);              // 视图层据此挂 .tvrb-prev-ebb-gray
    ai.picks.forEach(function(p) {
      expect(p.buyActionTag).toBe(EBB_NO_BUY_TAG);
      expect(p.buyActionTone).toBe(EBB_NO_BUY_TONE);
      expect(p.holdTag).toBe('');
      expect(p.position).toBe('');
      expect(p.actionNote).toContain('二次确认退潮');
      expect(p.actionNote).toContain('第二十六条');
    });
    expect(ai.notes.join('\n')).toContain('禁止买入');
    expect(plan.notes.join('\n')).toContain('AI应用');
    expect(plan.notes.join('\n')).toContain('第二十六条');
  });

  it('其它题材【一字不变】：不灰化、标签不走退潮不买', function() {
    const plan = build();
    const rb = plan.blocks.filter(function(b) { return b.block.topic === '机器人'; })[0];
    expect(rb).toBeDefined();
    expect(rb.prevEbbGray).toBeFalsy();
    rb.picks.forEach(function(p) {
      expect(p.buyActionTag).not.toBe(EBB_NO_BUY_TAG);
    });
  });

  it('⛔ 禁入的票【不进买点名单】（卖点侧不得因「今天又进买点」标持有）', function() {
    const plan = build();
    expect(plan.buyNames.has('慈文传媒')).toBe(false);
    expect(plan.buyNames.has('新华传媒')).toBe(false);
    expect(plan.buyNames.size).toBeGreaterThan(0);   // 其它题材的票照常进名单
  });

  it('⛔ 缺省（无 prevDate / 无 ebbHistory）⇒ 零行为（§11）', function() {
    const topics = [
      hiBlock('AI应用', 1, ['新华传媒', '慈文传媒', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9'])
    ];
    const dm = rankDragonsWithPctMap(topics, null);
    const p1 = buildTopicVolRatioPlan(topics, dm, {});
    const p2 = buildTopicVolRatioPlan(topics, dm, { prevDate: '2026-10-20' });
    const p3 = buildTopicVolRatioPlan(topics, dm, { ebbHistory: HIST });
    [p1, p2, p3].forEach(function(p) {
      p.blocks.forEach(function(b) { expect(b.prevEbbGray).toBeFalsy(); });
      expect(p.buyNames.has('慈文传媒')).toBe(true);
    });
  });

  it('规则面板必须写明第二十六条（§6 文案与口径同处一处）', function() {
    const all = buildTvrbRulesLines().join('\n');
    expect(all).toContain('二十六');
    expect(all).toContain('二次确认退潮');
    expect(all).toContain('次日禁入买点侧');
  });
});

// ══════════════════════════════════════════════════════════════════════════════════════════
// ★★ 第二十八条【新龙 / 新题材切换日】（2026-10-22 用户口径）
//
// 用户原话（逐条对应下面的用例）：
//   「二次退潮次日后一天就要切换新题材或寻找新题材了。」
//   「20个交易日内，上述的时间点这只股票名称有没有上榜？今天是不是首次20日涨幅上榜前五？
//     如果是，看下一个条件，是不是和老龙一是不是同个题材，如果不是，说明这是个新龙。」
//   「规则要添加下：只选20日涨幅排名前五题材，没有出现过的新龙。」
//   「如果看20日涨幅没有符合条件……接下来就是常规班选股了，不做限制。」
//
// 时间轴：D = 二次确认退潮日（10-20）→ D+1 禁买主轴（第二十六条，10-21）→ D+2 = 切换日（10-22）。
// 10-22 实测前五：新华传媒(AI应用·老龙一) / 九阳股份(大消费·已上过榜) / 冰山冷热(电子通信算力·首次)
//                / 慈文传媒(AI应用) / 新华文轩(AI应用)
//   ⇒ 新龙 = 冰山冷热；常规侧收紧到【一个题材、一只】= 工业4.0 的宁波东力。
// ══════════════════════════════════════════════════════════════════════════════════════════
describe('tvrb · [SWITCH] 常量与用户口径逐字一致', function() {
  it('规则编号 / 前八只数 / 回看 20 个交易日', function() {
    expect(SWITCH_RULE_NO).toBe('二十八');
    expect(NEW_DRAGON_TOP_N).toBe(8);              // 「如果前五找不到，你就找前八的，改用排名前八的」
    expect(NEW_DRAGON_LOOKBACK_DAYS).toBe(20);     // 「20个交易日内……有没有上过榜」
    expect(NEW_DRAGON_TAG).toBe('新龙买');
    expect(NEW_DRAGON_TONE).toBe(EBB_SECOND_BUY_TONE);  // 复用「退潮替补买」的琥珀金（不新造配色档）
  });
});

describe('tvrb · [SWITCH] detectSwitchDay（切换日判据 = 二次确认退潮正好在前两个交易日）', function() {
  // 10-13 首次退潮 → 10-20 二次确认退潮（同题材 = 认亲成立）
  const HIST = [
    { date: '2026-10-13', prevDate: '2026-10-12', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
    { date: '2026-10-20', prevDate: '2026-10-16', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true }
  ];

  it('前两个交易日 = 二次确认退潮日 ⇒ 切换日成立（返回退潮日 / 题材 / 老龙一）', function() {
    const r = detectSwitchDay(HIST, '2026-10-20');
    expect(r).not.toBeNull();
    expect(r.ebbDate).toBe('2026-10-20');
    expect(r.topic).toBe('AI应用');
    expect(r.leaderName).toBe('新华传媒');
  });

  it('前一个交易日 = 二次确认退潮日 ⇒ 那是【退潮次日·禁入日】（第二十六条）不是切换日', function() {
    expect(detectSwitchDay(HIST, '2026-10-21')).toBeNull();
  });

  it('前两个交易日是【首次】退潮 ⇒ 不是切换日（首发次日走退潮不买 + 替补）', function() {
    expect(detectSwitchDay(HIST, '2026-10-13')).toBeNull();
  });

  it('⛔ 缺省（无 prevPrevDate / 无历史）⇒ null（§11 默认零行为变化）', function() {
    expect(detectSwitchDay(HIST, '')).toBeNull();
    expect(detectSwitchDay(HIST, null)).toBeNull();
    expect(detectSwitchDay(null, '2026-10-20')).toBeNull();
    expect(detectSwitchDay([], '2026-10-20')).toBeNull();
  });

  it('★ 脏值题材（落库 leaderTopic = \'16950\'）⇒ topic 归一成空串，绝不把数字当题材', function() {
    const rows = [
      { date: '2026-10-13', prevDate: '2026-10-12', leaderStock: '新华传媒', leaderTopic: '16950', ebb: true },
      { date: '2026-10-20', prevDate: '2026-10-16', leaderStock: '新华传媒', leaderTopic: '16950', ebb: true }
    ];
    const r = detectSwitchDay(rows, '2026-10-20');
    expect(r).not.toBeNull();                 // 判据仍成立（靠同一只总龙认亲）
    expect(r.topic).toBe('');                 // ⛔ 不渲染「主线16950」
    expect(r.leaderName).toBe('新华传媒');
  });
});

describe('tvrb · [SWITCH] pickNewDragon（首次上榜前五 + 与老龙一不同题材 ⇒ 新龙）', function() {
  /** 当日 20日涨幅前五（decision-collect 富化后的形状） */
  function top5Real() {
    return [
      { name: '新华传媒', code: '600825', topic: 'AI应用', pct: 188.12, pctText: '+188.12%', rank20: 1 },
      { name: '九阳股份', code: '002242', topic: '大消费', pct: 133.69, pctText: '+133.69%', rank20: 2 },
      { name: '冰山冷热', code: '000530', topic: '电子通信算力', pct: 87.18, pctText: '+87.18%', rank20: 3 },
      { name: '慈文传媒', code: '002343', topic: 'AI应用', pct: 80.10, pctText: '+80.10%', rank20: 4 },
      { name: '新华文轩', code: '601811', topic: 'AI应用', pct: 75.50, pctText: '+75.50%', rank20: 5 }
    ];
  }
  /** 近 20 个交易日内【上过前五】的票：新华传媒、九阳股份曾上榜；冰山冷热从没上过 */
  function everReal() {
    return new Set(['新华传媒', '九阳股份', '慈文传媒', '新华文轩', '三孚股份']);
  }

  it('★ 10-22 实测：跳过老龙一 / 跳过已上榜 / 跳过同题材 ⇒ 选出【冰山冷热】', function() {
    const r = pickNewDragon(top5Real(), everReal(), { oldTopic: 'AI应用', oldLeaderName: '新华传媒', windowDays: 8 });
    expect(r.pick).not.toBeNull();
    expect(r.pick.name).toBe('冰山冷热');
    expect(r.oldTopic).toBe('AI应用');
  });

  it('五只去留全部可追溯（每条都有理由，逐条对应判据）', function() {
    const r = pickNewDragon(top5Real(), everReal(), { oldTopic: 'AI应用', oldLeaderName: '新华传媒', windowDays: 8 });
    const byName = {};
    r.trail.forEach(function(t) { byName[t.name] = t; });
    expect(byName['新华传媒'].picked).toBe(false);
    expect(byName['新华传媒'].reason).toContain('老龙一');
    expect(byName['九阳股份'].picked).toBe(false);
    expect(byName['九阳股份'].reason).toContain('已上过前五');
    expect(byName['九阳股份'].reason).toContain('8 个交易日');   // 覆盖度如实上报
    expect(byName['冰山冷热'].picked).toBe(true);
    expect(byName['冰山冷热'].reason).toContain('首次');
    // 新龙已选定 ⇒ 后两只照样留痕（⛔ 不从「五只去留」里凭空消失），理由写明「前面已选出」
    expect(byName['慈文传媒'].picked).toBe(false);
    expect(byName['慈文传媒'].reason).toContain('冰山冷热');
    expect(byName['新华文轩'].picked).toBe(false);
    expect(r.trail.length).toBe(5);                    // ⛔ 不只报结果，五只全留痕
  });

  it('同题材的排除理由必须写明「老周期不买」（不是靠「前面已选出」蒙过去）', function() {
    // 老龙一与九阳都排在新龙前面被排除，慈文/文轩才轮到「同题材」这一条
    const top5 = [
      { name: '九阳股份', topic: '大消费', pct: 133.69, rank20: 2 },
      { name: '慈文传媒', topic: 'AI应用', pct: 80.10, rank20: 4 },
      { name: '新华文轩', topic: 'AI应用', pct: 75.50, rank20: 5 }
    ];
    const r = pickNewDragon(top5, new Set(['九阳股份']), { oldTopic: 'AI应用', oldLeaderName: '新华传媒', windowDays: 8 });
    expect(r.pick).toBeNull();
    expect(r.trail[1].reason).toContain('同题材');
    expect(r.trail[2].reason).toContain('同题材');
  });

  it('五只全是老题材（同题材）⇒ 无新龙（回落常规）', function() {
    const top5 = top5Real().map(function(c) { return Object.assign({}, c, { topic: 'AI应用' }); });
    const r = pickNewDragon(top5, everReal(), { oldTopic: 'AI应用', oldLeaderName: '新华传媒', windowDays: 8 });
    expect(r.pick).toBeNull();
  });

  it('五只 20 日内都上过榜 ⇒ 无新龙（「没有出现过的新龙」这条没满足）', function() {
    const ever = new Set(['新华传媒', '九阳股份', '冰山冷热', '慈文传媒', '新华文轩']);
    const r = pickNewDragon(top5Real(), ever, { oldTopic: 'AI应用', oldLeaderName: '新华传媒', windowDays: 8 });
    expect(r.pick).toBeNull();
  });

  it('★ 老龙题材缺失 ⇒ 退回「今天榜第一名的题材」（停牌的老龙仍占榜首，语义等价）', function() {
    const r = pickNewDragon(top5Real(), everReal(), { oldTopic: '', oldLeaderName: '新华传媒', windowDays: 8 });
    expect(r.oldTopic).toBe('AI应用');                 // ← 由 top5[0].topic 兜底
    expect(r.pick.name).toBe('冰山冷热');
  });

  it('题材解析不到（脏值 / 空）⇒ 保守排除，不当新龙（§10 无法证明是新题材）', function() {
    const top5 = top5Real().map(function(c) {
      return c.name === '冰山冷热' ? Object.assign({}, c, { topic: '16950' }) : c;
    });
    const r = pickNewDragon(top5, everReal(), { oldTopic: 'AI应用', oldLeaderName: '新华传媒', windowDays: 8 });
    expect(r.pick).toBeNull();
    const bad = r.trail.filter(function(t) { return t.name === '冰山冷热'; })[0];
    expect(bad.picked).toBe(false);
    expect(bad.reason).toContain('题材');
  });

  it('分段题材串（\'AI应用,数据中心\'）与老题材认亲成立 ⇒ 同题材，跳过', function() {
    const top5 = [
      { name: '新华传媒', topic: 'AI应用', pct: 188, rank20: 1 },
      { name: '某票', topic: 'AI应用,数据中心', pct: 90, rank20: 2 }
    ];
    const r = pickNewDragon(top5, new Set(['新华传媒']), { oldTopic: 'AI应用', oldLeaderName: '新华传媒' });
    expect(r.pick).toBeNull();
    expect(r.trail[1].reason).toContain('同题材');
  });

  it('空榜 / 空历史 ⇒ pick=null 且不抛错（防御；规则层另有「读不到历史就不判」的闸门）', function() {
    expect(pickNewDragon([], new Set(), {}).pick).toBeNull();
    expect(pickNewDragon(null, null, {}).pick).toBeNull();
  });
});

// ══════════════════════════════════════════════════════════════════════════════════════════
// ★★ 第二十八条【收紧】同题材择优 = 认证龙（2026-11-12 用户口径）
//
// 用户原话（逐条对应下面的用例）：
//   「寻找新龙的方法，这个没错，但是还要添加下前提：前五没有同题材的票才可以，
//     也就是同题材的票如果排在它前面，那么买点侧这个就会被同题材的票取代。」
//   「像今天 11 月 12 日，买点侧判断的是光洋股份进入的理由也是第 28 条规则，但是同题材的
//     襄阳轴承竞价口径排名第三，所以应该选襄阳轴承，而不是选光洋股份。」
//   「同题材有出现在前五两只及以上的票，只选竞价口径靠前的那只。
//     （我说的同题材和主线题材不同的题材，这个要注意，不要搞混了）」
//   「光洋股份只做为判断条件……当然如果没有同题材进去前五，那只有选它光洋股份作为新龙。」
//   「襄阳轴承是叫认证龙。因为出现好几次在 20 日涨幅前五，靠同题材的光洋股份去认证它。」
// ══════════════════════════════════════════════════════════════════════════════════════════
describe('tvrb · [NEW-DRAGON-CERTIFY] 同题材择优：前五里有同题材更靠前的 ⇒ 买认证龙', function() {
  /** 11-12 真实结构：光洋股份（工业4.0，第 5，首次进前五）/ 襄阳轴承（工业4.0，第 3，进过前五） */
  function top5Real() {
    return [
      { name: '老龙一', code: '600001', topic: 'AI应用', pct: 150.0, rank20: 1 },
      { name: '某算力', code: '600002', topic: '算力', pct: 120.0, rank20: 2 },
      { name: '襄阳轴承', code: '000678', topic: '工业4.0', pct: 110.0, rank20: 3 },
      { name: '某消费', code: '600004', topic: '大消费', pct: 100.0, rank20: 4 },
      { name: '光洋股份', code: '002708', topic: '工业4.0', pct: 90.0, rank20: 5 }
    ];
  }
  function everReal() {
    // 11-12 真实结构：襄阳轴承「已经二次进入了」⇒ 历史上过前五；光洋股份【首次】进前五。
    // 其余三只（老龙一 / 某算力 / 某消费）也都在历史上过榜 ⇒ 全部按「不是首次上榜」跳过，
    // 这样唯一走到「新龙候选」的就是光洋股份，能干净地隔离出「同题材择优」这一步。
    return new Set(['老龙一', '某算力', '襄阳轴承', '某消费']);
  }
  const INFO = { oldTopic: 'AI应用', oldLeaderName: '老龙一', windowDays: 20 };

  it('★ 11-12 实测：同题材（工业4.0）里襄阳轴承第 3 更靠前 ⇒ 选它，⛔ 不选光洋股份', function() {
    const r = pickNewDragon(top5Real(), everReal(), INFO);
    expect(r.pick).not.toBeNull();
    expect(r.pick.name).toBe('襄阳轴承');
    expect(r.pickKind).toBe('certify');
    expect(r.certifier.name).toBe('光洋股份');       // 认证依据 = 首次进前五的那只
    expect(r.certifier.topic).toBe('工业4.0');
    expect(r.certifier.rank20).toBe(5);
    expect(r.certifier.everBefore).toBe(true);       // 认证龙自己进过前五 ⇒ 「认证龙」而非「新龙」
  });

  it('光洋股份只作判断条件：去留表里标「未选中」且说明写清被认证龙取代', function() {
    const r = pickNewDragon(top5Real(), everReal(), INFO);
    const byName = {};
    r.trail.forEach(function(t) { byName[t.name] = t; });
    expect(byName['光洋股份'].picked).toBe(false);
    expect(byName['光洋股份'].reason).toContain('认证');
    expect(byName['襄阳轴承'].picked).toBe(true);
    expect(byName['襄阳轴承'].reason).toContain('认证龙');
    expect(byName['襄阳轴承'].reason).toContain('光洋股份');
  });

  it('★ 无同题材兄弟 ⇒ 仍然买首次进前五的那只自己（10-22 冰山冷热那种）', function() {
    const top5 = top5Real().filter(function(c) { return c.name !== '襄阳轴承'; });
    const r = pickNewDragon(top5, everReal(), INFO);
    expect(r.pick.name).toBe('光洋股份');
    expect(r.pickKind).toBe('new');
    expect(r.certifier).toBeNull();
  });

  it('同题材兄弟【竞价一字涨停】买不进 ⇒ 退回首次进前五的那只（⛔ 不破例）', function() {
    const top5 = top5Real().map(function(c) {
      return c.name === '襄阳轴承' ? Object.assign({}, c, { isYizi: true }) : c;
    });
    const r = pickNewDragon(top5, everReal(), INFO);
    expect(r.pick.name).toBe('光洋股份');
    expect(r.pickKind).toBe('new');
  });

  it('同题材兄弟【停牌】/【非主板】同理买不进 ⇒ 退回', function() {
    const susp = top5Real().map(function(c) {
      return c.name === '襄阳轴承' ? Object.assign({}, c, { suspended: true }) : c;
    });
    expect(pickNewDragon(susp, everReal(), INFO).pick.name).toBe('光洋股份');
    const gem = top5Real().map(function(c) {
      return c.name === '襄阳轴承' ? Object.assign({}, c, { mainBoard: false }) : c;
    });
    expect(pickNewDragon(gem, everReal(), INFO).pick.name).toBe('光洋股份');
  });

  it('同题材兄弟只到【第 6 名】⇒ 不算（用户口径只看前五）', function() {
    const top5 = top5Real().map(function(c) {
      return c.name === '襄阳轴承' ? Object.assign({}, c, { rank20: 6 }) : c;
    });
    const r = pickNewDragon(top5, everReal(), INFO);
    expect(r.pick.name).toBe('光洋股份');
    expect(r.pickKind).toBe('new');
  });

  it('★ 同【大类】但不同【细分题材】⇒ 不算同题材（用户：同题材 ≠ 主线题材，别搞混）', function() {
    // 两只都被归到「高端制造」大类，但细分一个是工业4.0、一个是工业母机
    const coreRes = function(raw) { return (raw === '工业母机') ? '高端制造' : raw; };
    const top5 = top5Real().map(function(c) {
      return c.name === '襄阳轴承' ? Object.assign({}, c, { topic: '工业母机' }) : c;
    });
    const r = pickNewDragon(top5, everReal(), Object.assign({}, INFO, { coreRes: coreRes }));
    expect(r.pick.name).toBe('光洋股份');            // ⛔ 不因大类相同就被取代
    expect(r.pickKind).toBe('new');
  });

  it('★ 老龙一永远不参与同题材择优（它是被交接的一方）', function() {
    const top5 = top5Real().map(function(c) {
      return c.name === '老龙一' ? Object.assign({}, c, { topic: '工业4.0' }) : c;
    });
    const r = pickNewDragon(top5, everReal(), INFO);
    // 老龙一被跳过（⛔ 即使它今天挂了工业4.0 也不参与择优）；光洋首次进前五（工业4.0）；
    // 襄阳第 3 同题材更靠前 ⇒ 认证龙
    expect(r.pick.name).toBe('襄阳轴承');
    expect(r.pickKind).toBe('certify');
  });

  it('判不出新龙（pick=null）⇒ pickKind 为空串、certifier null（⛔ 不硬造认证龙）', function() {
    const r = pickNewDragon([], new Set(), INFO);
    expect(r.pick).toBeNull();
    expect(r.pickKind).toBe('');
    expect(r.certifier).toBeNull();
  });

  it('确定性：同一份输入跑两次结果完全一致（说明文案可复核）', function() {
    const a = pickNewDragon(top5Real(), everReal(), INFO);
    const b = pickNewDragon(top5Real(), everReal(), INFO);
    expect(a.pick.name).toBe(b.pick.name);
    expect(JSON.stringify(a.trail)).toBe(JSON.stringify(b.trail));
  });
});

describe('tvrb · [NEW-DRAGON-CERTIFY] 常量与文案落点（静态锁）', function() {
  it('「同题材择优」只看前五（⛔ 不是候选池的前八）', function() {
    expect(NEW_DRAGON_CERTIFY_TOP_N).toBe(5);
    expect(NEW_DRAGON_TOP_N).toBe(8);      // 两者是不同用途，⛔ 不许合并
  });

  it('买点块标题 / 动作标签 / 说明区都写清「认证龙」', function() {
    const blocks = readFileSync('src/logic/topicvolratio/tvrb-blocks.js', 'utf8');
    // ★ [NEW-DRAGON-FAMILY 2026-11-12] 标题改成三态：新题材 / 认证龙 / 新龙
    expect(blocks).toContain("(fam ? '新题材 · ' : (isCert ? '认证龙 · ' : '新龙 · '))");
    expect(blocks).toContain("'【第二十八条 · ' + (fam ? '新题材' : (isCert ? '新龙 · 认证龙' : '新龙'))");
    expect(blocks).toContain('isCertifyDragon');
    const plan = readFileSync('src/logic/topicvolratio/tvrb-plan.js', 'utf8');
    expect(plan).toContain('ndResult.certifier');
    // ★ [NEW-DRAGON-FAMILY] 新题材路径（字号 / 字辈）必须接进主计划
    expect(plan).toContain('pickFamilyNewDragon');
    expect(plan).toContain('topicPool10');
    const rules = readFileSync('src/logic/topicvolratio/tvrb-rules-lines.js', 'utf8');
    expect(rules).toContain('同题材择优 · 前五');
    expect(rules).toContain('认证龙');
  });

  it('★ [NEW-DRAGON-FAMILY] 新题材 = 字号/字辈题材（≥2 只 + 含新面孔）', function() {
    expect(NEW_DRAGON_FAMILY_MIN_COUNT).toBe(2);
    const fam = readFileSync('src/logic/topicvolratio/new-dragon-family.js', 'utf8');
    // 双重属性 / 老龙换题材是这条规则的核心，⛔ 不许被后人「优化」掉
    expect(fam).toContain('双重属性');
    expect(fam).toContain('老龙换题材');
    expect(fam).toContain('freshCount');
    // ⛔ 不能因为「它就是老龙一」就排除（上一版的 `if (ln && name === ln) continue` 那类一棒子打死）
    expect(fam).not.toContain('oldLeaderName) continue');
  });

  it('★ [NEW-DRAGON-FAMILY] pickNewDragon 接上 topicPool10：11-12 真值 ⇒ 东方海洋作认证、买大东方', function() {
    // 11-12 当日 9:25 竞价口径前十（真值）
    const ever = new Set(['福莱新材', '东方海洋', '襄阳轴承', '光洋股份', '阳光照明', '文投控股', '浙文影业', '冰山冷热']);
    const pool10 = [
      { name: '福莱新材', rank20: 1, pct: 150.27, topic: '灵巧手,成人用品' },
      { name: '东方海洋', rank20: 2, pct: 146.92, topic: '水产品,农业,东方,羊字辈', isYizi: true },
      { name: '襄阳轴承', rank20: 3, pct: 127.23, topic: '机器人概念,汽车零部件,羊字辈' },
      { name: '光洋股份', rank20: 4, pct: 93.52, topic: '机器人概念,低空经济,羊字辈' },
      { name: '阳光照明', rank20: 5, pct: 92.78, topic: '外贸,氢能源,羊字辈' },
      { name: '文投控股', rank20: 6, pct: 89.28, topic: 'AI视频,AI应用' },
      { name: '大东方', rank20: 7, pct: 72.75, topic: '零售,食品饮料,东方' },
      { name: '日出东方', rank20: 8, pct: 65.35, topic: '家电,热泵,东方' },
      { name: '浙文影业', rank20: 9, pct: 65.30, topic: 'AI视频,AI应用' },
      { name: '冰山冷热', rank20: 10, pct: 63.48, topic: '冰雪产业,算力' }
    ].map(function(r) { return Object.assign({ code: '6000' + r.rank20, mainBoard: true, suspended: false }, r); });
    const r = pickNewDragon(pool10.slice(0, 8), ever, {
      oldTopic: '农业',
      oldLeaderName: '东方海洋',
      windowDays: 20,
      topicPool10: pool10
    });
    expect(r.pickKind).toBe('family');
    expect(r.family.topic).toBe('东方');
    expect(r.family.count).toBe(3);
    expect(r.certifier.name).toBe('东方海洋');
    // ★ [NEW-DRAGON-FAMILY-OLD 2026-11-12] 竞价一字那只【也要进买点侧】⇒ role 是 wait-buy 不是 certify-only
    expect(r.certifier.role).toBe('wait-buy');
    expect(r.pick.name).toBe('大东方');
    // 不传 topicPool10（老调用方 / 单测）⇒ 走旧路径，行为与上一版一致（§11）
    const old = pickNewDragon(pool10.slice(0, 8), ever, { oldTopic: '农业', oldLeaderName: '东方海洋', windowDays: 20 });
    expect(old.pickKind === 'family').toBe(false);
  });

  it('🔴 [NEW-DRAGON-FAMILY-OLD] 真实 ever（襄阳轴承不在近20日前五）⇒ 羊字辈(4只·新面孔1) 不许压过 东方(3只·新面孔2)', function() {
    // 真库 of 11-12「近 20 日上过前五」= 这 6 只（襄阳轴承不在里面 ⇒ 羊字辈组也会有一张新面孔）
    //   ⇒ 上一版平局按【成员数】排 ⇒ 羊字辈 4 只赢 ⇒ 选出 光洋股份 / 阳光照明（用户报的那个错）
    const ever = new Set(['东方海洋', '福莱新材', '冰山冷热', '阳光照明', '浙文影业', '光洋股份']);
    const pool10 = [
      { name: '福莱新材', rank20: 1, pct: 150.27, topic: '灵巧手,成人用品' },
      { name: '东方海洋', rank20: 2, pct: 146.92, topic: '水产品,农业,东方,羊字辈', isYizi: true },
      { name: '襄阳轴承', rank20: 3, pct: 127.23, topic: '机器人概念,汽车零部件,羊字辈' },
      { name: '光洋股份', rank20: 4, pct: 93.52, topic: '机器人概念,低空经济,羊字辈' },
      { name: '阳光照明', rank20: 5, pct: 92.78, topic: '外贸,氢能源,羊字辈' },
      { name: '文投控股', rank20: 6, pct: 89.28, topic: 'AI视频,AI应用' },
      { name: '大东方', rank20: 7, pct: 72.75, topic: '零售,食品饮料,东方' },
      { name: '日出东方', rank20: 8, pct: 65.35, topic: '家电,热泵,东方' },
      { name: '浙文影业', rank20: 9, pct: 65.30, topic: 'AI视频,AI应用' },
      { name: '冰山冷热', rank20: 10, pct: 63.48, topic: '冰雪产业,算力' }
    ].map(function(r) { return Object.assign({ code: '6000' + r.rank20, mainBoard: true, suspended: false }, r); });
    // 不传 oldTopics 也必须选对（排序规则本身就把字辈线压下去了）
    const r = pickNewDragon(pool10.slice(0, 8), ever, {
      oldTopic: '农业', oldLeaderName: '东方海洋', windowDays: 20, topicPool10: pool10
    });
    expect(r.pickKind).toBe('family');
    expect(r.family.topic).toBe('东方');          // ⛔ 不是羊字辈
    expect(r.pick.name).toBe('大东方');
    expect(r.certifier.name).toBe('东方海洋');
    // 传了 oldTopics（退潮中的老题材 = 羊字辈）⇒ 羊字辈组直接不进候选
    const r2 = pickNewDragon(pool10.slice(0, 8), ever, {
      oldTopic: '羊字辈', oldLeaderName: '东方海洋', windowDays: 20, topicPool10: pool10,
      oldTopics: ['羊字辈']
    });
    expect(r2.family.topic).toBe('东方');
    expect(r2.pick.name).toBe('大东方');
  });

  it('⛔ 同题材比较不许走大类归一（那是退潮「主线题材」的口径，别搞混）', function() {
    const plan = readFileSync('src/logic/topicvolratio/tvrb-plan.js', 'utf8');
    // 兄弟票的题材比较必须是「无 coreRes」的双参调用
    expect(plan).toContain('if (!_sameTopicLoose(c.topic, xTopic)) continue;');
    // 取题材时不做大类归一
    expect(plan).toContain('const xTopic = _normTopic(pick.topic);');
  });
});

describe('tvrb · [SWITCH] 经 buildTopicVolRatioPlan：切换日买点侧 = 新龙 + 常规收紧一只', function() {
  /** 高量比题材（平均量比 ≥ 25 ⇒ 不触发空仓提醒，隔离本规则） */
  function hiBlock(topic, rank, names) {
    const members = names.map(function(n, i) {
      return m(n, { aucVolRatio: 60 - i, pct: 60 - i, code: '6000' + (i + 1) });
    });
    return block(topic, rank, members);
  }
  const HIST = [
    { date: '2026-10-13', prevDate: '2026-10-12', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
    { date: '2026-10-20', prevDate: '2026-10-16', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true }
  ];
  const TOP5 = [
    { name: '新华传媒', code: '600825', topic: 'AI应用', pct: 188.12, rank20: 1 },
    { name: '九阳股份', code: '002242', topic: '大消费', pct: 133.69, rank20: 2 },
    { name: '冰山冷热', code: '000530', topic: '电子通信算力', pct: 87.18, rank20: 3 },
    { name: '慈文传媒', code: '002343', topic: 'AI应用', pct: 80.10, rank20: 4 },
    { name: '新华文轩', code: '601811', topic: 'AI应用', pct: 75.50, rank20: 5 }
  ];
  const EVER = new Set(['新华传媒', '九阳股份', '慈文传媒', '新华文轩']);

  function topicsReal() {
    return [
      hiBlock('AI应用', 1, ['新华传媒', '慈文传媒', 'A3', 'A4', 'A5', 'A6']),
      hiBlock('电子通信算力', 2, ['冰山冷热', 'C2', 'C3', 'C4', 'C5']),
      hiBlock('工业4.0', 3, ['宁波东力', 'D2', 'D3', 'D4', 'D5']),
      hiBlock('房地产', 4, ['E1', 'E2', 'E3', 'E4'])
    ];
  }
  function build(over) {
    const topics = topicsReal();
    const dm = rankDragonsWithPctMap(topics, null);
    return buildTopicVolRatioPlan(topics, dm, Object.assign({
      // ready:false ⇒ 今天不算退潮日（隔离退潮分支，只看切换日规则）；top5 照常下发
      ebbCtx: { ready: false, top5: TOP5 },
      prevPrevDate: '2026-10-20',
      ebbHistory: HIST,
      top5HistoryEver: EVER,
      top5HistoryDays: 8
    }, over || {}));
  }

  it('★ 判出切换日 + 新龙 ⇒ switchDay / newDragon 同时非空', function() {
    const plan = build();
    expect(plan.switchDay).not.toBeNull();
    expect(plan.switchDay.leaderName).toBe('新华传媒');
    expect(plan.switchDay.topic).toBe('AI应用');
    expect(plan.newDragon).not.toBeNull();
    expect(plan.newDragon.block.topic).toBe('新龙 · 电子通信算力');
    expect(plan.newDragon.isNewDragon).toBe(true);
    expect(plan.newDragon.rank).toBeNull();          // ⛔ 不是题材排名，不给圆点
  });

  it('★ 第二十八条说明【上方】必须有「总龙一事件轴」小表（用户 2026-11-27 口径）', function() {
    // ⚠️ 事件轴写在「今天不判退潮」那条说明【上方】，它的前置闸门是 ebbCtx.ready ⇒ 必须置 true
    const plan = build({ date: '2026-10-22', ebbCtx: { ready: true, top5: TOP5 } });
    const all = plan.notes.join('\n');
    expect(all).toContain('〔事件轴〕新华传媒');
    expect(all).toContain('首次退潮 10-13');
    expect(all).toContain('二次确认退潮 10-20');
    expect(all).toContain('切换日 10-22〔本题〕');
    expect(all).toContain('无三次退潮');
    // 顺序：事件轴必须排在【第二十八条 · 周期状态】上面（notes 按数组顺序渲染）
    expect(all.indexOf('〔事件轴〕')).toBeLessThan(all.indexOf('【第二十八条 · 周期状态】'));
    // 省空间：整条只有一行
    const line = plan.notes.filter(function(x) { return String(x).indexOf('〔事件轴〕') === 0; })[0];
    expect(!!line).toBe(true);
    expect(String(line).indexOf('\n')).toBe(-1);
  });

  it('★ 事件轴还必须挂在【第二十八条那张卡片】上（用户 17:33 截图：卡片里没看到）', function() {
    const p = build({ date: '2026-10-22', ebbCtx: { ready: true, top5: TOP5 } });
    expect(p.newDragon).not.toBeNull();
    expect(String(p.newDragon.timeline || '')).toContain('〔事件轴〕新华传媒');
    expect(String(p.newDragon.timeline || '')).toContain('无三次退潮');
    expect(String(p.newDragon.timeline || '').indexOf('\n')).toBe(-1);
    // 卡片自己的选择理由一个字不动（事件轴是【另起一行】渲染，⛔ 不拼进 reason）
    expect(String(p.newDragon.reason || '')).not.toContain('〔事件轴〕');
  });

  it('★ 切换日：新题材选出的票若沾了老周期题材字段（11-18 临时题材羊字辈）⇒ 灰化、不给买点', function() {
    // 11-18 真库：东方海洋 = 水产品,农业,东方,羊字辈；光洋股份 = 机器人概念,低空经济,羊字辈
    // 这里用同一套机制的最小形状：老龙一 新华传媒 今天题材串含临时词「羊字辈」，新龙票也含 ⇒ 命中
    const topics118 = function(n) {
      const m = { '新华传媒': 'AI应用,羊字辈', '冰山冷热': '电子通信算力,羊字辈' };
      return m[n] || '';
    };
    const p = build({
      date: '2026-10-22',
      ebbCtx: { ready: true, top5: TOP5 },
      stockTopicsOf: topics118,
      tempTopicTokens: ['羊字辈']
    });
    expect(p.switchDay).not.toBeNull();
    expect(p.newDragon).not.toBeNull();
    const nd = p.newDragon.picks[0];
    expect(nd.name).toBe('冰山冷热');
    expect(nd.ebbTopicBlocked).toBe(true);
    expect(nd.buyActionTag).toBe(EBB_TOPIC_BAN_TAG);
    expect(nd.actionNote).toContain('切换日');
    expect(nd.actionNote).toContain('羊字辈');
        // ★★ [ROW-GRAY 2026-11-27] 块不再灰（用户：不要整体显示灰），只灰被否的那一行
    expect(!!p.newDragon.ebbTopicGray).toBe(false);
    expect(p.newDragon.picks[0].noBuyRowGray).toBe(true);
    expect(p.buyNames.has('冰山冷热')).toBe(false);
    // ★★ [NEXT-DAY-BUY 2026-11-27 用户口径·八修] 灰色行绝不继承 ⇒ 明天没有可承接的新龙
    //   （用户原话：「灰色行的股票不要继承，这个非常重要，不然会误买，
    //     因为灰色行的票的现在是错误的，没有买入的硬逻辑」）
    expect(p.newDragon.nextDayBuy).toBeNull();
    expect(p.notes.join('\n')).toContain('【没有】可承接的新龙');
    // 题材转换思路必须写在卡片上，且点名：老周期题材 / 今天的题材串 / 禁买字段
    const tt = String(p.newDragon.topicTransition || '');
    expect(tt).toContain('〔题材转换〕');
    expect(tt).toContain('老周期题材');
    expect(tt).toContain('它今天的题材串 = AI应用,羊字辈');
    expect(tt).toContain('老周期禁买字段');
    expect(p.notes.join('\n')).toContain('【第二十八条 · 切换日】老周期退潮题材');
  });

  it('★ 块灰化要说明「同块没被牵连的那几只为什么看着灰」（11-19 华东重机）', function() {
    const topicsOf = function(n) {
      const m = { '华东重机': '电子/通信/算力', '华胜天成': 'AI应用,算力' };
      return m[n] || '';
    };
    const ban = makeEbbTopicBan(['AI应用'], topicsOf);
    const out = {
      buyNames: new Set(['华东重机', '华胜天成']),
      blocks: [{
        topic: '新题材 · 电子/通信/算力',
        picks: [
          { name: '华东重机', buyActionTag: '新龙买', waitBuyTag: '竞价一字涨停 · 等下杀买', actionNote: '（原文）' },
          { name: '华胜天成', buyActionTag: '竞价买', actionNote: '（原文）' }
        ],
        notes: []
      }],
      buy: { newDragon: null }
    };
    const res = _applyEbbTopicBan(out, ban, [], true);
    expect(res.count).toBe(1);
    expect(out.buyNames.has('华胜天成')).toBe(false);
    expect(out.buyNames.has('华东重机')).toBe(true);          // ⛔ 可买名单不受牵连
    expect(out.blocks[0].picks[0].buyActionTag).toBe('新龙买'); // ⛔ 标签一个字不改
        expect(!!out.blocks[0].ebbTopicGray).toBe(false);       // ⛔ 块不灰
    expect(out.blocks[0].picks[1].noBuyRowGray).toBe(true);  // ✅ 只灰这一行
    const notes = out.blocks[0].notes.join('\n');
    expect(notes).toContain('华胜天成');
    expect(notes).not.toContain('华东重机');   // 没被牵连的票不进灰名单、也不灰
    expect(notes).toContain('整块【不灰】');   // 只灰这一行，同块其它票正常显示
    expect(out.blocks[0].picks[0].noBuyRowGray).toBeUndefined();   // 没被牵连的票【不灰】
    expect(String(out.blocks[0].picks[0].actionNote)).toContain('（原文）');
  });

  it('★ 事件轴下面必须给出【每个事件的判定依据】（用户 2026-11-27：判断标准也要写进去）', function() {
    const p = build({ date: '2026-10-22', ebbCtx: { ready: true, top5: TOP5 } });
    const b = String(p.newDragon.timelineBasis || '');
    expect(b).toContain('〔依据〕');
    // 四个事件各自的出处，一条都不能少
    expect(b).toContain('第二十五条');            // 首次分歧 = 首板后首个竞价涨幅<0
    expect(b).toContain('竞价涨幅 < 0');
    expect(b).toContain('第二十条');              // 首次退潮 = 停牌 / 占比不达标
    expect(b).toContain('3.5%');
    expect(b).toContain('第二十七条');            // 二次确认 = 第 2 次事件，无第三次
    expect(b).toContain('无第三次');
    expect(b).toContain('第二十八条');            // 切换日 = 后第 2 个交易日
    expect(b).toContain('第 2 个交易日');
  });

  // ★★ [NEXT-DAY-BUY 2026-11-27 用户口径 · 规则手册八修] 标签已从【新龙买】改成【次日买】：
  //   选股结论不变，买点顺延到下一交易日（用户：「第二十八条选票是对的，但是买点不对，应该是在次日买」）。
  it('★ 新龙那一行的动作标签 = 【次日买】+ 股票名删除符，客观数据仍在（走过 finishBuyBlock）', function() {
    const plan = build({ date: '2026-10-22' });
    const picks = plan.newDragon.picks;
    expect(picks).toHaveLength(1);
    const p = picks[0];
    expect(p.name).toBe('冰山冷热');
    expect(p.buyActionTag).toBe(NEXT_DAY_BUY_TAG);
    expect(p.buyActionTone).toBe(NEXT_DAY_BUY_TONE);
    expect(p.buyNextDay).toBe(true);                 // ★ 旗子：明天买（⛔ 不是今天买）
    expect(p.nameDel).toBe(true);                    // ★ 视图据此打删除符
    expect(p.holdTag).toBe('');                      // 与「今天要买」互斥
    expect(p.position).toBe('');
    expect(p.dragonLabel).toBe('总龙三');            // 20日涨幅第 3 名（客观数据未被标签改写影响）
    expect(p.actionNote).toContain('次日买');
    expect(p.actionNote).toContain('延迟');
    // ★ 明天该承接谁 —— 由收口时算出（灰行不继承）
    expect(plan.newDragon.nextDayBuy).not.toBeNull();
    expect(plan.newDragon.nextDayBuy.names).toEqual(['冰山冷热']);
    expect(plan.newDragon.nextDayBuy.date).toBe('2026-10-22');
  });

  it('★★ [NEXT-DAY-BUY] 新龙那只票【今天不进 buyNames】（不是今天买的票），常规那只照旧进', function() {
    const plan = build();
    expect(plan.buyNames.has('冰山冷热')).toBe(false);   // ⛔ 今天不买 ⇒ 卖点侧不许标【持有】
    expect(plan.buyNames.has('宁波东力')).toBe(true);    // 常规那只今天真买
    expect(plan.buyNames.has('新华传媒')).toBe(false);   // 老龙一不买
  });

  it('★ 名次文案必须跟数据走：第 6 名时⛔ 绝不许写「上到前五」（2026-10-22 用户当场抓到的表述错误）', function() {
    // 前八：前 5 只全不合格（老龙一 / 已上过前五 / 同题材），新龙落在第 6 名
    const WIDE = [
      { name: '新华传媒', code: '600825', topic: 'AI应用', pct: 188.12, rank20: 1 },
      { name: '九阳股份', code: '002242', topic: '大消费', pct: 133.69, rank20: 2 },
      { name: '慈文传媒', code: '002343', topic: 'AI应用', pct: 80.10, rank20: 3 },
      { name: '新华文轩', code: '601811', topic: 'AI应用', pct: 75.50, rank20: 4 },
      { name: '粤传媒', code: '002181', topic: 'AI应用', pct: 70.00, rank20: 5 },
      { name: '冰山冷热', code: '000530', topic: '电子通信算力', pct: 87.18, rank20: 6 }
    ];
    const plan = build({ ebbCtx: { ready: false, top5: TOP5, newDragonPool: WIDE } });
    expect(plan.newDragon).not.toBeNull();
    const p = plan.newDragon.picks[0];
    expect(p.name).toBe('冰山冷热');
    // 前五才有「总龙N」标；第 6 名如实写「20日涨幅第 6 名」（⛔ 不出现 totalDragonLabel 的 '' 与「总龙?」）
    expect(p.dragonLabel).toBe('');
    expect(plan.newDragon.reason).toContain('20日涨幅第 6 名');
    expect(plan.newDragon.reason).not.toContain('总龙?');
    // 名次文案：写「今日排名第 6 名」，⛔ 不再有「上到前五」这种假话
    expect(plan.newDragon.reason).toContain('今日排名第 6 名');
    expect(plan.newDragon.reason).not.toContain('上到前五');
    expect(p.actionNote).toContain('今日排名第 6 名');
    expect(p.actionNote).not.toContain('上到前五');
    expect(plan.notes.join('\n')).not.toContain('总龙?');
  });

  it('★ 历史榜只覆盖 8/20 天 ⇒ 文案必须同时写出窗口与实际覆盖（⛔ 不许把 8 说成 20）', function() {
    const plan = build();                    // top5HistoryDays: 8
    // 窗口口径是 20 个交易日（NEW_DRAGON_LOOKBACK_DAYS），实际只有 8 天有落库行
    expect(plan.newDragon.reason).toContain('8 个交易日');
    expect(plan.newDragon.reason).toContain('实际覆盖 8/20 天');
    // 覆盖足 20 天时不加这句（避免天天挂一句噪音）
    const full = build({ top5HistoryDays: 20 });
    expect(full.newDragon.reason).toContain('20 个交易日');
    expect(full.newDragon.reason).not.toContain('实际覆盖');
  });

  it('★ 常规侧【收紧】：只选一个题材、只取一只，且跳过老题材与新龙题材', function() {
    const plan = build();
    expect(plan.blocks).toHaveLength(1);             // ← 只有一个题材（默认是 2）
    expect(plan.blocks[0].block.topic).toBe('工业4.0');
    expect(plan.blocks[0].picks).toHaveLength(1);    // ← 只取一只（该题材 > 8 只时默认取 2）
    expect(plan.blocks[0].picks[0].name).toBe('宁波东力');
    expect(plan.pickCount).toBe(2);                  // = 新龙 1 + 常规 1
  });

  it('新旧两个题材被跳过的原因都写进说明（可追溯）', function() {
    const plan = build();
    const all = plan.notes.join('\n');
    expect(all).toContain('第二十八条');
    expect(all).toContain('老周期');                 // AI应用 被跳过
    expect(all).toContain('新龙');                   // 电子通信算力 被跳过
  });

  it('新龙那只票进 buyNames（卖点侧「今天又进买点 ⇒ 持有」要用它）', function() {
    const plan = build();
    expect(plan.buyNames.has('冰山冷热')).toBe(false);   // ★ 八修后：今天不买（次日买）
    expect(plan.buyNames.has('宁波东力')).toBe(true);
    expect(plan.buyNames.has('新华传媒')).toBe(false);   // 老龙一不买
  });

  it('★ decision-collect 的装饰器遍历买点块时必须能看到它（挂进 buy.newDragon）', function() {
    const plan = build();
    expect(plan.buy.newDragon).toBe(plan.newDragon);
    expect(plan.buy.newDragon.picks[0].name).toBe('冰山冷热');
  });

  // ★★ [NEXT-DAY-BUY 2026-11-27 用户口径 · 规则手册八修] 第二十八条【次日承接】的三条硬约束
  //   （只继承一天 / 灰色行不继承 / 有说明文字）。
  it('★★ [NEXT-DAY-BUY-4] 承接块**不在** plan 里（展示层补算）⇒ 规则层不再吃跨日输入、不再二次重算', function() {
    // 即使把上一日名单塞进 opts，规则层也不该建块，更不该把它算进 buyNames / 选股数
    const plan = build({ prevNextDayBuy: { date: '2026-10-21', names: ['光洋股份'], note: '' } });
    expect(plan.nextDayCarry).toBeNull();
    expect(plan.buy.nextDayCarry).toBeNull();
    expect(plan.buyNames.has('光洋股份')).toBe(false);
    // 今天新龙的 nextDayBuy 只来自今天自己选出的票（承接块不可能串进来 ⇒ 只继承一天）
    expect(plan.newDragon.nextDayBuy.names).toEqual(['冰山冷热']);
  });

  it('切换日但【没有】符合条件的新龙 ⇒ 新龙行不出现 + 回落常规（仍只取一个题材）+ 原因可见', function() {
    const plan = build({ top5HistoryEver: new Set(['新华传媒', '九阳股份', '冰山冷热', '慈文传媒', '新华文轩']) });
    expect(plan.switchDay).not.toBeNull();
    expect(plan.newDragon).toBeNull();
    expect(plan.buy.newDragon).toBeNull();
    // ★ [CYCLE 2026-10-22 用户口径] 切换日【始终】收紧到「一个题材、一只」——
    //   老周期昨天已结束，今天不可能再买两个题材（与「判不出新龙就不收紧」的旧口径相反）。
    expect(plan.blocks).toHaveLength(1);
    expect(plan.blocks[0].picks).toHaveLength(1);
    expect(plan.notes.join('\n')).toContain('回落常规');
    expect(plan.notes.join('\n')).toContain('八只去留');   // 判不出的原因逐只留痕
  });

  it('⛔ 历史榜读不到（top5HistoryEver 缺省）⇒ 判不出，⛔ 绝不把「没数据」当「首次上榜」', function() {
    const plan = build({ top5HistoryEver: null });
    expect(plan.switchDay).not.toBeNull();
    expect(plan.newDragon).toBeNull();                // ← 没有凭空冒出「新龙」
    expect(plan.blocks).toHaveLength(1);              // ← 回落常规（但仍只取一个题材）
    expect(plan.notes.join('\n')).toContain('无法判定');
  });

  it('⛔ 前五未就绪（top5 为空）⇒ 同样判不出（不猜），说明可见', function() {
    const plan = build({ ebbCtx: { ready: false, top5: [] } });
    expect(plan.newDragon).toBeNull();
    expect(plan.notes.join('\n')).toContain('未就绪');
  });

  it('⛔ 非切换日（prevPrevDate = 退潮次日 10-21）⇒ 零行为变化（§11）', function() {
    const plan = build({ prevPrevDate: '2026-10-21' });
    expect(plan.switchDay).toBeNull();
    expect(plan.newDragon).toBeNull();
    // 常规照旧：前两个题材（AI应用 rank1 + 电子通信算力 rank2）都入选，不收紧、不跳题材
    expect(plan.blocks.map(function(b) { return b.block.topic; })).toEqual(['AI应用', '电子通信算力']);
    expect(plan.notes.join('\n')).not.toContain('第二十八条');
  });

  it('⛔ 缺省（无 prevPrevDate / 无 ebbHistory / 无 top5）⇒ 逐字等于旧行为（§11）', function() {
    const topics = topicsReal();
    const dm = rankDragonsWithPctMap(topics, null);
    const base = buildTopicVolRatioPlan(topics, dm, {});
    const p1 = buildTopicVolRatioPlan(topics, dm, { prevPrevDate: '2026-10-20' });
    const p2 = buildTopicVolRatioPlan(topics, dm, { ebbHistory: HIST });
    const p3 = buildTopicVolRatioPlan(topics, dm, { top5HistoryEver: EVER });
    [p1, p2, p3].forEach(function(p) {
      expect(p.switchDay).toBeNull();
      expect(p.newDragon).toBeNull();
      expect(p.buy.newDragon).toBeNull();
      expect(p.blocks.map(function(b) { return b.block.topic; }))
        .toEqual(base.blocks.map(function(b) { return b.block.topic; }));
      expect(p.pickCount).toBe(base.pickCount);
    });
  });

  it('规则面板必须写明第二十八条与「只选 20日涨幅前五…没有出现过的新龙」（§6 文案同处一处）', function() {
    const all = buildTvrbRulesLines().join('\n');
    expect(all).toContain('二十八');
    expect(all).toContain('新龙');
    expect(all).toContain('首次');
    expect(all).toContain('前五');
  });
});

// ══════════════════════════════════════════════════════════════════════════════════════════
// ★★ [CORE-CAT / EBB-20D / CYCLE 2026-10-22 用户报障回归]
//
// 用户原话（10-22 收盘后）：
//   「主线文化传媒首次退潮 · 买点替补只有这 2 只（退潮替补买）……这个逻辑错了，我都说不是首次退潮了，
//     首次退潮是在它首次停牌哪天（10-13），它停牌好几天的。……买点侧选的应该是冰山冷热，和宁波东力。
//     而不是现在的 九阳股份，冰山冷热，下面还有重复的冰山冷热。……还有时间点，你也没计算清楚。
//     ……还是说你判断的时候用的时间段错了，提示板上写着（近10个交易日内AI应用没有退潮事件），
//     时间太短没有检查到10月13日那天？」
//
// 四条根因 + 四条修法（本 describe 逐条钉住）：
//   ① 题材名漂移（行上「文化传媒」vs 落库「AI应用」）⇒ 事件计数 2→0 ⇒ 误报首次退潮
//      ⇒ 修：题材按【核心词大类】认亲（o.coreTopics 注入）；
//   ② 计数窗口只有 10 个交易日 ⇒ 修：EBB_EVENT_WINDOW_DAYS = 20；
//   ③ 切换日仍判退潮 ⇒ 退潮替补与切换日新龙两条买点路径同时输出
//      ⇒ 修：切换日 out.ebb 恒 null、退潮替补恒 null；
//   ④ 冰山冷热在「退潮替补」和「新龙」两处重复 ⇒ 修：买点侧全局同名去重（新龙优先）。
// ══════════════════════════════════════════════════════════════════════════════════════════
describe('tvrb · [EBB-20D] 退潮事件计数窗口 = 近 20 个交易日', function() {
  it('常量 = 20（用户「时间太短没有检查到10月13日那天？」）', function() {
    expect(EBB_EVENT_WINDOW_DAYS).toBe(20);
  });

  /** 造一条「退潮事件」：同题材、ebb=true */
  function ebbRow(date, prevDate) {
    return { date: date, prevDate: prevDate, leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true };
  }
  /** 造 20 个交易日（升序）：第 i 天 = 2026-09-01 起顺延的假日期，只为构造「第 N 个交易日前」 */
  function days(n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push('2026-09-' + String(i + 1).padStart(2, '0'));
    return out;
  }
  const EBB_CTX = {
    ready: true, leader: { name: '新华传媒', pct: 200, topic: 'AI应用' },
    leaderSuspended: true, leaderShare: null,
    siblingDragons: [], secondInfo: null, prevLeader: null, buyPicks: [], buyTrail: [], top5: []
  };

  it('★ 事件落在第 15 个交易日前（旧 10 天窗口看不到）⇒ 现在能看到 ⇒ 计为【二次确认】不是首次', function() {
    const d = days(20);
    // 第 15 天前（= 窗口内、但 10 天窗口外）的一次退潮事件
    const hist = [ebbRow(d[2], d[1])];
    const r = detectEbbDay(EBB_CTX, null, hist, null, d[0]);
    expect(r).not.toBeNull();                 // 停牌 ⇒ 触发退潮
    expect(r.phase).toBe('second');           // ← 20 天窗口看得到 ⇒ 二次确认
    expect(r.phaseTitle).toContain('二次确认');
  });

  it('★ 20 天内已有 2 次事件 ⇒ 命中「无第三次」⇒ 不判退潮（返回 null）', function() {
    const d = days(20);
    const hist = [ebbRow(d[2], d[1]), ebbRow(d[15], d[14])];
    expect(detectEbbDay(EBB_CTX, null, hist, null, d[0])).toBeNull();
  });

  it('窗口起点之前的事件不计入（windowFrom = 第 20 个交易日的日期）', function() {
    const d = days(22);
    // d[0] 是第 22 个交易日前 ⇒ 在窗口起点（d[2]）之前 ⇒ 不计入
    const hist = [ebbRow(d[0], '2026-08-31')];
    const r = detectEbbDay(EBB_CTX, null, hist, null, d[2]);
    expect(r).not.toBeNull();
    expect(r.phase).toBe('first');            // 窗口外 ⇒ 看不到 ⇒ 仍是首次
  });
});

describe('tvrb · [CORE-CAT] 题材按【核心词大类】认亲（文化传媒 ⇒ AI应用）', function() {
  // 用户口径：核心管理里「AI应用」这个大类的同义词包含「文化传媒」。
  const CORES = [
    { name: 'AI应用', synonyms: ['文化传媒', '影视院线', '短剧'] },
    { name: '机器人', synonyms: ['人形机器人', '减速器'] },
    { name: '电力', synonyms: ['风电'] }
  ];
  /** 10-22 实况：行上市细题材是「文化传媒」，落库历史行写的是「AI应用」 */
  const EBB_CTX = {
    ready: true, leader: { name: '新华传媒', pct: 214.3, topic: '文化传媒' },
    leaderSuspended: true, leaderShare: null,
    siblingDragons: [], secondInfo: null, prevLeader: null, buyPicks: [], buyTrail: [], top5: []
  };
  // 10-14 + 10-15 连续停牌（1 次事件，合并）+ 10-20 二次确认（1 次事件）= 2 次
  const HIST = [
    { date: '2026-10-14', prevDate: '2026-10-13', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
    { date: '2026-10-15', prevDate: '2026-10-14', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
    { date: '2026-10-16', prevDate: '2026-10-15', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: false },
    { date: '2026-10-19', prevDate: '2026-10-16', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: false },
    { date: '2026-10-20', prevDate: '2026-10-19', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true }
  ];
  const coreRes = makeCoreTopicResolver(CORES);

  it('★ [EBB-PHASE-KEY 2026-11-12] 不传大类映射也【不再】误报首次退潮：同一只总龙 ⇒ 同一周期', function() {
    // 上一版按【题材串】认亲 ⇒ 文化传媒 认不上 AI应用 ⇒ 计数被重置成 0 ⇒ 误报「首次退潮」。
    // [EBB-PHASE-KEY] 起改成「同一只总龙 **或** 同题材线」⇒ 这条就算不传 coreRes 也数得到 2 次事件
    //   ⇒ 与传了 coreRes 的结论一致（用户 11-12 口径：「二次分歧数的是同一只总龙的坏状态次数」，
    //     题材改名不该把计数清零 —— 11-05 落库「农业」、11-10 算出「羊字辈」正是同一件事）。
    expect(detectEbbDay(EBB_CTX, null, HIST)).toBeNull();
  });

  it('★ 传大类映射 ⇒ 文化传媒 ⇒ AI应用 ⇒ 20 日内已有 2 次事件 ⇒ 不再判退潮', function() {
    expect(detectEbbDay(EBB_CTX, null, HIST, coreRes)).toBeNull();
  });

  it('★ 标题也按大类渲染（不再出现「主线文化传媒」这样的细分串）', function() {
    // 只留 1 次事件（10-14/10-15 合并）+ 别把 10-20 放进来 ⇒ 仍会触发，但标题应写 AI应用
    const hist = HIST.filter(function(r) { return r.date < '2026-10-20'; });
    const r = detectEbbDay(EBB_CTX, null, hist, coreRes);
    expect(r).not.toBeNull();
    expect(r.leaderTopic).toBe('AI应用');
    expect(r.phaseTitle).toContain('AI应用');
    expect(r.phaseTitle).not.toContain('文化传媒');
  });

  it('大类归一也作用在 secondEbbTopicOfPrevDay（昨日二次确认的题材 = 大类名）', function() {
    const r = secondEbbTopicOfPrevDay(HIST, '2026-10-20', coreRes);
    expect(r).not.toBeNull();
    expect(r.topic).toBe('AI应用');
  });
});

describe('tvrb · [CYCLE] 切换日不判退潮（周期状态）', function() {
  const HIST = [
    { date: '2026-10-14', prevDate: '2026-10-13', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
    { date: '2026-10-15', prevDate: '2026-10-14', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
    { date: '2026-10-19', prevDate: '2026-10-16', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: false },
    { date: '2026-10-20', prevDate: '2026-10-19', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true }
  ];
  /** 10-22：总龙仍在停牌（占比也塌）——若照旧判，会重开一次退潮事件 */
  function ebbCtxOf() {
    return {
      ready: true, leader: { name: '新华传媒', pct: 214.3, topic: 'AI应用' },
      leaderSuspended: true, leaderShare: 2.0,
      siblingDragons: [{ name: '慈文传媒', rank: 2, isYizi: false, suspended: false }],
      secondInfo: null, prevLeader: null,
      // 退潮替补那两只（用户明确说「不该是九阳 + 冰山」）
      buyPicks: [
        { name: '九阳股份', code: '002242', topic: '大消费', pct: 137, rank20: 2 },
        { name: '冰山冷热', code: '000530', topic: '电子通信算力', pct: 74.4, rank20: 5 }
      ],
      buyTrail: [],
      top5: [
        { name: '新华传媒', code: '600825', topic: 'AI应用', pct: 214.3, rank20: 1 },
        { name: '九阳股份', code: '002242', topic: '大消费', pct: 137.0, rank20: 2 }
      ],
      newDragonPool: [
        { name: '新华传媒', code: '600825', topic: 'AI应用', pct: 214.3, rank20: 1, mainBoard: true },
        { name: '九阳股份', code: '002242', topic: '大消费', pct: 137.0, rank20: 2, mainBoard: true },
        { name: '慈文传媒', code: '002343', topic: '文化传媒', pct: 85.6, rank20: 3, mainBoard: true },
        { name: '新华文轩', code: '601811', topic: '文化传媒', pct: 79.8, rank20: 4, mainBoard: true },
        { name: '凡拓数创', code: '301313', topic: '数字孪生', pct: 78.5, rank20: 5, mainBoard: false },
        { name: '冰山冷热', code: '000530', topic: '电子通信算力', pct: 74.4, rank20: 6, mainBoard: true }
      ]
    };
  }
  const CORES = [{ name: 'AI应用', synonyms: ['文化传媒'] }];

  it('★ 切换日 ⇒ plan.ebb 恒 null（即使总龙停牌、占比也不达标）', function() {
    const plan = buildTopicVolRatioPlan([], new Map(), {
      ebbCtx: ebbCtxOf(),
      prevPrevDate: '2026-10-20',
      ebbHistory: HIST,
      top5HistoryEver: new Set(['新华传媒', '九阳股份']),
      coreTopics: CORES
    });
    expect(plan.switchDay).not.toBeNull();
    expect(plan.ebb).toBeNull();                    // ← 核心：切换日不判退潮
    expect(plan.ebbBuy).toBeNull();                 // ← 退潮替补不再输出（用户：「不该是九阳 + 冰山」）
    expect(plan.notes.join('\n')).toContain('今天【不再判退潮】');
  });

  it('★ 非切换日（同一份事实）⇒ 仍判退潮（确认上面那条是【切换日】在生效，不是别的原因）', function() {
    const plan = buildTopicVolRatioPlan([], new Map(), {
      ebbCtx: ebbCtxOf(),
      prevPrevDate: '2026-10-19',                     // ← 换成前两个交易日不是 10-20 ⇒ 不是切换日
      ebbHistory: HIST,
      top5HistoryEver: new Set(['新华传媒', '九阳股份']),
      coreTopics: CORES
    });
    expect(plan.switchDay).toBeNull();
    // 20 日内 2 次事件 ⇒ 无第三次 ⇒ 也不判退潮（这是「无第三次」在生效，与切换日无关）
    expect(plan.ebb).toBeNull();
  });
});

describe('tvrb · [NEW-DRAGON-08] 前八候选 + 只主板 / 非竞价一字 / 非停牌', function() {
  const EVER = new Set(['新华传媒', '九阳股份']);

  function cand(name, code, topic, rank20, over) {
    return Object.assign({
      name: name, code: code, topic: topic, pct: 100 - rank20, rank20: rank20, mainBoard: true
    }, over || {});
  }

  it('★ 前八：第 6 名也能当新龙（前五不够就顺延）', function() {
    const pool = [
      cand('新华传媒', '600825', 'AI应用', 1),
      cand('九阳股份', '002242', '大消费', 2),
      cand('慈文传媒', '002343', '文化传媒', 3),
      cand('新华文轩', '601811', '文化传媒', 4),
      cand('A5', '600005', 'AI应用', 5),
      cand('冰山冷热', '000530', '电子通信算力', 6)
    ];
    const r = pickNewDragon(pool, EVER, {
      oldTopic: 'AI应用', oldLeaderName: '新华传媒', windowDays: 20,
      coreRes: makeCoreTopicResolver([{ name: 'AI应用', synonyms: ['文化传媒'] }])
    });
    expect(r.pick).not.toBeNull();
    expect(r.pick.name).toBe('冰山冷热');
    expect(r.pick.rank20).toBe(6);
  });

  it('★ 非主板（创业板 301xxx）⇒ 排除，继续往下找', function() {
    const pool = [
      cand('新华传媒', '600825', 'AI应用', 1),
      cand('凡拓数创', '301313', '数字孪生', 2, { mainBoard: false }),
      cand('冰山冷热', '000530', '电子通信算力', 3)
    ];
    const r = pickNewDragon(pool, new Set(['新华传媒']), { oldTopic: 'AI应用', oldLeaderName: '新华传媒' });
    expect(r.pick.name).toBe('冰山冷热');
    expect(r.trail.find(function(t) { return t.name === '凡拓数创'; }).reason).toContain('非主板');
  });

  it('★ 竞价一字涨停 ⇒ 买不进，不能作新龙', function() {
    const pool = [
      cand('新华传媒', '600825', 'AI应用', 1),
      cand('一字票', '600066', '机器人', 2, { isYizi: true }),
      cand('冰山冷热', '000530', '电子通信算力', 3)
    ];
    const r = pickNewDragon(pool, new Set(['新华传媒']), { oldTopic: 'AI应用', oldLeaderName: '新华传媒' });
    expect(r.pick.name).toBe('冰山冷热');
    expect(r.trail.find(function(t) { return t.name === '一字票'; }).reason).toContain('一字');
  });

  it('★ 停牌 ⇒ 买不进，不能作新龙', function() {
    const pool = [
      cand('新华传媒', '600825', 'AI应用', 1),
      cand('停牌票', '600067', '机器人', 2, { suspended: true }),
      cand('冰山冷热', '000530', '电子通信算力', 3)
    ];
    const r = pickNewDragon(pool, new Set(['新华传媒']), { oldTopic: 'AI应用', oldLeaderName: '新华传媒' });
    expect(r.pick.name).toBe('冰山冷热');
    expect(r.trail.find(function(t) { return t.name === '停牌票'; }).reason).toContain('停牌');
  });

  it('★ 题材按大类认亲：文化传媒 = AI应用 ⇒ 同题材排除', function() {
    const pool = [
      cand('新华传媒', '600825', '文化传媒', 1),
      cand('慈文传媒', '002343', '文化传媒', 2)
    ];
    const r = pickNewDragon(pool, new Set(), {
      oldTopic: 'AI应用', oldLeaderName: '别的票',
      coreRes: makeCoreTopicResolver([{ name: 'AI应用', synonyms: ['文化传媒'] }])
    });
    expect(r.pick).toBeNull();
    expect(r.trail.every(function(t) { return !t.picked; })).toBe(true);
  });

  it('⛔ mainBoard / isYizi / suspended 缺省 ⇒ 不据此排除（§11 老调用方零行为变化）', function() {
    const pool = [{ name: '新票', code: '', topic: '机器人', pct: 50, rank20: 1 }];
    const r = pickNewDragon(pool, new Set(), { oldTopic: 'AI应用' });
    expect(r.pick).not.toBeNull();
    expect(r.pick.name).toBe('新票');
  });

  // ══ ★★ [PICK-GATE 2026-12-13 三修 用户口径] 前八候选的取票闸门：当天不在看板行内 ⇒ 不进候选 ══
  // 用户原话（6-12 沃格光电）：「它当天都不在早盘竞价看板的列表里」。
  // 病根：前八的白名单是「近 20 交易日看板行并集」⇒「窗口内某天上过屏、今天不在屏上」的票照样进候选。
  const HIST_G = [
    { date: '2026-10-14', prevDate: '2026-10-13', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
    { date: '2026-10-20', prevDate: '2026-10-19', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true }
  ];
  function planWith(pool) {
    return buildTopicVolRatioPlan([], new Map(), {
      ebbCtx: { ready: false, top5: [], newDragonPool: pool },
      prevPrevDate: '2026-10-20',
      ebbHistory: HIST_G,
      top5HistoryEver: new Set(['新华传媒']),
      top5HistoryDays: 20
    });
  }

  it('★ 闸门：前八里今天不在看板行的票被剔掉；剔空了就判不出（⛔ 不拿第 9 名顶）', function() {
    // 老龙一 新华传媒在历史榜 ⇒ 不是新龙；唯一候选 冰山冷热 今天不在看板 ⇒ 候选被剔空
    const p1 = planWith([
      cand('新华传媒', '600825', 'AI应用', 1),
      cand('冰山冷热', '000530', '电子通信算力', 2, { onBoard: false })
    ]);
    expect(p1.switchDay).not.toBeNull();
    expect(p1.newDragon).toBeNull();
    // §10 失败可分辨：说明必须写「是因为今天不在看板」，⛔ 不许糊成「数据未到」
    expect(p1.notes.join('\n')).toContain('今天不在早盘竞价看板行内');
  });

  it('★ 同一份事实只把 onBoard 改成 true ⇒ 照选（证明是闸门在生效，不是别的原因）', function() {
    const p2 = planWith([
      cand('新华传媒', '600825', 'AI应用', 1),
      cand('冰山冷热', '000530', '电子通信算力', 2, { onBoard: true })
    ]);
    expect(p2.newDragon.picks.map(function(p) { return p.name; })).toEqual(['冰山冷热']);
  });

  it('★ §10：onBoard 判不出（null / 缺省）⇒ 不闸，与前八旧行为逐字一致', function() {
    const p3 = planWith([
      cand('新华传媒', '600825', 'AI应用', 1),
      cand('冰山冷热', '000530', '电子通信算力', 2, { onBoard: null })
    ]);
    expect(p3.newDragon.picks.map(function(p) { return p.name; })).toEqual(['冰山冷热']);
  });
});

describe('tvrb · [SWITCH-DEDUPE] 买点侧同名去重（新龙优先）', function() {
  function hiBlock(topic, rank, names) {
    const members = names.map(function(n, i) {
      return m(n, { aucVolRatio: 60 - i, pct: 60 - i, code: '6000' + (i + 1) });
    });
    return block(topic, rank, members);
  }
  const HIST = [
    { date: '2026-10-14', prevDate: '2026-10-13', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true },
    { date: '2026-10-20', prevDate: '2026-10-19', leaderStock: '新华传媒', leaderTopic: 'AI应用', ebb: true }
  ];

  it('★ 冰山冷热同时落在【新龙】与常规题材里 ⇒ 常规块里那一只被剔除，只出现一次', function() {
    const topics = [
      hiBlock('AI应用', 1, ['新华传媒', '慈文传媒', 'A3', 'A4', 'A5', 'A6']),
      hiBlock('电子通信算力', 2, ['冰山冷热', 'C2', 'C3', 'C4', 'C5']),
      hiBlock('工业4.0', 3, ['宁波东力', 'D2', 'D3', 'D4', 'D5'])
    ];
    const dm = rankDragonsWithPctMap(topics, null);
    const plan = buildTopicVolRatioPlan(topics, dm, {
      ebbCtx: {
        ready: false,
        top5: [],
        newDragonPool: [
          { name: '新华传媒', code: '600825', topic: 'AI应用', pct: 214.3, rank20: 1, mainBoard: true },
          { name: '冰山冷热', code: '000530', topic: '电子通信算力', pct: 87.2, rank20: 2, mainBoard: true }
        ]
      },
      prevPrevDate: '2026-10-20',
      ebbHistory: HIST,
      top5HistoryEver: new Set(['新华传媒']),
      top5HistoryDays: 20
    });
    expect(plan.newDragon.picks.map(function(p) { return p.name; })).toEqual(['冰山冷热']);
    // 常规侧：老题材与新龙题材都被跳过 ⇒ 只剩工业4.0
    expect(plan.blocks).toHaveLength(1);
    expect(plan.blocks[0].picks[0].name).toBe('宁波东力');
    // 买点侧全局不重复
    const all = [];
    plan.blocks.forEach(function(b) { (b.picks || []).forEach(function(p) { all.push(p.name); }); });
    (plan.newDragon.picks || []).forEach(function(p) { all.push(p.name); });
    expect(all.filter(function(n) { return n === '冰山冷热'; })).toHaveLength(1);
  });
});

// ══════════════════════════════════════════════════════════════════════════════════════════
// ★★ 第二十九条 · 十日涨幅 · 在列次数候补（2026-10-24 用户口径）
//
// 用户原话（见 topic-vol-ratio-rules.js 里 RANGE10_BACKUP_TAG 上方那一段逐字注释）。
// 本组用例钉住六件事：
//   ① 排名【第二】的题材量比 < 25 ⇒ 整块作废（不列股票）+ 出候补那一只；
//   ② 排名【第一】的题材量比 < 25 ⇒ 空仓标语【保留】+ 灰化照旧 + 另外给一只候补（用户四答之①）；
//   ③ 候补票 = 十日涨幅前十 · 首次在列 · 与 20日涨幅总龙一不同题材（例 10-20 海洋王）；
//   ④ 选不出候补 ⇒ 不出那一行，说明区如实写「空仓 / 判不出」（§10）；
//   ⑤ 优先级：退潮兜底 / 切换日 / 分歧日 ⇒ 本规则一律不生效（⛔ 不许两条同时输出买点）；
//   ⑥ §10：在列次数没读到 ⇒ 【不作废】题材、不出候补，只留一条说明。
// ══════════════════════════════════════════════════════════════════════════════════════════
describe('tvrb · 第二十九条 十日涨幅 · 题材内选票（2026-11-17 口径）', function() {
  /** 造一个题材块：rows 按顺序给龙位 1..n（涨幅降序） */
  function topicOf(topic, rank, rows) {
    const ms = rows.map(function(r) {
      return m(r.name, { aucShare: 6, aucVolRatio: 20, code: r.code || '600000' });
    });
    return block(topic, rank, ms);
  }
  /** 龙位名册：题材内按序 1..n */
  function dmOf(topics) {
    const dm = new Map();
    topics.forEach(function(t) {
      t.members.forEach(function(x, i) {
        dm.set(x.name, { rank: i + 1, topic: t.topic, groupSize: t.members.length, pct: 20 });
      });
    });
    return dm;
  }
  function presence(cntObj) {
    const counts = new Map();
    Object.keys(cntObj).forEach(function(k) { counts.set(k, { cnt: cntObj[k] }); });
    return { counts: counts, coveredDays: 10 };
  }
  /** 20日涨幅总龙一（新华传媒 · 文化传媒）+ 非退潮 */
  function ebbCtxOf() {
    return {
      ready: true,
      leader: { name: '新华传媒', topic: '文化传媒', pct: 202.59 },
      leaderSuspended: false,
      leaderShare: 9,
      top5: [{ name: '新华传媒', topic: '文化传媒', pct: 202.59, rank20: 1 }],
      newDragonPool: [],
      siblingDragons: [],
      secondInfo: null
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 11-16 真实形状（用户 11-17 提出质疑的那一天）：
  //   排名第一 大消费   4 只  平均量比 25.61（≥ 25 达标 ⇒ 走常规）
  //   排名第二 AI应用   9 只  平均量比 16.62（< 25 ⇒ 本条触发，big 档 ⇒ 名额 2 只）
  //   十日前十（9:26 竞价口径 · 只主板）里 AI应用 正好两只：
  //     第 2 名 文投控股 +62.94%（10 次在列）
  //     第 6 名 北纬科技 +51.12%（2 次在列）
  //   ⇒ 新口径期望：AI应用 块保留，只选出【北纬科技】；
  //      文投控股因【10 次在列】不是首次/二次在列而被排除；
  //      名额 2 只但只有 1 只合格 ⇒ 只选 1 只，⛔ 不补位。
  // ═══════════════════════════════════════════════════════════════════════════
  const NOV16_POOL = [
    { name: '日出东方', code: '603366', topic: '大消费', pct: 66.55 },
    { name: '文投控股', code: '600715', topic: 'AI应用', pct: 62.94 },
    { name: '东方海洋', code: '002086', topic: '农业', pct: 57.56 },
    { name: '大东方', code: '600327', topic: '大消费', pct: 54.43 },
    { name: '天普股份', code: '605255', topic: '汽车零部件', pct: 53.95 },
    { name: '北纬科技', code: '002148', topic: 'AI应用', pct: 51.12 },
    { name: '闽发铝业', code: '002578', topic: '有色', pct: 50.59 },
    { name: '东方环宇', code: '603706', topic: '燃气', pct: 44.13 },
    { name: '锋龙股份', code: '002931', topic: '机器人概念', pct: 44.02 },
    { name: '阳光照明', code: '600261', topic: 'LED', pct: 38.67 }
  ];
  const NOV16_CNT = {
    日出东方: 3, 文投控股: 10, 东方海洋: 6, 大东方: 4, 天普股份: 5,
    北纬科技: 2, 闽发铝业: 4, 东方环宇: 5, 锋龙股份: 3, 阳光照明: 6
  };
  function nov16() {
    const consume = topicOf('大消费', 1, [
      { name: '日出东方', code: '603366' },
      { name: '大消费乙', code: '600101' },
      { name: '大消费丙', code: '600102' },
      { name: '大消费丁', code: '600103' }
    ]);
    consume.members.forEach(function(x) { x.aucVolRatio = 25.61; });
    const ai = topicOf('AI应用', 2, [
      { name: '文投控股', code: '600715' },
      { name: '北纬科技', code: '002148' },
      { name: 'AI应用丙', code: '600201' },
      { name: 'AI应用丁', code: '600202' },
      { name: 'AI应用戊', code: '600203' },
      { name: 'AI应用己', code: '600204' },
      { name: 'AI应用庚', code: '600205' },
      { name: 'AI应用辛', code: '600206' },
      { name: 'AI应用壬', code: '600207' }
    ]);
    ai.members.forEach(function(x) { x.aucVolRatio = 16.62; });
    return { topics: [consume, ai], dm: dmOf([consume, ai]) };
  }

  it('★★ 11-16：AI应用 9 只 ⇒ 题材内只选【北纬科技】（文投控股 10 次在列被排除；名额不足不补位）', function() {
    const f = nov16();
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: NOV16_POOL,
      range10Presence: presence(NOV16_CNT),
      ebbCtx: ebbCtxOf()
    });
    // ① 第二题材【不再整块作废】：两块都在（槽位照旧 heavy / light）
    expect(plan.blocks.map(function(b) { return b.block.topic; })).toEqual(['大消费', 'AI应用']);
    expect(plan.buy.light).toBe(plan.blocks[1]);
    expect(plan.blocks[1].topicVolWeakGray).toBeFalsy();      // 有票 ⇒ 不是灰块
    // ② 只选北纬科技（首次优先 → 无首次 → 二次在列取 1 只；名额 2 只但【不补位】）
    expect(plan.blocks[1].picks.map(function(p) { return p.name; })).toEqual(['北纬科技']);
    // ③ 文投控股【不选】：它在第 2 名，但 10 次在列，不是首次/二次在列
    expect(plan.buyNames.has('文投控股')).toBe(false);
    expect(plan.buyNames.has('北纬科技')).toBe(true);
    // ④ ⛔ 本轮不产出「全市场候补」块（有票可选 ⇒ 不需要替代方案）
    expect(plan.range10Backup).toBeNull();
    expect(plan.buy.range10Backup).toBeNull();
    // ⑤ 说明区必须能逐只核对：写清名字、名次、在列次数、名额、不补位
    const notes = plan.notes.join('\n');
    expect(notes).toContain('AI应用');
    expect(notes).toContain('16.62');
    expect(notes).toContain('文投控股');
    expect(notes).toContain('北纬科技');
    expect(notes).toContain('不补位');
    expect(notes).toContain('收盘口径');
  });

  it('★ 名额按第二条档位：4~8 只 ⇒ 1 只（即使前十里有 2 只合格）', function() {
    // 第二题材 5 只 ⇒ mid 档 ⇒ 名额 1；十日前十里有它两只（都首次在列）
    const first = topicOf('强题材', 1, [
      { name: '强一', code: '600401' }, { name: '强二', code: '600402' },
      { name: '强三', code: '600403' }, { name: '强四', code: '600404' }
    ]);
    first.members.forEach(function(x) { x.aucVolRatio = 60; });
    const mid = topicOf('中题材', 2, [
      { name: '中甲', code: '600501' }, { name: '中乙', code: '600502' },
      { name: '中丙', code: '600503' }, { name: '中丁', code: '600504' },
      { name: '中戊', code: '600505' }
    ]);
    mid.members.forEach(function(x) { x.aucVolRatio = 8.88; });
    const pool = [
      { name: '中甲', code: '600501', topic: '中题材', pct: 90 },
      { name: '中乙', code: '600502', topic: '中题材', pct: 85 },
      { name: '其余一', code: '600601', topic: '其它', pct: 80 },
      { name: '其余二', code: '600602', topic: '其它', pct: 70 },
      { name: '其余三', code: '600603', topic: '其它', pct: 60 },
      { name: '其余四', code: '600604', topic: '其它', pct: 50 },
      { name: '其余五', code: '600605', topic: '其它', pct: 40 },
      { name: '其余六', code: '600606', topic: '其它', pct: 30 },
      { name: '其余七', code: '600607', topic: '其它', pct: 20 },
      { name: '其余八', code: '600608', topic: '其它', pct: 10 }
    ];
    const plan = buildTopicVolRatioPlan([first, mid], dmOf([first, mid]), {
      range10Rows: pool,
      range10Presence: presence({ 中甲: 1, 中乙: 1 }),
      ebbCtx: ebbCtxOf()
    });
    expect(plan.blocks[1].block.topic).toBe('中题材');
    // mid 档名额 1 ⇒ 只取名次最靠前的【中甲】；⚠️ 不是「两只都选」
    expect(plan.blocks[1].picks.map(function(p) { return p.name; })).toEqual(['中甲']);
    expect(plan.notes.join('\n')).toContain('4~8');
  });

  it('★ 首次在列优先：十日前十有「首次」（第 9 名）与「二次」（第 3 名）⇒ 选首次那只', function() {
    const f = nov16();
    // 把北纬科技（第 6 名）换成「二次在列的第 3 名」，另加一只首次在列的第 9 名
    const pool = NOV16_POOL.map(function(p) {
      if (p.name === '北纬科技') return Object.assign({}, p, { pct: 58.00 });
      return p;
    }).concat([{ name: 'AI应用丙', code: '600201', topic: 'AI应用', pct: 39.00 }]);
    const cnt = Object.assign({}, NOV16_CNT, { AI应用丙: 1 });
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: pool,
      range10Presence: presence(cnt),
      ebbCtx: ebbCtxOf()
    });
    // 北纬科技 = 二次在列（第 3 名）；AI应用丙 = 首次在列（第 10 名左右）
    // ⇒ 首次优先：AI应用丙 排在前面，名额 2 只 ⇒ 两只都要（首次 + 二次）
    expect(plan.blocks[1].picks.map(function(p) { return p.name; })).toEqual(['AI应用丙', '北纬科技']);
    expect(plan.notes.join('\n')).toContain('首次');
  });

  it('★ 一字票在本题材内被选中 ⇒ 照选 + 挂【竞价一字涨停 · 等下杀买】（⛔ 不顺延下一龙位）', function() {
    const f = nov16();
    // 北纬科技当天竞价一字涨停
    f.topics[1].members.forEach(function(x) {
      if (x.name === '北纬科技') { x.isYizi = true; x.aucPct = 10.00; }
    });
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: NOV16_POOL,
      range10Presence: presence(NOV16_CNT),
      ebbCtx: ebbCtxOf()
    });
    const picked = plan.blocks[1].picks;
    expect(picked.map(function(p) { return p.name; })).toEqual(['北纬科技']);
    expect(picked[0].auctionYiziTag).toBe(AUCTION_YIZI_WAIT_TAG);
    // ⛔ 不许顺延到 AI应用丙（它根本没进前十 —— 顺延就是「用更弱的票顶掉最强的票」）
    expect(plan.buyNames.has('AI应用丙')).toBe(false);
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 灰块：本题材内选不出任何合格票 ⇒ 块【保留】+ 整块灰化 + 旧的全局候补块照旧产出
  // ═══════════════════════════════════════════════════════════════════════════
  function twoTopicsWithPool(secondRows, secondVr) {
    const a = topicOf('强题材', 1, [
      { name: '强一', code: '600100' }, { name: '强二', code: '600101' },
      { name: '强三', code: '600102' }, { name: '强四', code: '600103' }
    ]);
    a.members.forEach(function(x) { x.aucVolRatio = 60; });
    const b = topicOf('房地产', 2, secondRows);
    b.members.forEach(function(x) { x.aucVolRatio = secondVr; });
    return { topics: [a, b], dm: dmOf([a, b]) };
  }
  const HOUSE = [
    { name: '房地产一', code: '600200' }, { name: '房地产二', code: '600201' },
    { name: '房地产三', code: '600202' }, { name: '房地产四', code: '600203' }
  ];
  /** 十日前十全是别的题材 + 海洋王（第 7 名 · 首次在列）⇒ 旧候补通道能选它 */
  const POOL = [
    { name: '九阳股份', code: '002242', topic: '家电', pct: 80.99 },
    { name: '慈文传媒', code: '002343', topic: 'AI视频', pct: 79.20 },
    { name: '新华传媒', code: '600825', topic: '文化传媒', pct: 61.43 },
    { name: '冰山冷热', code: '000530', topic: '冰雪产业', pct: 56.81 },
    { name: '吉大正元', code: '003029', topic: 'AI应用', pct: 48.00 },
    { name: '莱美药业', code: '300006', topic: '医药', pct: 46.23 },
    { name: '百洋股份', code: '002696', topic: '水产品', pct: 45.07 },
    { name: '海洋王', code: '002724', topic: 'LED', pct: 29.51 },
    { name: '京城股份', code: '600860', topic: '机器人概念', pct: 27.26 },
    { name: '东安动力', code: '600178', topic: '飞行汽车', pct: 25.10 },
    { name: '金奥博', code: '002917', topic: '并购重组', pct: 23.96 }
  ];
  const CNT = {
    九阳股份: 9, 慈文传媒: 6, 新华传媒: 8, 冰山冷热: 4, 吉大正元: 2, 莱美药业: 4,
    百洋股份: 6, 海洋王: 1, 京城股份: 1, 东安动力: 1, 金奥博: 4
  };

  it('⛔ 十日前十【没有一只本题材的票】⇒ 灰块（块保留 + 整块灰化 + 不开新仓）+ 旧候补照旧产出', function() {
    const f = twoTopicsWithPool(HOUSE, 7.47);
    // 四只房地产票都在池子里但涨幅极低（名次 12+）⇒ 确定「一只都没进前十」（不是判不出）
    const pool = POOL.concat(HOUSE.map(function(x, i) {
      return { name: x.name, code: x.code, topic: '房地产', pct: 20 - i };
    }));
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: pool,
      range10Presence: presence(CNT),
      ebbCtx: ebbCtxOf()
    });
    // ① 灰块：块【在】、整块灰化、每只票【不开新仓】
    expect(plan.blocks.map(function(b) { return b.block.topic; })).toEqual(['强题材', '房地产']);
    expect(plan.blocks[1].topicVolWeakGray).toBe(true);
    const grayPicks = plan.blocks[1].picks;
    expect(grayPicks.length).toBeGreaterThan(0);
    grayPicks.forEach(function(p) {
      expect(p.buyActionTag).toBe(SECOND_TOPIC_VOLWEAK_NO_BUY_TAG);
      expect(p.holdTag).toBe('');
      expect(p.position).toBe('');
    });
    // ② 灰块的票【不进买点名单】（今天不买 ⇒ 卖点侧不许标【持有】）
    grayPicks.forEach(function(p) { expect(plan.buyNames.has(p.name)).toBe(false); });
    // ③ 旧的全局十日涨幅候补【照旧产出】= 海洋王（第 7 名 · 首次在列 · ≠ 总龙一题材）
    expect(plan.range10Backup).toBeTruthy();
    expect(plan.range10Backup.picks.map(function(p) { return p.name; })).toEqual(['海洋王']);
    // ★★ [R29-TOPIC-GATE 2026-11-29 用户口径] 海洋王所在题材【LED】不在这批入选题材块里
    //   ⇒ 只数 / 平均量比【判不出】⇒ 用户口径「不知道达不达标，灰化处理就行」：
    //   块【照常出】、这一行灰化 + 标签、不选、不进买点名单（⛔ 不是删块、也不是照买）。
    expect(plan.range10Backup.picks[0].buyActionTag).toBe(R29_TOPIC_GATE_NO_BUY_TAG);
    expect(plan.range10Backup.picks[0].noBuyRowGray).toBe(true);
    expect(plan.range10Backup.picks[0].range10TopicGate).toBe('unknown');
    expect(plan.buyNames.has('海洋王')).toBe(false);
    // ④ 说明区点名「灰块」+ 原因
    const notes = plan.notes.join('\n');
    expect(notes).toContain('灰色块');
    expect(notes).toContain('房地产');
    expect(notes).toContain('7.47');
    expect(notes).toContain(SECOND_TOPIC_VOLWEAK_NO_BUY_TAG);
  });

  it('⛔ 十日前十【有本题材的票、但不是首次/二次在列】⇒ 同样是灰块', function() {
    const f = twoTopicsWithPool(HOUSE, 7.47);
    const pool = [{ name: '房地产一', code: '600200', topic: '房地产', pct: 90 }].concat(POOL);
    const cnt = Object.assign({}, CNT, { 房地产一: 5 });     // 5 次在列 ⇒ 不合格
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: pool,
      range10Presence: presence(cnt),
      ebbCtx: ebbCtxOf()
    });
    expect(plan.blocks[1].topicVolWeakGray).toBe(true);
    expect(plan.blocks[1].picks[0].buyActionTag).toBe(SECOND_TOPIC_VOLWEAK_NO_BUY_TAG);
    expect(plan.buyNames.has('房地产一')).toBe(false);
    expect(plan.range10Backup).toBeTruthy();                  // 旧候补照旧并存
    const notes = plan.notes.join('\n');
    expect(notes).toContain('房地产一');
    expect(notes).toContain('5次在列');
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // §10 判不出：⛔ 绝不「拿没数据当成没票」去灰掉一个题材
  // ═══════════════════════════════════════════════════════════════════════════
  it('§10：本题材的票【一只都不在十日涨幅名单里】⇒ 判不出 ⇒ 保持原规则（⛔ 不灰块、不出候补）', function() {
    const f = twoTopicsWithPool(HOUSE, 7.47);
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: POOL,                 // 池子里没有任何「房地产X」
      range10Presence: presence(CNT),
      ebbCtx: ebbCtxOf()
    });
    expect(plan.blocks).toHaveLength(2);
    expect(plan.blocks[1].topicVolWeakGray).toBeFalsy();
    expect(plan.blocks[1].picks.every(function(p) {
      return p.buyActionTag !== SECOND_TOPIC_VOLWEAK_NO_BUY_TAG;
    })).toBe(true);
    expect(plan.range10Backup).toBeNull();
    const notes = plan.notes.join('\n');
    expect(notes).toContain('未校验');
    expect(notes).toContain('判不出');
  });

  it('§10：在列次数没读到 ⇒ 保持原规则、不灰块、不出候补，只留一条说明', function() {
    const f = twoTopicsWithPool(HOUSE, 7.47);
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: POOL,
      range10Presence: null,             // 数据未到
      ebbCtx: ebbCtxOf()
    });
    expect(plan.blocks).toHaveLength(2);                       // ⛔ 不因为一次数据缺口白扔一个题材
    expect(plan.blocks[1].block.topic).toBe('房地产');
    expect(plan.blocks[1].topicVolWeakGray).toBeFalsy();
    expect(plan.range10Backup).toBeNull();
    expect(plan.notes.join('\n')).toContain('保持原规则');
  });

  it('§10：池子与屏幕对不上（补位行未就绪）⇒ 保持原规则、不灰块、不出候补，且说明缺口', function() {
    const f = twoTopicsWithPool(HOUSE, 7.47);
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: POOL,
      range10Complete: false,            // ← 采集层：补位数据未就绪
      range10Presence: presence(CNT),
      ebbCtx: ebbCtxOf()
    });
    expect(plan.blocks).toHaveLength(2);
    expect(plan.blocks[1].topicVolWeakGray).toBeFalsy();
    expect(plan.range10Backup).toBeNull();
    const notes = plan.notes.join('\n');
    expect(notes).toContain('保持原规则');
    expect(notes).toContain('补位行');
  });

  it('§11：调用方没传十日涨幅池 ⇒ 与旧行为逐字一致（不灰块、不出候补、不加说明）', function() {
    const f = twoTopicsWithPool(HOUSE, 7.47);
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, { ebbCtx: ebbCtxOf() });
    expect(plan.blocks).toHaveLength(2);
    expect(plan.blocks[1].topicVolWeakGray).toBeFalsy();
    expect(plan.range10Backup).toBeNull();
    expect(plan.notes.join('\n')).not.toContain('十日涨幅');
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 优先级与互斥
  // ═══════════════════════════════════════════════════════════════════════════
  it('★★ 第一题材 < 25 ⇒ 第二题材整条线不启用：不列入、不换票、也不出十日涨幅候补', function() {
    // ⚠️ 题材按平均竞价量比降序入选 ⇒ 第一题材 < 25 时第二题材必然 ≤ 它，
    //   「第一不达标 + 第二达标」在构造上不存在 ⇒ 这里造「第一 21.17 / 第二 14.59」（10-28 实盘形状）。
    const f = twoTopicsWithPool(HOUSE, 14.59);
    f.topics[0].members.forEach(function(x) { x.aucVolRatio = 21.17; });
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: POOL,
      range10Presence: presence(CNT),
      ebbCtx: ebbCtxOf()
    });
    expect(plan.blocks.map(function(b) { return b.block.topic; })).toEqual(['强题材']);
    expect(plan.buy.light).toBeNull();
    expect(plan.range10Backup).toBeNull();
    expect(plan.buy.range10Backup).toBeNull();
    expect(plan.buyNames.has('海洋王')).toBe(false);          // 10-28 的【杰克科技】就是这一行，用户否掉
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.cashAlert.detail).not.toContain('十日周期候补');
    expect(plan.blocks[0].picks[0].buyActionTag).toBe(CASH_NO_BUY_TAG);
    const notes = plan.notes.join('\n');
    expect(notes).toContain('排名第二题材的整体前提');
    expect(notes).toContain('21.17');
    expect(notes).toContain('十日涨幅候补本次不启用');
  });

  it('优先级：退潮兜底日（首次退潮）⇒ 本规则不生效（只灰化，不灰块）', function() {
    const f = nov16();
    const ctx = ebbCtxOf();
    ctx.leaderSuspended = true;         // 总龙停牌 ⇒ 退潮首日
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: NOV16_POOL,
      range10Presence: presence(NOV16_CNT),
      ebbCtx: ctx
    });
    expect(plan.ebb).toBeTruthy();
    expect(plan.range10Backup).toBeNull();
    expect(plan.blocks).toHaveLength(2);
    expect(plan.blocks[1].topicVolWeakGray).toBeFalsy();
  });

  it('互斥（或）：量比 < 25 ⇒ 走第二十九条题材内选票，第三条的「龙一进前十」闸门【不参与】', function() {
    // 北纬科技是 AI应用 的龙二（龙一 = 文投控股），龙一确实进了前十（第 2 名）——
    //   但本条走的是题材内选票，⛔ 不该出现第三条闸门那两句「通过 / 不入选」的说明。
    const f = nov16();
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: NOV16_POOL,
      range10Presence: presence(NOV16_CNT),
      ebbCtx: ebbCtxOf()
    });
    const notes = plan.notes.join('\n');
    expect(notes).not.toContain('排名第二题材的入选条件');
    expect(notes).toContain('题材内选票');
  });

  // ★★ [CASE-1123-HAILI 2026-11-26 用户报障] 11-23 半导体（6 只、量比 11.54）走第二十九条
  //   选出「海立股份」（十日涨幅第 10 名 + 二次在列），但块内文案照抄了龙位口径 ⇒
  //   被读成「龙位第 3 名被选、第 1/2 名被跳过」。文案必须与判定一致：
  //   ⛔ 不许出现「按龙位从高到低依次取票」「并按它选股」，必须写「不按龙位取票」。
  it('★ [CASE-1123-HAILI] 第二十九条通道的块内文案必须写「不按龙位取票」', function() {
    const f = nov16();
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: NOV16_POOL,
      range10Presence: presence(NOV16_CNT),
      ebbCtx: ebbCtxOf()
    });
    const blk = plan.blocks[1];
    const blkNotes = (blk.notes || []).join('\n');
    const blkReason = String(blk.reason || '');
    // ① 基础说明（reason / notes）不能再写龙位取票
    expect(blkReason).not.toContain('按【龙一 → 龙二 → …】');
    expect(blkNotes).not.toContain('按龙位从高到低依次取票');
    // ② 必须点名第二十九条 + 明确「不按龙位」
    expect(blkReason).toContain('第二十九条');
    expect(blkReason).toContain('不按龙位取票');
    expect(blkNotes).toContain('第二十九条 · 题材量比不达标');
    expect(blkNotes).toContain('不按龙位取票');
    // ③ 龙位说明里那句「并按它选股」同样不许出现（该通道根本不是按龙位选）
    expect(blkNotes).not.toContain('并按它选股');
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 9:26 竞价口径：名次按早上那一刻算（不是收盘）
  // ═══════════════════════════════════════════════════════════════════════════
  it('★ 9:26 口径：同一份池子换竞价涨幅 ⇒ 前十成员跟着变，选票也跟着变', function() {
    const f = nov16();
    // 池子里补一只 AI应用丙（收盘口径涨幅很低 ⇒ 不在前十；9:26 那一刻冲到第 9 名）
    const pool = NOV16_POOL.concat([{ name: 'AI应用丙', code: '600201', topic: 'AI应用', pct: 20.00 }]);
    const cnt = Object.assign({}, NOV16_CNT, { AI应用丙: 1 });
    // ① 不给 pctMap ⇒ 收盘口径：AI应用丙 第 11 名开外 ⇒ 只剩北纬科技（二次在列）合格
    const closePlan = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: pool, range10Presence: presence(cnt), ebbCtx: ebbCtxOf()
    });
    expect(closePlan.blocks[1].picks.map(function(p) { return p.name; })).toEqual(['北纬科技']);
    // ② 给 9:26 口径：AI应用丙 39.50 冲到第 9 名且首次在列 ⇒ 首次优先，它排在前面
    const auc = new Map();
    pool.forEach(function(p) { auc.set(p.name, { pct: p.pct }); });
    auc.set('AI应用丙', { pct: 39.50 });
    const plan926 = buildTopicVolRatioPlan(f.topics, f.dm, {
      range10Rows: pool, range10Presence: presence(cnt), ebbCtx: ebbCtxOf(), pctMap: auc
    });
    expect(plan926.blocks[1].picks.map(function(p) { return p.name; })).toEqual(['AI应用丙', '北纬科技']);
    // ③ 文案必须标注口径时间（⛔ 不冒充收盘口径）
    expect(plan926.notes.join('\n')).toContain('9:26 竞价口径');
  });

  it('规则手册里有第二十九条，且写明门槛 / 题材内选票 / 名额 / 灰块', function() {
    const lines = buildTvrbRulesLines();
    const line = lines.filter(function(s) { return s.indexOf('二十九、【十日涨幅 · 题材内选票】') === 0; })[0];
    expect(line).toBeTruthy();
    expect(line).toContain(String(TVRB_CASH_ALERT_AVG_VR));
    expect(line).toContain('首次在列');
    expect(line).toContain('二次在列');
    expect(line).toContain('灰色块');
    expect(line).toContain('不补位');
    expect(line).toContain('海洋王');
    expect(line).toContain(RANGE10_BACKUP_TAG);
  });
});

// ============================================================================
// [TVRB-926-DRIFT 2026-10-24 用户口径] 「早上 9:26 龙位」与「收盘龙位」不一致时，
// 买点侧说明区必须讲清楚：为什么收盘回看时不选那只看似更靠前的票。
//
// 真实事故（用户 9-24 报障）：「买点侧房地产的选华远控股龙五，为什么不选世联行龙二呢？
//   是因为早上的龙位和收盘的龙位不同变化了吗？」
// 实测 9-24 房地产 6 只（→ mid，只取 1 只）：
//   9:26 口径：大亚圣象 龙一（竞价 +10.03% 一字，买不进已顺延）→ 华远控股 龙二 → 我爱我家 龙三
//              → 世联行 龙四 → 三峡新材 龙五 → 绿地控股 龙六
//   收盘口径：大亚圣象 龙一、世联行 龙二、…、华远控股 龙五
//   ⇒ 选股用 9:26（早上那一刻），所以取的是华远控股；不是「按竞价量比高低选股」。
// ============================================================================
describe('tvrb · 早盘 9:26 龙位 vs 收盘龙位 的差异说明（9-24 房地产）', function() {
  /** 收盘口径龙位名册（带 topic，drift 说明要求「同题材才可比」） */
  function closeMap(entries) {
    const map = new Map();
    entries.forEach(function(e) {
      map.set(e[0], { rank: e[1], topic: '房地产', groupSize: 6, pct: e[2] === undefined ? 20 : e[2] });
    });
    return map;
  }

  // ★★ [YIZI-NO-SHIFT 2026-11-20] 本组夹具从 9-24 真实的 6 只扩到 10 只（big 档 ⇒ 取 2 只）：
  //   一字【照选】之后 9-24 那只龙一 大亚圣象 自己就进买点了，而它在两个口径下都是【龙一】
  //   ⇒ 单看它「两个口径完全一致」⇒ 按 §11 说明区一个字都不该写，漂移说明就没人验了。
  //   扩到 big 档让【龙一 + 龙二】同时进买点：龙二 华远控股 9:26 是第 2、收盘掉到第 5
  //   ⇒ 漂移真的发生 ⇒ `_appendDragonDriftNote` 的两个口径并列才有落脚点（口径本身一行未改）。
  const names = ['大亚圣象', '世联行', '我爱我家', '三峡新材', '华远控股', '绿地控股',
    '荣盛发展', '金科股份', '中南建设', '阳光城'];
  const b = block('房地产', 1, names.map(function(n) { return m(n, { aucVolRatio: 20 }); }));
  // 龙一 大亚圣象 = 竞价一字（★ 现在【照选】+ 挂「等下杀买」，⛔ 不再顺延）
  // ⚠️ 直接改 isYizi 时【必须同时】把竞价涨幅写成涨停幅度：标签判据读的是 aucPct（`m()` 的
  //    isYizi 自动补只对构造时生效，事后赋值绕不过去 —— 这里踩过一次）。
  b.members[0].isYizi = true;
  b.members[0].aucPct = 10;

  // 9:26 口径（早上那一刻）
  const buyDm = closeMap([
    ['大亚圣象', 1, 54.74], ['华远控股', 2, 35.21], ['我爱我家', 3, 32.08],
    ['世联行', 4, 29.29], ['三峡新材', 5, 20.00], ['绿地控股', 6, 13.64],
    ['荣盛发展', 7, 11.00], ['金科股份', 8, 9.00], ['中南建设', 9, 7.00], ['阳光城', 10, 5.00]
  ]);
  // 收盘口径（15:00 后 T 腿被换成收盘涨幅 ⇒ 组内重排）
  const closeDm = closeMap([
    ['大亚圣象', 1, 41.00], ['世联行', 2, 36.40], ['我爱我家', 3, 24.91],
    ['三峡新材', 4, 21.93], ['华远控股', 5, 20.18], ['绿地控股', 6, 8.33],
    ['荣盛发展', 7, 7.00], ['金科股份', 8, 5.00], ['中南建设', 9, 3.00], ['阳光城', 10, 1.00]
  ]);

  const plan = buildTopicVolRatioPlan([b], closeDm, { buyDragonMap: buyDm, pctMap: buyDm });

  it('选股按【早上 9:26 龙位】：龙一竞价一字 ⇒ 【照选 + 打标签】，⛔ 不再顺延到龙二', function() {
    const blk = plan.blocks[0];
    expect(blk.tier).toBe('big');
    expect(blk.pickCount).toBe(2);
    // ★ [YIZI-NO-SHIFT 2026-11-20] 旧口径「龙一一字买不进 ⇒ 顺延取龙二 华远控股、世联行」已废除：
    //   一字照选占一档 ⇒ 取到的就是【龙一 大亚圣象 + 龙二 华远控股】。
    expect(blk.picks.map(function(p) { return p.name; })).toEqual(['大亚圣象', '华远控股']);
    // 行上的龙标 / 十日涨幅也必须是 9:26 那一个（§6：龙标与选股同一口径）
    expect(blk.picks.map(function(p) { return p.dragonLabel; })).toEqual(['龙一', '龙二']);
    expect(blk.picks[0].pct).toBe(54.74);
    expect(blk.picks[0].auctionYiziTag).toBe(AUCTION_YIZI_WAIT_TAG);
  });

  // ★★ [TVRB-926-FACT 2026-10-24 用户口径] 说明区只写【口径时间 + 涨幅 + 第几名】，⛔ 不解释。
  //   用户原话：「所以你在说明文字那里说明，它排名第几名（我说有入选的时候）你不要解释，
  //   在上面说明时间他们的涨幅是多少排名第几就行了」。
  it('说明区只摆事实：两个口径的【涨幅 + 第几名】并列，且不写原因', function() {
    const txt = plan.blocks[0].notes.join('\n');
    // ① 9:26 竞价口径：被选中的两只，带涨幅 + 名次
    expect(txt).toContain('〔9:26 竞价口径〕');
    expect(txt).toContain('大亚圣象 +54.74% 第 1 名（选入）');
    expect(txt).toContain('华远控股 +35.21% 第 2 名（选入）');
    // ② 收盘口径：华远控股 从第 2 掉到第 5 —— 这正是用户复盘时会追问的那处差异
    expect(txt).toContain('〔收盘口径〕');
    expect(txt).toContain('华远控股 +20.18% 第 5 名');
    // ③ ⛔ 不许解释（上一版被用户否掉的那几段：根因 / 第二十三条 / 「没有选错票」/「不是按量比」）
    expect(txt).not.toContain('第二十三');
    expect(txt).not.toContain('没有选错票');
    expect(txt).not.toContain('不是按');
  });

  it('§11：两个口径完全一致时，一个字都不多写', function() {
    const same = buildTopicVolRatioPlan([b], buyDm, { buyDragonMap: buyDm, pctMap: buyDm });
    const txt = same.blocks[0].notes.join('\n');
    expect(txt).not.toContain('本题材龙位');
    expect(txt).not.toContain('收盘口径');
  });

  it('§10：收盘名册缺失 / 空 ⇒ 不发声（不猜「它收盘是第几名」）', function() {
    const emptyClose = buildTopicVolRatioPlan([b], new Map(), { buyDragonMap: buyDm, pctMap: buyDm });
    expect(emptyClose.blocks[0].notes.join('\n')).not.toContain('本题材龙位');
  });
});

// ============================================================================
// [SECOND-LEADER-10 2026-10-24 用户口径] 排名第二的入选题材：它的【龙一】必须进入当天
// 十日涨幅前十（9:26 竞价口径）—— 用户本轮新增的第二个入选条件。
//
// 用户原话：
//   「排名第二的题材规则，还需要完善下，添加规则，这个题材的龙一是否进入当天的10日涨幅前十？
//     如果没进入，也不能选，只选排名第一的那个题材股票」
//   「连它的龙一都没有进入当天的十日涨幅，说明没有带动性，后续基本上涨概率不大，风险很高。」
//   「平均量比符合，题材龙一进入当天十日涨幅前十（竞价口径），只有满足这个条件。才能入选买点侧。」
//
// ★ 9-24 真实数据核查结论（直接查库算出来的，见提交说明）：
//   大亚圣象 9:26 竞价口径 = 54.74% ⇒ 主板【第 7 名】（进了前十）；
//   收盘口径 = 41.00% ⇒ 主板【第 11 名】（用户看到的就是这个）。
//   ⇒ 9-24 房地产的龙一【达标】，新规【不改变】当日结果（仍选 9:26 的龙二 华远控股）。
//   本组单测因此用「造出来的池子」覆盖「没进前十」的那条分支。
// ============================================================================
describe('tvrb · [SECOND-LEADER-10] 排名第二题材：龙一必须进当天十日涨幅前十', function() {
  const FIRST = '强题材';
  const SECOND = '房地产';
  const THIRD = '备选题材';

  function topicOf(name, rank, vr) {
    const names = [name + '一', name + '二', name + '三', name + '四'];
    const ms = names.map(function(n, i) {
      return m(n, { aucVolRatio: vr, aucShare: 6, code: '6002' + String(rank * 10 + i).padStart(2, '0') });
    });
    return { b: block(name, rank, ms), names: names };
  }

  const T1 = topicOf(FIRST, 1, 60);
  const T2 = topicOf(SECOND, 2, 40);   // 量比 40 ≥ 25 ⇒ 走不到「量比太小作废」那条路
  const T3 = topicOf(THIRD, 3, 30);    // 用来证明「不顺延到排名第三」

  const dm = new Map();
  [T1, T2, T3].forEach(function(t) {
    t.names.forEach(function(n, i) {
      dm.set(n, { rank: i + 1, topic: '', groupSize: 4, pct: 20 });
    });
  });

  /**
   * 造一个 12 只主板票的十日涨幅池（pct 递减 ⇒ 名次 = 位置），把【房地产一】放在 leadRank 位。
   * @param {number} leadRank 房地产一的名次（1 起；> 10 ⇒ 没进前十）
   * @param {boolean} [omitLead] true ⇒ 池子里干脆不放房地产一（模拟「判不出」）
   */
  function poolOf(leadRank, omitLead) {
    const list = [];
    for (let i = 1; i <= 12; i++) {
      const isLead = (i === leadRank) && !omitLead;
      list.push({
        name: isLead ? SECOND + '一' : ('外票' + i),
        code: isLead ? '600801' : ('6009' + String(i).padStart(2, '0')),
        topic: isLead ? SECOND : '其它',
        pct: 100 - i
      });
    }
    return list;
  }

  const TOPICS = [T1.b, T2.b, T3.b];

  it('★ 龙一没进前十（第 11 名）⇒ 第二题材【不入选】，且⛔ 不顺延到排名第三', function() {
    const plan = buildTopicVolRatioPlan(TOPICS, dm, { range10Rows: poolOf(11) });
    expect(plan.blocks).toHaveLength(1);
    expect(plan.blocks[0].block.topic).toBe(FIRST);
    expect(plan.buy.light).toBeNull();          // 槽位必须一起重建（⛔ 不留幽灵块）
    expect(plan.buy.heavy).toBe(plan.blocks[0]);
    const txt = plan.notes.join('\n');
    expect(txt).toContain('排名第二题材的入选条件');
    expect(txt).toContain('没有进入前十');
    expect(txt).toContain('第 11 名');
    // 用户要求原句入文案
    expect(txt).toContain('连它的龙一都没有进入当天的十日涨幅，说明没有带动性，后续基本上涨概率不大，风险很高');
    expect(txt).toContain('只选排名第一的题材【' + FIRST + '】');
    // ⛔ 不顺延：第三题材不得顶上来
    expect(plan.blocks.map(function(b) { return b.block.topic; })).not.toContain(THIRD);
    // 也不许报「只有 1 个题材满足条件」（那是「今天本来就没第二个」的读法，与事实相反）
    expect(txt).not.toContain('当日只有 1 个题材满足条件');
  });

  it('★ 龙一进了前十（第 5 名）⇒ 两个题材都入选，并留一条「通过」事实供核对', function() {
    const plan = buildTopicVolRatioPlan(TOPICS, dm, { range10Rows: poolOf(5) });
    expect(plan.blocks).toHaveLength(2);
    expect(plan.blocks[1].block.topic).toBe(SECOND);
    const txt = plan.notes.join('\n');
    expect(txt).toContain('通过');
    expect(txt).toContain(SECOND + '一');
    expect(txt).toContain('第 5 名');
  });

  it('★ 9:26 口径优先：收盘第 3 名但 9:26 第 12 名 ⇒ 按【早上那一刻】否掉', function() {
    const pool = poolOf(3);
    // 9:26 口径：把房地产一压到最低 ⇒ 名次掉到第 12
    const auc = new Map();
    pool.forEach(function(p) { auc.set(p.name, { pct: p.pct }); });
    auc.set(SECOND + '一', { pct: 1.0 });
    // ① 不给 pctMap ⇒ 收盘口径 ⇒ 第 3 名 ⇒ 达标入选
    expect(buildTopicVolRatioPlan(TOPICS, dm, { range10Rows: pool }).blocks).toHaveLength(2);
    // ② 给 pctMap ⇒ 9:26 口径 ⇒ 第 12 名 ⇒ 不入选
    const plan926 = buildTopicVolRatioPlan(TOPICS, dm, { range10Rows: pool, pctMap: auc });
    expect(plan926.blocks).toHaveLength(1);
    const txt = plan926.notes.join('\n');
    expect(txt).toContain('9:26 竞价口径');
    expect(txt).toContain('第 12 名');
  });

  it('§11：调用方没传十日涨幅池 ⇒ 这道闸整段跳过（行为与加规则之前逐字节相同）', function() {
    const plan = buildTopicVolRatioPlan(TOPICS, dm, {});
    expect(plan.blocks).toHaveLength(2);
    expect(plan.notes.join('\n')).not.toContain('排名第二题材的入选条件');
  });

  it('§10：池子的 20 天补位行没就绪 ⇒ 名次会整体错位 ⇒ 判不出 ⇒ 【不否题材】只说明「未校验」', function() {
    const plan = buildTopicVolRatioPlan(TOPICS, dm, { range10Rows: poolOf(11), range10Complete: false });
    expect(plan.blocks).toHaveLength(2);
    const txt = plan.notes.join('\n');
    expect(txt).toContain('未校验');
    expect(txt).not.toContain('本次【不入选】');
  });

  it('§10：龙一根本不在池子里 ⇒ 判不出（⛔ 不当成「没进前十」去否题材）', function() {
    const plan = buildTopicVolRatioPlan(TOPICS, dm, { range10Rows: poolOf(11, true) });
    expect(plan.blocks).toHaveLength(2);
    expect(plan.notes.join('\n')).toContain('不在当天的十日涨幅名单里');
  });

  // ★★ [OR-SPLIT 2026-11-16 用户口径] 这两条是「或」关系的双向锁：
  //   用户原话：「第三条和第二十九条是或的关系，应该不冲突吧，今天就是AI应用16.82不符合，
  //             改用候补不是吗？」
  //   ⇒ 量比 <25 走第二十九条（候补），第三条的龙一闸门**不参与**；
  //     量比 ≥25 走第三条款的龙一闸门，第二十九条**不参与**。
  //   ⛔ 一旦有人把实现改回两段独立 if 靠执行顺序决定，这两条必然有一条红。
  it('★ 互斥（或）· 量比 <25 ⇒ 走第二十九条候补，第三条的龙一闸门【不参与】', function() {
    const T2weak = topicOf(SECOND, 2, 7.47);          // 房地产 7.47 < 25 ⇒ 走候补
    const topics = [T1.b, T2weak.b, T3.b];
    const cnt = {};
    for (let i = 1; i <= 12; i++) cnt[i === 5 ? (SECOND + '一') : ('外票' + i)] = (i === 5 ? 1 : 5);
    const counts = new Map();
    Object.keys(cnt).forEach(function(k) { counts.set(k, { cnt: cnt[k] }); });
    const plan = buildTopicVolRatioPlan(topics, dm, {
      range10Rows: poolOf(5),
      range10Presence: { counts: counts, coveredDays: 10 }
    });
    const txt = plan.notes.join('\n');
    // 走的是第二十九条【题材内选票】这条路（2026-11-17 口径：不再整块作废）
    expect(txt).toContain('题材内选票');
    expect(plan.blocks).toHaveLength(2);
    // ⛔ 第三条那条路的闸门文案一个字都不许出现
    expect(txt).not.toContain('排名第二题材的入选条件');
  });

  it('★ 互斥（或）· 量比 ≥25 ⇒ 走第三条龙一闸门，第二十九条候补【不参与】', function() {
    const plan = buildTopicVolRatioPlan(TOPICS, dm, { range10Rows: poolOf(5) });
    const txt = plan.notes.join('\n');
    expect(txt).toContain('排名第二题材的入选条件');
    expect(txt).toContain('通过');
    // ⛔ 第二块没被作废 ⇒ 候补那条路压根不启动
    expect(plan.range10Backup).toBeNull();
    expect(txt).not.toContain('题材量比太小');
    expect(txt).not.toContain('十日涨幅候补');
  });

  it('规则面板里写明了这条新规（文案与判定同处一处，§6）', function() {
    const line = buildTvrbRulesLines().filter(function(s) { return s.indexOf('三、取几个题材') === 0; })[0];
    expect(line).toBeTruthy();
    expect(line).toContain('排名第二的题材 · 额外入选条件');
    expect(line).toContain('龙一');
    expect(line).toContain('十日涨幅前十');
    expect(line).toContain('9:26 竞价口径');
    expect(line).toContain('没有带动性');
  });
});

// ============================================================================
// [SMALL-TOPIC 2026-10-24 用户口径] 排名第一的入选题材、【数量 4~6 只】⇒ 收紧：只买最强的
//
// 用户原话（逐字）：
//   「9月30日，入选排名第一的是新能源汽车，总数4只，平均量比32.55达到门槛。题材量比买点侧今天
//     选了江淮汽车，不够准确。原因就是因为总数太少，没有启动性，所以次日导致a杀。」
//   「遇到入选排名第一的题材数量在4-6只时（不是4-8只，那只是入选股票数量1只条件，我说的这个是
//     选票范围），条件要苛刻些。如果排名第一的题材数量4-6只，要看10日涨幅，看有没有同题材票
//     进入前10，如果有就选最靠前那一只，如果没有，就弃掉了。」
//   「因为这种数量少的，次日能存活下来的顶多有一只。所以就买最强的。要收紧下。」
//
// ★ 与 TVRB_MID_MAX（= 8）的分工（用户当场纠正过一字）：
//   · TVRB_MID_MAX = 8 ⇒ 【取几只】（4~8 只这一档只取 1 只）；
//   · TVRB_SMALL_TOPIC_MAX = 6 ⇒ 【选票范围收紧】（4~6 只这一段的题材，票还得进当天十日涨幅前十）。
//   ⇒ 7~8 只的题材【不受】本规则约束（本组最后两例专门守这条边界）。
//
// ★ 9-30 真实数据核查（直接查库算出来的）：
//   襄阳轴承 9:26 竞价口径 +24.02% ⇒ 主板第 21 名；收盘 +49.54% ⇒ 第 3 名。
//   江淮汽车 9:26 竞价口径 +35.15% ⇒ 主板第 9 名；收盘 +42.63% ⇒ 第 8 名。
//   ⇒ 用户看到的「襄阳轴承更靠前」是【收盘口径】；9:26 那一刻反而是江淮汽车更靠前 ⇒
//     按买点侧竞价口径，原来看法本身没错，新规在 9-30 这天【不改变选票结果】，
//     它真正收紧的是「一只都没进前十 ⇒ 弃掉题材」这半边（本组用造出来的池子覆盖）。
// ============================================================================
describe('tvrb · [SMALL-TOPIC] 排名第一题材数量 4~6 只：只买当天十日涨幅前十里的最强那只', function() {
  const FIRST = '新能源汽车';
  const NEXT = '备选题材';

  /** 造一个题材块：cnt 只，量比 vr，龙位按数组顺序 1..cnt */
  function topicOf(name, rank, cnt, vr) {
    const names = [];
    for (let i = 1; i <= cnt; i++) names.push(name + i);
    const ms = names.map(function(n, i) {
      return m(n, { aucVolRatio: vr, aucShare: 6, code: '601' + String(rank) + String(i).padStart(2, '0') });
    });
    const dm = new Map();
    names.forEach(function(n, i) { dm.set(n, { rank: i + 1, topic: name, groupSize: cnt, pct: 20 }); });
    return { b: block(name, rank, ms), names: names, dm: dm };
  }

  /**
   * 造十日涨幅池：head 只「外票」占住第 1..head 名，再把本题材成员按 tailPcts 接在后面
   * （tailPcts 递减 ⇒ 名次连续），最后补几只垫底外票保证总数够 10 名以上。
   * @param {string[]} members 本题材成员名（按龙位顺序）
   * @param {number[]} tailPcts 对应成员的十日涨幅（必须递减才是同样的名次顺序）
   * @param {number} head 前面压几只外票
   */
  function poolOf(members, tailPcts, head) {
    const list = [];
    const h = head === undefined ? 10 : head;
    for (let i = 1; i <= h; i++) {
      list.push({ name: '外票' + i, code: '6009' + String(i).padStart(2, '0'), topic: '其它', pct: 200 - i });
    }
    members.forEach(function(nm, i) {
      list.push({ name: nm, code: '6011' + String(i).padStart(2, '0'), topic: FIRST, pct: tailPcts[i] });
    });
    // 垫底：4 只更低的外票（保证池子里始终有「第 10 名之后」的行）
    for (let i = 1; i <= 4; i++) {
      list.push({ name: '垫底' + i, code: '6008' + String(i).padStart(2, '0'), topic: '其它', pct: 1 - i });
    }
    return list;
  }

  function topicsOf(firstCnt, nextCnt) {
    const T1 = topicOf(FIRST, 1, firstCnt, 60);
    const T2 = topicOf(NEXT, 2, nextCnt === undefined ? 10 : nextCnt, 20);
    const dm = new Map();
    [T1, T2].forEach(function(t) { t.dm.forEach(function(v, k) { dm.set(k, v); }); });
    return { topics: [T1.b, T2.b], dm: dm, t1: T1, t2: T2 };
  }

  it('★ 4 只、龙一进了前十（第 6 名）⇒ 仍选龙一，并留下「哪几只进了前十」的可追溯事实', function() {
    const f = topicsOf(4);
    // 龙一 第 6 名（pct 45）、龙二 第 7 名、龙三第 8、龙四第 9 ⇒ 四只都在前十
    const pool = poolOf(f.t1.names, [45, 44, 43, 42], 5);
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, { range10Rows: pool });
    expect(plan.blocks).toHaveLength(2);
    expect(plan.blocks[0].block.topic).toBe(FIRST);
    expect(plan.blocks[0].picks).toHaveLength(1);
    expect(plan.blocks[0].picks[0].name).toBe(FIRST + '1');        // 龙位最前 = 组内最强
    const notes = plan.blocks[0].notes.join('\n');
    expect(notes).toContain('小题材收紧');
    expect(notes).toContain('判定可追溯');
    expect(notes).toContain('前十里有本题材的票 4 只');
    expect(notes).toContain('第 6 名 ' + FIRST + '1');
    // reason 也要换口径（不再说「按龙一 → 龙二 依次取票」）
    expect(plan.blocks[0].reason).toContain(String(TVRB_SMALL_TOPIC_MAX));
    expect(plan.blocks[0].reason).toContain('前十');
  });

  it('★★ 4 只、【一只都没进前十】⇒ 该题材【弃掉】，买点侧顺延到下一个题材', function() {
    const f = topicsOf(4);
    // 前 10 名全是外票，本题材 4 只排第 11~14
    const pool = poolOf(f.t1.names, [5, 4, 3, 2], 10);
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, { range10Rows: pool });
    // ① 第一题材被弃 ⇒ 只剩第二题材，并且它【顶上来】当第一个块
    expect(plan.blocks).toHaveLength(1);
    expect(plan.blocks[0].block.topic).toBe(NEXT);
    expect(plan.buy.heavy).toBe(plan.blocks[0]);
    expect(plan.buy.light).toBeNull();
    // ② 说明必须写清「为什么弃」（§10：否掉一个题材必须可见）
    const txt = plan.notes.join('\n');
    expect(txt).toContain('小题材收紧 · 本题材不入选');
    expect(txt).toContain(FIRST);
    expect(txt).toContain('前十没有一只本题材的票');
    expect(txt).toContain('次日能存活下来的顶多有一只');
    // ③ ⛔ 不许再报「当日只有 1 个题材满足条件」（事实是有、但被弃）
    expect(txt).not.toContain('当日只有 1 个题材满足条件');
    // ④ 被弃的票一只都不进买点名单
    f.t1.names.forEach(function(n) { expect(plan.buyNames.has(n)).toBe(false); });
    // ⑤ ★★ [CASH-ALERT-CHAIN 2026-12-15 用户口径 · 只改文案] 空仓提示的推导链必须讲清
    //    「第 1 名量比明明达标（60.00）为什么没入选」⇒ 被「小题材收紧」弃掉、顺延到第 2 名。
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.cashAlert.topic).toBe(NEXT);
    expect(plan.cashAlert.derivation).toContain('第 1 名【' + FIRST + '】');
    expect(plan.cashAlert.derivation).toContain('60.00（≥ 25 本来达标）');
    expect(plan.cashAlert.derivation).toContain('小题材收紧');
    expect(plan.cashAlert.derivation).toContain('看不到灰色块');
    expect(plan.cashAlert.derivation).toContain('第 2 名【' + NEXT + '】');
    expect(plan.cashAlert.detail).toContain('不是题材排名列表的第一名');
  });

  it('★ 6 只（上界）⇒ 同样收紧：一只都没进前十就弃掉', function() {
    const f = topicsOf(6);
    const pool = poolOf(f.t1.names, [5, 4, 3, 2, 1, 0], 10);
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, { range10Rows: pool });
    expect(plan.blocks).toHaveLength(1);
    expect(plan.blocks[0].block.topic).toBe(NEXT);
    expect(plan.notes.join('\n')).toContain('小题材收紧 · 本题材不入选');
  });

  it('★ 7 只（超出上界 1 只）⇒ 【不受】本条约束：一只都没进前十也照旧选龙一', function() {
    const f = topicsOf(7);
    const pool = poolOf(f.t1.names, [5, 4, 3, 2, 1, 0, -1], 10);
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, { range10Rows: pool });
    expect(plan.blocks).toHaveLength(2);
    expect(plan.blocks[0].block.topic).toBe(FIRST);
    expect(plan.blocks[0].picks[0].name).toBe(FIRST + '1');
    const txt = plan.notes.join('\n') + '\n' + plan.blocks[0].notes.join('\n');
    expect(txt).not.toContain('小题材收紧');
  });

  it('★ 9:26 口径优先：收盘第 5 名但 9:26 掉出前十 ⇒ 按【早上那一刻】弃掉题材', function() {
    const f = topicsOf(4);
    // 收盘：龙一 195 排第 5，龙二/三/四 100/99/98 排第 7/8/9 ⇒ 四只都在前十
    const pool = poolOf(f.t1.names, [195, 100, 99, 98], 6);
    // ① 不给 pctMap ⇒ 收盘口径 ⇒ 进了前十 ⇒ 正常入选
    expect(buildTopicVolRatioPlan(f.topics, f.dm, { range10Rows: pool }).blocks).toHaveLength(2);
    // ② 给 pctMap ⇒ 9:26 口径把四只全压到第 11 名之后 ⇒ 前十一只都没有 ⇒ 弃掉
    const auc = new Map();
    pool.forEach(function(x) { auc.set(x.name, { pct: x.pct }); });
    f.t1.names.forEach(function(n, i) { auc.set(n, { pct: -50 - i }); });
    const plan926 = buildTopicVolRatioPlan(f.topics, f.dm, { range10Rows: pool, pctMap: auc });
    expect(plan926.blocks).toHaveLength(1);
    expect(plan926.blocks[0].block.topic).toBe(NEXT);
    const txt = plan926.notes.join('\n');
    expect(txt).toContain('9:26 竞价口径');
    expect(txt).toContain('小题材收紧 · 本题材不入选');
  });

  it('★ 龙一竞价一字且前十只剩它一只 ⇒ 【照选这一只】（= 用户 11-20 盛剑科技场景），⛔ 仍不从第十名之外补位', function() {
    const f = topicsOf(4);
    // 龙一 45 ⇒ 第 10 名（前十最后一位）；龙二/三/四 -5/-6/-7 ⇒ 第 15~17 名（前十之外）
    const pool = poolOf(f.t1.names, [45, -5, -6, -7], 9);
    f.topics[0].members[0].isYizi = true;                    // 龙一 = 竞价一字
    f.topics[0].members[0].aucPct = 10;                      // 同源：一字 ⇔ 竞价涨幅到涨停幅度
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, { range10Rows: pool });
    expect(plan.blocks).toHaveLength(2);
    // ★★ [YIZI-NO-SHIFT 2026-11-20] 这条就是用户 11-20 报障的原型：
    //   「6 只、排名第一、龙一 盛剑科技 竞价涨停（买不进）⇒ 已顺延到下一个龙位（兴欣新材）」，
    //   用户明确「正确的选股应该是盛剑科技」。旧口径在这里给【实际 0 只 / 顺延龙二】，已废除。
    //   ⇒ 一字【照选】+ 挂标签，且【仍在「前十以内」这个约束里】：龙二不在前十，照样不许顶上来。
    expect(plan.blocks[0].picks.map(function(p) { return p.name; })).toEqual([FIRST + '1']);
    expect(plan.blocks[0].picks[0].auctionYiziTag).toBe(AUCTION_YIZI_WAIT_TAG);
    expect(plan.buyNames.has(FIRST + '1')).toBe(true);
    expect(plan.buyNames.has(FIRST + '2')).toBe(false);      // 龙二不在前十 ⇒ 不许顶上来
  });

  it('§11：调用方没传十日涨幅池 ⇒ 整段跳过（行为与加规则之前逐字节相同）', function() {
    const f = topicsOf(4);
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, {});
    expect(plan.blocks).toHaveLength(2);
    expect(plan.blocks[0].picks[0].name).toBe(FIRST + '1');
    const txt = plan.notes.join('\n') + '\n' + plan.blocks[0].notes.join('\n');
    expect(txt).not.toContain('小题材收紧');
  });

  it('§10：池子的 20 天补位行没就绪 ⇒ 名次会整体错位 ⇒ 判不出 ⇒ 【不弃题材】只写「未校验」', function() {
    const f = topicsOf(4);
    const pool = poolOf(f.t1.names, [5, 4, 3, 2], 10);
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, { range10Rows: pool, range10Complete: false });
    expect(plan.blocks).toHaveLength(2);
    expect(plan.blocks[0].block.topic).toBe(FIRST);
    const txt = plan.notes.join('\n');
    expect(txt).toContain('小题材收紧 · 未校验');
    expect(txt).not.toContain('本题材不入选');
  });

  it('§10：本题材的票一只都不在池子里 ⇒ 判不出（⛔ 不当成「没进前十」去弃题材）', function() {
    const f = topicsOf(4);
    const pool = poolOf([], [], 12);       // 池子里一只本题材的票都没有
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, { range10Rows: pool });
    expect(plan.blocks).toHaveLength(2);
    expect(plan.blocks[0].block.topic).toBe(FIRST);
    const txt = plan.notes.join('\n');
    expect(txt).toContain('小题材收紧 · 未校验');
    expect(txt).toContain('一只都不在十日涨幅名单里');
  });

  it('规则面板里写明了这条新规，并点明「7~8 只不受约束」（文案与判定同处一处，§6）', function() {
    const line = buildTvrbRulesLines().filter(function(s) { return s.indexOf('四、选股顺序') === 0; })[0];
    expect(line).toBeTruthy();
    expect(line).toContain('小题材收紧');
    expect(line).toContain(String(TVRB_SMALL_TOPIC_MAX));
    expect(line).toContain('十日涨幅');
    expect(line).toContain('9:26 竞价口径');
    expect(line).toContain('弃掉');
    expect(line).toContain('要收紧下');
  });
});

// ══════════════════════════════════════════════════════════════════════════════════════
// ★★ [DUAL-RANK 2026-10-24 用户口径] 复盘：竞价口径 与 收盘口径【并列对照】
// ══════════════════════════════════════════════════════════════════════════════════════
// 用户原话：
//   「我明白了，就是按照竞价口径，上海九百就是排名前十首次在列的那只，但是收盘口径，
//     兆威机电排在前十且出现首次在列。而上海九百，却排在 11，所以看起来产生错觉。复盘时出现困惑。
//     你有没有办法让我复盘时，只看竞价口径的排名结果，但是收盘时我也想看，竞价口径我也想看
//     原始的是怎么排名的。」
//   「我之前要求的都是竞价口径选股，收盘口径作为复盘，我要的就是竞价口径。」
// ⇒ 本组测试钉三件事：
//   ① 【选股口径一个字不改】—— 仍然只认 9:26 竞价口径（收盘口径的胜者不许顶上来）；
//   ② 屏幕上把【两套名次并列】写出来（徽标 / 悬停 / 十名去留 / 看板级对照）；
//   ③ §10 / §11：判不出就不写、两套相同就不写（老调用方零噪声）。
// 数据造得与 10-23 的真实形状同构：两只都「首次在列」，竞价口径与收盘口径名次互换。
describe('tvrb · [DUAL-RANK] 复盘：竞价口径与收盘口径名次并列（⛔ 不改选股口径）', function() {
  /** 4 只同量比的题材（量比可控） */
  function topic4(name, rank, vr, codeBase) {
    const names = [name + '一', name + '二', name + '三', name + '四'];
    const ms = names.map(function(n, i) {
      return m(n, { aucVolRatio: vr, aucShare: 6, code: String(codeBase + i).padStart(6, '0') });
    });
    return { b: block(name, rank, ms), names: names };
  }

  /** 第一题材量比 60（达标）+ 第二题材量比 7.47（作废 ⇒ 触发第二十九条候补） */
  function twoTopics() {
    const a = topic4('强题材', 1, 60, 600100);
    const b = topic4('房地产', 2, 7.47, 600200);
    const dm = new Map();
    a.names.concat(b.names).forEach(function(n, i) {
      dm.set(n, { rank: (i % 4) + 1, topic: '', groupSize: 0, pct: 20 });
    });
    return { topics: [a.b, b.b], dm: dm };
  }

  // 十日涨幅池 = 【收盘口径】原值。两只候选都「首次在列」，只有名次不同：
  //   收盘口径   ⇒ 戊票 第 5 名、己票 第 6 名
  //   9:26 口径  ⇒ 己票 第 5 名、戊票 第 6 名（戊票竞价腿低得多 ⇒ 反解后 32.79 掉到 23.05）
  const POOL = [
    { name: '甲票', code: '600001', topic: '机械', pct: 90 },
    { name: '乙票', code: '600002', topic: '电子', pct: 80 },
    { name: '丙票', code: '600003', topic: '材料', pct: 70 },
    { name: '丁票', code: '600004', topic: '化工', pct: 60 },
    { name: '戊票', code: '600005', topic: '汽车零部件', pct: 32.79 },
    { name: '己票', code: '600006', topic: '医药', pct: 26.44 }
  ];
  const CNT = { 甲票: 5, 乙票: 5, 丙票: 5, 丁票: 5, 戊票: 1, 己票: 1 };
  // 9:26 竞价口径：只有戊票变了（其余原对象返回 ⇒ §19 引用稳定）
  const P926 = new Map([['戊票', { pct: 23.05 }]]);
  // ★★ [TOPIC-INNER-SELECT 2026-11-17] 垫底行：4 只外票占第 7~10 名，
  //   再把第二题材（房地产一~四）按更低的涨幅接在第 11~14 名
  //   ⇒ 它们【在池子里但没进前十】= 确定的「十日前十没有本题材的票」⇒ 第二题材【灰块】。
  //   ⚠️ 本组用例测的是「全市场十日涨幅候补块」的两套口径并列 —— 那条通道现在只在灰块时产出。
  const BOTTOM = [
    { name: '垫底一', code: '600007', topic: '其它', pct: 20 },
    { name: '垫底二', code: '600008', topic: '其它', pct: 19 },
    { name: '垫底三', code: '600009', topic: '其它', pct: 18 },
    { name: '垫底四', code: '600010', topic: '其它', pct: 17 },
    { name: '房地产一', code: '600200', topic: '房地产', pct: 16 },
    { name: '房地产二', code: '600201', topic: '房地产', pct: 15 },
    { name: '房地产三', code: '600202', topic: '房地产', pct: 14 },
    { name: '房地产四', code: '600203', topic: '房地产', pct: 13 }
  ];

  function presence(cntObj) {
    const counts = new Map();
    Object.keys(cntObj).forEach(function(k) { counts.set(k, { cnt: cntObj[k] }); });
    return { counts: counts, coveredDays: 10 };
  }
  function ebbCtxOf() {
    return {
      ready: true,
      leader: { name: '总龙', topic: '文化传媒', pct: 202.59 },
      leaderSuspended: false,
      leaderShare: 9,
      top5: [{ name: '总龙', topic: '文化传媒', pct: 202.59, rank20: 1 }],
      newDragonPool: [],
      siblingDragons: [],
      secondInfo: null
    };
  }
  function planOf(extra) {
    const f = twoTopics();
    return buildTopicVolRatioPlan(f.topics, f.dm, Object.assign({
      range10Rows: POOL.concat(BOTTOM),
      range10Presence: presence(CNT),
      ebbCtx: ebbCtxOf()
    }, extra || {}));
  }

  it('★ 选股口径不变：9:26 口径下己票第 5 名 ⇒ 选己票（⛔ 收盘口径的戊票不许顶上来）', function() {
    const plan = planOf({ pctMap: P926 });
    expect(plan.range10Backup).toBeTruthy();
    expect(plan.range10Backup.picks.map(function(p) { return p.name; })).toEqual(['己票']);
    // 行上那个「十日涨幅」也是 9:26 那一份（26.44 不变，不是别的口径的数）
    expect(plan.range10Backup.picks[0].pct).toBe(26.44);
  });

  it('★ 徽标并列两套名次：前半段竞价口径（选股用）、后半段收盘口径（复盘用）', function() {
    const plan = planOf({ pctMap: P926 });
    const row = plan.range10Backup.picks[0];
    expect(row.range10Label).toContain('〔9:26 竞价口径〕');
    expect(row.range10Label).toContain('十日涨幅第 5 名');
    expect(row.range10Label).toContain('首次在列');
    expect(row.range10Label).toContain('收盘口径第 6 名');     // ★ 复盘对照
    // 顺序铁律：竞价口径在前（它是选股用的那一份），⛔ 不许颠倒
    expect(row.range10Label.indexOf('第 5 名')).toBeLessThan(row.range10Label.indexOf('收盘口径第 6 名'));
  });

  it('★ 悬停说明把两套口径一次讲清，并点明「选股永远用竞价口径」', function() {
    const plan = planOf({ pctMap: P926 });
    const t = plan.range10Backup.picks[0].range10Title;
    expect(t).toContain('【复盘对照】');
    expect(t).toContain('收盘口径（现价）】是第 6 名');
    expect(t).toContain('选股永远用【竞价口径】');
    expect(t).toContain('不是算错了');
  });

  it('★ 「十个名次去留」逐只并列收盘口径名次 + 一句话解释括号里的数是什么', function() {
    const plan = planOf({ pctMap: P926 });
    const line = plan.range10Backup.notes.filter(function(s) {
      return s.indexOf('十个名次去留') === 0;
    })[0];
    expect(line).toBeTruthy();
    expect(line).toContain('己票 +26.44%（收盘口径第 6 名）');
    // ⚠️ 前面的涨幅是【9:26 口径】那一份（戊票反解后 23.05），括号里才是收盘口径名次 ——
    //   两个数属于两把尺子，⛔ 不能混成一个（这正是用户复盘时产生错觉的根源）。
    expect(line).toContain('戊票 +23.05%（收盘口径第 5 名）');
    expect(line).toContain('仅用于复盘对照');
  });

  it('★ 看板级「两套口径前十对照」：两套名单 + 进出变化都写出来', function() {
    const plan = planOf({ pctMap: P926 });
    const line = plan.notes.filter(function(s) { return s.indexOf('📊【两套口径前十对照') === 0; })[0];
    expect(line).toBeTruthy();
    // 两套前十名单：竞价口径里己票在戊票前面，收盘口径反过来
    expect(line).toContain('竞价口径（9:26，本看板选股用的那一份）前十：1.甲票 2.乙票 3.丙票 4.丁票 5.己票 6.戊票');
    expect(line).toContain('收盘口径（现价，即早盘竞价「10日涨幅」toggle 上看到的原始排名）前十：1.甲票 2.乙票 3.丙票 4.丁票 5.戊票 6.己票');
    // 进出变化（逐只交代，⛔ 不下结论）
    expect(line).toContain('己票 竞价第 5 名 → 收盘第 6 名');
    expect(line).toContain('戊票 竞价第 6 名 → 收盘第 5 名');
    expect(line).toContain('选股与行上的名次仍固定为【竞价口径（9:26）】');
  });

  it('★ 没有候补（空仓）时，「前十逐只看」同样并列收盘口径名次（复盘不依赖有没有买）', function() {
    const allFive = {};
    Object.keys(CNT).forEach(function(k) { allFive[k] = 5; });     // 既非首次也非二次 ⇒ 无候补
    const plan = planOf({ pctMap: P926, range10Presence: presence(allFive) });
    expect(plan.range10Backup).toBeNull();
    const line = plan.notes.filter(function(s) { return s.indexOf('前十逐只看') > 0; })[0];
    expect(line).toBeTruthy();
    expect(line).toContain('己票');
    expect(line).toContain('收盘口径第 6 名');
  });

  it('§11：没传 9:26 口径（两套必然相同）⇒ 一条对照都不写（零噪声，逐字回到旧行为）', function() {
    const plan = planOf({});
    // 没有 9:26 口径 ⇒ 选股退回收盘口径：戊票第 5 名 ⇒ 选戊票（与加本功能之前完全一致）
    expect(plan.range10Backup.picks.map(function(p) { return p.name; })).toEqual(['戊票']);
    expect(plan.range10Backup.picks[0].range10Label).toContain('收盘口径（9:26 口径未读到）');
    expect(plan.range10Backup.picks[0].range10Label).not.toContain('收盘口径第 ');
    expect(plan.range10Backup.picks[0].range10Title).not.toContain('【复盘对照】');
    expect(plan.notes.join('\n')).not.toContain('两套口径前十对照');
  });

  it('§11：传了【空 Map】的 pctMap 同样按缺省处理（⛔ 不许悄悄换成「全员无名次」）', function() {
    const plan = planOf({ pctMap: new Map() });
    expect(plan.range10Backup.picks.map(function(p) { return p.name; })).toEqual(['戊票']);
    expect(plan.notes.join('\n')).not.toContain('两套口径前十对照');
  });

  it('§10：调用方没传十日涨幅池 ⇒ 判不出 ⇒ 不写对照（⛔ 不留半段文案）', function() {
    const f = twoTopics();
    const plan = buildTopicVolRatioPlan(f.topics, f.dm, { ebbCtx: ebbCtxOf() });
    expect(plan.notes.join('\n')).not.toContain('两套口径前十对照');
  });

  it('规则面板第二十三条写明了「两套口径并列 + 收盘口径只用于复盘」', function() {
    const line = buildTvrbRulesLines().filter(function(s) {
      return s.indexOf('二十三、') === 0;
    })[0];
    expect(line).toBeTruthy();
    expect(line).toContain('复盘对照');
    expect(line).toContain('只用于复盘对照');
    expect(line).toContain('永远是【竞价口径】');
  });
});

// ══════════════════════════════════════════════════════════════════════════════════════════
// [EBB-MAIN-TOPIC / EBB-STREAK 2026-10-25 用户口径] 退潮判定的两道新闸
//   ① 主线题材：20日涨幅前 10 名里 ≥3 只同题材、且总龙一属于该题材；否则 = 轮动行情 ⇒ 不触发；
//   ② 连板分歧：总龙前两个交易日【都是收盘涨停】（streak ≥ 2）；否则 = 趋势 ⇒ 不触发。
// 用户原话：「如果都是不同题材，或者一个题材只有两只，这个算是轮动行情，按照常规操作就行。」
//   「必须前面两天是涨停板，今天占比不符合（竞价口径）。如果前两天不是涨停板，这不叫分歧，这叫趋势。」
// ══════════════════════════════════════════════════════════════════════════════════════════
describe('tvrb · [EBB-MAIN-TOPIC] 主线题材 / 轮动行情 classifyMainTopic', function() {
  function mk(names, topicOf) {
    return names.map(function(n, i) { return { name: n, pct: 100 - i * 3, topic: topicOf(n, i) }; });
  }

  it('组内 ≥3 只同题材 且含总龙一 ⇒ main（用户「至少有3只排在前10」）', function() {
    const pool = mk(['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'], function(n) {
      return (n === '甲' || n === '乙' || n === '丙') ? 'AI应用' : '题材' + n;
    });
    const r = classifyMainTopic(pool, '甲', 'AI应用');
    expect(r.kind).toBe('main');
    expect(r.count).toBe(3);
    expect(r.total).toBe(10);
    expect(r.topic).toBe('AI应用');
    expect(r.members.map(function(m) { return m.name; })).toEqual(['甲', '乙', '丙']);
  });

  it('★ 前十里题材【全不同】⇒ rotation（用户「都是不同题材……算轮动行情」）', function() {
    const pool = mk(['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'], function(n) { return '题材' + n; });
    const r = classifyMainTopic(pool, '甲', '题材甲');
    expect(r.kind).toBe('rotation');
    expect(r.count).toBe(1);
  });

  it('★ 某题材只有 2 只 且是总龙的题材 ⇒ rotation（用户「一个题材只有两只」）', function() {
    const pool = mk(['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'], function(n) {
      return (n === '甲' || n === '乙') ? 'AI应用' : '题材' + n;
    });
    const r = classifyMainTopic(pool, '甲', 'AI应用');
    expect(r.kind).toBe('rotation');
    expect(r.count).toBe(2);
  });

  it('★ 别组的题材再多也不影响：只看【总龙所在那一组】', function() {
    const pool = mk(['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'], function(n) {
      // 前 5 名同属「新能源」，但总龙（第 6 名）是「AI应用」，且 AI应用 只有它 1 只
      return (n === '己') ? 'AI应用' : '新能源';
    });
    const r = classifyMainTopic(pool, '己', 'AI应用');
    expect(r.kind).toBe('rotation');
    expect(r.count).toBe(1);
  });

  it('总龙一自己一定算进它那一组（即便富化出的题材串与入参不同）', function() {
    const pool = mk(['甲', '乙', '丙'], function() { return ''; });
    const r = classifyMainTopic(pool, '甲', 'AI应用');
    expect(r.count).toBe(1);
    expect(r.members[0].name).toBe('甲');
  });

  it('§10：总龙题材读不到 ⇒ unknown（无从判定 ≠ 轮动），⛔ 不判成 rotation', function() {
    const pool = mk(['甲', '乙', '丙'], function() { return ''; });
    expect(classifyMainTopic(pool, '甲', '').kind).toBe('unknown');
    expect(classifyMainTopic(pool, '甲', '16950').kind).toBe('unknown');   // 纯数字脏值 = 未知
  });

  it('§10：榜单不满 10 只 且组内 <3 ⇒ unknown（后几名里可能还有，⛔ 不硬判轮动）', function() {
    const pool = mk(['甲', '乙', '丙', '丁', '戊'], function(n) { return '题材' + n; });
    const r = classifyMainTopic(pool, '甲', '题材甲');
    expect(r.kind).toBe('unknown');
    expect(r.total).toBe(5);
    // 但组内已达 3 只时，榜单长短不影响结论（只会更多，不会翻）
    const pool2 = mk(['甲', '乙', '丙', '丁', '戊'], function(n) {
      return (n === '甲' || n === '乙' || n === '丙') ? 'AI应用' : '题材' + n;
    });
    expect(classifyMainTopic(pool2, '甲', 'AI应用').kind).toBe('main');
  });

  it('题材认亲走 _sameTopicLoose：支持分段串 + 大类归一（coreRes）', function() {
    const pool = mk(['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'], function(n) {
      if (n === '甲') return 'AI应用';
      if (n === '乙') return 'AI应用,数据中心';
      if (n === '丙') return '文化传媒';
      return '题材' + n;
    });
    // 无 coreRes：'文化传媒' 认不上 'AI应用' ⇒ 只有 甲/乙 两只（乙靠分段串认上）
    expect(classifyMainTopic(pool, '甲', 'AI应用').count).toBe(2);
    // 单纯的分段串反方向不认（'数据中心' ≠ 'AI应用'）
    const solo = [{ name: '甲', pct: 100, topic: 'AI应用' }, { name: '乙', pct: 90, topic: '数据中心' }];
    expect(classifyMainTopic(solo, '甲', 'AI应用').count).toBe(1);
    // 有 coreRes（'文化传媒' ⇒ 'AI应用'）：三只
    const coreRes = function(s) { return s === '文化传媒' ? 'AI应用' : s; };
    const r = classifyMainTopic(pool, '甲', 'AI应用', coreRes);
    expect(r.count).toBe(3);
    expect(r.kind).toBe('main');
  });

  it('空/畸形入参不抛错（§10 安全降级）', function() {
    expect(classifyMainTopic(null, '甲', 'AI应用').kind).toBe('unknown');
    expect(classifyMainTopic([], '甲', 'AI应用').kind).toBe('unknown');
    expect(classifyMainTopic([null, undefined], '甲', 'AI应用').kind).toBe('unknown');
  });

  it('常量口径与用户原话逐字对应', function() {
    expect(EBB_MAIN_TOPIC_TOP_N).toBe(10);        // 「排名前10的」
    expect(EBB_MAIN_TOPIC_MIN_COUNT).toBe(3);     // 「至少有3只排在前10」
    expect(EBB_DIVERGE_MIN_STREAK).toBe(2);       // 「前两个交易日都是涨停板」
  });
});

describe('tvrb · [EBB-STREAK] 退潮判定的「连板分歧」闸门', function() {
  /** 主线题材齐全（前十里有 3 只 AI应用）+ 总龙二板 ⇒ 可以走到「是退潮日」 */
  function ebb2(over) {
    const AI = ['新华传媒', '新华文轩', '皖新传媒'];
    const pool = AI.map(function(n, i) { return { name: n, pct: 160 - i * 20, topic: 'AI应用' }; })
      .concat(['时代万恒', '甲', '乙', '丙', '丁', '戊', '己'].map(function(n, i) {
        return { name: n, pct: 80 - i * 5, topic: '题材' + n };
      }));
    return Object.assign({
      ready: true,
      leader: { name: '新华传媒', pct: 159.51, topic: 'AI应用', code: '600825', rank: 1, isYizi: false },
      second: { name: '时代万恒', pct: 80.98, topic: '新能源汽车' },
      leaderSuspended: false,
      leaderShare: 1.2,
      topicPool: pool,
      leaderStreak: 2,
      leaderStreakLabel: '二板',
      siblingDragons: [
        { name: '新华文轩', rank: 2, isYizi: false, suspended: false },
        { name: '皖新传媒', rank: 3, isYizi: false, suspended: false }
      ],
      secondInfo: {
        name: '时代万恒', pct: 80.98, topic: '新能源汽车',
        rank: 1, isYizi: false, suspended: false
      }
    }, over || {});
  }

  it('★ 前两日都涨停（streak=2）⇒ 触发退潮（用户举的「前天涨停、昨天涨停、今天占比不符」）', function() {
    const e = detectEbbDay(ebb2({}));
    expect(e).not.toBe(null);
    expect(e.leaderStreak).toBe(2);
    expect(e.leaderStreakLabel).toBe('二板');
    expect(e.mainTopicKind).toBe('main');
    expect(e.mainTopicCount).toBe(3);
    expect(e.basisNote).toContain('连续涨停');
    expect(e.basisNote).toContain('二板');
  });

  it('★ 前两日不是都涨停（streak=0 趋势 / streak=1 首板）⇒ null（「这叫趋势，按常规操作」）', function() {
    expect(detectEbbDay(ebb2({ leaderStreak: 0, leaderStreakLabel: '趋势' }))).toBe(null);
    expect(detectEbbDay(ebb2({ leaderStreak: 1, leaderStreakLabel: '首板' }))).toBe(null);
  });

  it('★ 8-03 真实场景回归：艾艾精工 T-2=-3.05% / T-1=-5.87% ⇒ streak=0 ⇒ 不再误报首次退潮', function() {
    const e = detectEbbDay(ebb2({
      leader: { name: '艾艾精工', pct: 110.99, topic: '', code: '603580', rank: 1, isYizi: false },
      leaderShare: 1.8,
      topicPool: [
        { name: '艾艾精工', pct: 110.99, topic: '' }, { name: '传智教育', pct: 81.12, topic: '' },
        { name: '一鸣食品', pct: 58.91, topic: '大消费' }, { name: '中岩大地', pct: 57.56, topic: '基建' },
        { name: '高争民爆', pct: 55.98, topic: '民爆' }, { name: '智度股份', pct: 45.12, topic: 'AI应用' },
        { name: '香江控股', pct: 27.84, topic: '地产' }, { name: '金龙羽', pct: 26.54, topic: '线缆' },
        { name: '顺钠股份', pct: 24.19, topic: '电气' }, { name: '神雾节能', pct: 24.04, topic: '节能' }
      ],
      leaderStreak: 0,
      leaderStreakLabel: '趋势'
    }));
    expect(e).toBe(null);   // 闸门 B 拦下：前两日不是都涨停 ⇒ 这叫趋势
  });

  it('§10：连板状态读不到（null）⇒ 不拦，但说明里必须如实写「读不到」', function() {
    const e = detectEbbDay(ebb2({ leaderStreak: null, leaderStreakLabel: '' }));
    expect(e).not.toBe(null);
    expect(e.leaderStreak).toBe(null);
    expect(e.streakText).toContain('读不到');
    expect(e.basisNote).toContain('无法确认是不是连板分歧');
  });

  it('§10：streak 传成非数字脏值 ⇒ 按「无从判定」处理，⛔ 不当作 0 直接拦', function() {
    const e = detectEbbDay(ebb2({ leaderStreak: 'x', leaderStreakLabel: '' }));
    expect(e).not.toBe(null);
    expect(e.leaderStreak).toBe(null);
  });
});

describe('tvrb · [EBB-MAIN-TOPIC] 退潮判定的「主线题材」闸门', function() {
  function ebb3(over) {
    return Object.assign({
      ready: true,
      leader: { name: '甲', pct: 120, topic: 'AI应用', code: '600001', rank: 1, isYizi: false },
      second: null,
      leaderSuspended: true,
      leaderShare: 1.2,
      leaderStreak: 3,
      leaderStreakLabel: '三板',
      siblingDragons: [],
      secondInfo: null,
      topicPool: [
        { name: '甲', pct: 120, topic: 'AI应用' },
        { name: '乙', pct: 110, topic: 'AI应用' },
        { name: '丙', pct: 100, topic: 'AI应用' },
        { name: '丁', pct: 90, topic: 'T4' },
        { name: '戊', pct: 80, topic: 'T5' },
        { name: '己', pct: 70, topic: 'T6' },
        { name: '庚', pct: 60, topic: 'T7' },
        { name: '辛', pct: 50, topic: 'T8' },
        { name: '壬', pct: 40, topic: 'T9' },
        { name: '癸', pct: 30, topic: 'T10' }
      ]
    }, over || {});
  }

  it('主线题材（前十 3 只同题材）⇒ 触发，且留痕写明是哪几只', function() {
    const e = detectEbbDay(ebb3({}));
    expect(e).not.toBe(null);
    expect(e.mainTopicKind).toBe('main');
    expect(e.mainTopicCount).toBe(3);
    expect(e.mainTopicTotal).toBe(10);
    expect(e.mainTopicText).toContain('甲、乙、丙');
    expect(e.detail).toContain('主线题材确认');
  });

  it('★ 轮动行情（前十题材全不同）⇒ null（用户「按照常规操作就行」）', function() {
    const pool = ebb3({}).topicPool.map(function(t) { return { name: t.name, pct: t.pct, topic: 'X' + t.name }; });
    expect(detectEbbDay(ebb3({ topicPool: pool }))).toBe(null);
  });

  it('★ 轮动行情（总龙题材只有 2 只）⇒ null（用户「一个题材只有两只」）', function() {
    const pool = ebb3({}).topicPool.map(function(t) {
      return { name: t.name, pct: t.pct, topic: (t.name === '甲' || t.name === '乙') ? 'AI应用' : 'X' + t.name };
    });
    expect(detectEbbDay(ebb3({ topicPool: pool }))).toBe(null);
  });

  it('§10：前十没采到（topicPool 缺省）⇒ 不拦，但说明里写「无法确认主线题材」', function() {
    const e = detectEbbDay(ebb3({ topicPool: undefined }));
    expect(e).not.toBe(null);
    expect(e.mainTopicKind).toBe('unknown');
    expect(e.basisNote).toContain('无法确认主线题材');
  });

  it('§10：总龙题材读不到（脏值/空）⇒ 不拦，说明里写「题材读不到」', function() {
    const e = detectEbbDay(ebb3({
      leader: { name: '甲', pct: 120, topic: '16950', code: '600001', rank: 1, isYizi: false }
    }));
    expect(e).not.toBe(null);
    expect(e.mainTopicKind).toBe('unknown');
    expect(e.mainTopicText).toContain('题材读不到');
  });
});

// ══ ★★ [WEAK-HUDDLE 2026-10-27 用户口径] 第三十条【弱势切抱团】═══════════════════════════════
// 用户原话：
//   「当有这个看板时，下面会出现灰色的选股块，从灰色的题材块中核对20日涨幅，看有没有排名前三的
//    股票在其中（同题材），如果有再重新选入，因为行情差时，选市场龙头（也是题材龙头），叫弱势切抱团。
//    并放在最前面，添加文字，弱势切抱团。这个也是之前的从市场的龙头选，而不是题材选，
//    添加下规则和说明文字。…… 如果该题材的股票不是排名第三的话，还是要空仓的。」
// 判据三段：
//   ① 前置 = 第十九条空仓提醒命中（能入选的排名第一题材平均竞价量比 < 25）∧ 非退潮首日 ∧ 非分歧日；
//   ② 选 = 20日涨幅【主板前三】里，挑【与那个灰色题材块同题材】的票（⛔ 不另排一次名次）；
//   ③ 反例 = 前三里没有同题材的票 ⇒ 仍然空仓（⛔ 不替补、不拿第二题材顶）。
describe('tvrb · 第三十条【弱势切抱团】', function() {
  const TOPIC = '工业4.0';
  // 灰色题材块 = 工业4.0，共 10 只（> 8 ⇒ big 档取 2 只）；平均量比 12.96 = 10-26/10-27 的真实数值
  // 龙一 = 大业股份（量比 17.83、占比 3.5%），龙二 = 福莱新材（8.67）
  const NAMES = ['大业股份', '福莱新材', '兆威机电', '甲四', '甲五', '甲六', '甲七', '甲八', '甲九', '甲十'];
  const CODES = ['603278', '605488', '003021', '600004', '600005', '600006', '600007', '600008', '600009', '600010'];
  const DM = dragonMap(NAMES.map(function(n, i) { return [n, i + 1]; }));

  /** 灰色题材块（vr 可控：默认 12.96 ⇒ 命中空仓提醒） */
  function grayTopics(vr) {
    const v = vr === undefined ? 12.96 : vr;
    return [block(TOPIC, 1, NAMES.map(function(n, i) {
      return m(n, {
        aucVolRatio: i === 0 ? v + 4.87 : (i === 1 ? v - 4.29 : v),
        aucShare: i === 0 ? 3.5 : 6.2,
        code: CODES[i]
      });
    }))];
  }

  /** 20日涨幅主板前五（10-26 / 10-27 的真实形状：大业股份在列；凡拓数创 = 创业板 ⇒ 不算名次） */
  const TOP5 = [
    { name: '新华传媒', code: '600825', topic: '文化传媒', pct: 202.59, rank20: 1, mainBoard: true, isYizi: false, suspended: false },
    { name: '大业股份', code: '603278', topic: TOPIC, pct: 89.98, rank20: 2, mainBoard: true, isYizi: false, suspended: false },
    { name: '九阳股份', code: '002242', topic: '家电', pct: 180.11, rank20: 3, mainBoard: true, isYizi: false, suspended: false },
    { name: '凡拓数创', code: '301313', topic: '物理AI', pct: 80.5, rank20: 4, mainBoard: false, isYizi: false, suspended: false },
    { name: '冰山冷热', code: '000530', topic: '冰雪产业', pct: 70.1, rank20: 5, mainBoard: true, isYizi: false, suspended: false }
  ];

  /** 非退潮日 / 非分歧日的采集事实（ready + leader，但占比达标 + 不停牌 ⇒ ebb = null） */
  function ctxOf(pool) {
    return {
      ready: true,
      leader: { name: '新华传媒', topic: '文化传媒', pct: 202.59 },
      leaderSuspended: false,
      leaderShare: 9,
      top5: pool || [],
      siblingDragons: [],
      secondInfo: null
    };
  }

  it('常量：标签 / 配色档 / 题材名 / 前三名', function() {
    expect(WEAK_HUDDLE_TAG).toBe('弱势切抱团');
    expect(WEAK_HUDDLE_TONE).toBe('weakhuddle');
    expect(WEAK_HUDDLE_RULE_NO).toBe('三十');
    expect(WEAK_HUDDLE_TOP_N).toBe(3);
    expect(WEAK_HUDDLE_BLOCK_TOPIC).toContain(WEAK_HUDDLE_TAG);
  });

  it('★ 10-26 实例：工业4.0 退潮（12.96 < 25）+ 大业股份在 20日涨幅主板前三 ⇒ 选入并标【弱势切抱团】', function() {
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf(TOP5) });
    // ① 前置：空仓提醒命中、且不是退潮首日（ebb 接管的那条分支与本条互斥）
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.cashAlert.topic).toBe(TOPIC);
    expect(plan.ebb).toBe(null);
    // ② 选出那一只 = 大业股份（同题材 + 主板第 2 名）
    expect(plan.weakHuddle).toBeTruthy();
    expect(plan.weakHuddle.picks.map(function(p) { return p.name; })).toEqual(['大业股份']);
    const p0 = plan.weakHuddle.picks[0];
    expect(p0.buyActionTag).toBe(WEAK_HUDDLE_TAG);
    expect(p0.buyActionTone).toBe(WEAK_HUDDLE_TONE);
    expect(p0.dragonLabel).toBe('总龙二');            // 20日涨幅名次（⛔ 不是题材龙位）
    expect(p0.holdTag).toBe('');                      // ⛔ 抱团票不冒充【持有】
    expect(p0.position).toBe('');
    // 行内说明把「为什么退潮还买」讲清（§21 模板零计算）
    expect(p0.actionNote).toContain(WEAK_HUDDLE_TAG);
    expect(p0.actionNote).toContain(TOPIC);
    // 平均量比取【cashAlert 同一份文案】（⛔ 不在这里另写一个数字）
    expect(p0.actionNote).toContain(plan.cashAlert.avgVolRatioText);
    expect(p0.actionNote).toContain('前三');
    expect(p0.actionNote).toContain('第 2 名');
    // ③ 块级：独立题材名 + 档位 + 规号
    expect(plan.weakHuddle.block.topic).toBe(WEAK_HUDDLE_BLOCK_TOPIC);
    expect(plan.weakHuddle.isWeakHuddle).toBe(true);
    expect(plan.weakHuddle.tier).toBe(WEAK_HUDDLE_TONE);
    expect(plan.weakHuddle.ruleNo).toBe(WEAK_HUDDLE_RULE_NO);
    expect(plan.weakHuddle.picks).toHaveLength(1);
    // ④ §6：同一份对象挂进买点槽位（四个装饰器经 _buyBlocksOf 遍历）
    expect(plan.buy.weakHuddle).toBe(plan.weakHuddle);
    // ⑤ 进买点名单（卖点侧才会判【持有】而不是【竞价清仓】）
    expect(plan.buyNames.has('大业股份')).toBe(true);
    // ⑥ ⛔ 灰化那一块一行未改：仍整段【分歧日不买】（题材结论 ≠ 股票结论，两处都保留）
    expect(plan.blocks[0].picks.length).toBeGreaterThan(0);
    plan.blocks[0].picks.forEach(function(x) {
      expect(x.buyActionTag).toBe(CASH_NO_BUY_TAG);
    });
    // ⑦ 说明区留痕
    const notes = plan.notes.join('\n');
    expect(notes).toContain(WEAK_HUDDLE_TAG);
    expect(notes).toContain(TOPIC);
    expect(notes).toContain('两处都保留');
  });

  it('★ 两只同题材都在前三 ⇒ 两只都选（用户「如果有再重新选入」）', function() {
    // 把九阳股份换成福莱新材（同题材、主板第 3 名）
    const pool = TOP5.map(function(t) {
      if (t.name !== '九阳股份') return t;
      return { name: '福莱新材', code: '605488', topic: TOPIC, pct: 150.2, rank20: 3, mainBoard: true, isYizi: false, suspended: false };
    });
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf(pool) });
    expect(plan.weakHuddle.picks.map(function(p) { return p.name; })).toEqual(['大业股份', '福莱新材']);
    plan.weakHuddle.picks.forEach(function(p) {
      expect(p.buyActionTag).toBe(WEAK_HUDDLE_TAG);
      expect(p.buyActionTone).toBe(WEAK_HUDDLE_TONE);
    });
  });

  it('★ 反例（用户「如果该题材的股票不是排名第三的话，还是要空仓的」）：前三没有同题材 ⇒ 仍然空仓', function() {
    // 大业股份掉到主板第 4 名 ⇒ 前三 = 新华传媒 / 九阳股份 / 凡拓数创（都不是工业4.0）
    const pool = [
      { name: '新华传媒', code: '600825', topic: '文化传媒', pct: 202.59, rank20: 1, mainBoard: true, isYizi: false, suspended: false },
      { name: '九阳股份', code: '002242', topic: '家电', pct: 180.11, rank20: 2, mainBoard: true, isYizi: false, suspended: false },
      { name: '凡拓数创', code: '301313', topic: '物理AI', pct: 170.5, rank20: 3, mainBoard: true, isYizi: false, suspended: false },
      { name: '大业股份', code: '603278', topic: TOPIC, pct: 89.98, rank20: 4, mainBoard: true, isYizi: false, suspended: false },
      { name: '冰山冷热', code: '000530', topic: '冰雪产业', pct: 70.1, rank20: 5, mainBoard: true, isYizi: false, suspended: false }
    ];
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf(pool) });
    expect(plan.cashAlert.show).toBe(true);          // 空仓提醒照旧
    expect(plan.weakHuddle).toBe(null);              // ⛔ 不选、不替补
    expect(plan.buy.weakHuddle).toBe(null);
    // ⚠️ buyNames 里【照旧】会有大业股份 —— 它是灰块的龙一，买点名单收的是「今天标了买标签的票」，
    //   与本条选不选它无关（本条只是「今天能不能买」的结论，不改题材通道的名单）。
    const notes = plan.notes.join('\n');
    expect(notes).toContain('今天仍然空仓');
    expect(notes).toContain(TOPIC);
    // 灰化照旧：那一块仍是【分歧日不买】
    expect(plan.blocks[0].picks[0].buyActionTag).toBe(CASH_NO_BUY_TAG);
  });

  it('★★ 2026-08-18 天洋新材：屏幕上排第 3 ⇒ 说明就必须写【总龙三 / 主板第 3 名】', function() {
    // 用户口径（两次报障）：规则说明里的名次必须与「20日涨幅」toggle 屏幕上看到的名次逐只一致。
    // 8/18 当前列表（97 行、无补位行）主板前五 = 一鸣/高争/天洋/百花/誉衡 ⇒ 天洋 = 总龙三。
    const DISPLAY_TOP5 = [
      { name: '一鸣食品', code: '605179', topic: '食品饮料', pct: 144.60, rank20: 1, mainBoard: true, buyable: true },
      { name: '高争民爆', code: '002827', topic: '基础建设', pct: 139.96, rank20: 2, mainBoard: true, buyable: true },
      { name: '天洋新材', code: '603330', topic: TOPIC, pct: 111.27, rank20: 3, mainBoard: true, buyable: true },
      { name: '百花医药', code: '600721', topic: '实控人变更', pct: 102.61, rank20: 4, mainBoard: true, buyable: true },
      { name: '誉衡药业', code: '002437', topic: '医药', pct: 76.68, rank20: 5, mainBoard: true, buyable: true }
    ];
    const ctx = Object.assign(ctxOf(TOP5), { displayTop5: DISPLAY_TOP5, displayTopReady: true });
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctx });
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.weakHuddle).not.toBe(null);          // 第 3 名且同题材 ⇒ 选出
    const notes = plan.notes.join('\n');
    expect(notes).toContain('天洋新材');
    expect(notes).toContain('总龙三');
    // 「主板第 N 名」这句在块自己的说明（reason）里 —— 也必须与屏幕一致（⛔ 不能写成第 5）
    expect(String(plan.weakHuddle.reason || '')).toContain('主板第 3 名');
    expect(String(plan.weakHuddle.reason || '')).not.toContain('主板第 5 名');
    expect((plan.weakHuddle.notes || []).join('\n')).toContain('总龙三');
  });

  it('★★ 2026-08-18 另一种列表状态：出现 20日补位行（爱丽/传智）⇒ 天洋被挤到第 5，不得再选它', function() {
    // 同一交易日、同一 toggle：列表多出两只「20天」补位行时，天洋就从第 3 变成第 5。
    // ⇒ 规则必须跟着屏幕走（补位票占名次、但没有竞价数据不能买）。
    const DISPLAY_TOP5 = [
      { name: '爱丽家居', code: '603221', topic: '家居用品', pct: 156.85, rank20: 1, mainBoard: true, buyable: false },
      { name: '一鸣食品', code: '605179', topic: '食品饮料', pct: 144.60, rank20: 2, mainBoard: true, buyable: true },
      { name: '传智教育', code: '003032', topic: 'AI应用', pct: 142.44, rank20: 3, mainBoard: true, buyable: false },
      { name: '高争民爆', code: '002827', topic: '基础建设', pct: 139.96, rank20: 4, mainBoard: true, buyable: true },
      { name: '天洋新材', code: '603330', topic: TOPIC, pct: 111.27, rank20: 5, mainBoard: true, buyable: true }
    ];
    const ctx = Object.assign(ctxOf(TOP5), { displayTop5: DISPLAY_TOP5, displayTopReady: true });
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctx });
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.weakHuddle).toBe(null);              // ⛔ 天洋第 5，不在前三 ⇒ 不选
    const notes = plan.notes.join('\n');
    expect(notes).toContain('爱丽家居');
    expect(notes).toContain('一鸣食品');
    expect(notes).toContain('传智教育');
    expect(notes).not.toContain('天洋新材');          // ⛔ 不再把第 5 名说成第 3 名
  });

  it('★ 前三里有同题材票但没有 9:25 竞价数据 ⇒ 只占名次、不当买入票，仍然空仓', function() {
    // 11-10 的「候选池只收 9:25 名单」不能被放宽：displayTop5 里 buyable=false 的票只参与名次。
    const DISPLAY_TOP5 = [
      { name: '大业股份', code: '603278', topic: TOPIC, pct: 120.0, rank20: 1, mainBoard: true, buyable: false },
      { name: '新华传媒', code: '600825', topic: '文化传媒', pct: 110.0, rank20: 2, mainBoard: true, buyable: true },
      { name: '九阳股份', code: '002242', topic: '家电', pct: 100.0, rank20: 3, mainBoard: true, buyable: true },
      { name: '冰山冷热', code: '000530', topic: '冰雪产业', pct: 90.0, rank20: 4, mainBoard: true, buyable: true },
      { name: '福莱新材', code: '605488', topic: TOPIC, pct: 80.0, rank20: 5, mainBoard: true, buyable: true }
    ];
    const ctx = Object.assign(ctxOf(TOP5), { displayTop5: DISPLAY_TOP5, displayTopReady: true });
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctx });
    expect(plan.weakHuddle).toBe(null);              // 大业无竞价数据 ⇒ 不能买；福莱第 5 ⇒ 不在前三
    expect(plan.notes.join('\n')).toContain('没有可买的');
  });

  // ══════════════════════════════════════════════════════════════════════════════════════
  // ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 用户口径] 抱团票【自己】9:25 竞价跌停 ⇒ 抱团不成立
  //   用户原话：「现在是抱团规则也是一样当天竞价跌停，抱团就不成立了。这是个硬性标准。
  //     8月21一鸣食品，9/16 国芳、11/2 新华都是竞价跌停，30条就不成立」
  //     「30条只加上当天竞价跌停的情况，变灰色……说明抱团不成立，不及预期，确实不能买了」
  // ══════════════════════════════════════════════════════════════════════════════════════
  it('★★ 抱团票自己竞价跌停 ⇒ 标签『抱团不成立 · 竞价跌停』、行灰化、不进买点名单', function() {
    // 形状 = 8/21 一鸣食品：前三第 1 就是同题材票，但它自己 9:25 竞价 −9.96%（主板跌停）
    const DISPLAY_TOP5 = [
      { name: '大业股份', code: '603278', topic: TOPIC, pct: 144.60, rank20: 1, mainBoard: true, buyable: true, aucPct: -9.96 },
      { name: '一鸣食品', code: '605179', topic: '食品饮料', pct: 139.96, rank20: 2, mainBoard: true, buyable: true, aucPct: 0.5 },
      { name: '高争民爆', code: '002827', topic: '基础建设', pct: 111.27, rank20: 3, mainBoard: true, buyable: true, aucPct: 1.2 },
      { name: '百花医药', code: '600721', topic: '实控人变更', pct: 102.61, rank20: 4, mainBoard: true, buyable: true, aucPct: 0 },
      { name: '誉衡药业', code: '002437', topic: '医药', pct: 76.68, rank20: 5, mainBoard: true, buyable: true, aucPct: 0 }
    ];
    const ctx = Object.assign(ctxOf(TOP5), { displayTop5: DISPLAY_TOP5, displayTopReady: true });
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctx });
    expect(plan.weakHuddle).not.toBe(null);           // 行仍然显示（用户「变灰色」而不是删掉）
    const pick = plan.weakHuddle.picks[0];
    expect(pick.name).toBe('大业股份');
    expect(pick.buyActionTag).toBe(WEAK_HUDDLE_LIMITDOWN_NO_BUY_TAG);
    expect(pick.noBuyRowGray).toBe(true);
    expect(plan.buyNames.has('大业股份')).toBe(false);  // ⛔ 今天不买、也不替补
    const notes = plan.notes.join('\n');
    expect(notes).toContain('抱团不成立');
    expect(notes).toContain('不买');
    expect(String(plan.weakHuddle.reason || '')).toContain('竞价跌停');
    expect(String(pick.actionNote || '')).toContain('-9.96%');
  });

  it('★ 回归：抱团票当天没跌停（竞价 +2.00%）⇒ 仍按第三十条买入（标签不变、进买点名单）', function() {
    const DISPLAY_TOP5 = [
      { name: '大业股份', code: '603278', topic: TOPIC, pct: 144.60, rank20: 1, mainBoard: true, buyable: true, aucPct: 2.0 },
      { name: '一鸣食品', code: '605179', topic: '食品饮料', pct: 139.96, rank20: 2, mainBoard: true, buyable: true, aucPct: 0.5 },
      { name: '高争民爆', code: '002827', topic: '基础建设', pct: 111.27, rank20: 3, mainBoard: true, buyable: true, aucPct: 1.2 },
      { name: '百花医药', code: '600721', topic: '实控人变更', pct: 102.61, rank20: 4, mainBoard: true, buyable: true, aucPct: 0 },
      { name: '誉衡药业', code: '002437', topic: '医药', pct: 76.68, rank20: 5, mainBoard: true, buyable: true, aucPct: 0 }
    ];
    const ctx = Object.assign(ctxOf(TOP5), { displayTop5: DISPLAY_TOP5, displayTopReady: true });
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctx });
    expect(plan.weakHuddle).not.toBe(null);
    expect(plan.weakHuddle.picks[0].buyActionTag).toBe(WEAK_HUDDLE_TAG);
    expect(plan.weakHuddle.picks[0].noBuyRowGray).toBeFalsy();
    expect(plan.buyNames.has('大业股份')).toBe(true);
  });

  it('§10：20日涨幅前五还没就绪 ⇒ 不猜，说明区写「判不出」（⛔ 不等于今天没有抱团票）', function() {
    const noPool = ctxOf(null);
    delete noPool.top5;
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: noPool });
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.weakHuddle).toBe(null);
    expect(plan.notes.join('\n')).toContain('判不出');
  });

  // ══════════════════════════════════════════════════════════════════════════════════════
  // ★★ [CORE-CAT 2026-10-29 用户报障] 同题材判定必须过【核心词大类归一】
  //   用户原话：「九阳股份就是大消费的题材，没有判断出来，20日涨幅也在前三，我之前不是叫你，
  //     用核心词判断吗？九阳股份细分家电和电子商务，我把它归在大消费的核心词里面了。」
  //   根因：块名 = 核心管理里的【大类名】（大消费），池里的 topic = 行上的【细分题材原文】（家电）
  //     ⇒ 严格字符串相等永远认不上。修复后走 _sameTopicLoose(…, coreRes)，与 classifyMainTopic 同一把尺子。
  // ══════════════════════════════════════════════════════════════════════════════════════
  it('★ 10-29 报障：灰色块【大消费】+ 前三含 九阳股份（家电,电子商务）⇒ 必须选出（核心词归一）', function() {
    // 灰色块换成【大类名】大消费（核心管理里 家电 / 电子商务 都归在它下面）
    const big = [block('大消费', 1, NAMES.map(function(n, i) {
      return m(n, {
        aucVolRatio: i === 0 ? 17.83 : (i === 1 ? 8.67 : 12.96),
        aucShare: i === 0 ? 3.5 : 6.2,
        code: CODES[i]
      });
    }))];
    // 池里九阳股份的 topic 保持【细分原文】（采集层的真实形状）
    const pool = TOP5.map(function(t) {
      if (t.name !== '九阳股份') return t;
      return Object.assign({}, t, { topic: '家电,电子商务' });
    });
    const coreTopics = [{ name: '大消费', synonyms: ['家电', '电子商务'] }];
    const plan = buildTopicVolRatioPlan(big, DM, { ebbCtx: ctxOf(pool), coreTopics: coreTopics });
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.cashAlert.topic).toBe('大消费');
    expect(plan.weakHuddle).toBeTruthy();
    expect(plan.weakHuddle.picks.map(function(p) { return p.name; })).toEqual(['九阳股份']);
    expect(plan.weakHuddle.picks[0].buyActionTag).toBe(WEAK_HUDDLE_TAG);
    // ⛔ 说明区不许再出现「没有大消费 的股票 / 今天仍然空仓」
    expect(plan.notes.join('\n')).not.toContain('今天仍然空仓');
  });

  it('§11：核心词表【没登记】家电 ⇒ 认不上大消费，仍按旧口径空仓（不给错建议）', function() {
    const big = [block('大消费', 1, NAMES.map(function(n, i) {
      return m(n, { aucVolRatio: 12.96, aucShare: 6.2, code: CODES[i] });
    }))];
    // 核心词表只有别的大类，认不出家电 ⇒ 归一后仍是两个名字
    const plan = buildTopicVolRatioPlan(big, DM, {
      ebbCtx: ctxOf(TOP5),
      coreTopics: [{ name: 'AI应用', synonyms: ['文化传媒'] }]
    });
    expect(plan.weakHuddle).toBe(null);
    expect(plan.notes.join('\n')).toContain('今天仍然空仓');
  });

  it('§11 未命中：量比达标（30 ⇒ 空仓提醒不触发）⇒ 本条零行为，池子里有同题材票也不选', function() {
    const plan = buildTopicVolRatioPlan(grayTopics(30), DM, { ebbCtx: ctxOf(TOP5) });
    expect(plan.cashAlert.show).toBe(false);
    expect(plan.weakHuddle).toBe(null);
    expect(plan.buy.weakHuddle).toBe(null);
    expect(plan.notes.join('\n')).not.toContain('第' + WEAK_HUDDLE_RULE_NO + '条');
  });

  it('★ 互斥：退潮首日已接管买点通道 ⇒ 本条不出（⛔ 不许两条同时输出买点）', function() {
    const ctx = ctxOf(TOP5);
    ctx.leaderSuspended = true;                      // 总龙停牌 ⇒ 第二十一条退潮首日成立
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctx });
    expect(plan.ebb).not.toBe(null);
    expect(plan.weakHuddle).toBe(null);
    expect(plan.buy.weakHuddle).toBe(null);
    expect(plan.notes.join('\n')).not.toContain('第' + WEAK_HUDDLE_RULE_NO + '条');
  });

  it('计入「选股 N 只」但按名字去重：抱团那只同时也在灰化块里 ⇒ 只算一只', function() {
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf(TOP5) });
    const grayNames = [];
    plan.blocks.forEach(function(b) { (b.picks || []).forEach(function(p) { grayNames.push(p.name); }); });
    // 大业股份是灰块的龙一 ⇒ 一定在灰块里出现过
    expect(grayNames).toContain('大业股份');
    // ★★ [BUYABLE-COUNT 2026-11-19 用户口径] 旧断言 = 「去重后仍等于灰块只数」（数行数）。
    //   新口径：灰块那一整批挂着【分歧日不买】⇒ 一只都不计入；能下单的只有抱团那只 ⇒ 1。
    expect(grayNames.length).toBeGreaterThan(0);        // 灰块确实照常列出（用户「不用去掉」）
    expect(plan.pickCount).toBe(1);
    expect(plan.weakHuddle.picks.map(function(p) { return p.name; })).toHaveLength(1);
  });

  it('规则手册：第三十条必须写清「触发时机 / 从市场龙头选 / 前三 / 没有就还是空仓 / 放最前面」', function() {
    const all = buildTvrbRulesLines().join('\n');
    expect(all).toContain('三十、【' + WEAK_HUDDLE_TAG + '】');
    expect(all).toContain('从【市场龙头】选，不是选题材');
    expect(all).toContain('20日涨幅主板前三名');
    expect(all).toContain(WEAK_HUDDLE_TAG);
    expect(all).toContain('今天仍然空仓');
    expect(all).toContain('排在【最前面】');
    expect(all).toContain(String(TVRB_CASH_ALERT_AVG_VR));
    // ⛔ 与第十九条（空仓提醒）、第二十九条（十日涨幅候补）都写明关系
    expect(all).toContain(CASH_NO_BUY_TAG);
    expect(all).toContain(RANGE10_BACKUP_TAG);
  });
});

// ══ ★★ [CATCH-UP 2026-10-27 用户口径] 第三十一条【补涨题材】═══════════════════════════════
// 用户原话：
//   「这个题材因为平均量比不符，所以是灰色，需要添加下规则，如果20日涨幅（竞价口径），
//    该题材的股票有2-3只处在6-10名中，也就是有该题材的2只或者3只票排在后面，那么称做补涨题材，
//    补涨题材一般处在低位，所以很多时候该题材的平均量比不符，但是后期涨势却很好，
//    但是选票的时候只选连板票比较强势，所以该题材的选大业股份。」
// 三个歧义点用户拍板（AskUserQuestion）：
//   ① 题材口径 = 【严格只数灰色题材块本身】，⛔ 不把成员的其他标签并进来；
//   ② 数量门槛 = 【恰好 2~3 只】，4 只以上不算（那时它已是主线）；
//   ③ 这几只里【一只连板都没有】⇒ 仍然空仓（⛔ 不选、不替补）。
// 判据四段：
//   ① 前置 = 第十九条空仓提醒命中（能入选的排名第一题材平均竞价量比 < 25）∧ 非退潮首日 ∧ 非分歧日；
//   ② 池子 = 20日涨幅【主板第 6~10 名】（ebbCtx.topicPool，前十富化）；
//   ③ 数 = 该灰色题材在里面占【恰好 2~3 只】；从这几只里【只留连板票】（连板天数 ≥ 2）；
//   ④ 反例 = 数量不对 / 无连板 ⇒ 仍然空仓，⛔ 不重排一次名次、不拿别的题材顶。
describe('tvrb · 第三十一条【补涨题材】', function() {
  const TOPIC = '工业4.0';
  // 灰色题材块 = 工业4.0，共 10 只（> 8 ⇒ big 档取 2 只 = 大业股份 + 福莱新材）；
  // 平均量比 12.96 < 25 ⇒ 命中空仓提醒（与第三十条夹具同一份，两条规则看同一天同一块）
  const NAMES = ['大业股份', '福莱新材', '兆威机电', '甲四', '甲五', '甲六', '甲七', '甲八', '甲九', '甲十'];
  const CODES = ['603278', '605488', '003021', '600004', '600005', '600006', '600007', '600008', '600009', '600010'];
  const DM = dragonMap(NAMES.map(function(n, i) { return [n, i + 1]; }));

  /** 灰色题材块（vr 可控：默认 12.96 ⇒ 命中空仓提醒） */
  function grayTopics(vr) {
    const v = vr === undefined ? 12.96 : vr;
    return [block(TOPIC, 1, NAMES.map(function(n, i) {
      return m(n, {
        aucVolRatio: i === 0 ? v + 4.87 : (i === 1 ? v - 4.29 : v),
        aucShare: i === 0 ? 3.5 : 6.2,
        code: CODES[i]
      });
    }))];
  }

  /**
   * 20日涨幅主板前十（10-23 的【真实形状】）：
   *   1 新华传媒 193.62% / 2 九阳股份 125.45% / 3 慈文传媒 93.43% / 4 冰山冷热 85.77% / 5 海洋王 80.53%
   *   6 大业股份 78.12%（工业4.0，截至 T-1 五连板）/ 7 宁波东力 76.21% / 8 三峡新材 67.01%
   *   9 新华文轩 61.79% / 10 百洋股份 56.73%
   * ⇒ 工业4.0 在第 6~10 名里【只有大业股份 1 只】= 用户给的那一天的反例。
   * over 用 rank20 覆盖某一名（造「恰好 2 只 / 4 只 / 无连板」等场景）。
   */
  function pool10(over) {
    const base = [
      { name: '新华传媒', code: '600825', topic: '文化传媒', pct: 193.62, rank20: 1, streak: null },
      { name: '九阳股份', code: '002242', topic: '家电', pct: 125.45, rank20: 2, streak: null },
      { name: '慈文传媒', code: '002343', topic: 'AI视频', pct: 93.43, rank20: 3, streak: null },
      { name: '冰山冷热', code: '000530', topic: '冰雪产业', pct: 85.77, rank20: 4, streak: null },
      { name: '海洋王', code: '002724', topic: 'LED', pct: 80.53, rank20: 5, streak: null },
      { name: '大业股份', code: '603278', topic: TOPIC, pct: 78.12, rank20: 6, streak: 5, streakLabel: '五板' },
      { name: '宁波东力', code: '002164', topic: '机器人概念', pct: 76.21, rank20: 7, streak: 0 },
      { name: '三峡新材', code: '600293', topic: '玻璃', pct: 67.01, rank20: 8, streak: 0 },
      { name: '新华文轩', code: '601811', topic: '文化传媒', pct: 61.79, rank20: 9, streak: null },
      { name: '百洋股份', code: '002696', topic: '水产品', pct: 56.73, rank20: 10, streak: null }
    ];
    const rows = (over || []).reduce(function(acc, o) {
      return acc.map(function(t) { return t.rank20 === o.rank20 ? Object.assign({}, t, o) : t; });
    }, base);
    // 形状对齐 decision-collect 的 _enrich（本规则只读 name/topic/pct/code/rank20/streak）
    return rows.map(function(t) {
      return {
        name: t.name,
        code: t.code,
        pct: t.pct,
        topic: t.topic,
        rank20: t.rank20,
        rank: null,
        mainBoard: true,
        isYizi: false,
        suspended: false,
        streak: t.streak === undefined ? null : t.streak,
        // decision-collect 富化时挂的档位文案（getStreakLabel 的唯一实现）；夹具缺省 '' ⇒ 走回退自拼
        streakLabel: t.streakLabel || '',
        // ★ [PICK-GATE 2026-12-13 三修] 采集层打的「这只票今天在不在早盘竞价看板行内」标记。
        //   夹具缺省 null = 判不出 ⇒ 规则层不闸（§10），⛔ 别改成 false（那会砍掉所有老用例的票）。
        onBoard: t.onBoard === undefined ? null : t.onBoard
      };
    });
  }

  /** 采集事实：ready + leader + 非退潮日 / 非分歧日；top5 / topicPool 可覆盖 */
  function ctxOf(opts) {
    const o = opts || {};
    const full = pool10();
    return {
      ready: true,
      leader: { name: '新华传媒', topic: '文化传媒', pct: 193.62 },
      leaderSuspended: false,
      leaderShare: 9,
      // 第三十条（前三）用；默认给前十里的前五 ⇒ 里面没有工业4.0（本条与第三条互不干扰）
      top5: o.top5 || full.slice(0, 5),
      // 第三十一条（第 6~10 名）用
      topicPool: Object.prototype.hasOwnProperty.call(o, 'topicPool') ? o.topicPool : full,
      siblingDragons: [],
      secondInfo: null
    };
  }

  it('常量：标签 / 配色档 / 规号 / 名次区间 / 数量门槛 / 连板门槛', function() {
    expect(CATCH_UP_TAG).toBe('补涨题材');
    expect(CATCH_UP_TONE).toBe('catchup');
    expect(CATCH_UP_RULE_NO).toBe('三十一');
    expect(CATCH_UP_RANK_FROM).toBe(6);
    expect(CATCH_UP_RANK_TO).toBe(10);
    expect(CATCH_UP_MIN_COUNT).toBe(2);
    expect(CATCH_UP_MAX_COUNT).toBe(3);
    expect(CATCH_UP_MIN_STREAK).toBe(2);
    expect(CATCH_UP_BLOCK_TOPIC).toContain(CATCH_UP_TAG);
    // ⛔ 名次区间不能和第三十条（前三）重叠，否则同一天两条会抢同一只票
    expect(CATCH_UP_RANK_FROM).toBeGreaterThan(WEAK_HUDDLE_TOP_N);
    expect(CATCH_UP_MAX_COUNT).toBeGreaterThan(CATCH_UP_MIN_COUNT - 1);
  });

  it('★ 10-23 反例（用户给的那一天）：工业4.0 在第 6~10 名只有大业股份 1 只 ⇒ 数量不足、仍然空仓', function() {
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf() });
    // ① 前置成立：空仓提醒命中，灰色题材块 = 工业4.0，且不是退潮日 / 分歧日
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.cashAlert.topic).toBe(TOPIC);
    expect(plan.ebb).toBe(null);
    expect(plan.divergeBuy).toBe(null);
    // ② 本条不生效（用户口径：2~3 只才算补涨题材）
    expect(plan.catchUp).toBe(null);
    expect(plan.buy.catchUp).toBe(null);
    // ③ §10 不沉默：说明区讲清「占几只 / 为什么不算」
    const notes = plan.notes.join('\n');
    expect(notes).toContain('第' + CATCH_UP_RULE_NO + '条');
    expect(notes).toContain(TOPIC);
    expect(notes).toContain('占 1 只');
    expect(notes).toContain('不足 2 只 = 个别票，不成题材');
    expect(notes).toContain('本条不生效');
    // ④ §11 灰化那一块一行未改：仍是【分歧日不买】（题材结论 ≠ 股票结论）
    expect(plan.blocks[0].picks.length).toBeGreaterThan(0);
    plan.blocks[0].picks.forEach(function(x) {
      expect(x.buyActionTag).toBe(CASH_NO_BUY_TAG);
    });
  });

  it('★ 命中（用户「选大业股份」的场景）：恰好 2 只、只有一只是连板 ⇒ 只选连板那只', function() {
    // 把第 7 名换成同题材的福莱新材（首板 = streak 1 ⇒ 不算连板）
    const pool = pool10([
      { rank20: 7, name: '福莱新材', code: '605488', topic: TOPIC, pct: 76.21, streak: 1 }
    ]);
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf({ topicPool: pool }) });
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.catchUp).toBeTruthy();
    // ① 只选连板票：大业股份（6 连板）；福莱新材首板 ⇒ 留在灰块里，不上榜
    expect(plan.catchUp.picks.map(function(p) { return p.name; })).toEqual(['大业股份']);
    const p0 = plan.catchUp.picks[0];
    expect(p0.buyActionTag).toBe(CATCH_UP_TAG);
    expect(p0.buyActionTone).toBe(CATCH_UP_TONE);
    expect(p0.holdTag).toBe('');                     // ⛔ 补涨票不冒充【持有】
    expect(p0.position).toBe('');
    // ② 行内说明（§21 模板零计算）：为什么退潮还买 + 为什么是它
    expect(p0.actionNote).toContain(CATCH_UP_TAG);
    expect(p0.actionNote).toContain(TOPIC);
    expect(p0.actionNote).toContain('五板');        // 复用 getStreakLabel 的档位文案（§6）
    expect(p0.actionNote).toContain('第 6 名');
    expect(p0.actionNote).toContain('只选连板票');
    expect(p0.actionNote).toContain(plan.cashAlert.avgVolRatioText);   // 同一份量比文案
    // ③ 块级：独立题材名 + 档位 + 规号 + 标记位
    expect(plan.catchUp.block.topic).toBe(CATCH_UP_BLOCK_TOPIC);
    expect(plan.catchUp.tier).toBe(CATCH_UP_TONE);
    expect(plan.catchUp.ruleNo).toBe(CATCH_UP_RULE_NO);
    expect(plan.catchUp.isCatchUp).toBe(true);
    expect(plan.catchUp.qualified).toBe(true);
    expect(plan.catchUp.picks).toHaveLength(1);
    // ④ §6 同一份对象挂进买点槽位（四个装饰器经 _buyBlocksOf 遍历）
    expect(plan.buy.catchUp).toBe(plan.catchUp);
    // ⑤ 说明区留痕：讲清「补涨题材 / 低位 / 两处都保留」
    const notes = plan.notes.join('\n');
    expect(notes).toContain(CATCH_UP_TAG);
    expect(notes).toContain('低位补涨题材');
    expect(notes).toContain('五板');
    expect(notes).toContain('两处都保留');
    // ⑥ 灰化那一块照旧【分歧日不买】、票一只不少
    expect(plan.blocks[0].picks).toHaveLength(2);
    plan.blocks[0].picks.forEach(function(x) {
      expect(x.buyActionTag).toBe(CASH_NO_BUY_TAG);
    });
  });

  it('★ 恰好 2 只且【两只都连板】⇒ 两只都选（用户「有该题材的2只或者3只票」）', function() {
    const pool = pool10([
      { rank20: 7, name: '福莱新材', code: '605488', topic: TOPIC, pct: 76.21, streak: 3 }
    ]);
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf({ topicPool: pool }) });
    expect(plan.catchUp).toBeTruthy();
    expect(plan.catchUp.picks.map(function(p) { return p.name; })).toEqual(['大业股份', '福莱新材']);
    plan.catchUp.picks.forEach(function(p) {
      expect(p.buyActionTag).toBe(CATCH_UP_TAG);
      expect(p.buyActionTone).toBe(CATCH_UP_TONE);
    });
    expect(plan.catchUp.picks[1].actionNote).toContain('3连板');
  });

  // ★★ [CORE-CAT 2026-10-29 用户报障] 与第三十条同一把尺子：同题材必须过核心词大类归一
  //   （块名 = 大类【大消费】，池里的 topic = 细分原文【家电 / 电子商务】）
  it('★ 10-29 同源：灰色块【大消费】+ 第 6~10 名里 2 只【家电/电子商务】⇒ 认成补涨题材', function() {
    const big = [block('大消费', 1, NAMES.map(function(n, i) {
      return m(n, {
        aucVolRatio: i === 0 ? 17.83 : (i === 1 ? 8.67 : 12.96),
        aucShare: i === 0 ? 3.5 : 6.2,
        code: CODES[i]
      });
    }))];
    const pool = pool10([
      { rank20: 6, name: '大业股份', topic: '家电', streak: 5 },
      { rank20: 7, name: '宁波东力', topic: '电子商务', streak: 3 }
    ]);
    const plan = buildTopicVolRatioPlan(big, DM, {
      ebbCtx: ctxOf({ topicPool: pool }),
      coreTopics: [{ name: '大消费', synonyms: ['家电', '电子商务'] }]
    });
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.cashAlert.topic).toBe('大消费');
    expect(plan.catchUp).toBeTruthy();
    expect(plan.catchUp.picks.map(function(p) { return p.name; })).toEqual(['大业股份', '宁波东力']);
    plan.catchUp.picks.forEach(function(p) {
      expect(p.buyActionTag).toBe(CATCH_UP_TAG);
    });
  });

  it('★ 边界：恰好 3 只 ⇒ 仍算补涨题材（上界含等号）', function() {
    const pool = pool10([
      { rank20: 7, name: '福莱新材', code: '605488', topic: TOPIC, pct: 76.21, streak: 3 },
      { rank20: 8, name: '兆威机电', code: '003021', topic: TOPIC, pct: 67.01, streak: 2 }
    ]);
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf({ topicPool: pool }) });
    expect(plan.catchUp).toBeTruthy();
    expect(plan.catchUp.picks.map(function(p) { return p.name; }))
      .toEqual(['大业股份', '福莱新材', '兆威机电']);
  });

  it('★ 反例（用户「2~3只」的另一半）：4 只以上不算 —— 那已是主线，不是低位补涨', function() {
    const pool = pool10([
      { rank20: 7, name: '福莱新材', code: '605488', topic: TOPIC, pct: 76.21, streak: 3 },
      { rank20: 8, name: '兆威机电', code: '003021', topic: TOPIC, pct: 67.01, streak: 2 },
      { rank20: 9, name: '甲四', code: '600004', topic: TOPIC, pct: 61.79, streak: 0 }
    ]);
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf({ topicPool: pool }) });
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.catchUp).toBe(null);
    expect(plan.buy.catchUp).toBe(null);
    const notes = plan.notes.join('\n');
    expect(notes).toContain('占 4 只');
    expect(notes).toContain('4 只以上说明它已是主线，不是低位补涨');
    expect(notes).toContain('本条不生效');
  });

  it('★ 反例（用户拍板第 ③ 点）：数量够但没有【一只连板】⇒ 仍然空仓（不选、不替补）', function() {
    const pool = pool10([
      { rank20: 6, name: '大业股份', code: '603278', topic: TOPIC, pct: 78.12, streak: 1, streakLabel: '' },   // 首板
      { rank20: 7, name: '福莱新材', code: '605488', topic: TOPIC, pct: 76.21, streak: null } // 连板天数未知 ⇒ 不算
    ]);
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf({ topicPool: pool }) });
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.catchUp).toBe(null);
    expect(plan.buy.catchUp).toBe(null);
    const notes = plan.notes.join('\n');
    expect(notes).toContain('一只连板票都没有');
    expect(notes).toContain('今天仍然空仓');
    // 明细里把「未知 ≠ 首板」写清（§10 不猜）
    expect(notes).toContain('连板天数未知');
    // ⛔ 绝不能把 null 渲染成「0连板」（`Number(null)` = 0 的经典陷阱）
    expect(notes).not.toContain('0连板');
    // 灰化照旧
    plan.blocks[0].picks.forEach(function(x) {
      expect(x.buyActionTag).toBe(CASH_NO_BUY_TAG);
    });
  });

  it('★ 严格口径（用户拍板第 ① 点）：只数灰色题材块本身，⛔ 不把成员的其他标签并进来', function() {
    // 第 7/8 名是【机器人概念】而非工业4.0 —— 大业股份身上虽然也挂着机器人概念，
    // 但本规则只认 cashAlert.topic（工业4.0）⇒ 仍算「只有 1 只」。
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf() });
    expect(plan.catchUp).toBe(null);
    expect(plan.notes.join('\n')).toContain('占 1 只');
  });

  it('§10：20日涨幅前十还没就绪 ⇒ 不猜，说明区写「判不出」（⛔ 不等于今天没有补涨题材）', function() {
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf({ topicPool: null }) });
    expect(plan.cashAlert.show).toBe(true);
    expect(plan.catchUp).toBe(null);
    expect(plan.buy.catchUp).toBe(null);
    const notes = plan.notes.join('\n');
    expect(notes).toContain('判不出');
    expect(notes).toContain('≠ 今天没有补涨题材');
  });

  it('§11 未命中：量比达标（30 ⇒ 空仓提醒不触发）⇒ 本条零行为', function() {
    const pool = pool10([
      { rank20: 7, name: '福莱新材', code: '605488', topic: TOPIC, pct: 76.21, streak: 3 }
    ]);
    const plan = buildTopicVolRatioPlan(grayTopics(30), DM, { ebbCtx: ctxOf({ topicPool: pool }) });
    expect(plan.cashAlert.show).toBe(false);
    expect(plan.catchUp).toBe(null);
    expect(plan.buy.catchUp).toBe(null);
    expect(plan.notes.join('\n')).not.toContain('第' + CATCH_UP_RULE_NO + '条');
  });

  it('★ 互斥：退潮首日已接管买点通道 ⇒ 本条不出（⛔ 不许两条同时输出买点）', function() {
    // 退潮判定有两道前置闸：① 总龙题材必须是【主线题材】（前十里同题材 ≥3 只）；
    // ② 总龙连板 ≥2。这里把第 4 名也改成文化传媒 ⇒ 前十里文化传媒 3 只 = 主线题材，
    // 于是「总龙停牌」才真的能触发第二十一条退潮首日（否则会先被判成轮动行情）。
    const pool = pool10([
      { rank20: 4, name: '冰山冷热', code: '000530', topic: '文化传媒', pct: 85.77, streak: null },
      { rank20: 7, name: '福莱新材', code: '605488', topic: TOPIC, pct: 76.21, streak: 3 }
    ]);
    const ctx = ctxOf({ topicPool: pool });
    ctx.leaderSuspended = true;                      // 总龙停牌 ⇒ 第二十一条退潮首日成立
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctx });
    expect(plan.ebb).not.toBe(null);
    expect(plan.catchUp).toBe(null);
    expect(plan.buy.catchUp).toBe(null);
    expect(plan.notes.join('\n')).not.toContain('第' + CATCH_UP_RULE_NO + '条');
  });

  it('计入「选股 N 只」但按名字去重：补涨那只同时也在灰化块里 ⇒ 只算一只', function() {
    const pool = pool10([
      { rank20: 7, name: '福莱新材', code: '605488', topic: TOPIC, pct: 76.21, streak: 1 }
    ]);
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf({ topicPool: pool }) });
    expect(plan.catchUp).toBeTruthy();
    const grayNames = [];
    plan.blocks.forEach(function(b) { (b.picks || []).forEach(function(p) { grayNames.push(p.name); }); });
    expect(grayNames).toContain('大业股份');          // 补涨那只一定在灰块里出现过
    // ★★ [BUYABLE-COUNT 2026-11-19 用户口径] 灰块挂着【分歧日不买】⇒ 不计入；
    //   能下单的只有补涨那一只 ⇒ 1（旧断言数的是「去重后的灰块只数」= 数行数）。
    expect(plan.pickCount).toBe(1);
    expect(plan.catchUp.picks.map(function(p) { return p.name; })).toHaveLength(1);
  });

  it('规则手册：第三十一条必须写清「从 6~10 名挑 / 恰好 2~3 只 / 只选连板票 / 没有就连板都没有就空仓」', function() {
    const all = buildTvrbRulesLines().join('\n');
    expect(all).toContain('三十一、【' + CATCH_UP_TAG + '】');
    expect(all).toContain('20日涨幅 · 当日竞价口径 · 主板第 ' + CATCH_UP_RANK_FROM + '~' + CATCH_UP_RANK_TO);
    expect(all).toContain('恰好 ' + CATCH_UP_MIN_COUNT + '~' + CATCH_UP_MAX_COUNT + ' 只');
    expect(all).toContain('只选连板票');
    expect(all).toContain(String(CATCH_UP_MIN_STREAK));
    expect(all).toContain('今天仍然空仓');
    expect(all).toContain(String(TVRB_CASH_ALERT_AVG_VR));
    // ⛔ 与第三十条（弱势切抱团）、第十九条（空仓提醒）都写明关系
    expect(all).toContain(WEAK_HUDDLE_TAG);
    expect(all).toContain(CASH_NO_BUY_TAG);
    // 用户给的那一天的反例必须留档（防止后人「好心」放宽成 1 只也算）
    expect(all).toContain('10-23');
    expect(all).toContain('大业股份');
  });

  // ══ ★★ [PICK-GATE 2026-12-13 三修 用户口径] 取票闸门：当天不在看板行内的票不许进候选 ══════════
  // 用户原话（2026-06-12 沃格光电）：
  //   「6月12日沃格光电为什么在题材量比选股侧的买点上，它当天都不在早盘竞价看板的列表里」
  //   「不是从全市场里面选，是从当天的早盘竞价看板里面的列表里面选」。
  // 判据：候选 = 第 6~10 名 ∧ 同题材 ∧ **onBoard !== false**（灰行也算在屏上）。
  function poolWithGate(over) {
    return pool10([
      { rank20: 7, name: '福莱新材', code: '605488', topic: TOPIC, pct: 76.21, streak: 1 }
    ].concat(over || []));
  }

  it('★ 闸门：第 9 名（沃格光电）当天不在看板行 ⇒ 不进候选，也不算进「恰好 2~3 只」', function() {
    const pool = poolWithGate([
      { rank20: 9, name: '沃格光电', code: '603773', topic: TOPIC, pct: 82.78, streak: 3, onBoard: false }
    ]);
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf({ topicPool: pool }) });
    // ① 沃格光电不上榜
    expect(plan.catchUp).toBeTruthy();
    expect(plan.catchUp.picks.map(function(p) { return p.name; })).toEqual(['大业股份']);
    // ② 说明区讲清「有 2 只票落在第 6~10 名」（第 6 名 + 第 7 名；沃格光电不算进来）
    const notes = plan.notes.join('\n');
    expect(notes).toContain('有 2 只票落在');
    expect(notes).not.toContain('沃格光电');
  });

  it('★ 闸门只剔不补：剔掉后不足 2 只 ⇒ 整条不生效、仍然空仓（⛔ 不拿第 11 名顶）', function() {
    // 第 7 名（福莱新材）当天不在看板 ⇒ 第 6~10 名里只剩大业股份 1 只
    const pool = pool10([
      { rank20: 7, name: '福莱新材', code: '605488', topic: TOPIC, pct: 76.21, streak: 3, onBoard: false }
    ]);
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf({ topicPool: pool }) });
    expect(plan.catchUp).toBe(null);
    expect(plan.notes.join('\n')).toContain('占 1 只');
  });

  it('★ §10：onBoard 判不出（null）⇒ 不闸，票照选（⛔ 绝不把「没取到看板行」当「不在看板」）', function() {
    const pool = poolWithGate([
      { rank20: 9, name: '沃格光电', code: '603773', topic: TOPIC, pct: 82.78, streak: 3, onBoard: null }
    ]);
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf({ topicPool: pool }) });
    expect(plan.catchUp.picks.map(function(p) { return p.name; })).toEqual(['大业股份', '沃格光电']);
  });

  it('★ 灰色行也算：onBoard=true 但 buyable=false（不在正式名单 / 无竞价数据）⇒ 照选', function() {
    // 6-22 宿迁联盛就是这么被误砍的：灰行在屏上，但不在当日正式名单 ⇒ buyable=false。
    // ⛔ 闸门只能用 onBoard，绝不能用 buyable（用户原话「灰色行也算」）。
    const pool = poolWithGate([
      { rank20: 9, name: '宿迁联盛', code: '603065', topic: TOPIC, pct: 82.78, streak: 3, onBoard: true }
    ]);
    pool[8].buyable = false;   // 第 9 名（宿迁联盛）
    const plan = buildTopicVolRatioPlan(grayTopics(), DM, { ebbCtx: ctxOf({ topicPool: pool }) });
    expect(plan.catchUp.picks.map(function(p) { return p.name; })).toEqual(['大业股份', '宿迁联盛']);
  });

  it('★ 静态锁：补涨只看 onBoard（⛔ 不许改成 buyable / 不许看 rank 之外的理由）', function() {
    const src = readFileSync(new URL('./tvrb-blocks.js', import.meta.url), 'utf8');
    expect(src).toContain('if (t.onBoard === false) return false;');
  });
});

// ══ ★★ [LEADER-LIMITDOWN 2026-11-02 用户口径] 第三十二条【题材龙一竞价跌停 ⇒ 弱势切抱团】════════
// 用户原话：
//   「排名第一的题材，不管有多少只，题材内龙一如果跌停，就不要选，要从20日涨幅里选市场总龙一，
//    弱势切抱团，题材内的龙一都跌停了，说明弱势了，就要切抱团，从20日涨幅中选市场总龙一，竞价口径。
//    所以今天题材量比选的应该是九阳股份。」
// 判据四段：
//   ① 只看【排名第一的入选题材】（⛔ 不带只数门槛 —— 用户「不管有多少只」）；
//   ② 该题材的【龙一】9:25 竞价涨幅打在跌停价上（limit-up.js 同一份实现）⇒ 判据成立；
//   ③ 该题材整块【不买】（标签【龙一跌停不买】+ 块上 leaderLimitDownGray 旗子）+ ⛔ 不顺延到排名第二；
//   ④ 买点侧改买【20日涨幅主板第 1 名】= 市场总龙一，标【弱势切抱团】列在最前面。
describe('tvrb · 第三十二条【题材龙一竞价跌停 ⇒ 弱势切抱团】', function() {
  const TOPIC = 'LED';
  // 11-02 真实形状：排名第一的题材 4 只（平均量比 50.02 ⇒ 空仓提醒【不】命中）
  //   龙一 = 海洋王（002724，竞价 -9.99% = 主板跌停）；其余三只正常
  const NAMES = ['海洋王', '甲二', '甲三', '甲四', '甲五', '甲六', '甲七', '甲八', '甲九', '甲十'];
  const CODES = ['002724', '600002', '600003', '600004', '600005',
    '600006', '600007', '600008', '600009', '600010'];
  const DM = dragonMap(NAMES.map(function(n, i) { return [n, i + 1]; }));

  /**
   * 排名第一的入选题材。
   * @param {*} leaderAucPct 龙一的竞价涨幅（-9.99 = 跌停；null = 没数据）
   * @param {number} [count] 只数（默认 4；用来验证「不管有多少只」）
   */
  function topicsOf(leaderAucPct, count) {
    const n = count || 4;
    return [block(TOPIC, 1, NAMES.slice(0, n).map(function(name, i) {
      return m(name, {
        aucPct: i === 0 ? leaderAucPct : 1.2,
        aucVolRatio: i === 0 ? 60.02 : 46.68,      // 平均 50.02（≫ 25 ⇒ 空仓提醒不命中）
        aucShare: i === 0 ? 3.5 : 6.2,
        code: CODES[i]
      });
    }))];
  }

  /** 20日涨幅主板前五（11-02 真实形状：九阳股份 = 市场总龙一） */
  const TOP5 = [
    { name: '九阳股份', code: '002242', topic: '家电', pct: 135.78, rank20: 1, mainBoard: true, isYizi: false, suspended: false },
    { name: '新华传媒', code: '600825', topic: '文化传媒', pct: 110.02, rank20: 2, mainBoard: true, isYizi: false, suspended: false },
    { name: '大业股份', code: '603278', topic: '工业4.0', pct: 89.98, rank20: 3, mainBoard: true, isYizi: false, suspended: false },
    { name: '冰山冷热', code: '000530', topic: '冰雪产业', pct: 70.1, rank20: 4, mainBoard: true, isYizi: false, suspended: false },
    { name: '福莱新材', code: '605488', topic: '工业4.0', pct: 66.2, rank20: 5, mainBoard: true, isYizi: false, suspended: false }
  ];

  /** 采集事实（非退潮日 / 非分歧日：占比达标 + 不停牌 ⇒ ebb = null） */
  function ctxOf(pool) {
    return {
      ready: true,
      leader: { name: '九阳股份', topic: '家电', pct: 135.78 },
      leaderSuspended: false,
      leaderShare: 9,
      top5: pool || [],
      siblingDragons: [],
      secondInfo: null
    };
  }

  it('常量：规号 / 标签 / 独立题材头 / 不买标签', function() {
    expect(TOPIC_LEADER_LIMITDOWN_RULE_NO).toBe('三十二');
    expect(TOPIC_LEADER_LIMITDOWN_TAG).toBe('弱势切抱团');       // 与第三十条同一枚（用户同一个词）
    expect(TOPIC_LEADER_LIMITDOWN_BLOCK_TOPIC).toContain('弱势切抱团');
    expect(TOPIC_LEADER_LIMITDOWN_BLOCK_TOPIC).toContain('跌停');
    expect(TOPIC_LEADER_LIMITDOWN_NO_BUY_TAG).toBe('龙一跌停不买');
    expect(TOPIC_LEADER_LIMITDOWN_NO_BUY_TONE).toBe(EBB_NO_BUY_TONE);   // 同属「不买」那一档（灰化后只看明度）
  });

  it('★ 11-02 实例：题材龙一（海洋王）竞价跌停 ⇒ 本题材不买 + 改买市场总龙一（九阳股份）', function() {
    const plan = buildTopicVolRatioPlan(topicsOf(-9.99), DM, { ebbCtx: ctxOf(TOP5) });
    // ① 前置：这不是退潮日 / 分歧日，空仓提醒也没命中（量比 50.02 ≫ 25）
    expect(plan.ebb).toBe(null);
    expect(plan.cashAlert.show).toBe(false);
    // ② 事实：命中第三十二条
    expect(plan.leaderLimitDown).toBeTruthy();
    expect(plan.leaderLimitDown.topic).toBe(TOPIC);
    expect(plan.leaderLimitDown.name).toBe('海洋王');
    // ③ 被否的题材块：照常列出、整块灰化、每只票【龙一跌停不买】
    expect(plan.blocks).toHaveLength(1);
    expect(plan.blocks[0].leaderLimitDownGray).toBe(true);
    expect(plan.blocks[0].picks.length).toBeGreaterThan(0);
    plan.blocks[0].picks.forEach(function(p) {
      expect(p.buyActionTag).toBe(TOPIC_LEADER_LIMITDOWN_NO_BUY_TAG);
      expect(p.buyActionTone).toBe(TOPIC_LEADER_LIMITDOWN_NO_BUY_TONE);
      expect(p.holdTag).toBe('');
      expect(p.position).toBe('');
      expect(p.actionNote).toContain('竞价跌停');
    });
    // ④ 唯一的买点：20日涨幅市场总龙一（九阳股份），标【弱势切抱团】
    expect(plan.weakHuddle).toBeTruthy();
    expect(plan.weakHuddle.picks.map(function(p) { return p.name; })).toEqual(['九阳股份']);
    const p0 = plan.weakHuddle.picks[0];
    expect(p0.buyActionTag).toBe(TOPIC_LEADER_LIMITDOWN_TAG);
    expect(p0.buyActionTone).toBe(WEAK_HUDDLE_TONE);          // 与第三十条同一档紫罗兰
    expect(p0.dragonLabel).toBe('总龙一');                     // 20日涨幅名次
    expect(p0.holdTag).toBe('');
    expect(p0.actionNote).toContain('海洋王');                  // 讲清为什么换掉它
    expect(p0.actionNote).toContain('市场总龙一');
    // ⑤ 块级：独立题材头 + 规号 + 与第三十条区分用的标记
    expect(plan.weakHuddle.block.topic).toBe(TOPIC_LEADER_LIMITDOWN_BLOCK_TOPIC);
    expect(plan.weakHuddle.ruleNo).toBe(TOPIC_LEADER_LIMITDOWN_RULE_NO);
    expect(plan.weakHuddle.isLeaderLimitDownHuddle).toBe(true);
    expect(plan.weakHuddle.isWeakHuddle).toBe(true);
    // ⑥ §6：同一份对象挂进买点槽位（四个装饰器经 _buyBlocksOf 遍历）
    expect(plan.buy.weakHuddle).toBe(plan.weakHuddle);
    // ⑦ 名单：抱团那只【进】、跌停那只【不进】（否则卖点侧会把跌停票标成【持有】）
    expect(plan.buyNames.has('九阳股份')).toBe(true);
    expect(plan.buyNames.has('海洋王')).toBe(false);
    // ⑧ 「实际选出几只」= 1（跌停那块只作展示，⛔ 不计数）
    expect(plan.pickCount).toBe(1);
    // ⑨ 说明区留痕
    const notes = plan.notes.join('\n');
    expect(notes).toContain('第三十二条');
    expect(notes).toContain('海洋王');
    expect(notes).toContain('九阳股份');
  });

  // ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 用户口径] 第三十二条也收口：
  //   「改抱的市场总龙一」自己也是 9:25 竞价跌停 ⇒ 抱团不成立 ⇒ 灰化、不买。
  it('★★ 11-02 反向：市场总龙一（九阳股份）自己也竞价跌停 ⇒ 抱团不成立、灰化、不进买点名单', function() {
    const TOP5_WITH_DOWN_DRAGON = TOP5.map(function(x, i) {
      return i === 0 ? Object.assign({}, x, { aucPct: -9.97 }) : x;
    });
    const plan = buildTopicVolRatioPlan(topicsOf(-9.99), DM, { ebbCtx: ctxOf(TOP5_WITH_DOWN_DRAGON) });
    expect(plan.weakHuddle).toBeTruthy();
    expect(plan.weakHuddle.isLeaderLimitDownHuddle).toBe(true);
    const p0 = plan.weakHuddle.picks[0];
    expect(p0.name).toBe('九阳股份');
    expect(p0.buyActionTag).toBe(WEAK_HUDDLE_LIMITDOWN_NO_BUY_TAG);
    expect(p0.noBuyRowGray).toBe(true);
    expect(plan.buyNames.has('九阳股份')).toBe(false);   // ⛔ 不买、不替补
    expect(plan.notes.join('\n')).toContain('抱团不成立');
  });

  it('§11：龙一没跌停（-3%）⇒ 零行为变化（不是这条规则的事）', function() {
    const plan = buildTopicVolRatioPlan(topicsOf(-3), DM, { ebbCtx: ctxOf(TOP5) });
    expect(plan.leaderLimitDown).toBe(null);
    expect(plan.weakHuddle).toBe(null);
    expect(plan.buy.weakHuddle).toBe(null);
    expect(plan.blocks[0].leaderLimitDownGray).toBeFalsy();
    // 常规买点标签照旧（⛔ 没被【龙一跌停不买】误伤）
    plan.blocks[0].picks.forEach(function(p) {
      expect(p.buyActionTag).not.toBe(TOPIC_LEADER_LIMITDOWN_NO_BUY_TAG);
    });
    expect(plan.blocks[0].picks[0].name).toBe('海洋王');        // 正常选龙一
    expect(plan.pickCount).toBe(1);
  });

  it('§10：龙一的竞价涨幅读不到 ⇒ 判不出 ⇒ 本条不生效（⛔ 不把「没数据」当跌停）', function() {
    const plan = buildTopicVolRatioPlan(topicsOf(null), DM, { ebbCtx: ctxOf(TOP5) });
    expect(plan.leaderLimitDown).toBe(null);
    expect(plan.weakHuddle).toBe(null);
    expect(plan.blocks[0].leaderLimitDownGray).toBeFalsy();
    plan.blocks[0].picks.forEach(function(p) {
      expect(p.buyActionTag).not.toBe(TOPIC_LEADER_LIMITDOWN_NO_BUY_TAG);
    });
    expect(plan.notes.join('\n')).not.toContain('第三十二条');
  });

  it('§10：20日涨幅前五没就绪 ⇒ 题材照旧不买，但抱团那只不出现 + 写明判不出', function() {
    const plan = buildTopicVolRatioPlan(topicsOf(-9.99), DM, { ebbCtx: ctxOf([]) });
    expect(plan.leaderLimitDown).toBeTruthy();
    expect(plan.weakHuddle).toBe(null);
    expect(plan.blocks[0].leaderLimitDownGray).toBe(true);      // 跌停事实成立 ⇒ 该题材仍然不买
    const notes = plan.notes.join('\n');
    expect(notes).toContain('第三十二条');
    expect(notes).toContain('判不出');
  });

  it('§10：20日涨幅第 1 名就是那只跌停票 ⇒ 判不出可抱团的票（⛔ 不拿它自己抱团）', function() {
    const same = [TOP5[0]].concat(TOP5.slice(1)).map(function(t) { return Object.assign({}, t); });
    same[0].name = '海洋王';
    same[0].code = '002724';
    const plan = buildTopicVolRatioPlan(topicsOf(-9.99), DM, { ebbCtx: ctxOf(same) });
    expect(plan.leaderLimitDown).toBeTruthy();
    expect(plan.weakHuddle).toBe(null);
    expect(plan.blocks[0].leaderLimitDownGray).toBe(true);
    const notes = plan.notes.join('\n');
    expect(notes).toContain('第三十二条');
    expect(notes).toContain('可抱团');
  });

  it('★「不管有多少只」：10 只（big 档取 2 只）同样收紧 ⇒ 整块不买、只买市场总龙一那一只', function() {
    const plan = buildTopicVolRatioPlan(topicsOf(-9.99, 10), DM, { ebbCtx: ctxOf(TOP5) });
    expect(plan.leaderLimitDown).toBeTruthy();
    expect(plan.blocks).toHaveLength(1);
    expect(plan.blocks[0].picks).toHaveLength(2);               // 档位照旧（big 档 2 只）——只改标签
    plan.blocks[0].picks.forEach(function(p) {
      expect(p.buyActionTag).toBe(TOPIC_LEADER_LIMITDOWN_NO_BUY_TAG);
    });
    expect(plan.weakHuddle.picks.map(function(p) { return p.name; })).toEqual(['九阳股份']);
    expect(plan.pickCount).toBe(1);
  });

  it('规则手册：第三十二条必须写清「只看排名第一 / 龙一跌停 / 不选它 / 买市场总龙一 / 不顺延」', function() {
    const all = buildTvrbRulesLines().join('\n');
    expect(all).toContain('三十二、【' + TOPIC_LEADER_LIMITDOWN_TAG + '】');
    expect(all).toContain(TOPIC_LEADER_LIMITDOWN_NO_BUY_TAG);
    expect(all).toContain('不管有多少只');
    expect(all).toContain('20日涨幅');
    expect(all).toContain('主板第 1 名');
    expect(all).toContain('不顺延');
    // 历史案例（用户要求「以后可以翻开历史对照优化」）
    expect(all).toContain('11-02');
    expect(all).toContain('海洋王');
    expect(all).toContain('九阳股份');
  });
});

// ── ★★ [EBB-TOPIC-MEMBER 2026-11-27 用户口径] 二次确认退潮 ⇒ 退潮题材【题材字段级】排除 ─────────
//
// 用户原话（11-16 实证）：「二次确认退潮了，你看退潮的是哪个题材，那个题材中包含哪些题材字段，
//   有包含这些题材字段的股票当天都不能选进题材量比选股买点侧……比如它原来完整题材窜就是
//   (家电,热泵,东方)，虽然选消费题材没错，它也属于消费，但它含有东方，所以也是属于退潮题材，
//   所以是不能选的……比如选北纬科技是正确的，因为题材窜那里没有东方，它完整的是(游戏,通信)。」
// 数量口径原话：「你要看题材数量，比如数量不足4（排除那只后），就不选，如果数量符合要求，
//   可以顺延，就是排除那只后，按照常规数量层级选出来。规则范围像你说的二次确认退潮日，其它不变。」
describe('tvrb · [EBB-TOPIC-MEMBER] 二次确认退潮 ⇒ 退潮题材字段级排除 + 剔除后数量取档', function() {
  // 真实库题材串（2026-11-27 取证）：日出东方 = 家电,热泵,东方；北纬科技 = 游戏,通信
  const TOPICS = {
    '日出东方': '家电,热泵,东方',
    '九阳股份': '家电',
    '家三': '家电',
    '家四': '家电',
    '家五': '家电',
    '北纬科技': '游戏,通信',
    '甲一': 'AI应用', '甲二': 'AI应用', '甲三': 'AI应用', '甲四': 'AI应用',
    '甲五': 'AI应用', '甲六': 'AI应用', '甲七': 'AI应用', '甲八': 'AI应用'
  };
  function topicsOf(name) { return TOPICS[String(name || '').trim()] || ''; }
  function ebbCtx() {
    return {
      ready: true,
      leader: { name: '东方海洋', pct: 130, topic: '东方', code: '002086', rank: 1, isYizi: false },
      leaderSuspended: false,
      leaderShare: 3.3,          // ＜ 龙头门槛 3.5% ⇒ 判据②（占比不达标）
      siblingDragons: [],
      secondInfo: null,
      prevLeader: null,
      buyPicks: [],
      buyTrail: []
    };
  }
  /** 近 10 天已有一次「东方」退潮事件 ⇒ 今天 = 二次确认 */
  const HIST = [{ date: '2026-11-13', prevDate: '2026-11-12', leaderStock: '东方海洋', leaderTopic: '东方', ebb: true }];
  function bigTopic(members) {
    return block('大消费', 1, members.map(function(n, i) {
      return m(n, { aucVolRatio: 60 - i, aucShare: 6, code: '6000' + (i + 1) });
    }));
  }
  function aiTopic() {
    return block('AI应用', 2, ['北纬科技', '甲一', '甲二', '甲三', '甲四', '甲五', '甲六', '甲七', '甲八']
      .map(function(n, i) { return m(n, { aucVolRatio: 50 - i, aucShare: 6, code: '6010' + (i + 1) }); }));
  }

  it('★ 11-16 形：大消费照常入选并选出日出东方，但该块灰化 + 标签【题材退潮不选】+ 写明原因', function() {
    // 大消费 4 只（含 日出东方）⇒ 题材数量 / 档位 / 选出哪只票 全按原规则（⛔ 不重算、不顺延）
    const dm = dragonMap([['日出东方', 1], ['九阳股份', 2], ['北纬科技', 1], ['甲一', 2]]);
    const p = buildTopicVolRatioPlan([bigTopic(['日出东方', '九阳股份', '家三', '家四']), aiTopic()], dm, {
      ebbCtx: ebbCtx(), ebbHistory: HIST, stockTopicsOf: topicsOf
    });
    expect(p.ebb.phase).toBe('second');
    expect(p.ebb.leaderTopic).toBe('东方');
    // 题材照常入选（大消费仍在 blocks 里，数量口径不变）
    expect(p.blocks.map(function(b) { return b.topic; })).toEqual(['大消费', 'AI应用']);
    expect(p.excludedTopics).toEqual([]);
    const big = p.blocks[0];
    expect(big.count).toBe(4);
    // 照原规则选出日出东方（不是换票、不是顺延）
    expect(big.picks.map(function(x) { return x.name; })).toEqual(['日出东方']);
    const pick = big.picks[0];
    // 灰块 + 区别标签 + 行内原因
    expect(!!big.ebbTopicGray).toBe(false);   // ⛔ 块不灰，只灰行
    expect(pick.buyActionTag).toBe(EBB_TOPIC_BAN_TAG);
    expect(pick.ebbTopicBlocked).toBe(true);
    expect(pick.actionNote).toContain('家电,热泵,东方');
    expect(pick.actionNote).toContain('【东方】');
    expect(pick.actionNote).toContain('本题材本身是符合常规选股条件的');
    // 今天不能下单 ⇒ 不计入买点名单；北纬科技照原规则选入
    expect(p.buyNames.has('日出东方')).toBe(false);
    expect(p.buyNames.has('北纬科技')).toBe(true);
    // AI应用 9 只 ⇒ big 档取 2 只，两只都能买 ⇒ 可买只数 = 2（大消费那只不计入）
    expect(p.pickCount).toBe(2);
    // 说明必须写清「题材数量/档位不变，只是这只票命中」
    const all = p.notes.join('\n');
    expect(all).toContain('常规选股结论【不变】');
    expect(all).toContain('题材退潮不选');
  });

  it('★ 选出的票题材串不含退潮字段 ⇒ 块不灰、照常买（北纬科技那种）', function() {
    const dm = dragonMap([['北纬科技', 1], ['甲一', 2]]);
    const p = buildTopicVolRatioPlan([aiTopic()], dm, {
      ebbCtx: ebbCtx(), ebbHistory: HIST, stockTopicsOf: topicsOf
    });
    expect(p.blocks[0].picks.map(function(x) { return x.name; })).toContain('北纬科技');
    expect(!!p.blocks[0].ebbTopicGray).toBe(false);
    expect(p.buyNames.has('北纬科技')).toBe(true);
    expect(p.blocks[0].picks[0].buyActionTag).not.toBe(EBB_TOPIC_BAN_TAG);
  });

  it('★ 范围只限二次确认退潮日：普通日照旧（含「东方」字段的票照选、不灰）', function() {
    const dm = dragonMap([['日出东方', 1], ['九阳股份', 2]]);
    const p = buildTopicVolRatioPlan([bigTopic(['日出东方', '九阳股份', '家三', '家四'])], dm, {
      ebbCtx: { ready: false, leader: null }, stockTopicsOf: topicsOf
    });
    expect(p.blocks[0].topic).toBe('大消费');
    expect(p.blocks[0].picks.map(function(x) { return x.name; })).toEqual(['日出东方']);
    expect(p.buyNames.has('日出东方')).toBe(true);
    expect(!!p.blocks[0].ebbTopicGray).toBe(false);
  });
});

describe('tvrb · makeEbbTopicBan 票级认亲（§6 纯函数）', function() {
  const TOPICS = { '日出东方': '家电,热泵,东方', '北纬科技': '游戏,通信', '九阳股份': '家电' };
  const topicsOf = function(n) { return TOPICS[n] || ''; };

  it('题材串任一段命中退潮题材 ⇒ 命中（并给出命中的那一段与原始串）', function() {
    const ban = makeEbbTopicBan(['东方'], topicsOf, null);
    expect(ban).not.toBe(null);
    expect(ban.test('日出东方')).toBe(true);
    expect(ban.segmentOf('日出东方')).toBe('东方');
    expect(ban.rawTopicsOf('日出东方')).toBe('家电,热泵,东方');
    expect(ban.test('北纬科技')).toBe(false);
  });

  it('§10 判不出 ⇒ 返回 null（⛔ 不替用户排除股票）', function() {
    expect(makeEbbTopicBan([], topicsOf, null)).toBe(null);
    expect(makeEbbTopicBan([''], topicsOf, null)).toBe(null);
    expect(makeEbbTopicBan(['东方'], null, null)).toBe(null);
    // 注入了解析但该票没有题材串 ⇒ 不命中
    const ban = makeEbbTopicBan(['东方'], topicsOf, null);
    expect(ban.test('不存在的票')).toBe(false);
  });

  it('大类归一后认亲（家电 ⇒ 大消费 与退潮题材「大消费」同一把尺子）', function() {
    const res = makeCoreTopicResolver([{ name: '大消费', synonyms: ['家电'] }]);
    const ban = makeEbbTopicBan(['大消费'], topicsOf, res);
    expect(ban.test('九阳股份')).toBe(true);          // 题材串 = 家电 ⇒ 归一成 大消费
    expect(ban.test('日出东方')).toBe(true);          // 家电,热泵,东方 里也有 家电
    expect(ban.test('北纬科技')).toBe(false);
  });
});

// ══════════════════════════════════════════════════════════════════════════════════════
// ★★ [EBB-TOPIC-TEMP 2026-11-27 用户口径] 二次确认退潮的【禁买词集合】取材：
//   总龙原有题材（经核心词归一大类，同义词一并牵连）∪ 当日生效且【总龙自己也沾】的临时题材词。
//   11-16 真库形状：`leader_topic = 水产品`（归一 = 农业）；临时词「东方」11-12~11-16 生效；
//   「羊字辈」11-18 才建 ⇒ 11-16 不该牵连。
// ══════════════════════════════════════════════════════════════════════════════════════
describe('tvrb · [EBB-TOPIC-TEMP] 退潮禁买集合 = 原有题材 + 临时题材牵连', function() {
  // 真实库题材串（2026-11-27 取证）
  const TOPICS = {
    '东方海洋': '水产品,农业,东方,羊字辈',
    '日出东方': '家电,热泵,东方',
    '百洋股份': '水产品',
    '九阳股份': '家电',
    '家三': '家电',
    '家四': '家电',
    '北纬科技': '游戏,通信',
    '甲一': 'AI应用', '甲二': 'AI应用', '甲三': 'AI应用', '甲四': 'AI应用',
    '甲五': 'AI应用', '甲六': 'AI应用', '甲七': 'AI应用', '甲八': 'AI应用'
  };
  function topicsOf(name) { return TOPICS[String(name === null || name === undefined ? '' : name).trim()] || ''; }
  // 用户口径「要牵连到大类的」：水产品 是 农业 的同义词 ⇒ 归一后同一把尺子
  const CORE = [{ name: '农业', synonyms: ['水产品'] }, { name: '大消费', synonyms: ['家电'] }];
  function ebbCtx() {
    return {
      ready: true,
      leader: { name: '东方海洋', pct: 130, topic: '水产品', code: '002086', rank: 1, isYizi: false },
      leaderSuspended: false,
      leaderShare: 3.3,          // ＜ 龙头门槛 3.5% ⇒ 判据②（占比不达标）
      siblingDragons: [],
      secondInfo: null,
      prevLeader: null,
      buyPicks: [],
      buyTrail: []
    };
  }
  /** 近 10 天已有一次「农业（水产品）」退潮事件 ⇒ 今天 = 二次确认 */
  const HIST = [{ date: '2026-11-10', prevDate: '2026-11-09', leaderStock: '东方海洋', leaderTopic: '农业', ebb: true }];
  function bigTopic(members) {
    return block('大消费', 1, members.map(function(n, i) {
      return m(n, { aucVolRatio: 60 - i, aucShare: 6, code: '6000' + (i + 1) });
    }));
  }
  function aiTopic() {
    return block('AI应用', 2, ['北纬科技', '甲一', '甲二', '甲三', '甲四', '甲五', '甲六', '甲七', '甲八']
      .map(function(n, i) { return m(n, { aucVolRatio: 50 - i, aucShare: 6, code: '6010' + (i + 1) }); }));
  }

  it('★ 11-16：原有题材「水产品(→农业)」+ 临时题材「东方」⇒ 日出东方灰化、北纬科技照买', function() {
    const dm = dragonMap([['日出东方', 1], ['九阳股份', 2], ['北纬科技', 1], ['甲一', 2]]);
    const p = buildTopicVolRatioPlan([bigTopic(['日出东方', '九阳股份', '家三', '家四']), aiTopic()], dm, {
      ebbCtx: ebbCtx(), ebbHistory: HIST, stockTopicsOf: topicsOf, coreTopics: CORE,
      tempTopicTokens: ['东方']            // 11-16 生效中的临时词（羊字辈 11-18 才建，不在此列）
    });
    expect(p.ebb.phase).toBe('second');
    // 常规选股结论一个字都不改：大消费仍入选、仍选日出东方
    expect(p.blocks.map(function(b) { return b.topic; })).toEqual(['大消费', 'AI应用']);
    const big = p.blocks[0];
    expect(big.count).toBe(4);
    expect(big.picks.map(function(x) { return x.name; })).toEqual(['日出东方']);
    // 票级命中「东方」（临时题材牵连）⇒ 灰块 + 标签
    expect(!!big.ebbTopicGray).toBe(false);   // ⛔ 块不灰，只灰行
    const pick = big.picks[0];
    expect(pick.buyActionTag).toBe(EBB_TOPIC_BAN_TAG);
    expect(pick.ebbTopicBlocked).toBe(true);
    expect(pick.actionNote).toContain('家电,热泵,东方');
    expect(pick.actionNote).toContain('临时题材');   // 必须说明「东方」是被临时题材牵连进来的
    expect(p.buyNames.has('日出东方')).toBe(false);
    expect(p.buyNames.has('北纬科技')).toBe(true);
    // 提示板必须点名两个来源，且题材说【大类】（水产品 ⇒ 农业，用户「提就要提核心词」）
    const all = p.notes.join('\n');
    expect(all).toContain('退潮题材【农业、东方】');
    expect(all).toContain('临时题材【东方】');
  });

  it('★ 临时词不生效（羊字辈 11-18 才建 / 已过期）⇒ 不牵连：同样那批票不灰', function() {
    const dm = dragonMap([['日出东方', 1], ['九阳股份', 2]]);
    const p = buildTopicVolRatioPlan([bigTopic(['日出东方', '九阳股份', '家三', '家四'])], dm, {
      ebbCtx: ebbCtx(), ebbHistory: HIST, stockTopicsOf: topicsOf, coreTopics: CORE,
      tempTopicTokens: []                    // 当天没有任何生效的临时词
    });
    expect(p.ebb.phase).toBe('second');
    expect(!!p.blocks[0].ebbTopicGray).toBe(false);
    expect(p.blocks[0].picks[0].buyActionTag).not.toBe(EBB_TOPIC_BAN_TAG);
    expect(p.buyNames.has('日出东方')).toBe(true);
  });

  it('★ 大类牵连：同义词「水产品」也要灰（用户：核心词农业包含的同义词都灰掉）', function() {
    const dm = dragonMap([['百洋股份', 1], ['九阳股份', 2]]);
    const p = buildTopicVolRatioPlan([bigTopic(['百洋股份', '九阳股份', '家三', '家四'])], dm, {
      ebbCtx: ebbCtx(), ebbHistory: HIST, stockTopicsOf: topicsOf, coreTopics: CORE
    });
    const big = p.blocks[0];
    expect(big.picks.map(function(x) { return x.name; })).toEqual(['百洋股份']);
    expect(!!big.ebbTopicGray).toBe(false);   // ⛔ 块不灰，只灰行
    expect(big.picks[0].buyActionTag).toBe(EBB_TOPIC_BAN_TAG);
    expect(p.buyNames.has('百洋股份')).toBe(false);
  });

  it('★ ebbBanTopicsOf 取词：只收「总龙自己也沾」的临时词（§10 不牵连）', function() {
    const res = makeCoreTopicResolver(CORE);
    const a = ebbBanTopicsOf('水产品', '水产品,农业,东方,羊字辈', ['东方'], res);
    expect(a.topics).toEqual(['水产品', '东方']);
    expect(a.tempTopics).toEqual(['东方']);
    // 总龙不沾 ⇒ 不进集合
    const b = ebbBanTopicsOf('水产品', '水产品,农业', ['东方', '羊字辈'], res);
    expect(b.topics).toEqual(['水产品']);
    expect(b.tempTopics).toEqual([]);
    // 判不出（没有总龙题材串 / 没有临时词）⇒ 只按原有题材，⛔ 不炸、不乱杀
    expect(ebbBanTopicsOf('水产品', '', ['东方'], res).topics).toEqual(['水产品']);
    expect(ebbBanTopicsOf('水产品', '水产品,东方', null, res).tempTopics).toEqual([]);
    // 原有题材为空 ⇒ 只剩临时题材牵连
    expect(ebbBanTopicsOf('', '水产品,东方', ['东方'], res).topics).toEqual(['东方']);
  });
});

// ══════════════════════════════════════════════════════════════════════════════════════
// ★★ [LEADER-TIMELINE 2026-11-27 用户口径] 第二十八条说明上方的「总龙一事件轴」小表（纯函数）。
//   顺序 = 时间顺序：首次分歧 → 首次退潮 → 二次确认退潮 → 切换日；没有三次退潮。
// ══════════════════════════════════════════════════════════════════════════════════════
describe('tvrb · buildLeaderEventTimeline 事件轴（§6 纯函数）', function() {
  const SD = { leaderName: '东方海洋', oldTopic: '羊字辈', ebbTopic: '水产品', ebbDate: '2026-11-16' };
  const HIST = [
    { date: '2026-11-04', leaderStock: '东方海洋', leaderTopic: '农业', ebb: false },
    { date: '2026-11-10', leaderStock: '东方海洋', leaderTopic: '农业', ebb: true },
    { date: '2026-11-16', leaderStock: '东方海洋', leaderTopic: '水产品', ebb: true }
  ];

  it('★ 11-18 形状：一行讲完 首次分歧 → 首次退潮 → 二次确认退潮 → 切换日 + 无三次退潮', function() {
    const t = buildLeaderEventTimeline(SD, HIST, { stock: '东方海洋', firstDate: '2026-11-04' }, '2026-11-18');
    expect(t).toBe('〔事件轴〕东方海洋 题材=羊字辈（退潮登记=水产品）：首次分歧 11-04 → 首次退潮 11-10 → ' +
      '二次确认退潮 11-16 → 切换日 11-18〔本题〕｜无三次退潮（第二十七条：第三次以上不判）');
    expect(t.indexOf('\n')).toBe(-1);
  });

  it('★ 分歧事实不属于本龙 / 找不到首次退潮 ⇒ 占位「—」，⛔ 不拿别的票的数据拼进来', function() {
    const t = buildLeaderEventTimeline(
      { leaderName: '文投控股', oldTopic: 'AI应用', ebbTopic: 'AI应用', ebbDate: '2026-11-17' },
      [{ date: '2026-11-17', leaderStock: '文投控股', leaderTopic: 'AI应用', ebb: true }],
      { stock: '华东重机', firstDate: '2026-11-05' }, '2026-11-19');
    expect(t).toContain('首次分歧 —');
    expect(t).toContain('首次退潮 —');
    expect(t).toContain('二次确认退潮 11-17');
    expect(t).not.toContain('华东重机');
  });

  it('★ 没有切换日 / 没有老龙一 ⇒ 空串（这一天不写事件轴，§11）', function() {
    expect(buildLeaderEventTimeline(null, HIST, null, '2026-11-18')).toBe('');
    expect(buildLeaderEventTimeline({ oldTopic: '羊字辈' }, HIST, null, '2026-11-18')).toBe('');
  });
});

// ══ ★★★ [OFF-BOARD-PICK 2026-12-13 四修 用户口径 · 【唯一出口】] ══════════════════════════════════
// 用户原话（第三轮，带情绪）：
//   「都改不到点上，6月12日沃格光电还显示在题材量比上，我是以我看到的为准，你都没验证我的口径」
//
// 🔴 前两次为什么白改（这条留档，⛔ 别再按通道打补丁）：
//   一修改候选池、二修改「补涨(6~10名) / 挑新龙(前八)」两条通道的取票。
//   但 6-12 的真实存档：`catchUp=null`、`newDragon=null`、`ebb=null` —— 那两条当天根本没触发。
//   沃格光电是从【常规题材选股】进来的：`buy.light=[沃格光电]`，行上 `inMembers=false`、
//   `rank20=4`（半导体【题材内】第 4），来源 = 「同题材 20日涨幅候选」（那条通道故意包含名单外的票）。
//   ⇒ 结论：通道会继续加，判据必须收口在【买点出口】一处。
describe('tvrb · [OFF-BOARD-PICK 2026-12-13 四修] 买点出口只认当天看板行内的票', function() {
  const mkBlock = (topic, names) => {
    const picks = names.map((n) => ({ name: n, buyActionTag: '竞价买' }));
    return { block: { topic: topic }, topic: topic, picks: picks, pickCount: picks.length };
  };
  const mkOut = (blocks) => ({
    blocks: blocks,
    buy: {
      heavy: blocks[0] || null, light: blocks[1] || null, candidates: blocks.slice(2),
      smallTopic: null, bigTopic: null, noYizi: null
    },
    notes: []
  });
  // 6-12 真实看板行（浏览器实拍：红星发展在【20日强势补位】里 ⇒ 必须在屏；
  //   XD火炬电 / 沃格光电 当天【都不在任何看板行】⇒ 两只都要被剔）。
  const BOARD = new Set(['XD红星发', '泰坦股份', 'XD宿迁联']);

  it('★ 6-12 现场复现：常规块里那只【不在看板】的票被整只剔出买点侧', function() {
    const out = mkOut([mkBlock('半导体', ['沃格光电'])]);
    const dropped = _applyOffBoardPickFilter(out, BOARD);
    expect(dropped).toEqual(['沃格光电']);
    expect(out.blocks).toHaveLength(0);        // 块里只有它 ⇒ 整块摘掉（屏幕不留空壳题材块）
    expect(out.buy.heavy).toBe(null);
    expect(out.buy.light).toBe(null);
    // §10 不静默：说明区必须写清「为什么这一只没了」
    expect(out.notes.join('\n')).toContain('看板外排除');
    expect(out.notes.join('\n')).toContain('沃格光电');
  });

  it('★ 块里还有看板内的票 ⇒ 保留那一只、块不摘、块上的只数跟着改', function() {
    // 6-12 真实组合：半导体块里【XD红星发（20日补位·在屏）+ 沃格光电（不在屏）】
    const out = mkOut([mkBlock('半导体', ['XD红星发', '沃格光电'])]);
    const dropped = _applyOffBoardPickFilter(out, BOARD);
    expect(dropped).toEqual(['沃格光电']);
    expect(out.blocks).toHaveLength(1);
    expect(out.blocks[0].picks.map((p) => p.name)).toEqual(['XD红星发']);
    expect(out.blocks[0].pickCount).toBe(1);   // ⛔ 不留「写 2 只、实际 1 行」
  });

  it('★ 6-12 真实全量：火炬电 / 沃格光电 都被剔、红星发 留下（买点侧不会被清空）', function() {
    const out = mkOut([mkBlock('半导体', ['XD红星发', 'XD火炬电', '沃格光电'])]);
    const dropped = _applyOffBoardPickFilter(out, BOARD);
    expect(dropped).toEqual(['XD火炬电', '沃格光电']);
    expect(out.blocks[0].picks.map((p) => p.name)).toEqual(['XD红星发']);
    expect(out.blocks).toHaveLength(1);        // ⛔ 绝不能因为剔票把整块题材也摘掉
  });

  it('★ 槽位重建：摘掉第 1 块后 heavy 不能还挂着幽灵块（四个装饰器会遍历到它）', function() {
    const b1 = mkBlock('半导体', ['沃格光电']);
    const b2 = mkBlock('化工', ['XD红星发']);
    const out = mkOut([b1, b2]);
    _applyOffBoardPickFilter(out, BOARD);
    expect(out.blocks.map((b) => b.topic)).toEqual(['化工']);
    expect(out.buy.heavy).toBe(out.blocks[0]);
    expect(out.buy.light).toBe(null);
  });

  it('★ 独立的买点槽位（补涨 / 抱团 / 新龙…）同一把尺子：剔空了就把槽位清掉', function() {
    const out = mkOut([]);
    out.catchUp = { block: { topic: '补涨题材' }, picks: [{ name: '沃格光电' }] };
    out.buy.catchUp = out.catchUp;
    _applyOffBoardPickFilter(out, BOARD);
    expect(out.catchUp).toBe(null);
    expect(out.buy.catchUp).toBe(null);
  });

  it('★★ [NEXT-DAY-BUY-OFFBOARD 2026-12-29] 被看板外剔除的票不得留在 newDragon.nextDayBuy 里（12-28 华翔股份）', function() {
    const out = mkOut([]);
    const nd = {
      block: { topic: '新龙' },
      picks: [
        { name: '华翔股份', code: '603112', buyActionTag: '次日买', buyNextDay: true },
        { name: '新疆火炬', code: '603080', buyActionTag: '题材退潮不选', noBuyRowGray: true, buyNextDay: true }
      ],
      pickCount: 2,
      nextDayBuy: {
        date: '2026-12-28',
        names: ['华翔股份'],
        picks: [{ name: '华翔股份', code: '603112' }],
        note: 'x',
        ruleNo: '二十八'
      }
    };
    out.newDragon = nd;
    out.buy.newDragon = nd;
    // 看板行只有新疆火炬（灰行也算在屏上）；华翔股份不在屏上 ⇒ 整只剔出买点侧
    _applyOffBoardPickFilter(out, new Set(['新疆火炬']));
    expect(out.newDragon.picks.map((p) => p.name)).toEqual(['新疆火炬']);
    // 剔除后 nextDayBuy 必须同步收敛：剩下那只已灰 ⇒ 名单清空（⛔ 次日再凭空出现【继承买】）
    expect(out.newDragon.nextDayBuy).toBe(null);
  });

  it('★★ [NEXT-DAY-BUY-OFFBOARD 2026-12-29] 静态锁：次日承接名单收口必须在看板外剔除之后', function() {
    const plan = readFileSync(new URL('./tvrb-plan.js', import.meta.url), 'utf8');
    expect(plan.indexOf('_applyOffBoardPickFilter(out, o.boardRowNames);'))
      .toBeLessThan(plan.indexOf('finalizeNextDayBuy(out, String(o.date'));
    expect(plan).toContain('pruneNextDayBuyToPicks(out.newDragon');
  });

  it('★ §10：boardRowNames 判不出（null / 不是 Set）⇒ 一只都不动（⛔ 绝不因「没取到」砍票）', function() {
    const out = mkOut([mkBlock('半导体', ['沃格光电'])]);
    expect(_applyOffBoardPickFilter(out, null)).toEqual([]);
    expect(out.blocks).toHaveLength(1);
    expect(out.blocks[0].picks).toHaveLength(1);
    expect(_applyOffBoardPickFilter(out, [])).toEqual([]);   // 空数组不是 Set ⇒ 同样不生效
    expect(out.blocks[0].picks).toHaveLength(1);
    expect(out.notes.join('\n')).not.toContain('看板外排除');
  });

  it('★ 静态锁：计划层必须按当天看板行出口剔除，且开关⛔ 不许再回到 rowsComplete', function() {
    const plan = readFileSync(new URL('./tvrb-plan.js', import.meta.url), 'utf8');
    // ══ ★★★ [TVRB-POOL-SAME-DAY 2026-12-13 六修] ══════════════════════════════════════════
    //   前四次的开关是 `rowsComplete`（20/30 日补位名册都到货）—— 真实环境恒为 false
    //   ⇒ 一律「判不出 ⇒ 放行」⇒ 4-10 长飞光纤、7-9 冰轮环境 照旧显示在买点侧。
    //   现在开关换成【行集非空】，且剔除发生在**计划里**（存档也干净，页面/应用卡/复盘同一结论）。
    expect(plan).toContain('_applyOffBoardPickFilter(out, o.boardRowNames);');
    expect(plan).toContain('o.boardRowNames.size > 0');
    // ⛔ 不许再用 rowsComplete / boardRowsReady 当开关（那就是上一轮的死法）
    expect(plan).not.toContain('out.boardRowsReady');
    expect(plan).not.toContain('o.boardRowsReady');
    // ② 出口过滤函数本身必须还在，且带空集合守卫（§10：空 = 判不出 ⇒ 一只都不动）
    expect(plan).toContain('export function _applyOffBoardPickFilter(out, boardRowNames)');
    expect(plan).toContain('if (boardRowNames.size === 0) return [];');
    // ③ 「选股 N 只」必须是唯一实现，且在过滤之后调用（否则摘票后摘要不变）
    expect(plan).toContain('export function _countBuyablePicks(out)');
    expect(plan.indexOf('_applyOffBoardPickFilter(out, o.boardRowNames);'))
      .toBeLessThan(plan.indexOf('_countBuyablePicks(out);'));
    // ④ 组合式必须真的把当天行集传给计划（⛔ 传错键名会静默失效）
    const vue = readFileSync(new URL('../../composables/useTopicVolRatioBoard.js', import.meta.url), 'utf8');
    expect(vue).toContain('boardRowNames: boardRowSet.value ? boardRowSet.value.raw : null,');
  });

  it('★ 静态锁：口径回到【名次不被池收窄，屏幕对齐走并集尺子】', function() {
    // ══ ★★★ [RANK-ALIGN-SCREEN 2026-12-14 用户口径 · 回滚 12-13 的池收窄] ══════════════════
    //   12-13 六修把「当天看板行」当候选池传进 20 日榜 ⇒ 名次变池内排名 ⇒ 12-11 凭空多出
    //   「补涨题材·西安饮食」（长虹美菱 12→7、西安饮食 14→9 正好凑够 2 只）。
    //   ✅ 现在的唯一口径：名次 = 屏幕名次 = 「看板行 ∪ 20日补位 ∪ 30日补位」按竞价口径降序
    //   （纯函数 range20-display-top.js，屏幕实测 0 条不一致）。
    for (const f of ['./tvrb-auction-board.js', './tvrb-auction-board30.js']) {
      const src = readFileSync(new URL(f, import.meta.url), 'utf8');
      // ⛔ 榜单本身不许收窄（收窄 = 名次整体前移 = 整类改判）
      expect(src).not.toContain('poolNames:');
      // ⛔ 也不许退回近 20 日并集池
      expect(src).not.toContain('ensureAuctionPoolLoaded');
    }
    const vue = readFileSync(new URL('../../composables/useTopicVolRatioBoard.js', import.meta.url), 'utf8');
    // ① 三份 20 日榜（前五 / 前八 / 前十）直接来自榜单（名次口径【不动】，一个字节都别改）
    expect(vue).toContain('const _r20Top = _aucReady ? _aucBoard.top5');
    expect(vue).toContain('const _r20Wide = _aucReady ? _aucBoard.wide');
    expect(vue).toContain('const _r20Top10 = _aucReady ? _aucBoard.top10');
    // ⛔ 不许再出现「屏幕并集名次」那套（`_rank20Of`）：实测两处都不可靠 ——
    //    ① `getRange20LeadersForAuctionBoard` 读 `_boardCache`（普通 Map，盘后精算跑过才有值）
    //       ⇒ 计划那一帧常拿不到 ⇒ 并集退化成「名单 53 只」⇒ 名次又被压前（峨眉山Ａ 9→4）；
    //    ② 为让名册到货后重算而 bump 版本 ⇒ `resolveBuySettle` 挂不住 ⇒ 买点整批灰化。
    expect(vue).not.toContain('_rank20Of');
    expect(vue).not.toContain('getTvrbAuctionPct20');
    // ② 第三十条的参照池仍是「名单 ∪ 补位」并集（纯函数唯一实现）
    expect(vue).toContain('buildRange20DisplayTop({');
    // ③ 计划层出口剔除保留（屏外票只剔票、不改名次）
    expect(vue).toContain('const displayPlanRaw = computed');
    expect(vue).toContain('const displayPlan = displayPlanRaw;');
    // 只锁 import 形态（⛔ 不锁裸词：历史注释里正当提到旧函数名，锁裸词会把说明判成违规）
    expect(vue).not.toMatch(/import\s*\{[^}]*buildTvrbBuyView/);
  });

  // ══ ★★★ [OFF-BOARD-PICK-2 2026-12-13] 就绪门：行集没盖全 ⇒ 不砍票、不定稿、不入库 ══════════
  // 6-12 第二次翻车（浏览器实拍 + 存档取证）：
  //   · 计划构建那一刻 `boardRowNames` 只有正式名单 77 只，20日/30日补位名册还没到货；
  //   · 红星发展 在浏览器上是【20日强势补位】那一行（实拍 groupsWithHit 命中它）⇒ 被误剔；
  //   · 结果：XD红星发 / XD火炬电 / 沃格光电 全被剔、买点侧被清空，且按 v90 冻进存档。
  it('★★ 空集合 = 判不出（不是「一只都不在屏上」）⇒ 一只都不动', function() {
    const out = mkOut([mkBlock('半导体', ['沃格光电'])]);
    expect(_applyOffBoardPickFilter(out, new Set())).toEqual([]);
    expect(out.blocks).toHaveLength(1);
    expect(out.blocks[0].picks).toHaveLength(1);
    expect(out.notes.join('\n')).not.toContain('看板外排除');
  });

  it('★★ 计划层不再吃行集：传 boardRowsReady / boardRowNames 都不影响结论（§11 零行为变化）', function() {
    const a = buildTopicVolRatioPlan([], new Map(), { date: '2026-06-12' });
    const b = buildTopicVolRatioPlan([], new Map(), {
      date: '2026-06-12',
      boardRowNames: null,
      boardRowsReady: false
    });
    // 这两个键现在【完全不被读取】⇒ 不能出现在结论上（出现在就说明有人把门控加回来了）
    expect('boardRowsReady' in a).toBe(false);
    expect('boardRowsReady' in b).toBe(false);
    expect((b.notes || []).join('\n')).not.toContain('看板外排除');
    expect(b.pickCount).toBe(a.pickCount);
  });
});
