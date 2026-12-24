// buyable-count.test.js — [BUYABLE-COUNT 2026-11-19 用户口径] 「选股 N 只」数的是【今天能下单的只数】
//
// 用户原话：「可以改下计数那里」。
//
// 现场（11-17 真机截图）：第三十五条已经选出九阳股份（灰块之外、今天唯一能买的那一只），
//   灰块里【广百股份 / 日出东方】挂着「分歧日不买」却被数进「选股 N 只」
//   ⇒ 顶部写「选股 3 只」，实际只能买 1 只。
//
// 这条链只有一处判据（`tvrb-utils.js#_isBuyablePick`）和一处清单（`tvrb-constants.js#NO_BUY_ACTION_TAGS`），
// 但「新加一枚不买标签却忘了登记」这种漏，屏幕上看不出来（只是数字虚高）—— 所以用静态锁钉死：
//   ① 八枚已知「不买」标签必须都在清单里（八枚 = 11-25 新增的 `DEV_NEAR_RULE_TAG`「逼近红线不买」）；
//   ② 源码里任何 `buyActionTag = XXX_NO_BUY_TAG / XXX_BAN_TAG` 必须已被清单覆盖（新增标签没登记 ⇒ 直接红）。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  NO_BUY_ACTION_TAGS,
  EBB_NO_BUY_TAG,
  CASH_NO_BUY_TAG,
  TOPIC_LEADER_LIMITDOWN_NO_BUY_TAG,
  SECOND_TOPIC_VOLWEAK_NO_BUY_TAG,
  DIVERGE_NO_BUY_TAG,
  ABNORMAL_NO_BUY_TAG,
  ABNORMAL_TOPIC_BAN_TAG,
  // ★ [EBB-TOPIC-MEMBER 2026-11-27] 退潮题材不买
  EBB_TOPIC_BAN_TAG,
  // ★ [RULE-4D 2026-11-29] 第四·d 大题材第二只未进十日涨幅主板前十
  BIG_SECOND_R10_NO_BUY_TAG,
  // ★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 用户口径] 第三十条/三十二：抱团票自己竞价跌停 ⇒ 抱团不成立
  WEAK_HUDDLE_LIMITDOWN_NO_BUY_TAG,
  // ★ [LEADER-NEAR-TOPIC 2026-11-29 用户口径] 第三十七条：市龙一逼近红线 ⇒ 同题材不买
  LEADER_NEAR_TOPIC_NO_BUY_TAG,
  // ★ [R29-TOPIC-GATE 2026-11-29 用户口径] 第二十九条：题材只数<4 且 量比<25（含判不出）⇒ 灰化不选
  R29_TOPIC_GATE_NO_BUY_TAG,
  // ★ [ROUNDABOUT 2026-11-29 用户口径] 第三十九条：当天有绕异动成功的票 ⇒ 常规题材块其它票不买
  ROUNDABOUT_GRAY_TAG,
  // ★ [NEW-CYCLE 2026-12-02 用户口径] 第四十条：首次破百 ⇒ 只买 2 只，其它买点行全部不买
  NEW_CYCLE_GRAY_TAG,
  // ★ [AFTER-FIRST100 2026-12-03 用户口径] 第四十一条：首日破百次日 ⇒ 全场空仓，所有行不买
  AFTER_FIRST100_GRAY_TAG,
  // ★ [NEW-CYCLE-CONTINUE 2026-12-03 用户口径] 第四十二/四十三条：新周期延续 ⇒ 其它行不买
  NEW_CYCLE_CONTINUE_GRAY_TAG,
  // ★ [FAKE-BREACH 2026-12-07 用户口径] 第40条【伪破百日】⇒ 完全空仓，所有行不买
  FAKE_BREACH_GRAY_TAG,
  // ★ [PREV-LIMITDOWN 2026-12-08 用户口径] 第四十四条：前两日跌停 + 今天竞价 ≤ −8% ⇒ 不买
  PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG,
  // ★ [PREV-REVERSAL 2026-12-09 用户口径] 第四十五条：前两日跌停 + 水下反包却没封板 ⇒ 抢购高潮、不买
  PREV_REVERSAL_NO_BUY_TAG,
  // ★ [SINGLE-LIMITDOWN 2026-12-10 用户口径] 第四十六条：D-1 几乎跌停 + D 竞价 < −3% ⇒ 不买
  SINGLE_LD_NO_BUY_TAG,
  // ★ [SINGLE-LD-TOPIC 2026-12-12] 第四十七条：题材龙一因46灰 ⇒ 同题材连带不买
  SINGLE_LD_TOPIC_NO_BUY_TAG,
  // ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条：11~15 名内未被选中的行让位灰化 ⇒ 不买
  RANGE30_WEAK_CATCHUP_NO_BUY_TAG,
  // ★★ [SUBNEW-BAN 2026-12-24 用户口径] 第四十九条：次新股（展示日 − 上市日 < 365 天）⇒ 不买
  SUBNEW_NO_BUY_TAG,
  TOP30_HUDDLE_TAG,
  CATCH_UP_TAG,
  WEAK_HUDDLE_TAG,
  AUCTION_YIZI_WAIT_TAG
} from './tvrb-constants.js';
import { _isBuyablePick } from './tvrb-utils.js';
// 第三十六条的「逼近红线不买」标签定义在适配层（⛔ 不在 tvrb-constants.js），所以单独引。
import { DEV_NEAR_RULE_TAG } from '../auction/deviation-rule-facts.js';

const ROOT = path.resolve(__dirname, '../../..');
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

describe('[BUYABLE-COUNT] 「不买」标签总表', () => {
  it('二十三枚已知「不买 / 不开新仓」标签全部登记', () => {
    expect(NO_BUY_ACTION_TAGS).toEqual([
      EBB_NO_BUY_TAG,
      CASH_NO_BUY_TAG,
      TOPIC_LEADER_LIMITDOWN_NO_BUY_TAG,
      SECOND_TOPIC_VOLWEAK_NO_BUY_TAG,
      DIVERGE_NO_BUY_TAG,
      ABNORMAL_NO_BUY_TAG,
      ABNORMAL_TOPIC_BAN_TAG,
      // ★★ [EBB-TOPIC-MEMBER 2026-11-27] 第二十条粒度细化：退潮题材字段级排除（收口兜底通道用）
      EBB_TOPIC_BAN_TAG,
      DEV_NEAR_RULE_TAG,
      // ★★ [RULE-4D 2026-11-29] 第四·d：大题材第二只未进十日涨幅主板前十 ⇒ 不买
      BIG_SECOND_R10_NO_BUY_TAG,
      // ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 用户口径] 第三十条/三十二：抱团票自己竞价跌停 ⇒ 不成立、不买
      WEAK_HUDDLE_LIMITDOWN_NO_BUY_TAG,
      // ★★ [LEADER-NEAR-TOPIC 2026-11-29 用户口径] 第三十七条：市龙一逼近红线 ⇒ 同题材不买
      LEADER_NEAR_TOPIC_NO_BUY_TAG,
      // ★★ [R29-TOPIC-GATE 2026-11-29 用户口径] 第二十九条：题材只数<4 且 量比<25（含判不出）⇒ 灰化不选
      R29_TOPIC_GATE_NO_BUY_TAG,
      // ★★ [ROUNDABOUT 2026-11-29 用户口径] 第三十九条：当天有绕异动成功的票 ⇒ 常规题材块其它票不买
      ROUNDABOUT_GRAY_TAG,
      // ★★ [NEW-CYCLE 2026-12-02 用户口径] 第四十条：首次破百 ⇒ 只买 2 只，其它买点行全部不买
      NEW_CYCLE_GRAY_TAG,
      // ★★ [AFTER-FIRST100 2026-12-03 用户口径] 第四十一条：首日破百次日 ⇒ 全场空仓，所有行不买
      AFTER_FIRST100_GRAY_TAG,
      // ★★ [NEW-CYCLE-CONTINUE 2026-12-03 用户口径] 第四十二/四十三条：新周期延续 ⇒ 其它行不买
      NEW_CYCLE_CONTINUE_GRAY_TAG,
      // ★★ [FAKE-BREACH 2026-12-07 用户口径] 第40条【伪破百日】：破百当天一字不足 2 只 ⇒ 完全空仓
      FAKE_BREACH_GRAY_TAG,
      // ★★ [PREV-LIMITDOWN 2026-12-08 用户口径] 第四十四条：前两日收盘跌停过 + 今天竞价 ≤ −8% ⇒ 不买
      PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG,
      // ★★ [PREV-REVERSAL 2026-12-09 用户口径] 第四十五条：前两日收盘跌停过 + 水下反包却没封板 ⇒ 抢购高潮、不买
      PREV_REVERSAL_NO_BUY_TAG,
      // ★★ [SINGLE-LIMITDOWN 2026-12-10 用户口径] 第四十六条：D-1 几乎跌停 + D 竞价 < −3%（D-2 不是跌停）⇒ 不买
      SINGLE_LD_NO_BUY_TAG,
      // ★★ [SINGLE-LD-TOPIC 2026-12-12 用户口径] 第四十七条：题材龙一因46灰 ⇒ 同题材其它票连带不买
      SINGLE_LD_TOPIC_NO_BUY_TAG,
      // ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条：11~15 名内未被选中的行让位灰化 ⇒ 不买
      RANGE30_WEAK_CATCHUP_NO_BUY_TAG,
      // ★★ [SUBNEW-BAN 2026-12-24 用户口径] 第四十九条：次新股（展示日 − 上市日 < 365 天）⇒ 不买
      SUBNEW_NO_BUY_TAG
    ]);
    expect(new Set(NO_BUY_ACTION_TAGS).size).toBe(NO_BUY_ACTION_TAGS.length);   // 不许重复
  });

  it('可买的买点标签【不在】表内（否则会把要买的票数丢）', () => {
    [TOP30_HUDDLE_TAG, CATCH_UP_TAG, WEAK_HUDDLE_TAG, AUCTION_YIZI_WAIT_TAG].forEach(function(t) {
      expect(NO_BUY_ACTION_TAGS).not.toContain(t);
    });
  });
});

describe('[BUYABLE-COUNT] _isBuyablePick 判据', () => {
  it('普通买点行（含竞价一字「等下杀买」）⇒ 能下单', () => {
    expect(_isBuyablePick({ name: '九阳股份', buyActionTag: TOP30_HUDDLE_TAG })).toBe(true);
    expect(_isBuyablePick({ name: '广百股份', buyActionTag: AUCTION_YIZI_WAIT_TAG })).toBe(true);
    expect(_isBuyablePick({ name: '日出东方', buyActionTag: '竞价买' })).toBe(true);
  });

  it('无标签 ⇒ 按能下单处理（§10：标签缺失是正常买点行的既定形态）', () => {
    expect(_isBuyablePick({ name: '九阳股份' })).toBe(true);
    expect(_isBuyablePick({ name: '九阳股份', buyActionTag: '' })).toBe(true);
    expect(_isBuyablePick({ name: '九阳股份', buyActionTag: null })).toBe(true);
  });

  it('八枚「不买」标签逐一判定 ⇒ 一律不能下单', () => {
    NO_BUY_ACTION_TAGS.forEach(function(tag) {
      expect(_isBuyablePick({ name: '广百股份', buyActionTag: tag })).toBe(false);
    });
  });

  it('第三十四条延伸的标记位（abnormalTopicBlocked）⇒ 不能下单', () => {
    expect(_isBuyablePick({ name: '日出东方', buyActionTag: ABNORMAL_TOPIC_BAN_TAG, abnormalTopicBlocked: true })).toBe(false);
    expect(_isBuyablePick({ name: '日出东方', abnormalTopicBlocked: true })).toBe(false);
  });

  it('★ [GRAY-NO-INHERIT] 灰行（noBuyRowGray=true）⇒ 不算昨天买入，即使标签已随规则改名', () => {
    // 12-01 九阳股份：旧第41条灰行，旧标签「首日破百次日 · 空仓不买」在 12-07 改名后不再命中 NO_BUY_ACTION_TAGS，
    // 12-02 因此被 collectBuyNames 当成「昨天真买了」而错误续命（同类：8-20 金健米业 → 8-21）。
    expect(_isBuyablePick({ name: '九阳股份', buyActionTag: '首日破百次日 · 空仓不买', noBuyRowGray: true })).toBe(false);
    expect(_isBuyablePick({ name: '九阳股份', buyActionTag: AFTER_FIRST100_GRAY_TAG, noBuyRowGray: true })).toBe(false);
    // 没灰的正常买点行仍可买（§10：noBuyRowGray 判不出 ⇒ 照旧按能买处理）
    expect(_isBuyablePick({ name: '九阳股份', buyActionTag: '竞价买', noBuyRowGray: false })).toBe(true);
    expect(_isBuyablePick({ name: '九阳股份', buyActionTag: '竞价买' })).toBe(true);
  });

  it('没有名字 ⇒ 不是一行，不计入', () => {
    expect(_isBuyablePick(null)).toBe(false);
    expect(_isBuyablePick({})).toBe(false);
    expect(_isBuyablePick({ name: '   ' })).toBe(false);
  });
});

describe('[BUYABLE-COUNT] 接线锁：计数只能走这一处判据', () => {
  // ★★★ [PICK-COUNT-ONE-IMPL 2026-12-13] 计数已抽成 `_countBuyablePicks`（导出，唯一实现）：
  //   计划收口处调它；展示派生（`tvrb-buy-view.js`）在「看板外剔除」之后也调它 ——
  //   两处必须同一份判据，否则屏幕剔掉一只、摘要还写原来的只数（用户对不上 = 报障）。
  it('tvrb-plan.js 的 _countBuyablePicks 用 _isBuyablePick（⛔ 不许再抄一遍 if）', () => {
    const plan = read('src/logic/topicvolratio/tvrb-plan.js');
    const i = plan.indexOf('export function _countBuyablePicks(out) {');
    expect(i).toBeGreaterThan(-1);
    const seg = plan.slice(i, plan.indexOf('return out.pickCount;', i));
    expect(seg).toContain('_isBuyablePick(p)');
    expect(seg).toContain('pickSeen.add');
    // 计划收口处必须调它（⛔ 不许再内联一份循环）
    expect(plan).toContain('_countBuyablePicks(out);');
    // 展示派生必须调它（剔除后重算）
    const view = read('src/logic/topicvolratio/tvrb-buy-view.js');
    expect(view).toContain('_countBuyablePicks(copy)');
  });

  it('源码里所有「不买 / 禁入」标签赋值都已被 NO_BUY_ACTION_TAGS 覆盖（新增标签忘登记 ⇒ 红）', () => {
    const files = [
      'src/logic/topicvolratio/tvrb-blocks.js',
      'src/logic/topicvolratio/abnormal-overlay.js',
      'src/logic/topicvolratio/tvrb-plan.js'
    ];
    // 常量可能定义在两个文件：主表 + 第三十六条的适配层（11-25 起）
    const consts = [
      read('src/logic/topicvolratio/tvrb-constants.js'),
      read('src/logic/auction/deviation-rule-facts.js')
    ].join('\n');
    // 常量名 → 实际字符串值（从常量文件里抓 `export const X = '...'`）
    const nameToValue = {};
    (consts.match(/export const ([A-Z0-9_]+) = '([^']*)';/g) || []).forEach(function(line) {
      const m = /export const ([A-Z0-9_]+) = '([^']*)';/.exec(line);
      if (m) nameToValue[m[1]] = m[2];
    });
    const missing = [];
    files.forEach(function(f) {
      const src = read(f);
      (src.match(/buyActionTag = ([A-Z0-9_]+);/g) || []).forEach(function(hit) {
        const name = /buyActionTag = ([A-Z0-9_]+);/.exec(hit)[1];
        if (!/NO_BUY|_BAN_TAG$|_RULE_TAG$/.test(name)) return;   // 只盯「不买 / 禁入」这一类
        const val = nameToValue[name];
        if (val === undefined) return;                        // 不是本文件的字符串常量（如函数参数），跳过
        if (NO_BUY_ACTION_TAGS.indexOf(val) < 0) missing.push(f + ' → ' + name + '（' + val + '）');
      });
    });
    expect(missing).toEqual([]);
  });
});
