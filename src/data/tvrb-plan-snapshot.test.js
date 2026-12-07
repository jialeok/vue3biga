/**
 * [TVRB-PLAN-SNAPSHOT 2026-11-11] 选股结论快照表 Data 层读写契约单测。
 *
 * 背景：用户「历史日期复盘为什么老是搞失踪」⇒ 结论必须按日落库，且历史日优先读存档。
 *
 * 本测试锁 5 条整类红线：
 *   ① 四态分明：hit / empty / unavailable(表不存在) / error(读失败)，⛔ 不许一律折成「没有存档」（§10）；
 *   ② 表不存在 / 读失败都不许伪装成「那天没选股」；读失败不缓存（下次可重试）；
 *   ③ [REVISABLE 2026-11-11] 写入是**普通 upsert（可修订）**：⛔ 不许再带 ignoreDuplicates；
 *      任何日期都写、规则指纹变了就覆盖，且覆盖时保留 created_at、revision 递增；
 *   ④ 幂等由 Logic 层 `shouldPersistPlanSnapshot` 决定，写失败不抛给调用方但留痕；
 *   ⑤ 同日并发读单飞，一天只查一次。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';

const calls = [];
let mode = 'ok';       // 'ok' | 'missing' | 'readfail' | 'writefail' | 'nocol'
let row = null;

function missingError() {
  return { code: 'PGRST205', message: "Could not find the table 'public.tvrb_plan_snapshot' in the schema cache" };
}
/** 模拟「用户还没执行第三版 DDL」：库里有表、但没有 inputs_sig 列 */
function missingColumnError() {
  return { code: '42703', message: 'column tvrb_plan_snapshot.inputs_sig does not exist' };
}

const sb = {
  from(table) {
    const st = { table: table, op: '', eqCol: '', eqVal: '', payload: null, opts: null };
    calls.push(st);
    const done = function() {
      if (st.op === 'upsert') {
        if (mode === 'missing') return { data: null, error: missingError() };
        if (mode === 'nocol' && st.payload && ('inputs_sig' in st.payload)) {
          return { data: null, error: missingColumnError() };
        }
        if (mode === 'writefail') return { data: null, error: { message: '权限不足' } };
        row = {
          date: st.payload.date,
          plan: st.payload.plan,
          leg: st.payload.leg,
          source: st.payload.source,
          rules_sig: st.payload.rules_sig || '',
          selection_sig: st.payload.selection_sig || '',
          revision: st.payload.revision || 1,
          settled_at: st.payload.settled_at,
          // 模拟 DB：覆盖旧行时 created_at 保持首次值，新行用本次时间
          created_at: (row && row.date === st.payload.date && row.created_at)
            ? row.created_at : st.payload.settled_at
        };
        if ('inputs_sig' in st.payload) row.inputs_sig = st.payload.inputs_sig;
        return { data: null, error: null };
      }
      if (mode === 'missing') return { data: null, error: missingError() };
      if (mode === 'nocol' && String(st.selectCols || '').indexOf('inputs_sig') >= 0) {
        return { data: null, error: missingColumnError() };
      }
      if (mode === 'readfail') return { data: null, error: { message: '网络抖动' } };
      return { data: (row && row.date === st.eqVal) ? [Object.assign({}, row)] : [], error: null };
    };
    const b = {
      select: function(cols) { st.op = 'select'; st.selectCols = cols; return b; },
      eq: function(c, v) { st.eqCol = c; st.eqVal = v; return b; },
      limit: function() { return b; },
      upsert: function(p, o) { st.op = 'upsert'; st.payload = p; st.opts = o; return b; },
      then: function(res, rej) { return Promise.resolve(done()).then(res, rej); }
    };
    return b;
  }
};

vi.mock('./supabase-client.js', function() {
  return { getSupabase: function() { return sb; } };
});
vi.mock('./debug-log.js', function() {
  return { _dbgLog: function() {} };
});

const mod = await import('./tvrb-plan-snapshot.js');
const {
  PLAN_SNAPSHOT_TABLE, readPlanSnapshot, readPlanSnapshotFresh, writePlanSnapshot,
  clearPlanSnapshotCache, _resetPlanSnapshotTableMissing, _resetPlanSnapshotColumns
} = mod;

const D = '2026-11-10';

describe('tvrb-plan-snapshot · 定稿结论按日落库', function() {
  beforeEach(function() {
    mode = 'ok';
    row = null;
    calls.length = 0;
    clearPlanSnapshotCache();
    _resetPlanSnapshotTableMissing();
  });

  it('① 表名是唯一出处常量（⛔ 别在别处再写一次字符串）', function() {
    expect(PLAN_SNAPSHOT_TABLE).toBe('tvrb_plan_snapshot');
  });

  it('② 空表 ⇒ status=empty，且同一天只读一次（会话缓存）', async function() {
    expect((await readPlanSnapshot(D)).status).toBe('empty');
    expect((await readPlanSnapshot(D)).status).toBe('empty');
    expect(calls.filter(function(c) { return c.op === 'select'; })).toHaveLength(1);
  });

  it('③ 有存档 ⇒ status=hit，原样带回 row 供 Logic 层解码（含规则/结论指纹）', async function() {
    row = {
      date: D, plan: { blocks: [], buy: {} }, leg: 'auc', source: 'tvrb-board',
      rules_sig: 'v1:aaaaaaaa', selection_sig: 'nA|b|p1|x', inputs_sig: 'v1:111', revision: 2,
      settled_at: '2026-11-10T01:25:40Z', created_at: '2026-11-10T01:25:40Z'
    };
    const r = await readPlanSnapshot(D);
    expect(r.status).toBe('hit');
    expect(r.row.plan).toEqual({ blocks: [], buy: {} });
    expect(r.row.rules_sig).toBe('v1:aaaaaaaa');
    expect(r.row.selection_sig).toBe('nA|b|p1|x');
    expect(r.row.inputs_sig).toBe('v1:111');
    expect(r.row.revision).toBe(2);
    expect(r.row.settled_at).toBe('2026-11-10T01:25:40Z');
    expect(calls[0].eqVal).toBe(D);
    expect(calls[0].table).toBe('tvrb_plan_snapshot');
    // 🔴 select 必须把新列一起读回来，否则前端永远判「规则指纹待补齐」⇒ 天天重算
    expect(calls[0].selectCols).toContain('rules_sig');
    expect(calls[0].selectCols).toContain('selection_sig');
    // ★ [SNAPSHOT-INPUTS] 少了 inputs_sig ⇒ 前端永远判「输入完整度待补齐」⇒ 天天重算覆盖
    expect(calls[0].selectCols).toContain('inputs_sig');
    expect(calls[0].selectCols).toContain('revision');
  });

  it('④ 表不存在 ⇒ unavailable，且本会话不再重试（§32）', async function() {
    mode = 'missing';
    const r = await readPlanSnapshot(D);
    expect(r.status).toBe('unavailable');
    expect(r.reason).toBe('table-missing');
    expect((await readPlanSnapshot(D)).status).toBe('unavailable');
    expect(calls).toHaveLength(1);
  });

  it('⑤ 🔴 读失败 ⇒ error 且【不缓存】（§10：读失败 ≠ 没有存档）', async function() {
    mode = 'readfail';
    const r = await readPlanSnapshot(D);
    expect(r.status).toBe('error');
    expect(r.reason).toContain('网络抖动');
    mode = 'ok';
    row = { date: D, plan: { blocks: [] }, leg: 'auc', source: 'tvrb-board', settled_at: 'x' };
    expect((await readPlanSnapshot(D)).status).toBe('hit');   // 第二次真的重读了
    expect(calls).toHaveLength(2);
  });

  it('⑥ 同日并发读单飞 ⇒ 只发一次请求', async function() {
    const pair = await Promise.all([readPlanSnapshot(D), readPlanSnapshot(D)]);
    expect(pair[0].status).toBe('empty');
    expect(pair[1].status).toBe('empty');
    expect(calls).toHaveLength(1);
  });

  it('⑦ 🔴 [REVISABLE] 写入是普通 upsert：onConflict=date，⛔ 绝不带 ignoreDuplicates', async function() {
    const plain = { blocks: [], buy: {}, notes: [], pickCount: 1 };
    const ok = await writePlanSnapshot('2026-11-11', plain, {
      rulesSig: 'v1:aaaaaaaa', selectionSig: 'nA|b|p1|x', inputsSig: 'v1:111', revision: 1
    });
    expect(ok).toBe(true);
    const w = calls.filter(function(c) { return c.op === 'upsert'; })[0];
    expect(w.opts).toEqual({ onConflict: 'date' });
    expect(w.opts.ignoreDuplicates).toBeUndefined();
    expect(w.payload.date).toBe('2026-11-11');
    expect(w.payload.leg).toBe('auc');
    expect(w.payload.source).toBe('tvrb-board');
    expect(w.payload.plan).toEqual(plain);
    expect(w.payload.rules_sig).toBe('v1:aaaaaaaa');
    expect(w.payload.selection_sig).toBe('nA|b|p1|x');
    // ★ [SNAPSHOT-INPUTS] 输入完整度必须落库，否则下次无法判「数据补齐了要重算」
    expect(w.payload.inputs_sig).toBe('v1:111');
    expect(w.payload.revision).toBe(1);
    expect(typeof w.payload.settled_at).toBe('string');
    // ⛔ 不传 created_at ⇒ 覆盖旧行时 DB 保留首次时间（修订留痕）
    expect('created_at' in w.payload).toBe(false);
  });

  it('⑧ 🔴 [REVISABLE] 已有存档也允许【修订覆盖】：revision 递增、created_at 保留、缓存同步', async function() {
    const plain = { blocks: [], buy: {}, notes: [], pickCount: 1 };
    expect(await writePlanSnapshot('2026-11-11', plain, {
      rulesSig: 'v1:aaaaaaaa', selectionSig: 'nA|b|p1|x', revision: 1
    })).toBe(true);
    const firstCreated = row.created_at;
    expect(await writePlanSnapshot('2026-11-11', plain, {
      rulesSig: 'v1:bbbbbbbb', selectionSig: 'nB|b|p1|x', revision: 2
    })).toBe(true);
    const ws = calls.filter(function(c) { return c.op === 'upsert'; });
    expect(ws).toHaveLength(2);
    expect(ws[1].payload.revision).toBe(2);
    expect(row.rules_sig).toBe('v1:bbbbbbbb');
    expect(row.selection_sig).toBe('nB|b|p1|x');
    expect(row.created_at).toBe(firstCreated);
    const r = await readPlanSnapshot('2026-11-11');
    expect(r.status).toBe('hit');
    expect(r.row.rules_sig).toBe('v1:bbbbbbbb');   // 会话缓存也是新版本
  });

  it('⑨ 写失败 / 表不存在 ⇒ 返回 false 且【不抛】给调用方（展示不该被存档拖垮）', async function() {
    mode = 'writefail';
    expect(await writePlanSnapshot('2026-11-11', { a: 1 })).toBe(false);
    _resetPlanSnapshotTableMissing();
    mode = 'missing';
    expect(await writePlanSnapshot('2026-11-12', { a: 1 })).toBe(false);
  });

  it('⑩ 非法入参直接跳过，不发请求', async function() {
    expect(await writePlanSnapshot('', { a: 1 })).toBe(false);
    expect(await writePlanSnapshot('2026-11-11', null)).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('⑪ 写成功后当天再读 ⇒ 立刻命中会话缓存里的那一份', async function() {
    await writePlanSnapshot('2026-11-11', { blocks: [], pickCount: 1 });
    const r = await readPlanSnapshot('2026-11-11');
    expect(r.status).toBe('hit');
    expect(r.row.plan).toEqual({ blocks: [], pickCount: 1 });
    expect(calls.filter(function(c) { return c.op === 'select'; })).toHaveLength(0);
  });

  it('⑫ 🔴 静态锁：upsert 调用 ⛔ 不许再带 ignoreDuplicates（一天锁死是错误设计）', function() {
    const src = fs.readFileSync(new URL('./tvrb-plan-snapshot.js', import.meta.url), 'utf8');
    // ⚠️ 只锁【调用参数】，不锁「注释里提到这段历史」——注释必须能解释为什么删掉它
    expect(src).not.toContain('ignoreDuplicates: true');
    expect(src).not.toMatch(/\.upsert\([\s\S]{0,160}ignoreDuplicates/);
    expect(src).toContain("{ onConflict: 'date' }");
    expect(src).toContain('rules_sig');
    expect(src).toContain('revision');
  });

  /**
   * ★★ [SNAPSHOT-INPUTS 2026-11-11] 渐进升级红线：**新增一列不许把整张存档表拖垮**。
   *
   * 场景：用户每天早上只用手机看线上网页、电脑常关。若前端把 inputs_sig 写进 select/upsert
   *   而库里还没这一列，PostgREST 返回 42703 ⇒ 读档 / 写档全挂 ⇒ 历史复盘退化成「每次重算」。
   * ⇒ 必须自动降级（少这一列也照常存取），用户执行 DDL 后刷新即恢复完整校验。
   */
  it('⑬ 🔴🔴 库里还没有 inputs_sig 列 ⇒ 读写各降级重试一次，结论照常存取（⛔ 不许整表不可用）', async function() {
    clearPlanSnapshotCache();
    _resetPlanSnapshotColumns();
    mode = 'nocol';
    // ── 读：第一次带 inputs_sig 失败 ⇒ 去掉该列重试成功
    const r0 = await readPlanSnapshot('2026-11-20');
    expect(r0.status).toBe('empty');            // 空表也算读成功，不是 error
    const selCalls = calls.filter(function(c) { return c.op === 'select'; });
    expect(selCalls).toHaveLength(2);
    expect(selCalls[0].selectCols).toContain('inputs_sig');
    expect(selCalls[1].selectCols).not.toContain('inputs_sig');
    // ── 降级结论是会话级：之后的读不再白打一次失败请求
    let before = calls.length;
    await readPlanSnapshot('2026-11-21');
    expect(calls.length - before).toBe(1);

    // ── 写：单独验证（先复位，否则读那一步已经把标志置上、首写就不会带该字段）
    _resetPlanSnapshotColumns();
    mode = 'nocol';
    const ok = await writePlanSnapshot('2026-11-20', { blocks: [], pickCount: 1 }, {
      rulesSig: 'v1:aaaaaaaa', selectionSig: 'nA', inputsSig: 'v1:111', revision: 1
    });
    expect(ok).toBe(true);
    const ups = calls.filter(function(c) { return c.op === 'upsert'; });
    expect(ups).toHaveLength(2);
    expect(ups[0].payload.inputs_sig).toBe('v1:111');
    expect('inputs_sig' in ups[1].payload).toBe(false);
    const afterRetry = ups[ups.length - 1];
    expect(afterRetry.payload.rules_sig).toBe('v1:aaaaaaaa');   // 其余字段一个不丢
    expect(afterRetry.payload.plan).toEqual({ blocks: [], pickCount: 1 });

    // ── 用户执行完 DDL 刷新页面（标志复位）⇒ 立刻恢复完整校验
    _resetPlanSnapshotColumns();
    mode = 'ok';
    clearPlanSnapshotCache();
    const r = await readPlanSnapshot('2026-11-20');
    expect(r.status).toBe('hit');
    expect(r.row.plan.pickCount).toBe(1);
  });

  /**
   * ★★ [SNAPSHOT-RETRY 2026-12-07 用户报障「8-12 说昨日名单读不到，可 8-11 破百明明有两只票」]
   * 第41条的唯一输入 = 前一交易日定稿存档；ref 只在切日期时读一次，一次失败就整天定死空仓。
   * ⇒ 组合式用 `readPlanSnapshotFresh` 退避重试，本测试锁「fresh 必须绕过会话缓存、真的再发请求」。
   */
  it('⑭ 🔴 [SNAPSHOT-RETRY] readPlanSnapshotFresh 绕过会话缓存：缓存过的 empty 也能拿到刚写进来的存档', async function() {
    clearPlanSnapshotCache();
    expect((await readPlanSnapshot(D)).status).toBe('empty');   // 第一次：库里没有 ⇒ 会话缓存记住了 empty
    row = { date: D, plan: { blocks: [], pickCount: 2 }, leg: 'auc', source: 'tvrb-board' };
    expect((await readPlanSnapshot(D)).status).toBe('empty');   // 普通读仍走缓存（§32 不重复请求）
    const r = await readPlanSnapshotFresh(D);
    expect(r.status).toBe('hit');                               // fresh 重发请求 ⇒ 拿到存档
    expect(r.row.plan.pickCount).toBe(2);
    expect(calls.filter(function(c) { return c.op === 'select'; })).toHaveLength(2);
    // fresh 之后缓存已刷新 ⇒ 后续普通读直接命中，不白打第三次请求
    expect((await readPlanSnapshot(D)).status).toBe('hit');
    expect(calls.filter(function(c) { return c.op === 'select'; })).toHaveLength(2);
  });
});
