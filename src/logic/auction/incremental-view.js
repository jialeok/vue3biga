// src/logic/auction/incremental-view.js
// A3-01（§17/§23/§29 增量更新）：单格编辑后只重新派生“变化的行”，未变化的行复用缓存的派生对象，
// 配合 AuctionBoard 模板的 v-memo，避免整表 DOM 重渲染与下游（obsItems/regularItems/filteredItems）无谓抖动。
//
// 正确性保证（fail-soft、绝不产生陈旧数据）：
//   派生对象的所有“行内输入”进入 rowSig；所有“全局输入”（高光集合 / 标签集合 / 日期 / 排序状态）进入 globalFingerprint。
//   - 任一全局集合变化 → globalFingerprint 改变 → 整缓存清空 → 所有行都重新派生（新鲜）。
//   - 仅某行“行内输入”变化 → 仅该行 rowSig 失配 → 仅该行重新派生；其余行复用缓存对象（输入完全相同，结果必然一致）。
//   任何失配都回退到 computeAuctionViewData 的新鲜结果，不存在“看起来更新了实际没更新”的风险。

import { computeAuctionViewData } from './view-helpers.js';
// [TWO-MODES 2026-10-02] 题材排序口径（题材 toggle = 平均竞价量比 / 一字 toggle = 竞价一字数量）
// 决定题材组的组间顺序 ⇒ 必须进指纹（全局 + 行级），否则切 toggle 时增量缓存会复用旧排序。
import { TOPIC_ORDER_VOL_RATIO, TOPIC_ORDER_YIZI } from './topic-sort.js';
import { getPreviousTradingDay } from '../date/trading-day-helpers.js';
import { getGroupData } from '../app-core-api.js';
import {
  getHighRatioStocksForDate,
  getJingYestHighlightSetForDate,
  getParallelStocksForDate
} from './sort-rules.js';
import { deriveAuctionTagState } from '../tagTitles/rules.js';
// [RANGE20 2026-10-19] 「20日涨幅」是【异步现算】的全局输入（range20.js 阶段①库内腿 / 阶段②
// 同花顺补缺，两次发布）。不进全局指纹 ⇒ 数据到货后行缓存不失效 ⇒ 行上数值与整表顺序都陈旧
// （与 dragon= / suspend= 同款问题）。
import { getRange20FingerprintToken } from './range20.js';
// ★ [RANGE30 2026-11-18] 「30日涨幅」同款异步输入（range30.js 读结果表 → 缺的拉腾讯日线现算）。
//   不进全局指纹 ⇒ 到货后行缓存不失效 ⇒ 行上数值与整表顺序停在「还没算完」那一帧。
import { getRange30FingerprintToken } from './range30.js';
// [RANGE20-TOP5 2026-10-19] 「20日涨幅前五补位」的结果签名（恒参与全局指纹，见下方 r20top5= 的说明）。
import { getRange20LeadersFingerprintToken } from './range20-leaders.js';
// ★ [RANGE30 2026-11-18] 「30日涨幅前五 · 30天补位」的结果签名（恒参与全局指纹，见下方 r30top5=）。
import { getRange30LeadersFingerprintToken } from './range30-leaders.js';
// [PRESENCE 2026-10-23] 「涨幅前十 · 在列次数」预计算表的加载版本（受两个涨幅 toggle 门控）。
import { getPresenceFingerprintToken } from '../../data/auction-presence.js';
import { getPrevRankFingerprintToken, resolveTodayLeg } from './prev-rank-table.js';
// ★★ [AUCTION-LEG-TOGGLE 2026-10-25 用户口径] 「竞价口径」那两张 Map 是【异步】到货的全局输入：
//   不进指纹 ⇒ 数据到达后行缓存不失效 ⇒ 行上数值与整表顺序停在「还没到货」那一帧
//   （与 dragon= / range20= 同款问题）。
import { getAuctionLegRangesFingerprintToken } from './auction-leg-ranges.js';
import { resolveRange30Leg } from './range30-auction-leg.js';
import { useAuctionTagStore } from '../../stores/auctionTagStore.js';
// [DRAGON 2026-09-09] 龙头徽章依赖异步加载的 10 日区间涨幅，必须进全局指纹，
// 否则数据到达后行缓存不失效 → 徽章不显示（或陈旧）。
import { getDragonFingerprintToken } from './dragon-rank.js';
// [DRAGON-GROUP 2026-09-14] 龙头组名册同样异步加载：它决定「龙头组区块/组内『龙』标记」，且会
// 改变行的分组归属（龙头从观察组/常规组抽到龙头组）。名册到货/切换日期必须让行缓存整体失效，
// 否则增量缓存会复用旧行对象 → 龙头区块与「龙」标记陈旧（或该出现时没出现）。
import { getDragonGroupFingerprintToken } from './dragon-group.js';
// [SUSPEND 2026-10-13] 当日停牌集合同样是【异步加载】的全局输入：它决定行上「停牌」小标。
// 不进全局指纹 ⇒ 停牌结果到达后行缓存不失效 ⇒ 小标永远不出现（与 dragon= 同款问题）。
import { getSuspendFingerprintToken } from './suspend.js';
// [TOPIC-STATS 2026-09-10] 题材块统计条签名（挂在组内首行上，需单独进 rowSig）
import { topicStatsSignature } from './topic-stats.js';

const rowCache = new Map(); // key: `${dataSource}|${index}` -> { sig, item }
let lastGlobalFingerprint = '';

function setToSortedStr(set) {
  if (!set) return '';
  const arr = [];
  set.forEach((v) => arr.push(v));
  return arr.sort().join(',');
}
// [RANGE20 2026-10-19] ⛔ 原 volGrabMapToStr（量比抢筹集合 → 指纹串）已删除：
//   它唯一的使用者是「量比抢筹」的全局指纹，随该功能下线一并消失（§16 不留死代码）。

function computeGlobalFingerprint(dataSource, date, sortState) {
  let high = '';
  let jing = '';
  let par = '';
  let confirmed = '';
  try { high = setToSortedStr(getHighRatioStocksForDate(date, dataSource).stockNames); } catch (e) { high = ''; }
  try { jing = setToSortedStr(getJingYestHighlightSetForDate(date, dataSource)); } catch (e) { jing = ''; }
  try { par = setToSortedStr(getParallelStocksForDate(date, dataSource)); } catch (e) { par = ''; }
  // [RANGE-PCT 2026-10-14] ⛔ 原 `three = mapToStr(getThreeDayJingDieSet(...))` 已删除：
  //   「三天竞跌」功能整体下线（开关位改为「十日涨幅」）。这段原先【每次视图重算】都要为全部股票
  //   往回扫 5 个交易日算「竞价量连续递减天数」—— 是切换 toggle / 单格编辑时的一处固定开销。
  //   「十日涨幅」模式的输入（云端 stock_range_pct）已由下面的 `dragon=` 令牌覆盖（同源同一个 Map），
  //   ⇒ 删掉它不会让行缓存陈旧：区间涨幅一到货，dragon= 变化即整体失效重派生。
  try {
    // §6/§8：标签唯一真相 = auctionTagStore（云端），不再直接读 localStorage
    const tags = useAuctionTagStore().tags;
    const sold = [];
    Object.keys(tags).forEach((d) => {
      if (d > date) return;
      const dayTags = tags[d] || {};
      Object.keys(dayTags).forEach((n) => { if (dayTags[n] === 'sell') sold.push(n); });
    });
    confirmed = sold.sort().join(',');
  } catch (e) { confirmed = ''; }

  const s = sortState || {};
  return [
    'date=' + date,
    // ★★ [AUCTION-LEG-TOGGLE 2026-10-25 用户口径] 「竞价口径」开关：它决定十日 / 20日涨幅两列
    //   用哪一份数值（连带整表顺序）⇒ 必须进指纹，否则「打开了却还是原来的排法」。
    'byAuctionLeg=' + (s.byAuctionLeg ? 1 : 0),
    // 竞价口径那两张 Map 的加载版本 —— ⚠️ 【受开关门控】（与下面 range20= 同款理由）：
    //   两个涨幅 toggle 都关着、或者口径开关关着时恒为 'off' ⇒ 后台到货不会让整表白重排一次。
    // ★ [TOPIC-AUCTION-LEG 2026-11-01 用户口径] 门控里补上 `byTopic`：题材模式下竞价口径
    //   直接决定【同题材组内的顺序与龙位徽章】（view-helpers#_buildDragonRankMap 走同一个口径
    //   分支点）⇒ 数据到货必须让行缓存与整表顺序失效，否则「打开了却还是原来的排法」。
    //   ⛔ 只有「题材开着」而不是无条件：题材关着时这份数据没有消费方（§11 默认零行为）。
    'aleg=' + (((s.byAuctionLeg && (s.byRangePct || s.byRangePct20 || s.byRangePct30 || s.byTopic))
      || (s.byRangePct30 && resolveRange30Leg(date, false) === 'auc'))
      ? getAuctionLegRangesFingerprintToken() : 'off'),
    // [RANGE20 2026-10-19] ⛔ 原 `byRatio=`（量比抢筹）已随该 toggle 删除；开关位改成 `byRangePct20=`。
    // [TWO-MODES 2026-10-02] 原 `byParallel=` 已删（平行 toggle → 一字 toggle、平行并入竞/昨）；
    //   改成题材【排序口径】：它决定题材组的组间顺序 ⇒ 必须入签名，否则切「题材 / 一字」时
    //   行缓存会复用旧顺序（用户会看到「打开了却还是原来的排法」）。
    'topicOrderBy=' + (s.topicOrderBy === TOPIC_ORDER_YIZI ? TOPIC_ORDER_YIZI : TOPIC_ORDER_VOL_RATIO),
    'byJingYest=' + (s.byJingYest ? 1 : 0),
    // [RANGE-PCT 2026-10-14] 键名随功能改名（三天竞跌 → 十日涨幅）；它进指纹的理由不变：
    //   排序开关决定整表的行顺序 ⇒ 开关一变必须清空行缓存，否则「打开了却还是原来的排法」。
    'byRangePct=' + (s.byRangePct ? 1 : 0),
    // [RANGE20 2026-10-19] 「20日涨幅」开关：同款理由必须入指纹（决定整表顺序）。
    'byRangePct20=' + (s.byRangePct20 ? 1 : 0),
    // ★ [RANGE30 2026-11-18] 「30日涨幅」开关：与上面两个涨幅开关同款理由必须入指纹（决定整表顺序）。
    'byRangePct30=' + (s.byRangePct30 ? 1 : 0),
    'byTopic=' + (s.byTopic ? 1 : 0),
    'high=' + high,
    'jing=' + jing,
    'par=' + par,
    'dragon=' + getDragonFingerprintToken(),
    // [RANGE20 2026-10-19] 20 日涨幅签名（日期 + 版本 + 条数）：它是【异步】两阶段到货的
    // （先库内腿、再同花顺补缺），到货必须清空行缓存，否则行上数值/顺序停在上一阶段。
    // 🔴 [PERF 2026-10-19 第十九轮] **必须受开关门控**：关闭时恒为 'off'。
    //   为什么（实测）：阶段② 的同花顺补缺要跑 1~2 分钟，期间每次 `_publish` 都会 bump version。
    //   若指纹无条件跟随它，用户【已经关掉 20日涨幅】之后仍在后台到货 ⇒ 每次都判定「全局指纹变了」
    //   ⇒ 整个看板（42 行 × 全量 enrich + 排序）重排一次。关掉还卡，就是这么来的。
    //   关闭状态下 ctx.rangePct20Map 恒为 null、行上也不显示 20 日数值 ⇒ 不重排是安全的（§11）。
    'range20=' + (s.byRangePct20 ? getRange20FingerprintToken() : 'off'),
    // ★ [RANGE30 2026-11-18] 30 日涨幅结果签名（日期 + 版本 + 条数）。
    //   与上面 `range20=` 逐字同款：**必须受开关门控**（关闭时恒 'off'），否则用户在后台补算期间
    //   每次 `_publish` 都会让整张表重排一次（2026-11-02「点开 20日涨幅就卡死」的同一条链）。
    'range30=' + (s.byRangePct30 ? getRange30FingerprintToken() : 'off'),
    // [RANGE20-TOP5 2026-10-19] 「20日涨幅前五补位」结果签名（日期 + 版本 + 条数 + 结论标志）。
    //   它决定【有没有补位区块、区块里是哪几行】⇒ 变化必须让行缓存与视图整体失效。
    //   ⚠️ 与上面的 `range20=` 不同：那个受 toggle 门控，这个【恒参与】——
    //     因为补位行是「不需要打开任何开关就要出现在看板上」的（用户：「每天都要检索」）。
    'r20top5=' + getRange20LeadersFingerprintToken(),
    // ★ [RANGE30 2026-11-18] 「30日涨幅前五 · 30天补位」结果签名（与前一个逐字同款，【恒参与】）：
    //   它决定【有没有 30 天补位区块、区块里是哪几行】⇒ 变化必须让行缓存与视图整体失效。
    'r30top5=' + getRange30LeadersFingerprintToken(),
    // [PRESENCE 2026-10-23 用户口径] 「在列次数」预计算结果的加载版本。
    //   ⚠️ 受开关门控（与上面 `range20=` 同款理由）：两个涨幅 toggle 都关着时恒为 'off' ⇒
    //     结果到货也不会让整张表白重排一次；打开时到货 ⇒ 版本变 ⇒ 行缓存失效 ⇒ 标签出现。
    //   ⚠️ 为什么必须是【全局】指纹而不是行签名：它决定「哪 10 行带标签」（要按整表顺序数名次），
    //     只失效某一行会留下「第 10 行没标签」这种半截状态。
    'presence=' + ((s.byRangePct || s.byRangePct20) ? getPresenceFingerprintToken() : 'off'),
    // [RANGE-DELTA 2026-10-28 / 2026-12-19 用户口径] 「昨日区间涨幅名次表」的加载版本。
    //   它决定【占比列里显示 +6 / -7 / —】⇒ 结果到货必须让整表重算，否则会一直挂满 '—'。
    //   ⚠️ 受三个区间涨幅开关门控（10日 / 20日 / 30日，与 presence= 同款理由）：全关着时恒 'off'
    //     ⇒ 到货不会让整表白重排。
    //   ★★ [2026-10-28 15:49 口径终版] 指纹里带上【今天那列的口径】：
    //     基准腿恒为「昨日收盘」（不随 toggle 变），但【今天那列】竞价 / 收盘的值不同 ⇒ 名次差不同。
    //     今天列 9:26 未收盘 ⇒ 'auc'，15:00 后 ⇒ 'close'（range20= 换腿时本串一起变），
    //     ⇒ 两套数值绝不会在屏幕上混着显示。
    'rdelta=' + ((s.byRangePct || s.byRangePct20 || s.byRangePct30)
      ? ((s.byRangePct30 ? resolveRange30Leg(date, !!s.byAuctionLeg) : resolveTodayLeg(date, !!s.byAuctionLeg))
        + ':' + getPrevRankFingerprintToken())
      : 'off'),
    // [DRAGON-GROUP 2026-09-14] 龙头组名册签名（展示日 + 版本 + 条数）。它决定哪些行进龙头组区块、
    // 以及「龙」组内标记的显隐 → 名册变化必须清空行缓存（与上方 dragon= 同款理由）。
    'dgroup=' + getDragonGroupFingerprintToken(),
    // [SUSPEND 2026-10-13] 停牌集合签名（日期 + 版本 + 条数）。它决定行上「停牌」小标的显隐 →
    // 结果到货/重判必须清空行缓存（与上方 dragon= 同款理由）。
    'suspend=' + getSuspendFingerprintToken(),
    'confirmed=' + confirmed
  ].join('|');
}

function computeRowSig(item, sortState, date, prevVolume, prevYestVolume) {
  const stockName = (item.stock || '').trim();
  let sold = false, bought = false, selected = false;
  try {
    const ts = deriveAuctionTagState(stockName, date, null, true);
    sold = !!ts.sold;
    bought = !!ts.bought;
    selected = !!ts.selected;
  } catch (e) {}
  const s = sortState || {};
  return [
    stockName,
    item.volume,
    item.yestVolume,
    item.note,
    item.topics,
    item.todayChoice, // AuctionBadge 渲染「买→/卖→」等当日选项，必须纳入签名避免陈旧
    date,
    // [AUCTION-LEG-TOGGLE 2026-10-25 用户口径] 口径开关本身入行签名：它决定「这一行该去哪个 Map 取值」，
    //   ⛔ 不能只靠全局指纹 —— 与下方 rp= / rp20= 同一条红线（模板直接读的字段，按红线单独入签名）。
    s.byAuctionLeg ? 1 : 0,
    // [TWO-MODES 2026-10-02] 原 `s.byParallel ? 1 : 0` 已删（见 computeGlobalFingerprint 的注释），
    //   换成题材排序口径 —— 它决定该行落在哪个题材组的哪个位置，属结构性输入，必须入行签名。
    'tob=' + (s.topicOrderBy === TOPIC_ORDER_YIZI ? TOPIC_ORDER_YIZI : TOPIC_ORDER_VOL_RATIO),
    // [RANGE20 2026-10-19] `s.byRatio`（量比抢筹）→ `s.byRangePct20`（20日涨幅）。
    s.byJingYest ? 1 : 0, s.byRangePct ? 1 : 0, s.byRangePct20 ? 1 : 0, s.byRangePct30 ? 1 : 0, s.byTopic ? 1 : 0,
    'yizi=' + (item.isYiZi ? 1 : 0), // [YIZI 2026-09-09] 竞价一字状态（竞价涨幅达标）变化需触发重派生，否则红线标记陈旧
    // [DRAGON-COLOR 2026-09-11] 龙头徽章底色 = 当天竞价涨幅符号（红/绿/灰）→ 该数值必须入签名，
    // 否则增量缓存会复用旧行对象、徽章底色陈旧。注意不能用上方 yizi= 代替：yizi 只捕捉「跨过涨停线」
    // 的跳变，捕捉不到普通涨跌方向改变（如 +1.2% → -0.8% 两者都不是一字）。
    'auc=' + (item.aucPctNum === null || item.aucPctNum === undefined ? '' : item.aucPctNum),
    // [CLOSE-LIMIT / CLOSE-COUNT 2026-09-11] 收盘停板标记（红/绿蚂蚁线）与收盘涨幅数值：
    //   收盘覆盖会在 15:00~16:00 之间把 change_pct 从竞价副本改成收盘值，行内其它输入（volume/note…）
    //   完全没变 → 不把这些派生值入签名，行缓存会继续复用「没有蚂蚁线」的旧行对象。
    'cl=' + (item.closeLimit || ''),
    'cp=' + (item.closePct === null || item.closePct === undefined ? '' : item.closePct),
    // [CLOSE-NAME-COLOR 2026-09-11] 股票名字体颜色档位（收盘涨幅符号）。虽然它由上方 cp= 派生、
    //   且 byTopic 已在签名里，但模板会直接读它 → 按红线单独入签名，避免日后 tone 的来源/口径
    //   变化时被增量缓存陈旧复用（cp= 只保证数值一致，不保证「读取口径」一致）。
    'nt=' + (item.closeNameTone || ''),
    // [RANGE-PCT 2026-10-14] 「十日涨幅」模式下行上直接显示的数值（= 该模式排序键）。
    //   它虽由全局 `dragon=` 令牌派生，但模板会直接读它 → 与 cl=/cp= 同款理由按红线单独入签名：
    //   日后 rangePct 的来源/口径变化时，不会因「全局令牌恰好没变」而复用旧行对象。
    'rp=' + (item.rangePct === null || item.rangePct === undefined ? '' : item.rangePct),
    // [RANGE20 2026-10-19] 「20日涨幅」模式下行上显示的数值 + 实际参与累乘的天数（悬停「n/20日」）。
    //   与 rp= 同款理由单独入签名：模板直接读这两个字段。
    'rp20=' + (item.rangePct20 === null || item.rangePct20 === undefined ? '' : item.rangePct20) +
      '/' + (item.rangePct20Days || 0),
    // ★ [RANGE30 2026-11-18] 「30日涨幅」模式下行上显示的数值 + 窗口内实际成交天数（悬停「n/30日」）。
    //   与 rp=/rp20= 同款理由单独入签名：模板直接读这两个字段，且它们由异步现算派生。
    'rp30=' + (item.rangePct30 === null || item.rangePct30 === undefined ? '' : item.rangePct30) +
      '/' + (item.rangePct30Days || 0),
    // [RANGE-DELTA 2026-10-28 / 2026-12-19 用户口径] 「名次变化」文案（+6 / -7 / —）。模板直接读它 ⇒
    //   按红线单独入签名：它由异步到货的昨日名次表派生，行内输入可以完全没变（与 rp20= 同款理由）。
    //   ★ 2026-10-28 第二次修正：把【口径】也带进来 —— 竞价口径与收盘口径是两张不同的表，
    //     只比数值会漏掉「同样 +3 但含义不同」的切换（切口径时整表要重派生）。
    //   ★ 2026-12-19：把 kind（10日/20日/30日）也带进来 —— 同样 '+3' 在不同区间涨幅下含义不同。
    'rd=' + (item.rangeRankDeltaKind || '') + ':' + (item.rangeRankDeltaLeg || '') + ':' + (item.rangeRankDeltaText || ''),
    // [RANGE20-TOP5 2026-10-19] 「20日涨幅前五补位」行的标记与数值（模板直接读这三个字段：
    //   「20天」标签 + 该票 20 个交易日区间涨幅 + 有效天数）。
    //   它由异步检索结果派生、行内输入可以完全没变 ⇒ 与 rp=/rp20= 同款理由必须单独入签名，
    //   否则增量缓存会复用「没有 20 天标签」的旧行对象。
    'r20l=' + (item.range20Leader ? 1 : 0) +
      '/' + (item.range20LeaderPct === null || item.range20LeaderPct === undefined ? '' : item.range20LeaderPct) +
      '/' + (item.range20LeaderDays || 0),
    // ★ [RANGE30 2026-11-18] 「30天补位」行的标记与数值（模板直接读这三个字段：
    //   「30天」标签 + 该票 30 个交易日区间涨幅 + 有效天数）。
    //   与 r20l= 同款理由必须单独入签名，否则增量缓存会复用「没有 30 天标签」的旧行对象。
    'r30l=' + (item.range30Leader ? 1 : 0) +
      '/' + (item.range30LeaderPct === null || item.range30LeaderPct === undefined ? '' : item.range30LeaderPct) +
      '/' + (item.range30LeaderDays || 0),
    // [LIMIT-STREAK 2026-09-11] 趋势/连板标记文案（前 9 个历史交易日收盘涨幅派生，见 limit-streak.js）。
    //   它不由本行行内输入（volume/note…）派生，而依赖「前若干日的历史日行」——
    //   历史日数据在首屏整段拉入，但 worker 收盘覆盖 / 历史日回填会改写 change_pct → 连板状态可能变化，
    //   行内输入却可以完全没变。必须单独入签名，否则行缓存会复用旧标记（陈旧）。
    'ls=' + (item.streakLabel || ''),
    // [NOT-FORMAL 2026-09-23] 是否在今日 9:25 正式名单（决定股票名/题材黑 or 灰、是否计入题材统计）。
    //   正式成员索引是【异步】到货的，而行内输入（volume/note/…）可以一模一样 → 不入签名的话
    //   增量缓存会复用旧行对象，表现为「观察组继承票一直是黑的、且被算进了统计」。
    'fm=' + (item.isFormalMember ? 1 : 0),
    // [TOPIC-SEQ 2026-09-11] 同题材组内序号：组内任何一只票增删/换题材都会改变本行的序号，
    //   但本行自身的行内输入可以完全没变 → 必须单独入签名，否则序号陈旧。
    'seq=' + (item.seqNo || 0),
    // [BOARD-SEQ 2026-10-25 用户口径] 序号列是否留空（区间涨幅模式下非主板 = true，见 board-seq.js）。
    //   与 seq= 同款理由：模板直接读这个字段，它一变就必须让整行重派生 —— 例如同一批票里
    //   非主板的代码【异步补齐】后，该行从「有号」变「空号」，且后面所有主板行的名次一起前移；
    //   只靠 seq= 是不够的（非主板那一行 seqNo 恒为 0，前后都能对上 ⇒ 签名不变 ⇒ 序号陈旧）。
    'seqb=' + (item.seqBlank ? 1 : 0),
    // [YIZI-SUP 2026-09-20] 所属题材组名（「补竞价一字」按题材融入的定位依据）：与 seq= / ts= 同款理由 ——
    //   本行自身输入可以完全没变（volume/note… 一模一样），而它所属的题材组却变了
    //   （同题材另一只票增删、或改题材后成组判定变化都会改分组归属），不入签名则增量缓存
    //   会复用旧行对象 → 补进来的竞价一字会落进【错误的题材组】。
    'gt=' + (item.groupTopic || ''),
    // [TOPIC-STATS 2026-09-10] 题材块统计条挂在【该组第一行】上：组内任何一只票的一字/高开/龙头变化
    // 都会改变统计数字，但首行自身的行内输入可能没变 → 必须单独入签名，否则统计条数字陈旧。
    'ts=' + (item.topicStats ? topicStatsSignature(item.topicStats) : ''),
    prevVolume, prevYestVolume,
    sold ? 1 : 0, bought ? 1 : 0, selected ? 1 : 0
  ].join('|');
}

export function computeAuctionViewDataIncremental(dataSource, sortState) {
  const result = computeAuctionViewData(dataSource, sortState);
  const date = result.date;
  const globalFingerprint = computeGlobalFingerprint(dataSource, date, sortState);
  if (globalFingerprint !== lastGlobalFingerprint) {
    rowCache.clear();
    lastGlobalFingerprint = globalFingerprint;
  }

  const prevDate = getPreviousTradingDay(date);
  const prevList = prevDate ? (getGroupData(dataSource)[prevDate] || []) : [];
  const prevMap = new Map();
  for (const p of prevList) {
    if (p && p.stock) prevMap.set(p.stock.trim(), p);
  }

  const items = result.items || [];
  const next = new Array(items.length);
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const stockName = (item.stock || '').trim();
    const prev = stockName ? prevMap.get(stockName) : null;
    // [AUCTION-LEG-TOGGLE 2026-10-25] ⛔ 原第 6 个参数是「弱转强行签名 token（ws=）」，
    //   随「弱转强」toggle 下线一并移除（该 toggle 及其数据层已整体删除）。
    const sig = computeRowSig(item, sortState, date, prev ? prev.volume : '', prev ? prev.yestVolume : '');
    const key = dataSource + '|' + item.index;
    const cached = rowCache.get(key);
    if (cached && cached.sig === sig) {
      next[i] = cached.item;
    } else {
      rowCache.set(key, { sig, item });
      next[i] = item;
    }
  }
  result.items = next;

  // 清理本数据源下已不存在的行，避免内存泄漏
  const validKeys = new Set(items.map((it) => dataSource + '|' + it.index));
  rowCache.forEach((_v, k) => {
    if (k.indexOf(dataSource + '|') === 0 && !validKeys.has(k)) rowCache.delete(k);
  });

  return result;
}

// 日期切换 / 数据源卸载时调用，主动清空缓存
export function clearAuctionViewCache(dataSource) {
  if (!dataSource) {
    rowCache.clear();
    lastGlobalFingerprint = '';
    return;
  }
  rowCache.forEach((_v, k) => {
    if (k.indexOf(dataSource + '|') === 0) rowCache.delete(k);
  });
}
