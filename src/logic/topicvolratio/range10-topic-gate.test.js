import { describe, it, expect } from 'vitest';
import { _buildRange10BackupBlock } from './tvrb-blocks.js';
import { R29_TOPIC_GATE_NO_BUY_TAG } from './tvrb-constants.js';

// ★★ [R29-TOPIC-GATE 2026-11-29 用户口径，逐字]
//   「9月21日，29条候补选出了和顺石油，它所在题材3只，平均竞价量比11.6，都不符合」
//   「阈值就是按照常规的阈值啊，只数小于4，平均竞价量比小于25」「必须是两个都不达标，29条要灰化不选」
//   「不知道达不达标，灰化处理就行」
describe('第二十九条 · 题材只数/均量比双不达标 ⇒ 灰化不选', () => {
  function build(topicCnt, topicAvgVr) {
    const bk = {
      pick: { name: '和顺石油', topic: '半导体', pct: 62.35, rank: 7, cnt: 1, label: '首次在列', code: '603353' },
      trail: [],
      tier: 'first'
    };
    const list = [{ topic: '半导体', members: [{ name: '甲' }, { name: '乙' }, { name: '丙' }] }];
    return _buildRange10BackupBlock(bk, list, {}, {
      baseText: '9:26 竞价口径',
      topicCnt: topicCnt,
      topicAvgVr: topicAvgVr
    });
  }

  it('9/21 形状（3 只 / 11.07）⇒ 灰化 + 标签 + 说明写明两个数', () => {
    const blk = build(3, 11.07);
    const p = blk.picks[0];
    expect(p.buyActionTag).toBe(R29_TOPIC_GATE_NO_BUY_TAG);
    expect(p.noBuyRowGray).toBe(true);
    expect(p.range10TopicGate).toBe('fail');
    expect(p.actionNote).toContain('半导体');
    expect(p.actionNote).toContain('3 只');
    expect(p.actionNote).toContain('11.07');
    expect(p.actionNote).toContain('灰化不选');
  });

  it('只数不足但量比够（2 只 / 34.77）⇒ 照常选（不是「两个都达标才买」）', () => {
    const p = build(2, 34.77).picks[0];
    expect(p.buyActionTag || '').not.toBe(R29_TOPIC_GATE_NO_BUY_TAG);
    expect(p.noBuyRowGray || false).toBe(false);
  });

  it('只数够但量比不足（14 只 / 11.83）⇒ 照常选', () => {
    const p = build(14, 11.83).picks[0];
    expect(p.buyActionTag || '').not.toBe(R29_TOPIC_GATE_NO_BUY_TAG);
    expect(p.noBuyRowGray || false).toBe(false);
  });

  it('§10 特例（用户口径）：只数 / 量比都判不出 ⇒ 同样灰化，并写「判不出」', () => {
    const p = build(null, null).picks[0];
    expect(p.buyActionTag).toBe(R29_TOPIC_GATE_NO_BUY_TAG);
    expect(p.noBuyRowGray).toBe(true);
    expect(p.range10TopicGate).toBe('unknown');
    expect(p.actionNote).toContain('判不出');
  });
});
