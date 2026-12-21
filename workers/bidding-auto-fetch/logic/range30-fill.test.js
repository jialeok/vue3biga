// range30-fill.test.js — [R30-CLOUD 2026-11-20] 当天名单 30 日涨幅云端补位回归锁
//
// 病根（生产取证）：Actions 的 cron 漂移到北京凌晨且常丢，凌晨跑时当天名单还没生成 ⇒
//   候选池退化成近 40 日名单 ⇒ 当天首次出现的票整天没有 30 日涨幅（11-20 缺 5 只）。
// 修法：Worker 在 09:26 用「当天名单」补位、16:03 用当天收盘价覆盖。
//   本组测试锁住三件事：① 只填空不覆盖；② 窗口口径（30 日 + 基准日）；③ 算不出不写 0。
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { runRange30Fill, runRange30OpenFill } from './range30-fill.js';

const h = vi.hoisted(() => ({
  wl: [], metrics: [], have: [], cal: [], bars: new Map(), upserted: [], failBars: false
}));

vi.mock('../data/supabase-write.js', () => ({
  readAuctionWatchlistForDate: async () => h.wl,
  readMarketMetricsForDate: async () => h.metrics,
  readRange30StocksForDate: async () => new Set(h.have),
  readRecentTradeDates: async () => h.cal,
  upsertRange30Rows: async (env, rows) => { h.upserted.push(rows); }
}));
vi.mock('../data/fuyao-api.js', () => ({
  fetchFuyaoBatchBars: async () => {
    if (h.failBars) throw new Error('fuyao 429');
    return h.bars;
  }
}));

function setup() {
  h.wl = []; h.metrics = []; h.have = []; h.cal = [];
  h.bars = new Map(); h.upserted = []; h.failBars = false;
  // 32 个交易日（都在目标日之前）；开盘前窗口末日 = 最后一个交易日
  h.cal = new Array(32).fill(0).map((_, i) => {
    const d = new Date(Date.parse('2026-09-15T00:00:00Z') + i * 86400000);
    return d.toISOString().slice(0, 10);
  });
}
function barsFor(code, base, end) {
  return h.cal.map((d, i) => ({ ymd: d, close: base + (end - base) * i / (h.cal.length - 1) }));
}

describe('runRange30Fill — 当天名单补位（新面孔不再整天空白）', () => {
  beforeEach(setup);

  it('★ 5 只新面孔缺行、其余已有 ⇒ 只补这 5 只，已有行一根不碰', async () => {
    const missing = ['京蓝科技', '华升股份', '格林达', '江化微', '海立股份'];
    h.wl = missing.concat(['盛剑科技']).map((name, i) => ({ name, code: String(600000 + i) }));
    h.metrics = h.wl.map(x => ({ name: x.name, code: x.code, auc_pct_chg: '+1.00' }));
    h.have = ['盛剑科技'];
    missing.forEach((name, i) => {
      h.bars.set(String(600000 + i), barsFor(String(600000 + i), 100, 115));
    });
    const r = await runRange30Fill({}, { date: '2026-11-20', endAtDate: false });
    expect(r.ok).toBe(true);
    expect(r.targets).toBe(6);
    expect(r.need).toBe(5);
    expect(r.written).toBe(5);
    expect(h.upserted).toHaveLength(1);
    expect(h.upserted[0].map(x => x.stock).sort()).toEqual(missing.slice().sort());
    expect(h.upserted[0].every(x => x.leg === 'close' && x.date === '2026-11-20')).toBe(true);
  });

  // ★★ [R30-0927-PARTIAL 2026-12-21 用户报障「下面那些股票 30日涨幅没数值」]
  //   宽池 Edge 已写 701 行，但当天名单里的 7 只新面孔不在宽池里；
  //   09:26 没跑 + 9:27 旧闸门「exist.size>0 ⇒ 跳过」⇒ 这 7 只整天空白。
  //   本例锁住正确的兜底判据：行多不等于覆盖全，缺谁补谁、已有的一根不碰。
  it('★ 12-21 场景：宽池已有 701 行但当天名单缺 7 只 ⇒ 7 只全补，已有行不覆盖', async () => {
    const newFaces = ['三星新材', '中广核技', '巨轮智能', '扬州金泉', '海能达', '粤宏远Ａ', '茂硕电源'];
    h.have = new Array(701).fill(0).map((_, i) => '宽池票' + i);
    h.wl = newFaces.concat(['九安医疗']).map((name, i) => ({ name, code: String(600100 + i) }));
    h.metrics = h.wl.map(x => ({ name: x.name, code: x.code, auc_pct_chg: '+1.00' }));
    h.have.push('九安医疗');
    newFaces.forEach((name, i) => {
      h.bars.set(String(600100 + i), barsFor(String(600100 + i), 100, 112));
    });
    const r = await runRange30Fill({}, { date: '2026-12-21', endAtDate: false, overwrite: false });
    expect(r.ok).toBe(true);
    expect(r.targets).toBe(8);
    expect(r.need).toBe(7);
    expect(r.written).toBe(7);
    expect(r.ready).toBe(true);
    expect(r.remaining).toBe(0);
    expect(r.covered).toBe(8);
    expect(h.upserted).toHaveLength(1);
    expect(h.upserted[0].map(x => x.stock).sort()).toEqual(newFaces.slice().sort());
    expect(h.upserted[0].every(x => x.leg === 'close' && x.date === '2026-12-21' && x.days === 30)).toBe(true);
  });

  it('★ 已有行默认不覆盖；overwrite=true 才重算（16:03 收盘口径）', async () => {
    h.wl = [{ name: '盛剑科技', code: '603155' }];
    h.metrics = [{ name: '盛剑科技', code: '603155' }];
    h.have = ['盛剑科技'];
    h.bars.set('603155', barsFor('603155', 100, 115));

    const r1 = await runRange30Fill({}, { date: '2026-11-20', endAtDate: false });
    expect(r1.written).toBe(0);
    expect(r1.skipped).toMatch(/已全覆盖/);

    const r2 = await runRange30Fill({}, { date: '2026-11-20', endAtDate: true, overwrite: true });
    expect(r2.written).toBe(1);
    expect(h.upserted[0][0].stock).toBe('盛剑科技');
    // 末日取 11-20 当天（收盘口径）时，窗口 end 必须是 11-20
    expect(r2.logs.join(' ')).toMatch(/窗口 [^\s]+~2026-11-20/);
  });

  it('★ 批量日线拿不到 ⇒ 0 写入（§10 宁缺勿错，⛔ 不补 0）', async () => {
    h.wl = [{ name: '京蓝科技', code: '000711' }];
    h.metrics = [{ name: '京蓝科技', code: '000711' }];
    h.failBars = true;
    const r = await runRange30Fill({}, { date: '2026-11-20', endAtDate: false });
    expect(r.ok).toBe(false);
    expect(r.written).toBe(0);
    expect(h.upserted).toHaveLength(0);
  });

  it('★ 没有代码 / 判不出（次新股）⇒ 不写，也不会把已有行清空', async () => {
    h.wl = [{ name: '未知票', code: '' }, { name: '次新股', code: '001234' }];
    h.metrics = [{ name: '次新股', code: '001234' }];       // code 只在 market_metrics 里算真值
    h.bars.set('001234', [{ ymd: h.cal[0], close: 10 }]);   // 只有 1 根 bar
    const r = await runRange30Fill({}, { date: '2026-11-20', endAtDate: false });
    expect(r.ok).toBe(true);
    expect(r.ready).toBe(false);
    expect(r.remaining).toBe(2);
    expect(r.written).toBe(0);
    expect(h.upserted).toHaveLength(0);
    expect(r.skipped).toMatch(/一只都不写/);
  });

  it('单趟只补到部分目标 ⇒ ok 可为 true，但 ready=false 且 remaining 如实留痕', async () => {
    h.wl = [{ name: '甲票', code: '600001' }, { name: '乙票', code: '600002' }];
    h.metrics = h.wl.slice();
    h.bars.set('600001', barsFor('600001', 100, 115));
    h.bars.set('600002', barsFor('600002', 100, 120));
    const r = await runRange30Fill({}, {
      date: '2026-12-21', endAtDate: false, overwrite: false, maxStocks: 1
    });
    expect(r.ok).toBe(true);
    expect(r.written).toBe(1);
    expect(r.ready).toBe(false);
    expect(r.remaining).toBe(1);
  });

  it('★ auc 腿：周一窗口包含当天，末端用 09:25 竞价涨幅，结果约 29.06% 而非周五 56.17%', async () => {
    h.wl = [{ name: '东方海洋', code: '002086' }];
    h.metrics = [{ name: '东方海洋', code: '002086', auc_pct_chg: '-9.03%' }];
    const bars = barsFor('002086', 5, 5.5);
    bars[2].close = 4.37;                 // 周一滚动窗口的期初前收盘
    bars[bars.length - 1].close = 6.20;  // 上周五收盘
    h.bars.set('002086', bars);
    const r = await runRange30Fill({}, {
      date: '2026-12-21', leg: 'auc', endAtDate: true, overwrite: false
    });
    expect(r.ready).toBe(true);
    expect(h.upserted).toHaveLength(1);
    expect(h.upserted[0][0].leg).toBe('auc');
    expect(Number(h.upserted[0][0].pct)).toBeCloseTo(29.06, 2);
  });

  it('★ open 一次流程分别写 close + auc；两腿都覆盖才 ready', async () => {
    h.wl = [{ name: '东方海洋', code: '002086' }];
    h.metrics = [{ name: '东方海洋', code: '002086', auc_pct_chg: '-9.03%' }];
    h.bars.set('002086', barsFor('002086', 4.37, 6.20));
    const r = await runRange30OpenFill({}, { date: '2026-12-21', maxStocks: 40 });
    expect(r.ready).toBe(true);
    expect(r.close.ready).toBe(true);
    expect(r.auction.ready).toBe(true);
    expect(h.upserted.map(x => x[0].leg)).toEqual(['close', 'auc']);
  });

  it('★ 名单/行情读不到 ⇒ 整轮停止（§10 读失败 ≠ 空名单）', async () => {
    setup();
    // 空名单 + 空行情 ⇒ skipped 而不是「算出 0 只也算成功」
    const r = await runRange30Fill({}, { date: '2026-11-20' });
    expect(r.ok).toBe(false);
    expect(r.targets).toBe(0);
    expect(r.written).toBe(0);
    expect(h.upserted).toHaveLength(0);
  });
});
