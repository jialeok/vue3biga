#!/usr/bin/env node
// backfill-stock-listing-date.mjs — 回填 / 每日补新 `stock_listing_date`（第四十九条【次新股不选】）
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 为什么要有它：
//   用户 2026-12-24 口径：「题材量比选股侧不应该选入次新股，像12月23日选了埃泰克，这个是次新股，
//   不能选……所有的规则都不要选次新股……因为次新股不稳定，很容易吃大面。」
//   次新口径 = 同花顺「新股与次新股 885598」官方定义：**上市时间小于 365 天**（自然日）。
//   同花顺 fuyao 接口 / 网页 F10 都没有上市日期字段；库里没有任何表有上市日期列
//   ⇒ 用【东财 F10 CompanySurvey/PageAjax 的 LISTING_DATE】落库（实测 20/20 稳定，约 160ms/只）。
//
// 数据流（§6 单一真相）：
//   本脚本 / Actions 写 `stock_listing_date` → 前端启动 `data/stock-listing-date.js` 全量拉入内存
//   → 规则层 `sub-new-ban.js#judgeSubNew` 用 `getListingDate(name)` 同步读（判定 0 请求）。
//
// 候选代码从哪来（⛔ 不许只取当天名单）：
//   ① `stockcodemap`（股票名↔6 位代码，权威映射）；
//   ② `stock_topics` 里带合法 6 位 code 的行（补 stockcodemap 还没收录的票）；
//   ③ `auction_watchlist` 里出现过、但 ①② 都没有代码的股票名 ⇒ 用东财 suggest 接口按名称解析
//      （名称先做 NFKC 归一 + 去空白：`粤电力 A`→`粤电力A`、`粤宏远Ａ`→`粤宏远A`，只认归一后完全相等的命中）。
//   ④ 只补【表里还没有】的 code（`--force` 才重抓已有行）；所以日常跑一趟通常 0~几只新票。
//
// 用法：
//   node db/scripts/backfill-stock-listing-date.mjs             # 干跑：只统计 todo / 样本，不写库
//   node db/scripts/backfill-stock-listing-date.mjs --run       # 真跑：抓 F10 并 upsert
//   node db/scripts/backfill-stock-listing-date.mjs --run --force   # 已有行也重抓（全量刷新）
//   node db/scripts/backfill-stock-listing-date.mjs --run --limit=50  # 只处理前 N 只（调试）
//
// 退出码：0 = ok；1 = 真跑但一只都没成功且确实有 todo（§10 不许假绿）。
// ══════════════════════════════════════════════════════════════════════════════════════

const SB = process.env.SUPABASE_URL || 'https://tonqfgeyxnnwicjopshn.supabase.co';
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY
  || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvbnFmZ2V5eG5ud2ljam9wc2huIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NjY3NzEsImV4cCI6MjA5NDI0Mjc3MX0.el-W10JIjr9iQXEKNxV7nLNdhZfOQp6waTY7ZSH27Jg';

const ARGS = process.argv.slice(2);
const RUN = ARGS.includes('--run');
const FORCE = ARGS.includes('--force');
const argOf = (name) => {
  const hit = ARGS.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.split('=').slice(1).join('=') : '';
};
const LIMIT = Math.max(0, Number(argOf('limit') || 0) || 0);

const CONCURRENCY = 6;          // F10 并发（实测 160~250ms/只，6 并发足够稳）
const FETCH_TIMEOUT_MS = 12000;
const RETRY = 2;
const F10_HOST = 'https://emweb.securities.eastmoney.com';
const SUGGEST_HOST = 'https://searchapi.eastmoney.com';
const SUGGEST_TOKEN = 'D43BF722C8E33BDC906FB84D85E326E8';
const SOURCE = 'eastmoney-f10';

// ── Supabase REST ────────────────────────────────────────────────────────────────
const sbHeaders = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };

async function sbGetPaged(path) {
  const out = [];
  let from = 0;
  const page = 1000;
  for (;;) {
    const r = await fetch(SB + '/rest/v1/' + path + (path.includes('?') ? '&' : '?') +
      'limit=' + page + '&offset=' + from, { headers: sbHeaders });
    if (!r.ok) throw new Error('GET ' + path + ' → HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
    const rows = await r.json();
    if (!Array.isArray(rows) || rows.length === 0) break;
    out.push(...rows);
    if (rows.length < page) break;
    from += page;
  }
  return out;
}

async function sbUpsert(table, onConflict, rows) {
  if (!rows.length) return 0;
  let n = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const r = await fetch(SB + '/rest/v1/' + table + '?on_conflict=' + onConflict, {
      method: 'POST',
      headers: Object.assign({}, sbHeaders, { Prefer: 'resolution=merge-duplicates, return=minimal' }),
      body: JSON.stringify(chunk)
    });
    if (!r.ok) throw new Error('upsert ' + table + ' → HTTP ' + r.status + ' ' + (await r.text()).slice(0, 300));
    n += chunk.length;
  }
  return n;
}

// ── 工具 ────────────────────────────────────────────────────────────────────────
const isCode6 = (c) => /^\d{6}$/.test(String(c || '').trim());
const normName = (s) => {
  let v = String(s == null ? '' : s).trim();
  try { v = v.normalize('NFKC'); } catch (e) { /* ignore */ }
  return v.replace(/\s+/g, '').toUpperCase();
};
// 交易所前缀：沪 6xx/9xx → SH；北 4/8/92 → BJ；其余 0/3 → SZ（与 compute-range30-pct#symOf 同口径）
function marketOf(code) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length !== 6) return '';
  if (/^(6|9)/.test(c)) return 'SH';
  if (/^(4|8|92)/.test(c)) return 'BJ';
  return 'SZ';
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 东财 F10：上市日期 ───────────────────────────────────────────────────────────
async function fetchListingDate(code) {
  const mkt = marketOf(code);
  if (!mkt) return { ok: false, reason: 'bad-code' };
  const url = F10_HOST + '/PC_HSF10/CompanySurvey/PageAjax?code=' + mkt + code;
  let lastErr = '';
  for (let attempt = 0; attempt <= RETRY; attempt++) {
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: F10_HOST + '/' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
      });
      if (!r.ok) { lastErr = 'HTTP ' + r.status; }
      else {
        const j = await r.json();
        const raw = j && Array.isArray(j.fxxg) && j.fxxg[0] ? j.fxxg[0].LISTING_DATE : '';
        const ld = String(raw || '').trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(ld)) return { ok: true, listingDate: ld };
        lastErr = 'no-LISTING_DATE';
      }
    } catch (e) {
      lastErr = (e && e.message) || String(e);
    }
    if (attempt < RETRY) await sleep(400 * (attempt + 1));
  }
  return { ok: false, reason: lastErr || 'fetch-failed' };
}

// ── 东财 suggest：名称 → 6 位代码（只认归一后完全相等的命中）───────────────────────
async function resolveCodeByName(name) {
  const q = normName(name);
  if (!q) return '';
  const url = SUGGEST_HOST + '/api/suggest/get?input=' + encodeURIComponent(q) +
    '&type=14&token=' + SUGGEST_TOKEN + '&count=10';
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.eastmoney.com/' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    if (!r.ok) return '';
    const j = await r.json();
    const d = j && j.QuotationCodeTable && j.QuotationCodeTable.Data;
    if (!Array.isArray(d)) return '';
    for (const x of d) {
      if (!x || !isCode6(x.Code)) continue;
      if (normName(x.Name) !== q) continue;
      const mk = Number(x.MktNum);
      if (mk === 0 || mk === 1 || mk === 2) return String(x.Code).trim();  // 0=深 1=沪 2=北
    }
    return '';
  } catch (e) {
    return '';
  }
}

// ── 并发池 ──────────────────────────────────────────────────────────────────────
async function mapPool(items, fn, concurrency) {
  const out = new Array(items.length);
  let next = 0;
  const workers = new Array(Math.min(concurrency, items.length || 1)).fill(0).map(async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

// ── 主流程 ──────────────────────────────────────────────────────────────────────
async function main() {
  const startedAt = new Date().toISOString();
  const [codemap, topics, existingRows] = await Promise.all([
    sbGetPaged('stockcodemap?select=stock,code'),
    sbGetPaged('stock_topics?select=stock,code'),
    sbGetPaged('stock_listing_date?select=code,stock,listing_date')
  ]);

  /** code → { stock, code, via } */
  const codeMap = new Map();
  const normToCode = new Map();
  const put = (stock, code, via) => {
    const s = String(stock || '').trim();
    const c = String(code || '').trim();
    if (!s || !isCode6(c)) return;
    if (!codeMap.has(c)) codeMap.set(c, { stock: s, code: c, via });
    if (!normToCode.has(normName(s))) normToCode.set(normName(s), c);
  };
  codemap.forEach((r) => r && put(r.stock, r.code, 'codemap'));
  topics.forEach((r) => r && put(r.stock, r.code, 'topics'));

  const existing = new Map();
  existingRows.forEach((r) => { if (r && isCode6(r.code)) existing.set(String(r.code).trim(), r); });

  // ③ 看板名单里出现过、但 ①② 都没代码的股票名 ⇒ 东财 suggest 解析
  let watchNames = [];
  try {
    watchNames = await sbGetPaged('auction_watchlist?select=stock');
  } catch (e) {
    console.error('[warn] 读 auction_watchlist 失败（跳过名称解析）:', e.message);
  }
  const unresolvedNames = new Set();
  watchNames.forEach((r) => {
    const s = String((r && r.stock) || '').trim();
    if (!s) return;
    if (normToCode.has(normName(s))) return;
    unresolvedNames.add(s);
  });
  const resolvedByName = [];
  const unresolvedList = Array.from(unresolvedNames);
  const resolvedCodes = await mapPool(unresolvedList, async (nm) => resolveCodeByName(nm), 4);
  unresolvedList.forEach((nm, i) => {
    const c = resolvedCodes[i];
    if (!c) return;
    if (!codeMap.has(c)) {
      codeMap.set(c, { stock: nm, code: c, via: 'suggest' });
      resolvedByName.push(nm + '=' + c);
    }
    if (!normToCode.has(normName(nm))) normToCode.set(normName(nm), c);
  });

  const todoCodes = [];
  for (const [code, info] of codeMap.entries()) {
    if (!FORCE && existing.has(code)) continue;
    todoCodes.push(info);
  }
  const todo = LIMIT > 0 ? todoCodes.slice(0, LIMIT) : todoCodes;

  const summary = {
    ok: true,
    run: RUN,
    force: FORCE,
    startedAt,
    codemapCodes: codemap.length,
    topicCodes: topics.length,
    existingRows: existing.size,
    watchNames: watchNames.length,
    resolvedByName: resolvedByName.length,
    todo: todo.length,
    fetched: 0,
    failed: 0,
    written: 0,
    failedSamples: []
  };

  if (!RUN) {
    summary.sampleTodo = todo.slice(0, 10).map((x) => x.stock + '=' + x.code);
    summary.resolvedByNameSamples = resolvedByName.slice(0, 10);
    console.log(JSON.stringify(summary));
    return 0;
  }

  const results = await mapPool(todo, async (info) => {
    const r = await fetchListingDate(info.code);
    return { info, r };
  }, CONCURRENCY);

  const now = new Date().toISOString();
  const rows = [];
  const failedSamples = [];
  results.forEach(({ info, r }) => {
    if (r && r.ok) {
      summary.fetched++;
      rows.push({
        code: info.code,
        stock: info.stock,
        listing_date: r.listingDate,
        source: SOURCE,
        updated_at: now
      });
    } else {
      summary.failed++;
      if (failedSamples.length < 15) failedSamples.push(info.stock + '=' + info.code + ':' + ((r && r.reason) || '?'));
    }
  });
  summary.failedSamples = failedSamples;
  if (rows.length) summary.written = await sbUpsert('stock_listing_date', 'code', rows);

  if (summary.todo > 0 && summary.fetched === 0) summary.ok = false;   // §10 不假绿
  summary.finishedAt = new Date().toISOString();
  console.log(JSON.stringify(summary));
  return summary.ok ? 0 : 1;
}

main().then((code) => { process.exitCode = code; }).catch((e) => {
  console.log(JSON.stringify({ ok: false, error: (e && e.stack) || String(e) }));
  process.exitCode = 1;
});
