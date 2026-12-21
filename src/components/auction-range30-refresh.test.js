// 30 日涨幅异步补数的渲染接线锁：memo 必须含数值，轮询必须真的走 refreshCloud。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const TABLE = fs.readFileSync(path.join(ROOT, 'src/components/AuctionBoardTable.vue'), 'utf8');
const ROW = fs.readFileSync(path.join(ROOT, 'src/components/AuctionEntityRow.vue'), 'utf8');
const BOARD = fs.readFileSync(path.join(ROOT, 'src/composables/useAuctionBoard.js'), 'utf8');
const INCREMENTAL = fs.readFileSync(path.join(ROOT, 'src/logic/auction/incremental-view.js'), 'utf8');

describe('30日涨幅 · 后到数据渲染与自动刷新', () => {
  it('rowMemo 同时包含 rangePct30 / rangePct30Days，且位于 20 日字段与市龙名次之间', () => {
    const at20 = TABLE.indexOf('item.rangePct20, item.rangePct20Days,');
    const at30 = TABLE.indexOf('item.rangePct30, item.rangePct30Days,');
    const atDragon = TABLE.indexOf('item.marketDragonRank,', at30);
    expect(at20).toBeGreaterThan(-1);
    expect(at30).toBeGreaterThan(at20);
    expect(atDragon).toBeGreaterThan(at30);
  });

  it('排名变化直接渲染文本：0 和 — 都不能被真值判断吞掉', () => {
    expect(ROW).toContain('{{ item.rangeRankDeltaText }}');
    const cell = ROW.slice(ROW.indexOf('v-if="rangeDeltaMode"'), ROW.indexOf('v-else', ROW.indexOf('v-if="rangeDeltaMode"')));
    expect(cell).not.toContain('v-if="item.rangeRankDeltaText"');
  });

  it('早盘默认 auc 也进入全局指纹，市龙标签不会停在旧名次', () => {
    expect(INCREMENTAL).toContain("s.byRangePct30 && resolveRange30Leg(date, false) === 'auc'");
  });

  it('早盘 20 秒轮询调用云端重读；竞价口径也同步刷新', () => {
    expect(BOARD).toContain('async function refreshRange30Cloud()');
    expect(BOARD).toContain('await ensureRange30(date, rows, { refreshCloud: true });');
    expect(BOARD).toContain('misses(getAuctionLegRange30(date))');
    expect(BOARD).toContain('dataFresh30: closeMissing');
    expect(BOARD).toContain('_range30MorningKickDate !== date');
    expect(BOARD).toContain('if (morningKick && refreshed30 === true) _range30MorningKickDate = date;');
    const atRows = BOARD.indexOf('if (rows.length === 0) return;', BOARD.indexOf('async function refreshRange30Cloud'));
    const atMark = BOARD.indexOf('if (morningKick && refreshed30 === true)');
    expect(atMark).toBeGreaterThan(atRows);
    expect(BOARD).toContain("ensurePrevRankTable(prevDate, 'close', PREV_RANK_KIND_30, { force: true })");
    const timer = BOARD.indexOf('_ladderSrcTimer = setInterval');
    expect(BOARD.indexOf('refreshRange30Cloud();', timer)).toBeGreaterThan(timer);
  });
});