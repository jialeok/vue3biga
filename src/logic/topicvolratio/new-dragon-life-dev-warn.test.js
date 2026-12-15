// new-dragon-life-dev-warn.test.js — 第三十七条·b（2026-12-15 用户口径）
// 续命票官方偏离值（9:25 竞价口径）near/severe ⇒ 整框红色 + 感叹号「竞价就出」+ 卖点侧【异动卖】。
// 纯显示层：不改存档、不改选股结论、不改 buyNames / pickCount。

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyNewDragonLifeDeviationWarning } from './new-dragon-life.js';
import {
  NEW_DRAGON_LIFE_DEV_WARN_TAG,
  NEW_DRAGON_LIFE_DEV_WARN_SEVERE_TAG,
  NEW_DRAGON_LIFE_DEV_WARN_TONE,
  NEW_DRAGON_LIFE_TAG,
  NEW_DRAGON_LIFE_TONE
} from './tvrb-constants.js';
import { DEVIATION_SELL_TAG, DEVIATION_SELL_TONE } from '../auction/deviation-rule-facts.js';

function _plan() {
  const buyRow = {
    name: '电科网安',
    buyActionTag: NEW_DRAGON_LIFE_TAG,
    buyActionTone: NEW_DRAGON_LIFE_TONE,
    holdOnly: true,
    actionNote: '原续命说明'
  };
  return {
    newDragonLife: { picks: [buyRow], notes: ['原块说明'] },
    buy: { newDragonLife: { picks: [buyRow], notes: ['原块说明'] } },
    sell: [{
      topic: '商业航天',
      items: [{
        name: '电科网安',
        sellActionTag: '竞价卖（先卖后买）',
        sellActionTone: 'swap',
        actionNote: '原卖点说明'
      }]
    }],
    notes: []
  };
}

describe('第三十七条·b · 续命票逼近红线（2026-12-15 用户口径）', function () {
  it('near ⇒ 整框红色警告 + 卖点异动卖，且不改原 plan', function () {
    const plan = _plan();
    const out = applyNewDragonLifeDeviationWarning(plan, new Map([
      ['电科网安', { ok: true, stage: 'near', dev10: 91.24, dev30: 82.91 }]
    ]));
    const pick = out.newDragonLife.picks[0];
    expect(pick.buyActionTag).toBe(NEW_DRAGON_LIFE_DEV_WARN_TAG);
    expect(pick.buyActionTone).toBe(NEW_DRAGON_LIFE_DEV_WARN_TONE);
    expect(pick.lifeDevWarn).toBe(true);
    expect(pick.lifeDevWarnStage).toBe('near');
    expect(pick.noBuyRowGray).toBe(false);
    expect(pick.actionNote).toContain('10日偏离 +91.24%');
    expect(pick.actionNote).toContain('竞价就出');
    expect(pick.actionNote).toContain('吃大面');
    expect(out.newDragonLife.devWarn).toBe(true);
    expect(out.newDragonLife.devWarnStage).toBe('near');
    expect(out.newDragonLife.devWarnTitle).toContain('❗');
    expect(out.newDragonLife.devWarnTitle).toContain('竞价就出');
    expect(out.newDragonLife.devWarnSub).toContain('竞价就出');
    expect(out.newDragonLife.block.topic).toContain('竞价就出');
    expect(out.newDragonLife.notes.join('|')).not.toContain('冲高');
    expect(out.sell[0].items[0].sellActionTag).toBe(DEVIATION_SELL_TAG);
    expect(out.sell[0].items[0].sellActionTone).toBe(DEVIATION_SELL_TONE);
    expect(out.sell[0].items[0].actionNote).toContain('竞价就出');
    // 原 plan 一个字不动
    expect(plan.newDragonLife.picks[0].buyActionTag).toBe(NEW_DRAGON_LIFE_TAG);
    expect(plan.sell[0].items[0].sellActionTag).toBe('竞价卖（先卖后买）');
  });

  it('severe ⇒ 用「越红线」标签，说明仍要求竞价就出', function () {
    const out = applyNewDragonLifeDeviationWarning(_plan(), new Map([
      ['电科网安', { ok: true, stage: 'severe', dev10: 101.2, dev30: 205.3 }]
    ]));
    expect(out.newDragonLife.picks[0].buyActionTag).toBe(NEW_DRAGON_LIFE_DEV_WARN_SEVERE_TAG);
    expect(out.newDragonLife.picks[0].actionNote).toContain('已达交易所严重异常波动标准');
    expect(out.sell[0].items[0].actionNote).toContain('竞价就出');
  });

  it('watch / 判不出 ⇒ 原样返回（watch 不是逼近红线）', function () {
    const plan = _plan();
    const watch = applyNewDragonLifeDeviationWarning(plan, new Map([
      ['电科网安', { ok: true, stage: 'watch', dev10: 86.03, dev30: 93.48 }]
    ]));
    expect(watch).toBe(plan);
    expect(watch.newDragonLife.picks[0].buyActionTag).toBe(NEW_DRAGON_LIFE_TAG);
    const none = applyNewDragonLifeDeviationWarning(plan, null);
    expect(none).toBe(plan);
  });

  it('newDragonLife=null（如 08-26 被只续一天摘掉）⇒ 不复活、不报错', function () {
    const plan = _plan();
    plan.newDragonLife = null;
    plan.buy.newDragonLife = null;
    const out = applyNewDragonLifeDeviationWarning(plan, new Map([
      ['电科网安', { ok: true, stage: 'near', dev10: 91.24, dev30: 82.91 }]
    ]));
    expect(out).toBe(plan);
    expect(out.newDragonLife).toBe(null);
  });

  it('组合式接线必须用 devFacts.auto（恒竞价口径），⛔ 不能拿 devMap（会随收盘 toggle 变）', function () {
    const src = readFileSync('src/composables/useTopicVolRatioBoard.js', 'utf8');
    expect(src).toContain('applyNewDragonLifeDeviationWarning(');
    expect(src).toContain('_dev.devFacts.value && _dev.devFacts.value.auto');
    expect(src).not.toContain('applyNewDragonLifeDeviationWarning(plan, _dev.devMap');
  });
});