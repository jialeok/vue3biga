// auction-leg-board.test.js — 「恒 9:25 竞价口径」榜单的 poolNames（看板候选池）回归护栏
//
// 锁住的判据：
//   ① 不传 poolNames ⇒ 保持旧行为（Worker 侧 / 历史调用方一字不改，§11）
//   ② 传 poolNames ⇒ 不在池里的票一律不进榜（用户口径「不是从全市场里面选」）
//   ③ poolNames 为空集 ⇒ `ready=false / pool-empty`（§10：⛔ 不拿空集把整榜清空冒充「今天没有龙头」）
//   ④ 交集后为空 ⇒ `ready=false / pool-filtered-empty`
//   ⑤ 静态锁：`auction-leg-board.js` 必须真的用 `poolNames.has` 做交集，
//      且 `tvrb-auction-board*.js` 必须真的 import + 调用 `ensureAuctionPoolLoaded`
//      （⛔ 不锁裸词 —— 注释里也有这些名字）

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildAuctionLegBoard } from './auction-leg-board.js';

const MAIN = (code) => code;
const opts = { codeOf: (n) => ({ '甲': '600001', '乙': '600002', '丙': '600003', '丁': '600004' }[n] || '') };
const R = (n, code) => ({ stock: n, code: code, auc_pct_chg: '+1.00%' });

function pctMap(rows) {
  const m = new Map();
  rows.forEach(([n, pct, days]) => m.set(n, { pct: pct, days: days }));
  return m;
}

const METRIC = [R('甲', '600001'), R('乙', '600002'), R('丙', '600003'), R('丁', '600004')];
const PCT = pctMap([['甲', 100, 20], ['乙', 50, 20], ['丙', 30, 20], ['丁', 10, 20]]);

describe('① 不传 poolNames ⇒ 旧行为不变', () => {
  it('四只都进榜，poolSize=-1', () => {
    const b = buildAuctionLegBoard(PCT, METRIC, opts);
    expect(b.ready).toBe(true);
    expect(b.rank.map((x) => x.stock)).toEqual(['甲', '乙', '丙', '丁']);
    expect(b.poolSize).toBe(-1);
    expect(b.poolFilteredOut).toBe(0);
  });
});

describe('② 传 poolNames ⇒ 只保留池内票', () => {
  it('池里只有甲/丙 ⇒ 乙/丁被剔除，名次连续', () => {
    const b = buildAuctionLegBoard(PCT, METRIC, { ...opts, poolNames: new Set(['甲', '丙']) });
    expect(b.ready).toBe(true);
    expect(b.rank.map((x) => x.stock)).toEqual(['甲', '丙']);
    expect(b.poolSize).toBe(2);
    expect(b.poolFilteredOut).toBe(2);
    expect(b.top5.map((x) => x.stock)).toEqual(['甲', '丙']);
  });

  it('池极窄（只有一只）⇒ 榜只剩一只，不报错', () => {
    const b = buildAuctionLegBoard(PCT, METRIC, { ...opts, poolNames: new Set(['丁']) });
    expect(b.ready).toBe(true);
    expect(b.rank.map((x) => x.stock)).toEqual(['丁']);
  });
});

describe('③ §10 空池不许冒充「今天没有龙头」', () => {
  it('poolNames 为空集 ⇒ ready=false / pool-empty', () => {
    const b = buildAuctionLegBoard(PCT, METRIC, { ...opts, poolNames: new Set() });
    expect(b.ready).toBe(false);
    expect(b.reason).toBe('pool-empty');
    expect(b.rank).toEqual([]);
  });

  it('④ 交集后为空 ⇒ ready=false / pool-filtered-empty', () => {
    const b = buildAuctionLegBoard(PCT, METRIC, { ...opts, poolNames: new Set(['无关票']) });
    expect(b.ready).toBe(false);
    expect(b.reason).toBe('pool-filtered-empty');
  });

  it('poolNames 不是 Set（误传数组）⇒ 忽略，保持旧行为', () => {
    const b = buildAuctionLegBoard(PCT, METRIC, { ...opts, poolNames: ['甲'] });
    expect(b.ready).toBe(true);
    expect(b.rank.length).toBe(4);
    expect(b.poolSize).toBe(-1);
  });
});

describe('⑤ 门槛与池的协同', () => {
  it('池内但腿数不够 ⇒ 仍被 minDays 剔除', () => {
    const pct = pctMap([['甲', 100, 20], ['乙', 50, 3]]);
    const b = buildAuctionLegBoard(pct, METRIC, { ...opts, poolNames: new Set(['甲', '乙']), minDays: 6 });
    expect(b.rank.map((x) => x.stock)).toEqual(['甲']);
  });
});

describe('⑥ 静态锁：接线形态', () => {
  const root = path.resolve(__dirname, '../..');
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').split('\r\n').join('\n');

  it('auction-leg-board.js 用 poolNames.has 做交集', () => {
    const src = read('logic/auction/auction-leg-board.js');
    expect(src).toContain('poolNames.has(name)');
    expect(src).toContain("'pool-empty'");
    expect(src).toContain("'pool-filtered-empty'");
  });

  for (const f of ['logic/topicvolratio/tvrb-auction-board.js', 'logic/topicvolratio/tvrb-auction-board30.js']) {
    it(f + ' 名次不许被候选池收窄（⛔ 不 import / 不传 poolNames）', () => {
      const src = read(f);
      // ★★★ [RANK-ALIGN-SCREEN 2026-12-14 用户口径 · 回滚池收窄]
      //   🔴 12-13 的六修把「当天看板行（53 只）」当 poolNames 传进 buildTvrbAuctionBoard
      //   ⇒ 这份榜变成【只在池内排名】⇒ 12-11 长虹美菱 12→7、西安饮食 14→9
      //   ⇒ 第31条凭空多出「补涨题材·西安饮食」（用户：「我之前也没看过啊」）。
      //   ✅ 现在：本函数只按【全市场 9:25 名单】排名，屏幕对齐由消费侧并集尺子做
      //   （useTopicVolRatioBoard 的 `_rank20Of` → range20-display-top.js）。
      expect(src).not.toMatch(/import\s*\{[^}]*ensureSameDayBoardPool/);
      expect(src).not.toContain('poolNames:');
      // 榜单必须是「只给两份数据、不给 opts」的形态（传了 opts 就等于又开了收窄的口子）
      expect(src).toContain('(pair[0], pair[1])');
      expect(src).not.toContain('ensureAuctionPoolLoaded');
    });
  }
});
