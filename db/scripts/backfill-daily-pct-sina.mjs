#!/usr/bin/env node
// backfill-daily-pct-sina.mjs — 「逐日腿」stock_daily_pct 全池补缺（新浪不复权日线 + 前复权因子）
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 为什么需要它（2026-12-19 用户报障）
//   用户原话：「那些缺数据的也排名了，也没有提示说明，这是不正确的，必须是数据完整才进行排名，
//     不然结果会错误，所以你补下数据。或者说数据为什么不全？停牌还是什么原因？什么原因造成的？
//     是不是底层代码问题，是的话要修复。」
//
//   取证（2026-12-19）：
//     · 12-18 池 443 只 / 缺腿 405 只；抽样 4769 个缺腿对里 **4747 个有 bar（真缺数据）**，
//       只有 22 个是无 bar（停牌/未上市）⇒ 不是停牌，是数据没写进来。
//     · `stock_daily_pct` 每日行数：11-27 前稳定 945 行/天，11-30 起断崖 ⇒ 12-18 只剩 86 行
//       （只有云端 heal 写的 `metrics_close` = 当天名单）。
//     · 根因一：本地「每日 08:00 补腿」定时任务被暂停 ⇒ 没人补「全池历史腿」；
//       根因二：云端 heal（range20-precompute?healOnly=1）按设计只补【当天名单】，
//       而 20/30 日补位的候选池是「近 30 个交易日名单并集」⇒ 名单外那几天的腿没人写；
//       根因三：`compound20` 缺腿时静默「往前多取凑满 N 根」⇒ 窗口被拉长、算出错数还照常排名。
//     · 12-18 西安饮食缺 11-30 / 12-01 / 12-02 三根腿 ⇒ 粗筛近似 53.22%（排第 22 被截在 20 外），
//       真值 71.55%（应进 30 日补位前五）。（真值：+2.77% / -0.90% / +9.96%，不是涨停）
//
// 为什么用新浪（2026-12-19 实测三条上游）
//   · 腾讯 web.ifzq.gtimg.cn：HTTP 501（WAF 拦截页，326 字节 HTML）
//   · 东方财富 push2his：大批量后 fetch failed（按 IP 限流）
//   · 新浪 ✅：`getKLineData`（不复权日线，200）+ `qfq.js`（前复权因子，200）
//
// 口径（必须与库内 qt / fuyao_kline / kline 同口径）
//   · 前复权价 = 不复权 close / f，f = 「除权日 <= 当天」的最新因子（qfq.js data 按 d 降序）。
//     同一因子区间内 f 约掉 ⇒ 日涨幅 = 不复权相邻收盘比；跨除权日时自动换算成前复权口径。
//   · 已验证（2026-12-19）：千金药业 2026-06-30 除权日 -0.11%、小方制药 09-01 +10.00%、
//     联合精密 07-03 +9.99%（涨停价 39.40 = 35.82×1.1）—— 新浪值 = 交易所真值；
//     库内旧 `qt` / `kline` 行在这些日子偏高 0.1~0.2pp（已用 --fix-mismatch 修正并备份旧值）。
//   · 停牌日（d > 第一根 bar 且当天无 bar）⇒ 写 `pct='0.00' src='suspension'`
//     （停牌期间价格不变，复利等价 0%；⛔ 不拿 0% 冒充「未知」——只有真停牌才写）。
//   · 上市前（d < 第一根 bar）⇒ 跳过，不写（次新股窗口内本就没有腿）。
//   · 只写缺失的 (date, stock)，已有行一律不覆盖（`--fix-mismatch` 例外：只改与新浪偏差 > 0.05 的行，
//     并把旧值备份到 .tmpdiag/_legs-mismatch-backup.json）。
//
// 用法
//   node db/scripts/backfill-daily-pct-sina.mjs                 # 干跑（只统计，不写库）
//   node db/scripts/backfill-daily-pct-sina.mjs --run           # 真写（默认 from=45 天前, to=昨天）
//   node db/scripts/backfill-daily-pct-sina.mjs --run --from=2026-09-01 --to=2026-12-18
//   node db/scripts/backfill-daily-pct-sina.mjs --run --fix-mismatch   # 顺带修正与新浪偏差 >0.05 的旧行
//   node db/scripts/backfill-daily-pct-sina.mjs --conc=4        # 并发（默认 4）
// ══════════════════════════════════════════════════════════════════════════════════════

import fs from 'node:fs';

const U = process.env.SUPABASE_URL || 'https://tonqfgeyxnnwicjopshn.supabase.co';
const K = process.env.SUPABASE_ANON_KEY
  || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvbnFmZ2V5eG5ud2ljam9wc2huIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NjY3NzEsImV4cCI6MjA5NDI0Mjc3MX0.el-W10JIjr9iQXEKNxV7nLNdhZfOQp6waTY7ZSH27Jg';
const H = { apikey: K, Authorization: 'Bearer ' + K };
const args = process.argv.slice(2);
const RUN = args.includes('--run');
const FIX_MISMATCH = args.includes('--fix-mismatch');
const argOf = (k, d) => { const a = args.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d; };
const bjNow = new Date(Date.now() + 8 * 3600000);
const ymdOf = (dt) => dt.toISOString().slice(0, 10);
const shiftDay = (ymd, n) => { const t = Date.parse(ymd + 'T00:00:00Z') + n * 86400000; return new Date(t).toISOString().slice(0, 10); };
const DEFAULT_TO = shiftDay(ymdOf(bjNow), -1);
const DEFAULT_FROM = shiftDay(DEFAULT_TO, -45);
const FROM = argOf('from', DEFAULT_FROM);
const TO = argOf('to', DEFAULT_TO);
const CONC = Math.max(1, Number(argOf('conc', '4')) || 4);

async function all(q) {
  const out = [];
  for (let off = 0; ; off += 1000) {
    let j = null;
    for (let a = 0; a < 5 && !j; a++) {
      try {
        const r = await fetch(`${U}/rest/v1/${q}${q.includes('?') ? '&' : '?'}limit=1000&offset=${off}`, { headers: H, signal: AbortSignal.timeout(30000) });
        if (!r.ok) throw new Error(r.status + ' ' + (await r.text()).slice(0, 200));
        j = await r.json();
      } catch (e) {
        console.log('all retry', q.slice(0, 30), off, String(e.message || e));
        await new Promise(z => setTimeout(z, 800 * (a + 1)));
      }
    }
    if (!j) throw new Error('all failed ' + q);
    out.push(...j);
    if (j.length < 1000) break;
  }
  return out;
}

async function upsert(rows) {
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    let ok = false;
    for (let a = 0; a < 5 && !ok; a++) {
      try {
        const r = await fetch(`${U}/rest/v1/stock_daily_pct?on_conflict=date,stock`, {
          method: 'POST',
          headers: Object.assign({}, H, { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }),
          body: JSON.stringify(chunk),
          signal: AbortSignal.timeout(30000)
        });
        if (r.ok) ok = true;
        else { console.log('upsert retry', i, r.status, (await r.text()).slice(0, 120)); await new Promise(z => setTimeout(z, 1000 * (a + 1))); }
      } catch (e) {
        console.log('upsert err retry', i, String(e.message || e));
        await new Promise(z => setTimeout(z, 1000 * (a + 1)));
      }
    }
    if (!ok) throw new Error('upsert failed at ' + i);
  }
}

// 1) 真实交易日（周一~周五 且 非 is_holiday）
const ov = await all(`trading_day_overrides?select=date,is_holiday&date=gte.${FROM}&date=lte.${TO}&order=date.asc`);
const holidays = new Set(ov.filter(r => r.is_holiday === true).map(r => r.date));
const dates = [];
for (let t = Date.parse(FROM + 'T00:00:00Z'); t <= Date.parse(TO + 'T00:00:00Z'); t += 86400000) {
  const d = new Date(t).toISOString().slice(0, 10); const w = new Date(t).getUTCDay();
  if (w === 0 || w === 6) continue; if (holidays.has(d)) continue; dates.push(d);
}
// 2) 池 = 区间内 auction_watchlist 并集（= 20/30 日补位的候选池口径）；code 来源 watchlist → stockcodemap
// ⚠️ 分页必须带稳定排序（order）：PostgREST 无 order 时分页顺序不稳定，会跳行/重复
const wl = await all(`auction_watchlist?select=date,stock,code&date=gte.${FROM}&date=lte.${TO}&order=date.asc,stock.asc`);
const pool = Array.from(new Set(wl.map(r => r.stock).filter(Boolean)));
const codeMap = new Map();
wl.forEach(r => { const c = String(r.code || '').replace(/\D/g, ''); if (c.length === 6 && !codeMap.has(r.stock)) codeMap.set(r.stock, c); });
const scm = await all(`stockcodemap?select=stock,code&order=stock.asc`);
scm.forEach(r => { const c = String(r.code || '').replace(/\D/g, ''); if (c.length === 6 && !codeMap.has(r.stock)) codeMap.set(r.stock, c); });
// 3) 现有腿
const legs = await all(`stock_daily_pct?select=date,stock,pct,src&date=gte.${FROM}&date=lte.${TO}&order=date.asc,stock.asc`);
const have = new Map(); legs.forEach(r => { if (!have.has(r.stock)) have.set(r.stock, new Set()); have.get(r.stock).add(r.date); });
const existPct = new Map(); const existRaw = new Map();
legs.forEach(r => {
  existPct.set(r.stock + '\u0001' + r.date, { pct: Number(String(r.pct).replace('%', '').replace('+', '')), src: r.src });
  existRaw.set(r.stock + '\u0001' + r.date, r.pct);
});

const noCode = pool.filter(s => !codeMap.has(s));
console.log('区间 ' + FROM + '~' + TO + ' 交易日=' + dates.length + ' 池=' + pool.length + ' 缺code=' + noCode.length
  + (noCode.length ? (' (' + noCode.slice(0, 10).join(',') + ')') : ''));

function sinaSym(code) {
  if (code[0] === '6') return 'sh' + code;
  if (code[0] === '8' || code[0] === '4' || code.startsWith('920')) return 'bj' + code;
  return 'sz' + code;
}
const UA = { 'User-Agent': 'Mozilla/5.0', Referer: 'https://finance.sina.com.cn/' };
async function kline(code) {
  const sym = sinaSym(code);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r1 = await fetch(`https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${sym}&scale=240&ma=no&datalen=260`, { headers: UA, signal: AbortSignal.timeout(15000) });
      if (!r1.ok) { await new Promise(z => setTimeout(z, 500 * (attempt + 1))); continue; }
      const arr = await r1.json();
      if (!Array.isArray(arr) || !arr.length) return null;
      const bars = arr.map(b => ({ d: b.day, c: +b.close })).filter(b => b.d && isFinite(b.c));
      if (!bars.length) return null;
      // qfq 因子（无除权事件时可能 404 / 空 data）
      let fac = [];
      try {
        const r2 = await fetch(`https://finance.sina.com.cn/realstock/company/${sym}/qfq.js`, { headers: UA, signal: AbortSignal.timeout(10000) });
        if (r2.ok) {
          const t = await r2.text();
          const i = t.indexOf('{'), j = t.lastIndexOf('}');
          if (i >= 0 && j > i) {
            const o = JSON.parse(t.slice(i, j + 1));
            fac = (o.data || []).map(e => ({ d: e.d, f: +e.f })).filter(e => e.d && isFinite(e.f) && e.f > 0).sort((a, b) => b.d.localeCompare(a.d));
          }
        }
      } catch (e) { /* 因子表拿不到 ⇒ 按 f=1（同一区间内等价） */ }
      const fOf = (d) => { for (const e of fac) if (e.d <= d) return e.f; return 1; };
      const m = new Map(); const barDates = [];
      for (let i = 0; i < bars.length; i++) {
        barDates.push(bars[i].d);
        if (i === 0) continue;
        const p = bars[i].c / fOf(bars[i].d), pp = bars[i - 1].c / fOf(bars[i - 1].d);
        if (!isFinite(p) || !isFinite(pp) || pp <= 0) continue;
        m.set(bars[i].d, (p / pp - 1) * 100);
      }
      return { m, firstBar: bars[0].d, lastBar: bars[bars.length - 1].d };
    } catch (e) { await new Promise(z => setTimeout(z, 500 * (attempt + 1))); }
  }
  return null;
}

const rows = []; const backup = [];
let fetched = 0, failed = 0, susp = 0, mismatch = 0, noBarSkip = 0;
const misBySrc = {}; const misByMonth = {};
const list = pool.filter(s => codeMap.has(s));
let idx = 0, done = 0, curStock = '';
const nowIso = new Date().toISOString();
async function worker() {
  while (idx < list.length) {
    const s = list[idx++];
    curStock = s;
    const k = await kline(codeMap.get(s));
    done++;
    if (done % 100 === 0) console.log('  ...' + done + '/' + list.length + ' 已收集 ' + rows.length + ' 行');
    if (!k) { failed++; continue; }
    fetched++;
    const set = have.get(s) || new Set();
    for (const d of dates) {
      if (set.has(d)) {
        const e = existPct.get(s + '\u0001' + d);
        if (e && k.m.has(d) && Math.abs(e.pct - k.m.get(d)) > 0.05) {
          mismatch++;
          misBySrc[e.src] = (misBySrc[e.src] || 0) + 1;
          misByMonth[d.slice(0, 7)] = (misByMonth[d.slice(0, 7)] || 0) + 1;
          backup.push({ date: d, stock: s, pct: existRaw.get(s + '\u0001' + d), src: e.src });
          if (FIX_MISMATCH) {
            const p2 = k.m.get(d);
            rows.push({ date: d, stock: s, pct: (p2 < 0 ? '' : '+') + p2.toFixed(2), src: 'sina', updated_at: nowIso });
          }
        }
        continue;
      }
      if (k.m.has(d)) {
        const p = k.m.get(d);
        rows.push({ date: d, stock: s, pct: (p < 0 ? '' : '+') + p.toFixed(2), src: 'sina', updated_at: nowIso });
      } else if (d > k.firstBar) {
        // 停牌（或长停）：写 0.00 腿（复利等价 0%）
        rows.push({ date: d, stock: s, pct: '0.00', src: 'suspension', updated_at: nowIso });
        susp++;
      } else {
        noBarSkip++;   // 上市前：不写
      }
    }
    await new Promise(z => setTimeout(z, 30));
  }
}
await Promise.all(Array.from({ length: CONC }, () => worker()));
console.log('拉取成功=' + fetched + ' 失败=' + failed + ' 待补行=' + rows.length + '（其中停牌 0.00 行=' + susp + '） 无bar跳过=' + noBarSkip);
console.log('已有行与新浪不一致(>0.05)=' + mismatch + ' 按 src=' + JSON.stringify(misBySrc) + ' 按月份=' + JSON.stringify(misByMonth));
const bySrc = {}; rows.forEach(r => { bySrc[r.src] = (bySrc[r.src] || 0) + 1; });
console.log('待写入按 src:', JSON.stringify(bySrc));
if (!RUN) { console.log('\n（干跑：未写库。加 --run 真写）'); process.exit(0); }
if (FIX_MISMATCH && backup.length) {
  try {
    fs.writeFileSync('.tmpdiag/_legs-mismatch-backup.json', JSON.stringify(backup));
    console.log('已备份旧值 ' + backup.length + ' 条 → .tmpdiag/_legs-mismatch-backup.json');
  } catch (e) { console.log('备份文件写入失败（继续写库）: ' + (e && e.message)); }
}
await upsert(rows);
console.log('\n✅ 已写入 ' + rows.length + ' 行');
