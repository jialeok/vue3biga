// single-ld-topic-ban.test.js — 第四十七条【题材龙一单日跌停 ⇒ 同题材连带灰化】
//
// golden case（用户点名，2026-12-12）：
//   2026-04-09 电子/通信/算力 块 top20Hits = 法尔胜 rank20=6 / 奥瑞德 7 / 汇源通信 9；
//   法尔胜因第46条（单日跌停+次日低开）灰化 ⇒ 奥瑞德被连带灰化（用户：「后者被连累」）。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  judgeSingleLdTopicBan, singleLdTopicBanNote, singleLdTopicBanSellNote,
  SLD_TOPIC_STATUS_HIT, SLD_TOPIC_STATUS_NO_46, SLD_TOPIC_STATUS_LEADER_UNKNOWN,
  SLD_TOPIC_STATUS_NOT_LEADER, SLD_TOPIC_STATUS_NO_OTHER
} from './single-ld-topic-ban.js';
import { _applySingleLimitDownTopicBan } from './tvrb-blocks.js';
import {
  SINGLE_LD_TOPIC_NO_BUY_TAG, SINGLE_LD_TOPIC_SELL_TAG, SINGLE_LD_TOPIC_RULE_NO,
  NO_BUY_ACTION_TAGS
} from './tvrb-constants.js';
import { _isBuyablePick } from './tvrb-utils.js';

const ROOT = path.resolve(__dirname, '../../..');
const _src = function (f) { return fs.readFileSync(path.join(ROOT, 'src/logic/topicvolratio', f), 'utf8'); };

function _pick(name, rank20, extra) {
  return Object.assign({ name: name, rank20: rank20, buyActionTag: '竞价买' }, extra || {});
}

describe('[CASE-0409-LD-TOPIC] 4/9 法尔胜（20日题材龙一）→ 奥瑞德连带灰化', () => {
  it('golden：法尔胜第46条灰 + rank20 最小 ⇒ 奥瑞德连带命中', () => {
    const res = judgeSingleLdTopicBan({
      topic: '电子/通信/算力',
      top20Hits: [{ name: '法尔胜', rank20: 6 }, { name: '奥瑞德', rank20: 7 }, { name: '汇源通信', rank20: 9 }],
      picks: [
        _pick('法尔胜', 6, { singleLimitDownNoBuy: true, noBuyRowGray: true, buyActionTag: '单日跌停 · 次日竞价低开不买' }),
        _pick('奥瑞德', 7)
      ],
      isBuyable: _isBuyablePick
    });
    expect(res.status).toBe(SLD_TOPIC_STATUS_HIT);
    expect(res.hit).toBe(true);
    expect(res.leader).toBe('法尔胜');
    expect(res.rank20).toBe(6);
    expect(res.others).toEqual(['奥瑞德']);
  });

  it('不命中：块内没有第46条灰行 ⇒ 与本条无关（不是判不出）', () => {
    const res = judgeSingleLdTopicBan({
      top20Hits: [{ name: '法尔胜', rank20: 6 }],
      picks: [_pick('法尔胜', 6)],
      isBuyable: _isBuyablePick
    });
    expect(res.status).toBe(SLD_TOPIC_STATUS_NO_46);
    expect(res.hit).toBe(false);
  });

  it('判不出（§10）：top20Hits 缺失 / rank20 全空 ⇒ 不施加限制，⛔ 不猜龙头', () => {
    const base = { picks: [_pick('法尔胜', 6, { singleLimitDownNoBuy: true })], isBuyable: _isBuyablePick };
    expect(judgeSingleLdTopicBan(base).status).toBe(SLD_TOPIC_STATUS_LEADER_UNKNOWN);
    expect(judgeSingleLdTopicBan(Object.assign({}, base, {
      top20Hits: [{ name: '法尔胜' }, { name: '奥瑞德' }]
    })).status).toBe(SLD_TOPIC_STATUS_LEADER_UNKNOWN);
  });

  it('不命中：第46条灰行不是 20 日题材龙一（rank20 更大）⇒ 不连带', () => {
    const res = judgeSingleLdTopicBan({
      top20Hits: [{ name: '法尔胜', rank20: 6 }, { name: '奥瑞德', rank20: 7 }],
      picks: [_pick('奥瑞德', 7, { singleLimitDownNoBuy: true, noBuyRowGray: true }), _pick('法尔胜', 6)],
      isBuyable: _isBuyablePick
    });
    expect(res.status).toBe(SLD_TOPIC_STATUS_NOT_LEADER);
  });

  it('不命中：龙一灰了但同块没有其它可买行 ⇒ 零行为', () => {
    const res = judgeSingleLdTopicBan({
      top20Hits: [{ name: '法尔胜', rank20: 6 }],
      picks: [_pick('法尔胜', 6, { singleLimitDownNoBuy: true, noBuyRowGray: true })],
      isBuyable: _isBuyablePick
    });
    expect(res.status).toBe(SLD_TOPIC_STATUS_NO_OTHER);
  });

  it('已灰的行保留更具体原因 ⇒ 不重复改写（铁律 5）', () => {
    const res = judgeSingleLdTopicBan({
      top20Hits: [{ name: '法尔胜', rank20: 6 }, { name: '奥瑞德', rank20: 7 }],
      picks: [
        _pick('法尔胜', 6, { singleLimitDownNoBuy: true, noBuyRowGray: true }),
        _pick('奥瑞德', 7, { noBuyRowGray: true, buyActionTag: '逼近红线不买' })
      ],
      isBuyable: _isBuyablePick
    });
    expect(res.hit).toBe(false);
    expect(res.status).toBe(SLD_TOPIC_STATUS_NO_OTHER);
    expect(res.allBlocked).toBe(true);
  });
});

describe('[SINGLE-LD-TOPIC] 改写层：买点行 + buyNames + 留痕', () => {
  it('_applySingleLimitDownTopicBan 灰化奥瑞德、剔出 buyNames、写说明', () => {
    const fa = _pick('法尔胜', 6, { singleLimitDownNoBuy: true, noBuyRowGray: true, buyActionTag: '单日跌停 · 次日竞价低开不买' });
    const ao = _pick('奥瑞德', 7);
    const out = {
      blocks: [{ topic: '电子/通信/算力', top20Hits: [{ name: '法尔胜', rank20: 6 }, { name: '奥瑞德', rank20: 7 }], picks: [fa, ao] }],
      buyNames: new Set(['法尔胜', '奥瑞德']),
      notes: []
    };
    const res = _applySingleLimitDownTopicBan(out);
    expect(res.count).toBe(1);
    expect(res.names).toEqual(['奥瑞德']);
    expect(res.leaders).toEqual(['法尔胜']);
    expect(ao.noBuyRowGray).toBe(true);
    expect(ao.buyActionTag).toBe(SINGLE_LD_TOPIC_NO_BUY_TAG);
    expect(ao.singleLdTopicBlocked).toBe(true);
    expect(ao.actionNote).toContain('法尔胜');
    expect(out.buyNames.has('奥瑞德')).toBe(false);
    expect(out.notes.join(' ')).toContain('第' + SINGLE_LD_TOPIC_RULE_NO + '条');
  });

  it('34 全场空仓时让位（更严）⇒ 零行为', () => {
    const out = {
      abnormal: { show: true },
      blocks: [{ topic: '电子/通信/算力', top20Hits: [{ name: '法尔胜', rank20: 6 }], picks: [
        _pick('法尔胜', 6, { singleLimitDownNoBuy: true, noBuyRowGray: true }), _pick('奥瑞德', 7)
      ] }],
      buyNames: new Set(), notes: []
    };
    expect(_applySingleLimitDownTopicBan(out).count).toBe(0);
  });
});

describe('[SINGLE-LD-TOPIC] 两侧文案同步（铁律 4）+ 静态锁', () => {
  it('买 / 卖两侧说明讲的是同一件事（同一只龙一 + 同一原因）', () => {
    const buy = singleLdTopicBanNote('法尔胜', '电子/通信/算力', 6);
    const sell = singleLdTopicBanSellNote('法尔胜', '电子/通信/算力');
    expect(buy).toContain('法尔胜');
    expect(sell).toContain('法尔胜');
    expect(buy).toContain('不买');
    expect(sell).toContain('不买');
    expect(sell).toContain('不按「今天又进买点 ⇒ 持有」处理');
  });

  it('标签进「不买」总表 ⇒ 计数 / collectBuyNames 自动剔除', () => {
    expect(NO_BUY_ACTION_TAGS).toContain(SINGLE_LD_TOPIC_NO_BUY_TAG);
    expect(_isBuyablePick({ name: '奥瑞德', buyActionTag: SINGLE_LD_TOPIC_NO_BUY_TAG })).toBe(false);
    expect(SINGLE_LD_TOPIC_SELL_TAG).toBeTruthy();
  });

  it('静态锁：plan 在 46 之后调用 47，且卖点侧同步写标签', () => {
    const src = _src('tvrb-plan.js');
    const i46 = src.indexOf('_applySingleLimitDownNoBuy(out, {');
    const i47 = src.indexOf('_applySingleLimitDownTopicBan(out)');
    expect(i46).toBeGreaterThan(0);
    expect(i47).toBeGreaterThan(i46);
    expect(src).toContain('SINGLE_LD_TOPIC_SELL_TAG');
    expect(src).toContain('singleLdTopicBanSellNote');
  });

  it('静态锁：手册有第四十七条正文（§6 判定/文案同源）', () => {
    const lines = _src('tvrb-rules-lines.js');
    expect(lines).toContain('四十七条、【题材龙一单日跌停');
    expect(lines).toContain('SINGLE_LD_TOPIC_NO_BUY_TAG');
  });
});
