// range30-leaders.js — 「30日涨幅前五 · 30天补位」的唯一实现（Logic 层，§15 独立业务模块）
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 用户口径（2026-11-18 原话）
// ══════════════════════════════════════════════════════════════════════════════════════
//   「还有要最近多板看板的30日所有的股票，取前五进行补位，标签是30天，这个和20天补的逻辑差不多，
//     你看下怎么实现，可以参考20日补的。」
//
// 【一句话】
//   候选池 = 近 30 个真实交易日里【每一天的早盘竞价正式列表】的并集（= 同花顺「最近多板」883410
//     每天被 worker 拉进来的那批成分股，逐日累积）
//   → 算每只票的 30 日区间涨幅 → 只主板 → 取前五 → 今天列表里没有的，注入独立区块（打「30天」标）。
//
// 【与 range20-leaders.js 的关系：**参考它，但刻意不共用实现**】
//   两者「外表」一样（候选池并集 → 只主板 → 前五 → 注入 + 打标），但三点根本不同：
//     ① 数值算法：30 日 = 期末收盘 / 期初前收盘 − 1 一次性比值（见 range30.js 头注释）；
//        20 日 = 逐日涨幅复利连乘。两条口径混用任何一段代码，日后改其一都会静默改错另一条（§37）。
//     ② 精算通道：30 日走腾讯前复权日线**批量**（`fetchQtDailyBars`，一次一只但并发 4、免费、
//        0 猫抓额度）；20 日走同花顺 K 线 + 库内逐日腿两段式。
//     ③ 结果表：30 日落 `stock_range30_pct`（只 close 口径）；20 日落 `stock_range20_pct`（auc/close 双腿）。
//   ⇒ 共用的只有**纯工具**：交易日窗口、候选池并集、只主板闸门、排名截断、腿表读取（全部是 §6 的
//     「一份实现」而不是「一份业务」）。
//
// 【为什么仍然需要两级筛选（用户要求「高效」）】
//   30 天 × 每天 40~60 只 ≒ 300~500 只去重候选。腾讯是【一只票一个请求】⇒ 全量精算 = 300+ 请求
//   ≈ 1 分钟以上，不可接受。⇒
//     ① 粗筛（0 网络请求）：用 `stock_daily_pct` 逐日腿原料做 30 根复利近似 → 只主板 → 取前 20；
//        该表本来就是回填脚本按同花顺日线灌好的（与 20 日同源），精度足够「挑出可能最强的一批」。
//     ② 精算（≤20 请求，约 3~8 秒）：只对这 20 只跑 `ensureRange30`（与 toggle 共用同一个算子、
//        同一张结果表 §6）→ 用真值重排 → 取前五。
//   ★ 粗筛门槛 `>= 3 根腿`：少于 3 根的是次新股 / 长期停牌，30 日窗口根本算不出来（§10 不补 0）。
//   ★ 粗筛留 20 而不是 5：复利近似与比值真值会有出入，留 4 倍余量吸收误差。
//
// ★★ [RANGE30-TWO-STAGE 2026-12-19 用户口径] 两级筛选是【唯一路径】，⛔ 不再有「云端表直出」捷径。
//   12-18 用户对账（30日涨幅竞价口径）：第五名 = 二六三（屏幕第 4 行 = 常山北明 · 30天补位）。
//   常山北明之所以进前五，正是因为粗筛（`stock_daily_pct` 复利近似）取前 20 后再用权威值重排：
//   西安饮食 在原料表里缺 11-30/12-01/12-02 三根涨停腿 ⇒ 近似 53.22%（真值 71.55%）⇒ 排第 22 被截在 20 之外。
//   ⛔ 之前同时存在「阶段⓪ 云端表直出 fastTop」与「粗筛路径」两份口径：首帧先发一份、随后被另一份覆盖
//     ⇒ 30 天补位成员/名次在加载过程中漂移（云端覆盖完整时还会直接跳过粗筛，永远给出另一份前五）。
//   ⇒ 现在只有一条路径：粗筛前 20 → 权威值重排前五（口径唯一实现 board-rank-table#selectRange30LeadersByCoarse）。
//   ⚠️ 精算（ensureRange30）降级为「进选行在云端表里缺值时才跑」的补齐步骤（§32 不做无效请求）。
//
// 【额度红线（用户反复强调）】
//   ⛔ 零猫抓额度：只用库内表（Supabase）+ 腾讯日线（免费）。本模块不 import 任何猫抓通道。
//
// 【红线】
//   §10 名册 `null`（还没有结论）与 `[]`（确实没有可补的）语义不同，⛔ 不许用 `|| []` 抹平。
//   §10 算不出 ⇒ 该票不参与排名（⛔ 绝不补 0）；候选池为空（索引未就绪）⇒ **不发布空结论**。
//   §11 与「30日涨幅 toggle」无关：进看板就跑（用户「每天都要检索」），但结果只进独立区块。
//   §19 发布整块替换（date + list + version 一起换），读取方拿到稳定引用。
//   §32 单飞 + 按日期会话缓存；池变大（索引逐步加载）⇒ 作废缓存重算，否则残缺池的结论会被永久缓存。

import { ref } from 'vue';
import { _dbgLog } from '../../data/debug-log.js';
import { readDailyPctRowsFor } from '../../data/stock-daily-pct.js';
import { readRange30Rows } from '../../data/stock-range30-cache.js';
import { _getAuctionFormalRowsForDate, _isAuctionWatchlistIndexReady } from '../../data/watchlist-and-metrics.js';
// ★ [POOL-WINDOW-LOAD 2026-11-30] 候选池窗口的按日补拉入口（与 20日补位共用同一份实现，§6）
import { ensureAuctionDatesLoaded } from './auction-pull-window.js';
import { isTradingDay } from '../date/trading-day-helpers.js';
import { _getLocalTodayStr } from '../tagTitles/rules.js';
// ── 复用 range20-leaders 的**纯工具**（见文件头「刻意不共用实现」的说明：共用的不是业务口径）
import {
  unionPoolFromDates,
  codeOfRow
} from './range20-leaders.js';
import {
  getRange20WindowDates,
  legs20FromDaily,
  compound20
} from './range20.js';
// ── 30 日自己的算法与结果表
import {
  RANGE30_WINDOW_DAYS,
  RANGE30_MIN_LEGS,
  buildRange30Window,
  ensureRange30,
  getRange30Pct
} from './range30.js';
// [BOARD-RANK-TABLE 2026-12-19] 30日补位名册的唯一纯函数实现（§6）：
//   权威值排序 / 只主板 / 腿数门槛 / 同值定序 全部收归 board-rank-table.js，
//   本模块只负责「取池 + 取数 + 发布」，⛔ 不再自己写一份 rankLeaders 口径。
import { selectRange30Leaders, selectRange30LeadersByCoarse, hasRankValue, isMainForSelection } from './board-rank-table.js';

/** 补位只数（用户：「取前五进行补位」） */
export const RANGE30_LEADER_TOP_N = 5;
/** 粗筛进入精算的只数（留 4 倍余量吸收复利近似误差，把请求数从 300+ 压到 20） */
export const RANGE30_LEADER_PRESELECT = 20;
/**
 * 粗筛门槛：窗口内至少这么多根逐日腿才有资格参与近似排名。
 * ⚠️ 只有 1~2 根腿的票压根算不出 30 日涨幅（多半是次新股），放进精算纯属白烧请求。
 */
export const RANGE30_LEADER_COARSE_MIN_LEGS = 3;
/**
 * ★★ [RANGE30-RATIO 2026-12-19] 云端宽池 `stock_range30_pct` 至少覆盖候选池的这么多比例，
 * 才认「云端股价比值」为主路径；否则回落逐日腿粗筛兜底（§10 覆盖不足 ≠ 全池没有值）。
 * 实测：正常交易日 700 行 / 候选池 ≈700 只 ⇒ 覆盖 ≈100%；漏天（12-14 只 98 行）⇒ ≈14% ⇒ 走兜底。
 * ★ [2026-12-19 收紧 0.5 → 0.98] 老日期（如 11-10 云端 397 / 候选池 452 = 88%）覆盖不全时，
 *   用云端直排会漏掉「池里有、表里没有」的那 55 只（现算上限 20 只兜不住）⇒ 结果可能和用户
 *   之前核对过的口径不一致。⇒ 只有「几乎全覆盖」才走云端直排，否则回退到已验证的逐日腿
 *   完整口径（窗口内缺任何一根腿的票直接不参与排名）。
 */
export const RANGE30_CLOUD_MIN_COVER = 0.98;

// ===== 状态（模块级 ref，与 range20-leaders / range30 同款范式，§7 不进 Pinia）=====
const _state = ref({ date: '', list: [], ready: false, version: 0 });
/** 内容签名：内容没变就不重复发布（否则每次 bump version 都把整个看板重排一次，§17） */
const _sig = new Map();
/** 单飞：date -> Promise（切日期/重复触发都不并发跑两遍，§32） */
const _inflight = new Map();
/** date -> list（切日期回来直接复原，不再请求，§24） */
const _cache = new Map();
/** date -> 候选池大小（池来自异步分批加载的索引 ⇒ 池变大必须重算） */
const _poolSig = new Map();
/** date 集合：该日结论已发布过（含「算出来 0 只」）—— §10「能不能」与「有没有」是两件事 */
const _verdictDates = new Set();

/** 清空会话缓存（仅供测试 / 换数据源时调用） */
export function clearRange30Leaders() {
  _sig.clear();
  _inflight.clear();
  _cache.clear();
  _poolSig.clear();
  _verdictDates.clear();
  _state.value = { date: '', list: [], ready: false, version: _state.value.version + 1 };
}

/**
 * 读某日的「30日涨幅前五补位」名册。
 *
 * @param {string} date 展示日
 * @returns {Array<{stock:string, code:string, pct:number, days:number}>|null}
 *          null = 该日【还没有结论】（§10：能不能 ≠ 有没有，⛔ 不要拿空数组冒充）
 */
export function getRange30Leaders(date) {
  const d = String(date || '').trim();
  if (!d) return null;
  const cached = _cache.get(d);
  if (Array.isArray(cached)) return cached;
  const s = _state.value;
  if (s.date === d && s.ready) return s.list;
  if (!_verdictDates.has(d)) return null;
  return [];
}

/** 该日【结论到了没有】（true 只表示「来了」，可能是 0 只 —— §10） */
export function hasRange30LeadersVerdict(date) {
  const d = String(date || '').trim();
  return !!d && (_verdictDates.has(d) || (_state.value.date === d && _state.value.ready));
}

/** 增量渲染指纹令牌（异步到货必须让行缓存/视图失效，否则区块不出现或停在上一版） */
export function getRange30LeadersFingerprintToken() {
  const s = _state.value;
  return s.date + '|v' + s.version + '|n' + s.list.length + '|r' + (s.ready ? 1 : 0);
}

/** 发布（内容签名相同 ⇒ 不发布、不 bump version；空结论不进 `_cache`） */
function _publish(date, list) {
  if (date) _verdictDates.add(date);
  const sig = _sigOf(list);
  const prev = _sig.get(date);
  const sameDate = (_state.value.date === date);
  const changed = (prev !== sig);
  if (!changed && sameDate) return _state.value.list;
  _sig.set(date, sig);
  const copy = (list || []).slice();
  // 🔴 空结果【不进】会话缓存（与 range20-leaders#_publish 同一条教训）：
  //   索引未就绪时算出的「0 只」若被缓存，此后每次调用都会早退返回它 ⇒ 整个会话再也补不出票。
  if (copy.length > 0) _cache.set(date, copy);
  _state.value = {
    date: date,
    list: copy,
    ready: true,
    version: changed ? _state.value.version + 1 : _state.value.version
  };
  return copy;
}

function _sigOf(list) {
  if (!list || list.length === 0) return '0';
  return list.length + '|' + list.map(function(r) {
    return r.stock + ':' + (Number(r.pct) || 0).toFixed(4) + ':' + (r.days || 0);
  }).join(',');
}

/** 日期闸门（未来日 / 非交易日 ⇒ 不产出数据） */
function _notTradable(date) {
  const today = _getLocalTodayStr();
  if (today && date > today) return true;
  try {
    return !isTradingDay(date);
  } catch (e) {
    _dbgLog('[RANGE30-TOP5] 交易日历读取失败（放行）: ' + ((e && e.message) || e));
    return false;
  }
}

/** 某日的正式列表建索引（日期 -> 股票名 -> 行）—— 候选池的唯一来源（§6） */
function _formalRowsByDate(dates) {
  const out = new Map();
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i];
    const m = new Map();
    let rows = [];
    try {
      rows = _getAuctionFormalRowsForDate(d) || [];
    } catch (e) {
      _dbgLog('[RANGE30-TOP5] ' + d + ' 正式列表读取失败（按空处理，不影响其它日期）: ' + ((e && e.message) || e));
      rows = [];
    }
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k];
      if (!r || !r.stock) continue;
      const n = String(r.stock).trim();
      if (n && !m.has(n)) m.set(n, r);
    }
    out.set(d, m);
  }
  return out;
}

/**
 * 确保某日的「30日涨幅前五（30天补位）」已就绪（幂等 / 单飞 / 会话缓存）。
 *
 * @param {string} date 展示日 T
 * @param {{force?:boolean}} [opts] force = 用户手动重试（清掉会话缓存重跑）
 * @returns {Promise<Array<{stock:string, code:string, pct:number, days:number}>>}
 */
export async function ensureRange30Leaders(date, opts) {
  const d = String(date || '').trim();
  if (!d) return [];
  if (_notTradable(d)) {
    _publish(d, []);
    return _state.value.list;
  }
  // 窗口：升序 [T-29 ... T]（真实交易日）；探测范围延长到 60 个槽位，
  //   让停牌 / 缺腿的票能往前多回溯几根（与 range20-leaders 的 RANGE20_PROBE_DAYS 同款理由）。
  const probeDates = getRange20WindowDates(d, 60);
  if (probeDates.length === 0) {
    _dbgLog('[RANGE30-TOP5] ' + d + ' 交易日历为空，本次不产出');
    return _state.value.list;
  }
  const win = buildRange30Window(d, RANGE30_WINDOW_DAYS);
  if (!win) {
    _dbgLog('[RANGE30-TOP5] ' + d + ' 窗口构造失败（日历不足），本次不产出');
    return _state.value.list;
  }
  // ★★ [POOL-RANGE 2026-11-18 用户口径] 候选【范围】= 近 30 个交易日名单并集，与「30天」标签一致。
  //   用户原话：「有30天补的标签是三十个交易日内的股票吧？不是像20日补的，范围只有20个交易日，这个你要区分？」
  //   🔴 之前把「探测期」（上面那 60 个槽位）直接当候选范围用了 —— 那是【取腿的回溯深度】
  //   （假期 / 停牌票要多往前够几天才凑得满 30 根腿），不是业务范围。后果：一只 50 个交易日
  //   没进过名单的票照样能被选成「30天补」，与标签说的「近 30 个交易日」不符。
  //   实测（11-18）：近 30 个交易日并集 286 只、近 60 个 479 只 ⇒ 旧口径多出 193 只候选。
  //   ⇒ 候选范围直接取**涨幅窗口那 30 个交易日**（`win.dates`，同一份日历、同一个窗口，§6 不分叉）；
  //     `probeDates`（60）保留给取腿 / 粗筛用。
  const poolDates = win.dates;

  // ★★ [POOL-WINDOW-LOAD 2026-11-30] 与 range20-leaders 同一根因、同一修法：
  //   候选池只从内存读（`_getAuctionFormalRowsForDate`），而首屏只拉近 30 个自然日 +
  //   一次更早历史；复盘窗口外历史日时，这 30 个交易日的名单从来没被拉过 ⇒ pool 恒为空
  //   ⇒ 「30天补位」整块不产出。⇒ 建池前把不在内存的窗口日期按需补拉（幂等 / 单飞 / 每日期只试一次）。
  const _needLoad = poolDates.filter(function(d) { return !_isAuctionWatchlistIndexReady(d); });
  if (_needLoad.length > 0) {
    try {
      await ensureAuctionDatesLoaded(_needLoad, { label: '[RANGE30-TOP5] ' + d });
    } catch (e) {
      _dbgLog('[RANGE30-TOP5] ' + d + ' 窗口名单补拉异常（按现有内存继续，§10 不伪造成空池）: ' + (e && e.message || e));
    }
  }

  const rowsByDate = _formalRowsByDate(poolDates);
  const pool = unionPoolFromDates(rowsByDate);
  const poolSig = pool.length;

  // 🔴 [RANGE30-POOLGROW] 候选池来自异步分批加载的索引 ⇒ 池变大必须作废缓存重算，
  //   否则第一次那份「只含今天几十行」的残缺池结论会被永久缓存（range20 在 2026-10-20 踩过）。
  const prevPoolSig = _poolSig.get(d);
  if (_cache.has(d) && prevPoolSig !== undefined && poolSig > prevPoolSig) {
    _cache.delete(d);
    _sig.delete(d);
    _dbgLog('[RANGE30-TOP5-POOLGROW] ' + d + ' 候选池 ' + prevPoolSig + ' → ' + poolSig + '：作废缓存重算');
  }
  const force = !!(opts && opts.force);
  if (_cache.has(d) && !force) {
    if (_state.value.date !== d) _publish(d, _cache.get(d));
    return _state.value.list;
  }
  const fly = _inflight.get(d);
  if (fly) return fly;

  const p = (async function() {
    if (pool.length === 0) {
      // §10：索引未就绪 ≠ 没有股票 ⇒ ⛔ 不发布空结论（发布一次就会把「0 只」钉在屏幕上）
      _dbgLog('[RANGE30-TOP5] ' + d + ' 候选池为空（正式列表索引可能未就绪），本次不产出');
      return _state.value.list;
    }

    // ══════════════════════════════════════════════════════════════════════════════
    // ★★ [RANGE30-RATIO 2026-12-19 用户口径] 主路径 = 云端「股价比值」直接排名。
    //   用户原话：「你说的那个西安缺腿情况，能不能算出来，而不是拉所有拉出来（好像他们之前用
    //     股价算的）」「30 日补位按 A（粗筛改用云端股价比值 + 缺值才现算）改吗？……都要的，
    //     放在云端自动检测，自动运行补就可以了」。
    //   · 30 日涨幅的真相源是云端 `stock_range30_pct`（range30-precompute 09:05/09:20/16:40
    //     用同花顺前复权收盘价算的「期末收盘 / 期初前收盘 − 1」，**不读逐日腿**），宽池
    //     ≈700 只（当天名单 ∪ 近 40 交易日名单）已经覆盖 30 天补位候选池（近 30 交易日并集）。
    //   · 它与「30日涨幅 toggle」显示的是同一张表、同一份值（§6 同源）⇒ 名次与屏幕数值不会漂移。
    //   · 缺腿票（12-18 西安饮食缺 11-30/12-01/12-02 三根涨停腿）在这里天然不受影响。
    //   · 云端偶尔缺行（限流 / 漏天）⇒ 只对缺值的票现算（ensureRange30，有界 ≤ 20 只）。
    //   · 云端表读失败 / 覆盖不足一半 ⇒ 回落原「逐日腿粗筛 → 权威值重排」兜底（§11 加法不破坏）。
    //   ⛔ 不再有第二条并行发布路径：要么走本路径、要么走兜底，二选一，不会先后发两份前五。
    // ══════════════════════════════════════════════════════════════════════════════
    const poolCode = new Map();
    pool.forEach(function(t) { if (t && t.stock && t.code) poolCode.set(t.stock, t.code); });
    let cloudMap = null;
    try {
      cloudMap = await readRange30Rows(d);
    } catch (e) {
      cloudMap = null;
    }
    const cloudInPool = new Map();
    if (cloudMap && typeof cloudMap.get === 'function') {
      pool.forEach(function(t) {
        const nm = String((t && t.stock) || '').trim();
        if (!nm) return;
        const v = cloudMap.get(nm);
        if (v && hasRankValue(v.pct)) cloudInPool.set(nm, { pct: Number(v.pct), days: Number(v.days) || 0 });
      });
    }
    const cloudUsable = pool.length > 0
      && cloudInPool.size >= Math.max(1, Math.ceil(pool.length * RANGE30_CLOUD_MIN_COVER));
    if (cloudUsable) {
      // 缺值票现算：只主板（与名册同一条判据 isMainForSelection）+ 有 6 位代码；有界 ≤ 20 只
      const missing = [];
      pool.forEach(function(t) {
        const nm = String((t && t.stock) || '').trim();
        if (!nm || cloudInPool.has(nm)) return;
        const code = poolCode.get(nm) || codeOfRow(t);
        if (!isMainForSelection(code)) return;
        missing.push({ stock: nm, code: code });
      });
      if (missing.length > 0) {
        const take = missing.slice(0, RANGE30_LEADER_PRESELECT);
        try {
          await ensureRange30(d, take, { force: force });
        } catch (e) {
          _dbgLog('[RANGE30-TOP5-RATIO] ' + d + ' 缺值现算失败（按现有云端值排名）: ' + ((e && e.message) || e));
        }
        let live = null;
        try { live = getRange30Pct(d); } catch (e) { live = null; }
        if (live && typeof live.get === 'function') {
          take.forEach(function(t) {
            const v = live.get(t.stock);
            if (v && hasRankValue(v.pct)) cloudInPool.set(t.stock, { pct: Number(v.pct), days: Number(v.days) || 0 });
          });
        }
      }
      const top = selectRange30Leaders({
        pool: pool,
        closeMap: cloudInPool,
        minDays: RANGE30_MIN_LEGS,
        limit: RANGE30_LEADER_TOP_N
      });
      _dbgLog('[RANGE30-TOP5-RATIO] ' + d + ' 云端股价比值 覆盖=' + cloudInPool.size + '/' + pool.length
        + ' 缺值现算=' + missing.length + ' 前五=' + top.map(function(t) {
          return t.stock + ' ' + Number(t.pct).toFixed(2) + '%/' + t.days + 'd';
        }).join(' , '));
      if (top.length > 0) _publish(d, top);
      _poolSig.set(d, poolSig);
      return _state.value.list;
    }
    _dbgLog('[RANGE30-TOP5-RATIO] ' + d + ' 云端表覆盖不足（' + cloudInPool.size + '/' + pool.length
      + '）⇒ 回落逐日腿粗筛兜底');

    // ══════════════════════════════════════════════════════════════════════════════
    // 兜底路径（云端表不可用时才走）：逐日腿粗筛 → 权威值重排（两级筛选）。
    //   ⚠️ 2026-12-19 之前这是唯一路径；现在降级为兜底（§11 加法不破坏）。
    //   ⛔ 已删除原「阶段⓪ 云端表直出 fastTop」：它与粗筛路径会给出两份不同的前五 ⇒ 屏幕漂移。
    // ══════════════════════════════════════════════════════════════════════════════

    // ── 兜底·阶段① 粗筛（0 网络请求：只读逐日腿原料表）──────────────────────────
    const poolNames = pool.map(function(t) { return t.stock; });
    let dailyMap = null;
    try {
      dailyMap = await readDailyPctRowsFor(poolNames, probeDates[0], d);
    } catch (e) {
      dailyMap = null;
    }
    if (!dailyMap) {
      // 原料表不可用（未建 / 读失败）⇒ 无法粗筛，⛔ 不能拿「全池 300 只」去烧腾讯请求（§32）
      _dbgLog('[RANGE30-TOP5] ' + d + ' 逐日腿原料表不可用 ⇒ 本次不产出（不拿全池硬算，避免无界请求）');
      return _state.value.list;
    }
    const dailyLegs = legs20FromDaily(pool, probeDates, dailyMap);
    // ★★ [RANK-COMPLETE 2026-12-19 用户口径] 数据完整才排名：
    //   `probeDates` 最后一位是展示日 T（T 腿不在原料表里 —— 9:25 时还没有），
    //   粗筛窗口固定取「T 之前那 30 个交易日」= coarseWin，并要求窗口内**每一天都有腿**；
    //   缺腿的票（原料表缺口 / 次新股 / 长期停牌）直接不参与粗筛排名。
    //   ⛔ 不再用 compound20 默认的「往前多取凑满 30 根」把窗口拉长：12-18 西安饮食缺
    //     11-30 / 12-01 / 12-02 三根腿，旧行为往前拉成 53.22% 排第 22 ⇒ 被截在 20 之外，
    //     真值 71.55%（应进前五）；且缺腿票被静默排名、没有任何提示（用户 2026-12-19 报障）。
    const coarseWin = probeDates.slice(0, -1).slice(-RANGE30_WINDOW_DAYS);
    const coarseAllRaw = compound20(dailyLegs, coarseWin, { windowDays: RANGE30_WINDOW_DAYS, requireFullWindow: true });
    // 🔴 [RANGE30-COARSE-CODE] `compound20` 只产 {stock,pct,days}，**不含 code**；
    //   而「只主板」闸门靠 code 判 ⇒ 不回填会把 300 只候选一刀切光（range20 在 2026-10-20 踩过，
    //   表现成「区块整块消失」而日志里 daysMax 却正常）。code 来自候选池行（同一套解析，§6）。
    const coarseAll = coarseAllRaw.map(function(r) {
      return { stock: r.stock, code: poolCode.get(r.stock) || codeOfRow({ stock: r.stock }), pct: r.pct, days: r.days };
    });
    const coarseMap = new Map();
    coarseAll.forEach(function(r) { coarseMap.set(r.stock, { pct: r.pct, days: r.days }); });
    // 粗筛前 20（只主板 + ≥3 根腿）—— 与最终名册同一条主板判据（selectRange30Leaders 单一实现）
    const coarseTop = selectRange30Leaders({
      pool: coarseAll,
      closeMap: coarseMap,
      minDays: RANGE30_LEADER_COARSE_MIN_LEGS,
      limit: RANGE30_LEADER_PRESELECT
    });
    _dbgLog('[RANGE30-TOP5] ' + d + ' 候选池=' + pool.length + ' 有腿=' + coarseAll.length
      + ' 进精算=' + coarseTop.length + '（只主板）');
    if (coarseTop.length === 0) {
      _publish(d, []);
      _poolSig.set(d, poolSig);
      return _state.value.list;
    }

    // ── 兜底·阶段② 权威值重排（云端结果表；缺值如实回落粗筛近似 §10）──────────────
    //    ⚠️ cloudMap 已在主路径入口读过一次（同一次 readRange30Rows），⛔ 不再重复请求。
    const top = selectRange30LeadersByCoarse({
      pool: coarseTop,
      coarseMap: coarseMap,
      closeMap: cloudMap,
      preselect: RANGE30_LEADER_PRESELECT,
      coarseMinDays: RANGE30_LEADER_COARSE_MIN_LEGS,
      minDays: RANGE30_MIN_LEGS,
      limit: RANGE30_LEADER_TOP_N
    });
    _dbgLog('[RANGE30-TOP5-PUB] ' + d + ' 云端表=' + (cloudMap ? cloudMap.size : 0)
      + ' 前五=' + top.map(function(t) {
        return t.stock + ' ' + Number(t.pct).toFixed(2) + '%/' + t.days + 'd';
      }).join(' , '));
    if (top.length > 0) _publish(d, top);

    // ── 阶段③ 精算补齐（仅当进选行在云端表里缺值时才跑：与 toggle 同一算子、同一张结果表 §6）──
    let missingTop = 0;
    coarseTop.forEach(function(t) {
      const v = cloudMap && typeof cloudMap.get === 'function' ? cloudMap.get(t.stock) : null;
      if (!v || !hasRankValue(v.pct)) missingTop++;
    });
    if (missingTop > 0) {
      try {
        await ensureRange30(d, coarseTop, { force: force });
      } catch (e) {
        _dbgLog('[RANGE30-TOP5] ' + d + ' 精算失败，沿用云端/粗筛排名: ' + ((e && e.message) || e));
      }
      let truth = null;
      try { truth = getRange30Pct(d); } catch (e) { truth = null; }
      const top2 = selectRange30LeadersByCoarse({
        pool: coarseTop,
        coarseMap: coarseMap,
        closeMap: truth,
        preselect: RANGE30_LEADER_PRESELECT,
        coarseMinDays: RANGE30_LEADER_COARSE_MIN_LEGS,
        minDays: RANGE30_MIN_LEGS,
        limit: RANGE30_LEADER_TOP_N
      });
      if (top2.length > 0) {
        _dbgLog('[RANGE30-TOP5-PUB] ' + d + ' 精算后前五=' + top2.map(function(t) {
          return t.stock + ' ' + Number(t.pct).toFixed(2) + '%/' + t.days + 'd';
        }).join(' , '));
        _publish(d, top2);
      }
    }
    _poolSig.set(d, poolSig);
    return _state.value.list;
  })().finally(function() {
    if (_inflight.get(d) === p) _inflight.delete(d);
  });
  _inflight.set(d, p);
  return p;
}

/** 诊断出口（只读，不产生任何副作用；供排查「区块为什么不出现」） */
export function inspectRange30LeadersState(date) {
  const d = String(date || '').trim();
  const s = _state.value;
  return {
    stateDate: s.date,
    ready: s.ready,
    version: s.version,
    listLen: s.list.length,
    verdictForDate: !!d && (_verdictDates.has(d) || (s.date === d && s.ready)),
    cachedDates: Array.from(_cache.keys()),
    inflight: Array.from(_inflight.keys()),
    indexReadyDays: getRange20WindowDates(d, 60).reduce(function(a, x) {
      return a + (_isAuctionWatchlistIndexReady(x) ? 1 : 0);
    }, 0)
  };
}
