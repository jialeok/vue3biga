import { describe, it, expect } from 'vitest';
import { _applyLeaderNearTopicBan } from './tvrb-blocks.js';
import {
  LEADER_NEAR_TOPIC_RULE_NO,
  LEADER_NEAR_TOPIC_NO_BUY_TAG
} from './tvrb-constants.js';
import { DEV_NEAR_RULE_TAG } from '../auction/deviation-rule-facts.js';

// ★★ [LEADER-NEAR-TOPIC 2026-11-29 用户口径，逐字]
//   「8月17日，哈药股份作为30日涨幅竞价口径，市龙一，当天逼近红线不买，这个会影响到同题材的
//     百花医药也不能买」「10日窗口和30日窗口看哪个先逼近了，就可以判断连带关系」
//   「同题材判定：任一题材有交集就算」「变灰色 + 标签（如同题材不买）」「不替补」「只约束30日涨幅市龙一」
describe('第三十八条 · 市龙一逼近红线 ⇒ 同题材不买', () => {
  const TOPICS = {
    哈药股份: '医药,流感',
    百花医药: '实控人变更,医药,CRO,减肥药',
    百合花: 'PEEK,新材料概念',
    开开实业: '并购重组,医药'
  };
  const topicsOf = function(name) { return TOPICS[String(name || '').trim()] || ''; };

  function factNear() {
    return {
      show: false,
      leaderName: '哈药股份',
      leaderLabel: '市龙一（30日涨幅第1·主板）',
      leaderDevTodayLevel: 'near',
      leaderDevTodayText: '+45.49%',
      leaderDevToday30Text: '+182.65%'
    };
  }
  function outOf(picks) {
    return {
      abnormal: factNear(),
      blocks: [{ picks: picks }],
      buyNames: new Set(picks.map(function(p) { return p.name; })),
      notes: []
    };
  }

  it('8/17 形状：同题材的百花医药灰化 + 标签 + 剔出买点名单；非同题材百合花不动', function() {
    const out = outOf([
      { name: '百合花', buyActionTag: '尾盘买' },
      { name: '百花医药', buyActionTag: '尾盘买（先卖后买）' },
      { name: '哈药股份', buyActionTag: DEV_NEAR_RULE_TAG, noBuyRowGray: true }
    ]);
    const res = _applyLeaderNearTopicBan(out, topicsOf);
    expect(res.count).toBe(1);
    expect(res.names).toEqual(['百花医药']);
    expect(res.segments).toEqual(['医药', '流感']);

    const by = {};
    out.blocks[0].picks.forEach(function(p) { by[p.name] = p; });
    expect(by['百花医药'].buyActionTag).toBe(LEADER_NEAR_TOPIC_NO_BUY_TAG);
    expect(by['百花医药'].noBuyRowGray).toBe(true);
    expect(by['百花医药'].actionNote).toContain('同题材');
    expect(out.buyNames.has('百花医药')).toBe(false);      // ⛔ 不替补、不买
    expect(by['百合花'].buyActionTag).toBe('尾盘买');        // 非同题材，原样
    expect(out.buyNames.has('百合花')).toBe(true);
    expect(by['哈药股份'].buyActionTag).toBe(DEV_NEAR_RULE_TAG); // 龙一自己仍归第三十六条
    expect(out.notes.join('\n')).toContain('第' + LEADER_NEAR_TOPIC_RULE_NO + '条');
  });

  it('§10：当天不逼近 / 全场空仓 / 不是 30 日市龙一 ⇒ 零副作用', function() {
    const picks = [{ name: '百花医药', buyActionTag: '尾盘买' }];

    const notNear = outOf(picks.map(function(p) { return Object.assign({}, p); }));
    notNear.abnormal = Object.assign({}, factNear(), { leaderDevTodayLevel: 'ok' });
    expect(_applyLeaderNearTopicBan(notNear, topicsOf).count).toBe(0);

    const sweep = outOf(picks.map(function(p) { return Object.assign({}, p); }));
    sweep.abnormal = Object.assign({}, factNear(), { show: true });
    expect(_applyLeaderNearTopicBan(sweep, topicsOf).count).toBe(0);

    const not30 = outOf(picks.map(function(p) { return Object.assign({}, p); }));
    not30.abnormal = Object.assign({}, factNear(), { leaderLabel: '总龙一（20日涨幅第1·主板）' });
    expect(_applyLeaderNearTopicBan(not30, topicsOf).count).toBe(0);
  });

  it('§10：读不到市龙一题材 ⇒ 不猜、不剔票，但写「判不出」', function() {
    const out = outOf([{ name: '百花医药', buyActionTag: '尾盘买' }]);
    const emptyTopics = function() { return ''; };
    const res = _applyLeaderNearTopicBan(out, emptyTopics);
    expect(res.count).toBe(0);
    expect(out.buyNames.has('百花医药')).toBe(true);
    expect(out.notes.join('\n')).toContain('判不出');
  });
});
