// useTopicVolRatioBoard.js — 「题材量比」看板的组合式（§14 UI 瘦身 / §34 UI 状态与业务数据分离）
//
// 分层（§2）：
//   views/TopicVolRatioBoard.vue（模板）→ 本文件（UI 状态 + 触发重算 / 触发取数的时机）
//     → logic/decision/decision-collect.js#collectDecisionTopics(actionContext)
//       （读内存真相：题材块 + 龙位名册 + 买卖点标签上下文 + 卖点候选行）
//     → logic/topicvolratio/topic-vol-ratio-rules.js（本看板的选股 + 标签收口，纯规则，可单测）
//     → logic/decision/decision-collect.js#decorateDecisionRows（量比趋势 / 名次变化 / 封单额）
//     → logic/tick/tick-minute-store.js（分笔取数编排，与「分笔买卖」看板共用同一份内存真相）
//     → logic/tick/tick-minute.js#decorateTickRow（展开面板的每一行 / 每一段文案）
//
// ★ [EBB 2026-10-13 第五轮 用户口径] 退潮首日：
//   用户原话「市场上十日涨幅最高的那只股票所在的题材，在题材退潮首日（龙一停牌或者占比不达标），
//     卖点侧同题材龙二可以看分笔卖出……相当于选出两只可以等开盘卖出的。……其它普通股票都可以竞价卖，
//     降低风险。注意我说的题材量比看板的卖点侧，买点侧是提示空仓的……把买点侧的文字或者 UI
//     全部变成灰色，这样空仓效果更加强烈些」。
//   ⇒ 本文件的职责只有一件事：【按 prevDate 把「昨日十日涨幅」读回来】并注入采集层
//     （readRangePctForDate，纯只读、不耗额度）；判定 / 标签改写全在
//     topic-vol-ratio-rules.js（检测 detectEbbDay + _applyEbbSellRules）。
//
// ★★ [TVRB-926 2026-10-14 用户口径] 买点侧选股固定用【9:26 口径】的十日涨幅。
//   用户原话「题材量比看板选股买点侧，为什么早上的，和收盘的不一样，我只想要早上 9 点 26 分的……
//     因为我对照历史日期的时候就对不上，比如今天我明明买了某只股票，过些时间我再翻开那个时期，
//     又成另外一只股票，非常不合理。」
//   根因 = 区间涨幅的 T 腿在 15:00 后被换成【收盘涨幅】⇒ 组内十日涨幅重排 ⇒ 龙一换人。
//   ⇒ 本文件的职责 = 【按展示日读回 9:26 口径那份】并注入买点侧（readAuctionLegRangeMap，
//     纯只读、0 额度、可回溯历史）；判定 / 选股全在
//     topic-vol-ratio-rules.js（_buildBlock）+ decision-rules.js（rankDragonsWithPctMap）。
//   ★★ [TVRB-AUC-BOARD 2026-11-10 口径升级] 上面「只改买点侧、退潮/总龙仍用收盘口径」的旧结论
//     **已作废**。用户最新原话：「题材量比选股，我一直强调是用竞价口径的，而且每天收盘后都不要改变」。
//     ⇒ 现在【十日涨幅】(readAuctionLegRangeMap) 与【20 日涨幅榜】(tvrb-auction-board) 两条规则输入
//       都恒用 9:25 竞价口径；因此退潮判定的总龙、第三十条候选池、第二十八/二十九条替补、
//       主线题材计数、分歧买点、数据闸门全部不再随 15:00 / 16:30 的口径切换而变。
//     ⚠️ 仍保留收盘口径的只有：卖点段 / 名次变化徽标 / 20日涨幅 toggle 的展示
//       （它们是客观数据、不参与「今天买哪只」；`getRange20Leaders` 发布结果本身不改动）。
//
// ★ [2026-10-11 第二轮 用户口径] 本看板只替换【选股】，标签与展开面板全部复用别人的同一份实现：
//   用户原话「要模仿决策看板的占比，卖出，持有，竞价卖，竞价买，尾盘买，尾盘卖，龙持有，跟龙
//     等所有的标签逻辑基本一样。因为买入和卖出基本逻辑一样，只是选股不同。把股票下方点击展开的
//     量比图换成，分笔图（设计和分笔买卖看板的股票展开图一样，包括图上文字）」。
//   ⇒ 「不复用其它看板」这条以前的原则，现在只适用于【组件类名前缀】（Tvrb* / tvrb-）；
//     **业务实现一律复用**（§6 单一真相）：标签走 decision-rules，分笔走 tick-minute。
//
// ⛔ 本文件【不抓早盘竞价 / 决策的数据、不落库、不消费猫抓额度】：那些数据全在内存里。
//   ⚠️ 唯一的例外是【分笔明细】：它与「分笔买卖」看板共用 tick-minute-store 这份单例，
//      同一只票同一天只会抓一次（§32 相同数据不得重复请求），额度不会因为本看板翻倍。
//
// §34：expanded / rulesOpen / compactOpen / penOpenSet 都是纯展示态 ——
//      不落 localStorage（§8）、不进全局 store（§6）。
// §17：数据刷新（抓取 / 导入 / 收盘覆盖）后要跟着更新，因此监听事件总线 auction-refresh。
//      ⚠️ collectDecisionTopics 读的 getTodayGroupList 是【非响应式内存缓存】⇒
//         必须靠下面的 version 手动信号驱动重算（与决策看板 useDecisionBoard 同一套路）；
//         分笔那份是【响应式单例】⇒ 直接 void 它的 ref 即可自动重算。

import { ref, shallowRef, computed, watch, onMounted, onUnmounted } from 'vue';
import { useUiStore } from '../stores/uiStore.js';
// ★★ [TAG-ENSURE 2026-11-12] 卖点侧成员 = 昨日标签 + 昨日买点侧 ⇒ 必须保证标签库真的读回来了。
//   ⛔ 只读 `_cloudLoaded` 标志 + 掉线时补一次 `ensureLoaded()`，不在这里另存一份标签（§6 单一真相）。
import { useAuctionTagStore } from '../stores/auctionTagStore.js';
import { _on, _off } from '../stores/eventBus.js';
import {
  collectDecisionTopics,
  decorateDecisionRows,
  // ★★ [BUY-SETTLE-2 2026-10-31] 买点行「唯一」的统一遍历（§6）——
  //   选股指纹要覆盖全部买点行（含退潮替补 / 分歧 / 新龙 / 候补 / 抱团 / 补涨），
  //   ⛔ 组合式里别手写 heavy/light/candidates/兜底槽位的摊平（历史上新增档位就被漏掉过）。
  eachDecisionRow,
  suspendEntriesOf
} from '../logic/decision/decision-collect.js';
// [BOARD-SUSPEND 2026-10-13 用户口径] 本看板逐票「当日停牌」标记：判定唯一实现在 suspend.js
//   （同花顺 fuyao，免费/不限量）；本层只负责【触发加载】，展示字段由 decorateDecisionRows 收口挂好。
import { ensureSuspendSet } from '../logic/auction/suspend.js';
// ★ [EBB 2026-10-13 第五轮用户口径] 退潮首日要用【上一交易日】的十日涨幅（市场总龙 = 昨日涨幅第一）：
//   当日早上还没收盘算不出今天的涨幅，停牌票当天更是读不到 ⇒ 只有昨日口径才排得出总龙。
//   ⚠️ readRangePctForDate 是【纯只读】（stock_range_pct 表，带 date 列）⇒ 不消耗猫抓额度。
//   ⚠️ 它必须【异步提前读】，因为下面 data 是【同步 computed】（computed 里不能 await）。
import { readRangePctForDate } from '../data/stock-range-pct.js';
import { getPreviousTradingDay, isTradingDay } from '../logic/date/trading-day-helpers.js';
// ★★ [TVRB-926 2026-10-14 用户口径] 【9:26 口径】的区间涨幅（买点侧专用）：
//   区间涨幅的 T 腿在 15:00 后被由竞价涨幅换成收盘涨幅 ⇒ 组内十日涨幅重排 ⇒ 龙一换人 ⇒
//   买点侧选出来的票跟早上 9:26 看到的不一样。本读取器用已落库的
//   `change_pct`（收盘腿）+ `auc_pct_chg`（竞价腿）把那根腿【反解回竞价口径】
//   ⇒ 任何时候翻回那一天，都是当天 9:26 选出来的同一批票。
//   ⛔ 纯只读：`stock_range_pct` + `market_metrics` 各一次（都走会话缓存 + 单飞，§32），
//     不发任何上游请求、不消耗猫抓额度。
import { readAuctionLegRangeMap } from '../logic/auction/range-auction-leg.js';
// ★★ [ABN-TB 2026-11-17 用户口径] 第三十四条【延伸】「异动后的第三天 ⇒ 同题材禁入」的两个取数/判定件：
//   · readAuctionNoteTopicsForDate = 读【前两个交易日】竞价名单的 note（取出触发源当天的细分题材串）；
//   · parseNoteTopics / buildAbnormalTopicBan = 纯函数（拆题材段 / 判今天是不是第三天 + 禁令集合）。
//   ⛔ 组合式只负责「按哪一天读、读到了什么」，判定与文案一律在 Logic 层（§21 / §34）。
import { readAuctionNoteTopicsForDate } from '../data/auction-note-topics.js';
import { parseNoteTopics, buildAbnormalTopicBan } from '../logic/topicvolratio/abnormal-topic-ban.js';
import { TVRB_ABNORMAL_TOPIC_BAN_NONE } from '../logic/topicvolratio/tvrb-constants.js';
// ★★ [DEV-RULE 2026-11-25] 三十四条·b 的尺子从「十日涨幅 ＞97%（自定义）」换成
//   「官方偏离值越「严重异常波动」红线」⇒ 判据统一走 `deviation-rule-facts.js`（§6 一把尺子）。
import { isDeviationOverRedLine } from '../logic/auction/deviation-rule-facts.js';
// ★★ [ABN-TB-MKTDRAGON 2026-11-26 用户口径 · 逐字] 三十四·b 的 D-2 触发源也收成【市龙一】：
//   「11 月 24 日北纬科技不是市龙一（30 日涨幅最高的那只），它只是个股市异动行为，
//     不能按市龙一的标准判监管异动，更不能影响题材。当时市龙一是冰山冷热，它是正常的。」
//   ⇒ 判据与第三十五条 / 正文的市龙一【同一把尺子】（§6）：9:26 竞价口径 30 日涨幅榜
//     `buildTvrbAuctionBoard30`（只主板 + 腿数达标 + 当日 9:25 名单内 + 降序），取 `rank[0]`。
//   ⛔ 旧「D-2 十日涨幅最高票」已废除（那会把个股异动误升格成市龙一级异动）。
import { readAuctionLegRange30Pct } from '../logic/auction/range30-auction-leg.js';
// ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条【弱势市场补涨票】的名次表：
//   · `buildBoardRankTable` = 30日涨幅（竞价口径）主板名次 + 排名变化的唯一实现（§6，与屏幕同一把尺子）；
//   · `ensurePrevRankTable(pd,'close','r30')` = 昨日收盘口径 30 日涨幅名次表（基准腿，pcts = 数值 Map）。
import { buildBoardRankTable } from '../logic/auction/board-rank-table.js';
import { ensurePrevRankTable, getPrevRankFingerprintToken } from '../logic/auction/prev-rank-table.js';
import { readMarketMetricsForDate } from '../data/market-metrics.js';
import { buildTvrbAuctionBoard30 } from '../logic/topicvolratio/tvrb-auction-board30.js';
// ★★ [R20-926 2026-10-24 用户口径] 买点侧【20日涨幅 · 9:26 竞价口径】的主板名次（说明文案用）：
//   用户原话「买点侧的10日涨幅和20日涨幅的股票，如果有入选时也应该按照9点26分的口径……
//     在上面说明时间他们的涨幅是多少排名第几就行了」。
//   实现 = 复用十日涨幅那套【T 腿反解】(range-window.js#recoverAuctionLeg)，把
//   `stock_range20_pct`（收盘口径的 20 日复利）换成「前 19 根收盘 + 今天竞价」那一刻的值，再排主板名次。
//
// ★★ [TVRB-AUC-BOARD 2026-11-10 用户口径 · 整类修复] 上面那份【名次】现在只是说明文案；
//   【候选池】改由 `tvrb-auction-board.js` 提供：同样是 9:25 竞价口径，但候选池固定为当日 9:25 名单、
//   只主板、腿数达标，产出与 getRange20Leaders* 同形状的前五 / 前八 / 前十。
//   ⇒ 第三十 / 三十一 / 三十二 / 二十八 / 二十九条 + 退潮主线题材计数 + 总龙一 + 数据闸门
//     全部恒用竞价口径，15:00 / 16:30 的口径切换与补位票都不会再改结论。
//   ⚠️ 旧注释「退潮判定 / 市场总龙 / 卖点一律仍用收盘口径（用户拍板只改买点侧）」已作废：
//     用户最新口径是「题材量比选股，都是按照竞价口径的，收盘改变不了」。
//     ⛔ 但 `getRange20Leaders` 的发布结果本身不改（20日涨幅 toggle / 决策看板仍用收盘口径），
//        本看板只是不再把它当规则输入；只在竞价榜判不出时回落并如实标注（§10）。
import { readAuctionLegRange20Rank } from '../logic/auction/range20-auction-leg.js';
// ★★ [R20-DISPLAY-TOP 2026-11-29 用户报障 · 8/18 天洋新材] 第三十条的排名参照池（纯函数）：
//   = 「20日涨幅」toggle 的渲染行集（当日 9:25 名单 + 20日补位 + 30日补位）按 20 日涨幅降序取主板前五。
//   ⛔ 不要再用全市场名次（会把当天没显示的票算进去），也⛔ 不要只用名单（会漏掉显示的补位票）。
import { buildRange20DisplayTop } from '../logic/auction/range20-display-top.js';
// 30日补位名册（同步读会话缓存）：它的行同样显示在「20日涨幅」toggle 里 ⇒ 也参与名次。
// ★ [OFF-BOARD-VIEW 2026-12-13] `hasRange30LeadersVerdict` 已移除：行集定稿判据改读
//   `computeAuctionBoardTotal(d).rowsComplete`（「发布过结论」≠ 「行真的注进去了」，见 boardRowSet 注释）。
import { getRange30Leaders, getRange30LeadersFingerprintToken } from '../logic/auction/range30-leaders.js';

// ★★★ [OFF-BOARD-VIEW 2026-12-13] 买点侧「看板外剔除」的唯一实现（展示派生，纯函数）
// ⛔ [TVRB-POOL-SAME-DAY 2026-12-13 六修] 这里不再引 `tvrb-buy-view.js`：
//    买点侧不做任何展示层剔除，口径已在候选池（`auction-pool.js#buildSameDayBoardPool`）落死。
import {
  ensureTvrbAuctionBoard,
  getTvrbAuctionBoard,
  getTvrbAuctionBoardToken,
  // ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 二修] 当日 9:25 竞价指标原始行（= 全日竞价涨幅来源）
  getTvrbAuctionMetrics,
  hasTvrbAuctionBoardVerdict
} from '../logic/topicvolratio/tvrb-auction-board.js';
// ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 二修] 把全日 9:25 指标行建成 `名称 -> 竞价涨幅` Map（§6 只解析一次）
import { buildAuctionPctMap, isAuctionYiZi } from '../logic/auction/limit-up.js';
import { getPrimaryTopicMap, classifyStockPrimaryTopic, buildTopicSizeMap } from '../logic/auction/topic-sort.js';
import { computeAuctionBoardTotal, boardRowNamesOfTotal } from '../logic/auction/board-total-count.js';
// ★★ [RULE-35 2026-11-18 用户口径] 第三十五条【30日涨幅抱团】的候选池（9:26 竞价口径 · 只主板）。
//   与 20 日榜同款 API：ensure 触发计算（幂等 / 会话缓存 / 单飞）→ Token 建立响应式依赖 →
//   get 读发布结果（ready=false ⇒ 判不出，规则层不接管并如实标注，§10）。
import {
  ensureTvrbAuctionBoard30,
  getTvrbAuctionBoard30,
  getTvrbAuctionBoard30Token,
  hasTvrbAuctionBoard30Verdict
} from '../logic/topicvolratio/tvrb-auction-board30.js';
// ★ [EBB-R20 2026-10-20 用户口径] 20日涨幅前五（总龙一~五）—— 退潮判定的总龙与买点侧替补的【唯一】来源：
//   ensureRange20Leaders 触发计算（幂等 + 会话缓存 + 单飞，与「20日涨幅」toggle 共享同一份）；
//   getRange20Leaders 读发布结果（null = 该日还没结论，⛔ 不等于「没有总龙」）；
//   getRange20LeadersFingerprintToken = 响应式指纹（发布后 data computed 自动重算）。
import {
  ensureRange20Leaders,
  getRange20Leaders,
  // ★★ [NEW-DRAGON-08 2026-10-22 用户口径] 宽榜（20日涨幅前八）—— 第二十八条挑新龙的候选池；
  //   ⛔ 不进展示（「20日涨幅」toggle / 总龙一~五 仍只用前五）。
  getRange20LeadersWide,
  // ★★ [EBB-MAIN-TOPIC 2026-10-25 用户口径] 前十（20日涨幅前 10）—— 只给退潮判定的
  //   「主线题材 ≥3 只同题材」计数；⛔ 不上屏、不参与展示。
  getRange20LeadersTop10,
  // ★★ [R20-DISPLAY-TOP 2026-11-29 用户报障 · 8/18 天洋新材] 「20日补位」名册（恒竞价口径）——
  //   第三十条排名参照必须把它算进去：toggle 的渲染行集 = 当日名单 + 20日补位 + 30日补位，
  //   少了补位票名次就会把它压小（8/18 天洋新材第 5 被写成第 3）。⛔ 只用于排名参照，不放宽候选资格。
  getRange20LeadersForAuctionBoard,
  getRange20LeadersFingerprintToken,
  // ★★ [BUY-SETTLE-2 2026-10-31] 该日「20 日涨幅前五」的【结论到了没有】（按日期记，日期维度稳定）——
  //   买点侧门控的输入之一：前五没到 ⇒ 退潮判定不生效 ⇒ 选股结果稍后必变（用户看到的换票）。
  //   ⛔ 别用 hasRange20LeadersVerdict（它要求 _state.date === date，多日期交替发布时会翻成 false）。
  hasRange20LeadersVerdictForDate,
  // ★★ [TVRB-R20-COVER 2026-11-10] 该日 20 日涨幅表本轮读到的行数（0 额外请求）。
  //   与上面「结论到没到」互补：结论可以从残表里算出来，定稿前必须再问一次「表盖全没有」。
  getRange20CloudRowCountForDate,
  // ★★ [DIVERGE-GUESS 2026-10-24] 预热通道挑「总龙一候选」（纯函数，§15 可单测）；
  //   ⛔ 只在预热里用，正式判定仍以精算出的真·总龙一为准。
  pickLeaderFromUsableRows
} from '../logic/auction/range20-leaders.js';
// ★★ [DIVERGE-GUESS 2026-10-24] 预热通道读【上一交易日】已落库的 20 日涨幅（stock_range20_pct）：
//   readRange20Rows = 一次 REST + 会话缓存 + 单飞（§32）；pickUsableRows = 按口径过滤（同一把尺子，§6）。
//   ⛔ 纯只读、0 K 线、0 猫抓额度 —— 它只用来「猜谁是总龙一」，不产出任何结论。
import { readRange20Rows, pickUsableRows } from '../data/stock-range20-cache.js';
// 名册兜底取代码（云表行里没有 code，K 线请求必须有 6 位代码）——与采集层同一个入口（§6）
import { getStockCode } from '../data/stock-code-map.js';
// ★ [PREV-REVERSAL-OVERLAY 2026-12-09] 第四十五条显示层叠加的逐日取值器 ——
//   与 `tvrb-plan.js` 调用规则层时用的是**同一个** `getStockHistoryValue`（§6 一把尺子）。
import { getStockHistoryValue } from '../data/watchlist-helpers.js';
import { beijingTodayStr, beijingNowHHMM } from '../logic/auction/auction-pull-window.js';
// ★ [DIVERGE 2026-10-20 用户口径] 市场总龙一【首次分歧】判定：
//   buildLeaderDivergence = 纯函数判定（首板 / 首次分歧 / 分歧转一致，§15 唯一实现）；
//   shouldGateBuySide    = 买点侧「该不该先挂占位」的唯一判据（纯函数，见其 JSDoc）；
//   getRange20WindowDates / RANGE20_PROBE_DAYS = 与「20日涨幅」同一个窗口口径（§6 同一把尺子）。
import { buildLeaderDivergence, shouldGateBuySide } from '../logic/auction/leader-divergence.js';
//   isAfterCloseOf = 「口径阶段」的唯一判据（§6）—— 预热拿到的 K 线能否被正式链路复用，就看它。
import { getRange20WindowDates, RANGE20_PROBE_DAYS, isAfterCloseOf } from '../logic/auction/range20.js';
//   K 线（同花顺，免费 0 额度）取总龙的每天收盘涨幅 + 开盘涨幅（竞价涨幅 = open/昨收-1）。
import { fetchDailyPctRange } from '../data/daily-pct-range.js';
// ★★ [ROUNDABOUT 2026-11-29 用户口径] 第三十九条「绕异动成功」的三天竞价口径偏离事实
import { readRoundaboutAbnormalFact } from '../data/roundabout-abnormal-fact.js';
// ★★ [NEW-CYCLE 2026-12-02 用户口径] 第四十条「首日破百 · 新周期」的三日计数
//   = 看板第一页【合计 N 行】（正式成员 + 自动补），与用户看到的统计条完全同源。
//   🔴 [NEW-CYCLE-TOTAL-COUNT 2026-12-12] 旧注释写的 `recent_multi_data.shuliang` 是错的（那是同花顺条数）。
import { getRecentMultiData, isRecentMultiHydrated } from '../data/jiwang-data.js';
// ★ 买点侧专用龙位（= 同一把尺子 computeDragonRankMap，只把十日涨幅换成 9:26 口径那份）
import { rankDragonsWithPctMap } from '../logic/decision/decision-rules.js';
// ★★ [EBB-R8 2026-10-14 用户口径] 退潮判定【落库表】的读写入口（§5 唯一出处）。
//   用户原话：「你应该把数据存起来啊，做一个表也行，不然很难判断出来，因为现在的逻辑是通过判断
//     没有竞价量等判断出来的，是缓存吧？你要完善这点」
//   ⇒ 读 = 拿【上一交易日那一行】判「今天是不是首日」；写 = 把今天的判定存下来（只存今天，见下）。
import { readEbbDays, upsertEbbDay } from '../data/ebb-days.js';
// ★★ [SWITCH 2026-10-22 用户口径] 第二十八条「切换日 · 新龙」的取数：
//   readTop5History / everInTop5Set = 近 20 个交易日的【每日 20日涨幅前五榜】（回库读 stock_range20_pct，
//   一次 in 查询 + 会话缓存；⛔ 不新增表、不改表结构）。
import { readTop5History, everInTop5Set } from '../data/range20-top5-history.js';
// ★★ [LEADER-FIRST-TOPIC 2026-11-12 用户口径] 第二十八条「老题材（大类）」的取数 + 判定：
//   用户原话：「要考究东方海洋的大类，首先要确定它老龙一霸榜的题材是什么，从第一次霸榜总龙一开始，
//   你检索下历史20个交易日，它第一次霸榜总龙一是不是在11月4日……这个就是作为老题材，也就是羊字辈。」
//   · readLeaderRankInputsForDates = 近 N 个交易日 `stock_range20_pct` + `market_metrics(auction)`
//     的原始行（**一次 in 查询**，⛔ 不是每天两次请求；§32）；
//   · detectLeaderFirstTopic = 纯函数（Logic 层）：首霸日 + 当天题材组 + 霸榜天数。
//   ⛔ 本文件不自己算竞价口径榜（§6：口径只有 range20-auction-leg / tvrb-auction-board 那一份）。
import { readLeaderRankInputsForDates } from '../data/leader-rank-history.js';
import { detectLeaderFirstTopic } from '../logic/topicvolratio/leader-first-topic.js';
import { LEADER_FIRST_TOPIC_WINDOW_DAYS } from '../logic/topicvolratio/tvrb-constants.js';
// ★★ [R10-BACKUP 2026-10-24 用户口径] 第二十九条「十日涨幅 · 在列次数候补」的次数来源：
//   预计算表 auction_presence（data/auction-presence.js，会话缓存 + 单飞 + 30s 失败冷却）。
//   getPresenceForDate = 同步读（不发请求）；ensurePresence = 触发加载；getPresenceFingerprintToken
//   = 响应式指纹（到货 ⇒ data computed 自动重算）。
//   ⚠️ 10 日窗口（PRESENCE_WINDOW_10）：候补看的是「十日周期」，与「20日老周期」刻意不同。
import {
  ensurePresence,
  getPresenceForDate,
  getPresenceFingerprintToken
} from '../data/auction-presence.js';
import { PRESENCE_WINDOW_10 } from '../logic/auction/presence-label.js';
// ★ [DIVERGE-DAYS 2026-10-21] 总龙分歧判定落库：切换日期时读回即用（一次到位渲染分歧板，不用再等 K 线）
import { readDivergeDay, upsertDivergeDay } from '../data/diverge-days.js';
// ★★ [LD-CLOUD 2026-11-13] 第二十五条总龙分歧的**云端**判定（Worker 预计算，前端只读一行）
import { readLeaderDivergeDay } from '../data/leader-diverge-days.js';
// ★★ [DIVERGE-TODAY-AUC 2026-11-02] 竞价期「今天这只票的竞价涨幅」的唯一来源（腾讯实时行情直连）：
//   `buildLeaderDivergence` 的展示日竞价涨幅原本只从 K 线 open 换算，而【今天这根 bar 收盘后才成型】
//   ⇒ 9:26 恒拿不到 ⇒ canJudge=false ⇒ 分歧买点【从来不可能在竞价期生效】，门控只能挂占位干等。
//   @see data/api/qt-quote.js（为什么今开/昨收-1 与同花顺 auction_pct 等价，有逐位交叉验证）
import { fetchQtRealtimeQuotes, qtAucPctOf } from '../data/api/qt-quote.js';
import { _dbgLog } from '../data/debug-log.js';
// §6：「今天」的唯一口径（与 suspend.js 的 ensureSuspendSet 同一个函数，⛔ 别自己 new Date 拼一遍）。
//   停牌判定只对今天可信 ⇒ 落库也只对今天做（历史日的 suspend verdict 恒 false，写进去会污染次日判定）。
import { _getLocalTodayStr } from '../logic/tagTitles/rules.js';
// §6：题材组序口径的常量只有一处定义（decision-mode.js），⛔ 别在本文件写字面量 'volRatio'。
import { MODE_VOL_RATIO } from '../logic/decision/decision-mode.js';
// ★★ [NEW-CYCLE-CONTINUE 2026-12-03] 第四十二/四十三条的窗口阶段（纯函数，扫计数表）
import { resolveNewCyclePhase } from '../logic/topicvolratio/new-cycle-continue.js';
// ★★ [NEW-CYCLE-TOTAL-COUNT 2026-12-12 用户口径] 第40~43条的「数量」唯一口径 = 看板第一页【合计 N 行】
//   （正式成员 + 自动补），⛔ 不是同花顺「最近多板」条数。12-07 实测 条数 77 vs 合计 93。
//   用户原话：「不能一下这，一下子那的，要改就要改彻底」⇒ 单日口径判断也只有一处（`resolveCountFact`）。
import { scanNewCycleCountsBackward, resolveCountFact } from '../logic/topicvolratio/new-cycle-counts.js';
// 阈值只读常量（§6，⛔ 不在这里写 100 / 80 字面量）
import { NEW_CYCLE_TODAY_MIN, NEW_CYCLE_PREV_BELOW, NEW_CYCLE_WINDOW_END_BELOW } from '../logic/topicvolratio/tvrb-constants.js';
import {
  buildTopicVolRatioPlan,
  buildTvrbRulesLines,
  TVRB_CASH_ALERT_NONE,
  // ★★ [SWITCH 2026-10-22] 切换日判据 + 回看窗口长度：与规则层【同一把尺子】（§6），
  //   ⛔ 组合式不另写「前两个交易日是否为二次确认」的计数。
  detectSwitchDay,
  NEW_DRAGON_LOOKBACK_DAYS,
  // ★ [EBB-20D 2026-10-22 用户口径] 退潮事件计数窗口 = 近 20 个交易日（§6 同一把尺子：
  //   「读几天的历史」必须与规则层「数几天的窗口」用同一个常量，⛔ 别在这儿写死 12 / 22）。
  EBB_EVENT_WINDOW_DAYS
} from '../logic/topicvolratio/topic-vol-ratio-rules.js';
// ★★ [BUY-SETTLE 2026-10-31 用户口径] 买点侧「选股输入是否齐了」的唯一判据
//   （纯函数，见其 JSDoc / 单测）—— ⛔ 别在 data computed 里另写一串行内比较。
import { resolveBuySettle, isRange20CoverageReady } from '../logic/topicvolratio/buy-settle.js';
// ★★ [TVRB-PLAN-SNAPSHOT 2026-11-11] 历史日期复盘的【结论存档】：
//   「昨天 11-10 冰山冷热又不见了……我有时要看历史日期复盘的，为什么老是搞失踪……
//    这不是一只票问题，是整个类的问题」。取证：结论只存在内存 `_buyPublished`，全仓库无落库；
//    切日期就解冻 ⇒ 拿【会漂移的库内行情】重算 ⇒ 早期残缺结论被定稿冻结 ⇒ 票消失且改不回来。
//   ⇒ 定稿那一刻按日落库；历史日期命中存档即冻结显示，⛔ 永不重算（§6 单一真相 / §26）。
//   ⚠️ plan 内含 Set / Map / Date / Proxy / 可能循环引用 ⇒ 必须过 codec，⛔ 不能直接 JSON.stringify。
import { encodePlanSnapshot, decodePlanSnapshot, PLAN_SNAPSHOT_MAX_BYTES } from '../logic/topicvolratio/plan-snapshot-codec.js';
// ★★ [REVISABLE 2026-11-11 · 用户纠正] 「历史日期既然能计算出来也要存起来……结果不是一成不变的」：
//   核心词管理增删改同义词会改变题材分组 ⇒ 选票结论本来就该跟着变（用户主动纠错）。
//   ⇒ 存档从「只写今天 / 只写一次」改为「任何日期都存 / 规则指纹变了就重算覆盖」。
import {
  buildRulesFingerprint, buildInputsFingerprint, resolvePlanSnapshotFreshness, shouldPersistPlanSnapshot,
  isSnapshotPlaceholderFrame,
  // ★★ [SNAPSHOT-TRUST 2026-12-08] 跨日消费「昨日存档」前先问它是不是现行规则算的（第41条唯一输入）
  isRulesSigCurrent
} from '../logic/topicvolratio/plan-snapshot-rules.js';
import { readPlanSnapshot, readPlanSnapshotFresh, writePlanSnapshot, isPlanSnapshotInputsSigSupported } from '../data/tvrb-plan-snapshot.js';
// ★★ [SELL-LIVE / TICK-LIVE 2026-11-12] 冻结的「买点结论」怎么和「实时事实」合流。
//   🔴 报障：「打开昨天的最近多板长按买入 → 切到今天题材量比卖点列表，票没了、分笔也没了」。
//   根因：定稿冻结的是**整份 plan**，而 `sell`（成员 = 用户昨天打的「买」标签，随时可补打）与
//   分笔装饰（异步抓取，定稿时常常还没到）**本来就必须在定稿后继续变**。
//   ⇒ 冻结只保留买点结论；卖点段与分笔装饰恒取实时（§6：判据唯一实现在这个模块里）。
import { eachBuyBlock, overlayLiveOnFrozen, collectBuyNames } from '../logic/topicvolratio/plan-live-overlay.js';
// ★★ [NEXT-DAY-BUY 2026-11-27 用户口径·八修] 第二十八条的【次日承接】名单读取（纯函数，§6 单一真相）
import { collectNextDayBuy, buildNextDayCarryBlock } from '../logic/topicvolratio/nextday-buy.js';
// ★★ [ABNORMAL-ALL 2026-11-13 用户口径] 监管异动是【显示层总约束】：历史日读定稿存档（v4）
//   时第三十四条规则层结果会被整个丢弃 ⇒ 上屏前统一叠加一次「空仓 + 全灰 + 不买」（⛔ 不改写存档）。
import { applyAbnormalOverlay, isAbnormalAllGray, buildAbnormalFactFromMaps } from '../logic/topicvolratio/abnormal-overlay.js';
// ★★ [PREV-REVERSAL-OVERLAY 2026-12-09 用户验收报障] 第四十五条（抢购高潮 · 反包未封板不买）的【显示层叠加】：
//   用户原话「金牛化工3月19日还是正常显示啊……也没有灰化」「每次你们改完……还是显示原来的样子，
//   也没确保新规则是否正常生效」。真库取证：那一天存档是 `rules_sig=v79`（本条上线前定的稿），
//   按「定稿不重算」的红线直接读存档 ⇒ 规则层再正确也上不了屏。
//   ⇒ 与第三十四条同一手法：上屏前按当日真实逐日数据再叠一遍（⛔ 不改存档、⛔ 不重选股）。
import { applyPrevReversalOverlay } from '../logic/topicvolratio/prev-reversal-overlay.js';
// ★★ [SINGLE-LIMITDOWN-OVERLAY 2026-12-10 用户口径] 第四十六条：历史日期显示层叠加（与 45 同款）
import { applySingleLimitDownOverlay } from '../logic/topicvolratio/single-limitdown-overlay.js';
// ★★ [SUBNEW-BAN 2026-12-24 用户口径] 第四十九条【次新股不选】：历史日期显示层叠加（与 46 同款）
import { applySubNewOverlay } from '../logic/topicvolratio/sub-new-overlay.js';
// ★★ [SUBNEW-BAN 2026-12-24 用户口径] 第四十九条的上市日期取值器（内存缓存，0 请求）
import { getListingDate } from '../data/stock-listing-date.js';
// ★★ [NEWDRAGON-HOLD-OVERLAY 2026-12-10 用户口径] 第三十七条：历史存档上的旧标签统一改写成「只持有 · 冲高就出」
import {
  applyNewDragonLifeOverlay,
  applyNewDragonLifeDeviationWarning
} from '../logic/topicvolratio/new-dragon-life.js';
// ★★ [ABN-DEV 2026-11-14 用户口径] 交易所官方「收盘价格涨跌幅偏离值」（10 日 +100% / 30 日 +200%）：
//   用户原话「现在我自己计算的 20 日涨幅 100% 股票成异动不是很准确，它要计算和大盘指数的偏值」
//   「这些在买点侧，也说明下，很重要，特别是竞价时，或者收盘后」。
//   ⇒ 与上面第三十四条**并存但不同尺子**：这里只做「解释性事实」的显示层叠加
//     （⛔ 不改选股结论、不改存档、不删票），判据与文案在 logic/auction/abnormal-deviation.js。
import { attachDeviationFacts } from '../logic/topicvolratio/deviation-overlay.js';
import { useAbnormalDeviation } from './useAbnormalDeviation.js';
// ★★ [TVRB-DATA-GATE 2026-11-04 用户口径 · 第七轮] 数据缺失 ⇒ 禁止选股（硬空仓）的判据。
//   与 buy-settle 是两件事：那个管「还没到、等几秒」；这个管「根本不会有、必须直接给结论」。
import { resolveBuyDataGate, TVRB_DATA_GATE_NONE } from '../logic/topicvolratio/buy-data-gate.js';
// ★★ [BUY-SETTLE-2 2026-10-31 用户口径 · 第三版] 买点侧「选股结果稳定期」判据：
//   白名单式枚举（第一版挡 1 项、第二版挡 8 项）**注定会漏** —— 买点侧还吃全局内存里的
//   题材库 / 竞价行 / 量比缓存 / 昨日名册 / 灰行来源 / 20 日涨幅前五 …… 每一项到货都可能换票。
//   ⇒ 改为【结果侧】：选股指纹连续 BUY_QUIET_MS 不被推翻才放行；之后再被推翻就重新挂占位。
//   @see logic/topicvolratio/buy-quiesce.js（为什么这样做、三条红线都在那里）
import { createBuyQuiesce, buildBuySelectionSig, BUY_QUIET_MS } from '../logic/topicvolratio/buy-quiesce.js';
// ★★ [NET-QUIET 2026-10-31 用户口径 · 第四版] 买点侧「上游还在读吗」的唯一判据：
//   `netIdle` = 在途归零 **且持续 NET_IDLE_MS 没有新请求** ⇒ 这一整批真的读完了 ⇒ 结论已定。
//   前三版都在赌「等一段时间就齐了」（6s 宽限 / 1.5s 稳定期），实测 10-30 的
//   auction_watchlist 到 +17.9s、market_metrics 到 +23.7s —— 赌注必然输。
//   ⚠️ 不许退回「只看瞬时在途数」：数据是分批起跑的，波与波之间会瞬时归零，
//     瞬时判据会在中途放行（实测放行后一波到货就换票）。
//   @see data/net-activity.js（为什么用排除列表、为什么不算 auth/realtime、为什么必须持续）
import { netInflight, netIdle, netStalled, netHardStalled, netLastDoneAt, NET_STALL_MS, NET_HARD_MS, markNetLoadWindow } from '../data/net-activity.js';
// ★★ [NET-QUIET 2026-10-31 · 第四版补] 「当日正式名单装载了没有」的唯一判据（Data 层已有，⛔ 别另写）。
//   为什么必须加它：20s 兜底放行**不等于**数据到了 —— 实测某一轮 26s 时折叠标题还是「选股 2 只」
//   （名单那一条请求耗时 14.2s，兜底放行时它还在途）。⇒ 超时只能作为「准放行」，
//   还要名单真的装载过才放（判据只增不减，按日期）。
import { _isAuctionWatchlistIndexReady } from '../data/watchlist-and-metrics.js';
// ★★ [CORE-CAT 2026-10-22 用户口径] 题材【大类】归一：
//   getCoreTopics() = 核心管理里那张表（用户「我在核心管理里把文化传媒放到 AI应用 那个大类了」）；
//   getCoreTopicsVersion() = 响应式版本号（云端加载完成 / 用户改完核心词 ⇒ computed 自动重算）。
//   ⛔ 规则层拿到的永远是「数组」而不是「自己去读表」（§5 Data 层职责）。
import { getCoreTopics, getCoreTopicsForDate, getCoreTopicsVersion, isCoreTopicsCloudLoaded, getHiddenTopicTokensForDate, getTempCoreWindowsForDate, getTopicGroups } from '../logic/topic/rules.js';
// ★★ [TOPIC-SOURCE 2026-12-03 用户报障] 题材分组的唯一真相 = 早盘竞价看板题材 toggle 的统计条：
//   那个统计条就是对 `getTopicGroups(正式名单, 当日)` 的成员数 / 一字数 + 平均竞价量比 ⇒ 这里直接复用同一份分组。
import { getTodayGroupList } from '../logic/auction/auction-helpers.js';
// [TEMP-CORE-SCOPE 2026-11-27] 老题材取词后按展示日隔离临时词（题材库并集缓存没有日期维度）
import { filterHiddenTopicText } from '../logic/topic/temp-core-topic.js';
// [TEMP-CORE 2026-11-17] 临时核心词：只在输入侧按当日换一张词表（规则 〇·a）
import { getTempCoreTopicsToken, isTempCoreTopicsLoaded } from '../data/temp-core-topics.js';
import { makeCoreTopicResolver } from '../logic/topic/core-category.js';
// ★★ [BUY-SETTLE-2 2026-10-31 用户口径] 题材库（stock_topics）「就绪了吗」——
//   买点侧门控的输入之一。判据语义见其 JSDoc：**为空即「题材分类结果不可信」**（§10 读取失败 ≠ 空）。
//   ⛔ 别用 isCloudTopicsLoaded（那个回答的是「现在写回云端安全吗」，两个判据用途不同）。
import { isTopicLibraryReady, isCloudTopicsLoaded, getTopicLibraryDigest, getTopicLibraryVersion, getManualTopicEdit, lookupTopicsByName, buildTopicCache, isHotDerivedTopicsReady } from '../data/stock-topics.js';
// ★ 分笔：与「分笔买卖」看板【同一份取数编排 + 同一份逐行实现】（§6 单一真相，⛔ 不另写一份）
import { decorateTickRow } from '../logic/tick/tick-minute.js';
import {
  tickMinuteDate,
  tickMinuteMap,
  tickMinuteAttempted,
  tickMinuteSkipMap,
  tickMinuteError,
  tickMinuteLoading,
  loadTickMinute,
  ensureTickMinute,
  refreshTickMinute,
  resetTickMinuteTransient,
  isTickMinuteReadable
} from '../logic/tick/tick-minute-store.js';
// ⛔ 刻意【不引入】tick-minute-store#stopTickMinuteRetry：那是整份 store 的定时重试，
//    「分笔买卖」看板也持有同一份 ⇒ 本看板卸载时调它会误伤那个看板（见下面 onUnmounted 的注释）。

/** 稳定的空集合 / 空 Map（避免每次 computed 都 new 一个 → 白白触发下游重算） */
const EMPTY_SET = new Set();
const EMPTY_MAP = new Map();

/**
 * ★★ [BUY-PCT-GATE 2026-10-31] 「9:26 竞价口径未就绪 ⇒ 买点侧先不出票」这条门控的日志去重标记
 * （记最近一次打过的日期）。
 * ⚠️ data computed 在等待期间会因其它依赖变化重算多次 ⇒ 每帧打一条会把 `_dbgLog` 那 200 条
 *    环形缓冲冲掉、把真正有用的现场挤出去（排查时就抓瞎了）。⛔ 别去掉这个去重。
 */
let _settleLogged = '';
/**
 * ★★ [TVRB-DATA-GATE 2026-11-04] 「数据缺失 ⇒ 不选股」的日志去重键（日期 + 缺项）。
 * 与 `_settleLogged` 同一理由：data computed 会反复重算，每帧打一条会把环形缓冲冲掉。
 */
let _dataGateLogged = '';

/**
 * 分笔取数失败后的一次性重试延迟（ms）。
 *
 * ⚠️ 为什么本看板要自己排一次重试：tick-minute-store 与「分笔买卖」看板共用，
 *    而那次抓取有 20s 的最小间隔闸门（MIN_INTERVAL_MS）。两个看板的【目标票不同】时，
 *    先跑的那个会把闸门占掉 ⇒ 后跑的这个当场抓不到。
 *    ⇒ 这里等闸门过了（25s）再试一次，把本看板自己的票补上。
 *    ⛔ 不会因此多烧额度：store 里同一日最多抓 5 次、且同一日同一票抓过就跳过（§32/§36）。
 */
const TVRB_TICK_RETRY_MS = 25000;
/** 最多重试几次（够跨过闸门即可；再多就是异常，交给用户点刷新 / 红字提示） */
const TVRB_TICK_RETRY_MAX = 3;

/**
 * ★ [DATA-INCOMPLETE 2026-11-04 用户口径]
 *   「如果没有数据，你就新增一个提示，数据不全，没法选票，这个不就是更清晰了」
 *
 * 为什么需要一句固定文案：旧兜底是「暂无数据」——用户看到这四个字无法判断
 * （是没跑？在算？接口挂了？），也不知道要不要等 / 要不要刷新。
 * 现在直接说清三件事：① 现在不能选票 ② 原因是数据不全 ③ 补齐后会自动出结果。
 * ⚠️ 它只用于「确实没数据」的兜底；⛔ 绝不拿它冒充「今天空仓」（§10 两态不混）。
 */
const DATA_INCOMPLETE_TEXT = '数据不全，暂时没法选票 —— 当日竞价数据（竞价量/竞价量比/区间涨幅）还没齐。'
  + '云端会在 9:27 自动补齐（9:30 开盘前），补齐后这里会自动出结果，不用刷新页面。';

/** §10：任何一次「未就绪 / 失败」都要【可见】，绝不静默成「今天没有入选股票」 */
function _empty(reason) {
  return {
    ready: false,
    reason: reason,
    plan: {
      topics: [], blocks: [], buy: null, sell: [], excludedTopics: [], notes: [],
      pickCount: 0, buyNames: new Set(),
      // ⛔ 未就绪 / 计算失败时【绝不给空仓结论】：那会拿「没数据」当「量比太低」用（§10）。
      //    形状仍保留，值 = 冻结的「不提示」，引用稳定（§19）。
      cashAlert: TVRB_CASH_ALERT_NONE,
      // ★ [EBB 2026-10-13] 未就绪时【不是退潮日】（null）—— ⛔ 绝不因为「没算出来」就说今天退潮（§10）
      ebb: null,
      // ★ [EBB-R8 2026-10-14] 形状与真实 plan 一致（§10 未就绪时不给「唯一买点」、也不给落库行）
      ebbBuy: null,
      ebbDayRow: null,
      // ★★ [WEAK-HUDDLE 2026-10-27] 未就绪时同样不给「弱势切抱团」买点（§10 未就绪 ≠ 今天没有抱团票）
      weakHuddle: null,
      // ★★ [CATCH-UP 2026-10-27] 第三十一条同理（§10 未就绪 ≠ 今天没有补涨题材）
      catchUp: null,
      // ★★ [BUY-PCT-GATE 2026-10-31] 形状与真实 plan 一致（未就绪时不是「口径确认中」，
      //   而是整张计划都没算出来 —— 那两种状态的文案不能混，§10）
      buyPending: false
    }
  };
}

/** 分笔抓不了的原因 → 只取【本日】的那些（store 里的 key 形如 `${date}|${name}`，与 useTickBoard 同款） */
function _skipMapOf(date) {
  const out = new Map();
  tickMinuteSkipMap.value.forEach(function(v, k) {
    const i = k.indexOf('|');
    if (i === date.length && k.slice(0, i) === date) out.set(k.slice(i + 1), v);
  });
  return out;
}

/**
 * ★★ [ABN-TB 2026-11-17 用户口径] 票名 → 该票的【全部题材段】（逗号连接），供第三十四条延伸
 * 「异动第三天 ⇒ 同题材禁入」做【票级】认亲（块标题只是大类，票可能挂在别的块里）。
 *
 * ⚠️ 数据来源 = 共享题材库 `stock_topics`（用户口径「题材库 = 权威」，[TOPIC-LIB-FIRST]）——
 *   ⛔ 不读当日 note：那是「那一天的分组结果」，用它等于拿结果去验结果（§6 单一真相）。
 * §10：库还没建好 ⇒ 先建一次（幂等、纯内存）；仍然查不到 ⇒ 返回空串（该票不参与票级命判，
 *   但【块级】判据照常生效 —— ⛔ 不因为一只票查不到库就把整条规则关掉）。
 */
/**
 * ★★ [TEMP-CORE-SCOPE-2 2026-11-27 用户报障] 退潮行【落库的题材串】也来自跨日期并集
 * （`collectDecisionData._libTopicOf` 读 stock_topics + buildTopicCache 并入近 66 天 note）⇒
 * 11-18 才建的临时词「羊字辈」早就写在 11-04 / 11-13 那几行的 leader_topic 里。
 * 不按【该行日期】过滤，第二十八条仍会把字辈线当退潮题材，写出
 * 「【羊字辈】（老龙一 东方海洋）二次确认退潮后第 2 个交易日 = 切换日」。
 * ⚠️ 只过滤读取值（显示 / 派生），⛔ 不改 tvrb_ebb_days 表（§11）。
 * @param {string} date 该退潮行所属交易日
 * @param {string} topic 落库题材串
 * @returns {string}
 */
function _ebbTopicOnDate(date, topic) {
  const raw = String(topic == null ? '' : topic);
  if (!raw) return raw;
  const ht = getHiddenTopicTokensForDate(date);
  return ht.size > 0 ? filterHiddenTopicText(raw, ht) : raw;
}

/**
 * ★★ [EBB-TOPIC-MEMBER 2026-11-27] 票名 ⇒ 该票题材串，且按【展示日】隔离临时题材词。
 *
 * 题材库（stock_topics + 近 66 天 note 并集）是跨日期的：11-18 才建的临时词「羊字辈」会出现在
 * 11-16 的票题材串里。第二十条的【题材字段级】排除一旦吃到这种回灌，就会把当时根本不存在的
 * 退潮题材字段当成命中 ⇒ 误杀。⇒ 与 `_ebbTopicOnDate` 同一条口径：只过滤读取值（§11 不改库）。
 *
 * @param {string} date 展示的交易日
 * @returns {(name:string)=>string}
 */
function _tvrbStockTopicsOfDate(date) {
  return function(name) {
    const raw = _tvrbStockTopicsText(name);
    if (!raw) return raw;
    return _ebbTopicOnDate(date, raw);
  };
}

/**
 * ★★ [EBB-TOPIC-TEMP 2026-11-27 用户口径] 展示日【当日生效】的临时题材词（第二十条禁买集合的一半）。
 *
 * 用户原话：「你还要看总龙有没有临时题材刚好在这个时间节点建立，如果有那么这个临时题材和票也受到牵连，
 *   是不能选的……要牵连到大类的，也就是核心词农业包含的同义词都灰掉，不单是题材灰，包含的股票也是要灰的」。
 * ⇒ 取词走 `getTempCoreWindowsForDate`（ui-bridge 注册的 resolver，与分组层 / 标签层同一个来源，§6）：
 *   只出【窗口内生效】的临时词 —— 11-16 有「东方」（11-12 设置、3 个交易日），
 *   11-18 才建的「羊字辈」在 11-16 不会出现。
 * ⛔ 本函数只回答「当天有哪些临时词」，要不要牵连由规则层 `ebbBanTopicsOf` 判（总龙题材串沾不沾）。
 *
 * @param {string} date 展示的交易日
 * @returns {string[]} 临时词 + 同义词（去重）
 */
function _tempTopicTokensOf(date) {
  const out = [];
  const push = function(t) {
    const v = String(t === null || t === undefined ? '' : t).trim();
    if (v && out.indexOf(v) < 0) out.push(v);
  };
  getTempCoreWindowsForDate(date).forEach(function(w) {
    push(w && w.name);
    (Array.isArray(w && w.synonyms) ? w.synonyms : []).forEach(push);
  });
  return out;
}

function _tvrbStockTopicsText(name) {
  const nm = String(name || '').trim();
  if (!nm) return '';
  try {
    let set = lookupTopicsByName(nm);
    if (!set || set.size === 0) {
      buildTopicCache();                    // 幂等：已建过直接返回同一份
      set = lookupTopicsByName(nm);
    }
    if (!set || set.size === 0) return '';
    const arr = [];
    set.forEach(function(t) {
      const v = String(t === null || t === undefined ? '' : t).trim();
      if (v && arr.indexOf(v) < 0) arr.push(v);
    });
    arr.sort();                             // 确定性顺序（§6 不随 Set 插入序漂移）
    return arr.join(',');
  } catch (e) {
    return '';                              // 题材库不可用 ⇒ 如实空串，退回块级判据（§10）
  }
}

export function useTopicVolRatioBoard() {
  const uiStore = useUiStore();
  const currentDate = computed(() => uiStore.currentDate);

  // 规则面板文案（与判定同处一处：topic-vol-ratio-rules.js，§6）
  const rulesLines = computed(() => buildTvrbRulesLines());

  // 纯展示态（§34）
  // ★★ [DEFAULT-EXPANDED 2026-12-03 用户报障「题材量比加载不出来」] 核心看板默认【展开】，
  //   打开即见选股明细（用户口径：有数据却默认不显示 = 加载不出来）。保留 toggle 手动收起能力。
  //   旧口径（2026-10-24「默认收起」）已被本轮用户新口径取代。
  const expanded = ref(true);
  const rulesOpen = ref(false);
  // 「简洁」开关：打开后只留【题材行 + 股票行 + 行内标签】，隐藏解释性文字；
  // 默认【打开】（与决策看板一致，早盘快速浏览）。实际隐藏由 tvrb-compact 的 CSS 完成。
  const compactOpen = ref(true);

  // 「分笔明细」面板的展开态：Set<股票名>（买点 / 卖点两侧共用同一个开关 ——
  //   同一只票在两处是同一个开关，与分笔看板 penOpenSet 同一范式）。
  // 用名字而不是下标（翻页 / 刷新后下标会漂移）；换【引用】驱动重渲染（§20 不做 deep watch）。
  const penOpenSet = ref(new Set());

  // ★★ [DEV-TREND 2026-11-28 用户口径] 「官方偏离值 5 日趋势图」的展开态：Set<股票名>（买卖两侧共用）。
  //   默认【收起】= 空 Set ⇒ 零请求、零 DOM、零计算；只有点了 10日/30日偏离徽标才展开。
  //   与 penOpenSet 同一范式：用名字而不是下标，换【引用】驱动重渲染（⛔ 不做 deep watch）。
  const devTrendOpenSet = ref(new Set());

  // 手动版本号：auction 数据刷新后 bump，让下面的 computed 重跑一次（见文件头 §17 注释）。
  const version = ref(0);
  const errorText = ref('');

  /**
   * ★ [EBB 2026-10-13 第五轮] 上一交易日的十日涨幅（Map&lt;股票名,{pct}&gt;）。
   *
   * 为什么要有它：退潮首日规则要算【市场总龙 = 昨日十日涨幅第一】。当日涨幅算不出来
   *   （早上还没收盘），停牌票当天更是读不到 ⇒ 只能按 prevDate 从 stock_range_pct 读回昨日那份。
   *
   * ⚠️ 它是【异步】读回来的，而下面的 data 是【同步 computed】（computed 里不能 await）⇒
   *   这里先读好放进 ref，data 里 `void prevRangeMap.value` 显式声明依赖：读到之后 computed
   *   自动重跑一次，退潮规则这才生效。⛔ 在此之前 ebbCtx.ready=false ⇒ 退潮规则不生效（§10）。
   * ⚠️ 失败 ⇒ 保持 null（退潮规则本次不生效），⛔ 绝不退化成「今天没有总龙」（那是 §10 红线）。
   */
  const prevRangeMap = ref(null);
  const prevRangeDate = ref('');
  /**
   * ★★ [BUY-SETTLE 2026-10-31] 昨日十日涨幅「读过」的日期（**成功或失败都记**）。
   *
   * 🔴 为什么要单独一格：`prevRangeDate` 只在【成功且非空】时才写（见下面 watch 里的 then），
   *   失败分支连日期都不记 ⇒ 这条链既「永远不落地」（买点侧门控会永久挂起），
   *   又会因为 `if (!(prevRangeDate===pd && map))` 恒成立而在每次重算时**重复打接口**。
   *   ⛔ 不去改 `prevRangeDate` 的既有语义（那是「有没有可用数据」，退潮规则靠它判 §10），
   *      而是另加一格「有没有结论」—— 两者含义不同，§6 不合并。
   */
  const prevRangeTriedDate = ref('');
  /**
   * ★★ [ABNORMAL-10D 2026-11-13 用户口径] 第三十四条【监管异动】要的【昨日 · 9:26 竞价口径】十日涨幅。
   *
   * 用户原话：「东方海洋，昨天竞价口径就超过 100% 了，属于严重异动了……总龙一异动次日……要提示空仓」。
   * ⇒ 「异动次日」判的是【昨天】那一天，且用户点明是【竞价口径】—— 而 `prevRangeMap` 是
   *   `stock_range_pct`（收盘口径，15:00 后换过腿的那一份）。
   *   `readAuctionLegRangeMap(prevDate)` 才是「昨天 9:26 那一刻」的十日涨幅（T 腿反解回竞价口径，
   *   与买点侧今日选股同一个函数、同一把尺子，§6）。
   *
   * ⚠️ 读不到 ⇒ null ⇒ 规则层退回「昨日收盘口径」并在文案里写明（§10 口径不许含糊），
   *    ⛔ 绝不静默拿收盘口径冒充竞价口径。
   * ⚠️ 纯只读（`stock_range_pct` + `market_metrics`，两次 REST，会话缓存 + 单飞，§32），
   *    不消耗猫抓额度、不发任何上游请求。
   * ⚠️ 日期核对红线（与上面两份 rangeMap 同一条）：只认【日期对得上】的那份。
   */
  const prevAuctionLeg10 = ref(null);
  const prevAuctionLeg10Date = ref('');
  /**
   * ★★ [ABN-TB 2026-11-17 用户口径 / ABN-TB-MKTDRAGON 2026-11-26 修订]
   *   第三十四条【延伸】「异动后的第三天 ⇒ 同题材禁入」的两份输入：
   *   `abnPrev2Leader` = 【前两个交易日】的**市龙一**（9:26 竞价口径 30 日涨幅第 1 名·主板，
   *                     `buildTvrbAuctionBoard30` 同一把尺子，§6）—— 它是本延伸分支的【唯一】触发源；
   *   `abnPrev2Notes`  = 【前两个交易日】竞价名单每行的 note（`auction_watchlist`，一次 REST）——
   *                     用来取出触发源当天的【细分题材串】，例：11-12 东方海洋 =
   *                     `10.02%(水产品,农业,东方,羊字辈)` ⇒ 这就是用户点名的「它题材的股票」。
   *   ⚠️ 为什么是「前两个交易日」而不是「上一个」：用户口径「次日本来现在的规则不能买，不变，
   *     在第三天都不能买它题材的股票」—— 次日由第三十四条原口径（全场空仓）负责，
   *     本条只在 D+2（= 前两个交易日那次异动）生效，D+3 起自动不生效（「第四天按正常流程走」）。
   *   ⚠️ 为什么触发源必须是市龙一：11-24 北纬科技 10日偏离 +100.11% 越线，但它不是市龙一
   *     （市龙一 = 冰山冷热，未越线）⇒ 用户口径「这只是个股异动行为，不能影响题材」。
   *     ⛔ 旧实现取「D-2 十日涨幅最高票」= 把个股异动误升格，2026-11-26 已废除。
   *   ⚠️ 日期核对红线（与上面两份 rangeMap 同一条）：只认【日期对得上】的那份（§10 不拿旧日期顶替）。
   *   ⚠️ 纯只读：30 日榜两份读取器 + 名单 1 次，全部会话缓存 + 单飞（§32），
   *     不消耗猫抓额度、不发任何上游请求。
   */
  const abnPrev2Leader = ref(null);
  const abnPrev2LeaderDate = ref('');
  const abnPrev2Notes = ref(null);
  const abnPrev2NoteDate = ref('');
  /**
   * ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条【弱势市场补涨票】的两份输入：
   *   · `r30WeakTodayMap`  = 展示日 30日涨幅 **9:25 竞价口径** 全市场 Map（name -> {pct, days}，`readAuctionLegRange30Pct`）；
   *   · `r30WeakPrevPcts`  = 上一交易日 **收盘口径** 30 日涨幅 全市场数值 Map（name -> number，
   *                          `ensurePrevRankTable(pd,'close','r30').pcts`）—— 排名变化的基准腿；
   *   `*Date` = 读过（成功或失败都记）的日期 ⇒ 门控 `resolveBuySettle` 据此放行（§10 不把买点侧永久锁死）。
   *   ⚠️ 日期核对红线（与上面几份跨日输入同一条）：只认【日期对得上】的那份，⛔ 不拿旧日期顶替。
   */
  const r30WeakTodayMap = ref(null);
  const r30WeakTodayDate = ref('');
  const r30WeakPrevPcts = ref(null);
  const r30WeakPrevDate = ref('');
  /**
   * ★★ [BUY-PUBLISH 2026-10-31 · 第五版] 这里**原来是一个 `gateGraceDate` 宽限日期（6s → 12s）**：
   *   `range20Settled: hasRange20LeadersVerdictForDate(d) || gateGraceDate.value === d`
   *   —— 到点就**明知数据没到也强行当成就绪**，直接把半成品放上屏；数据真到货后规则层重判，
   *   票当场被收回。实测 10-30 的「+19s 两只 → +21s 改判 → +26s 一只」全部发生在这条宽限之后。
   *
   * 🔴 结论：**「等太久了」不能作为「数据到了」的替代品。** 宽限本身就是跳变的直接成因，
   *   所以整块删除（连同 `_slowGateMissing` / `_gateGraceTimer`）。现在的兜底改走两条正交的路：
   *     · 完备就放行（`resolveBuySettle` 全齐）—— 正常路径，实测 +26s；
   *     · 真读不出来（网络侧 30s 硬兜底）—— 放行 + 头部警示 + **立即定稿**（见 `_buyPublished`）。
   *   两条路都不会让屏幕上的票再变。
   */
  /**
   * ★ [EBB-R8 2026-10-14] 上一交易日在 tvrb_ebb_days 里【落库的退潮判定】那一行。
   *
   * 作用：detectEbbDay 的【首日】闸门读它 —— 昨天同一只总龙已经退潮 ⇒ 今天不算首日、规则不生效。
   * 缺省（表不存在 / 那天没打开过看板）⇒ 规则层自动退化为「用昨日行情行推断」，再取不到按首日处理。
   * ⚠️ 读失败也保持 null（走退路），但必须留痕（§10 失败可见）；⛔ 绝不因此把 ebb 关掉。
   */
  const prevEbbDay = ref(null);
  const prevEbbDayDate = ref('');
  /**
   * ★ [EBB-R20 2026-10-20] 近 12 个交易日的退潮判定落库行（tvrb_ebb_days）。
   *
   * 作用：detectEbbDay 的【首次 / 二次确认 / 无第三次】事件计数 ——
   *   近 10 个交易日里同题材的退潮事件 0 次 ⇒ 首次、1 次 ⇒ 二次确认、≥2 次 ⇒ 不触发。
   *   多取 2 天只用来判「连续退潮日合并成一次事件」（每行带 prevDate，日期链在这里算好注入，
   *   ⛔ 不把 getPreviousTradingDay 拖进规则层的纯函数 —— 与 _ebbCtxOf 的 prevDate 同一范式）。
   * ⚠️ 读失败 ⇒ 置空数组（按 0 次事件 = 首次处理，与「取不到就按可触发」的用户拍板一致），但必须留痕。
   */
  const ebbHistory = ref([]);
  const ebbHistoryDate = ref('');
  /**
   * ★ [EBB-20D 2026-10-22 用户口径] 事件窗口起点 = 第 EBB_EVENT_WINDOW_DAYS 个交易日的日期。
   *
   * 为什么要单独传：落库表是【按天写】的（没开看板的日子没有行），所以规则层不能拿
   * 「ebbHistory 里最后 20 条」当窗口 —— 实测 20 个交易日只有 7 行，那样会横跨 40 多个交易日、
   * 把窗口外的事件也数进来。⇒ 由本处（手上有交易日历）算好日期下界注入。
   */
  const ebbHistoryFrom = ref('');
  /**
   * ★★ [SWITCH 2026-10-22 用户口径] 第二十八条「切换日」的两个输入（异步读回）：
   *   · top5HistEver     = 近 20 个交易日【上过 20日涨幅前五】的股票名集合（判「首次上榜」的唯一输入）；
   *   · top5HistDays     = 历史榜实际覆盖天数（只用于说明文案，⛔ 不参与判定）。
   *
   * 为什么要有它：用户口径「20个交易日内……这只股票名称有没有上榜？今天是不是首次上榜前五？」
   *   —— 这是【历史每日榜】的问题，前端内存里只有当天那份（切日期就换掉）⇒ 必须回库读
   *   `stock_range20_pct` 的过去 N 天（data/range20-top5-history.js，一次 in 查询 + 会话缓存）。
   *
   * ⚠️ 只在【真的可能是切换日】时才去读（判据复用 detectSwitchDay，与规则层同一把尺子 §6）——
   *   普通日子多一次 REST 请求纯属浪费（§32）。
   * ⚠️ 读失败 ⇒ top5HistEver=null ⇒ 规则层【判不出】⇒ 不收紧 + 说明区如实写原因（§10，绝不猜「首次」）。
   */
  const top5HistEver = ref(null);
  const top5HistDays = ref(0);
  const top5HistDate = ref('');
  /** 单飞：date -> Promise（切日期/重复触发不并发跑两遍，§32） */
  const _top5HistInflight = new Map();

  /**
   * 确保某展示日的「近 20 个交易日 20日涨幅前五榜」已读回（幂等 / 单飞 / 会话缓存）。
   * ⛔ 只读【今天之前】的交易日：今天的榜由 ebbCtx.top5 提供，混进来会把新龙自己也算成「上过榜」。
   * @param {string} d 展示日 YYYY-MM-DD
   */
  function ensureTop5History(d) {
    if (!d) return;
    if (top5HistDate.value === d) return;                 // 该日已读过（成功或失败都已定论）
    if (_top5HistInflight.has(d)) return;
    const dates = [];
    let cur = d;
    for (let i = 0; i < NEW_DRAGON_LOOKBACK_DAYS; i++) {
      cur = getPreviousTradingDay(cur);
      if (!cur) break;
      dates.push(cur);
    }
    if (dates.length === 0) {
      top5HistEver.value = null; top5HistDays.value = 0; top5HistDate.value = d;
      return;
    }
    const p = readTop5History(dates).then(function(hist) {
      if (currentDate.value !== d) return;                // 竞态保护：期间切了日期 ⇒ 丢弃
      top5HistEver.value = everInTop5Set(hist);
      top5HistDays.value = Number(hist && hist.days) || 0;
      top5HistDate.value = d;
    }).catch(function(e) {
      if (currentDate.value !== d) return;
      // §10：读失败 ⇒ 集合置 null（= 判不出「是否首次上榜」）⇒ 规则层不收紧，且说明可见
      console.warn('[TVRB] 20日涨幅历史榜读取失败，切换日新龙判定本次不生效:', e && e.message);
      top5HistEver.value = null;
      top5HistDays.value = 0;
      top5HistDate.value = d;
    }).finally(function() {
      if (_top5HistInflight.get(d) === p) _top5HistInflight.delete(d);
    });
    _top5HistInflight.set(d, p);
  }
  /**
   * ★★ [LEADER-FIRST-TOPIC 2026-11-12 用户口径] 第二十八条「老题材（大类）」的唯一取数入口。
   *
   * 用户原话（逐字）：
   *   「提到题材的时候要说大类，你说农业（老龙一 东方海洋），要考究东方海洋的大类，首先要确定它
   *    老龙一霸榜的题材是什么，从第一次霸榜总龙一开始，你检索下历史20个交易日，它第一次霸榜总龙一
   *    是不是在11月4日，当时20日涨幅竞价口径，羊字辈就有5只……确定是羊字辈的题材。你在11月12日看来，
   *    这个就是作为老题材……而不是你说的农业」
   *
   * ⇒ 输入 = ① 近 20 个交易日的【每日竞价口径 20日涨幅榜】（回库读原始行，**一次 in 查询**）；
   *          ② 题材库（股票名 → 题材串，组合式持有，规则层不读库 §5）；
   *   输出 = `{ready, firstDate, topic, count, members, leaderDays, ...}` ⇒ 注入规则层
   *          `oldLeaderTopic`（规则层只读、不重算，§4 / §6）。
   *
   * ⚠️ §10：读失败 / 判不出首霸日 ⇒ `null`（规则层退回退潮行落库的题材，并在说明里如实标注），
   *    ⛔ 绝不拿「没读到」当成「它没霸榜过」。
   * ⚠️ §32：只在【真的可能是切换日】时才去读（与 `ensureTop5History` 同一道闸门）；
   *    Data 层按【单日】缓存，切日期只补没读过的日期。
   * @param {string} d 展示日 YYYY-MM-DD
   * @param {string} leaderName 退潮那一行上的老龙一
   */
  const leaderFirstTopic = ref(null);
  const leaderFirstTopicDate = ref('');
  /** 单飞：date -> Promise */
  const _lftInflight = new Map();

  function ensureLeaderFirstTopic(d, leaderName) {
    const nm = String(leaderName || '').trim();
    if (!d || !nm) return;
    if (leaderFirstTopicDate.value === d) return;          // 该日已读过（成功或失败都已定论）
    if (_lftInflight.has(d)) return;
    const dates = [];
    let cur = d;
    for (let i = 0; i < LEADER_FIRST_TOPIC_WINDOW_DAYS; i++) {
      cur = getPreviousTradingDay(cur);
      if (!cur) break;
      dates.push(cur);
    }
    if (dates.length === 0) {
      leaderFirstTopic.value = null;
      leaderFirstTopicDate.value = d;
      return;
    }
    const p = readLeaderRankInputsForDates(dates).then(function(inputs) {
      if (currentDate.value !== d) return;                 // 竞态保护：期间切了日期 ⇒ 丢弃
      // 题材库：股票名 → 题材串。库还没建好 ⇒ 现建一次（⛔ 不因此静默退化成「没有题材」）。
      // ★★ [TEMP-CORE-SCOPE 2026-11-27 用户口径] 但这个并集缓存【没有日期维度】
      //   （stock_topics 一票一行、跨日期共享；scanDataSourceForTopics 还会并进近 66 天全部 note）
      //   ⇒ 11-18 才建的临时词「羊字辈」会回灌到 11-04 的榜里，被当成老题材写进 11-12 的选择理由。
      //   修法：取词后先按【展示日】的临时题材隔离表过滤（不生效的临时词一律不算数），
      //   ⛔ 不改库、不改 note（与 getTopicGroups / getTopicsDisplay 同一口径）。
      const __hiddenToks = getHiddenTopicTokensForDate(d);
      let cacheTried = false;
      const topicOf = function(name) {
        let set = lookupTopicsByName(name);
        if (!set && !cacheTried) {
          cacheTried = true;
          try { buildTopicCache(); } catch (e) { /* 题材库不可用 ⇒ 按判不出处理 */ }
          set = lookupTopicsByName(name);
        }
        const raw = (set && set.size > 0) ? Array.from(set).join(',') : '';
        return (raw && __hiddenToks.size > 0) ? filterHiddenTopicText(raw, __hiddenToks) : raw;
      };
      const res = detectLeaderFirstTopic(inputs, nm, {
        topicOf: topicOf,
        // ★ 核心词（大类）归一：用户原话「我会随时改核心词……你提就要提核心词（大类）」
        // [TEMP-CORE] 老题材也按【该日】有效词表归一（历史补录临时词时，老题材跟着变）
        coreRes: makeCoreTopicResolver(getCoreTopicsForDate(d)),
        windowDays: LEADER_FIRST_TOPIC_WINDOW_DAYS
      });
      leaderFirstTopic.value = res;
      leaderFirstTopicDate.value = d;
      if (res && res.ready) {
        console.info('[TVRB] 老题材（大类）= ' + res.topic + '（' + nm + ' 首霸总龙一 ' + res.firstDate +
          '，当天 ' + res.count + ' 只，窗口内霸榜 ' + res.leaderDays + ' 天）');
      } else if (res) {
        console.warn('[TVRB] 老题材判不出（' + res.reason + '）⇒ 暂用退潮行落库题材');
      }
    }).catch(function(e) {
      if (currentDate.value !== d) return;
      // §10：读失败 ⇒ null（规则层退回落库题材 + 说明可见），⛔ 不伪造首霸日
      console.warn('[TVRB] 老题材（首次霸榜总日）读取失败，暂用退潮行落库题材:', e && e.message);
      leaderFirstTopic.value = null;
      leaderFirstTopicDate.value = d;
    }).finally(function() {
      if (_lftInflight.get(d) === p) _lftInflight.delete(d);
    });
    _lftInflight.set(d, p);
  }
  /**
   * ★★ [R10-BACKUP 2026-10-24 用户口径] 第二十九条「十日涨幅候补」的【在列次数】（10 日窗口）。
   *
   * 为什么要它：候补优先级是「首次在列（1 次）> 二次在列（2 次）」，而「在列」= 该票在这 10 个
   *   交易日的早盘竞价名单里出现过几次 —— 这是【历史逐日名单】的问题，前端内存里只有当天那一份
   *   ⇒ 只能读预计算表 auction_presence（data/auction-presence.js，会话缓存 + 单飞 + 失败冷却）。
   *
   * ⚠️ 会话缓存 / 单飞 / 冷却都在 Data 层（§5），本文件只负责【什么时候去要】+ 竞态保护。
   * ⚠️ §10：读失败 / 表里没这一天 ⇒ range10Presence = null ⇒ 规则层【判不出】⇒ 候补不出现，
   *   说明区会写出原因（⛔ 绝不把「没数据」当成「0 次在列」更不当成「今天空仓」）。
   */
  const range10Presence = ref(null);
  /**
   * ★★ [CASE-1123-HAILI 2026-11-26 用户报障] `range10PresenceDate` = **真数据就绪**的日期，
   *   ⛔ 不再表示「已经问过一次」。旧实现无论成功失败都置它 ⇒ 买点侧定稿门控第⑦项误判就绪 ⇒
   *   09:27 放行定稿（当时 `auction_presence` 当天行还没产出 ⇒ 第二十九条判不出），
   *   09:30/15:05 cron 写入后只要重算一次，结论就翻脸 —— 用户原话：
   *   「我之前当天都没见这个买点侧有这只股票啊，现在怎么又冒出来了」。
   *   ⇒ 现在只有 `rec && coveredDays > 0` 才置位；空结果只记 `range10PresenceTried`（供重试用）。
   */
  const range10PresenceDate = ref('');
  /** 已经问过一次的日期（防止并发重复请求；空结果 + 早盘窗口内会定时重试） */
  const range10PresenceTried = ref('');
  let _presenceTimer = null;
  let _presenceTryLeft = 0;
  function _stopPresenceWait() {
    if (_presenceTimer) { clearTimeout(_presenceTimer); _presenceTimer = null; }
  }
  /** §10 放行判据：历史日（表里本来就没有未来数据）/ 今天已过 09:35 ⇒ 不再等，如实按「判不出」放行 */
  function _presenceGaveUp(d) {
    if (!d) return true;
    if (String(d) !== _bjToday()) return true;
    return beijingNowHHMM() >= '09:35';
  }
  function ensureRange10Presence(d, _retry) {
    if (!d) return;
    const hit = getPresenceForDate(d, PRESENCE_WINDOW_10);
    if (hit && Number(hit.coveredDays) > 0) {
      _stopPresenceWait();
      range10Presence.value = hit;
      range10PresenceDate.value = d;
      range10PresenceTried.value = d;
      return;
    }
    if (range10PresenceTried.value === d && !_retry) return;   // 同一天已经问过（重试时放行）
    ensurePresence(d, PRESENCE_WINDOW_10).then(function(rec) {
      if (currentDate.value !== d) return;         // 竞态保护：期间切了日期 ⇒ 丢弃
      range10PresenceTried.value = d;
      if (rec && Number(rec.coveredDays) > 0) {
        _stopPresenceWait();
        range10Presence.value = rec;
        range10PresenceDate.value = d;
        return;
      }
      // ★ 空结果 = 这一天还没算（cron 未跑 / 名单未落库）⇒ ⛔ 不许置就绪
      range10Presence.value = null;
      // 早盘窗口（09:25~09:35）内到点重试：`auction_presence-open` 是 09:26 的 pg_cron，
      // 名单 09:25:28 落库 ⇒ 正常情况几秒内就有；这里只兜「慢一点 / cron 晚了」。
      if (!_presenceGaveUp(d) && _presenceTryLeft > 0) {
        _presenceTryLeft -= 1;
        if (!_presenceTimer) {
          _presenceTimer = setTimeout(function() {
            _presenceTimer = null;
            ensureRange10Presence(d, true);
          }, 20000);
        }
      }
    }).catch(function(e) {
      if (currentDate.value !== d) return;
      console.warn('[TVRB] 在列次数（auction_presence · 10日窗口）读取失败，十日涨幅候补本次不生效:',
        e && e.message);
      range10PresenceTried.value = d;
      range10Presence.value = null;                // ⛔ 不置就绪（同空结果）
      if (!_presenceGaveUp(d) && _presenceTryLeft > 0) {
        _presenceTryLeft -= 1;
        if (!_presenceTimer) {
          _presenceTimer = setTimeout(function() {
            _presenceTimer = null;
            ensureRange10Presence(d, true);
          }, 20000);
        }
      }
    });
  }
  // ★ [DIVERGE 2026-10-20] 市场总龙一【首次分歧】判定（异步算出后经 data computed 重算生效）。
  //   divergeVerdict = buildLeaderDivergence 的返回（ready/canJudge/todayFirstDivergence/事件流）；
  //   divergeDate = 判定属于哪一天（⛔ 日期核对红线与两份 rangeMap 同款：不匹配 ⇒ 传 null）。
  //   ⚠️ 判定输入 = 总龙一（20日涨幅第一）的 K 线腿（收盘涨幅）+ 开盘涨幅（竞价涨幅），
  //      全部同花顺免费通道，0 猫抓额度（用户红线）。
  const divergeVerdict = ref(null);
  const divergeDate = ref('');
  /** 单飞：date -> Promise（切日期/重复触发不并发跑两遍，§32） */
  const _divergeInflight = new Map();
  /** [DIVERGE-RETRY] 退避重算（K 线偶发慢/失败时 watch 不会再次触发 ⇒ 必须自带动钟，4 次封顶） */
  const _divergeRetry = new Map();
  const DIVERGE_RETRY_DELAYS = [5000, 15000, 40000, 80000];
  function _scheduleDivergeRetry(d, reason) {
    const st = _divergeRetry.get(d) || { n: 0, timer: 0 };
    if (st.n >= DIVERGE_RETRY_DELAYS.length) {
      // ★ [DIVERGE-GATE 2026-10-21] 重试额度用完 ⇒ 落一个【判不出】的终态结论（canJudge=false），
      //   门控据此放行（买点侧按平常日子渲染）—— ⛔ 否则 verdict 恒 null，占位会挂死整个会话。
      //   ⚠️ 只在该日仍是当前生效判定时落（用户可能已切到别的日期，别把旧日期的终态写到新日期上）。
      //   ⚠️ [DIVERGE-RACE 2026-10-24] 追加 `currentDate` 守卫：过期日期的终态也不许覆盖当前日的结论。
      if (divergeDate.value === d && currentDate.value === d &&
          !(divergeVerdict.value && divergeVerdict.value.ready)) {
        divergeVerdict.value = { ready: true, canJudge: false, firstBoardYmd: '',
          firstDivergenceYmd: '', todayFirstDivergence: false, todayAucPct: null, events: [] };
        console.warn('[TVRB] 总龙分歧判定重试额度用完（' + d + '）⇒ 本会话按「判不出」处理');
      }
      return;
    }
    const delay = DIVERGE_RETRY_DELAYS[st.n];
    if (st.timer) clearTimeout(st.timer);
    st.timer = setTimeout(function() {
      _divergeRetry.set(d, { n: st.n + 1, timer: 0 });
      ensureLeaderDivergence(d);
    }, delay);
    _divergeRetry.set(d, st);
    console.warn('[TVRB] 总龙分歧判定未产出（' + reason + '），' + (delay / 1000) + 's 后第 ' + (st.n + 1) + ' 次重试');
  }
  /**
   * ★★ [DIVERGE-GUESS 2026-10-24 用户口径] 分歧判定的【预热通道】—— 解决三件事：
   *
   *   用户原话：「为什么这个提示总是过很久才显示出来，有时显示出来了结果，之后又变成这样了，
   *   不是很稳定，当时改的时候不是说秒显示吗？计算判断有那么久吗？要再优化下」
   *
   *   根因（§35 先定位再改）：
   *     ① 判定必须知道【今天的总龙一是谁】，而它来自 20 日涨幅前五的**精算**（<=25 只票 × K 线，
   *        并发 3 ⇒ 十几~几十秒）。判定本身只要 1 只票的 K 线（1~3 秒）⇒ 等待全在「等身份」；
   *     ② 今天的门控此前是 `!_isTodayD` = **恒 false**（见 shouldGateBuySide 的 ③），
   *        即「事实没就绪就当作不可能分歧」⇒ 占位只能等精算完才出现，而在这之前屏幕上
   *        已经是一批「按常规规则选出来的票」—— 那正是用户说的「过很久才显示」；
   *     ③ 预热把「昨日总龙一」的判定提前算好（昨日已经落库 ⇒ 0 K 线请求即可挑出候选），
   *        于是今天一进页面（1~3 秒）就能知道「是不是分歧日」⇒ 是 ⇒ 秒挂占位、不是 ⇒ 照常渲染。
   *
   *   ⚠️ 纪律（§10 宁缺勿错）：
   *     · 这里产出的只是【猜测】，绝不落到 plan / 不写库；买点侧结论 100% 来自 ensureLeaderDivergence；
   *     · 猜不出来（昨日云表没数据 / 拿不到代码 / 非主板）⇒ 保持 null ⇒ 门控回退到「与加预热之前一致」；
   *     · 今日 bar 还没出（9:25 之前）⇒ verdict.canJudge=false ⇒ 照样当「猜不出来」。
   */
  //   ⚠️ shallowRef：里面挂着两份 Map（K 线的收盘/开盘腿）—— 深响应会把它们整份代理一遍，
  //      纯浪费（它们只在整体替换时才需要触发重算，而本函数每次都是 `divergeGuess.value = {...}`）。
  const divergeGuess = shallowRef(null);
  const _divergeGuessInflight = new Map();
  /**
   * 20 日涨幅精算进度 `{ date, done, total }`（只在占位里显示一行小字，§10 缺省不改行为）。
   * ⚠️ 它【绝不进 data computed 的依赖】—— 每补完一只票就重算一遍整张买点计划是 §36 红线；
   *    模板在占位块里单独读它，只有那一小块重渲染。
   */
  const range20Progress = ref(null);
  /**
   * 【口径阶段】指纹：`是否今天|是否已收盘`。
   * 用途只有一处 —— 判断「预热拿到的 K 线能不能被正式链路复用」：
   *   同一阶段内 K 线的「今日腿」含义不变（竞价口径 / 收盘口径）⇒ 可复用；
   *   跨 15:00 就变（今日腿由竞价值换成收盘值）⇒ ⛔ 必须重取（§6 一把尺子，§10 不拿旧口径顶替）。
   * @param {string} d 展示日
   * @returns {string}
   */
  function _divergePhaseKey(d) {
    return (d === _getLocalTodayStr() ? 'T' : 'H') + '|' + (isAfterCloseOf(d) ? 'C' : 'I');
  }
  /**
   * 确保「该日的分歧日猜测」已算过（幂等 / 单飞 / 结论缓存）。
   * @param {string} d 展示日
   * @returns {Promise<void>}
   */
  function ensureDivergeGuess(d) {
    if (!d) return Promise.resolve();
    const cur = divergeGuess.value;
    // 已有【猜得出】的同一日结论 ⇒ 短路；猜不出来（canJudge=false）不缓存，允许下一次刷新事件重试
    if (cur && cur.date === d && cur.verdict && cur.verdict.canJudge) return Promise.resolve();
    const fly = _divergeGuessInflight.get(d);
    if (fly) return fly;
    const p = (async function() {
      const pd = getPreviousTradingDay(d);
      if (!pd) return;
      // ① 昨日 20 日涨幅（已落库）⇒ 挑一个「总龙一候选」（0 K 线请求，一次 REST 走会话缓存）
      const rows = await readRange20Rows(pd);
      if (currentDate.value !== d) return;                 // 竞态：期间切了日期 ⇒ 丢弃
      const cand = pickLeaderFromUsableRows(pickUsableRows(rows, 'close'), getStockCode);
      if (!cand) {
        _dbgLog('[DIVERGE-GUESS] ' + d + ' 昨日（' + pd + '）云表挑不出总龙一候选 ⇒ 不预热' +
          '（门控回退：今天按「不可能分歧」处理，与加预热之前一致）');
        return;
      }
      // ② 只拉这一只票的窗口 K 线（1 次请求）⇒ 跑同一份纯函数判定（§6 同一把尺子）
      const dates = getRange20WindowDates(d, RANGE20_PROBE_DAYS);
      const openOut = new Map();
      const pct = await fetchDailyPctRange(
        [{ stock: cand.stock, code: cand.code }],
        dates,
        { retryShortWindow: true, requestTimeoutMs: 15000, openOut: openOut }
      );
      if (currentDate.value !== d) return;                 // 竞态：同上
      const legs = pct.get(cand.stock);
      if (!legs || legs.size === 0) {
        _dbgLog('[DIVERGE-GUESS] ' + d + ' 预热 K 线未取到（' + cand.stock + '）⇒ 不预热');
        return;
      }
      const verdict = buildLeaderDivergence({
        pctByYmd: legs,
        openPctByYmd: openOut.get(cand.stock) || new Map(),
        dates: dates,
        code: cand.code,
        name: cand.stock,
        viewDate: d,
        // ★★ [DIVERGE-TODAY-AUC 2026-11-02] 与正式链路同款修复：原先这里写死 null ⇒ 竞价期
        //   `openPctByYmd` 没有今天的键 ⇒ canJudge 恒 false ⇒ **预热通道在早上从来没生效过**
        //   （它存在的唯一理由就是「早上几秒内猜出是不是分歧日」）。
        //   用户 2026-11-02 日志实证：`[DIVERGE-GUESS] 昨日云表挑不出总龙一候选 ⇒ 不预热` ——
        //   那是另一条；即便挑得出候选，也会因为这一行恒判不出。
        todayAucPct: await _todayAucPctOf(d, cand.code)
      });
      divergeGuess.value = {
        date: d, stock: cand.stock, code: cand.code, verdict: verdict,
        // ★ [DIVERGE-GUESS 2026-10-24] 把 K 线一起带上 + 记「口径阶段」：
        //   正式链路若最终的总龙一【就是这只票、且阶段没变】⇒ 直接复用这份 K 线（0 请求、0 等待，
        //   §32 相同数据不重复请求）。阶段一变（9:26 → 15:00 后今日腿由竞价换成收盘）⇒ 必须重取，
        //   ⛔ 否则会拿早盘那根「今日腿」当收盘口径算（§6 一把尺子）。
        legs: legs,
        open: openOut.get(cand.stock) || new Map(),
        phase: _divergePhaseKey(d)
      };
      _dbgLog('[DIVERGE-GUESS] ' + d + ' 预热猜测: 总龙一≈' + cand.stock + '(昨日 ' + pd + ' 第一)' +
        ' canJudge=' + verdict.canJudge + ' todayFirst=' + verdict.todayFirstDivergence +
        ' todayAuc=' + verdict.todayAucPct);
    })().catch(function(e) {
      // §10：失败必须可见，但⛔ 绝不能连坐主链路（预热只是「快一点」，不是结论）
      _dbgLog('[DIVERGE-GUESS] ' + d + ' 预热失败（不影响正式判定）: ' + (e && e.message || e));
    }).finally(function() {
      if (_divergeGuessInflight.get(d) === p) _divergeGuessInflight.delete(d);
    });
    _divergeGuessInflight.set(d, p);
    return p;
  }

  /**
   * ★★ [DIVERGE-TODAY-AUC 2026-11-02] 取「展示日 = 今天」时总龙一的真实竞价涨幅。
   *
   * 🔴 修的是「分歧买点在竞价期从未生效过」这个类根因：
   *   `ensureLeaderDivergence` 原来给 `buildLeaderDivergence` 传的 `todayAucPct: null`（写死），
   *   而纯函数在展示日既没有行情竞价涨幅、K 线也没有这根 bar 的 open 时，会按 §10 返回
   *   `canJudge=false`（见 leader-divergence.js 的 `if (aucPct === null …) return none`）。
   *   而【今天这根 K 线 bar 要收盘后才成型】⇒ 9:26 时 `openPctByYmd` 里根本没有今天的键
   *   ⇒ 竞价期**恒** canJudge=false ⇒ 用户 2026-11-02 日志实证：
   *   `[DIVERGE] 总龙=九阳股份(002242) ready=true canJudge=false`。
   *   后果有两层，都很要命：
   *     ① 真正该给的「总龙首次分歧」买点板永远不出现（这是产品最核心的信号）；
   *     ② 门控 `shouldGateBuySide` 只能靠「重试额度用完落终态」放行 ⇒ 买点侧最长干等 140s
   *        （5+15+40+80s）⇒ 用户原话「从9点26到开盘都没显示选票结果」。
   *
   * ✅ 数据源：腾讯实时行情 今开/昨收-1（0 同花顺额度、不依赖Supabase边缘函数、CORS 直连）。
   *   2026-11-02 实测逐位一致：九阳 -2.8907% / 新华 -10.0299%，与同花顺 auction_pct 完全相同。
   *
   * ⛔ 三条红线：
   *   ① **只对今天**：行情给的是「此刻」的今开，用到历史日头上就是伪造历史（§10）；
   *   ② **日期闸门**：行情自带时间戳必须等于展示日，否则当取不到（上游给「最近交易日」）；
   *   ③ 取不到 ⇒ 返回 null ⇒ 与修复前行为完全一致（canJudge=false，§11 零风险回退）。
   *
   * @param {string} d 展示日 'YYYY-MM-DD'
   * @param {string} code 6 位代码
   * @returns {Promise<number|null>}
   */
  async function _todayAucPctOf(d, code) {
    const cd = String(code || '').trim();
    if (!d || !/^\d{6}$/.test(cd)) return null;
    if (d !== _getLocalTodayStr()) return null;            // 红线①
    try {
      const map = await fetchQtRealtimeQuotes([cd], { timeoutMs: 5000 });
      const q = map.get(cd);
      if (!q || q.ymd !== d) return null;                  // 红线②
      return qtAucPctOf(q);
    } catch (e) {
      _dbgLog('[DIVERGE-TODAY-AUC] ' + cd + ' 实时行情取不到（判定退回 K 线口径）: ' + (e && e.message || e));
      return null;
    }
  }

  /**
   * ★★ [DIVERGE-WATCHDOG 2026-11-02] 买点侧占位的**硬上限**（最后一道保险丝）。
   *
   * 🔴 为什么必须有（这是「占位会不会重蹈覆辙」的结构性答案）：
   *   门控 `plan.divergePending` 的唯一放行条件是 `divergeVerdict.ready === true`，而它只由
   *   `ensureLeaderDivergence` 的**正常返回路径**写入。也就是说：
   *     · 只要那条链路**跑完**（无论结论是 canJudge 真还是假）⇒ 一定放行 ✅；
   *     · 但只要它**卡住不返回**（`ensureRange20Leaders` 里某个上游正在途、某个 await 永不结算），
   *       退避重试链**根本不会被排上**（`_scheduleDivergeRetry` 是在函数内部、返回前才调的）
   *       ⇒ verdict 恒 null ⇒ 占位永久挂着，直到用户刷新。
   *   2026-11-02 的现场正是这样：`[RANGE20-TOP5-WARM]` 显示 20 日前五那一轮还在「第 3 次重算」，
   *   而 `[DIVERGE]` 那条链路在它之后才可能产出结论 ⇒ 用户从 9:26 一直看到开盘。
   *
   * ✅ 做法：起链路时同时起一个 20s 的看门狗。到点仍未 ready ⇒ 落**与「重试额度用完」完全相同的
   *   终态**（`{ready:true, canJudge:false}`）⇒ 门控放行、买点侧按常规规则渲染。
   *   ⛔ 不新增语义、不新造状态：这是 leader-divergence.js 已经定义的「判不出 ≠ 没分歧」的出口。
   *   ⛔ 20s 不是拍脑袋：交易 9:30 开始，用户 9:26 打开页面 —— 20s 留出「精算跑完」的正常窗口，
   *      同时保证 9:30 之前一定已经给出可读结论。
   */
  const DIVERGE_VERDICT_DEADLINE_MS = 20000;
  /** date -> timer（同一日只留一个，重复 arm 会覆盖） */
  const _divergeWatchdog = new Map();

  function _clearDivergeWatchdog(d) {
    const t = _divergeWatchdog.get(d);
    if (t) { clearTimeout(t); _divergeWatchdog.delete(d); }
  }

  function _armDivergeWatchdog(d) {
    if (!d) return;
    // ★★ [DIVERGE-WATCHDOG-STICKY 2026-11-20 事故] **同一日的保险丝只上第一次，⛔ 不许被后续调用反复重置。**
    //   🔴 事故：`ensureLeaderDivergence` 被 watch / 退避重试反复调用（每次 5s / 15s / 40s / 80s），
    //      每进一次就 `clearTimeout + 重设 20s` ⇒ 截止时间被一路往后推（实测可推到 140s+，
    //      只要期间还有任何数据到货触发重算就继续推）⇒ 注释里承诺的「20s 硬上限」形同虚设，
    //      用户看到的就是「一直停留在『总龙分歧判定计算中』」。
    //   ✅ 现在：该日已有保险丝 ⇒ 直接返回，**截止时间永远是第一次的那一个**。
    //   ⚠️ 触发时先 `delete` 再判日期（见下）⇒ 若那一帧 `currentDate` 还没落到 d，本次不落终态，
    //      但记录已清 ⇒ 下一次调用会重新上保险丝（⛔ 不会因此永久挂死）。
    if (_divergeWatchdog.has(d)) return;
    const timer = setTimeout(function() {
      _divergeWatchdog.delete(d);
      // ⚠️ 两道守卫与退避重试的终态完全同款：过期日期不许覆盖当前日的结论（DIVERGE-RACE）
      if (currentDate.value !== d) return;
      if (divergeDate.value === d && divergeVerdict.value && divergeVerdict.value.ready) return;
      divergeVerdict.value = { ready: true, canJudge: false, firstBoardYmd: '',
        firstDivergenceYmd: '', todayFirstDivergence: false, todayAucPct: null, events: [] };
      divergeDate.value = d;
      console.warn('[TVRB] 总龙分歧判定超过 ' + (DIVERGE_VERDICT_DEADLINE_MS / 1000) +
        's 未落地（' + d + '）⇒ 看门狗按时落「判不出」，门控放行（买点侧按常规规则渲染）');
      _dbgLog('[DIVERGE-WATCHDOG] ' + d + ' 判定超时 ⇒ 落终态 canJudge=false，买点侧不再挂占位');
    }, DIVERGE_VERDICT_DEADLINE_MS);
    _divergeWatchdog.set(d, timer);
  }

  // ══════════════════════════════════════════════════════════════════════════════════════
  // ★★ [LD-CLOUD 2026-11-13 用户口径 · 原话] 第二十五条「总龙首次 / 二次分歧」—— **云端算，前端只读**
  // ══════════════════════════════════════════════════════════════════════════════════════
  //   「你帮我完成啊，不要留着，记住都是在云端运行，关电脑也能用，不要电脑本地的，
  //     我之前强调好几次了，把没完成的完成」
  //
  // ── 这条链与（上面那条）`ensureLeaderDivergence` 的分工，⛔ 别混 ──────────────────
  //   · `ensureLeaderDivergence`：**浏览器**用总龙 K 线算「首次分歧日」→ 落 `tvrb_diverge_days`
  //     → 给买点侧的「分歧板」用（第二十五条的买点侧展示）；
  //   · 本函数：**云端 Worker** 用四张库表算完整判定（首次 + 二次 + 霸榜天数 + 事件计数）
  //     → 落 `tvrb_leader_diverge` → 本函数只**读一行** → 注入 `ebbCtx.leaderDiverge`
  //     → `tvrb-ebb.js#detectEbbDay` 据此把「二次分歧」按用户口径**等同首次退潮**。
  //
  // ⛔ 为什么不在这里重算：判定要回看近 20 个交易日【每天】的竞价口径全市场榜（反解 + 白名单 +
  //    只主板 + 腿数门槛）。放浏览器 = 没开页面就没有判定，而用户在 11-13 明确否掉了这种形态。
  // ⛔ 为什么不在模板 / computed 里读：会让每次重渲染都发请求（§32），而且 computed 必须无副作用。
  const leaderDivergeDays = ref(null);
  const leaderDivergeDate = ref('');
  const leaderDivergeStock = ref('');
  /** 单飞：date -> Promise */
  const _lddInflight = new Map();
  /** 退避重试：data 晚到（前端 9:26 打开、Worker 9:27 才写）时自动补一次，4 次封顶 */
  const _lddRetry = new Map();
  const LDD_RETRY_DELAYS = [6000, 18000, 45000, 90000];

  function _scheduleLddRetry(d, reason) {
    const st = _lddRetry.get(d) || { n: 0, timer: 0 };
    if (st.n >= LDD_RETRY_DELAYS.length) return;
    const delay = LDD_RETRY_DELAYS[st.n];
    if (st.timer) clearTimeout(st.timer);
    st.timer = setTimeout(function() {
      _lddRetry.set(d, { n: st.n + 1, timer: 0 });
      ensureLeaderDivergeDays(d);
    }, delay);
    _lddRetry.set(d, st);
    _dbgLog('[LD-DAYS] ' + d + ' 云端判定未到（' + reason + '），' + (delay / 1000) + 's 后第 ' + (st.n + 1) + ' 次重试');
  }

  /**
   * 确保某日「总龙首次/二次分歧」的**云端判定**已读回（幂等 / 单飞 / 退避重试）。
   *
   * ⚠️ 三条纪律：
   *   ① 总龙一的身份取自 `ensureRange20Leaders`（与退潮 / 分歧判定同一份事实、同一份缓存，§6）；
   *   ② 云端没有这一格 ⇒ 保持 null ⇒ 退潮判定与加这张表之前**逐字相同**（§11 零行为变化）；
   *   ③ 读失败 ⇒ 留痕 + 退回旧口径，⛔ 绝不拿「读不到」去改结论（§10）。
   *
   * @param {string} d 展示日
   * @returns {Promise<void>}
   */
  function ensureLeaderDivergeDays(d) {
    if (!d) return Promise.resolve();
    // 已有同一格的结论 ⇒ 短路（换日期 / 云端更正会写新的一格）
    if (leaderDivergeDate.value === d && leaderDivergeDays.value) return Promise.resolve();
    const fly = _lddInflight.get(d);
    if (fly) return fly;
    const p = (async function() {
      const leaders = await ensureRange20Leaders(d);
      if (currentDate.value !== d) return;                 // 竞态：期间切了日期 ⇒ 丢弃
      const l0 = Array.isArray(leaders) ? leaders[0] : null;
      const stock = String((l0 && l0.stock) || '').trim();
      if (!stock) {
        _scheduleLddRetry(d, '20日涨幅前五未发布（拿不到总龙一身份）');
        return;
      }
      let row = null;
      try {
        row = await readLeaderDivergeDay(d, stock);
      } catch (e) {
        _dbgLog('[LD-DAYS] ' + d + ' 云端判定读取失败（第二十五条本次按旧口径）: ' + (e && e.message));
        return;
      }
      if (currentDate.value !== d) return;
      if (!row) {
        _dbgLog('[LD-DAYS] ' + d + ' 总龙=' + stock +
          ' 云端还没有判定行（Worker 未跑 / 表未建）⇒ 第二十五条本次不生效，退潮规则按旧口径（§11）');
        _scheduleLddRetry(d, '云端判定行尚未写入');
        return;
      }
      leaderDivergeDays.value = row;
      leaderDivergeDate.value = d;
      leaderDivergeStock.value = stock;
      _dbgLog('[LD-DAYS] ' + d + ' 云端判定读回: 总龙=' + stock + ' kind=' + row.kind +
        ' 霸榜=' + (row.dragonDays === null ? '未知' : row.dragonDays) + '天' +
        ' 首次=' + (row.firstDate || '—') + ' 二次=' + (row.secondDate || '—') +
        ' 阶段=' + row.legPhase);
    })().catch(function(e) {
      // §10：失败必须可见，但⛔ 绝不连坐看板（退潮规则退回旧口径即可）
      _dbgLog('[LD-DAYS] ' + d + ' 云端判定链路异常（第二十五条本次按旧口径）: ' + (e && e.message || e));
    }).finally(function() {
      if (_lddInflight.get(d) === p) _lddInflight.delete(d);
    });
    _lddInflight.set(d, p);
    return p;
  }

  /**
   * 把云端判定挂到 `ebbCtx` 上（唯一注入点，§6）。
   *
   * ⚠️ 三重核对，少一条就等于「拿 A 日的判定 / 别人的判定去改今天」：
   *   ① 判定的展示日 == d；
   *   ② 判定的股票 == 采集层认定的市场总龙一（**同名才认**）；
   *   ③ 任一条不满足 ⇒ 原对象原样返回（引用不变 ⇒ 下游 computed 不白重算，§19）。
   *
   * @param {object|null} ctx collectDecisionTopics 出口的 ebbCtx
   * @param {string} d 展示日
   * @returns {object|null}
   */
  function _ebbCtxWithLeaderDiverge(ctx, d) {
    const base = ctx || null;
    if (!base) return null;
    if (leaderDivergeDate.value !== d) return base;
    const row = leaderDivergeDays.value;
    if (!row) return base;
    const leaderName = String((base.leader && base.leader.name) || '').trim();
    if (!leaderName || leaderName !== String(row.stock || '').trim()) return base;
    return Object.assign({}, base, { leaderDiverge: row });
  }

  /**
   * ★★ [RULE-35-DIAG 2026-11-19 用户报障] 把 30 日榜的【诊断串】挂进 `ebbCtx`。
   *   只读透传、⛔ 不改任何事实：plan 层只在「top30 为空 ⇒ 判不出」那条说明里拼一句，
   *   有票时一个字都不显示（↑ 上面 `_r30Diag` 在有票时返回空串，这里也就不会覆盖）。
   */
  function _ebbCtxWithTop30Diag(ctx, diag) {
    const base = ctx || null;
    if (!base) return null;
    const s = String(diag || '').trim();
    return s ? Object.assign({}, base, { top30Diag: s }) : base;
  }

  /**
   * ★★ [MARKET-DRAGON-ONLY 2026-11-25 用户口径，逐字] 把「市龙一」注入 `ebbCtx`（唯一注入点，§6）。
   *
   *   「首先你要明白我说的市龙一就是 30 日涨幅 toggle 涨幅排名第一的那只股票（主板），
   *     如果它触发异动（非逼近红线），才会有原来那个红色提示空仓大板……」
   *
   * 来源 = `getTvrbAuctionBoard30(d).rank[0].stock`（= 本看板 `_r30Top`，与「市龙一~五」标签同一份
   * 竞价口径 30 日榜、同一套「只主板 + 腿数达标 + 降序」判据，§6 不另起一份名次）。
   *
   * ⚠️ 为什么必须显式注入、而不是让规则层自己去读：§4 规则层不取数；§10 判不出时规则层必须看到
   *   **空名**（→ `unknownLeader`），⛔ 绝不能让它自己「随便挑一只」冒充市龙一。
   * ⚠️ 引用不变原则（§19）：值没变就返回原对象，下游 computed 不白重算。
   *
   * @param {object|null} ctx collectDecisionTopics 出口的 ebbCtx
   * @param {Array<{stock:string}>|null} r30Top 竞价口径 30 日榜全量降序（null = 判不出，§10）
   * @returns {object|null}
   */
  function _ebbCtxWithMktDragon(ctx, r30Top) {
    const base = ctx || null;
    if (!base) return null;
    const name = (Array.isArray(r30Top) && r30Top.length > 0 && r30Top[0])
      ? String(r30Top[0].stock || '').trim()
      : '';
    // §10：判不出就写空串（覆盖掉可能残留的旧值），⛔ 不留 undefined 让规则层去猜
    if (base.mktDragon1 === name) return base;
    return Object.assign({}, base, { mktDragon1: name });
  }

  /**
   * 确保某日的「总龙首次分歧」判定已就绪（幂等 / 单飞 / 结论缓存）。
   * ⛔ 判不出（窗口无首板 / K 线缺）⇒ verdict.canJudge=false ⇒ plan 的 divergeActive 恒 false
   *   （分歧买点静默不生效 —— 宁缺勿错，§10）。
   * @param {string} d 展示日
   * @returns {Promise<void>}
   */
  function ensureLeaderDivergence(d) {
    if (!d) return Promise.resolve();
    // [DIVERGE-DIAG] 入口留痕：确认调用链真的进来了（冷路径，每日一次，开销可忽略）
    _dbgLog('[DIVERGE] 进入: d=' + d +
      ' 已就绪短路=' + ((divergeDate.value === d && divergeVerdict.value && divergeVerdict.value.ready) ? 1 : 0) +
      ' 在途=' + (_divergeInflight.has(d) ? 1 : 0));
    if (divergeDate.value === d && divergeVerdict.value && divergeVerdict.value.ready) return Promise.resolve();
    const fly = _divergeInflight.get(d);
    if (fly) return fly;
    // ★★ [DIVERGE-GUESS 2026-10-24] 预热通道【与精算并行起跑】（fire-and-forget）：
    //   它只产出「门控用的猜测」，⛔ 不参与正式结论；失败/慢都不影响下面的链路。
    void ensureDivergeGuess(d);
    const p = (async function() {
      // ★ [DIVERGE-WATCHDOG 2026-11-02] 起链路【先上保险丝】：本链路任何一步卡住不返回
      //   （最典型的是 `ensureRange20Leaders` 里 20 日涨幅那一轮还在重算 ⇒ 退避重试链根本
      //   排不上 ⇒ verdict 恒 null），20s 后由看门狗落终态放行。
      //   ⛔ 见 _armDivergeWatchdog 的注释：这是「占位会不会重蹈覆辙」的结构性答案。
      _armDivergeWatchdog(d);
      // ⓪ ★ [DIVERGE-DAYS 2026-10-21] 落库优先：该日的分歧判定【曾经算出来过】（canJudge=true）⇒
      //   直接读回当结论 —— 分歧判定对历史日是确定性的（K 线历史不可变 + 竞价涨幅 9:25 后不变），
      //   读回即用 ⇒ 切回该日【一次到位】渲染分歧板，K 线都不用等（用户「就不能直接显示正确的吗」）。
      //   ⛔ 读失败 / 表不存在 ⇒ 留痕后照走 K 线链路（§10 失败可见，不连坐）。
      //   ⛔ 与退潮落库不同，历史日也读也写：本判定不依赖「当日上游快照」，全输入来自不可变历史。
      // ⚠️ [DIVERGE-RACE 2026-10-24] 单飞是【按日】的 ⇒ 切日期时会有两条链路同时活在本会话里。
      //   本函数所有 ref 写入都必须先过 `currentDate.value === d`：
      //   ⛔ 否则一条【过期日期】的链路（退避重试 / 切回切走）会把【当前日】已经拿到的结论清成 null
      //      ⇒ 屏幕从「分歧板/常规板」退回「⏳ 计算中」—— 用户原话「显示出来了结果，之后又变成这样了」。
      //   这条守卫是「不稳定」的根因修复，改动任何一处都要保留。
      try {
        const row = await readDivergeDay(d);
        if (row && row.canJudge &&
            currentDate.value === d &&
            !(divergeDate.value === d && divergeVerdict.value && divergeVerdict.value.ready)) {
          divergeVerdict.value = {
            ready: true, canJudge: true,
            firstBoardYmd: row.firstBoardYmd || '',
            firstDivergenceYmd: row.firstDivergenceYmd || '',
            todayFirstDivergence: !!row.todayFirst,
            todayAucPct: (row.todayAucPct === null || row.todayAucPct === undefined)
              ? null : Number(row.todayAucPct),
            events: []
          };
          divergeDate.value = d;
          _clearDivergeWatchdog(d);                 // ★ [DIVERGE-WATCHDOG] 结论已落地，撤保险丝
          _dbgLog('[DIVERGE] ' + d + ' 命中落库判定（todayFirst=' + row.todayFirst +
            '）⇒ 直接采用，不再等 K 线');
          return;
        }
      } catch (e) {
        _dbgLog('[DIVERGE-DAYS] 落库判定读取失败（继续 K 线链路）: ' + (e && e.message));
      }
      // ① 前五就绪（幂等 + 会话缓存 + 单飞；warm-retry 的重算也走这一份）
      const leaders = await ensureRange20Leaders(d);
      // ⚠️ [DIVERGE-RACE] 只清【当前展示日】那格：过期链路不许把别人算好的结论抹掉（见上面守卫注释）
      // ★ [DIVERGE-WATCHDOG 2026-11-02] 追加「已有 ready 结论就不许清」：看门狗 20s 落终态之后，
      //   仍在途的那条链路恢复时会把终态清回 null ⇒ 占位重新挂上（正是用户说的
      //   「显示出来了结果，之后又变成这样了」）。结论一旦 ready 就是结论，
      //   只允许被【另一个日期的结论】替换，⛔ 不许被同日的在途链路清空。
      if (currentDate.value === d &&
          !(divergeDate.value === d && divergeVerdict.value && divergeVerdict.value.ready)) {
        divergeVerdict.value = null;
        divergeDate.value = d;
      }
      if (!leaders || leaders.length === 0) {
        // 前五还没发布（候选池/精算在后台跑）⇒ 起退避重试（ leaders 发布后本 watch 不会再次触发）
        _scheduleDivergeRetry(d, '20日前五未发布');
        return;
      }
      const l0 = leaders[0];
      if (!l0 || !l0.stock || !l0.code) {
        // ⛔ 缺代码 ⇒ K 线没法请求（§10 不猜）。必须留痕 —— 这里曾是静默 return，
        //   排障时「无任何日志」差点把定位带进死胡同（§10 失败可见）。
        _dbgLog('[DIVERGE] ' + d + ' 总龙缺 stock/code ⇒ 判不出: ' + JSON.stringify(l0 || null));
        // ★ [DIVERGE-GATE] 落「判不出」终态：门控据此放行（⛔ 不然 verdict 恒 null ⇒ 占位挂死）
        if (divergeDate.value === d && currentDate.value === d) {
          divergeVerdict.value = { ready: true, canJudge: false, firstBoardYmd: '',
            firstDivergenceYmd: '', todayFirstDivergence: false, todayAucPct: null, events: [] };
          _clearDivergeWatchdog(d);                 // ★ [DIVERGE-WATCHDOG] 终态已落，撤保险丝
        }
        return;
      }
      // ② 总龙一的窗口 K 线：收盘涨幅（涨停判定）+ 开盘涨幅（竞价涨幅，分歧判定）
      const dates = getRange20WindowDates(d, RANGE20_PROBE_DAYS);
      const openOut = new Map();
      // ★★ [DIVERGE-GUESS 2026-10-24] 预热已经为【同一只票、同一口径阶段】拉过这份 K 线 ⇒ 直接复用：
      //   · 预热候选就是真·总龙一（绝大多数日子）⇒ 判定 0 请求 0 等待，占位一出现就能落地；
      //   · 名字对不上 / 阶段变了（跨 15:00）⇒ 照旧现取（1 只票，1~3 秒），⛔ 绝不复用错口径的腿。
      const _guess = divergeGuess.value;
      const _guessHit = !!(_guess && _guess.date === d && _guess.legs &&
        _guess.stock === l0.stock && _guess.phase === _divergePhaseKey(d));
      let pct = null;
      if (_guessHit) {
        pct = new Map();
        pct.set(l0.stock, _guess.legs);
        openOut.set(l0.stock, _guess.open || new Map());
        _dbgLog('[DIVERGE-GUESS] ' + d + ' 正式链路复用预热 K 线（总龙一=' + l0.stock + '，0 请求）');
      } else {
        pct = await fetchDailyPctRange(
          [{ stock: l0.stock, code: l0.code }],
          dates,
          { retryShortWindow: true, requestTimeoutMs: 15000, openOut: openOut }
        );
      }
      if (!pct.get(l0.stock) || pct.get(l0.stock).size === 0) {
        // K 线一根都没拿到（上游偶发失败）⇒ 重试（§10：拿不到 ≠ 没有分歧）
        _scheduleDivergeRetry(d, '总龙K线未取到');
        return;
      }
      // [DIVERGE-DIAG] K 线取回规模留痕（keep=收盘涨幅腿 / open=竞价涨幅腿）
      _dbgLog('[DIVERGE] ' + d + ' K线取回: keep=' + pct.get(l0.stock).size +
        ' open=' + ((openOut.get(l0.stock) && openOut.get(l0.stock).size) || 0));
      // ③ 纯函数判定（首板 / 首次分歧 / 事件流）。竞价涨幅统一取 K 线 open/昨收：
      //    A 股开盘价 = 9:25 集合竞价成交价，两者同一价格；展示日行情行的竞价涨幅留作后续增强。
      // ③ 纯函数判定（首板 / 首次分歧 / 事件流）。
      //   ★★ [DIVERGE-TODAY-AUC 2026-11-02] 展示日的竞价涨幅**必须单独取**：
      //     K 线里今天这根 bar 收盘后才成型 ⇒ `openPctByYmd` 在 9:26 恒无今天的键
      //     ⇒ 纯函数按 §10 返回 canJudge=false（用户 2026-11-02 日志实证）。这正是
      //     「分歧买点在竞价期从未生效 + 门控只能干等 140s」的类根因。
      //   ⚠️ 只对【今天】取（`_todayAucPctOf` 内部有「历史日一律 null」红线）：
      //      历史日 K 线里有 open，走原口径即可，⛔ 绝不用「此刻」的今开去伪造历史。
      const _todayAuc = await _todayAucPctOf(d, l0.code);
      if (_todayAuc != null) {
        _dbgLog('[DIVERGE-TODAY-AUC] ' + d + ' 总龙=' + l0.stock + ' 今日竞价涨幅=' + _todayAuc +
          '%（腾讯实时行情，与同花顺 auction_pct 同口径）');
      }
      const verdict = buildLeaderDivergence({
        pctByYmd: pct.get(l0.stock) || new Map(),
        openPctByYmd: openOut.get(l0.stock) || new Map(),
        dates: dates,
        code: l0.code,
        name: l0.stock,
        viewDate: d,
        todayAucPct: _todayAuc
      });
      // ⚠️ [DIVERGE-RACE] 同上：只写【当前展示日】那格（过期链路写进来会让屏幕倒退回占位）
      if (currentDate.value === d) {
        divergeVerdict.value = verdict;
        divergeDate.value = d;
      }
      _clearDivergeWatchdog(d);                      // ★ [DIVERGE-WATCHDOG] 结论已落地，撤保险丝
      if (_divergeRetry.has(d)) { clearTimeout(_divergeRetry.get(d).timer); _divergeRetry.delete(d); }
      // ★ [DIVERGE-DAYS 2026-10-21] 判定算出（canJudge=true）⇒ 落库：下次切回该日读回即用（一次到位）。
      //   ⛔ 只写 canJudge=true（Data 层有第二道闸，§10 绝不落一行「猜的」判定）；
      //   ⛔ 幂等 upsert，失败不阻断看板（Data 层留痕）。历史日也写 —— 判定对历史日是确定性的。
      if (verdict.canJudge) {
        void upsertDivergeDay({
          date: d,
          // ★ [DIVERGE-DAYS-FIX 2026-10-22] ⛔ 此字段此前漏传 —— Data 层第二道闸
          //   `if (!row.canJudge) return false` 会把每一次写入都【静默拦截】（§10 无声失败），
          //   落库表恒 0 行 ⇒ 用户「每次切日期都重新计算」。外层 if (verdict.canJudge)
          //   已守卫，这里按同一结论传 true（以 Data 层闸为准，双保险）。
          canJudge: true,
          leaderStock: l0.stock,
          leaderTopic: '',
          todayFirst: verdict.todayFirstDivergence,
          firstBoardYmd: verdict.firstBoardYmd,
          firstDivergenceYmd: verdict.firstDivergenceYmd,
          todayAucPct: verdict.todayAucPct
        });
      }
      // [DIVERGE-DIAG] 判定结果留痕（排查「分歧块为什么不出现」的唯一证据链）
      _dbgLog('[DIVERGE] ' + d + ' 总龙=' + l0.stock + '(' + l0.code + ') ready=' + verdict.ready +
        ' canJudge=' + verdict.canJudge + ' firstBoard=' + verdict.firstBoardYmd +
        ' firstDiv=' + verdict.firstDivergenceYmd + ' todayFirst=' + verdict.todayFirstDivergence +
        ' todayAuc=' + verdict.todayAucPct + ' events=' + verdict.events.length);
    })().catch(function(e) {
      // §10：失败必须可见（控制台）+ 如实降级（分歧买点本次不生效），⛔ 不猜、不静默伪造
      console.warn('[TVRB] 总龙分歧判定失败，分歧买点本次不生效:', e && e.message);
      // ⚠️ [DIVERGE-RACE] 失败也只降级【自己的日期】：过期链路失败不能把当前日的好结论清空
      // ★ [DIVERGE-WATCHDOG 2026-11-02] 同款守卫：已有 ready 结论（含看门狗落的终态）不许被清空
      //   ⇒ 否则「超时放行 ⇒ 几秒后上游报错 ⇒ 屏幕又退回占位」。
      if (currentDate.value === d &&
          !(divergeDate.value === d && divergeVerdict.value && divergeVerdict.value.ready)) {
        divergeVerdict.value = null;
        divergeDate.value = d;
      }
      _scheduleDivergeRetry(d, '判定失败: ' + (e && e.message || e));
    }).finally(function() {
      if (_divergeInflight.get(d) === p) _divergeInflight.delete(d);
    });
    _divergeInflight.set(d, p);
    return p;
  }

  /**
   * ★★ [EBB-R8 2026-10-14] 【展示日当天】的十日涨幅（Map&lt;股票名,{pct}&gt;）。
   *
   * 两个作用，缺一不可：
   *   ① 【买点侧唯一那只 · 市场龙二】要按【当日】十日涨幅排「全列表第二」（用户口径的「当日」口径）；
   *   ② 🔴 【消除切换日期后的空白期】：本看板的 data 是【同步 computed】，切日期那一帧就会问
   *      `getDragonRangePct(新日期)` —— 此刻内存 dragonState 还挂在【上一个日期】上，必然返回 null，
   *      于是走到 decision-collect 的 §10 闸门、显示「十日涨幅 / 龙头数据尚未加载完成」，
   *      要等 useAuctionBoard 那条【串行链】(runCloseCover → ensureDragonRangePct → _publish) 跑完才出数据。
   *      **这就是用户报的「切换日期时可能过好一会儿才显示出来」**。
   *      ⇒ 提前按日期把 stock_range_pct（带 date 列，纯只读）读回来注入：
   *        内存里还没有就先拿它渲染，dragonState 一发布就自动接管（注入只在内存为【空】时被采纳）。
   *
   * ⚠️ 与 prevRangeMap 是【两份不同的日期】：那个是上一交易日（算总龙），这个是展示日本身（算龙二）。
   * ⛔ 失败 ⇒ 保持 null（龙二算不出、空白期照旧），⛔ 绝不退化成用昨日涨幅顶替（§10）。
   */
  const curRangeMap = ref(null);
  const curRangeDate = ref('');
  /**
   * ★★ [TVRB-926 2026-10-14 用户口径] 【展示日】的 9:26 口径区间涨幅（Map&lt;股票名,{pct,days}&gt;）。
   *
   * 这是本看板买点侧选股（龙位 + 行上十日涨幅）【唯一】的口径输入：
   *   · 只读一次/天（readAuctionLegRangeMap 会话缓存 + 单飞，§32）；
   *   · 读到 ⇒ 选股与数值都按「早上 9:26 那一刻」算，翻回历史任何一天都是同一批股票；
   *   · ⛔ 读不到 / 读失败 ⇒ 【null】⇒ `buildTopicVolRatioPlan` 退回原口径（§11 默认零行为变化），
   *     并在看板说明区【如实标出来】（§10：⛔ 绝不静默拿收盘口径冒充早上那一份）。
   * ⚠️ buyRangeDate 记「这一天到底读没读过」（成功或失败都算读过）——
   *   没读过 ≠ 读到空：前者只是异步还没回来（不打标记，避免首帧闪一下），后者才是真的缺（要标记）。
   */
  const buyRangeMap = ref(null);
  const buyRangeDate = ref('');
  /**
   * ★★ [R20-926 2026-10-24 用户口径] 展示日【20日涨幅 · 9:26 竞价口径】的主板名次
   * （Map&lt;股票名, {pct, days, rank}&gt;，见 logic/auction/range20-auction-leg.js）。
   *
   * 用途【只有一个】：买点侧走【20日涨幅通道】的入选票（退潮替补 = 总龙二~五 / 切换日新龙），
   *   说明区要写出「9:26 那一刻它的 20日涨幅是多少、排第几」（用户原话「说明时间他们的涨幅是多少
   *   排名第几就行了……你不要解释」）。
   * ⛔ 不参与选股：那两条通道的判据（退潮 / 切换日 / 总龙身份）用户此前明确锁定为收盘口径
   *   （「收盘后这二十天全部是收盘涨幅，这样就和炒股软件对得上」）——这里只补一句事实，⛔ 不改结论。
   * ⚠️ §10：读不到 / 判不出 ⇒ null ⇒ 规则层一条说明都不写（⛔ 绝不拿收盘口径冒充 9:26）。
   * ⚠️ 日期核对红线（与下面两份 rangeMap 同一条）：只认【日期对得上】的那份。
   */
  const r20AucMap = ref(null);
  const r20AucDate = ref('');
  // ⛔ 用「日期 + version」字符串当键：plan / rec 每次重算都换引用，对象身份当键会无限重载。
  const prevRangeKey = computed(function() {
    return String(currentDate.value || '') + '|v' + version.value;
  });
  watch(prevRangeKey, function() {
    const d = currentDate.value;
    const pd = d ? getPreviousTradingDay(d) : '';
    // ①-a stock_range_pct【展示日】：买点侧唯一那只（当日口径）+ 消除切日期的空白期（见 curRangeMap 注释）。
    //   ⚠️ 它【与上一交易日无关】⇒ 必须排在下面那个 `!pd` 早退【之前】：
    //      没有「上一交易日」（极端配置 / 空日历）时，看板照样要能渲染出当天数据。
    if (d && curRangeDate.value !== d) {
      readRangePctForDate(d).then(function(m) {
        // ⚠️ 竞态保护：读回来的这段时间里用户可能切了日期 ⇒ 目标日期已变，丢弃本次结果
        if (currentDate.value !== d) return;
        curRangeMap.value = (m && m.size > 0) ? m : null;
        curRangeDate.value = d;
      }).catch(function(e) {
        console.warn('[TVRB] 当日十日涨幅读取失败，本次不给出「买点侧唯一那只」:', e && e.message);
        curRangeMap.value = null;
        curRangeDate.value = d;
      });
    }
    // ①-c ★★ [TVRB-926] 展示日的【9:26 口径】区间涨幅（买点侧选股唯一口径）
    //   §26：只随「日期 / 数据刷新版本」重读；同一天切回来命中会话缓存，不会重复打接口。
    //   ⚠️ 不做「今天 15:00 前跳过」这类日期级优化：正确性由 range-auction-leg 的
    //      【行级】前提（那一行确实已换过腿）保证 —— 早晨读进来也只是恒等变换，
    //      ⛔ 而靠日期判断会与 close-pct-cover 的口径分叉（§6 一把尺子）。
    if (d && buyRangeDate.value !== d) {
      readAuctionLegRangeMap(d).then(function(m) {
        if (currentDate.value !== d) return;
        buyRangeMap.value = (m && m.size > 0) ? m : null;
        buyRangeDate.value = d;
      }).catch(function(e) {
        // §10：失败必须可见（看板说明区会如实标出「9:26 口径未就绪」），⛔ 绝不静默降级
        console.warn('[TVRB] 9:26 口径（买点侧选股）读取失败，本次按当前口径选股:', e && e.message);
        buyRangeMap.value = null;
        buyRangeDate.value = d;
      });
    }
    // ①-c2 ★★ [R20-926 2026-10-24 用户口径] 展示日的【20日涨幅 · 9:26 竞价口径】主板名次。
    //   只服务一件事：买点侧走 20日涨幅通道的票（退潮替补 / 切换日新龙）在说明区写出
    //   「9:26 那一刻的涨幅 + 第几名」。
    //   ⚠️ [TVRB-AUC-BOARD 2026-11-10] 候选池恒用竞价口径（见 tvrb-auction-board.js）。
    //     ★ [R20-MARKET-TOP 2026-11-29] 这份【全市场主板名次】现在同时是第三十条的排名参照
    //       （与「20日涨幅」toggle 同源）；但它只决定名次，⛔ 不放宽候选资格（buyable 仍由 9:25 名单决定）。
    //   §26：一天只读一次（模块内会话缓存 + 单飞）；读不到 ⇒ null ⇒ 第三十条写「判不出」（§10）。
    if (d && r20AucDate.value !== d) {
      readAuctionLegRange20Rank(d).then(function(m) {
        if (currentDate.value !== d) return;      // 竞态：期间切了日期 ⇒ 丢弃
        r20AucMap.value = (m && m.size > 0) ? m : null;
        r20AucDate.value = d;
      }).catch(function(e) {
        // §10：失败必须可见（★ [R20-MARKET-TOP 2026-11-29] 现在会影响第三十条的排名参照 ⇒ 读不到时规则写「判不出」）
        console.warn('[TVRB] 20日涨幅 9:26 口径名次读取失败（只影响说明文案）:', e && e.message);
        r20AucMap.value = null;
        r20AucDate.value = d;
      });
    }
    // ★★ [TVRB-AUC-BOARD 2026-11-10] 题材量比【全部规则】的 20 日涨幅候选池。
    //   恒 9:25 竞价口径 + 固定当日 9:25 名单（⛔ 排除 16:30 补位票）+ 只主板 + 腿数达标。
    //   §32：与上面的 readAuctionLegRange20Rank 共用同一份 Data 层缓存/单飞 ⇒ 0 新增网络请求。
    //   §10：失败 / 判不出 ⇒ 模块内记 ready=false；本看板回落旧榜并如实标注，
    //        且今天会被 resolveBuySettle 挂住不定稿（⛔ 不让会变的收盘口径结论上屏）。
    if (d) {
      ensureTvrbAuctionBoard(d).catch(function(e) {
        console.warn('[TVRB] 9:25 竞价口径 20 日榜计算失败（本日 20 日涨幅通道将如实标注）:', e && e.message);
      });
    }
    // ★★ [RULE-35 2026-11-18 用户口径] 第三十五条【30日涨幅抱团】的候选池。
    //   恒 9:26 **竞价口径**（用户原话「记住是竞价口径」）+ 固定当日 9:25 名单 + 只主板 + 腿数 ≥ 10。
    //   与上面的 20 日榜【同一套路、同一份指标行】⇒ §32 0 新增网络请求。
    //   §10：失败 / 判不出 ⇒ 模块内记 ready=false ⇒ 规则层【不接管】并如实标注「判不出」，
    //        ⛔ 绝不回落成「今天没有 30 日龙头」这种假结论。
    if (d) {
      ensureTvrbAuctionBoard30(d).catch(function(e) {
        console.warn('[TVRB] 9:26 竞价口径 30 日榜计算失败（第三十五条今日将如实标注判不出）:', e && e.message);
      });
    }
    // ①-c3 ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条【弱势市场补涨票】的【今日】输入：
    //   展示日 30日涨幅 9:25 竞价口径的全市场 Map（排名变化 + 市龙一 gate 都吃它）。
    //   ⚠️ 与上一交易日无关 ⇒ 必须排在下面 `!pd` 早退【之前】（同 curRangeMap 的理由：没有上一交易日也要能渲染当天）。
    //   §32：会话缓存 + 单飞（不新增上游请求）；§10：读失败也记日期（门控放行，规则层按判不出如实标注）。
    if (d && r30WeakTodayDate.value !== d) {
      readAuctionLegRange30Pct(d).then(function(m) {
        if (currentDate.value !== d) return;      // 竞态：期间切了日期 ⇒ 丢弃
        r30WeakTodayMap.value = (m && m.size > 0) ? m : null;
        r30WeakTodayDate.value = d;
      }).catch(function(e) {
        console.warn('[TVRB] 30日涨幅 9:25 竞价口径读取失败（第48条本次判不出）:', e && e.message);
        r30WeakTodayMap.value = null;
        r30WeakTodayDate.value = d;
      });
    }
    // ①-d ★ [EBB-R20 2026-10-20] 20日涨幅前五（总龙一~五）仍要跑：
    //   「20日涨幅」toggle / 决策看板 / 补位区块共用它，⛔ 不能因为题材量比换了数据源就停掉。
    //   但本看板的规则输入已改读上面的竞价口径榜，⛔ 不再消费它的发布结果（仅在判不出时回落）。
    //   幂等 + 会话缓存 + 单飞（不会多烧请求）。
    //   ⚠️ fire-and-forget：失败只留痕，⛔ 绝不阻塞看板（退潮规则本次不生效，§10 如实降级）。
    if (d) {
      // ★★ [DIVERGE-GATE-2 2026-10-24] 精算进度回报：占位里要能看见「20日涨幅精算 12/25」——
      //   用户问「计算判断有那么久吗」，答案就在这个分母上（25 只票的 K 线，不是 1 只）。
      //   ⚠️ 只有【本次会话的第一条】ensureRange20Leaders 调用带的 onProgress 会生效（单飞共享），
      //      拿不到进度就只是少一行小字，⛔ 不影响任何判定（§10 缺省不改行为）。
      range20Progress.value = null;
      ensureRange20Leaders(d, {
        onProgress: function(done, total) {
          if (currentDate.value !== d) return;      // 竞态：期间切了日期 ⇒ 丢弃
          range20Progress.value = { date: d, done: Number(done) || 0, total: Number(total) || 0 };
        }
      }).catch(function(e) {
        console.warn('[TVRB] 20日涨幅前五计算失败，退潮判定（20日口径）本次不生效:', e && e.message);
      });
      // ★ [DIVERGE 2026-10-20] 总龙首次分歧判定预热（内部自带 ensureRange20Leaders 单飞，
      //   不会重复请求；K 线 = 同花顺免费通道 0 额度）。fire-and-forget，失败如实降级。
      ensureLeaderDivergence(d);
      // ★★ [LD-CLOUD 2026-11-13] 第二十五条「首次 / 二次分歧」的**云端**判定（只读一行，不重算）：
      //   与上面那条【同帧起跑】——它的输入全在库里，不依赖 K 线；Worker 9:27 写完就能读到。
      //   ⛔ 失败只留痕（退潮规则退回旧口径），绝不阻塞看板。
      void ensureLeaderDivergeDays(d);
      // ★★ [DIVERGE-GUESS 2026-10-24] 猜测通道与上面两条【同帧起跑】（不等 rec 就绪）：
      //   它是「今天要不要先挂占位」的唯一输入，越早起跑越接近用户要的「秒显示」。
      void ensureDivergeGuess(d);
    }
    if (!pd) {
      prevRangeMap.value = null; prevRangeDate.value = '';
      // ★★ [ABNORMAL-10D 2026-11-13] 没有上一交易日 ⇒ 「异动次日」判不出（判据缺一天，§10 不猜）
      prevAuctionLeg10.value = null; prevAuctionLeg10Date.value = '';
      // ★★ [ABN-TB 2026-11-17] 没有上一交易日 ⇒ 更没有「前两个交易日」⇒ 第三天同题材监控判不出
      abnPrev2Leader.value = null; abnPrev2LeaderDate.value = '';
      abnPrev2Notes.value = null; abnPrev2NoteDate.value = '';
      // ★ [BUY-SETTLE] 没有上一交易日 ⇒ 与「昨日」相关的两项不参与门控（见门控调用处传的 prevDate）
      prevRangeTriedDate.value = '';
      // ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 没有上一交易日 ⇒ 第48条「排名变化」无基准（判不出，§10）
      r30WeakPrevPcts.value = null; r30WeakPrevDate.value = '';
      prevEbbDay.value = null; prevEbbDayDate.value = '';
      ebbHistory.value = []; ebbHistoryFrom.value = ''; ebbHistoryDate.value = d || '';
      return;
    }
    // ⚠️ 下面两条链【各自独立】判缓存、各自异步（⛔ 别用一个 early-return 串起来：
    //    十日涨幅已缓存、退潮表还没读时，早退会把退潮表这条链整个跳过）。
    // ①-b stock_range_pct：同一天已经读回来了 ⇒ 直接复用（日期级缓存，一天不会变）
    if (!(prevRangeDate.value === pd && prevRangeMap.value && prevRangeMap.value.size > 0)) {
      readRangePctForDate(pd).then(function(m) {
        // ⚠️ 竞态保护：读回来的这段时间里用户可能切了日期 / 数据刷新了 ⇒ 目标日期已变，丢弃本次结果
        if (getPreviousTradingDay(currentDate.value) !== pd) return;
        prevRangeMap.value = (m && m.size > 0) ? m : null;
        prevRangeDate.value = pd;
        // ★ [BUY-SETTLE] 读过（成功）⇒ 落「结论日期」，买点侧门控据此放行（见 prevRangeTriedDate）
        prevRangeTriedDate.value = pd;
      }).catch(function(e) {
        console.warn('[TVRB] 上一交易日十日涨幅读取失败，退潮首日规则本次不生效:', e && e.message);
        // ★ [BUY-SETTLE] 读过（失败）也落「结论日期」：退潮规则照样不生效（§10 不猜），
        //   但门控不能再等它 —— ⛔ 否则一次读失败就把买点侧永久锁死。
        if (getPreviousTradingDay(currentDate.value) === pd) prevRangeTriedDate.value = pd;
      });
    } else if (prevRangeTriedDate.value !== pd) {
      // 已经是「有数据」的状态但还没记过结论日期（例如从缓存直接命中）⇒ 补记，避免门控白等
      prevRangeTriedDate.value = pd;
    }
    // ①-b2 ★★ [ABNORMAL-10D 2026-11-13 用户口径] 上一交易日的【9:26 竞价口径】十日涨幅
    //   —— 判「总龙一异动次日」的唯一输入（用户原话「东方海洋，昨天竞价口径就超过 100% 了」）。
    //   `readAuctionLegRangeMap(pd)` = 与买点侧今日选股【同一个函数】（T 腿反解回竞价口径，§6）；
    //   纯只读、会话缓存 + 单飞（§32），不消耗猫抓额度。
    //   ⚠️ 读失败 ⇒ null ⇒ 规则层退回昨日收盘口径，并在文案里写明（§10 口径不许含糊）。
    if (prevAuctionLeg10Date.value !== pd) {
      readAuctionLegRangeMap(pd).then(function(m) {
        if (getPreviousTradingDay(currentDate.value) !== pd) return;   // 竞态：期间切了日期 ⇒ 丢弃
        prevAuctionLeg10.value = (m && m.size > 0) ? m : null;
        prevAuctionLeg10Date.value = pd;
      }).catch(function(e) {
        if (getPreviousTradingDay(currentDate.value) !== pd) return;
        console.warn('[TVRB] 昨日 9:26 竞价口径十日涨幅读取失败，异动次日判定退回收盘口径:', e && e.message);
        prevAuctionLeg10.value = null;
        prevAuctionLeg10Date.value = pd;
      });
    }
    // ①-b4 ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条【弱势市场补涨票】的【昨日】输入：
    //   上一交易日 **收盘口径** 30 日涨幅全市场表（排名变化的基准腿，与「30日涨幅」toggle 的排名变化同一份，§6）。
    //   `ensurePrevRankTable(pd,'close','r30')` 内部走 `readRange30Rows(pd)` + `buildRankTable`（r30 只支持 close 腿）；
    //   它的 `pcts` 是 `Map<股票名, number>` ⇒ 可直接作 `buildBoardRankTable` 的 `prevCloseMap`
    //   （⚠️ `buildBoardRankTable` 的 prevCloseMap 只认数字，传 {pct} 对象会被判 null）。
    //   ⚠️ 读失败也记日期（失败分支）：门控放行，规则层按「排名变化判不出」如实标注（§10）。
    if (r30WeakPrevDate.value !== pd) {
      ensurePrevRankTable(pd, 'close', 'r30').then(function(rec) {
        if (getPreviousTradingDay(currentDate.value) !== pd) return;   // 竞态：期间切了日期 ⇒ 丢弃
        r30WeakPrevPcts.value = (rec && rec.pcts && rec.pcts.size > 0) ? rec.pcts : null;
        r30WeakPrevDate.value = pd;
      }).catch(function(e) {
        if (getPreviousTradingDay(currentDate.value) !== pd) return;
        console.warn('[TVRB] 昨日收盘口径 30日涨幅名次表读取失败（第48条排名变化判不出）:', e && e.message);
        r30WeakPrevPcts.value = null;
        r30WeakPrevDate.value = pd;
      });
    }
    // ①-b3 ★★ [ABN-TB 2026-11-17 用户口径] 第三十四条【延伸】「异动后的第三天 ⇒ 同题材禁入」的输入。
    //   为什么读【前两个交易日】而不是上一个：用户把时间轴切得很清楚 ——
    //     异动日 D0（11-12）⇒ 次日 D+1（11-13）由原口径【全场空仓】⇒ 第三天 D+2（11-16）
    //     只禁【同题材】⇒ 第四天 D+3（11-17）恢复正常。所以本条只需要 D-2 这一天的两份事实。
    //   ⚠️ 只判「前两个交易日」，⛔ 不做「再往前再找一次异动」的扩展：用户口径是
    //     「记住总龙一【第一次】监管异动……重点监控第三天，第四天按照正常流程走」，
    //     找更早的日子会让禁令无限延长（那是与用户口径相反的方向）。
    const pd2 = getPreviousTradingDay(pd) || '';
    if (!pd2) {
      abnPrev2Leader.value = null; abnPrev2LeaderDate.value = '';
      abnPrev2Notes.value = null; abnPrev2NoteDate.value = '';
    } else {
      // ① D-2 的【市龙一】= 9:26 竞价口径 30 日涨幅榜第 1 名·主板
      //   ★★ [ABN-TB-MKTDRAGON 2026-11-26] 旧实现读的是「D-2 十日涨幅 Map 再挑最高票」，
      //     与正文 11-25 已收窄的「只认市龙一」不一致 ⇒ 11-24 北纬科技（非市龙一）被误当触发源。
      //     现在直接复用 `buildTvrbAuctionBoard30`（与第三十五条 / 市龙一~五标签同一份判据，§6）。
      if (abnPrev2LeaderDate.value !== pd2) {
        Promise.all([
          readAuctionLegRange30Pct(pd2).catch(function() { return null; }),
          readMarketMetricsForDate(pd2, 'auction').catch(function() { return null; })
        ]).then(function(pair) {
          if (getPreviousTradingDay(getPreviousTradingDay(currentDate.value)) !== pd2) return;  // 竞态：期间切了日期 ⇒ 丢弃
          const board = buildTvrbAuctionBoard30(pair[0], pair[1]);
          const top = (board && board.ready && Array.isArray(board.rank) && board.rank.length > 0)
            ? board.rank[0] : null;
          const nm = top ? String(top.stock || '').trim() : '';
          abnPrev2Leader.value = nm ? { name: nm, pct: top.pct } : null;
          abnPrev2LeaderDate.value = pd2;
        }).catch(function(e) {
          if (getPreviousTradingDay(getPreviousTradingDay(currentDate.value)) !== pd2) return;
          console.warn('[TVRB] 前两个交易日 9:26 竞价口径 30 日榜读取失败，异动第三天监控判不出:', e && e.message);
          abnPrev2Leader.value = null;
          abnPrev2LeaderDate.value = pd2;
        });
      }
      // ② D-2 竞价名单每行的 note（取那只票当天的【细分题材串】——
      //   题材库里 东方海洋 只有 「水产品,农业」，缺「东方 / 羊字辈」，只有 note 写全了）
      if (abnPrev2NoteDate.value !== pd2) {
        readAuctionNoteTopicsForDate(pd2).then(function(m) {
          if (getPreviousTradingDay(getPreviousTradingDay(currentDate.value)) !== pd2) return;
          abnPrev2Notes.value = (m && m.size > 0) ? m : null;
          abnPrev2NoteDate.value = pd2;
        }).catch(function(e) {
          if (getPreviousTradingDay(getPreviousTradingDay(currentDate.value)) !== pd2) return;
          // §10：读失败 ⇒ 本条【判不出】（提示板会如实写），⛔ 绝不当作「那天没有同题材」
          console.warn('[TVRB] 前两个交易日竞价名单题材读取失败，异动第三天监控判不出:', e && e.message);
          abnPrev2Notes.value = null;
          abnPrev2NoteDate.value = pd2;
        });
      }
    }
    // ② tvrb_ebb_days：一次读【今天 + 上一交易日】两行（§32 一次 in 查询；
    //    今天那行用不着判首日，但读回来能让 upsert 前的判断看到「今天已经写过什么」——幂等且省一次往返）
    if (prevEbbDayDate.value !== pd) {
      readEbbDays([d, pd]).then(function(m) {
        if (getPreviousTradingDay(currentDate.value) !== pd) return;
        prevEbbDay.value = m.get(pd) || null;
        prevEbbDayDate.value = pd;
      }).catch(function(e) {
        // §10：读失败 ⇒ 按「没有落库判定」处理（规则层会用行情行推断）—— 但必须可见
        console.warn('[TVRB] 退潮判定表读取失败，本次按昨日行情行推断首日:', e && e.message);
        prevEbbDay.value = null;
        prevEbbDayDate.value = pd;
      });
    }
    // ③ ★ [EBB-R20 2026-10-20] 近 22 个交易日的退潮判定历史（「首次 / 二次确认 / 无第三次」的输入）。
    //   ★ [EBB-20D 2026-10-22 用户口径] 行数 = EBB_EVENT_WINDOW_DAYS + 2：
    //     前 20 天是事件窗口，多取的 2 天只用来证明「窗口第一天那笔不是延续日」
    //     （用户原话「时间太短没有检查到10月13日那天」⇒ 10 天窗口跨不过一个完整老周期）。
    //   一次 in 查询（§32）；每行带上自己的上一交易日（日期链在此算好，规则层保持纯函数）。
    if (ebbHistoryDate.value !== d) {
      const histDates = [];
      let cur = d;
      for (let i = 0; i < (EBB_EVENT_WINDOW_DAYS + 2); i++) {
        cur = getPreviousTradingDay(cur);
        if (!cur) break;
        histDates.push(cur);
      }
      if (histDates.length >= 2) {
        // ★ [EBB-20D] 窗口起点 = 第 EBB_EVENT_WINDOW_DAYS 个交易日（含 pd 那一格）
        const winFrom = histDates[EBB_EVENT_WINDOW_DAYS - 1] || histDates[histDates.length - 1] || '';
        readEbbDays(histDates).then(function(m) {
          if (currentDate.value !== d) return;   // 竞态保护：期间切了日期 ⇒ 丢弃
          const rows = [];
          for (let i = 0; i < histDates.length; i++) {
            const r = m.get(histDates[i]);
            if (!r) continue;
            rows.push({
              date: histDates[i],
              prevDate: histDates[i + 1] || '',
              leaderStock: r.leaderStock,
              leaderTopic: _ebbTopicOnDate(histDates[i], r.leaderTopic),
              ebb: r.ebb
            });
          }
          ebbHistory.value = rows;
          ebbHistoryFrom.value = winFrom;
          ebbHistoryDate.value = d;
          // ★★ [SWITCH 2026-10-22] 顺带判一下「今天是不是切换日」（第二十八条）：
          //   是 ⇒ 才去读近 20 个交易日的每日榜（普通日子多打一次 REST 纯属浪费，§32）。
          //   ⛔ 判据用规则层的 detectSwitchDay（同一把尺子），这里只做【要不要取数】的决策。
          //   ★ [CORE-CAT 2026-10-22] 第三个入参传大类归一函数：否则「文化传媒 vs AI应用」
          //     跨不过去，切换日会在题材名漂移的那天静默失效（与 10-22 误判同一根因）。
          const ppd = pd ? getPreviousTradingDay(pd) : '';
          const _sw = ppd ? detectSwitchDay(rows, ppd, makeCoreTopicResolver(getCoreTopicsForDate(d)), winFrom) : null;
          if (_sw) {
            ensureTop5History(d);
            // ★★ [LEADER-FIRST-TOPIC 2026-11-12 用户口径] 顺带算「老题材（大类）」——
            //   只在切换日触发（普通日子多读 20 天原始行纯属浪费，§32）。
            ensureLeaderFirstTopic(d, _sw.leaderName);
          }
        }).catch(function(e) {
          // §10：读失败 ⇒ 按「没有历史」处理（规则层按 0 次事件 = 首次退潮）—— 但必须可见
          console.warn('[TVRB] 退潮判定历史读取失败，本次按 0 次事件（首次退潮）处理:', e && e.message);
          ebbHistory.value = [];
          ebbHistoryFrom.value = '';
          ebbHistoryDate.value = d;
        });
      } else {
        ebbHistory.value = [];
        ebbHistoryFrom.value = '';
        ebbHistoryDate.value = d;
      }
    }
  }, { immediate: true });

  // ★★ [TVRB-PLAN-SNAPSHOT 2026-11-11] 当日「定稿存档」的状态（按日期，⛔ 不拿 A 日顶 B 日）。
  //   状态：loading / hit / empty / unavailable / error / corrupt / **stale**。
  //   · hit    = 存档有效 ⇒ `displayPlan` 直接读它，屏幕与「会漂移的库内行情」脱钩；
  //   · stale  = 规则指纹变了（用户改了核心词同义词）⇒ 允许按新规则重算，定稿后**覆盖存档**；
  //   · 其余是 Data 层四态 + 解码损坏，各自在说明区可见（§10）。
  //   ⚠️ 「结果不是一成不变」是用户明确口径：一天一行，但**可修订**，⛔ 不是锁死不覆盖。
  const planSnapshot = ref(null);   // { date, status, plan?, rulesSig?, selectionSig?, revision?, settledAt? }
  let _disposed = false;            // 异步读档回来时组件可能已卸载 ⇒ 不再回写任何结论（§32）

  /**
   * ★★ [SELL-AUTO 2026-11-12 用户口径] 【前一交易日买点侧】的股票名（卖点侧成员的主力来源）。
   *
   * 用户原话：「你把昨日的买点侧统一放到次日的卖点侧，这样就不要我手动添加，
   *   因为我早上也是按照买点侧那里买的……那些持有、卖出的标签你看怎么不冲突，要区分开来。」
   *
   * 为什么必须是异步 + ref：昨日买点侧的唯一可信来源 = `tvrb_plan_snapshot(前一日)` 的定稿结论
   * （`readPlanSnapshot` 有会话缓存 + 单飞，§32）；解码 / 取名单是纯函数，放在
   * `plan-live-overlay#collectBuyNames`（与「买点块清单」同一套遍历，§6）。
   *
   * ⚠️ 形状 = `{ date, names: string[]|null, status }`：
   *    · `names === null` ⇒ **未知**（读不到 / 表不存在 / 存档损坏 / 那天没定稿）⇒ 卖点侧只用标签，
   *      并在说明区如实标注（§10：⛔ 绝不把「读不到」折成「昨天买点侧一只都没有」）。
   *    · 消费侧必须**核对日期**（`state.date === prevDate`）⇒ 切日期那一帧不会拿 A 日顶 B 日。
   */
  const prevBuyPlanNames = ref({ date: '', names: null, status: 'idle' });

  /**
   * ★★ [NEXT-DAY-BUY 2026-11-27 用户口径 · 规则手册八修] 第二十八条【次日承接】名单。
   *
   * 用户原话：「还有就是次日要继承下第二十八条次日买的票……只继承一天啊，不要无限继承，
   *   不要乱继承」，并明确「灰色行的股票不要继承」。
   *
   * 形状 = `{ date, names: string[]|null, note }`：
   *   · `names === null` ⇒ **未知**（读不到 / 表不存在 / 存档损坏 / 那天没定稿）⇒ 今天不渲染承接块，
   *     并在说明区如实标注（§10：⛔ 绝不把「读不到」折成「昨天没有次日买」）；
   *   · `names === []`   ⇒ 那天**确实没有**次日买（新龙全被灰掉了 / 那天不是切换日）。
   *
   * 为什么复用 `_loadPrevBuyPlanNames`：它已经在读【上一交易日】的 `tvrb_plan_snapshot` 并解码，
   *   这里只是从**同一份解码结果**里多取一个字段 ⇒ 零额外请求（§32）。
   *
   * ⛔ 只继承一天：来源恒为上一交易日，⛔ 不再往更早翻（用户「不要无限继承」）。
   */
  const prevNextDayBuy = ref({ date: '', names: null, note: '', status: '' });

  /**
   * ★★ [ROUNDABOUT 2026-11-29 用户口径 · 2026-11-30 性能修订] 第三十九条【绕异动成功（假死回生）】的事实。
   *
   * 形状 = `{ date, status, ok, hit, hits, note, error }`：
   *   · `ok:true` + `hit` ⇒ 命中那一只（当天唯一可买）；
   *   · `ok:false` ⇒ 判不出（三天竞价行 / 指数腿 / 逐日腿缺）⇒ 规则层不施加限制，说明区如实标注（§10）。
   *
   * 🔴 [2026-11-30 定稿铁律 · 用户原话]「第一次出结果就是最终答案，定稿后盘中不许再变」。
   *   所以本条事实**必须在定稿前**等一次；⛔ 绝不允许「定稿后再解冻改板」——
   *   那会让用户在竞价时间按 A 下单，盘中却看到 B，直接造成损失。
   *
   * 做法：
   *   ① 切日期时**并行**开始读（与其它首屏数据同时走），不额外串行；
   *   ② 定稿门控第 ⑲ 项等它一次，**上限 8s**（`ROUNDABOUT_WAIT_MS`）——超时/失败都算「读过」，
   *      本次按判不出处理（§10），之后⛔ 不再补、不再改；
   *   ③ 无命中 ⇒ 只置 `roundaboutTried`（定稿前的一次重算），⛔ 不写事实 ref / 不产生任何可见变化；
   *   ④ 命中 / 判不出 ⇒ 写一次事实 ref，随首屏那一份定稿一起出结果，之后冻结。
   *   ⚠️ 消费侧必须核对日期（`date === 展示日`），切日期那一帧⛔ 不拿 A 日顶 B 日。
   */
  const roundaboutFact = ref({ date: '', status: '', ok: false, hit: null, hits: [], note: '', error: '' });
  // 非响应式去重表（§19：不要用响应式状态做「读没读过」的开关）：同一天只读一次。
  const _roundaboutLast = { date: '', status: '' };
  // 门控第 ⑲ 项：记录「哪一天已经读过（成功/失败/超时都算）」，值是日期串。
  const roundaboutTried = ref('');
  // 定稿前等待本条事实的上限：超过就按判不出放行，⛔ 不拖住整块看板、⛔ 更不许事后补。
  const ROUNDABOUT_WAIT_MS = 8000;

  function _loadRoundaboutFact(d) {
    const key = String(d || '').trim();
    if (!key) return;
    if (_roundaboutLast.date === key) return;        // 同一天已读 / 正在读 ⇒ 不重复请求
    const pd = getPreviousTradingDay(key) || '';
    const pd2 = pd ? (getPreviousTradingDay(pd) || '') : '';
    _roundaboutLast.date = key;
    _roundaboutLast.status = 'loading';
    if (!pd || !pd2) {
      _roundaboutLast.status = 'done';
      roundaboutTried.value = key;
      return;
    }
    let settled = false;
    let timer = null;
    const finish = function(f) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (_disposed) return;
      if (_roundaboutLast.date !== key) return;                       // 已切走
      if (String(currentDate.value || '').trim() !== key) return;
      _roundaboutLast.status = 'done';
      const ok = !!(f && f.ok === true);
      const hit = (f && f.hit) || null;
      // 先放行定稿，再决定要不要写事实 ref（都发生在**定稿之前**，不存在改板）。
      roundaboutTried.value = key;
      // ★ 无命中 ⇒ ⛔ 不写事实 ref：绝大多数日子零额外重算、零可见变化。
      if (ok && !hit) return;
      roundaboutFact.value = {
        date: key,
        status: 'done',
        ok: ok,
        hit: hit,
        hits: (f && Array.isArray(f.hits)) ? f.hits : [],
        note: (f && f.note) || '',
        error: (f && f.error) || ''
      };
    };
    const timer2 = setTimeout(function() {
      finish({ ok: false, note: '第三十九条事实读取超过 ' + Math.round(ROUNDABOUT_WAIT_MS / 1000) + ' 秒 ⇒ 本次按【判不出】处理' });
    }, ROUNDABOUT_WAIT_MS);
    timer = timer2;
    readRoundaboutAbnormalFact({ asOf: key, pd: pd, pd2: pd2 }).then(function(f) {
      finish(f);
    }).catch(function(e) {
      finish({ ok: false, note: '', error: String((e && e.message) || e) });
    });
  }

  // ★★ [RULES-BUMP-ALL 2026-11-14 用户口径] 这里原有一个 `_bjTodayKey()`（北京「今天」日期串），
  //   唯一用途是给 `allowRulesInvalidation` 传「今天 true / 历史日 false」，让规则升级只重算今天。
  //   用户本轮明确推翻（原话「这个和规则没有关吧？你重算一遍」）⇒ 该选项与它一起删除，
  //   ⛔ 别再复活「历史日不重算」这条护栏（切日期不飘移由内容 hash 指纹 + revision 幂等保证）。

  /**
   * 读前一交易日的买点侧名单。切日期时调用（与 `_loadPlanSnapshot` 同一个入口）。
   * ⛔ 只有「定稿存档」算数：`stale` / `corrupt` / `empty` / `error` / `unavailable` 一律 names=null，
   *    ⛔ 绝不拿「会漂移的库内行情重算一遍」当昨日买点侧（那正是 11-11 用户「越改越乱」的根源）。
   */
  function _loadPrevBuyPlanNames(d) {
    const key = String(d || '').trim();
    // ★★ [TAG-ENSURE 2026-11-12] 进入本看板先保证【标签库】真的读回来了。
    //   卖点侧成员有一半来自 `auction_board_tags(前一交易日)`，而那个库只在 App 启动读一次、
    //   **失败不重试** ⇒ 一次网络抖动就会整场会话都「没有标签」⇒ 卖点侧整段空，
    //   而界面看不出任何异常（§10 静默空最难查）。这里只在「没读过」时补一次（§32 不重复请求）。
    try {
      const _tagStore = useAuctionTagStore();
      if (_tagStore && typeof _tagStore.ensureLoaded === 'function' && _tagStore._cloudLoaded !== true) {
        _tagStore.ensureLoaded().then(function(ok) {
          if (_disposed) return;
          _dbgLog('[TVRB-TAG-ENSURE] 标签库补读' + (ok ? '成功' : '失败（卖点侧可能缺票）'));
        });
      }
    } catch (e) { /* 标签库不可用不阻断本看板（§10 由说明区如实标注） */ }
    const prev = key ? getPreviousTradingDay(key) : '';
    if (!prev) {
      prevBuyPlanNames.value = { date: '', names: null, status: 'no-prev-day' };
      prevNextDayBuy.value = { date: '', names: null, note: '' };
      return;
    }
    prevBuyPlanNames.value = { date: prev, names: null, status: 'loading' };
    // ★★ [NEXT-DAY-BUY] 同一次异步读档里一起清空（⛔ 不许留着上一天的名字当今天的承接名单）
    //   `status` 三态：'' 未开始 / 'loading' 读档中 / 'hit' 读到了（含「确实没有」= names: []）/ 'error' 读失败。
    //   ⚠️ [NEXT-DAY-BUY-3 2026-11-28] `_persistPlanSnapshot` 靠 'loading' 拦住「跨日输入还没到就冻结结论」。
    prevNextDayBuy.value = { date: prev, names: null, note: '', status: 'loading' };
    // ★★ [SNAPSHOT-RETRY 2026-12-07 用户报障「8-12 说昨日名单读不到，可昨天破百明明有两只票」]
    //   第41条【首日破百次日】的唯一输入 = 前一交易日的定稿存档。
    //   手机网络一次 `Failed to fetch` 就会把这一整天定死成「读不到（存档不可用）」——
    //   因为 ref 只在切日期时读一次，失败后**不会自己再读**（§10 一次失败 ≠ 永久结论）。
    //   ⇒ 这里对「读失败 / 读空」退避重试（重试必须真发请求，见 readPlanSnapshotFresh）。
    //   ⚠️ 重试期间 status 保持 'loading' ⇒ 第41条显示「正在读取昨日龙…」，⛔ 不冻结半成品。
    //   ⚠️ 只重试「读失败（error）」：`empty` = 这天确实没有存档行，重试没有意义（⛔ 别白等 6 秒）。
    const _RETRY_DELAYS = [800, 1600, 3200];
    const _readUpTo = function(attempt) {
      const reader = attempt === 0 ? readPlanSnapshot : readPlanSnapshotFresh;
      return reader(prev).then(function(res) {
        const r0 = res || { status: 'error', reason: 'empty-result' };
        if (r0.status !== 'error' || attempt >= _RETRY_DELAYS.length) return r0;
        if (_disposed || String(currentDate.value || '').trim() !== key) return r0;
        _dbgLog('[TVRB-SELL-AUTO] 昨日 ' + prev + ' 存档读取 ' + r0.status +
          (r0.reason ? '（' + r0.reason + '）' : '') + ' ⇒ ' + _RETRY_DELAYS[attempt] +
          'ms 后第 ' + (attempt + 2) + ' 次重试（第41条唯一输入，⛔ 不许一次抖动就定死空仓）');
        return new Promise(function(resolve) { setTimeout(resolve, _RETRY_DELAYS[attempt]); })
          .then(function() {
            if (_disposed || String(currentDate.value || '').trim() !== key) return r0;
            return _readUpTo(attempt + 1);
          });
      });
    };
    _readUpTo(0).then(function(res) {
      if (_disposed) return;
      if (String(currentDate.value || '').trim() !== key) return;   // 竞态：用户已经切走
      const r = res || { status: 'error', reason: 'empty-result' };
      if (r.status !== 'hit') {
        prevBuyPlanNames.value = { date: prev, names: null, status: r.status || 'error' };
        // ★ 读不到 ⇒ 承接名单 names 保持 null（未知）⇒ 今天不渲染承接块（§10 不瞎猜）
        //   ⚠️ status 必须离开 'loading'，否则 `_persistPlanSnapshot` 会一直被拦住（永远不定稿）。
        prevNextDayBuy.value = { date: prev, names: null, note: '', status: 'error' };
        // ★ 读不到 ⇒ 承接名单 names 保持 null（未知）⇒ 今天不渲染承接块（§10 不瞎猜）
        _dbgLog('[TVRB-SELL-AUTO] 昨日 ' + prev + ' 的定稿存档不可用（' + (r.status || 'error') +
          '）⇒ 今日卖点侧只用「昨日买入/持有」标签，可能缺票（不会瞎猜）');
        return;
      }
      const dec = decodePlanSnapshot(r.row && r.row.plan);
      if (!dec.ok) {
        prevBuyPlanNames.value = { date: prev, names: null, status: 'corrupt' };
        prevNextDayBuy.value = { date: prev, names: null, note: '', status: 'error' };
        _dbgLog('[TVRB-SELL-AUTO] 昨日 ' + prev + ' 存档解码失败（' + dec.reason +
          '）⇒ 今日卖点侧只用标签');
        return;
      }
      const names = collectBuyNames(dec.plan);
      // ★★ [LIFE-ONE-DAY 2026-12-11 用户口径] 续命只续一天：把昨日【续命】名单一起带出去，
      //   今天规则层拿到它 ⇒ 昨日已续命的票今天不得再续命（卖点侧同步改「不再持有」）。
      const _ndlPrev = (dec.plan && dec.plan.newDragonLife) ||
        (dec.plan && dec.plan.buy && dec.plan.buy.newDragonLife) || null;
      const lifeNames = (_ndlPrev && Array.isArray(_ndlPrev.picks))
        ? _ndlPrev.picks.map(function (x) { return String((x && x.name) || '').trim(); }).filter(Boolean)
        : [];
      // ★★ [FAKE-BREACH 2026-12-07 用户口径] 第41条要区分「昨天没买」和「昨天是【伪破百日】」：
      //   后者买点侧照样空仓，但文案必须写明「伪破百次日 ⇒ 第41条不启动」，⛔ 不许退化成
      //   「昨日买点名单读不到 / 昨天没买」那种含糊话（用户会以为又是读档失败）。
      // ★★ [SNAPSHOT-TRUST 2026-12-08 用户报障] 还要区分「这份存档是不是现行规则算的」：
      //   旧版本存档既没有 fakeBreach、又留着旧结论（6-29 的兴业科技 / 旭光电子）⇒ 6-30 就会显示
      //   【持有/买入昨日龙】并把错结论冻死。⇒ 旧版本 ⇒ rulesCurrent=false（今天不拿它定结论、不落库）。
      const _ncFact = (dec.plan && dec.plan.newCycle) ? dec.plan.newCycle : null;
      const prevFakeBreach = _ncFact
        ? (_ncFact.fakeBreach === true ? true : (_ncFact.fakeBreach === false ? false : null))
        : null;
      prevBuyPlanNames.value = {
        date: prev,
        names: names,
        lifeNames: lifeNames,
        status: 'hit',
        fakeBreach: prevFakeBreach,
        rulesCurrent: isRulesSigCurrent(r && r.row && r.row.rules_sig)
      };
      // ★★ [NEXT-DAY-BUY 2026-11-27] 第二十八条【次日承接】：同一份解码结果里取 `newDragon.nextDayBuy`。
      //   · 取到 ⇒ 今天渲染承接块（名单在【昨天收口时】已经剔掉了灰行）；
      //   · 取不到 ⇒ `[]`（那天确实没有次日买，是新龙被灰掉了 / 不是切换日），⛔ 不是「读不到」。
      const ndb = collectNextDayBuy(dec.plan, { withPicks: true });
      prevNextDayBuy.value = {
        date: prev,
        names: ndb ? ndb.names : [],
        // ★ [NEXT-DAY-BOLL 2026-12-27] 带上 source picks 的 code，
        //   让承接块在今日题材里反查不到时也能显示 BOLL 标签（新疆火炬）。
        picks: ndb && Array.isArray(ndb.picks) ? ndb.picks : [],
        note: ndb ? ndb.note : '',
        status: 'hit'
      };
      _dbgLog('[TVRB-SELL-AUTO] 昨日 ' + prev + ' 买点侧 ' + names.length + ' 只 ⇒ 今日卖点侧自动继承：' +
        (names.slice(0, 12).join('、') || '(空)') + (names.length > 12 ? ' …' : '') +
        '｜第二十八条次日承接：' + (ndb ? ndb.names.join('、') : '(无)'));
    }).catch(function(e) {
      if (_disposed) return;
      if (String(currentDate.value || '').trim() !== key) return;
      prevBuyPlanNames.value = { date: prev, names: null, status: 'error' };
      prevNextDayBuy.value = { date: prev, names: null, note: '', status: 'error' };
      _dbgLog('[TVRB-SELL-AUTO] 读昨日买点侧异常：' + String((e && e.message) || e));
    });
  }

  /**
   * ★★ [NEXT-DAY-BUY 2026-11-27] 注入规则层的【次日承接】输入（`o.prevNextDayBuy`）。
   *
   * 三道闸（缺一 ⇒ null = 「今天没有承接」，⛔ 绝不拿 A 日顶 B 日）：
   *   ① 必须已经读完（loading / 未读 ⇒ names 不是数组 ⇒ null）；
   *   ② `date` 必须【正好是】当前日期的上一交易日（切日期那一帧名字还是旧日期的）；
   *   ③ 名单非空（空数组 = 那天确实没有次日买 ⇒ 不建块，§11 零渲染）。
   */
  const prevNextDayBuyForDay = computed(function() {
    const d = String(currentDate.value || '').trim();
    const v = prevNextDayBuy.value;
    if (!d || !v || !v.date || !Array.isArray(v.names) || v.names.length === 0) return null;
    if (v.date !== (getPreviousTradingDay(d) || '')) return null;
    return v;
  });

  /** 第⑭项门控输入：这一天的存档【读完了没有】。只有 loading 拦，其余状态都算读过（§10）。 */
  const planSnapshotReady = computed(function() {
    const d = String(currentDate.value || '').trim();
    if (!d) return true;
    const s = planSnapshot.value;
    if (!s || s.date !== d) return false;
    return s.status !== 'loading';
  });

  /**
   * ★★ [REVISABLE 2026-11-11] 当前【规则输入指纹】（响应式，纯内容 hash）。
   *   ⚠️ 必须用内容而不是 `getCoreTopicsVersion()`：后者是内存计数器，刷新页面就归零，
   *      拿它当存档版本 ⇒ 每次开页面都误判「规则变了」⇒ 历史日天天重算覆盖。
   *   ⚠️ 核心词云端没加载完时返回 ''：首屏默认词表指纹必然与存档不同，
   *      此刻判 stale 会在数据没齐时覆盖一份好存档（§10 / §11）⇒ 加载完再由 watch 校验。
   */
  const currentRulesSig = computed(function() {
    void getCoreTopicsVersion();                    // 增删改核心词 ⇒ 版本号变 ⇒ 重算指纹
    void getTempCoreTopicsToken();                  // [TEMP-CORE] 临时词新增/关停/恢复 ⇒ 指纹重算
    void getTopicLibraryVersion();                  // ★ [TOPIC-LIB-SIG] 手动改个股题材 ⇒ 指纹最后一段变
    void getManualTopicEdit();                      // ★ [TOPIC-EDIT-SYNC] 手动纠错信号 ⇒ 允许今天重算
    if (!isCoreTopicsCloudLoaded()) return '';
    // 🔴 [TEMP-CORE] 临时词没读过之前【禁止算指纹】：此刻会退回主流表，指纹与存档不同 ⇒
    //   在数据没齐时把好存档判 stale 覆盖（§10/§11）。读失败也算「读过」，不会永久挂起。
    if (!isTempCoreTopicsLoaded()) return '';
    // ★★ [TOPIC-LIB-SIG 2026-11-12] 第三段 = 个股题材库内容指纹：它变了 ⇒ 存档判过期，
    //   而且【历史日期也要重算】（用户口径：改了题材，历史选票跟着改）。
    // [TEMP-CORE] 第一段改按【当天有效词表】算：只有临时词生效的那几天指纹会变 ⇒
    //   历史日 / 区间外日期的存档原样命中，不需要额外机制（〇·a）。
    return buildRulesFingerprint(getCoreTopicsForDate(currentDate.value), getTopicLibraryDigest());
  });

  /** 说明区警示：⛔ 不改存档 plan 里的 notes（那会污染「定稿那一刻」的原始内容）。 */
  const planSnapshotNotice = computed(function() {
    const d = String(currentDate.value || '').trim();
    const s = planSnapshot.value;
    if (!d || !s || s.date !== d || s.status === 'loading') return [];
    if (s.status === 'hit') {
      const at = s.settledAt ? String(s.settledAt).slice(0, 16).replace('T', ' ') : '当日竞价期';
      const rev = Number(s.revision) || 1;
      return ['✅ 本日为【9:25 竞价口径定稿存档】（' + at + (rev > 1 ? '，第 ' + rev + ' 版' : '') +
        '）⇒ 复盘直接读取这一份结论，收盘后行情漂移、刷新、切走再切回都不会改变它；' +
        '若你在核心词管理里改了同义词，本日结论会按新规则重算并自动修订存档。'];
    }
    if (s.status === 'stale') {
      // ★ [SNAPSHOT-INPUTS] 两种过期原因都要说人话，⛔ 别把「数据补全了」说成「你改了核心词」。
      if (s.reason === 'inputs-healed') {
        return ['🔄 检测到【本次竞价数据已补齐】（20日涨幅竞价口径榜 / 量比 / 补位池）' +
          '⇒ 本日存档当时是在数据残缺时定稿的，正在用完整数据重算并自动修订（revision +1）。'];
      }
      return ['🔄 检测到【核心词 / 题材规则已变更】⇒ 本日存档正在按新规则重算，' +
        '算出干净结论后会自动修订这一天的存档（revision +1）。这是你主动纠错后的正常更新。'];
    }
    if (s.status === 'empty') {
      return ['📝 该日【暂无定稿存档】⇒ 本次按恒竞价口径算出的结论会**立即存入**（任何日期都存，' +
        '不必等新交易日）；以后复盘直接读它。'];
    }
    if (s.status === 'unavailable') {
      return ['⚠️ 结论存档表字段缺失或表未建立 ⇒ 暂时无法存/读结论。' +
        '在 Supabase SQL Editor 重跑 db/create_tvrb_plan_snapshot.sql（幂等，会补列）后生效。'];
    }
    if (s.status === 'corrupt') {
      return ['⚠️ 该日存档内容损坏（' + (s.reason || '结构校验未通过') +
        '）⇒ 已拒绝把它当结论显示；本次按恒竞价口径重算出的干净结论会修复并覆盖这一行。'];
    }
    return ['⚠️ 当日结论存档读取失败（' + (s.reason || '未知原因') +
      '）⇒ 已按恒竞价口径重算供你复盘，但**本次不写库**：读失败时不知道库里原来有没有好存档，' +
      '⛔ 绝不拿重算结果去覆盖（§10 / §11）。'];
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // ★★ [DEV-RULE 2026-11-25] 官方偏离值取数器 —— **必须声明在 `data` 之前**：
  //   本轮起偏离值事实是【规则输入】（第三十四条全场异动 / 三十六条逼近不买 / 三十六·b 异动卖），
  //   而 `data` 里的 `buildTopicVolRatioPlan` 要读 `_dev.devFacts`。声明在 `data` 之后会踩 TDZ
  //   （`data` 是 computed，若在任何一行把它求值在声明之前 ⇒ ReferenceError），故提前到这里。
  //   ⚠️ 面板/徽标那套（`devMap` / `rowsFor` / `meta`）仍在下方用到，只是取数器本体挪上来了。
  // ════════════════════════════════════════════════════════════════════════════════════════
  const _dev = useAbnormalDeviation();

  /**
   * ★★ [DEV-RULE 2026-11-25] 官方偏离值事实「落地了没有」—— 买点侧定稿门控第⑰项的判据。
   *
   * 三态（§10：判据必须可判定，⛔ 不靠「等够几秒」猜）：
   *   · 日期对不上（还没为这一天读完）⇒ false（等）；
   *   · 算出了结果（`ready>0`）⇒ true；
   *   · 没结果但**不再重试**（`pending=false`：已过 09:30 / 已收盘 / 历史日 / 一只票都不用算）
   *     ⇒ true（放行并如实降级，说明区会写「N 只算不出、没有施加限制」）。
   * ⛔ 不读 `deviationUniverse`（它依赖主计划 ⇒ 会构成 computed 环）；「没有票要算」这一支
   *    已在 `useAbnormalDeviation#load([])` 里落成空事实（asOf 正确、pending=false）。
   */
  function _devFactsGate(d) {
    if (!d) return true;
    const f = _dev.devFacts.value || {};
    if (String(f.asOf || '') !== String(d)) return false;
    if (Number(f.ready) > 0) return true;
    return f.pending !== true;
  }

  /**
   * 某交易日「合计 N 行」（= 正式成员 + 自动补）。§6 单一实现 = `board-total-count.js`，⛔ 不在这里重算。
   * §10：判不出（行情未加载 / 名单为空）⇒ null，⛔ 不返回 0 冒充「真的没有」。
   */
  const _ncTotalOf = function(x) {
    const dd = String(x || '').trim();
    if (!dd) return null;
    try {
      const b = computeAuctionBoardTotal(dd);
      return (b && typeof b.total === 'number') ? b.total : null;
    } catch (e) {
      return null;
    }
  };

  /**
   * ★★ [FAKE-BREACH 2026-12-07 用户口径] 新周期窗口的【阶段 + 起点 D】—— 提前算一次：
   *   ① `data` 里的第40/41/42/43条共用这一份（§6 不在两处各算一遍）；
   *   ② D+2 起要判「窗口起点是不是伪破百日」，那是【跨日存档事实】，需要一个按 D 日期的读取触发点。
   *
   * 🔴 [NEW-CYCLE-TOTAL-COUNT 2026-12-12 用户口径] 计数口径 = 看板第一页【合计 N 行】，⛔ 不是同花顺条数。
   *   用户原话：「我都是按照合计的来计算了，12月7日，最近多板源确实是77，但是合计的是93条啊……
   *     要用合计的，不是同花顺最近多板源数量。」
   *   ⇒ 计算全部走 `new-cycle-counts.js`（合计优先、判不出回落条数），⛔ 本处不再自己读 `shuliang`。
   *   ⚠️ 成本：从今天沿交易日链【回溯到最近一次破百】即停（不是全表 239 天逐日算合计），
   *      正常窗口只有 2~10 天 ⇒ 切日期不会因此变卡（[PERF 2026-12-08] 的约束照旧）。
   */
  const _ncWindowPhase = computed(function() {
    const d = String(currentDate.value || '').trim();
    if (!d) return null;
    // ★★ [NC-REACTIVE 2026-12-18 事故：9:26 结论没落库 ⇒ 导入题材后重算变票]
    //   本 computed 读的 `getRecentMultiData()`（全表内存缓存）与 `computeAuctionBoardTotal`
    //   （app-core 的 getTodayGroupList）都是【非响应式内存】；不挂下面两个信号，冷启动首帧
    //   若数据还没装载，就会把 `{ok:false, 今天的计数未到}` 缓存到切日期为止 ——
    //   结果：`plan.newCycleWindow.ok=false` ⇒ `_persistPlanSnapshot` 整轮拒绝落库
    //   ⇒ 9:26 屏幕上的结论没有存档 ⇒ 之后重新进入（如导入题材后回来）没有存档可命中，
    //   按新题材库重算并首次落库 ⇒ 用户看到「选股结果变了」。
    //   · version：数据装载 / 刷新信号（与 `data` computed 同一条依赖，见下方 `void version.value`）
    //   · isRecentMultiHydrated：recent_multi_data 是否已尝试拉取（reactive ref，hydrate 完成自动重算）
    void version.value;
    void isRecentMultiHydrated();
    const rm = getRecentMultiData() || {};
    const scanned = scanNewCycleCountsBackward({
      today: d,
      prevOf: function(x) { try { return getPreviousTradingDay(x) || null; } catch (e) { return null; } },
      totalOf: function(x) { return _ncTotalOf(x); },
      shuliangOf: function(x) { const r = rm[x]; return r ? r.shuliang : null; },
      isTradingDay: isTradingDay,
      todayMin: NEW_CYCLE_TODAY_MIN,
      prevBelow: NEW_CYCLE_PREV_BELOW,
      // ★ [PERF-NC-SCAN 2026-12-12] 早停线（窗口关闭阈值）：空白历史日不再一路回溯到 2025-01-01
      endBelow: NEW_CYCLE_WINDOW_END_BELOW
    });
    const ph = resolveNewCyclePhase(scanned.counts, d);
    // 把口径来源一并带出去（说明区要写清「今天合计 N 行 ⇒ 窗口内 / 关闭」）
    ph.countSource = (scanned.sources instanceof Map) ? (scanned.sources.get(d) || null) : null;
    ph.todayCount = (scanned.counts instanceof Map && scanned.counts.has(d)) ? scanned.counts.get(d) : null;
    ph.fallbackDates = scanned.fallbackDates || [];
    // ★ [PERF-NC-SCAN 2026-12-12] 扫描规模随阶段带出：说明区 / 日志可核对「有没有退化成全量回溯」
    ph.scanSteps = scanned.scanned || 0;
    ph.scanTruncated = scanned.truncated === true;
    ph.scanStopReason = scanned.stopReason || '';
    return ph;
  });

  /**
   * ★★ [FAKE-BREACH 2026-12-07 用户口径] 窗口起点 D 的定稿存档里是不是【伪破百日】。
   *   · 只有 D+2 起（phase='continue'）才需要读：D 当天由第40条自己判、D+1 由第41条判，都不跨日；
   *   · `fake: null` = 还没读到 / 读不到 ⇒ 规则层按原行为（⛔ 不猜是不是伪破百）；
   *   · 状态里带 `firstDay`：注入前必须核对「还是不是这个窗口」，⛔ 不拿别的窗口顶替（§10）。
   */
  const windowFirstFake = ref({ firstDay: '', fake: null, status: 'idle' });

  /**
   * ★★ [PERF 2026-12-08 用户报障「切换日期 / 渲染很卡」] `data` 只许依赖这个【布尔】。
   *   为什么：`data` 是整个看板最贵的 computed（全题材分组 + 10/20 日名次 + 逐块建买点）。
   *   若它直接读 `windowFirstFake`（对象），那么下面的 watch 每写一次新对象
   *   （'' → loading → hit）都会让整块看板全量重算 ⇒ 一次切日期最多 3 次全量重算，肉眼可见地卡。
   *   ⇒ `data` 读这个 computed（primitive：值没变就不通知），windowFirstFake 的中间态一律不外泄。
   */
  const _ncWindowFakeFlag = computed(function() {
    const ph = _ncWindowPhase.value;
    const w = windowFirstFake.value;
    if (!ph || !w || !w.firstDay || !ph.firstDay) return false;
    if (String(ph.firstDay) !== String(w.firstDay)) return false;   // ⛔ 不拿别的窗口顶替（§10）
    return w.fake === true;
  });

  /** 同值不写：⛔ 每次写新对象 = 每次通知依赖者 = 每切一次日期多算一遍整块看板 */
  const _setWindowFirstFake = function(v) {
    const c = windowFirstFake.value;
    if (c && c.firstDay === v.firstDay && c.fake === v.fake && c.status === v.status) return;
    windowFirstFake.value = v;
  };

  watch(_ncWindowPhase, function(ph) {
    // ★ [PERF-NC-SCAN 2026-12-12] 回溯撞到硬上限 ⇒ 已按「窗口未开启」处理，必须留痕（§10 不许静默降级）
    if (ph && ph.scanTruncated) {
      _dbgLog('[PERF-NC-SCAN] ' + String(currentDate.value || '') + ' 回溯 ' + (ph.scanSteps || 0) +
        ' 个交易日仍未判出破百日 ⇒ 已按「窗口未开启」处理；请核对这批日期的「合计」是否算得出来');
    }
    const fd = (ph && ph.ok && ph.phase === 'continue') ? String(ph.firstDay || '').trim() : '';
    if (!fd) {
      _setWindowFirstFake({ firstDay: '', fake: null, status: 'none' });
      return;
    }
    const _cur = windowFirstFake.value;
    if (_cur.firstDay === fd && _cur.status === 'hit') return;   // 同一窗口已读到 ⇒ 不重复请求
    _setWindowFirstFake({ firstDay: fd, fake: null, status: 'loading' });
    const _key = String(currentDate.value || '').trim();
    readPlanSnapshot(fd).then(function(res) {
      if (String(currentDate.value || '').trim() !== _key) return;              // 竞态：用户已切走
      const _ph = _ncWindowPhase.value;
      if (!_ph || String(_ph.firstDay || '') !== fd) return;                    // 竞态：窗口已不是它
      if (!res || res.status !== 'hit') {
        _setWindowFirstFake({ firstDay: fd, fake: null, status: (res && res.status) || 'error' });
        _dbgLog('[TVRB-FAKE-BREACH] 窗口起点 D=' + fd + ' 的存档读不到（' + ((res && res.status) || 'error') +
          '）⇒ 第42/43条按原行为处理（⛔ 不猜是不是伪破百）');
        return;
      }
      const dec = decodePlanSnapshot(res.row && res.row.plan);
      // ★ [SNAPSHOT-TRUST 2026-12-08] 旧版本存档里的 `newCycle` 不可信（它没有伪破百判定）
      //   ⇒ 不认它的 fakeBreach，按「未知」处理（第42/43条照原行为），等 D 那天重算后自然修正。
      const _trusted = isRulesSigCurrent(res.row && res.row.rules_sig);
      const fake = _trusted && !!(dec && dec.ok && dec.plan && dec.plan.newCycle &&
        dec.plan.newCycle.fakeBreach === true);
      _setWindowFirstFake({ firstDay: fd, fake: fake, status: 'hit' });
      _dbgLog('[TVRB-FAKE-BREACH] 窗口起点 D=' + fd + (fake
        ? ' 是【伪破百日】⇒ D+2 起第42/43条不启动、回旧规则'
        : (' 不是伪破百 ⇒ 第42/43条照常' + (_trusted ? '' : '（该日存档为旧规则版本，已按未知处理）'))) );
    }).catch(function(e) {
      if (String(currentDate.value || '').trim() !== _key) return;
      _setWindowFirstFake({ firstDay: fd, fake: null, status: 'error' });
      _dbgLog('[TVRB-FAKE-BREACH] 读窗口起点 D=' + fd + ' 异常：' + String((e && e.message) || e));
    });
  }, { immediate: true });

  // ══ ★★★ [OFF-BOARD-VIEW 2026-12-13 第三次重做] 当天【看板行】的唯一来源（按日期记忆化）═══
  //
  // 用户口径：「题材量比……是从当天的早盘竞价看板里面的列表里面选」。
  // ⇒ 「在不在屏上」必须和**屏幕**同一份行集，而且必须**只算一次**。
  //
  // 🔴 为什么单独抽成 computed（而不是留在 data computed 里原地算）：
  //   ① 正确性：原来每次数据到货都重算一遍行集，计划会在「行集还小」的那一帧定稿
  //      （4-10 实测 74 → 82 → 60s 才 88 行；6-12 更极端，20日补位一条都没有）⇒ 整类事故。
  //   ② 性能（用户「打开历史日期非常卡」）：`computeAuctionBoardTotal` 要做四组名册装配 + 逐行 codeOf，
  //      放在最大的 data computed 里 ⇒ 数据每来一帧就全量重跑。抽出来后 Vue 按依赖缓存，
  //      同一个 (日期 + 名册令牌) 只算一次。
  //
  // 返回值：
  //   · raw      = 行名字集合（`boardRowNamesOfTotal`，与看板顶部「合计 N 行」同一个函数，§6）
  //   · total    = `computeAuctionBoardTotal` 原对象（新周期「合计 N 行」等复用，⛔ 不重复算）
  //   · settled  = 这一天的 20日/30日两个补位名册**都给出了结论**（`[]` 也算结论，⛔ null 不算）
  //                ⇒ 只有 settled 为真时，展示派生才敢据此剔除（否则「先剔后补」会让票消失又回来）
  const boardRowSet = computed(function() {
    const d = currentDate.value;
    if (!d) return null;
    // 行集的三个到货令牌：缺一个，行集就可能少一批注入行
    void getTvrbAuctionBoardToken();          // 竞价口径 20 日榜（20日补位名册的来源）
    void getRange20LeadersFingerprintToken();
    void getRange30LeadersFingerprintToken(); // 30日补位名册
    let total = null;
    try { total = computeAuctionBoardTotal(d); } catch (e) { total = null; }
    if (!total) return null;
    const raw = boardRowNamesOfTotal(total);
    if (!raw) return null;
    // ★★★ [TVRB-POOL-SAME-DAY 2026-12-13 六修] `settled` 已删除：买点侧不再按行集剔除，
    //   这个「行集定稿了没有」的开关就是本轮报障的直接原因 ——
    //   用户环境 `rowsComplete=false`（20/30 日补位名册恒 null）⇒ 一律「判不出 ⇒ 放行」⇒ 屏外票照旧显示。
    //   ⇒ 口径已挪到候选池（`auction-pool.js#buildSameDayBoardPool`），这里只留「合计 N 行」用的 total。
    return { raw: raw, total: total, count: raw.size };
  });

  const data = computed(function() {
    void version.value;                 // 显式声明对刷新信号的依赖
    // ★★ [DEV-RULE 2026-11-25] 官方偏离值事实（异步算好）⇒ 读到之后主计划必须重算一次，
    //   否则「逼近红线不买 / 异动卖 / 全场异动」三条永远吃不到事实（会一直按「判不出」放行）。
    void _dev.devFacts.value;
    // ★★ [TVRB-PLAN-SNAPSHOT] 存档状态是 resolveBuySettle 第⑭项输入 ⇒ 读完要重算一帧再决定能否定稿
    void planSnapshot.value;
    // ★ [EBB] 昨日十日涨幅（异步读回）⇒ 读到之后重算一次，退潮首日规则才生效
    void prevRangeMap.value;
    // ★★ [ABNORMAL-10D 2026-11-13] 昨日【9:26 竞价口径】十日涨幅（异步读回）⇒ 读到之后重算一次，
    //   「总龙一异动次日 ⇒ 空仓」这条才生效（读不到 ⇒ 退回收盘口径，规则照样能判，文案写明口径）。
    void prevAuctionLeg10.value;
    // ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条【弱势市场补涨票】的两份输入
    //   （今日 30日涨幅 9:25 竞价口径全市场 Map + 昨日收盘口径 30 日涨幅名次表）⇒ 读到之后重算一帧，
    //   否则首帧永远拿「还没读到」结算（§10 判不出 ≠ 没有）。
    void r30WeakTodayMap.value;
    void r30WeakTodayDate.value;
    void r30WeakPrevPcts.value;
    void r30WeakPrevDate.value;
    void getPrevRankFingerprintToken();
    // ★★ [BUY-SETTLE 2026-10-31] 「昨日十日涨幅读过没有」—— 买点侧门控的输入之一
    //   （它和上面的 map 不是一回事：读失败时 map 恒 null 但这一格会落地，见其注释）
    void prevRangeTriedDate.value;
    // ★★ [BUY-SETTLE 2026-10-31] 核心词表（题材大类）是否已从云端读过 —— 到货前题材分组按
    //   「细分原文」算、到货后按「大类」算 ⇒ 只数 / 档位不同 ⇒ 选出来的票也不同。
    //   ⛔ 不能拿下面的 `getCoreTopicsVersion()` 顶替（那只是「变了就重算」的信号，见 rules.js）。
    void isCoreTopicsCloudLoaded();
    // ★ [EBB-R8] 上一交易日落库的退潮判定（异步读回）⇒ 读到之后重算一次，首日闸门才生效
    void prevEbbDay.value;
    // ★★ [EBB-R8] 展示日当天的十日涨幅（异步读回）⇒ 读到之后重算一次：
    //   ① 买点侧那只【市场龙二】才算得出；② 更重要的是【消除切日期后的空白期】
    //      （dragonState 还没跟上新日期时，先用这份渲染，见 curRangeMap 的注释）
    void curRangeMap.value;
    // ★★ [TVRB-926] 展示日【9:26 口径】的区间涨幅（异步读回）⇒ 买点侧选股与行上数值的输入：
    //   读到之后重算一次 —— 选股从「当前口径」切到「早上 9:26 那一刻选中的那批」。
    void buyRangeMap.value;
    // ★★ [R20-926 2026-10-24] 20日涨幅 9:26 口径名次（异步读回）⇒ 到货后重算一帧：
    //   买点侧那两条 20日涨幅通道的说明文案才会带上「9:26 那一刻的涨幅 + 第几名」。
    void r20AucMap.value;
    // ★★ [TVRB-AUC-BOARD 2026-11-10] 恒竞价口径 20 日榜（异步算好）⇒ 到货后重算一帧：
    //   所有吃 20 日涨幅候选池的规则在这一帧统一切到「9:25 那一刻」的结论。
    void getTvrbAuctionBoardToken();
    // ★★ [RULE-35 2026-11-18] 30日涨幅榜（9:26 竞价口径）到货 ⇒ 重算一帧，
    //   第三十五条才会在该出票时出票（否则首帧永远拿到「还没就绪」，看起来像规则没生效）。
    void getTvrbAuctionBoard30Token();
    // ★ [EBB-R20] 20日涨幅前五（总龙一~五）：响应式指纹令牌 —— ensureRange20Leaders 发布后自动重算
    void getRange20LeadersFingerprintToken();
    // ★★★ [OFF-BOARD-VIEW 2026-12-13] 30 日补位名册的到货令牌**已移到 `boardRowSet` computed**：
    //   那个令牌只影响「看板行集」和买点侧展示派生，不该让这份巨大的 data computed 跟着重算
    //   （用户「打开历史日期非常卡」的成因之一：多一个令牌 = 多一轮全量重建）。
    // ★★ [CORE-CAT 2026-10-22] 核心词表（大类）变更信号：云端加载完成 / 用户改完核心词 ⇒ 本帧重算，
    //   否则「文化传媒 ⇒ AI应用」的归一结果会停在首帧那份默认核心词上（§10 不能静默用旧口径）。
    void getCoreTopicsVersion();
    void getTempCoreTopicsToken();   // [TEMP-CORE] 临时词加载 / 关停 / 恢复 ⇒ 选股立即重算一帧
    void isTempCoreTopicsLoaded();   // [TEMP-CORE] 读过（成功或失败）才算就绪，⛔ 不让门控永久挂起
    // ★ [EBB-R20] 近 20 个交易日的退潮判定历史（异步读回）⇒「首次 / 二次确认」阶段判定才生效
    void ebbHistory.value;
    void ebbHistoryFrom.value;
    // ★★ [SWITCH 2026-10-22] 近 20 个交易日的每日前五榜（异步读回）⇒ 第二十八条「新龙」判定才生效
    void top5HistEver.value;
    void top5HistDays.value;
    // ★ [DIVERGE 2026-10-20] 总龙首次分歧判定（异步算出）⇒ 分歧买点才生效
    void divergeVerdict.value;
    // ★★ [DIVERGE-GUESS 2026-10-24] 预热猜测（异步算出）⇒ 门控据它决定「今天就挂不挂占位」，
    //   到货后必须重算一帧，否则依然要等精算才知道该不该挂（= 用户抱怨的「过很久才出现」）。
    void divergeGuess.value;
    // ★★ [R10-BACKUP 2026-10-24 用户口径] 十日涨幅候补的两个异步输入：
    //   ① `range10Presence` —— 在列次数（首次 / 二次在列）到货后重算一次；
    //   ② `getPresenceFingerprintToken()` —— Data 层的到货令牌（缓存刷新 / 清空时版本号变化），
    //      保证「先算了一轮判不出、数据后到」时也会自动补算一次（与 range20 指纹同一套路）。
    void range10Presence.value;
    void getPresenceFingerprintToken();
    // 分笔那份是响应式单例 ⇒ 显式声明依赖，数据到了自动重算（§17 不阻塞渲染）
    void tickMinuteMap.value;
    void tickMinuteDate.value;
    void tickMinuteAttempted.value;
    void tickMinuteSkipMap.value;

    const d = currentDate.value;
    if (!d) return _empty('未选择日期');
    try {
      // [TVRB] 题材排名恒为「平均竞价量比降序」⇒ 模式固定传 MODE_VOL_RATIO
      //   （⛔ 不跟早盘竞价的「题材 / 一字」toggle 联动：本看板的定义就是按量比排）。
      // actionContext=true → 额外取回买卖点标签上下文 + 卖点候选行（见 decision-collect 的出口注释）
      // ★ [EBB] prevRangeMap = 上一交易日的十日涨幅（算市场总龙用）；没读回来 ⇒ null ⇒ 退潮规则不生效
      //
      // ★★ [EBB-R8c 2026-10-14 端到端实测修 · 【日期串味】闸门] 两份 rangeMap 传入前【必须逐份核对日期】：
      //   它们都是【异步】读回的 ref。切日期那一帧，ref 里还挂着【上一个展示日】的 map，
      //   而 data 是【同步 computed】⇒ 会立刻拿旧日期的数据算一遍并渲染出去。实测（真实 10-13 数据）：
      //     切到 10-13 后的最初几秒，退潮横幅把总龙的「昨日十日涨幅」显示成 +136% —— 那是【10-13 当日】
      //     的值；昨日（10-12）真值是 159.51% ⇒ 静置约 12s 后才变回 +160%。
      //   把 A 日的数据当 B 日用是 §10 红线（口径注释自己就写着「⛔ 必传『昨日』那份」），
      //   故：日期不匹配 ⇒ 传 null（= 未知 ⇒ 退潮规则本次不生效），⛔ 绝不拿错日期的数据顶替。
      //   ⚠️ 与本看板「消除切日期空白期」不冲突，也不把性能退回去：
      //     · 空白期的闸门在 decision-collect 的「十日涨幅 / 龙头数据」那张网，解除它靠的是
      //       **注入这件事本身**（一次直读，快过 useAuctionBoard 那条串行链），而不是「注入错日期的数据」；
      //     · readRangePctForDate 有会话级缓存 ⇒ 常见切换路径（如 10-14 ↔ 10-13，两份互为对方的
      //       prev / cur）里被核对的那份【已经在缓存**，核对几乎零延迟。
      const pd = getPreviousTradingDay(d);

      // ★★ [TVRB-AUC-BOARD 2026-11-10 · 整类修复] 题材量比【全部规则】唯一合法的 20 日涨幅候选池。
      //
      //   🔴 事故链（11-10 冰山冷热「早上出现、下午消失」）：原来下面三个入参直接注入
      //      `getRange20Leaders*` —— 那是浏览器现算、15:00 后随 `resolveT20LegMode` 从 auc 切 close
      //      重新发布的榜；16:30 云端又用收盘口径覆盖 `stock_range20_pct` 并补进 9:25 名单外的票。
      //      ⇒ 同一天早/晚候选池成员与名次都变 ⇒ 第三十条选出/收回了不同的票。
      //   ✅ 现在恒读 9:25 竞价口径榜（名单固定、数值反解固定）⇒ 收盘后、刷新后、切日期回来
      //      算出的都是同一批票。三个数组形状与发布榜逐字一致 ⇒ 采集层 / 规则层零改动（§11）。
      //   §10：竞价榜判不出（读失败 / 当日无竞价涨幅 / 无主板票）⇒ _aucReady=false
      //        ⇒ 回落旧发布榜 + 在说明区如实标注 + 今天由 resolveBuySettle 挂住不定稿。
      //        ⛔ 历史日不强制（历史日口径本来就恒 close、结果稳定），避免历史日被永久锁死。
      const _aucBoard = getTvrbAuctionBoard(d);
      const _aucReady = !!(_aucBoard && _aucBoard.ready && _aucBoard.top5.length > 0);

      // ★★★ [RANK-ALIGN-SCREEN 2026-12-14 用户口径 · 只回滚池收窄，名次口径不动]
      //   12-13 的六修把「当天看板行（53 只）」当 poolNames 传进 `buildTvrbAuctionBoard`
      //   ⇒ 这份榜变成【只在池内排名】⇒ 名次整体前移 ⇒ 12-11 长虹美菱 12→7、西安饮食 14→9
      //   ⇒ 第31条凭空多出「补涨题材·西安饮食」（用户：「我之前也没看过啊」）。
      //   ✅ 现在榜单恢复「全市场 9:25 名单」排名（见 tvrb-auction-board.js 文件头），
      //      名次口径【一个字节都没动】（仍然是 `_aucBoard.top5 / wide / top10` 这一套）。
      //   ⚠️ 试过把名次换成「看板行 ∪ 20日补位 ∪ 30日补位 = 屏幕那一列」，实测两处不可靠：
      //      ① `getRange20LeadersForAuctionBoard` 读的是 `_boardCache`（普通 Map，盘后精算跑过才有值），
      //         计划那一帧常拿不到 ⇒ 并集退化成「名单 53 只」⇒ 名次又被压前（峨眉山Ａ 9→4）；
      //      ② 为让名册到货后重算而 bump 版本 ⇒ `resolveBuySettle` 一直挂不住 ⇒ 买点整批灰化。
      //      ⇒ 回退成「只撤收窄」。若要把名次也换成屏幕口径，必须先解决补位名册的到货时序（另开一轮）。
      const _r20Top = _aucReady ? _aucBoard.top5 : (getRange20Leaders(d) || null);
      // ★★ [R20-DISPLAY-TOP 2026-11-29 用户报障 · 8/18 天洋新材] 「20日涨幅主板前三」必须与
      //   「20日涨幅」toggle 看到的名次【逐只相同】。toggle 的名次 = `assignTotalDragonRanks(items)`，
      //   items = 当前渲染行集 = 当日 9:25 名单 + 20日补位 + 30日补位（见 auction/view-helpers.js）。
      //   ⇒ 这里按同一个并集排名（纯函数 buildRange20DisplayTop，§6 同一把尺子）。
      //
      //   🔴 两种错法都踩过（别再回去）：
      //     · 只用 `_aucBoard.top5`（名单）⇒ 漏掉 8/18 显示在列表里的爱丽家居/传智教育，
      //       天洋新材（111.27%，全市场第 5、屏幕第 5）被压成「第 3」；
      //     · 用 `readAuctionLegRange20Rank`（全市场名次）⇒ 反过来把当天根本没显示的票算进名次，
      //       说明写第 5、屏幕却是第 3，用户照样对不上。
      //   ✅ 并集 = 屏幕。补位票也占名次，但 `buyable=false`（当天不在 9:25 名单、没有竞价数据）
      //      ⇒ 第三十条只让它占位、⛔ 绝不当买入票（过滤在 tvrb-blocks#_buildWeakHuddleBlock）。
      //   §10：名单榜判不出（`_aucReady=false`）⇒ 传 null ⇒ 规则层写「判不出」，
      //        ⛔ 绝不回落成「名单内第 N 名」冒充市场名次。
      const _r20DisplayTop = (function() {
        if (!_aucReady) return null;
        const _listed = (Array.isArray(_aucBoard.rank) && _aucBoard.rank.length > 0)
          ? _aucBoard.rank
          : ((Array.isArray(_aucBoard.top10) ? _aucBoard.top10 : []));
        const _fill20 = getRange20LeadersForAuctionBoard(d);
        const _fill30 = getRange30Leaders(d);
        return buildRange20DisplayTop({
          listed: _listed,
          fill20: Array.isArray(_fill20) ? _fill20 : [],
          fill30: Array.isArray(_fill30) ? _fill30 : [],
          topN: 5
        });
      })();
      const _r20Wide = _aucReady ? _aucBoard.wide : (getRange20LeadersWide(d) || null);
      const _r20Top10 = _aucReady ? _aucBoard.top10 : (getRange20LeadersTop10(d) || null);
      // ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 二修 · 9/16 国芳 / 11/2 新华 没灰化] ★★
      //   抱团票（20日补位票 / 市场总龙）可能【不在当日正式列表】⇒ 采集层的行内 `auc_pct_chg`
      //   读到 null ⇒ 竞价跌停判不出来。用同一天 `market_metrics(scope='auction')` 的全量行建 Map
      //   （⛔ 0 新增请求：复用 ensureTvrbAuctionBoard 刚拉过的那一份）；null = 还没拉到（§10 判不出）。
      const _aucPctByName = buildAuctionPctMap(getTvrbAuctionMetrics(d));
      // ★★ [PICK-GATE 2026-12-13 三修 用户口径] 展示日【当天看板实际渲染行】的名字集合 ——
      //   只喂两条取票通道的闸门（第三十一条补涨 6~10 名 / 第二十八条挑新龙前八），
      //   ⛔ 不参与任何名次计算（名次仍由上面那几份 20/30 日榜决定，口径不变）。
      //
      //   用户原话（6-12 沃格光电）：「它当天都不在早盘竞价看板的列表里」「是从当天的早盘竞价
      //     看板里面的列表里面选」。
      //   🔴 为什么不能拿候选池顶替：候选池 = 近 20 交易日看板行的**并集**（谁参与排名），
      //      里面有 ≠ 今天在屏上 —— 沃格光电 6-12 就是「窗口内 5 天在名单、当天不在」被兜住的。
      //   🔴 为什么不用带缓存的那份（`auctionBoardRowNamesOfCached`）：灰行（观察组 / 龙头组）
      //      是异步注入的，早一帧的看板会缺它们；一旦缓存就等于永久判错。这里跟同一帧的看板数据走。
      //   ⚠️ 与下面新周期那段「合计 N 行」复用同一次结果（`_boardTotal`），⛔ 不重复算两遍。
      //   §10：该日名单为空 / 装配失败 ⇒ null（判不出）⇒ 采集层 onBoard=null ⇒ 规则层【不闸】。
      //
      // ★★★ [OFF-BOARD-VIEW 2026-12-13 第三次重做 · 性能] 看板行集**不再在这里算**。
      //   原来这里每次都跑一遍 `computeAuctionBoardTotal(d)`（四组名册 + 逐行 codeOf），
      //   而它位于本组合式最大的 data computed 里 ⇒ 数据每来一帧就重算一次，历史日期首屏尤其卡。
      //   现在统一走下面那个**按日期记忆化的 computed**（`boardRowSet`），本帧只读结果：
      //   同一个 (日期 + 名册令牌) 只算一次 ⇒ 打开历史日期不再反复重建行集。
      const _boardTotal = boardRowSet.value ? boardRowSet.value.total : null;
      // ★ [OFF-BOARD-VIEW 2026-12-13 第三次重做] 行集**只供展示派生**用（`displayPlan` 里的
      //   `buildTvrbBuyView`），⛔ 不再传给 `buildTopicVolRatioPlan`，也⛔ 不再当定稿门控。
      //   🔴 曾经在这里算 `_boardRowsReady` 并顺着计划入参 / `resolveBuySettle` 传下去：
      //     那会让买点侧挂死到「行数 88 行齐」（4-10 实测 60 秒）⇒ 首屏三十秒空仓，
      //     而根因（行集 = 屏幕的状态）一点没治。删除详情见 `buy-settle.js` ㉒ 的留档。
      // ★★ [RULE-35 2026-11-18 用户口径] 第三十五条【30日涨幅抱团】的候选池 =
      //   30日涨幅 **9:26 竞价口径** 榜（只主板 + 腿数达标 + 当日 9:25 名单内，降序）。
      //   ⚠️ 与 20 日榜【不共用 ready 判定】：两条规则尺子不同，20 日榜判不出不该把 35 一起拖死。
      //   §10：判不出 ⇒ null ⇒ 采集层 top30=[] ⇒ 规则层如实标注「判不出」且**不接管**
      //        （⛔ 绝不回落收盘口径冒充，那等于拿错尺子下结论）。
      const _board30 = getTvrbAuctionBoard30(d);
      const _r30Ready = !!(_board30 && _board30.ready && Array.isArray(_board30.rank) && _board30.rank.length > 0);
      const _r30Top = _r30Ready ? _board30.rank : null;
      // ★★ [RULE-35-DIAG 2026-11-19 用户报障] 判不出时把【为什么】带进说明区。
      //   上一版只说「还没就绪」，而「还没算完」和「算完但 0 只入榜」在屏幕上长得一模一样
      //   ⇒ 用户连刷好几次也不知道卡在哪，这边也只能靠猜（§10：失败必须可分辨）。
      //   这里只产一句诊断串，⛔ 不参与任何判定：只在 `top30` 为空时才会被拼进 notes。
      const _r30Diag = (function() {
        if (!_board30) {
          return hasTvrbAuctionBoard30Verdict(d)
            ? '榜对象为空（已发布过这一天但没有 board）'
            : '还没算完（ensure 尚未发布这一天）';
        }
        if (!_board30.ready) {
          return 'ready=false · reason=' + (_board30.reason || '(空)') +
            ' · 9:25名单=' + (_board30.listed || 0) +
            ' · 有涨幅=' + (_board30.covered || 0) +
            ' · 无竞价涨幅=' + (_board30.excludedNoAuc || 0) +
            ' · 无代码=' + (_board30.excludedNoCode || 0) +
            ' · 入榜=' + (_board30.rowCount || 0);
        }
        if (!Array.isArray(_board30.rank) || _board30.rank.length === 0) return 'ready=true 但 rank 为空';
        return '';
      })();

      // ★★ [ABN-DEV 2026-11-14 用户口径] 「我看一遍股票或者市场前十，就知道怎么参考了」
      //   ⇒ 把 20 日涨幅主板前十的名字记下来，作为偏离值面板的【参考顺序】。
      //   ⚠️ 只喂显示（面板排序），⛔ 不参与任何选股判定；日期对不上时下面会因 rec.ready=false 提前返回。
      //   §10：竞价榜判不出时这里是收盘口径发布榜 —— 面板表头会写明「口径」。
      const _top10Names = (_r20Top10 || [])
        .map(function (x) { return (x && (x.stock || x.name)) || ''; })
        .map(function (n) { return String(n).trim(); })
        .filter(Boolean);
      if (_top10Names.join('|') !== (_devTop10Names.value || []).join('|')) {
        _devTop10Names.value = _top10Names;
      }
      // 顺带把代码也记下来（`getStockCode` 名册常缺票，11-14 实测新华传媒查不到 ⇒ 那一只白丢）
      const _top10Code = new Map();
      (_r20Top10 || []).forEach(function (x) {
        if (!x) return;
        const n = String(x.stock || x.name || '').trim();
        const c = String(x.code || '').trim();
        if (n && c) _top10Code.set(n, c);
      });
      if (_top10Code.size !== _devTop10Code.value.size) {
        _devTop10Code.value = _top10Code;
      } else {
        let _diff = false;
        _top10Code.forEach(function (c, n) {
          if (!_diff && _devTop10Code.value.get(n) !== c) _diff = true;
        });
        if (_diff) _devTop10Code.value = _top10Code;
      }

      const rec = collectDecisionTopics(d, {
        mode: MODE_VOL_RATIO,
        actionContext: true,
        // 上一交易日的十日涨幅（算市场总龙 = 昨日口径）—— 只认【日期对得上】的那份
        prevRangeMap: (prevRangeMap.value && prevRangeDate.value === pd) ? prevRangeMap.value : null,
        // ★★ [EBB-R8] 展示日【当天】的十日涨幅（算买点侧唯一那只 = 当日口径）
        //   + 🔴 消除「切日期后 dragonState 尚未跟上」造成的空白期（见 curRangeMap 的注释）
        rangeMap: (curRangeMap.value && curRangeDate.value === d) ? curRangeMap.value : null,
        // ★★ [TVRB-AUC-BOARD 2026-11-10] 20日涨幅前五（总龙一~五）—— 退潮判定的总龙与
        //   买点侧替补的【唯一】来源。恒 9:25 竞价口径榜；判不出才回落收盘口径发布榜（§10）。
        //   null = 该日还没发布结论 ⇒ 退潮规则本次不生效（§10，不猜）。
        range20Top: _r20Top,
        // ★★ [R20-DISPLAY-TOP 2026-11-29] 第三十条「20日涨幅主板前三」的排名参照 =
        //   与「20日涨幅」toggle 同一份渲染行集（名单 + 20日/30日补位）按 20 日涨幅降序取主板前五；
        //   null = 名单榜判不出（§10：规则层写「判不出」，⛔ 不回落成名单内第 N 名）。
        range20DisplayTop: _r20DisplayTop,
        // ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 二修] 全日 9:25 竞价涨幅 Map（名称 -> %）：
        //   抱团票自己竞价跌停的判据靠它；null = 未就绪 ⇒ 采集层回落行内值（§10 判不出不算跌停）。
        aucPctByName: _aucPctByName,
        // ★★ [PICK-GATE 2026-12-13 三修 用户口径] 当天看板行（正式 + 观察组 / 龙头组 / 20日补 / 30日补）：
        //   补涨（6~10 名）与挑新龙（前八）两条通道的取票闸门 —— 「今天不在屏上的票，不选成买点」。
        //   null = 判不出 ⇒ 采集层 onBoard=null ⇒ 不闸（§10 ⛔ 不砍票）。
        //   ★ [OFF-BOARD-PICK-2 2026-12-13] 同样只在【行集盖全】时交下去（否则 20日补位票
        //     会被误判成 onBoard=false ⇒ 补涨 / 新龙两条通道被整批剔掉，与出口过滤同一个坑）。
        // ★★★ [OFF-BOARD-VIEW 2026-12-13] 计划层不再吃「看板行」：
        //   「在不在屏上」改为展示派生（`tvrb-buy-view.js#buildTvrbBuyView`），
        //   ⛔ 不再让计划构建与行集到货时机耦合（那是整类事故的根）。
        // ★★ [NEW-DRAGON-08 2026-10-22 用户口径] 20日涨幅【前八】—— 第二十八条挑新龙候选池。
        range20Wide: _r20Wide,
        // ★★ [EBB-MAIN-TOPIC 2026-10-25 用户口径] 20日涨幅【前十】—— 退潮判定
        //   「主线题材 ≥3 只同题材」计数（classifyMainTopic）。⛔ 不上屏。
        range20Top10: _r20Top10,
        // ★★ [RULE-35 2026-11-18 用户口径] 30日涨幅（9:26 竞价口径 · 只主板）全量降序 ——
        //   第三十五条【30日涨幅抱团】的唯一候选池。null = 判不出（§10，规则层不接管）。
        range30Top: _r30Top,
        // ★★ [SELL-AUTO 2026-11-12 用户口径] 昨日【买点侧】的股票名 ⇒ 今日卖点侧自动继承，
        //   用户不用再逐只补打「买入」标签（他早上本来就是照买点侧买的）。
        //   ⚠️ 日期核对红线（与上面两份 rangeMap 同款）：不是这一天的 ⇒ 传 null（§10 不拿旧日期顶替）。
        //   null = 昨日买点侧未知 ⇒ 卖点侧只用昨日「买入/持有」标签，说明区会如实标注缺什么。
        prevBuyPlanNames: (prevBuyPlanNames.value && prevBuyPlanNames.value.date === pd)
          ? prevBuyPlanNames.value.names
          : null
      });
      if (!rec || !rec.ready) return _empty((rec && rec.reason) || DATA_INCOMPLETE_TEXT);

      // ① 本看板自己的选股 + 标签收口（标签管线 = 决策看板的同一份实现）
      //
      // ★★ [TVRB-926 2026-10-14 用户口径] 买点侧选股固定用【9:26 口径】：
      //   · `buyDragonMap` = 与 rec.dragonMap 【同一把尺子】（rankDragonsWithPctMap → 同一个
      //     computeDragonRankMap），只把「算龙位用的十日涨幅」换成 9:26 那一份；
      //   · `pctMap` 同时下发 ⇒ 买点行上的十日涨幅与龙位【同一口径】（§6 内部自洽，
      //     ⛔ 绝不让「龙一」的标签配着收盘口径的数值）。
      //   ⛔ 第 2 参仍是 rec.dragonMap：卖点段 + finishBuyBlock 的题材统计 + 名次变化徽标走它
      //     （客观数据，不决定「今天买哪只」，保持原口径）。
      //   ★★ [TVRB-AUC-BOARD 2026-11-10] 但 `rec.ebbCtx` 的 20 日涨幅候选池已【不再】是收盘口径：
      //      `collectDecisionTopics` 的三个 20 日榜入参已换成恒 9:25 竞价口径榜 ⇒ 退潮判定的总龙、
      //      第三十条池子、替补票全部跟着竞价口径走。旧注释「退潮判定用收盘口径、逐字不变」已作废。
      //   ⚠️ 日期核对（与上面两份 rangeMap 同一条红线）：异步读回的 ref 在切日期那一帧还挂着旧日期
      //      的数据 ⇒ 只认【日期对得上】的那份，⛔ 绝不拿 A 日的数据当 B 日选股。
      const buyMap = (buyRangeMap.value && buyRangeDate.value === d) ? buyRangeMap.value : null;
      // ★ [DIVERGE 2026-10-20] 组装「总龙首次分歧」的规则输入：
      //   判定（异步 K 线算出）+ 前五事实（rec.ebbCtx.top5 —— 题材/龙位/停牌已由采集层富化，§6）。
      //   ⛔ 日期核对红线（与两份 rangeMap 同款）：判定不是这一天的 ⇒ 传 null。
      //   ⛔ todayFirst=false（不是首次分歧日）⇒ 传 null（规则层零行为，§11）。
      const _ldVerdict = (divergeDate.value === d) ? divergeVerdict.value : null;
      const _ldTop5 = (rec.ebbCtx && Array.isArray(rec.ebbCtx.top5)) ? rec.ebbCtx.top5 : [];
      // [DIVERGE-DIAG] 组装证据链：判定到没到 / 前五事实有没有
      if (_ldVerdict || _ldTop5.length > 0) {
        _dbgLog('[DIVERGE-OPT] ' + d + ' verdictDate=' + divergeDate.value +
          ' canJudge=' + (_ldVerdict ? _ldVerdict.canJudge : '—') +
          ' todayFirst=' + (_ldVerdict ? _ldVerdict.todayFirstDivergence : '—') +
          ' top5=' + _ldTop5.length);
      }
      let leaderDivergeOpt = null;
      if (_ldVerdict && _ldVerdict.canJudge && _ldVerdict.todayFirstDivergence && _ldTop5.length > 0) {
        const _head = _ldTop5[0];
        // ★ [TVRB-AUC-BOARD] 总龙一的 20 日涨幅也必须与候选池同源（⛔ 不再另读收盘口径发布榜）
        const _l0 = (Array.isArray(_r20Top) ? _r20Top : [])[0] || null;
        leaderDivergeOpt = {
          todayFirst: true,
          firstBoardYmd: _ldVerdict.firstBoardYmd || '',
          firstDivergenceYmd: _ldVerdict.firstDivergenceYmd || '',
          aucPctText: (_ldVerdict.todayAucPct !== null && _ldVerdict.todayAucPct !== undefined)
            ? Number(_ldVerdict.todayAucPct).toFixed(2) + '%' : '—',
          leaderName: (_head && _head.name) || (_l0 && _l0.stock) || '',
          leaderCode: (_head && _head.code) || (_l0 && _l0.code) || '',
          leaderPct: _l0 ? _l0.pct : null,
          leaderPctText: (_l0 && isFinite(Number(_l0.pct))) ? Number(_l0.pct).toFixed(2) + '%' : '—',
          leaderTopic: (_head && _head.topic) || '',
          top5: _ldTop5
        };
      }
      // ★★ [TVRB-DATA-GATE 2026-11-04 用户口径 · 第七轮] **数据缺失 ⇒ 今天一只票都不选**。
      //
      // 用户原话：「题材没有平均量比的时候，题材量比看板选股就不能选票了，应该空仓或者提醒用户
      //   修复程序数据，那里应该有一个专门的提示板，写出不能选票的理由……竞价量比，20日涨幅，
      //   10日涨幅缺失等，数据缺失都不要选股，要有提示，如果竞价量比缺失选出的票本身就是错误的，
      //   只会误导。不要把股票放进去了，这是个常识」
      //
      // 🔴 为什么必须在【调 buildTopicVolRatioPlan 之前】判：判定要清的是「买点侧的一切票」，
      //   把 `dataGateBlocked` 传进规则层，由 `_clearBuySideForDataGate` 在算 pickCount 之前清空
      //   ⇒ 任何消费方（视图 / 分笔预取 / 未来的新通道）都拿不到票 = 真正的 fail-closed。
      //   ⛔ 不能只在视图加 v-if：那样以后任何一条新通道读到 plan.blocks 就把票放出去了。
      //
      // ⚠️ 判据口径（整表缺失 vs 个别票缺值）与实测阈值见 `buy-data-gate.js` 文件头那张表；
      //   这里只负责**取数**（覆盖率要的行 = 选股池 rec.topics 摊平后的全部成员）。
      const _gateRows = [];
      (rec.topics || []).forEach(function(b) {
        ((b && b.members) || []).forEach(function(m) {
          if (m && m.name) _gateRows.push(m);
        });
      });
      const _dataGate = resolveBuyDataGate({
        date: d,
        rows: _gateRows,
        // 20 日涨幅前五：结论到了但榜是空的 ⇒ 缺失；还没结论 ⇒ 交给 buy-settle 去等（⛔ 这里不抢）。
        // 「上游已放弃（硬兜底放行）却仍没结论」⇒ 按缺失处理，⛔ 不拿空榜当「今天没有龙头」。
        // ★ [TVRB-AUC-BOARD] 数据闸门也必须用同一份竞价口径榜（§6 判据与数据同源）：
        //   竞价榜就绪 = 权威结论已到；未就绪才回落到收盘口径发布榜的「结论到了没有」。
        range20Ready: _aucReady || hasRange20LeadersVerdictForDate(d),
        range20Count: (Array.isArray(_r20Top) ? _r20Top : []).length,
        range20GaveUp: !!netHardStalled.value
      });

      // ★★ [ABN-TB 2026-11-17 用户口径 / ABN-TB-MKTDRAGON 2026-11-26 修订]
      //   第三十四条【延伸】「异动后的第三天 ⇒ 同题材禁入」。
      //
      //   用户原话：「记住总龙一第一次监管异动，之后两天，次日本来现在的规则不能买，不变，
      //     在第三天都不能买它题材的股票……也就是重点监控第三天，第四天按照正常流程走。」
      //   ★★ 2026-11-26 补正（用户当场纠正）：触发源只能是【市龙一】——
      //     「11 月 24 日北纬科技不是市龙一（30 日涨幅最高的那只），它只是个股市异动行为，
      //       不能按市龙一的标准判监管异动，更不能影响题材。当时市龙一是冰山冷热，它是正常的。」
      //     ⇒ 与正文（2026-11-25 MARKET-DRAGON-ONLY）完全对齐：非市龙一越线 = 个股异动，
      //       只走第三十六条灰那一只，⛔ 不空仓、⛔ 不影响题材、⛔ 不产生「第三天」。
      //
      //   ★ 判据（全部只读、无副作用）：
      //     ① 目标日 = 【前两个交易日】= D-2（次日 D-1 由第三十四条原口径「全场空仓」负责）；
      //     ② D-2 的【市龙一】（9:26 竞价口径 30 日涨幅第 1 名·主板）**它自己的官方偏离值
      //        （D-2 收盘口径）已越「严重异常波动」红线** ⇒ D-2 就是异动日，它就是触发源；
      //        ⛔ 不再取「十日涨幅最高的那只」（旧口径，会把北纬科技这类个股异动误升格）；
      //     ③ 禁令集合 = 它 D-2 当天的细分题材（竞价名单 note）+ 它在题材库里的题材；
      //     ④ 今天（D）= 异动日 + 2 个交易日 ⇒ 禁令生效（`dayOffset = 2`，常量在 tvrb-constants）。
      //   §10：D-2 市龙一没读到 / 它的偏离值判不出 / 没越线 ⇒ 返回 NONE（= 不生效），
      //     ⛔ 绝不把「没读到」当成「D-2 没异动」静默放行 —— 「读到了但题材缺失」返回 `unknown`
      //     （提示板会如实写「判不出」）。
      const _abnTbTarget = pd ? (getPreviousTradingDay(pd) || '') : '';
      const _abnTbInput = (function() {
        // 没有「前两个交易日」（月初 / 空日历）⇒ 本条不适用（⛔ 不是「判不出」，是「用不上」）
        if (!_abnTbTarget) return TVRB_ABNORMAL_TOPIC_BAN_NONE;
        // 还没读到 ⇒ 门控（buy-settle 第十五项）正在挂住买点侧；
        //   此刻给 NONE（= 不生效）而不是「判不出」，因为「还在读」不是结论（§10 不许把等待当结论）。
        if (abnPrev2LeaderDate.value !== _abnTbTarget) return TVRB_ABNORMAL_TOPIC_BAN_NONE;
        const _leader = abnPrev2Leader.value;
        const _leaderName = (_leader && _leader.name) ? String(_leader.name).trim() : '';
        // D-2 没有市龙一（30 日榜判不出 / 榜为空）⇒ 本条不生效（说明区已由 notes 如实标注）
        if (!_leaderName) return TVRB_ABNORMAL_TOPIC_BAN_NONE;
        // ★ D-2 市龙一的**官方偏离值（D-2 收盘口径）** —— 由组合式算好注入（`byDate`）。
        //   判不出（腿缺 / 还没算回来）⇒ 不生效：买点侧另有门控（buy-settle 第⑰项）会等它落地，
        //   ⛔ 这里不许「等不到就当成没异动」还往下走（那是静默放行）。
        const _dvByDate = (_dev.devFacts.value && _dev.devFacts.value.byDate instanceof Map)
          ? _dev.devFacts.value.byDate : null;
        const _dvD2Map = _dvByDate ? (_dvByDate.get(_abnTbTarget) || null) : null;
        const _dvD2 = (_dvD2Map instanceof Map) ? (_dvD2Map.get(_leaderName) || null) : null;
        if (!_dvD2 || !isDeviationOverRedLine(_dvD2)) return TVRB_ABNORMAL_TOPIC_BAN_NONE;
        // ★ 到这里才确定「今天 = 异动后的第三天」。细分题材取【D-2 当天竞价名单的 note】——
        //   题材库里 东方海洋 只有「水产品,农业」，缺「东方 / 羊字辈」（而「东方」正是临时核心词），
        //   只查库会把日出东方放行 —— 那正是本条要修的那个错。
        const noteRow = (abnPrev2NoteDate.value === _abnTbTarget && abnPrev2Notes.value)
          ? abnPrev2Notes.value.get(_leaderName) : null;
        const libArr = [];
        try {
          const set = lookupTopicsByName(_leaderName);
          if (set) set.forEach(function(t) { libArr.push(t); });
        } catch (e) { /* 题材库不可用 ⇒ 只用 note 那一份（§10 如实降级，⛔ 不猜） */ }
        // ⚠️ 两份都为空 ⇒ buildAbnormalTopicBan 返回 `unknown`（提示板写明「判不出」，§10 不静默放行）
        return buildAbnormalTopicBan({
          dayOffset: 2,
          triggerDate: _abnTbTarget,
          todayDate: d,
          leaderName: _leaderName,
          leaderPct: _leader ? _leader.pct : null,
          // ★ [DEV-RULE] 换口径后必须把偏离事实一起交进去：阈值判据在纯函数里（§6 一把尺子），
          //   文案也要写「10日偏离 X 已越官方红线」而不是十日涨幅。
          leaderDev: _dvD2,
          noteTopics: noteRow ? parseNoteTopics(noteRow.note) : [],
          libTopics: libArr
        });
      })();

      // ★★ [NEW-CYCLE 2026-12-02 用户口径] 第四十条「首日破百 · 新周期」的三日计数。
      //   🔴 [NEW-CYCLE-TOTAL-COUNT 2026-12-12 用户口径] 口径 = 看板第一页【合计 N 行】（正式成员 + 自动补），
      //      ⛔ 不是 `recent_multi_data.shuliang`。12-07 实测 条数 77 vs 合计 93 ——
      //      旧注释把两者当成同一件事，是这次错判的文字根源，已改正。
      //   「前两个交易日」按交易日链（getPreviousTradingDay，跳过周末 / 节假日）。
      //   ⚠️ 计数未 hydrate（首帧）⇒ null ⇒ 规则层判不出、不施加限制；hydrate 完成后
      //      reactive 缓存会让本 computed 自动重算（与其它跨日输入同一条 §10 红线）。
      const _ncPrevPrev = pd ? (getPreviousTradingDay(pd) || '') : '';
      // ★★ [AFTER-FIRST100 2026-12-03 用户口径] 第四十一条要判「昨天是不是【首日】破百」：
      //   需要 T-3（前一交易日的前二日）也 < 100 ⇒ 多取一天计数（同一把尺子，⛔ 不新开请求口径）。
      const _ncPrevPrev2 = _ncPrevPrev ? (getPreviousTradingDay(_ncPrevPrev) || '') : '';
      const _ncRm = getRecentMultiData() || {};
      // 合计优先、判不出回落条数（与 `_ncWindowPhase` 同一把尺子 ⇒ 破百日与窗口关闭口径不会打架）
      // ⚠️ 本次 computed 内做一次性 memo：合计 + 来源要各取一次，避免同一天重复装配 row-groups。
      const _ncTotalMemo = new Map();
      const _ncTotalCached = function (x) {
        if (_ncTotalMemo.has(x)) return _ncTotalMemo.get(x);
        const v = _ncTotalOf(x);
        _ncTotalMemo.set(x, v);
        return v;
      };
      const _ncCountFactOf = function (dd) {
        const x = String(dd || '').trim();
        if (!x) return { v: null, source: null, degraded: false };
        // ⛔ 这里不再自己写「合计 or 条数」的判断：一律走 logic 层唯一实现（§6 一处兜底）
        return resolveCountFact(x, {
          totalOf: _ncTotalCached,
          shuliangOf: function (d) { const r = _ncRm[d]; return r ? r.shuliang : null; }
        });
      };
      const _ncCountOf = function (dd) { return _ncCountFactOf(dd).v; };
      // ★★ [NEW-CYCLE-CONTINUE 2026-12-03 用户口径] 第四十二/四十三条的窗口阶段：
      //   沿交易日链扫「最近一次首日破百 → D+2 起 → 某天 <80 结束」，
      //   ⛔ 不用「今天往前数 3 天」硬猜（跨多次破百会算错）。今天计数没到 ⇒ ok:false（不定稿）。
      //   🔴 [TDZ-FIX 2026-12-03 用户报障「Cannot access 'gk' before initialization」]
      //      本段必须放在 `_ncRm` / `_ncCountOf` 的 const 声明【之后】——之前插在前面触发暂时性死区。
      // ★★ [NEW-CYCLE-POLLUTION 2026-12-07 用户口径] `recent_multi_data` 里有周末 / 非交易日的
      //   污染行（如 2026-08-08 周六 116），会把「首日破百」判到周六、把 08-11 窗口判成 none。
      //   ⇒ 建窗口用 map 时只纳入【真实交易日】（看板顶部的交易日链同一判据），
      //     ⛔ 不物理删除数据库行（避免误杀正常数据），只过滤计算输入。
      // ★ [FAKE-BREACH 2026-12-07] 阶段改为读提前算好的 `_ncWindowPhase`（与「窗口起点存档」同一份输入，
      //   §6 不在两处各算一遍）。
      // 🔴 [NEW-CYCLE-TOTAL-COUNT 2026-12-12 用户口径] 该 computed 已改成「合计优先 + 从今天回溯到最近一次破百」，
      //   口径 = 看板第一页「合计 N 行」（正式成员 + 自动补），⛔ 不是同花顺条数；
      //   `_ncCountOf` 与它同一把尺子（合计优先、判不出回落条数），⛔ 不许一处合计一处条数。
      const _ncPhase = _ncWindowPhase.value || resolveNewCyclePhase(new Map(), d);
      // ★★ [TOPIC-SOURCE 2026-12-03 用户报障「题材数量你计算不对吧」] ★★
      //   第42/43条按「数量最多题材」、第40条按「竞价一字最多题材」，都必须和
      //   【早盘竞价看板 · 题材 toggle 统计条】同源：那个统计条 = `getTopicGroups(当日正式名单, 当日)`
      //   的成员数 / 一字数（核心大类归一，如 12-02 电子/通信/算力 70），⛔ 不是细分题材块（半导体 53 / 通信 11 …）。
      //   这里直接调同一个函数（§6 单一真相），把「大类 + 成员名」注入规则层。
      //   取不到（数据没到 / 抛错）⇒ null ⇒ 规则层退回旧口径（§11 零行为变化）。
      const _ncTopicGroups = (function() {
        try {
          const _formalRows = getTodayGroupList('auction', d) || [];
          if (!Array.isArray(_formalRows) || _formalRows.length === 0) return null;
          // ★★ [TOPIC-PRIMARY 2026-12-07 用户报障「6月22日小金属 18 只，你怎么选半导体了」] ★★
          //   题材 toggle 统计条的真实口径是：
          //     ① `getPrimaryTopicMap` 先把每只票裁决到【唯一主题材】（多归属 ⇒ 站队到数量多的一边）；
          //     ② 再按主题材分组、只数正式成员。
          //   ⛔ 旧实现直接拿 `getTopicGroups` 的组（一只票可同时出现在小金属 / 半导体 / …），
          //      组内数量会虚高 ⇒ 会选到半导体。这里改成与统计条逐字同源。
          const _primaryMap = getPrimaryTopicMap(_formalRows, d);
          const _primarySize = buildTopicSizeMap(_primaryMap);
          // ★★ [NEW-CYCLE-HIDDEN-ROWS 2026-12-07 用户口径] 06-22 小金属的 20日总龙是「宿迁联盛」，
          //   它是【灰色行】（20天补 / 30天补 / 观察组 / 龙头组），不在 getTodayGroupList 的正式名单里。
          //   旧实现只拿正式名单当候选池 ⇒ 宿迁联盛根本没进 pickNewCycleContinue，才会误选三祥新材。
          //   ⇒ 选票候选池改用【当天看板全量行】（正式 + 自动补），与看板「合计行数」同源；
          //      但 count / yiziCount 仍只算正式成员，保证题材排名与统计条数字一致。
          const _board = _boardTotal;   // ★ [PICK-GATE 2026-12-13] 复用上面那一次 `computeAuctionBoardTotal(d)`，⛔ 不重复算
          const _allRows = (_board && Array.isArray(_board.rows) && _board.rows.length)
            ? _board.rows
            : _formalRows;
          const _formalSet = new Set();
          _formalRows.forEach(function(r) {
            const nm = String((r && r.stock) || '').trim();
            if (nm) _formalSet.add(nm);
          });
          // 灰行不在 primaryMap 里 ⇒ 用与看板同一份 fallback（classifyStockPrimaryTopic）。
          const _topicOf = function(r) {
            const nm = String((r && r.stock) || '').trim();
            if (!nm) return '';
            const tp = _primaryMap.get(nm);
            if (tp && tp !== '其它') return tp;
            try { return String(classifyStockPrimaryTopic(r, _primarySize) || '').trim(); }
            catch (e) { return ''; }
          };
          // 组的先后顺序仍沿用 toggle 的题材顺序（仅用于并列时的兜底，不参与数量统计）。
          const _orderOf = new Map();
          (getTopicGroups(_formalRows, d) || []).forEach(function(g, i) {
            const tp = String((g && g.topic) || '').trim();
            if (tp && !_orderOf.has(tp)) _orderOf.set(tp, i);
          });
          const _byTopic = new Map();
          _allRows.forEach(function(r) {
            const tp = _topicOf(r);
            if (!tp || tp === '其它') return;
            if (!_byTopic.has(tp)) _byTopic.set(tp, []);
            _byTopic.get(tp).push(r);
          });
          const _out = [];
          _byTopic.forEach(function(rows, tp) {
            const members = [];
            const membersDetail = [];
            const seen = new Set();
            let yiziCount = 0;
            rows.forEach(function(r) {
              const nm = String((r && r.stock) || '').trim();
              if (!nm || seen.has(nm)) return;
              seen.add(nm);
              const code = String((r && r.code) || getStockCode(nm) || '').trim();
              const yz = !!(r && isAuctionYiZi(r, code));
              const formal = _formalSet.has(nm);
              if (formal) {
                members.push(nm);
                // ★ [TOPIC-PRIMARY 2026-12-07 用户口径] 一字数必须与题材 toggle 统计条【逐字一致】
                //   （统计条 `buildTopicStatsMap` 数的是本组全部正式成员的一字，不区分板块）。
                //   ⛔ 这里不能再加「只主板」过滤，否则统计条写「一字 2」、规则只认 1，又会选错题材。
                //   买点侧的「只主板」在 `pickNewCycleContinue` 里单独判，不靠这个计数。
                if (yz) yiziCount++;
              }
              const pv = Number(r && r.pct);
              membersDetail.push({
                name: nm,
                code: code,
                isYizi: yz,
                pct: Number.isFinite(pv) ? pv : null,
                formal: formal
              });
            });
            if (members.length === 0) return;
            _out.push({
              topic: tp,
              count: members.length,
              order: _orderOf.has(tp) ? _orderOf.get(tp) : 9999,
              members: members,
              membersDetail: membersDetail,
              yiziCount: yiziCount
            });
          });
          return _out.length ? _out : null;
        } catch (e) {
          return null;
        }
      })();
      // ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条【弱势市场补涨票】的名次表
      //   （唯一实现 `buildBoardRankTable`，§6：屏幕 / 市龙一 / 排名变化同一把尺子）：
      //     · rows        = 当天看板行集（与「合计 N 行」同一份，`_boardTotal.rows`）
      //     · todayMap    = 今日 30日涨幅（9:25 竞价口径）全市场（值可 {pct}）
      //     · prevCloseMap = 昨日收盘口径 30 日涨幅全市场（⚠️ 只认数字 Map，见 .pcts）
      //   ★ [SCREEN-SCOPE 2026-12-21 用户拍板] 名次变化的 Δ 口径退役：全市场 → 今日屏幕行。
      //     用户 12-21 报障「12-18 汇源通信只变化 +5 没到 +8，却命中第48条（选股算 +53）」：
      //     看板屏幕 Δ 已改成【今日屏幕行】口径，选股侧却还在全市场算 ⇒ 两把尺子没联动。
      //     ⇒ 这里把 `todayFullMap` 从全市场收窄成【当天看板行集】（与 view-decorate#applyRangeRankDelta
      //       的 SCREEN-SCOPE 对称）；delta 在「今日屏幕行 ∩ 昨日有名次」内算，屏幕行外的票不再干扰。
      //     ⛔ buildBoardRankTable 本体不动（仍只有本调用点），阈值 Δ≥8 不变；市龙一 / 主板名次用它不受影响。
      //   §10：日期对不上 / 名次表读不到 ⇒ table=null ⇒ 规则层 status='no-table' 不触发（⛔ 不拿旧日期顶替）。
      const _r30WeakTable = (function() {
        const _rows = (_boardTotal && Array.isArray(_boardTotal.rows)) ? _boardTotal.rows : null;
        const _todayMap = (r30WeakTodayDate.value === d) ? r30WeakTodayMap.value : null;
        const _prevMap = (pd && r30WeakPrevDate.value === pd) ? r30WeakPrevPcts.value : null;
        if (!_rows || !_rows.length || !_todayMap) return null;
        // 今日屏幕行 Map：只保留当天看板行集里的票，⛔ 不再把全市场 710 只交给 delta
        const _screenMap = new Map();
        _rows.forEach(function(r) {
          const nm = String((r && r.stock) || '').trim();
          if (!nm) return;
          const v = _todayMap.get(nm);
          if (v !== undefined) _screenMap.set(nm, v);
        });
        try {
          return buildBoardRankTable({
            date: d,
            rows: _rows,
            todayMap: _todayMap,
            todayFullMap: _screenMap,
            prevCloseMap: _prevMap
          });
        } catch (e) {
          return null;
        }
      })();
      const plan = buildTopicVolRatioPlan(rec.topics, rec.dragonMap, {
        date: d,
        // ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条【弱势市场补涨票】的名次表（§4：规则层不取数）
        range30Weak: { table: _r30WeakTable, date: d, prevDate: pd || '' },
        // ★★ [TVRB-DATA-GATE] 数据缺失 ⇒ 规则层直接清空买点侧（见 _clearBuySideForDataGate）
        dataGateBlocked: _dataGate.blocked,
        // ★★★ [TVRB-POOL-SAME-DAY 2026-12-13 六修 用户口径] 计划层重新接收「当天看板行名字集」。
        //
        //   为什么又回来了（第五次，前四次都失败 —— 这次判据换了）：
        //   · 前四次的开关是 `rowsComplete`（20日/30日补位名册都到货）。
        //     那个开关在真实环境**恒为 false**（名册值是 null）⇒ 一律「判不出 ⇒ 放行」
        //     ⇒ 屏幕上照旧是屏外票（用户 4-10 / 7-9 报障就是这个）。
        //   · 现在开关换成【行集非空】：`boardRowSet` 读的是 `computeAuctionBoardTotal`，
        //     当天名单已由 `ensureSameDayBoardPool` 先补拉 ⇒ 一定有值 ⇒ **一定会剔**。
        //   · 存档也随之干净（过滤发生在计划里，⛔ 不是展示层补刀）⇒ 页面 / 应用卡 / 复盘同一个结论。
        //   §10：行集为空（真的判不出）时 `_applyOffBoardPickFilter` 自带守卫，一只都不动。
        boardRowNames: boardRowSet.value ? boardRowSet.value.raw : null,
        // ★★ [NEXT-DAY-BUY-4 2026-11-28 用户报障「加载比之前慢很多」] ⛔ 这里【不再】把上一日的
        //   nextDayBuy 注入规则层。原因（性能红线 §17 / §26）：
        //   它是【异步】读档结果，一旦成为 plan 的依赖 ⇒ 每次切换日期都会「先算一遍（无承接）
        //   → 上一日存档读完 → 整张 plan 再算一遍」，等于**每次切换都全量重算两次**；
        //   而且第二份结论还会改 `selectionSig` ⇒ 触发第二次存档判定。
        //   ⇒ 承接块改由**展示层**单独补算（见下面 `nextDayCarry` computed），规则层不再依赖跨日输入。
        //   ⛔ 别再加回来 —— 那条路的结果只是「多一块展示块」，却要付两次全量重算的代价。
        ctx: {
          prevDragonNames: rec.prevDragonNames,
          prevBuyNames: rec.prevBuyNames,
          // ★★ [AFTER-FIRST100-HOLD 2026-12-07] 第41条要读「昨日买过的龙」：
          //   loading ⇒ 规则层 pending（先占位、不冻结），读失败 / 读完才落结论。
          //   idle / loading ⇒ 规则层 pending（先占位、不冻结），读失败 / 读完才落结论。
          prevBuyNamesReady: !['idle', 'loading'].includes(prevBuyPlanNames.value.status),
          prevBought: rec.prevBought,
          prevBoughtTopics: rec.prevBoughtTopics,
          topicStreakPast: rec.topicStreakPast
        },
        sellRows: rec.sellRows || [],
        // ★★ [SELL-EMPTY-GUARD 2026-11-12] 卖点成员来源统计 —— 只用来判空态文案
        //   （「昨日没有票」vs「标签库没读回来，可能缺票」，§10）⛔ 不参与选股 / 卖出判定。
        sellMemberStats: rec.sellMemberStats || null,
        // ★ [EBB 2026-10-13] 退潮首日的【事实】（市场总龙 / 今日停牌 / 今日占比 / 同题材龙位成员 /
        //   市场总龙二）；ready=false ⇒ 不是退潮日（⛔ 不猜）
        // ★★ [LD-CLOUD 2026-11-13 用户口径] 第二十五条「总龙首次/二次分歧」的云端判定挂在这里：
        //   `tvrb-ebb.js#detectEbbDay` 读到 `leaderDiverge.kind==='second' && qualified!==false`
        //   ⇒ 按用户口径「二次分歧等同于首次退潮」直接判成退潮日，标题写「羊字辈二次分歧 · 等同退潮」。
        //   注入前必须过三重核对（日期 / 同名总龙 / 云端有没有这一行），见 _ebbCtxWithLeaderDiverge。
        //   ★★ [MARKET-DRAGON-ONLY 2026-11-25] 另注入 `mktDragon1` = 市龙一（30 日涨幅第 1 名·主板），
        //     第三十四条的【唯一】判定对象。⛔ 不是 `top5[0]`（20 日总龙一）。
        ebbCtx: _ebbCtxWithMktDragon(_ebbCtxWithTop30Diag(_ebbCtxWithLeaderDiverge(rec.ebbCtx, d), _r30Diag), _r30Top),
        // ★★ [AUTO-PICK-TOP20 2026-11-14 用户口径] 20日涨幅榜【口径是否 = 9:25 竞价榜】——
        //   big 档（> 8 只）现在按「同题材 20日涨幅前十最靠前两只」取票，说明文字里要写清口径。
        //   ⛔ 只喂文案（规则层拼说明用），不参与任何判定：池子本身就是 rec.ebbCtx.topicPool，
        //   而它 = _aucReady ? 竞价榜 : 收盘口径发布榜（见上面 _r20Top10 那三行）。
        //   §10：竞价榜判不出（_aucReady=false）时如实写「收盘口径」，不许默认冒充竞价口径。
        range20AucReady: _aucReady,
        // ★ [EBB-R8 2026-10-14] 上一交易日【落库的退潮判定】那一行（tvrb_ebb_days）
        //   —— 昨日闸门的输入；缺省 ⇒ 规则层退化为「用昨日行情行推断」，再取不到按可触发处理。
        prevEbbDay: prevEbbDay.value,
        // ★ [EBB-R20 2026-10-20] 近 12 个交易日的退潮判定历史（tvrb_ebb_days）
        //   —— 「首次 / 二次确认 / 无第三次」事件计数的输入；缺省 ⇒ 按 0 次事件（首次退潮）。
        //   ⚠️ 日期核对（与上面两份 rangeMap 同一条红线）：还没读到 / 读的是旧日期 ⇒ 传 null。
        ebbHistory: (ebbHistoryDate.value === d) ? ebbHistory.value : null,
        // ★ [EBB-20D 2026-10-22 用户口径] 事件窗口起点（第 20 个交易日的日期）——
        //   与上面 ebbHistory 同一条日期核对红线：不是这一天读的 ⇒ 传空（规则层退回按已有日期取 20 个）。
        ebbWindowFrom: (ebbHistoryDate.value === d) ? ebbHistoryFrom.value : '',
        // ★★ [TVRB-926] 买点侧专用的 9:26 口径（缺 ⇒ 规则层退回原口径 = 旧行为，§11）
        buyDragonMap: buyMap ? rankDragonsWithPctMap(rec.topics, buyMap) : null,
        pctMap: buyMap,
        // ★★ [SUSPEND-NOBUY 2026-10-14 用户口径] 买点侧「买不进名单」= 【连续停牌第 2 天及以上】的票
        //   （collectDecisionTopics 出口已用库里当日/昨日竞价行算好，见 decision-collect
        //    #nonFirstDaySuspendNames）。规则层对它的处理是【占一档、但不出票】（名额作废、不补位）。
        //   ⚠️ 别与「竞价一字」混为一谈：[YIZI-NO-SHIFT 2026-11-20] 一字是【照选 + 占一档 + 出票 + 挂标签】，
        //      ⛔ 早已不是「跳过并顺延下一龙位」；两者现在唯一的差别就是「出不出票」。
        //   ⛔ 缺省 ⇒ 规则层退回旧行为（停牌票照旧可选，§11）；停牌【首日】不在名单里（仍可入选）。
        buySkipNames: rec.buySkipSuspend || null,
        // ★ [DIVERGE 2026-10-20] 总龙首次分歧判定（null = 判不出 / 不是首次分歧日 ⇒ 规则层零行为）
        leaderDiverge: leaderDivergeOpt,
        // ★ [EBB-D1 2026-10-21] 上一交易日（日期链在组合式算好注入，规则层保持纯函数）——
        //   「昨日二次确认退潮 ⇒ 次日禁入买点侧」（第二十六条）用它去 ebbHistory 里找昨日那一行。
        prevDate: pd || '',
        // ★★ [NEW-DRAGON-LIFE 2026-11-28 用户口径] 第三十七条【新龙续命】的跨日输入：
        //   上一交易日【题材量比买点侧】真的买了哪些票（`collectBuyNames` 可买口径，灰行不算）。
        //   ⚠️ 日期核对红线（与上面几份跨日输入同款）：不是这一天的 ⇒ 传 null（§10 不拿旧日期顶替）。
        prevTvrbBuyNames: (prevBuyPlanNames.value && prevBuyPlanNames.value.date === pd)
          ? prevBuyPlanNames.value.names
          : null,
        // ★★ [LIFE-ONE-DAY 2026-12-11 用户口径] 续命只续一天：昨天已经是续命的票，今天不得再续命。
        //   undefined = 本调用方没接这条输入（旧调用/单测桩）⇒ 不施加限制；[] = 昨天确实没有续命票。
        prevTvrbLifeNames: (prevBuyPlanNames.value && prevBuyPlanNames.value.date === pd)
          ? (prevBuyPlanNames.value.lifeNames || [])
          : undefined,
        // ★★ [FAKE-BREACH 2026-12-07 用户口径] 昨日存档里写没写「伪破百日」⇒ 第41条今天不启动
        //   （昨天一只都没买，今天继续空仓）。日期核对红线：不是这一天的 ⇒ false（⛔ 不拿旧日期顶替）。
        prevTvrbFakeBreach: (prevBuyPlanNames.value && prevBuyPlanNames.value.date === pd)
          ? prevBuyPlanNames.value.fakeBreach === true
          : false,
        // ★★ [SNAPSHOT-TRUST 2026-12-08 用户报障] 昨日存档是不是【现行规则】定的稿。
        //   false ⇒ 它既没有伪破百判定、又可能还留着旧规则选出的票（6-29 的兴业科技 / 旭光电子）
        //   ⇒ 第41条今天不许拿它定结论（占位、不落库），等那一天按新规则重算。
        prevTvrbStale: (prevBuyPlanNames.value && prevBuyPlanNames.value.date === pd)
          ? prevBuyPlanNames.value.rulesCurrent === false
          : false,
        // ★★ [SWITCH 2026-10-22] 第二十八条「新龙 / 新题材切换日」的三个输入：
        //   prevPrevDate    = 前两个交易日（切换日判据：二次确认退潮正好发生在 D，今天 = D+2）；
        //   top5HistoryEver = 近 20 个交易日【上过前五】的票（判「首次上榜」）；null ⇒ 判不出 ⇒ 不收紧；
        //   top5HistoryDays = 历史榜实际覆盖天数（只写说明，⛔ 不参与判定）。
        //   ⚠️ 日期核对（与两份 rangeMap 同一条红线）：读的不是这一天 ⇒ 传 null（§10 不拿旧日期顶替）。
        prevPrevDate: pd ? (getPreviousTradingDay(pd) || '') : '',
        top5HistoryEver: (top5HistDate.value === d) ? top5HistEver.value : null,
        top5HistoryDays: (top5HistDate.value === d) ? top5HistDays.value : 0,
        // ★★ [LEADER-FIRST-TOPIC 2026-11-12 用户口径] 「老题材（大类）」= 老龙一在近 20 个交易日
        //   【第一次霸榜总龙一】那天的题材大类（东方海洋 ⇒ 11-04 ⇒ 羊字辈 5 只）。
        //   用户原话：「这个就是作为老题材，也就是羊字辈，而不是你说的农业」。
        //   ⚠️ 日期核对（与 top5HistoryEver 同一条红线）：读的不是这一天 ⇒ 传 null（§10 不拿旧日期顶替）；
        //      null ⇒ 规则层退回「退潮行落库的题材」（= 上一版行为，§11 零行为变化）。
        oldLeaderTopic: (leaderFirstTopicDate.value === d) ? leaderFirstTopic.value : null,
        // ★★ [CORE-CAT 2026-10-22 用户口径] 题材【大类】映射（核心管理那张表）——
        //   规则层据此把「文化传媒」认成「AI应用」。用户原话：「那个大类就是我说的题材」。
        //   ⛔ 规则层不自己读表（§5），这里注入；取不到 ⇒ 退化为恒等（§11 零行为变化）。
        // [TEMP-CORE] 规则层拿到的永远是【当日有效】那一份；临时词不生效时是同一个 base 引用（§11）
        coreTopics: getCoreTopicsForDate(d),
        // ★★ [TOPIC-SOURCE 2026-12-03] 题材 toggle 统计条口径（核心大类分组；12-02 = 电子/通信/算力 70）：
        //   第42/43条按数量最多，第40条按一字最多（读同一份 `yiziCount`）。null ⇒ 规则层退回细分题材块（§11）。
        topicGroups: _ncTopicGroups,
        // ★★ [R10-BACKUP 2026-10-24 用户口径] 第二十九条「十日涨幅 · 在列次数候补」的输入：
        //   range10Rows     = 十日涨幅候选池（采集层出口）——**含「20天」补位行**。
        //                     🔴 10-23 事故：漏了补位行（屏幕第 3 行慈文传媒）⇒ 名次整体前移一位
        //                     ⇒ 主板第 11 名的上海九百被当成第 10 名顶上来。见 decision-collect#range10Rows。
        //   range10Presence = 十日窗口的在列次数（首次 / 二次在列的唯一依据）。
        //   range10Complete = 池子是否【与屏幕同一批行】（补位数据到没到）。false ⇒ 规则层判不出、不选（§10）。
        //   ⚠️ 日期核对红线（与两份 rangeMap 同款）：Presence 不是这一天的 ⇒ 传 null（§10 不拿旧日期顶替）。
        range10Rows: rec.range10Rows || null,
        range10Complete: rec.range10PoolComplete !== false,
        range10Presence: (range10PresenceDate.value === d && range10Presence.value)
          ? range10Presence.value
          : null,
        // ★★ [TVRB-AUC-BOARD 2026-11-10] 20日涨幅的【9:25 竞价口径】主板名次 ——
        //   只给说明区写事实（「9:26 那一刻 涨幅 + 第几名」），⛔ 不参与选股。
        //   🔴 必须与选股候选池【同一份 rank】：原来读的 `readAuctionLegRange20Rank` 没有
        //      「当日 9:25 名单」白名单，含 16:30 补位票 ⇒ 说明里第 K 名与真实选股榜对不上。
        //   ⚠️ 日期核对红线：读的不是这一天 ⇒ 传 null（§10 不拿旧日期顶替）。
        //      竞价榜判不出 ⇒ 回落旧的说明名次（并已由上面的 notes 如实标注）。
        range20Auc: _aucReady
          ? _aucBoard.rankMap
          : ((r20AucDate.value === d) ? r20AucMap.value : null),
        // ★★ [BOLL-SELL-TIER-WIRING 2026-12-29 修复] BOLL 卖点档位的第 3 份名次 = 30 日涨幅榜
        //   （9:26 竞价口径 · 只主板；降序数组，下标 +1 = 名次 —— 与 `_r30Top` 同一个值）。
        //   🔴 2026-12-28 v2.0 上线时只把 `range20Auc` 传进计划层，漏了本键 ⇒ 规则层
        //      `o.range30Top` 恒为 undefined ⇒ `bollTier` 永远判「普通票」⇒ B9（强势股延长监控）
        //      在线上【一次都没生效过】（12-28 粤宏远Ａ十日第 1 / 二十日第 7 / 三十日第 6，
        //      本应 B9 10:10 卖，实际被按普通票 B7 9:50 卖出，用户报「新规则还没生效」）。
        //   ⚠️ 判不出（30 日榜未就绪 / 当天算不出）⇒ null ⇒ 该票按普通票保守处理（§10，不猜）。
        range30Top: _r30Top,
        // ★★ [ABNORMAL-10D 2026-11-13 用户口径] 第三十四条【监管异动】的两个「昨日」输入：
        //   prevAuctionLeg10 = 上一交易日【9:26 竞价口径】的十日涨幅（用户点名「昨天竞价口径」）；
        //   prevRange10      = 上一交易日【收盘口径】的十日涨幅（竞价那份读不到时的退路）。
        //   ⚠️ 日期核对红线（与上面几份 rangeMap 同一条）：不是这一天的 ⇒ 传 null（§10 不拿旧日期顶替）。
        prevAuctionLeg10: (prevAuctionLeg10Date.value === pd) ? prevAuctionLeg10.value : null,
        prevRange10: (prevRangeDate.value === pd) ? prevRangeMap.value : null,
        // ★★ [ABN-TB 2026-11-17 用户口径] 第三十四条【延伸】「异动后的第三天 ⇒ 同题材禁入」：
        //   `abnormalTopicBan` = 今天要不要执行 + 禁令题材集合（纯函数产出，见上方 _abnTbInput）；
        //   `stockTopicsOf`   = 票级认亲用的题材解析（块级命中的那一批不再逐票查，省开销）。
        abnormalTopicBan: _abnTbInput,
        // ★★ [EBB-TOPIC-MEMBER 2026-11-27] 票级题材解析按【展示日】隔离临时题材词：
        //   同一个入口同时喂给 ① 第二十条退潮题材字段级排除 ② 第三十四条·延伸的票级认亲。
        stockTopicsOf: _tvrbStockTopicsOfDate(d),
        // ★★ [EBB-TOPIC-TEMP 2026-11-27] 当日【生效】的临时题材词：第二十条的禁买集合 =
        //   总龙原有题材 ∪（这里的词 ∩ 总龙题材串）⇒ 11-16「东方」牵连，日出东方灰化。
        tempTopicTokens: _tempTopicTokensOf(d),
        // ★★ [LEADER-TIMELINE 2026-11-27] 第二十八条说明上方「总龙一事件轴」的【首次分歧】事实：
        //   直接复用本日【已经算好】的分歧判定（市龙一 + 首次分歧日），⛔ 不新增任何请求、不参与选股。
        //   判定不是这一天的 / 判不出 ⇒ 传 null（规则层留「—」，⛔ 不拿别的票的分歧日来拼）。
        divergeFacts: (_ldVerdict && _ldVerdict.canJudge)
          ? { stock: (_ldTop5[0] && _ldTop5[0].name) || '', firstDate: _ldVerdict.firstDivergenceYmd || '' }
          : null,
        // ★★ [DEV-RULE 2026-11-25 用户口径] 官方偏离值事实（规则输入，⛔ 规则层不取数）：
        //   auto   = 自动口径（9:25 竞价 / 收盘）在今天的 Map ⇒ 第三十六条「逼近不买」+ 三十六·b「异动卖」
        //   byDate = 收盘口径的历史日 Map（含上一交易日）⇒ 第三十四条「异动次日」
        //   ⚠️ 空事实（判不出）时规则层一律「不施加限制」，并由 `deviationRuleGapText` 在说明区交代。
        devFacts: _dev.devFacts.value,
        // ★★ [ROUNDABOUT 2026-11-29 用户口径 · 2026-11-30 性能修订] 第三十九条【绕异动成功】的事实：
        //   只有「日期对得上 + 真的有结论（命中 / 判不出）」才注入（§10：⛔ 不拿旧日期顶替）。
        //   无命中 ⇒ ref 根本不写 ⇒ 这里恒为 null ⇒ 整张 plan 不会因为本条多算一次。
        roundaboutAbnormal: (roundaboutFact.value.date === d && roundaboutFact.value.status === 'done')
          ? roundaboutFact.value
          : null,
        // ★★ [NEW-CYCLE 2026-12-02 用户口径] 第四十条【首日破百 · 新周期】的事实（规则输入）：
        //   · newCycleCounts = 前二交易日 / 前一交易日 / 当天的「最近多板」数量；
        //   · streakByName   = 昨天收盘连板数（rec.streakMap，与「连板天梯」/ 题材 toggle 同源，
        //                      ⛔ 不在这里另 build 一份）。
        //   缺省（旧调用方 / 单测夹具没注入）⇒ 规则层零行为（§11）。
        newCycleCounts: {
          today: _ncCountOf(d),
          prev: _ncCountOf(pd),
          prev2: _ncCountOf(_ncPrevPrev),
          // ★ 第四十一条「首日破百次日」判定用（T-3 < 100 才能证明 T-1 是【首次】过百）
          prev3: _ncCountOf(_ncPrevPrev2),
          // 🔴 [NEW-CYCLE-TOTAL-COUNT 2026-12-12] 每个数各自的【口径来源】（total = 看板合计行数 /
          //   shuliang = 同花顺条数兜底），说明区据此写「合计 N 行」而不是含糊的「N 只」（§10 不许猜）。
          sources: {
            today: _ncCountFactOf(d).source,
            prev: _ncCountFactOf(pd).source,
            prev2: _ncCountFactOf(_ncPrevPrev).source,
            prev3: _ncCountFactOf(_ncPrevPrev2).source
          }
        },
        streakByName: rec.streakMap || null,
        // ★★ [NEW-CYCLE-CONTINUE 2026-12-03 用户口径] 第四十二/四十三条：
        //   · newCyclePhase = 全表计数算出的窗口阶段（trigger / cash / continue / none）；
        //   · range20Rank   = 【20日涨幅 · 9:26 竞价口径】主板名次 Map<name,{pct,rank}>；
        //     竞价榜未就绪 ⇒ 回落当日已落库的竞价名次（日期对不上 ⇒ null ⇒ 简并「判不出」，§10）。
        newCyclePhase: _ncPhase,
        // ★★ [FAKE-BREACH 2026-12-07 用户口径] 窗口起点 D 的存档写着「伪破百日」⇒ D+2 起第42/43条
        //   【不启动】、彻底回旧规则（下一次真破百才重新开周期）。
        //   ⚠️ 只在这个窗口的 `firstDay` 对得上时才认；没读到 / 读不到 ⇒ false（原行为，⛔ 不猜）。
        //   ★ [PERF 2026-12-08] ⛔ 这里不许直接读 `windowFirstFake`（对象）—— 读对象会让整块看板
        //     在「loading → hit」的每一次中间态都全量重算；只读 `_ncWindowFakeFlag`（primitive，值变才通知）。
        newCycleWindowFake: _ncWindowFakeFlag.value,
        range20Rank: _aucReady && _aucBoard
          ? _aucBoard.rankMap
          : ((r20AucDate.value === d) ? r20AucMap.value : null)
      });

      // ★★ [NEW-CYCLE-PENDING 2026-12-02 用户报障] 第四十条的输入（recent_multi_data 全表）
      //   是异步性的；没读完就定稿会把「判不出」冻成最终结论。⇒ 给 plan 挂 pending 标记，
      //   定稿门控等它翻 false（读失败也算读过，§10 不限制、⛔ 不永久挂起）。
      plan.newCyclePending = !isRecentMultiHydrated();
      // ★★ [TVRB-DATA-GATE 2026-11-04] 把判定结果挂进 plan（§6：一行结论只有一个出处）。
      //   挂进 plan 而不是另起一个 ref 的好处：`displayPlan` 定稿时会连它一起冻结
      //   ⇒ 屏幕上的「不能选股 + 缺什么」与那一份选股结论永远同源，不会出现
      //   「票是 A 时刻的、提示是 B 时刻的」这种自相矛盾（§10）。
      plan.buyDataGate = _dataGate;
      // ★★ [TVRB-AUC-BOARD 2026-11-10 · §10 失败必须可见]
      //   今天竞价口径榜判不出（当日无竞价涨幅 / 无主板票 / 读失败）⇒ 已回落到【会随收盘变化的】
      //   发布榜。必须如实标出来，⛔ 绝不静默拿它冒充「9:25 选出来的那批」。
      //   🔴 [TVRB-PLAN-SNAPSHOT 11-11] 原「只标今天：历史日口径本来就恒 close、结果稳定」是**错误假设**，
      //      已删除：历史日重算同样吃竞价口径榜（11-10 全是 close 腿 + 行情行被次日 worker 重写）。
      //      ⇒ 所有日期一视同仁，判不出就如实标出来。
      //   ⚠️ 只标「确实试过」的：异步还没回来时 hasTvrbAuctionBoardVerdict=false，首帧不打假告警。
      if (!_aucReady && hasTvrbAuctionBoardVerdict(d)) {
        plan.notes.unshift('⚠️ 本日【9:25 竞价口径 20 日涨幅榜】判不出（当日竞价名单 / 竞价涨幅 / 主板票不足）' +
          '⇒ 20 日涨幅通道暂按收盘口径发布榜显示；本次结论已定稿冻结，不会随收盘再变，' +
          '但它不是竞价口径，请复核云端 9:25 落库数据。');
      }
      // ★★ [SELL-AUTO 2026-11-12 用户口径] 卖点侧成员的来源，在说明区【如实交代】。
      //   为什么必须写出来：用户原话「那些持有，卖出的标签你看怎么不冲突，要区分开来」——
      //   现在卖点侧多了一个「昨日买点侧自动继承」的来源，不写清楚他会以为「我没打标签它怎么在」。
      //   §10：昨日存档读不到（error / unavailable / empty / corrupt）⇒ 必须标明「本次只用标签、可能缺票」，
      //        ⛔ 绝不静默按「昨天没买过任何票」处理。
      const _smStat = rec.sellMemberStats;
      if (_smStat) {
        // ★★ [SELL-EMPTY-GUARD 2026-11-12] 标签库本身没读回来 ⇒ 先说不确定性（§10，最高优先级）。
        if (_smStat.tagsKnown === false) {
          plan.notes.unshift('⚠️ 标签库（auction_board_tags）本次【没读回来】⇒ 今日卖点侧' +
            '【只按昨日买点侧自动继承】构建，昨日你手动打的「买入 / 持有」标签可能没进来。' +
            '这不是「昨天没打标签」，是标签库没读到 —— 刷新页面会重试。');
        }
        if (!_smStat.planKnown) {
          plan.notes.unshift('⚠️ 昨日（' + (pd || '上一交易日') + '）的选股存档读不到 ⇒ 今日卖点侧' +
            '【只按昨日「买入 / 持有」标签】构建，可能缺票（昨天买点侧选中的票不会自动补进来）。' +
            '这不是「昨天没有买点」，是那份存档没读到 —— 刷新页面或重进该日会重试。');
        } else if (_smStat.total > 0) {
          plan.notes.push('卖点侧成员来源：昨日买点侧【自动继承】' + _smStat.auto + ' 只' +
            (function() {
              const parts = [];
              if (_smStat.buy) parts.push('手动「买入」' + _smStat.buy + ' 只');
              if (_smStat.hold) parts.push('手动「持有」' + _smStat.hold + ' 只');
              if (_smStat.excludedSell) parts.push('昨日标「卖出」' + _smStat.excludedSell + ' 只不再自动进入');
              return parts.length ? '；' + parts.join('，') : '';
            })() + '。⛔ 自动继承不写标签，你的标签只由你手动打。');
        }
      }
      if (_dataGate.blocked) {
        // ⚠️ 只记一次（按「日期 + 缺项」去重）：data computed 会反复重算，每帧打一条会把
        //    `_dbgLog` 的环形缓冲冲掉、把真正有用的现场挤出去（与 buy-settle 那条同一做法）。
        const _dgKey = d + '|' + _dataGate.items.map(function(x) { return x.key; }).join(',');
        if (_dgKey !== _dataGateLogged) {
          _dataGateLogged = _dgKey;
          _dbgLog('[TVRB-DATA-GATE] ' + d + ' 数据缺失 ⇒ 今天不选股（' + _dataGate.shortText +
            '）｜' + _dataGate.items.map(function(x) { return x.label + ' ' + x.stat; }).join('；'));
        }
      } else if (_dataGateLogged) {
        _dataGateLogged = '';
        _dbgLog('[TVRB-DATA-GATE] ' + d + ' 数据已齐 ⇒ 恢复选股');
      }

      // §10 ★★ 失败 / 缺数据必须可见：这一天【确实读过】9:26 口径、但没拿到（失败或表里没有）
      //   ⇒ 在说明区如实标出来。⛔ 绝不静默拿当前（收盘）口径冒充「早上 9:26 那一份」。
      //   ⚠️ `buyRangeDate !== d`（还没读完）不打标记 —— 那只是异步没回来，首帧闪一条假告警更糟。
      if (buyRangeDate.value === d && !buyMap) {
        plan.notes.unshift('⚠️ 本日【9:26 口径】（= 竞价涨幅换腿前那一份）未读到 ⇒ 买点侧选股' +
          '暂按当前口径显示。这通常意味着该日缺少「收盘涨幅 / 竞价涨幅」中的一项，' +
          '无法把那根腿反解回竞价口径（第 二十三 条）。');
      }

      // ② 逐行装饰（竞价量比趋势 / 龙标名次变化 / 封单额 + 连板）——与决策看板同一份实现
      //   ⚠️ 传的仍是 rec.dragonMap：`_decorateDragonRankChange` 只读【今日龙位】与【昨日龙位】做
      //      名次变化徽标，它服务于决策看板的口径；本看板买点行的龙标由上面的 buyDragonMap 产出
      //      （用户只要「选股按 9:26」，「名次变化」属于客观数据，保持原口径，§11）。
      decorateDecisionRows(plan.buy, plan.sell, d, rec.prevDate, rec.dragonMap);

      // ③ 分笔明细（与「分笔买卖」看板同一份取数 + 同一份逐行实现）
      // ⚠️ 只认【属于这一天】的那份分笔（tickMinuteDate 单独一格：读库是异步的，
      //    切换日期的瞬间它还留着上一天的数据）。⛔ 用错日期会给出一个看着很像真的假统计。
      const map = (tickMinuteDate.value === d) ? tickMinuteMap.value : EMPTY_MAP;
      const attempted = tickMinuteAttempted.value.get(d) || EMPTY_SET;
      const skipMap = _skipMapOf(d);
      // ⛔ 买点 pick 自带 code（由本看板的候选构造透传）⇒ 不需要 memberMap 反查；
      //    卖点行同样自带 code ⇒ 两边都传 null（与分笔看板的 buy 侧传 memberMap 等价，
      //    只是本看板在建 pick 时已经带上 code，省掉一次反查）。
      // ⚠️ 退潮首日那只【唯一买点】(plan.ebbBuy) / 新龙 / 十日候补 / 弱势抱团 / 补涨 都【不在】
      //    plan.blocks 里 —— 它们渲染在灰化容器【之外】，必须一并走装饰，否则点开就是
      //    「分笔明细暂不可用」。
      // ★★ [SELL-LIVE 2026-11-12] 清单收口到 `plan-live-overlay#eachBuyBlock`（§6：只此一处遍历）：
      //    原来这里手写了一份槽位列表，而 `displayPlan` 给冻结结论补分笔时又要一份 ⇒ 两份必然分叉。
      eachBuyBlock(plan, function(b) {
        (b.picks || []).forEach(function(p) {
          Object.assign(p, decorateTickRow(p, map, attempted, skipMap, null, 'buy'));
        });
      });
      plan.sell.forEach(function(g) {
        (g.items || []).forEach(function(it) {
          Object.assign(it, decorateTickRow(it, map, attempted, skipMap, null, 'sell'));
        });
      });

      // ★★ [DIVERGE-GATE 2026-10-21 用户口径] 分歧判定未就绪 ⇒ 买点侧先挂「判定计算中」占位，
      //   ⛔ 绝不先把旧规则的选票渲染出去再换板。用户原话：「刚开始显示的是以前旧规则的票，
      //   后面停顿了几秒钟，才出现那个提示词分歧的信息板……我做决定很快，万一哪天它没跳转，
      //   我不就买错股票了？所以要修复下。」
      //   门控条件（全部【同步可判】，⛔ 无 setTimeout 掩盖；判定落地（落库读回 / K 线链路）⇒
      //   divergeVerdict 变更 → data 自动重算 → 本帧放行，一次成型）：
      //     ① 该日分歧判定还没落地（在途 / 退避重试中）—— divergeVerdict 尚无 ready 结论；
      //     ② 「今天还定不了是不是分歧日」，两条路（满足其一即视为定不了）：
      //        a. 前五与当日事实已就绪（rec.ebbCtx.ready）⇒ 同步预检：非退潮日 + 总龙今日未停牌 +
      //           总龙今日低开（竞价涨幅 < 0）或【取不到】（取不到 ⇒ 保守等待，宁可多等不错显 §10）；
      //        b. 事实还没就绪（range20 精算 / 昨日涨幅还在读）⇒
      //           · 历史日 ⇒ 保守等待（这些输入都在库里，秒级；多等一两秒换「一次到位」）；
      //           · 【今天】⇒ 只认【预热猜测】（DIVERGE-GUESS，昨日总龙一的判定，1 只票 K 线秒级）：
      //             猜「是分歧日」⇒ 秒挂占位；猜不出来 / 猜「不是」⇒ 不挂（= 加预热之前的零行为，§11）。
      //   ★ 判据本体已抽成纯函数 shouldGateBuySide（§15 可单测），⛔ 别再往这里堆行内 if。
      //   [DIVERGE-GATE-2 2026-10-24 用户口径] 修掉「占位总过很久才出现」：
      //     此前今天恒不挂（等精算十几秒 ⇒ 那段时间屏幕上是会变的常规票）—— 这正是用户抱怨的现象。
      const _isTodayD = (d === _getLocalTodayStr());
      const _ebbCtxReady = !!(rec.ebbCtx && rec.ebbCtx.ready);
      //   ⚠️ 日期核对（与两份 rangeMap 同一条红线）：猜测不是这一天的 ⇒ 当没有。
      const _dGuess = (divergeGuess.value && divergeGuess.value.date === d) ? divergeGuess.value : null;
      const _guessFirst = !!(_dGuess && _dGuess.verdict && _dGuess.verdict.canJudge &&
        _dGuess.verdict.todayFirstDivergence);
      const _gate = shouldGateBuySide({
        verdictReady: !!(_ldVerdict && _ldVerdict.ready),
        ebbCtxReady: _ebbCtxReady,
        ebb: !!plan.ebb,
        leaderSuspended: !!(_ebbCtxReady && rec.ebbCtx.leaderSuspended),
        //   ⚠️ 只在事实就绪时读它（未就绪时 rec.ebbCtx 里那个值是占位 null，⛔ 别当「取不到」用）
        leaderAucPct: _ebbCtxReady ? rec.ebbCtx.leaderAucPct : null,
        isToday: _isTodayD,
        guessFirst: _guessFirst
      });
      if (_gate && rec.ready) {
        plan.divergePending = true;
        _dbgLog('[DIVERGE-GATE] ' + d + ' 分歧判定未就绪 ⇒ 买点侧挂「判定计算中」占位' +
          '（ebbCtxReady=' + _ebbCtxReady + ' leaderAucPct=' +
          (_ebbCtxReady ? rec.ebbCtx.leaderAucPct : '—') +
          ' isToday=' + _isTodayD + ' 预热猜测=' +
          (_dGuess ? (_dGuess.stock + '→' + _guessFirst) : '无') + '）');
      }

      // ★★ [BUY-SETTLE 2026-10-31 用户口径 · 第二版] 选股输入没齐 ⇒ 买点侧先不出票。
      //
      // 🔴 用户报障（逐字，第二次）：「还是和原来一样，它最终显示正确的，但是要等几秒后……
      //   刚开始选的是上海九百和文投控股，几秒钟后，文投控股消失……文投控股从开始就不要显示，
      //   很容易误导，或者你在标题栏那里提示下，等最终结果，最终结果还没出来之类的提示语。」
      //
      // 🔴【上一版为什么不够】上一版只挡了「9:26 竞价口径」一项，但买点侧的选股**有七项异步输入**，
      //   每一项到货都会让本 computed 重算一次、都可能换一批票：
      //     ① 核心题材【大类】（`loadCoreTopicsFromCloud`）—— 归一结果变 ⇒ 题材分组合并/拆分
      //        ⇒ 只数 ⇒ 档位（pickCount 1/2/3）⇒ 选几只。⚠️ 它到货**最容易**造成「两只变一只」。
      //     ② 9:26 竞价口径 ⇒ 组内十日涨幅重排 ⇒ 龙位变 ⇒ 选哪只；
      //     ③ 当日十日涨幅；④ 昨日十日涨幅；⑤ 昨日退潮判定；⑥ 近 20 日退潮历史
      //        —— ④⑤⑥ 判错会**整段换板**（退潮替补 vs 常规选股）。切日期那一帧
      //        `ebbHistory` 为空 ⇒ 规则层按「0 次事件 = 首次退潮」处理 ⇒ 首帧很可能整个走退潮替补。
      //     ⑦ 十日涨幅在列次数（第二十九条候补 / 小题材收紧）+ 切换日才要的 20 日涨幅历史榜。
      //   ⇒ 「暂定值」这段时间里屏幕上那两只票，**跟最终结论没关系**。用户看到的就是误导。
      //
      // ✅ 判据抽在 `logic/topicvolratio/buy-settle.js#resolveBuySettle`（纯函数 + 单测）：
      //    七项全部「落地」（= 每项都有成功或失败的结论）才显示选票；未齐 ⇒ 买点侧只挂占位，
      //    并把**还差哪几项**同时写进占位横幅与头部标题栏（用户要的「提示语」）。
      //   · 只认【日期对得上】的那份（切日期那一帧 ref 里还是旧日期 ⇒ 继续挂占位，§10 红线）；
      //   · 「读过」就算落地（成功/失败都写日期）⇒ ⛔ 不会因为一次读失败把买点侧永久锁死；
      //   · 同步可判、⛔ 无 setTimeout；任一输入落地 ⇒ 本 computed 自动重算 ⇒ 齐了自动放行。
      // ★★ [TVRB-R20-COVER 2026-11-10] 「20 日涨幅榜盖全了没有」——定稿前的最后一道输入判据。
      //   11-10 事故：9:26 云端补位被 limit=1000 截断 ⇒ 当天表只有 19/75 行，
      //   但「前五结论」照样发布、买点侧照样定稿空仓；10:00 浏览器精算补齐榜单后
      //   第三十条才选得出冰山冷热，却被定稿冻结挡住 ⇒ 必须切日期才看得到。
      //   ⇒ 残缺表不允许定稿，继续挂「结果确认中：还差 20 日涨幅榜（云端补位中）」。
      //   0 额外网络请求：行数由 range20-leaders 读表时顺手记下。
      const _r20CoverageReady = isRange20CoverageReady({
        isToday: d === _getLocalTodayStr(),
        rowCount: getRange20CloudRowCountForDate(d),
        listed: _gateRows.length
      });
      const _settle = resolveBuySettle({
        date: d,
        prevDate: pd,
        coreTopicsLoaded: isCoreTopicsCloudLoaded(),
        buyRangeDate: buyRangeDate.value,
        curRangeDate: curRangeDate.value,
        prevRangeTriedDate: prevRangeTriedDate.value,
        prevEbbDayDate: prevEbbDayDate.value,
        ebbHistoryDate: ebbHistoryDate.value,
        range10PresenceDate: range10PresenceDate.value,
        // ★★ [CASE-1123-HAILI 2026-11-26] 「不再等」判据：历史日 / 今天已过 09:35 ⇒ 放行并按判不出如实标注。
        //   历史日必须放行（表里本来就没有未来数据），否则翻历史日期会永久卡在「定稿中」。
        range10PresenceGaveUp: _presenceGaveUp(currentDate.value),
        switchDay: !!plan.switchDay,
        top5HistDate: top5HistDate.value,
        // ★★ [BUY-SETTLE-2] / [BUY-PUBLISH 第五版] 20 日涨幅前五的结论（退潮判定的总龙一就靠它）：
        //   未到 ⇒ 退潮规则不生效 ⇒ 按常规选股；到货后若判出退潮 ⇒ 整段换成退潮替补 ⇒ 屏幕上的票会变。
        //   ⛔ 第五版起**不再有「宽限到期就当成到了」的口子** —— 那正是「+19s 两只 → 后期改判」的成因。
        //   真读不出来时由网络侧硬兜底放行（30s），放行即定稿，屏幕不会再变。
        range20Settled: hasRange20LeadersVerdictForDate(d),
        // ★★ [BUY-SETTLE-2] / [BUY-PUBLISH 第五版] 题材库（stock_topics）就绪。
        //   实测 10-30：正式名单 42 行里【两只票的 topics 字段都是 null】，题材完全靠题材库反查
        //   ⇒ 库没到之前它们全落「其它」⇒ 题材分组 / 组内只数 / 档位全错 ⇒ 选出来的是另一批票。
        //   ★ 第五版补上「力竭」语义：`isCloudTopicsLoaded()` = **已经拉过**（哪怕拉回来确实是空的）。
        //     这才是确定性判据 —— 它区分「还没开始拉」和「拉完了但库里没有」，后者再等也不会有变化，
        //     ⛔ 而不是靠「等够 12 秒就当拉完了」这种时间猜测（§10：判据必须可判定，不能靠计时）。
        topicLibraryReady: isTopicLibraryReady() || isCloudTopicsLoaded(),
        // ★★ [BUY-SETTLE-3 2026-10-31 · 第五版] 十日涨幅池「与屏幕同一批行」——
        //   即 20 日涨幅补位行有没有并进池子（采集层 `range10PoolComplete`）。
        //   false ⇒ 规则层三条判据（第二题材入选 / 小题材收紧 / 十日涨幅候补）全部「判不出」⇒
        //   按老规则照常列出 ⇒ **多出一只票**；补位行到货后同一段说明改成「不入选」⇒ 票被收回。
        //   实测 10-30 的「AI应用 → 文投控股」就是这条，所以必须算进「选股输入」。
        range10PoolReady: rec.range10PoolComplete !== false,
        // ★★ [TVRB-R20-COVER 2026-11-10 · 第十二项] 只对今天生效；历史日恒 true（其它不变）。
        range20CoverageReady: _r20CoverageReady,
        // ★★ [TVRB-AUC-BOARD 2026-11-10 · 第十三项 / 11-11 整类修复] 【所有日期】一律要求。
        //   竞价口径 20 日榜还没算完 ⇒ 这一帧的规则输入还是「会变的」发布榜 ⇒ ⛔ 不许定稿。
        //   🔴 原来这里限定「只对今天」，理由是「历史日恒 close、结果稳定」—— 该假设已被取证推翻：
        //      切到历史日期会解冻重算，而 11-10 的 20 日结果表全是 close 腿、行情行次日又被重写。
        //      历史日跳过本项 ⇒ 异步竞价榜算完前就把中间态定稿冻结 ⇒ 票「消失」且再也改不回来。
        //   §10：「读过」就算落地（成功或失败），否则一次读失败会把买点侧永久锁死；
        //        判不出的那一支已由上面的 plan.notes 如实标注。
        auctionBoardToday: d === _getLocalTodayStr(),   // 兼容保留，纯函数已不再读它
        auctionBoardTried: _aucReady || hasTvrbAuctionBoardVerdict(d),
        // ★★ [TVRB-PLAN-SNAPSHOT 2026-11-11 · 第十四项] 这天有没有存档，先问完再定稿。
        //   没问完就定稿 ⇒ 拿重算中间态写库 / 上屏，等存档命中又被覆盖 = 存档形同虚设。
        planSnapshotReady: planSnapshotReady.value,
        // ★★ [RULE-35-SETTLE 2026-11-19 用户口径 · 第十六项] 9:26 竞价口径 **30 日榜**读过没有。
        //   🔴 用户报障「11-17 / 11-18 都没生效，还是原来的票」。取证：存档 sig 已是 v22（新代码在跑），
        //      数据层实测 `ensureTvrbAuctionBoard30('2026-11-17')` → ready=true 69 行，
        //      但存档里 top30Huddle=null、说明写「还没就绪」⇒ 说明**首帧算完就定稿冻结了**，
        //      2.2s 后 30 日榜到货触发的重算被 `_buyPublished` 挡住，永远上不了屏。
        //   ⇒ 与 ⑬（20 日榜）同一个病：第三十五条吃的是另一把尺子，必须有自己的门。
        //   §10：「读过」就算落地（成功或失败）；判不出那支由 plan.notes 如实标注且不接管。
        top30BoardTried: _r30Ready || hasTvrbAuctionBoard30Verdict(d),
        // ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条【弱势市场补涨票】的两份输入
        //   读过没有（成功 / 失败都算）。false ⇒ 不许定稿（否则按「判不出」冻结，名次表到货后结论被冻在外面 ——
        //   与 ⑬ 20 日榜 / ⑯ 30 日榜同一个病）。
        range30WeakReady: (r30WeakTodayDate.value === d) && (!pd || r30WeakPrevDate.value === pd),
        // ★★ [ABN-TB 2026-11-17 用户口径] 第三十四条【延伸】「异动第三天 ⇒ 同题材禁入」
        //   的两份输入（D-2 的【市龙一】+ D-2 竞价名单题材串）。
        //   没读到就定稿 ⇒ 到货后会有票被剔除 ⇒ 屏幕上的票「消失」，正是用户最反感的换票。
        //   ⚠️ 目标日期在这里算（规则层 / 纯函数都不碰交易日历，§26）。
        abnThirdTarget: pd ? (getPreviousTradingDay(pd) || '') : '',
        // ★★ [ABN-TB-MKTDRAGON 2026-11-26] 触发源已收成【D-2 市龙一】⇒ 落地判据也换成「市龙一读过没有」。
        abnPrev2LeaderDate: abnPrev2LeaderDate.value,
        abnPrev2NoteDate: abnPrev2NoteDate.value,
        // ★★ [DEV-RULE 2026-11-25 用户口径 · 第十七项] 官方偏离值事实（第三十四 / 三十六 / 三十六·b
        //   的规则输入）落地没有。与 ⑬ 20 日榜 / ⑯ 30 日榜同一个病：事实没到就定稿 ⇒
        //   定稿的是一份「异动规则全部按判不出放行」的结论，12 秒后数据到货重算又被冻结挡住。
        //   ⚠️ 判据（纯事实，⛔ 不看时间猜）：
        //      · 这一天的读取还没完成（`asOf` 对不上）且**确实有票要算** ⇒ 等；
        //      · 算出了结果（`ready>0`）⇒ 放行；
        //      · 算不出但也不再等（`pending=false`：已过 09:30 / 已收盘 / 历史日 / 重试用完）⇒ 放行并降级。
        //      · 一只票都不用算（空仓日 / 还没算出候选）⇒ 不挂（否则空仓日会被永久挂起）。
        devFactsReady: _devFactsGate(d),
        // ★★ [HOT-TOPIC-SYNC 2026-11-25 用户口径 · 第十八项] hot note 派生题材已并入缓存。
        //   与 ⑩ topicLibraryReady（只看 stock_topics 库）不同：原尚股份这类票的题材只在 hot
        //   note 里，库里没有。不等它 ⇒ 题材还是 '-'（大消费 3 只）时就定稿，hot 到货重建后
        //   变 4 只、九阳股份进出 ⇒「变来变去」。标志由 Data 层重建后置位（reactive，可读可追踪）。
        hotDerivedTopicsReady: isHotDerivedTopicsReady(),
        // ★★ [ROUNDABOUT 2026-11-30 定稿铁律] 第⑲项：本条事实「读过」没有（成功/失败/8s 超时都算）。
        //   ⛔ 不许先定稿再补：定稿后任何改动都会打乱用户竞价时间的下单计划。
        roundaboutTried: (roundaboutTried.value === d),
        // ⑳ ★★ [FREEZE-REPRO 2026-11-30 用户报障「先显示九阳+华胜天成+北纬(灰)，再看变成九阳+常山北明」]
        //   今日存档还没读完就定稿 ⇒ 那一份结论**不入库**（`_persistPlanSnapshot` 见 status='loading'
        //   直接跳过）⇒ 用户刷新 / 切回本日时拿「更完整的输入」重算 ⇒ A 变 B，且库里没有 A 的留痕。
        //   ⇒ 必须等存档读完：要么命中存档直接冻结，要么写 rev1 落库后再显示。
        snapshotLoaded: planSnapshotReady.value,
        // ㉑ 规则指纹就绪（核心词 + 临时词都读过）：`currentRulesSig` 为空时
        //   `_persistPlanSnapshot` 同样拒绝写库（§10 不拿默认词表覆盖），而且题材归类会变。
        //   ⇒ 与 ⑳ 同一个病：首屏那份不入库 ⇒ 再看就变。必须等。
        rulesReady: !!currentRulesSig.value,
        // ㉒ ★★★ [OFF-BOARD-PICK-2 2026-12-13 用户口径] 当日【看板行】盖全了没有
        //   （= 20日 / 30日补位名册都到货）。
        //   🔴 6-12 事故：出口过滤只拿到 77 只正式名单就砍票 ⇒ 靠 20日补位上屏的
        //      XD红星发 / XD火炬电 被当成「不在屏上」剔掉，买点侧被清空并冻进存档。
        //   ⇒ 名册没到就**先不放行**（买点侧继续显示「确认中：还差 看板行装载完成」），
        //     到货后重算一次、一次给出正确结果；⛔ 绝不先给一份没筛完的名单再换。
        //   §10：判不出不砍票；本项只是「等」，网络侧硬兜底仍能穿透（不会永久挂死）。
        // ★ [OFF-BOARD-VIEW 2026-12-13] 不再把「看板行装载」当定稿门控：
        //   它会把买点侧挂到行集到齐（4-10 实测 60s+），用户体感就是「打开历史日期很慢」。
        //   现在行集只影响展示派生，行集到了自动收敛，⛔ 不需要拖住定稿。
      });
      if (!_settle.settled) {
        plan.buyPending = true;
        plan.buyPendingText = _settle.text;
        // ⚠️ 只记一次（按「日期 + 缺项」去重）：data computed 在等待期间会因别的依赖变化重算多次，
        //    每帧打一条会把 `_dbgLog` 那 200 条环形缓冲冲掉、把真正有用的现场挤出去。
        const _settleKey = d + '|' + _settle.missing.join(',');
        if (_settleKey !== _settleLogged) {
          _settleLogged = _settleKey;
          _dbgLog('[TVRB-BUY-SETTLE] ' + d + ' 选股输入未齐 ⇒ 买点侧先不显示选票（' + _settle.text + '）');
        }
      } else if (_settleLogged) {
        // 齐了 ⇒ 清掉去重标记（同一天稍后又缺项时还能再记一次），并留一条「已放行」的痕迹
        _settleLogged = '';
        _dbgLog('[TVRB-BUY-SETTLE] ' + d + ' 选股输入已齐 ⇒ 买点侧放行（结果从此不再变）');
      }

      // ★★ [AFTER-FIRST100-HOLD 2026-12-07 用户口径] 第41条要读【昨日买点名单】：
      //   读档中 ⇒ 先挂「结果确认中」，⛔ 不能把「空仓占位」冻结成当天结论；
      //   名单到货后 rec.prevBuyNames 变化 ⇒ 本 computed 自动重算并显示昨日龙。
      if (plan.afterFirst100 && plan.afterFirst100.pending) {
        plan.buyPending = true;
        plan.buyPendingText = '第41条首日破百次日：正在读取昨日买点名单（昨日龙），读完后显示持有/买入。';
      }

      return { ready: true, reason: '', plan: plan };
    } catch (e) {
      // §10：计算失败必须可见，绝不能返回「空结果」伪装成「今天没有入选股票」
      errorText.value = '题材量比计算失败：' + (e && e.message ? e.message : String(e));
      console.error('[TVRB] 计算失败', e);
      return _empty('计算失败，请看控制台');
    }
  });

  /**
   * ★★ [SNAPSHOT-INPUTS 2026-11-11 · 整类修复] 当前【输入完整度指纹】。
   *
   * 🔴 为什么必须要有（11-11 线上实证，用户原话「越改越乱」）：
   *   当晚 `stock_range20_pct` 当天的 **auc 腿 0 行**（9:26/9:27 云端预填撞 42P10 全灭）⇒
   *   前端判「竞价口径还没有」⇒ 20 日补位池空 ⇒ 结论是在输入残缺时算出来的。
   *   存档只记了 `rules_sig`（核心词没变）⇒ **永久 hit** ⇒ 数据后来补齐了，屏幕也不变。
   *   ⇒ 把「这份结论是在什么完整度上算出来的」也记进存档；数据补齐后自动重算覆盖。
   *
   * ⚠️ 只记【布尔完整度】不记条数：行数在 9:25→16:00 之间正常增长，记条数会让
   *    下午打开历史日天天误判 stale ⇒ 天天重算覆盖（正是要避免的抖动）。
   * ⚠️ 返回 ''（算不出来 / data 还没就绪）⇒ 新鲜度判据不拿它做决定（§10 不猜）。
   */
  const currentInputsSig = computed(function() {
    const d = String(currentDate.value || '').trim();
    if (!d) return '';
    const r = data.value;
    if (!r || !r.ready) return '';
    const b = getTvrbAuctionBoard(d);
    const aucBoardReady = !!(b && b.ready && Array.isArray(b.top5) && b.top5.length > 0);
    const plan = r.plan || {};
    const gate = plan.buyDataGate || null;
    const volRatioOk = !(gate && gate.blocked);
    // 补位池：竞价口径榜优先，判不出才看收盘口径发布榜（与 data 里的注入口径一致，§6）
    const wide = aucBoardReady
      ? b.wide
      : getRange20LeadersWide(d);
    const poolOk = !!(Array.isArray(wide) && wide.length > 0);
    return buildInputsFingerprint({ aucBoardReady, volRatioOk, poolOk });
  });

  /**
   * ★★ [BUY-PUBLISH 2026-10-31 用户口径 · 第五版] 买点侧【已定稿】的选股结论快照（冻结）。
   *
   * 🔴 为什么必须定稿 —— 这是用户第五次报障，也是前四版都没根治的那「一类问题」：
   *   前四版全在调「什么时候算读完了」（结果指纹稳定 1.5s / 网络静默 1.5s / 20 日涨幅 20s 软超时 /
   *   慢判据 12s 宽限），但它们都是**间接指标**。实测 10-30（`.tmpdiag/pw/tvrb-groups.cjs`，
   *   无头真连 Supabase）把中间态抓了个正着：
   *     +19s 出票 2 只（大消费 + AI应用）
   *           此刻说明区原文：「⚠️…入选题材【AI应用】本次【未校验】（保持原规则照常列出）：
   *           【十日涨幅名单】的 20 天补位行还没就绪（名次会整体错位）⇒ 判不出它的龙一进没进前十」
   *     +21s 同一段说明变成：「⚠️…【AI应用】本次【不入选】：它的龙一【文投控股】当日十日涨幅
   *           〔9:26 竞价口径〕+17.82% 第 20 名，没有进入前十」
   *     +26s 只剩「大消费」1 只 ⇒ 上海九百
   *   ⇒ 票不是「算错了」，是**判据从『判不出』升级成了『判出否定』**（规则层对判不出的处理是
   *     「沿用老规则照常列出」，这是 §11 的善意，但它延长了「先给票」的时间窗）。
   *   ⇒ 结论：**只要 UI 在「判不出」阶段就把票给出去，之后必然要收回。** 门控调到多晚都没用 ——
   *     只要有任意一条输入还没到，就还会有下一次翻转。
   *
   * ✅ 唯一能根治的做法（本版）：**结论一旦上屏就定稿**。
   *   · 放行那一刻把当时的 `plan` 冻结进这里，屏幕从此读快照（见 `displayPlan`）；
   *   · 之后任何数据到货、任何重算、任何网络抖动 —— 都⛔不⋅会⋅改⋅写⋅屏幕；
   *   · 只有「切日期 / 用户刷新」才解冻重取。
   *   §6：屏幕读的是「已发布的结论」这一份真相，而不是「实时重算的中间结果」。
   *   ⚠️ 这是刻意的取舍：宁可显示一份「当时不完备但带警示」的结论，也不让它变来变去
   *      （用户原话：「虽然最终正常，但是体验很不好」「文投控股从开始就不要显示」）。
   */
  const _buyPublished = ref(null); // { date, plan, missing }

  /**
   * 买点侧**屏幕上真正显示的那份 plan**。
   *
   * 定稿后恒返回冻结快照；未定稿（或快照属于别的日期）⇒ 返回实时计算的 `data.plan`。
   * ⚠️ 所有 UI 具名 computed（blocks / notes / pickCount / cashAlert / ebbBuy …）都必须走这里，
   *    ⛔ 不许再直接读 `data.value.plan` —— 否则定稿就被绕过去了，跳变会从别处回来（§6）。
   */
  /**
   * ★★ [SELL-LIVE / TICK-LIVE 2026-11-12] 冻结结论 × 实时事实的合流（唯一出口）。
   *
   * 🔴 报障（用户原话）：「打开昨天的最近多板长按买入 → 切到今天题材量比卖点列表，票没了；
   *    之前还显示分笔成交，现在连卖点的票都没有。是不是从历史日期长按点击买入不行？」
   *
   * ✅ 结论：写入没问题（`auction_board_tags(2026-11-11)` 确有 2 条 `buy`：大东方 / 阳光照明），
   *    也不是「必须今天打标签」。**是冻结冻错了范围**：
   *      · `sell` 的成员来自「上一交易日的买标签」⇒ 用户在历史日补打标签，卖点段必须跟着变；
   *      · 分笔装饰是异步抓的客观数据 ⇒ 定稿时没到，之后到了也必须补上。
   *    11-12 实证：存档定稿于 09:28:46（那时 11-11 还是 0 条标签）⇒ 存档 `sell=[]`、
   *    买点行 `hasTick=false / emptyText=未抓取`，之后全部不再更新 ⇒ 两个症状同源。
   *
   * ⇒ 冻结保留「买点选股结论」，`sell` 与「分笔装饰」恒取实时。
   *   ⛔ 判据与其实现都在 `logic/topicvolratio/plan-live-overlay.js`（§6，这里只做接线）。
   *
   * §10：实时那份还没算出来（`data.plan` 为 null）⇒ 原样返回冻结结论，⛔ 不拿空值顶替。
   */
  function _frozenWithLive(frozen, d) {
    const live = data.value && data.value.plan;
    if (!live) return frozen;
    const map = (tickMinuteDate.value === d) ? tickMinuteMap.value : EMPTY_MAP;
    const attempted = tickMinuteAttempted.value.get(d) || EMPTY_SET;
    const skipMap = _skipMapOf(d);
    return overlayLiveOnFrozen(frozen, live, function(row) {
      return decorateTickRow(row, map, attempted, skipMap, null, 'buy');
    });
  }

  /**
   * ★★ [ABNORMAL-ALL 2026-11-13] 显示层用的异动事实：规则层优先，云端事实兜底。
   *   ⚠️ 只认【日期对得上】的那份（切日期竞态红线，与 prevRangeMap / buyRangeMap 同一条）。
   *
   * ★★ [DEV-RULE 2026-11-25 口径整体替换] 入参从「三份十日涨幅 Map」换成「两份官方偏离值事实」：
   *   旧 `{todayMap: buyRangeMap, prevAucMap: prevAuctionLeg10, prevCloseMap: prevRangeMap}`
   *      —— 那套是 97% 自定义口径，函数已按新签名改收 `{todayDev, prevDev}`，
   *      ⛔ 再传旧键名不会报错（`todayDev`/`prevDev` 都 undefined ⇒ 直接 return null），
   *      表现为「历史日不灰、不空仓」这种**静默失效** —— 所以下面这份注释要留着，
   *      并有静态锁盯着这两个键名（见 abnormal-overlay.test.js）。
   *   新：当日事实 = `devFacts.auto`（自动口径那一套，asOf 已与 d 对齐）；
   *      昨日事实 = `devFacts.byDate.get(前一交易日)`（收盘口径，load 时顺带算好，0 额外请求）。
   *
   * ★★ [MARKET-DRAGON-ONLY 2026-11-25 用户口径] 判定对象再加一条硬约束：**只有市龙一**
   *   （30 日涨幅第 1 名·主板，`dragonName` 从同一份 `getTvrbAuctionBoard30(d)` 取）。
   *   用户原话：「不是每只股票一异动，都要提示这个的，因为很多股票都不是市龙一……
   *     他们只是属于个股异动，和题材无关。」
   *   ⇒ 旧实现按「昨日/今日偏离值最高的那只票」择一，11-24 就挑了北纬科技（+100.11%）
   *     而非市龙一冰山冷热（+134.21%，未越线）⇒ 历史日被误判成异动日、整屏灰。
   */
  function _abnormalFactForDisplay(d) {
    const live = data.value && data.value.plan;
    if (live && live.abnormal && live.abnormal.show === true) return live.abnormal;
    const f = _dev.devFacts.value || {};
    // 切日期竞态：事实那一份还是别的日期 ⇒ 不判（§11 零副作用，⛔ 别拿 11-11 的事实灰 11-12 的屏）
    if (String(f.asOf || '') !== String(d)) return null;
    const byDate = (f.byDate instanceof Map) ? f.byDate : null;
    if (!byDate && !(f.auto instanceof Map)) return null;
    const pd = getPreviousTradingDay(d);
    const todayDev = (f.auto instanceof Map) ? f.auto : (byDate ? (byDate.get(d) || null) : null);
    const prevDev = byDate ? (byDate.get(pd) || null) : null;
    // ★★ [MARKET-DRAGON-ONLY 2026-11-25] 判定对象只有市龙一（30 日涨幅第 1 名·主板）。
    //   `getTvrbAuctionBoard30(d)` 自带日期校验（不是这一天的 ⇒ null）⇒ 切日期竞态天然被挡住。
    //   §10：判不出（榜未就绪 / 空榜）⇒ 交空名，`buildAbnormalFactFromMaps` 直接 return null
    //   （= 本条判不出，⛔ 绝不退回「随便挑一只越线票」）。
    const board30 = getTvrbAuctionBoard30(d);
    const dragonName = (board30 && board30.ready && Array.isArray(board30.rank) && board30.rank.length > 0)
      ? String(board30.rank[0].stock || '').trim()
      : '';
    return buildAbnormalFactFromMaps({ dragonName: dragonName, todayDev: todayDev, prevDev: prevDev });
  }

  const _displayPlanBase = computed(function() {
    const d = String(currentDate.value || '').trim();
    // ★★ [TVRB-PLAN-SNAPSHOT 2026-11-11] 【第一优先级】命中当日定稿存档 ⇒ 恒返回那一份。    //   历史日期复盘的全部意义就是「看到当天 9:25 那份结论」；库内行情会被后续 worker / 收盘
    //   覆盖（11-10 实证），⛔ 绝不能拿它重算。刷新、切走再切回、上游数据到货都不改变它。
    //   ★ [SELL-LIVE 2026-11-12] 「不改变」只约束**买点结论**；卖点段与分笔装饰恒取实时
    //     （见 `_frozenWithLive` 的根因说明，⛔ 别把这两项也冻回去）。
    const snap = planSnapshot.value;
    let base = null;
    if (snap && d && snap.date === d && snap.status === 'hit' && snap.plan) {
      base = _frozenWithLive(snap.plan, d);
    } else {
      const pub = _buyPublished.value;
      base = (pub && d && pub.date === d && pub.plan)
        ? _frozenWithLive(pub.plan, d)
        : ((data.value && data.value.plan) || null);
    }
    // ★★ [ABNORMAL-ALL 2026-11-13 用户口径] 「昨天异动，11月12日买点侧也应该是灰色整片啊，
    //   也要提醒空仓啊……现在还显示着东方海洋和大东方，这不合理的」。
    //   历史日按红线【保持定稿】不重算，但监管异动是覆盖所有规则的总约束 ⇒ 上屏前叠加：
    //   fact = 规则层那份优先；历史日实时计划还是中间态 ⇒ 由 `_abnormalFactForDisplay`
    //   用三份【云端竞价口径 Map】兜底判一次（同一批纯函数，§6 一把尺子）。
    //   ⛔ 三份都读不到 ⇒ 不叠加（§10 绝不拿「没算出来」当「没有异动」）。
    //   ⛔ 叠加函数不改写存档、不删票、幂等（实时路径已收口时会原样返回）。
    const _abnPlan = applyAbnormalOverlay(base, _abnormalFactForDisplay(d));
    // ★★ [PREV-REVERSAL-OVERLAY 2026-12-09 用户验收报障，逐字]
    //   「金牛化工3月19日还是正常显示啊，显示35条抱团规则，也没有灰化」
    //   「每次你们改完……还是显示原来的样子，也没确保新规则是否正常生效……要确保一切正常才能交付任务」
    //   🔴 根因：03-19 那天存档是 `rules_sig=v79`（第 44/45 条上线前定的稿），
    //     `_displayPlanBase` 直接返回那一份 ⇒ 规则层算得再对，屏幕上也是旧结论。
    //   ✅ 第四十五条与第三十四条同一处置：上屏前用【当日真实逐日数据】再叠一遍
    //     （同一个 `_applyPrevReversalNoBuy`，§6 一把尺子；⛔ 不改写存档、⛔ 不重选股、⛔ 不删票）。
    //   ⚠️ 幂等：实时那一份规则层已经叠过（行上有 `prevReversalNoLimit`）⇒ 这里零命中、原样返回。
    //   ⚠️ 顺序：本条只动买点行，叠在第三十四条（全场空仓、覆盖面最大）【之后】不会削弱它：
    //     全场空仓那一份的每一行都带「异动不买」且 `noBuyRowGray`，本条只会决定要不要再并列一枚标签；
    //     而 `applyPrevReversalOverlay` 见 `abnormal.show` 就直接原样返回 ⇒ 实际不会叠。
    const _pd = d ? (getPreviousTradingDay(d) || '') : '';
    const _pd2 = _pd ? (getPreviousTradingDay(_pd) || '') : '';
    const _pd3 = _pd2 ? (getPreviousTradingDay(_pd2) || '') : '';
    const _prvPlan = applyPrevReversalOverlay(_abnPlan, {
      prevDate: _pd,
      prev2Date: _pd2,
      prev3Date: _pd3,
      codeOf: function (n) {
        try { return getStockCode(n) || ''; } catch (e) { return ''; }
      },
      closePctOf: function (dd, n) {
        try { return getStockHistoryValue(dd, n, 'changePct'); } catch (e) { return null; }
      },
      auctionPctOf: function (dd, n) {
        try { return dd ? getStockHistoryValue(dd, n, 'aucPctChg') : null; } catch (e) { return null; }
      }
    });
    // ★★ [SINGLE-LIMITDOWN-OVERLAY 2026-12-10 用户口径] 第四十六条与 45 同款显示层叠加：
    //   历史日读的是定稿存档（rules_sig 早于本条）⇒ 用当日真实逐日数据再叠一遍，
    //   只做「灰化 + 标签 + 说明」，⛔ 不改写存档、⛔ 不删票、⛔ 不重选股；幂等。
    const _ldPlan = applySingleLimitDownOverlay(_prvPlan, {
      prevDate: _pd,
      prev2Date: _pd2,
      codeOf: function (n) {
        try { return getStockCode(n) || ''; } catch (e) { return ''; }
      },
      closePctOf: function (dd, n) {
        try { return getStockHistoryValue(dd, n, 'changePct'); } catch (e) { return null; }
      },
      auctionPctOf: function (dd, n) {
        try { return dd ? getStockHistoryValue(dd, n, 'aucPctChg') : null; } catch (e) { return null; }
      }
    });
    // ★★ [SUBNEW-BAN 2026-12-24 用户口径] 第四十九条【次新股不选】与 45 / 46 同款显示层叠加：
    //   历史日读的是定稿存档（rules_sig 早于本条）⇒ 用当日真实上市日期再叠一遍，
    //   只做「灰化 + 标签 + 说明」，⛔ 不改写存档、⛔ 不删票、⛔ 不重选股；幂等。
    const _subNewPlan = applySubNewOverlay(_ldPlan, {
      date: d,
      listingDateOf: function (n) {
        try { return getListingDate(n) || ''; } catch (e) { return ''; }
      }
    });
    // ★★ [NEWDRAGON-HOLD-OVERLAY 2026-12-10 用户口径] 第三十七条：历史存档里的旧标签 + 一字买入提示
    //   必须在上屏前统一改写成【只持有 · 冲高就出】（4-15 华远控股就是这种票）。
    // ★★ [LIFE-ONE-DAY 2026-12-11 用户口径] 续命只续一天：存档里连挂两天的续命票（10-29 上海九百）
    //   上屏前摘掉，并把卖点侧那一行从【持有】改成【续命结束 · 不再持有】。
    const _prevLife = (prevBuyPlanNames.value && prevBuyPlanNames.value.date === _pd)
      ? (prevBuyPlanNames.value.lifeNames || null)
      : null;
    return applyNewDragonLifeOverlay(_subNewPlan, { prevLifeNames: _prevLife });
  });

  // ════════════════════════════════════════════════════════════════════════════════════════
  // ★★ [ABN-DEV 2026-11-14 用户口径] 【第二层叠加】交易所官方偏离值 ⇒ 买点行徽标
  //
  // 用户原话：「这些在买点侧，也说明下，很重要，特别是竞价时，或者收盘后，我看一遍股票或者
  //   市场前十，就知道怎么参考了」「九阳股份 002242 30日偏离 199.9 ⇒ 距 200% 只差 0.1 个点，
  //   周一只要不跌就构成严重异常波动」。
  //
  // 为什么是【两层】而不是并进 `_displayPlanBase`：
  //   · 第一层（第三十四条）是**规则**——它改选股结论/标签，必须进定稿存档；
  //   · 第二层（偏离值）是**解释性事实**——只贴「离红线还有多远」，⛔ 不改任何结论；
  //     它依赖异步取数（逐日腿 + 指数腿），塞进同一个 computed 会让「结论」跟着取数抖动。
  //   ⇒ 两层分开算、最后合成同一个 `displayPlan`，下游所有具名 computed 一个字都不用改。
  //
  // ⚠️ §10：`devMap` 空 / 某只票判不出 ⇒ 那一行**不加徽标**（⛔ 不写 0%、不写「—」），
  //    覆盖情况由 `deviationMeta` 在说明区如实交代（缺数据必须看得见）。
  // ⚠️ 幂等：`attachDeviationFacts` 是纯函数、全量重算，⛔ 不依赖「叠过就跳过」的状态。
  // ════════════════════════════════════════════════════════════════════════════════════════
  // ── [ABN-DEV 2026-11-14] 官方偏离值的取数器与依赖的小工具 ─────────────────────────
  // ⚠️ `_dev` 本体已提到 `data` computed 之前声明（[DEV-RULE] 规则输入，见那里的注释）。
  /** 20日涨幅主板前十（= 「市场前十」那张参考榜的顺序来源，由 `data` computed 写入） */
  const _devTop10Names = ref([]);
  /** 那十只票的代码（⛔ 名册 `getStockCode` 常缺票 —— 11-14 实测新华传媒就查不到，白丢一只） */
  const _devTop10Code = ref(new Map());
  /** 买点行自带的 code（`p.code`，由 tvrb-blocks 组行时写入）—— 比名册更可靠 */
  const _devPickCode = computed(function() {
    const m = new Map();
    const plan = _displayPlanBase.value;
    if (plan) {
      eachBuyBlock(plan, function (b) {
        (b.picks || []).forEach(function (p) {
          if (p && p.name && p.code) m.set(String(p.name).trim(), String(p.code).trim());
        });
      });
      // ★★ [DEV-SELL-CODE 2026-12-17 用户报障 首开股份官方偏离值显示「-」] 
      //   卖点侧（昨日买过、今天要决定怎么卖）的 code 也必须参与解析：
      //   `deviationUniverse` 明明收了卖点票，但这里只扫买点块 ⇒ sell-only 票取不到 code
      //   ⇒ pickBaseIndexForCode('') 为空 ⇒ 整个 fact ok:false ⇒ 面板写「—」。
      //   12-17 首开股份就是典型：它只在 plan.sell 里，plan.sell.item.code=600376。
      (Array.isArray(plan.sell) ? plan.sell : []).forEach(function (g) {
        ((g && g.items) || []).forEach(function (it) {
          if (it && it.name && it.code) m.set(String(it.name).trim(), String(it.code).trim());
        });
      });
    }
    return m;
  });
  /** 北京「今天」（本地时区 ≈ 北京时间；仅用于判「是不是当天 ⇒ 要不要用竞价口径」） */
  function _bjToday() { return beijingTodayStr(); }

  /**
   * ★★ [TOPIC-EDIT-SYNC 2026-12-16 用户报障] 今天是否有「手动题材纠错」。
   *
   * 背景：12-16 首开股份在 09:28 已定稿时题材串为空 ⇒ 29 条候补把它灰化并写「题材【其它】判不出」；
   *   用户 09:42 双击竞价量补了「机器人,房地产」⇒ 题材库指纹变了，但 [TDAY-FREEZE] 把今天
   *   已定稿的结论冻住 ⇒ 页面灰化和文案永远是旧的那一份。
   *
   * 口径：**只有双击竞价量的手动纠错**才允许今天重算一次；别的看板/批量导入不置这个信号，
   *   仍按 TDAY-FREEZE 冻结（11-16 收盘后换票的教训不能重演）。
   *   是否跨过定稿冻结由 `resolvePlanSnapshotFreshness({ freezeTopicLibraryDay })` 判。
   */
  function _manualTopicEditToday() {
    const m = getManualTopicEdit();
    if (!m || !m.date || m.date !== _getLocalTodayStr() || !m.stock) return false;
    // ★ [TOPIC-EDIT-SYNC 2026-12-16 用户口径] 只认【今天早盘竞价看板】里的股票：
    //   常规组 / 龙头组 / 观察组 / 20日补 / 30日补 全在 boardRowSet.raw 里（与「合计 N 行」同源）；
    //   ⛔ 不在当天看板里的股票，即使改了题材也不触发当天重算（避免影响大范围/未来日期）。
    const rows = boardRowSet.value && boardRowSet.value.raw;
    if (!rows || rows.size === 0) return false;   // 行集还没就绪 ⇒ 等 boardRowSet watch 再判
    return rows.has(String(m.stock).trim());
  }

  /**
   * ★★ [TOPIC-EDIT-SYNC 2026-12-16] 兜底修复：定稿时某行题材是【其它】/判不出，
   *   但现在题材库已经有这只票的真实题材 ⇒ 这份旧结论已经「不实事求是」，允许重算一次。
   *
   * 为什么需要兜底：用户 12-16 的这次编辑发生在修复部署之前，没有留下 manual 信号；
   *   但计划行自己写着「所在题材【其它】」，而当前库已能查到 首开股份=房地产,机器人… ⇒
   *   说明旧灰化/文案必然过期。⛔ 只修「旧行明确写着其它 + 现在有题材」这一种情况，
   *   不扩大成「任何题材库变化都改今天」。
   */
  function _planHasStaleOtherTopic(plan) {
    if (!plan) return false;
    // lookupTopicsByName 依赖主题材缓存；未建好时先建一次（只读内存 / 不新增请求）
    buildTopicCache();
    let hit = false;
    eachBuyBlock(plan, function(b) {
      ((b && b.picks) || []).forEach(function(p) {
        if (!p || !p.name) return;
        const note = String(p.actionNote || '');
        if (note.indexOf('【其它】') < 0) return;
        const topics = lookupTopicsByName(String(p.name).trim());
        if (topics && topics.size > 0) {
          hit = true;
          return;
        }
      });
      if (hit) return;
    });
    return hit;
  }
  /**
   * 票名 → 6 位代码。取值顺序（§10：拿不到就认「判不出」，⛔ 不猜）：
   *   ① 买点行自带的 code（最可靠，行本身就是按名册建的）
   *   ② 20日涨幅前十行自带的 code
   *   ③ `stockcodemap` 内存名册
   */
  function _codeOfName(name) {
    const n = String(name || '').trim();
    if (!n) return '';
    const a = _devPickCode.value.get(n);
    if (a) return a;
    const b = _devTop10Code.value.get(n);
    if (b) return b;
    return getStockCode(n) || '';
  }
  /**
   * ★★★ [TVRB-POOL-SAME-DAY 2026-12-13 六修 用户口径] 买点侧【不再做展示层剔除】。
   *
   * 前三次重做（计划层过滤 → 通道闸门 → 出口过滤 + 就绪门 → 展示派生）全部失败，原因统一：
   * 都是「先按【近 20 日并集】选票，再想办法把不在屏上的票剔掉」——
   * 判据只要依赖「看板行/补位名册有没有到货」，就必然在真实环境里失效
   * （用户环境 `rowsComplete=false` ⇒ 我加的开关一律「判不出 ⇒ 放行」⇒ 屏幕上照样是屏外票）。
   *
   * ⇒ 正解是把口径挪回源头：候选池 = **当天看板行**（`auction-pool.js#buildSameDayBoardPool`）。
   *   选不出来的票根本不会进 plan，于是：
   *     · 页面 / 应用卡 / 存档 / 复盘 读到的**是同一个结论**（不再有「两个真相」）；
   *     · 不需要任何「行集到没到」的开关，也就不会「判不出就放行」；
   *     · 卖点侧与存档一个字都不动（§11）。
   *
   * `displayPlanRaw` 保留：它是 `_displayPlanBase` + 官方偏离值事实的结果，
   * 卖点侧 / 偏离值面板 / 存档语义都读它（与买点侧同源，§6）。
   */
  const displayPlanRaw = computed(function() {
    const plan = attachDeviationFacts(_displayPlanBase.value, _dev.devMap.value, _dev.meta.value);
    // ★★ [LIFE-DEV-WARN 2026-12-15 用户口径] 第37条·b：续命票竞价口径 near/severe ⇒
    //   买点侧黄色警告「竞价出掉」+ 卖点侧同步【异动卖】。只做显示层，不改存档 / 选股。
    //   ⛔ 必须用 devFacts.auto（恒竞价口径），不要用 devMap（它会随「收盘口径」toggle 变）。
    return applyNewDragonLifeDeviationWarning(
      plan,
      _dev.devFacts.value && _dev.devFacts.value.auto
    );
  });

  /** 买点侧读的就是同一份（⛔ 不要再在这里加任何「按行集剔除」的补丁） */
  const displayPlan = displayPlanRaw;

  /**
   * 偏离值面板要展示的票：市场前十（20日涨幅主板口径）优先，再补买点侧的行（⛔ 顺序即参考顺序）。
   * ★ [DEV-RULE 2026-11-25] 卖点侧（= 昨天买过、今天要决定怎么卖的票）也必须算 ——
   *   第三十六条·b「异动卖」要判的就是它们；⛔ 少算了就会出现「该异动卖的票没打标签」。
   */
  const deviationUniverse = computed(function() {
    const out = [];
    const seen = new Set();
    const push = function (n) {
      const name = String(n || '').trim();
      if (!name || seen.has(name)) return;
      seen.add(name);
      out.push(name);
    };
    (_devTop10Names.value || []).forEach(push);
    const plan = _displayPlanBase.value;
    if (plan) {
      eachBuyBlock(plan, function (b) {
        (b.picks || []).forEach(function (p) { if (p && p.name) push(p.name); });
      });
      // 卖点侧：昨天买过 / 打过持有标签的票（三十六·b 的判定对象）
      (Array.isArray(plan.sell) ? plan.sell : []).forEach(function (g) {
        ((g && g.items) || []).forEach(function (it) { if (it && it.name) push(it.name); });
      });
    }
    return out;
  });

  /**
   * ★ [DEV-RULE 2026-11-25 / ABN-TB-MKTDRAGON 2026-11-26] 三十四·b 的「D-2 触发源」票名 ——
   *   必须也进偏离值取数名单。
   *   为什么单独加：它是**前两个交易日**的【市龙一】（9:26 竞价口径 30 日涨幅第 1 名·主板），
   *   今天多半既不在前十也不在买点侧，不加进来，`byDate` 里就没有它 D-2 的偏离事实
   *   ⇒ 三十四·b 永远判不出（静默失效）。
   *   ⚠️ 触发源已收成市龙一（旧「D-2 十日涨幅最高票」已废除，11-24 北纬科技误触发即由此而来）。
   *   ⚠️ 只进「取数名单」，⛔ 不进面板展示名单（`deviationUniverse`）。
   */
  const _abnTbLeaderName = computed(function() {
    const d = String(currentDate.value || '').trim();
    if (!d) return '';
    const pd = getPreviousTradingDay(d);
    const target = pd ? (getPreviousTradingDay(pd) || '') : '';
    if (!target || abnPrev2LeaderDate.value !== target) return '';
    const leader = abnPrev2Leader.value;
    return (leader && leader.name) ? String(leader.name).trim() : '';
  });

  /**
   * 触发一次偏离值取数。
   * ★★ [DEV-BASIS 2026-11-24 用户原话]
   *   「我要求的是在竞价时间就可以知道它的偏离值看是否触发，所以用竞价口径，等到收盘，
   *     再覆盖下，再计算……再添加一个竞价口径 toggle，我点开的时候，就可以看到竞价时间的
   *     看是否触发，这样我就可以对比收盘口径。」
   *
   * ⇒ 这里**不再决定口径**：一次把两套都算好（收盘 / 竞价），默认口径由
   *   `abnormal-deviation.js#deviationBasisFor` 按时点判（竞价时点 = 竞价口径、收盘后 = 收盘口径），
   *   用户点 toggle 只切「看哪一套」，⛔ 不重新取数（§32）。
   *   ⚠️ 旧实现传 `todayPctOf: buyRangeMap.pct` —— 那是**10 日区间涨幅**，不是今日竞价涨幅（契约错配），
   *     现在由 `useAbnormalDeviation` 直接读 `market_metrics.auc_pct_chg`，这里不再传任何涨幅。
   *
   * ★★ [DEV-RULE 2026-11-25] 本轮起它还是【规则输入】的来源 ⇒ 要顺带把两个历史日算出来：
   *   · 上一交易日（D-1）—— 三十四条「异动次日」看它的收盘偏离；
   *   · 前两个交易日（D-2）—— 三十四·b「第三天禁同题材」看它的收盘偏离。
   *   两天都复用同一批逐日腿 / 指数腿 ⇒ **0 额外请求**（§32）。
   */
  function _reloadDeviation() {
    const d = String(currentDate.value || '').trim();
    if (!d) { _dev.clear(); return; }
    const pd = getPreviousTradingDay(d);
    const pd2 = pd ? (getPreviousTradingDay(pd) || '') : '';
    const uni = deviationUniverse.value || [];
    const extra = _abnTbLeaderName.value;
    const names = Array.from(new Set(uni.concat(extra ? [extra] : [])));
    // ⚠️ 一只票都没有时也要走 load（⛔ 不要 clear）：`load([])` 会把「这一天没有可判对象」
    //   如实落成空事实（asOf 正确、pending=false），买点侧门控才不会被永久挂起。
    _dev.load({
      names: names,
      asOf: d,
      prevDates: [pd, pd2].filter(Boolean),
      codeOf: _codeOfName
      // ⚠️ 不再传「竞价档是否就绪」：默认口径由 `useAbnormalDeviation` 用**真正到货的竞价涨幅**
      //   （`aucBuilt.ready > 0`）自己判 —— 那比「20 日涨幅榜就绪」更贴近事实（§10）。
    });
  }

  // 只在「日期 / 票集合 / 数据刷新版本」变化时重取（§32：⛔ 不许跟着每一帧重算）。
  // ★ [DEV-BASIS] version 入键是必需的：收盘覆盖（16:00）后要靠它重算一次 ——
  //   否则面板会整晚停在早上那份竞价口径（用户明确要求「等到收盘，再覆盖下，再计算」）。
  watch(
    function () {
      // ★ [DEV-RULE 2026-11-25] D-2 触发源票名也要入键：它到货要补一次取数（否则三十四·b 判不出）
      return [String(currentDate.value || ''), deviationUniverse.value.join('|'),
        _abnTbLeaderName.value, version.value].join('#');
    },
    function () { _reloadDeviation(); },
    { immediate: true }
  );

  /** 面板行（市场前十 → 买点票；判不出的票仍出行、数值写「—」，§10 缺数据必须看得见） */
  const deviationRows = computed(function() {
    return _dev.rowsFor(deviationUniverse.value);
  });

  /**
   * 面板表头 / 说明（§21：文案全部在 Logic 层拼好，视图零计算）。
   * ⚠️ `visible=false` ⇒ 视图整块不渲染（⛔ 不挂一个空壳占位）。
   *
   * ★★ [DEV-BASIS 2026-11-24] 口径文案现在由 `abnormal-deviation.js#deviationBasisNote` 给
   *   （它会如实写「收盘腿还没入库 ⇒ 现在是上一交易日」这种事实），这里只补充 toggle 相关字段。
   */
  const deviationMeta = computed(function() {
    const m = _dev.meta.value || {};
    const rows = deviationRows.value;
    const okCount = rows.filter(function (r) { return r.ok; }).length;
    const isAuc = m.basis === 'auction';
    const basisText = m.basisText || (isAuc
      ? '9:25 竞价口径（今日个股用竞价涨幅、对应指数按「不动」计）'
      : '收盘口径（截至最近一个收盘日）');
    let warnText = '';
    const isTodayAsOf = !!m.asOf && m.asOf === _bjToday();
    if (m.loading && rows.length === 0) warnText = '偏离值读取中…';
    else if (m.error) warnText = '⚠️ ' + m.error + ' ⇒ 本次偏离值判不出（这不是「没有异动」，§10）';
    else if (isAuc && m.aucReady !== true) {
      // ★ [DEV-BASIS-DEFAULT] 默认口径就是竞价 ⇒ 早上 9:25 那几十秒「还没落库」必须说成
      //   「抓取中、到货自动出数」，⛔ 不许让用户以为算错了、也不许说成「没有异动」。
      warnText = (isTodayAsOf
        ? '⏳ 今日 9:25 竞价涨幅还在抓取中（约 09:25:32 落库）⇒ 这一屏暂时是「—」，到货自动出数（不是「没有异动」）。'
        : '⚠️ 这一天的 9:25 竞价涨幅没落库 ⇒ 竞价口径算不出（不是「没有异动」）。') +
        (m.closeReady ? '要看收盘口径就点上面的「收盘口径」。' : '');
    } else if (!isAuc && m.closeReady !== true && m.asOf) {
      warnText = '⚠️ 这一天的收盘腿还没入库 ⇒ 收盘口径算不出。' +
        (m.aucReady ? '再点一下「收盘口径」按钮可回到竞价口径。' : '');
    } else if (m.note) warnText = m.note;
    else if (rows.length > 0 && okCount === 0) warnText = '⚠️ 逐日腿 / 指数腿未就绪 ⇒ 偏离值一个都算不出';
    return {
      visible: rows.length > 0,
      asOf: m.asOf || '',
      basis: m.basis || 'close',
      basisText: basisText,
      // ★★ [DEV-BASIS-DEFAULT 2026-11-24 用户第二轮原话]
      //   「不用点竞价口径，默认是竞价口径，点开后才变成收盘口径。你应该把竞价口径 toggle
      //     变成收盘口径，我想看收盘口径时点开就可以看了。」
      //   ⇒ 按钮固定叫「收盘口径」，`closeView` = 正在看收盘（高亮）；默认（竞价口径）不高亮。
      //     视图只读这两个字段，⛔ 不自己判口径（§21）。
      auctionView: isAuc,
      closeView: !isAuc,
      canToggle: !!(m.aucReady || m.closeReady),
      toggleHint: isAuc
        ? '当前：竞价口径（默认 · 9:25 那一刻，用来判断「开盘前是否会触发」）｜点一下看收盘口径'
        : '当前：收盘口径（当日收盘后，复盘用）｜再点一下回到竞价口径（默认）',
      toggleNote: (m.aucReady && m.closeReady)
        ? '两个口径都已算出，可直接对比。'
        : (!m.aucReady && !m.closeReady
          ? '这一屏两个口径都还没算出（等 9:25 抓取 / 收盘腿入库）。'
          : (m.aucReady ? '竞价口径已算出；收盘腿还没入库。' : '收盘口径已算出；竞价涨幅没落库 ⇒ 竞价口径算不出。')),
      ready: typeof m.ready === 'number' ? m.ready : 0,
      total: typeof m.total === 'number' ? m.total : rows.length,
      loading: !!m.loading,
      title: '官方偏离值 · 离严重异常波动还有多远',
      subText: basisText + '｜口径 = 交易所《交易规则》「收盘价格涨跌幅偏离值累计值」' +
        '（已扣对应指数，板块映射见下方说明）｜10 日 ≥ +100% 或 30 日 ≥ +200% 即触发严重异常波动',
      // ★ [IDX-LABEL 2026-11-14] 「对应指数是什么」四行说明（用户「在提示板上面说明下」）。
      //   常量在 logic 层（DEV_INDEX_NOTE_LINES），这里只透传，⛔ 不在视图里手写映射（§6）。
      indexNoteLines: m.indexNoteLines || [],
      formulaLines: m.formulaLines || [],
      warnText: warnText
    };
  });

  /** 用户点「竞价口径」toggle：只切看哪一套，⛔ 不重新取数、⛔ 不改任何选股结论 */
  function toggleDeviationBasis() {
    _dev.toggleBasis();
  }

  // ════════════════════════════════════════════════════════════════════════════════════════
  // ★★ [BUY-SETTLE-2 2026-10-31 用户口径 · 第三版] 买点侧「结果确认」的两道闸门
  //
  // 用户第三次报障：「刷新后变成了一只，后面又跳转两只，最后又变成一只，还是没有彻底解决。」
  //
  // 🔴 前两版为什么没修好：都在做【输入侧白名单】枚举（第一版挡 1 项、第二版挡 8 项），
  //    而买点侧选股还吃 `collectDecisionTopics` 从**全局内存**里读的一大堆东西 ——
  //    当日正式名单索引 / `stock_topics` 题材库 / `auction_watchlist` 竞价行 /
  //    `market_metrics` 竞价量比（题材排名 = 平均量比！）/ 昨日龙头名册 / 竞昨高光继承集（灰行来源）/
  //    昨日卖标签继承集 / 竞价一字与停牌名单 / 20 日涨幅前五 ……
  //    每一项都是异步到货、每一项都可能改「选几只 / 选哪只 / 常规还是退潮替补」。
  //    ⇒ **枚举注定会漏**，用户每次都能看到换票。
  //
  // ✅ 第三版补两道（与原 ① 一起，共三道，⛔ 别再删掉任何一道）：
  //    ② 「20 日涨幅前五结论」到达（最慢的那一项，且能整段换板）—— 带 6s 宽限，⛔ 不永久挂起；
  //    ③ 【结果侧】选股指纹连续 BUY_QUIET_MS 不被推翻 —— 不枚举数据源，天然覆盖未来新增的输入。
  //    ⚠️ 三道闸门的 UI 表现是同一条占位横幅，文案由 `buyPendingText` 说明在等什么。
  // ════════════════════════════════════════════════════════════════════════════════════════

  // ★★ [BUY-PUBLISH 2026-10-31 · 第五版] 这里原来是「慢判据宽限期」（`GATE_GRACE_MS` 6s→12s +
  //   `_slowGateMissing` + `_gateGraceTimer`）：到点就把「20 日涨幅结论 / 题材库」强行当成就绪。
  //   🔴 那是跳变的直接成因（实测 10-30：宽限放行后 3s 内规则层就改判，票当场被收回），整块删除。
  //
  //   保留下来的只有 `markNetLoadWindow()` —— 它不带任何「放行」语义，只负责在网络侧起一个装载窗口，
  //   供 20s 软超时 / 30s 硬兜底判定「是不是真读不出来了」。兜底放行同样**立即定稿**，屏幕不会再变。
  /**
   * ★★ [TVRB-PLAN-SNAPSHOT 2026-11-11] 切到某一天 ⇒ 先问库里有没有【那天定稿的结论】。
   *
   * 🔴 为什么必须问在定稿之前：切日期会触发 `watch(currentDate)` 解冻，紧接着 `data` computed
   *    会用「当前库内数据」重算。11-10 取证：那天的 20 日结果表 81 行全是 16:30 写的 close 腿，
   *    `market_metrics` 的 11-10 行还在 11-11 09:25 被 worker 重写过 ⇒ 历史输入本身就漂移。
   *    如果没有这道读取，重算出的中间态会先定稿冻结 / 甚至写库，存档命中后又被覆盖。
   *
   * 红线：
   *   · 每一帧先置 `loading` ⇒ 第⑭项门控挂住，⛔ 不许在读取期间定稿 / 写库（§10）。
   *   · 异步回来必须复核日期（用户可能已经切走）⇒ 不拿 A 日结果顶 B 日（§10）。
   *   · hit ⇒ 解码 + 结构校验；损坏判 `corrupt`，⛔ 绝不当「没有存档」静默重算。
   *   · 读失败 / 表不存在 / 空表是三种不同状态，各自在说明区可见（`planSnapshotNotice`）。
   */
  function _loadPlanSnapshot(d) {
    const key = String(d || '').trim();
    if (!key) {
      planSnapshot.value = { date: '', status: 'empty' };
      return;
    }
    planSnapshot.value = { date: key, status: 'loading' };
    readPlanSnapshot(key).then(function(res) {
      if (_disposed) return;
      if (String(currentDate.value || '').trim() !== key) return;   // 竞态：已经切到别的日期
      const r = res || { status: 'error', reason: 'empty-result' };
      if (r.status === 'hit') {
        const dec = decodePlanSnapshot(r.row && r.row.plan);
        if (!dec.ok) {
          planSnapshot.value = { date: key, status: 'corrupt', reason: dec.reason };
          _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 存档损坏（' + dec.reason +
            '）⇒ 拒绝当结论显示，改按恒竞价口径重算并修复');
          return;
        }
        // ★★ [DIVERGE-FREEZE 2026-11-20 事故 · 用户报障「一直停留在总龙分歧判定计算中，标题却显示 3 只」]
        //   🔴 根因：定稿闸门只挡了 `plan.buyPending` / `buyDataGate.blocked`，**漏了 `divergePending`**
        //      ⇒ 买点侧「判定计算中」那一帧（占位 + 已经算出的 3 只票）被当成「稳定定稿」冻结并写进
        //      `tvrb_plan_snapshot`（11-20 实测：plan.divergePending=true / pickCount=3）
        //      ⇒ 之后每次打开/刷新/切日期都读回这同一份坏存档 ⇒ 占位永远解除不了（看门狗再跑也没用，
        //      屏幕读的是快照不是实时 plan）。标题那 3 只也是这份存档的 pickCount（summaryText 缺占位分支）。
        //   ✅ 读侧防御（§11 判断→保护→执行→验证，⛔ 不删任何行）：存档自带「占位标记」⇒ 它根本不是结论
        //      ⇒ 判 corrupt ⇒ `shouldPersistPlanSnapshot(repair-corrupt)` 允许重算并覆盖修订，
        //      库里那行会被一次干净定稿自然修好。判据在 `isSnapshotPlaceholderFrame`（纯函数 + 单测）。
        //   ⚠️ 只看 plan 自身的占位标记，⛔ 不猜 rules_sig / inputs_sig（那是「输入是否完整」，另一件事）。
        if (isSnapshotPlaceholderFrame(dec.plan)) {
          planSnapshot.value = { date: key, status: 'corrupt', reason: 'frozen-placeholder-frame' };
          _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 存档里冻结的是买点侧【占位帧】（pickCount=' +
            (dec.plan.pickCount || 0) + '，divergePending=' + !!dec.plan.divergePending +
            '，buyPending=' + !!dec.plan.buyPending + '）⇒ 它不是结论，判 corrupt，用当前完整输入重算并覆盖修复');
          return;
        }
        const row = r.row || {};
        const snap = {
          date: key,
          status: 'hit',
          plan: dec.plan,
          rulesSig: String(row.rules_sig || ''),
          selectionSig: String(row.selection_sig || ''),
          inputsSig: String(row.inputs_sig || ''),
          revision: Number(row.revision) || 1,
          settledAt: row.settled_at || '',
          createdAt: row.created_at || ''
        };
        // ★★ [REVISABLE] 规则指纹变了（用户增删改核心词同义词 / 规则版本升级）⇒ stale。
        //    ⚠️ 核心词没加载完时判 hit（首屏默认词表会误判），加载完由 currentRulesSig watch 补校验。
        // ★★ [SNAPSHOT-INPUTS] 规则没变时再比【输入完整度】：存档若是在 auc 腿缺失 / 补位池空
        //    时算出来的（旧行 inputs_sig='' 也算），判 stale ⇒ 数据补齐后自动重算覆盖，
        //    ⛔ 不再把残缺结论冻结成永久结论（11-11 用户「越改越乱」的根因）。
        const verdict = resolvePlanSnapshotFreshness(snap, {
          rulesSig: currentRulesSig.value,
          coreTopicsLoaded: isCoreTopicsCloudLoaded(),
          // ★★ [NEW-CYCLE-PENDING 2026-12-02] 存档里没有第四十条事实 ⇒ 是「输入缺失时算的」⇒ stale。
          requireNewCycle: true,
          // ★★ [AFTER-FIRST100 2026-12-03] 第四十一条事实同理（同一份四日计数）。
          requireAfterFirst100: true,
          // ★★ [NEW-CYCLE-CONTINUE 2026-12-03] 第四十二/四十三条的窗口阶段同理。
          requireNewCycleWindow: true,
          inputsSig: currentInputsSig.value,
          // 库里还没有 inputs_sig 列（已降级）⇒ ⛔ 不许把「缺字段」当过期，否则每次开页面都重算
          inputsSigSupported: isPlanSnapshotInputsSigSupported(),
          // ★★ [TDAY-FREEZE 2026-11-16 用户口径] 「收盘后也不能变」——
          //   当天（= 正在看的这一天就是今天）已定稿且输入完整 ⇒ 股票池/量比晚到等【输入】变化不改今天的票。
          //   历史日传 false ⇒ 复盘口径不变（用户 11-14：改了题材历史选票也要跟着改）。
          freezeSettledDay: key === _getLocalTodayStr(),
          // ★★ [TOPIC-EDIT-SYNC 2026-12-16 用户口径] 但【手动双击竞价量改题材】是用户主动纠错，
          //   今天也要允许按新题材重算一次（否则旧灰化 + 旧文案永远不更新）。
          freezeTopicLibraryDay: key === _getLocalTodayStr() && !_manualTopicEditToday()
          // ★ [RULES-BUMP-ALL 2026-11-14 用户口径] ⛔ 不再传 `allowRulesInvalidation`：
          //   用户明确要求「规则升级后历史日也要重算一遍」（原话「这个和规则没有关吧？你重算一遍」）
          //   ⇒ 历史日与今天走同一条判据。切日期不飘移由内容 hash 指纹 + revision 幂等保证。
        });
        // ★★ [TOPIC-EDIT-SYNC 2026-12-16] 兜底：旧存档行写着「题材【其它】」，但当前库已有真实题材
        //   （用户这次编辑发生在修复部署前，没有 manual 信号）⇒ 旧灰化/文案已过期，允许重算一次。
        let finalVerdict = verdict;
        if (finalVerdict === 'hit' && _planHasStaleOtherTopic(dec.plan) &&
            String(snap.rulesSig || '') !== String(currentRulesSig.value || '')) {
          finalVerdict = 'stale';
        }
        snap.status = (finalVerdict === 'stale') ? 'stale' : 'hit';
        planSnapshot.value = snap;
        if (snap.status === 'hit') {
          // 把定稿闩也占位：否则 buySelSig watch 会再发布一份【重算】结论盖在屏幕上。
          _buyPublished.value = { date: key, plan: dec.plan, fromSnapshot: true };
          _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 命中有效存档（第 ' + snap.revision +
            ' 版）⇒ 历史复盘恒定稿显示，本次会话不再重算');
        } else {
          _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 存档已过期（rules_sig ' + snap.rulesSig +
            ' → ' + currentRulesSig.value + '；inputs_sig ' + (snap.inputsSig || '(空)') +
            ' → ' + (currentInputsSig.value || '(暂无)') + '）⇒ 判 stale，用当前完整输入重算并修订存档');
        }
        return;
      }
      planSnapshot.value = { date: key, status: r.status, reason: r.reason || '' };
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 无可用存档（' + r.status +
        '）⇒ 按恒竞价口径重算，说明区已如实标注');
    }).catch(function(e) {
      if (_disposed) return;
      if (String(currentDate.value || '').trim() !== key) return;
      planSnapshot.value = { date: key, status: 'error', reason: String((e && e.message) || e) };
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 读取异常：' + String((e && e.message) || e));
    });
  }

  // ⚠️ `_recheckPlanSnapshotFreshness` / 规则指纹 watch 定义在 `_buyRelease` 之后：
  //    它要清放行闩，⛔ 别挪回这里造成 TDZ（见下方 [REVISABLE] 段）。

  /**
   * ★★ [TVRB-PLAN-SNAPSHOT 2026-11-11 / REVISABLE 同日修订] 定稿 ⇒ 把【任何日期】的 plan 存起来。
   *
   * 🔴 上一版「只写今天 / 只写一次」已作废（用户：「历史日期既然能计算出来也要存起来」）。
   *    现在【任何日期】算出干净定稿都入库；规则指纹变了就重算并**覆盖修订**。
   *
   * 🔴 仍然保留的准入（把不完整结论固化成存档比没有存档更糟）：
   *   ① 输入未齐 / 分歧占位 / 数据闸门拦下的降级结论不写；
   *      ★ [HARD-STALL-PERSIST 2026-11-26] 「网络硬兜底」**不再**算降级 —— 理由见下面函数体首段。
   *   ② 读档失败 / 表不存在 ⇒ **绝不覆盖**（§10 / §11 不知道库里原来有没有好存档）；
   *   ③ 规则指纹未就绪（核心词没加载完）不写，避免存入空指纹导致下次必判 stale；
   *   ④ 编码失败 / 超过体积上限不写，且必须留痕（§10 禁止静默）；
   *   ⑤ 结论与规则都没变 ⇒ 幂等跳过；但 stale 时**必须写一次**更新 rules_sig，
   *      哪怕选票一模一样，否则下次又判 stale ⇒ 无限重算。
   *   判据收口在 `shouldPersistPlanSnapshot`（纯函数 + 单测），⛔ 别在这里堆行内 if。
   * ⚠️ 写失败不抛、不影响看板：这次展示不该因为存不上而失败。
   */
  function _persistPlanSnapshot(d, plan) {
    const key = String(d || '').trim();
    if (!key || !plan) return;
    // ★★ [NEW-CYCLE-PENDING 2026-12-02 用户报障] 第四十条事实缺失（ok !== true）的结论**不入库**：
    //   它不是「今天不是节点日」，而是「还没读到三日计数」。冻进存档会让下次打开直接命中，
    //   数据补齐也永远不重算（11-30 的现场就是这样被冻住的）。⇒ 只展示、不落库，下次重算。
    if (!plan.newCycle || plan.newCycle.ok !== true) {
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 第四十条事实未就绪（ok!==true）⇒ 本次不入库，等计数到货后重算');
      return;
    }
    // ★★ [AFTER-FIRST100 2026-12-03] 第四十一条的计数同样异步：判不出就只展示、不落库，
    //   否则「首日破百次日」的空仓结论永远判不出来，旧结论却已被冻结。
    if (!plan.afterFirst100 || plan.afterFirst100.ok !== true) {
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 第四十一条事实未就绪（ok!==true）⇒ 本次不入库，等计数到货后重算');
      return;
    }
    // ★★ [NEW-CYCLE-CONTINUE 2026-12-03] 第四十二/四十三条的窗口阶段同样依赖异步计数：
    //   今天计数未到 ⇒ ok:false ⇒ 只展示、不落库（否则「延续 / 恢复」结论会被冻死）。
    if (!plan.newCycleWindow || plan.newCycleWindow.ok !== true) {
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 新周期窗口未就绪（ok!==true）⇒ 本次不入库，等计数到货后重算');
      return;
    }
    // ★★ [NEXT-DAY-BUY-4 2026-11-28] 这里【不再】因为「上一日 nextDayBuy 还在读」而拒绝存档：
    //   承接块已改为展示层补算，规则层不再依赖跨日输入 ⇒ 这一帧的 plan 就是完整结论，
    //   该冻结就冻结（否则每次切日期都要重算 ⇒ 用户实测「加载比之前慢很多」）。
    //   历史教训（八修那一版）：用异步输入当存档闸门 ⇒ 存档永远冻不上 ⇒ 天天全量重算。
    // ① 降级结论不入库（与日期无关，今天 / 历史日一视同仁）
    //
    // ★★ [HARD-STALL-PERSIST 2026-11-26 用户报障「11-23 当天没见这只票，现在又冒出来了」]
    //   这里原本第一行是一条「硬兜底就算降级、直接 return」的守卫 —— **本轮删除**，理由如下。
    //
    //   🔴 事故链（11-23，页面 `[TVRB-*]` 日志原文，不是推测）：
    //     · 02:21:47 `[TVRB-BUY-SETTLE] 2026-11-23 选股输入已齐 ⇒ 买点侧放行`
    //                ⇒ 规则层判九项输入**全齐**（`plan.buyPending === false`），结论是完整的；
    //     · 02:22:06 `netHardStalled` 到点（装载窗口 02:21:21 + `NET_HARD_MS` 45s）；
    //     · 02:22:08 `[TVRB-BUY-PUBLISH] 2026-11-23 选股结论【定稿】（上游硬兜底，结论可能不完整，已标注）`
    //                ⇒ 被本函数第一行整份丢弃，**一次重算的机会都没留下**；
    //     · 02:24 起轮询 160s，库里一直是 `v28:79cb50e9 rev=2`（远早于 v34）
    //                ⇒ 页面自己显示新文案，别人打开那天读到的还是旧存档。
    //   ⇒ 后果是**整类**的：只要尾部请求拖过 45s（慢网 / 冷启动 / 历史日请求本来就多 / 走代理），
    //     那一天的定稿就永远不入库。而 `_buyPublished` 已把这一天闩死（同一天不再定稿），
    //     所以连「等网络静默后再补写一次」都没有 —— 彻底没机会。
    //     用户体感正是：「口径没对上、非常乱、当天没见、现在又冒出来」。
    //
    //   ✅ 口径纠正：`netHardStalled` ≠「结论残缺」。它只表示「窗口到期仍有请求在途，我们不等了」
    //     （`net-activity.js` 硬兜底计时器是无条件置 true 的）。
    //     结论残不残缺，权威判据只有下面三条，全部来自规则层的实际产出：
    //       · `plan.buyPending`          —— 买点侧输入没齐（`resolveBuySettle` 判的）；
    //       · `plan.divergePending`      —— 总龙分歧判定未落地（占位帧，与读侧判据同源）；
    //       · `plan.buyDataGate.blocked` —— 数据缺失闸门「今天不能选股」。
    //     ⚠️ 硬兜底能穿透定稿门控（`&& !netHardStalled.value`）⇒ 真降级时 `buyPending` 仍为 true
    //       ⇒ 下面第一条照样拦住。所以删掉硬兜底判断**不会**把残缺结论写进库（单测已钉死）。
    //   ⚠️ `_buyPublished.degraded` 原样保留：UI 仍要如实提示「读取超时」，只是它不再影响落库。
    // §10 禁止静默：三条准入拦下都要留痕 —— 这次排查绕远路，正是因为库里看不出「为什么没写」。
    if (plan.buyPending) {
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 买点侧输入未齐（buyPending）⇒ 本次不存档');
      return;
    }
    // ★ [OFF-BOARD-VIEW 2026-12-13] 这里原来有一条「看板行未盖全 ⇒ 不入库」的守卫，本轮删除：
    //   计划已经不含「看板行」判据（过滤搬到展示派生），存档就是纯规则结论 ⇒ 不存在「筛了一半」的存档。
    //   ⛔ 将来若有人把过滤塞回计划层，这条守卫必须一起加回来（否则会再冻结一份残缺结论）。
    // ★ [DIVERGE-FREEZE 2026-11-20 写读对称补齐] 读侧把 `divergePending` 判 corrupt，
    //   写侧原来没挡它（只靠读侧兜底）。现在两侧同源：占位帧根本不入库。
    if (plan.divergePending) {
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 买点侧仍是分歧占位帧（divergePending）⇒ 本次不存档');
      return;
    }
    if (plan.buyDataGate && plan.buyDataGate.blocked) {
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 数据闸门已拦（buyDataGate.blocked）⇒ 本次不存档');
      return;
    }
    const snap = planSnapshot.value;
    if (!snap || snap.date !== key) return;      // 状态不属于这天 ⇒ 不写（§10）
    const rulesSig = String(currentRulesSig.value || '').trim();
    if (!rulesSig) {                             // ③ 核心词没加载完
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 规则指纹未就绪 ⇒ 本次不存档（等核心词加载完的那次定稿）');
      return;
    }
    const nextSelectionSig = String(buySelSig.value || '');
    // ②④⑤ 读失败不覆盖 / 幂等 / stale 强制写一次 —— 唯一判据在 Logic 层
    const decision = shouldPersistPlanSnapshot({
      status: snap.status,
      selectionSig: snap.selectionSig,
      nextSelectionSig: nextSelectionSig
    });
    if (!decision.write) {
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 跳过写库（' + decision.reason + '）');
      return;
    }
    const enc = encodePlanSnapshot(plan);
    if (!enc.ok) {
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 定稿编码失败（' + enc.reason + '）⇒ 本次不存档');
      return;
    }
    if (enc.bytes > PLAN_SNAPSHOT_MAX_BYTES) {
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 定稿体积 ' + enc.bytes + ' 超过上限 ⇒ 本次不存档');
      return;
    }
    const isRevision = (snap.status === 'stale' || snap.status === 'corrupt');
    const revision = isRevision ? (Number(snap.revision) || 1) + 1 : 1;
    const inputsSig = String(currentInputsSig.value || '').trim();
    writePlanSnapshot(key, enc.plain, {
      rulesSig: rulesSig,
      selectionSig: nextSelectionSig,
      inputsSig: inputsSig,
      revision: revision
    }).then(function(ok) {
      if (_disposed || !ok) return;
      if (String(currentDate.value || '').trim() !== key) return;
      // 内容与刚定稿的 plan 是同一份（§6）；这里把状态收敛成 hit 并带上新指纹，
      // 说明区随即显示「已存档 / 第 N 版」，displayPlan 读到的仍是屏幕上那一份结论。
      // ★ [SELL-LIVE 2026-11-12] 必须存**入参 plan**（= 刚落库的那一份），⛔ 不要存 `displayPlan`：
      //   后者已经叠了实时卖点段与实时分笔，把它塞回内存存档会让「库里那份」和「内存那份」分叉，
      //   而且下一帧 `_frozenWithLive` 会在叠加结果上再叠一次（重复劳动 + 体积虚高）。
      planSnapshot.value = {
        date: key, status: 'hit', plan: plan,
        rulesSig: rulesSig, selectionSig: nextSelectionSig, inputsSig: inputsSig,
        revision: revision,
        settledAt: new Date().toISOString(), justWritten: true
      };
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 定稿结论已' + (isRevision ? '修订（第 ' + revision + ' 版）' : '存档') +
        '（' + enc.bytes + ' 字节，9:25 竞价口径，rules_sig=' + rulesSig +
        '，inputs_sig=' + (inputsSig || '(暂无)') + '）');
    }).catch(function(e) {
      _dbgLog('[TVRB-SNAPSHOT] ' + key + ' 写入异常：' + String((e && e.message) || e));
    });
  }

  watch(currentDate, function(dateVal) {
    const d = String(dateVal || '').trim();
    // ★★ [TVRB-PLAN-SNAPSHOT 2026-11-11] 换日第一件事：问这一天的定稿存档（读取中 ⇒ 第⑭项挂住）
    _loadPlanSnapshot(d);
    // ★★ [SELL-AUTO 2026-11-12] 同时问【前一交易日】的定稿存档 ⇒ 取出它的买点侧名单，
    //   供今日卖点侧自动继承（用户不用再逐只补打「买入」标签）。
    //   ⚠️ 与 `_loadPlanSnapshot` 同一个入口、同一套竞态复核（回来时核对 currentDate 没被切走）。
    _loadPrevBuyPlanNames(d);
    // ★★ [ROUNDABOUT 2026-11-30 定稿铁律] 第三十九条：**定稿前并行**读「当天 + 前两个交易日」的竞价口径偏离事实。
    //   门控第 ⑲ 项等它一次（上限 8s）；⛔ 绝不允许定稿后再改板（用户：第一次出结果就是最终答案）。
    roundaboutTried.value = '';
    _loadRoundaboutFact(d);
    // ★★ [BUY-PUBLISH 2026-10-31 · 第五版] 换日 ⇒ **解冻**：新的一天要重新等数据、重新定稿。
    //   ⛔ 这里是唯一的自动解冻口（另一个是用户手动 `refresh()`）；两者都不在时，屏幕永不变。
    const _pub = _buyPublished.value;
    if (_pub && _pub.date !== d) {
      _buyPublished.value = null;
      _dbgLog('[TVRB-BUY-PUBLISH] 切到 ' + (d || '(空日期)') + ' ⇒ 解除 ' + _pub.date + ' 的定稿，重新等数据');
    }
    // ★★ [NET-QUIET] 换日 / 首次进入 ⇒ 开一个新的「装载窗口」：
    //   窗口内只要还有请求在途，买点侧就不放行（仍有在途超时 ⇒ 判上游挂住 ⇒ 放行 + 显示警示）。
    //   ⛔ 不要放在 version（数据刷新）上：轮询/刷新会让窗口永远重开，等于永久挂起。
    if (d) markNetLoadWindow();
  }, { immediate: true });

  /**
   * 买点侧选股结果指纹（只含用户**能看见的选股结论**：票名 + 六个独立买点块 + 档位 + 灰化题材）。
   * ⛔ 不含涨幅 / 量比 / 封单额 / 名次变化 / 分笔 —— 高频抖动会把稳定期计时器永远重置（§35）。
   */
  const buySelSig = computed(function() {
    const r = data.value;
    if (!r || !r.ready) return '';
    return buildBuySelectionSig(r.plan, eachDecisionRow);
  });

  const _buyQuiesce = createBuyQuiesce({ quietMs: BUY_QUIET_MS });
  /**
   * ★★ [NET-QUIET 2026-10-31 · 第四版] 已经【正式放行】的那一份选股指纹（闩）。
   *
   * 为什么必须有它：`netIdle` 是会被打回的 —— 下一波请求（轮询 / 补拉 / 分笔之外的行情刷新）
   * 一在途就立刻变 false。若门控直接读 `netIdle`，那么**每次轮询起跑都会把买点侧重新挂回占位**，
   * 屏幕上就是一闪一闪的「结果确认中」，比换票更糟（用户会以为页面坏了）。
   * ⇒ 把「放行」按**指纹**记住：同一份指纹放行后不因网络抖动收回；
   *   指纹一变（= 上游真的改写了结论）闩自动失效，重新走「在途 + 稳定期」两道闸门。
   */
  const _buyRelease = ref('');

  // ★★ [ROUNDABOUT 2026-11-30 定稿铁律] 这里**不再有任何**「定稿后再补 / 再解冻」的 watch。
  //   用户原话：「第一次出结果就是最终答案，定稿后盘中不许再变」——
  //   本条事实已在切日期时并行读、并由定稿门控第 ⑲ 项在定稿前等过一次（上限 8s）；
  //   超时 / 失败都算读过，之后⛔ 不许补算、⛔ 不许改板（宁可本次判不出，也不能让用户按 A 下单却看到 B）。

  /**
   * ★★ [REVISABLE 2026-11-11] 规则输入变化 ⇒ 重新校验当前这一天的存档。
   *
   * 用户口径：「核心词的同义词更变……选票结果有更换，这是很合理的……
   *   这是我本身纠错行为」⇒ 改完同义词，历史日期的结论必须按新规则重算并修订存档。
   *
   * ⚠️ 纯内存比较，**0 网络请求**（§32）：存档的 rules_sig 已在 `planSnapshot` 里，
   *    不需要重读 Supabase。只有判 stale 才解冻重算。
   * ⚠️ `_buyRelease` 放行闩必须一起清：结论指纹没变时 key 相同，闩不清就不会重新定稿
   *    ⇒ 新 rules_sig 永远写不进去 ⇒ 每次进来都判 stale（无限重算）。
   * ⚠️ 本函数与下面的 watch 必须放在 `_buyRelease` 定义之后（⛔ 否则 TDZ）。
   */
  function _recheckPlanSnapshotFreshness(reason) {
    const s = planSnapshot.value;
    const d = String(currentDate.value || '').trim();
    if (!s || !d || s.date !== d) return;
    if (s.status !== 'hit' && s.status !== 'stale') return;
    const verdict = resolvePlanSnapshotFreshness(s, {
      rulesSig: currentRulesSig.value,
      // ★★ [NEW-CYCLE-PENDING 2026-12-02] 同 `_loadPlanSnapshot`：缺第四十条事实 ⇒ stale。
      requireNewCycle: true,
      // ★★ [AFTER-FIRST100 2026-12-03] 同 `_loadPlanSnapshot`：缺第四十一条事实 ⇒ stale。
      requireAfterFirst100: true,
      // ★★ [NEW-CYCLE-CONTINUE 2026-12-03] 同 `_loadPlanSnapshot`：缺窗口阶段 ⇒ stale。
      requireNewCycleWindow: true,
      coreTopicsLoaded: isCoreTopicsCloudLoaded(),
      inputsSig: currentInputsSig.value,
      // 库里还没有 inputs_sig 列（已降级）⇒ ⛔ 不许把「缺字段」当过期，否则每次开页面都重算
      inputsSigSupported: isPlanSnapshotInputsSigSupported(),
      // ★★ [TDAY-FREEZE 2026-11-16] 同 `_loadPlanSnapshot`：股票池/量比晚到等【输入】变化
      //   不改今天的结论；但手动双击竞价量纠错（TOPIC-EDIT-SYNC 2026-12-16）例外。
      freezeSettledDay: d === _getLocalTodayStr(),
      freezeTopicLibraryDay: d === _getLocalTodayStr() && !_manualTopicEditToday()
      // ★ [RULES-BUMP-ALL 2026-11-14] 同上：历史日也按新规则重算（该选项已删除）
    });
    // ★★ [TOPIC-EDIT-SYNC 2026-12-16] 旧存档里的「题材【其它】」现在有真实题材 ⇒ 允许重算一次。
    let finalVerdict = verdict;
    if (finalVerdict !== 'stale' && _planHasStaleOtherTopic(s.plan) &&
        String(s.rulesSig || '') !== String(currentRulesSig.value || '')) {
      finalVerdict = 'stale';
    }
    if (finalVerdict !== 'stale' || s.status === 'stale') return;
    planSnapshot.value = Object.assign({}, s, { status: 'stale', reason: reason || 'rules-changed' });
    _buyPublished.value = null;   // 解冻：让 data.plan 按新核心词 / 新输入重算
    _buyRelease.value = '';       // 放行闩也清掉，保证重新定稿并写入新指纹
    _dbgLog('[TVRB-SNAPSHOT] ' + d + ' 存档过期（' + (reason || 'rules-changed') +
      '）⇒ 判 stale，用当前完整输入重算并修订本日存档');
  }

  // 核心词云端加载完成 / 用户增删改同义词 ⇒ 指纹变化 ⇒ 校验并按需修订当天（含历史日）存档。
  // ⚠️ 没有 immediate：首屏由 `_loadPlanSnapshot` 自己判，避免 setup 期间重复触发。
  watch(currentRulesSig, function(sig) {
    if (!sig) return;             // 核心词还没加载完 ⇒ 绝不判过期（§10）
    _recheckPlanSnapshotFreshness('core-topics-changed');
  });

  // ★★ [SNAPSHOT-INPUTS 2026-11-11] 输入完整度从「残缺」变「完整」⇒ 复核存档。
  //   纯内存比较（0 新增请求）：只在指纹真的变了才跑一次，判据全在 Logic 层。
  //   典型场景：auc 腿缺失导致补位池空时定了稿，之后云端把腿补齐 ⇒ 这里自动重算覆盖。
  watch(currentInputsSig, function(sig) {
    if (!sig) return;             // 输入还判不出 ⇒ 不拿它做决定（§10）
    _recheckPlanSnapshotFreshness('inputs-healed');
  });

  // ★★ [TOPIC-EDIT-SYNC 2026-12-16 用户口径] 当天看板行集到货后再校验一次：
  //   手动改题材时行集可能还没装完（尤其 20日/30日补位），此时 `_manualTopicEditToday()` 判不出
  //   ⇒ 不能提前重算，也不能永久漏掉；行集一就绪就补一次复核。
  watch(boardRowSet, function() {
    if (!_manualTopicEditToday()) return;
    _recheckPlanSnapshotFreshness('topic-edit-board-ready');
  });

  /**
   * 网络侧是否允许放行（**唯一一份判据**，买点门控与放行闩都调它，⛔ 别写两份）。
   *
   *  ① 网络静默（netIdle）⇒ 整批读完了 ⇒ 放；
   *  ② 还没静默但也没超时 ⇒ 等；
   *  ③ 超时了（20s）⇒ 只有「当日正式名单装载过」才放 —— 实测这一条决定 pickCount 是 1 还是 2；
   *  ④ 名单一直装不上（拉取失败）⇒ 45s 硬兜底放行（⛔ 不能让买点侧永久空着，那就是「打不开」）。
   *
   * ⚠️ `void netLastDoneAt.value` 不是摆设：名单装载完成时未必伴随 netIdle 变化
   *   （后面还排着 20 日涨幅的历史腿），必须挂一个「每条请求收尾」的依赖才会重算。
   */
  function _netGateOpen() {
    void netLastDoneAt.value;
    if (netIdle.value) return true;
    if (!netStalled.value) return false;
    if (!_isAuctionWatchlistIndexReady(currentDate.value) && !netHardStalled.value) return false;
    return true;
  }
  /**
   * 放行闩的键 = **日期 + 指纹**。
   * ⚠️ 必须带日期：不同日期的「空仓」指纹是一样的（`n|b|p0|x`），
   *   只按指纹闩的话，切到另一天会「瞬间就放行」—— 那一天的数据其实还在读。
   */
  function _buyReleaseKey() {
    const sig = buySelSig.value;
    if (!sig) return '';
    return String(currentDate.value || '') + '\u0000' + sig;
  }
  /**
   * 指纹里有没有「至少一只票名」。
   * `buildBuySelectionSig` 的格式是 `n<票名,票名>|b<块>|p<档位>|x<灰化题材>`
   * ⇒ 没有票名时就是 `n|b...`，第一个 `|` 落在下标 1。
   */
  function _buySigHasNames(sig) {
    const s = String(sig || '');
    const bar = s.indexOf('|');
    return bar > 1 && s.charAt(0) === 'n';
  }
  watch([buySelSig, netIdle, netStalled, netHardStalled, netLastDoneAt, _buyQuiesce.locked], function() {
    // ⓪ [BUY-PUBLISH 第五版] 这一日已经定稿 ⇒ 屏幕读快照，闩不必再动（⛔ 也绝不允许覆盖快照）
    const _pubNow = _buyPublished.value;
    if (_pubNow && currentDate.value && _pubNow.date === currentDate.value) return;
    const key = _buyReleaseKey();
    if (!key) return;
    if (_buyRelease.value === key) return;
    if (!_netGateOpen()) return;                          // 网络侧还不允许放行
    if (!_buyQuiesce.isStable(buySelSig.value)) return;   // 结果还没稳定
    // 半成品（档位已定、一只票都没有）不算定稿 —— 与 buyPending ⑥ 同一判据，⛔ 别只改一处
    const plan = data.value && data.value.plan;
    if (plan && plan.pickCount > 0 && !_buySigHasNames(buySelSig.value) && !netHardStalled.value) return;
    // ★★ [BUY-PUBLISH 2026-10-31 · 第五版] **已知输入没齐 ⇒ 不定稿**（这是「跳变」的真正源头）。
    //    `plan.buyPending` = `resolveBuySettle` 判「八项输入里有没落地的」。实测 10-30：
    //    `range20Settled`（20 日涨幅前五结论）在 +26s 才到，而此前规则层对「判不出」的处理是
    //    「沿用老规则照常列出」⇒ 那一刻出票必然是错的，而且**几秒后就会被自己推翻**。
    //    ✅ 齐了才定稿 ⇒ 定稿的那一份就是最终结论，屏幕永远不用再改。
    //    ⚠️ 硬兜底（30s）必须能穿透这一条：上游真的算不出来时，宁可给一份「带警示的定稿」，
    //      也不能让买点侧永久停在占位（那就是用户说的「打不开」）。
    if (plan && plan.buyPending && !netHardStalled.value) return;
    // ★★ [DIVERGE-FREEZE 2026-11-20 事故] 买点侧还在挂「总龙分歧判定计算中」占位 ⇒ **不是结论，不许定稿**。
    //   🔴 事故（用户原话）：「题材量比那里没有出结果，一直停留在这样提示中，总龙分歧判定计算中……，
    //      但是那个计数标题头却显示 3 只」。
    //      11-20 库内实证：`tvrb_plan_snapshot(2026-11-20)` 里 `plan.divergePending=true` / `pickCount=3`
    //      ⇒ 占位帧被冻成当天存档 ⇒ 之后每次打开都读回它 ⇒ 占位永远不解除、标题永远写 3 只。
    //   ✅ 与 `plan.buyPending` 完全同款的位置与语义：占位 = 「在等」，不是「结论」（§10 拿没数据当结论）。
    //   ⚠️ 硬兜底（`netHardStalled`）必须能穿透：上游真的算不出来时，宁可定稿一份带警示的结论，
    //      ⛔ 也不能让买点侧永久停在占位 —— 这正是「占位挂死」的来源。
    //   ⚠️ 与分歧判定自身的出口配套：判定落地（含 20s 看门狗落「判不出」终态）⇒ divergePending 消失
    //      ⇒ 下一帧照常定稿。⛔ 别在这里另起超时把占位强行摘掉（§35）。
    if (plan && plan.divergePending && !netHardStalled.value) return;
    // ★★ [NEW-CYCLE-PENDING 2026-12-02 用户报障「11-30 抱团 35 条照常、新周期两只不出现」]
    //   第四十条的三日计数（recent_multi_data 全表）还没读完 ⇒ 那一刻算出来的必然是
    //   「判不出 ⇒ 旧规则照常出票」⇒ 一旦定稿/存档就永久错。⇒ 与 buyPending / divergePending
    //   同一位置、同一语义：**输入没齐，不许定稿**。硬兜底（netHardStalled）可穿透。
    if (plan && plan.newCyclePending && !netHardStalled.value) return;
    // ★★ [NC-REACTIVE 2026-12-18] 第四十/四十一/四十二/四十三条依赖的计数事实没就绪（ok !== true）
    //   ⇒ 与 newCyclePending 同一语义：**不许放行**。
    //   否则屏幕冻结的是一份「判不出 ⇒ 旧规则」的结论，而 `_persistPlanSnapshot` 又会因
    //   `ok !== true` 整轮拒绝落库 ⇒ 9:26 看到的结论没有存档；之后重新进入页面（例如导入题材后
    //   回来）没有存档可命中，就会用新题材库重算并首次落库 ⇒ 用户看到「选股结果变了」。
    //   硬兜底（netHardStalled）仍可穿透，避免上游真的算不出来时永久停在占位。
    if (plan && !netHardStalled.value && (
      !plan.newCycle || plan.newCycle.ok !== true ||
      !plan.afterFirst100 || plan.afterFirst100.ok !== true ||
      !plan.newCycleWindow || plan.newCycleWindow.ok !== true
    )) return;
    _buyRelease.value = key;
    // ★★★ [BUY-PUBLISH 2026-10-31 · 第五版] **放行 = 定稿**：把这一刻的 plan 冻结成屏幕的唯一来源。
    //   ⛔ 同一天只发布一次 —— 之后再怎么放行、指纹再怎么变都不覆盖（覆盖就等于「又变了」）。
    //   解冻只有两条路：切日期（`currentDate` watch）或用户手动 `refresh()`。
    const _pd = currentDate.value;
    if (_pd && plan) {
      _buyPublished.value = { date: _pd, plan: plan, degraded: !!netHardStalled.value };
      // ★★ [TVRB-PLAN-SNAPSHOT / REVISABLE] 定稿即按日落库：**任何日期都存**，降级结论不写；
      //   规则指纹变了会重算并修订存档。历史复盘读存档，不再用会漂移的行情重算。
      _persistPlanSnapshot(_pd, plan);
      _dbgLog('[TVRB-BUY-PUBLISH] ' + _pd + ' 选股结论【定稿】—— 屏幕从此只读这份快照，' +
        '不再随数据到货变化' + (netHardStalled.value ? '（上游硬兜底，结论可能不完整，已标注）' : '') +
        '｜' + String(key.split('\u0000')[1] || '').slice(0, 70));
    }
    _dbgLog('[TVRB-BUY-SETTLE] ' + currentDate.value + ' 选股结果定稿 ⇒ 放行（放行时在途 ' +
      netInflight.value + (netHardStalled.value ? '，硬兜底' : (netStalled.value ? '，名单已就绪' : '')) + '）');
  });
  // ★★ [PERSIST-RETRY 2026-12-18] 屏幕已定稿但存档还没写成（例如定稿那一刻存档状态仍是 loading /
  //   empty 尚未落定，或某条事实刚翻 true）⇒ 条件一满足立刻补写一次。
  //   目的：杜绝「屏幕上有结论、库里没存档」—— 否则重新进入页面读不到存档就会重算，结果可能变票。
  //   ⛔ 只补写【已经定稿的那一份 `_buyPublished.plan`】，不重算、不改屏。
  watch(function() {
    const p = data.value && data.value.plan;
    const s = planSnapshot.value;
    if (!p || !s || s.date !== currentDate.value) return '';
    return [
      s.status,
      !!(p.newCycle && p.newCycle.ok),
      !!(p.afterFirst100 && p.afterFirst100.ok),
      !!(p.newCycleWindow && p.newCycleWindow.ok),
      p.buyPending ? 1 : 0,
      p.divergePending ? 1 : 0,
      p.buyDataGate && p.buyDataGate.blocked ? 1 : 0
    ].join('|');
  }, function(sig) {
    const pub = _buyPublished.value;
    if (!pub || !pub.date || pub.date !== currentDate.value) return;
    const snap = planSnapshot.value;
    if (snap && snap.date === pub.date && snap.status === 'hit') return;
    if (!sig) return;
    const parts = sig.split('|');
    if (parts[1] !== 'true' || parts[2] !== 'true' || parts[3] !== 'true') return;
    if (parts[4] === '1' || parts[5] === '1' || parts[6] === '1') return;
    _persistPlanSnapshot(pub.date, pub.plan);
  });
  watch(buySelSig, function(sig) {
    const wasLocked = _buyQuiesce.locked.value;
    _buyQuiesce.note(sig);
    // 只在「已经稳定过、结果又被推翻」时留痕 —— 这是最值得警惕的一类现场。
    // ★ [BUY-PUBLISH 第五版] 注意「已定稿」与「未定稿」的行为差异（⛔ 别按旧文案理解）：
    //   · 未定稿 ⇒ 立刻挂回占位，等新的稳定版（旧票还没上过屏，收回无感）；
    //   · 已定稿 ⇒ **屏幕不动**（读的是冻结快照），这条日志只是记录「上游后来又改了」——
    //     用户看到的仍然是定稿那一份，直到他切日期或点刷新。
    if (wasLocked && wasLocked !== sig) {
      const _pubD = _buyPublished.value;
      const _frozen = !!(_pubD && _pubD.date === currentDate.value);
      _dbgLog('[TVRB-BUY-SETTLE] ' + currentDate.value + ' 选股结果在' +
        (_frozen ? '定稿后又被上游改动（屏幕保持定稿不变，刷新才重算）' : '显示后又变了 ⇒ 立刻挂回占位，等新的稳定版（旧票已不可信）'));
    }
  }, { immediate: true });
  onUnmounted(function() {
    _disposed = true;
    _buyQuiesce.dispose();
    // [BUY-PUBLISH 第五版] 定稿快照随组件销毁释放（⛔ 不再有宽限计时器要清）
    _buyPublished.value = null;
    planSnapshot.value = null;
  });

  /**
   * ★ [EBB-R8 2026-10-14] 落库：把【今天】算出的退潮判定写进 tvrb_ebb_days（幂等 upsert）。
   *
   * ⛔ 为什么必须放 watch（不能放 data computed）：computed 必须无副作用（§4 红线）。
   * ⛔ 为什么只写【今天】：suspend.js 的判定只对今天可信（历史日恒 false，见它的红线）——
   *    把历史日写进去 = 用「今天没停牌」冒充「那天没停牌」，明天读回来会直接判错首日。
   * ⚠️ 键用「日期 + 判定内容」而不是对象引用：plan 每次重算都换引用（§19/§20）。
   */
  const ebbDayRowKey = computed(function() {
    const p = data.value && data.value.plan;
    const r = p && p.ebbDayRow;
    if (!r || !r.date) return '';
    return [r.date, r.leaderStock, r.ebb ? 1 : 0, r.suspended ? 1 : 0,
      r.shareFail ? 1 : 0, r.buySecond, r.buySecondPct === null ? '' : r.buySecondPct].join('|');
  });
  watch(ebbDayRowKey, function() {
    const p = data.value && data.value.plan;
    const r = p && p.ebbDayRow;
    if (!r || !r.date) return;
    if (r.date !== _getLocalTodayStr()) return;   // 只落今天的判定（见上）
    upsertEbbDay(r).catch(function(e) {
      console.warn('[TVRB] 退潮判定落库失败（不影响看板）:', e && e.message);
    });
  });

  const ready = computed(() => !!data.value.ready);
  const reasonText = computed(() => (data.value.ready ? '' : (data.value.reason || DATA_INCOMPLETE_TEXT)));
  const blocks = computed(() => (displayPlan.value ? displayPlan.value.blocks : []));
  // ★ [OFF-BOARD-VIEW 2026-12-13] 卖点侧读【未过滤】的规则结论（买点侧的看板外剔除与卖点无关）
  const sellGroups = computed(() => (displayPlanRaw.value ? (displayPlanRaw.value.sell || []) : []));

  /**
   * ★★ [SELL-EMPTY-GUARD 2026-11-12] 卖点段【空态该说什么】（§21 文案在 Logic，模板零判断）。
   *
   * 🔴 报障背景：用户「长按买入 → 切到今天卖点列表，连卖点的票都没有」，而旧空态文案写的是
   *   「昨日没有打「买」标签的股票，无需卖出」—— 在新口径（昨日买点侧自动继承）下这句话**已经是错的**，
   *   而且它把「标签库没读回来」也写成了「没有票」，正好掩盖了故障（§10 最坏的那种）。
   * ⇒ 三态分开：
   *   · 标签库未读回 ⇒ 明确说「可能缺票、刷新重试」；
   *   · 昨日存档也未知 ⇒ 说「卖点侧未知」，⛔ 不说「无需卖出」；
   *   · 两者都已知且 0 只 ⇒ 才是真的「今天没有要卖的票」。
   */
  const sellEmptyText = computed(function() {
    const st = (displayPlanRaw.value && displayPlanRaw.value.sellMemberStats) || null;
    if (st && st.tagsKnown === false) {
      return '⚠️ 标签库没读回来（昨日「买入 / 持有」标签可能没进来），卖点侧可能缺票 —— 请刷新页面重试';
    }
    if (st && !st.planKnown) {
      return '⚠️ 昨日的选股存档读不到，卖点侧本次【未知】（不是「没有票」）—— 请刷新页面重试';
    }
    return '昨日买点侧与「买入 / 持有」标签都没有可卖的票 ⇒ 今日无需卖出';
  });

  // ★★ [TVRB-PLAN-SNAPSHOT 2026-11-11] 存档状态警示拼在说明区最前面。
  //   ⛔ 不写进 plan.notes：存档里的 notes 是「定稿那一刻」的原始内容，改了就不是原存档（§6）。
  const notes = computed(function() {
    const base = (displayPlan.value && displayPlan.value.notes) || [];
    const extra = planSnapshotNotice.value;
    return extra.length ? extra.concat(base) : base;
  });
  const excludedTopics = computed(() => (displayPlanRaw.value ? displayPlanRaw.value.excludedTopics : []));
  const pickCount = computed(() => (displayPlan.value ? displayPlan.value.pickCount : 0));
  /**
   * ★ [CASH-ALERT 2026-10-13 用户口径] 空仓提醒 —— 判据全在 Logic 层（buildCashAlert），
   *   本处只把它透给模板（§21：模板零计算；§34：UI 不判业务）。
   *   ⛔ 未就绪时是「不提示」（见 _empty）：绝不能因为「数据没算出来」就喊空仓。
   */
  const cashAlert = computed(function() {
    const a = displayPlan.value && displayPlan.value.cashAlert;
    return a || TVRB_CASH_ALERT_NONE;
  });
  /**
   * ★★ [ABNORMAL-ALL 2026-11-13 用户口径] 「要买点侧全部灰色」的【唯一开关】。
   *   常规题材块 / 选股标题已由 cashAlert.show 驱动既有灰化；但新龙 / 补涨 / 退潮替补 /
   *   分歧 / 抱团 / 十日候补这六个独立容器渲染在 .tvrb-buy-list 之外（父级 filter 管不到），
   *   11-12 的东方海洋 / 大东方正是挂在 newDragon 里 ⇒ 必须由这个开关单独接管。
   *   ⛔ 判据只读 abnormal.show，⛔ 不看 cashAlert.show：退潮 / 量比低时那些独立块是
   *     「今天真要买的票」，必须保持不灰（§11 零行为变化）。
   */
  const abnormalGray = computed(function() {
    return isAbnormalAllGray(displayPlan.value);
  });
  /**
   * ★★ [ABN-TB 2026-11-17 用户口径] 第三十四条【延伸】「异动第三天 · 同题材不买」的【提示板】。
   *
   * 用户原话：「你添加下这个规则并在提示板上标明」。
   * ⇒ 与空仓标语【刻意分开】（§6 不造第二套结论，但这是另一条结论）：
   *   · 空仓标语（`cashAlert`）= 全场空仓语义，它的 `show` 会驱动买点侧【整段灰化】；
   *   · 本条只禁【同题材】⇒ 用独立的 `{ headline, detail }`，⛔ 绝不借用 cashAlert 的灰化通道，
   *     否则其它题材（今天真要买的票）会被一起灰掉。
   * ⚠️ 文案与判据全在 Logic 层（`abnormal-topic-ban.js#buildAbnormalTopicBanNotice`，§21）；
   *   本处只透传。判不出（unknown）时也有一块提示板 —— §10「判不出」必须让用户看见。
   * ⛔ 未就绪 / 不是第三天 ⇒ null（模板 v-if 不渲染），绝不显示一条空标语。
   */
  const abnormalTopicBanNotice = computed(function() {
    const a = displayPlan.value && displayPlan.value.abnormalTopicBanNotice;
    return (a && a.headline) ? a : null;
  });
  /**
   * ★ [EBB 2026-10-13 第五轮用户口径] 退潮首日 —— 判据全在 Logic 层（detectEbbDay），
   *   本处只把它透给模板（§21 模板零计算；§34 UI 不判业务）。
   *   ⛔ 未就绪 / 不是退潮日 ⇒ null（模板 v-if 不渲染），绝不会拿「没算出来」当「今天退潮」（§10）。
   */
  const ebb = computed(() => (displayPlanRaw.value && displayPlanRaw.value.ebb) || null);
  /**
   * ★ [EBB-R8 2026-10-14 用户口径] 退潮首日买点侧【唯一那只 · 市场龙二】的买点块（单只票）。
   *
   * 用户原话：「买点只有一个，那就是市场的龙二（不是同题材的）……把它入选到买点侧」。
   * ⚠️ 它【不在 blocks 里】：blocks 是那些要被整体灰化 + 标【退潮不买】的常规题材块；
   *   这一只要渲染在灰化容器【外面】才能一眼看见（见视图的 .tvrb-ebb-only-buy）。
   * ⛔ 不是退潮日 / 当日涨幅未就绪 ⇒ null（模板 v-if 不渲染），绝不退化成别的票（§10）。
   */
  const ebbBuy = computed(() => (displayPlan.value && displayPlan.value.ebbBuy) || null);
  /** [EBB-R20c 2026-10-20] 二次确认退潮 + 常规选出补涨题材 ⇒ 买点侧顶部的节点说明横幅
   *  （{ headline, detail }，文案全在 Logic 层 §21）；其它场景 null（v-if 不渲染）。
   *  ⛔ 不是退潮日 / 首次退潮 / 二次走兜底 ⇒ null，绝不退化成别的说明（§10）。 */
  const ebbNodeNote = computed(() => (displayPlan.value && displayPlan.value.ebbNodeNote) || null);
  /** [DIVERGE 2026-10-20] 总龙首次分歧日的分歧买点块（总龙一 + 跟随高标 ≤2 只）；其它场景 null。 */
  const divergeBuy = computed(() => (displayPlan.value && displayPlan.value.divergeBuy) || null);
  /**
   * ★★ [SWITCH 2026-10-22 用户口径] 第二十八条切换日：
   *   switchDay = { ebbDate, topic, leaderName, since }（今天是不是二次确认退潮后的第 2 个交易日）；
   *   newDragon = 那一行【新龙】的买点块（单只票）。
   * ⚠️ 与 ebbBuy / divergeBuy 同一约定：它【不在 blocks 里】，视图要渲染在灰化容器【之外】
   *   （今天真要买的票不能被父级 grayscale 吞掉）。不是切换日 / 选不出新龙 ⇒ null（v-if 不渲染）。
   */
  const switchDay = computed(() => (displayPlanRaw.value && displayPlanRaw.value.switchDay) || null);
  const newDragon = computed(() => (displayPlan.value && displayPlan.value.newDragon) || null);
  /**
   * ★★ [NEXT-DAY-BUY 2026-11-27 用户口径 · 规则手册八修] 第二十八条【次日承接】买点块
   * （= 昨天切换日选出的新龙，今天才买）。
   * ⚠️ 与 ebbBuy / newDragon 同一约定：它【不在 blocks 里】，视图要渲染在灰化容器【之外】，
   *   而且是【今天真要买】的那几只 —— 被 grayscale 吞掉就等于买点消失。
   *   没有上一日名单（读不到 / 那天没有）⇒ null ⇒ 视图 v-if 不渲染（§10 不拿空壳冒充结论）。
   */
  const nextDayCarry = computed(function() {
    const p = displayPlan.value;
    if (!p) return null;
    // ★★ [NEW-CYCLE 2026-12-02 用户口径] 第四十条命中日【所有旧通道让路】—— 承接块也算旧通道，
    //   今天只买新周期那 2 只（唯一保留第三十七条续命）。⛔ 不能让它绕过规则层出现在屏幕上。
    if (p.newCycle && p.newCycle.hit) return null;
    // ① 规则层算出来的（新鲜重算 / 存档里已经带着）优先 —— 那一条连 buyNames / 计数都算好了
    if (p.nextDayCarry) return p.nextDayCarry;
    // ② 冻结存档里没有 ⇒ 展示层补算。
    //   ★★ [NEXT-DAY-BUY-3 2026-11-28 用户报障·11-20] 「华东重机还是没有变化啊，也没有打上标签，
    //      原版也没有见分块」。根因：11-20 的定稿是在「上一日（11-19）存档还没读完」那一帧冻住的，
    //      那份 plan 里 `nextDayCarry = null`；而存档已判新鲜 ⇒ 规则层不会再算 ⇒ 承接块永远不出现。
    //   ⇒ 承接块的来源本来就不是「今天算出来的结论」，而是【上一交易日存档的跨日输入】，
    //      所以展示层完全可以从 `prevNextDayBuy` 独立补出来（§4 ViewModel，不产生第二个真相：
    //      名单仍唯一来自 11-19 存档的 `newDragon.nextDayBuy`）。
    //   ⚠️ 这张补算块【不进】 buyNames / 选股计数（那些只能用规则层那一份，⛔ 别在这里假装算过）。
    const v = prevNextDayBuyForDay.value;
    if (!v) return null;
    if (p.buyDataGate && p.buyDataGate.blocked) return null;   // 数据缺失日：买点侧整体空仓
    if (p.abnormal && p.abnormal.show) return null;            // 异动日：全场空仓
    if (p.buyPending || p.divergePending) return null;         // 结果未定稿：不许先亮一块
    // 反查代码 / 涨幅用（拿不到就留空，§10 不猜）
    const list = [];
    (p.blocks || []).forEach(function(b) {
      const m = b && b.block && b.block.members;
      if (Array.isArray(m)) m.forEach(function(x) { list.push(x); });
    });
    return buildNextDayCarryBlock(v, list);
  });
  /**
   * ★★ [R10-BACKUP 2026-10-24 用户口径] 第二十九条【十日涨幅 · 在列次数候补】那一只的买点块。
   * ⚠️ 与 ebbBuy / divergeBuy / newDragon 同一约定：它【不在 blocks 里】，
   *   视图必须渲染在灰化容器（.tvrb-buy-list.tvrb-ebb）【之外】——
   *   它是题材量比太小被作废之后【今天真正要买】的那一只，不能被父级 grayscale 吞掉。
   *   不需要候补 / 选不出（含数据未到）⇒ null ⇒ 视图 v-if 不渲染（§10 不拿空壳冒充结论）。
   */
  const range10Backup = computed(() => _compactDropMerged((displayPlan.value && displayPlan.value.range10Backup) || null));
  /**
   * ★★ [RULE-35-RENDER 2026-11-19 用户三次报障的决定性一环] 第三十五条【30日涨幅抱团】那一块。
   *
   * 🔴 为什么它必须单独一条通道（而不是顺手塞进 weakHuddle 槽位）：
   *   plan 层早就把这一块算出来挂在 `plan.top30Huddle` 上了（规则本身是对的），但**视图从来没有
   *   读过这个键** —— `EXTRA_BLOCK_KEYS` / `tickTargets` / 返回对象三处全都没有它。
   *   ⇒ 屏幕上永远不会出现那一行，用户看到的是「三十条/三十一条照旧出票」的样子，
   *     连续三轮报障「还是一样、根本没生效」。§6 的教训：算出来了 ≠ 上得了屏，
   *     一条规则要有【判定 + 槽位 + 渲染 + 分笔 + 装饰器】五件套才算接通。
   *
   * ⚠️ 与 weakHuddle / catchUp 同一约定：它【不在 blocks 里】，视图必须渲染在灰化容器
   *   （.tvrb-buy-list.tvrb-ebb，父级 grayscale）【之外】，并且排在最前面 ——
   *   因为第三十五条命中时 三十/三十一/三十二 三条全部让路，它就是今天【唯一】能买的那一只。
   *   判不出 / 同大类不在前三 ⇒ null ⇒ 视图 v-if 不渲染（§10 不拿空壳冒充结论）。
   */
  /**
   * ★★ [NEW-DRAGON-LIFE 2026-11-28 用户口径] 第三十七条【新龙续命】买点块
   * （空仓日里，昨日买点侧真的买了、今日仍是所在题材龙一的票）。
   * ⚠️ 与 top30Huddle / weakHuddle 同一约定：它【不在 blocks 里】，视图必须渲染在灰化容器之外。
   *   null ⇒ 视图 v-if 不渲染（§10 不拿空壳冒充结论）。
   */
  const newDragonLife = computed(function() {
    const p = displayPlan.value;
    const raw = (p && p.newDragonLife) || null;
    if (!raw) return null;
    if (!compactOpen.value) return raw;   // 原版：分开显示（用户「票重复不要紧，相互印证」）
    // 简洁版：把同一只票在其它【可买】extra 买点块里的标签并到这一行，并隐藏那些重复行。
    //   ⛔ 只合并灰化容器之外的 extra 块；⛔ 不合并灰化块里的【分歧日不买】行（那是「不买」，合并会自相矛盾）。
    const others = [p.top30Huddle, p.weakHuddle, p.catchUp, p.range10Backup, p.range30WeakCatchup];
    const picks = (raw.picks || []).map(function(row) {
      const nm = String((row && row.name) || '').trim();
      const extra = [];
      others.forEach(function(b) {
        if (!b || !Array.isArray(b.picks)) return;
        const hit = b.picks.find(function(x) { return x && String(x.name || '').trim() === nm; });
        if (hit && hit.buyActionTag) {
          extra.push({ tag: hit.buyActionTag, tone: hit.buyActionTone || '' });
        }
      });
      return extra.length ? Object.assign({}, row, { extraActionTags: extra }) : row;
    });
    return Object.assign({}, raw, { picks: picks });
  });
  /** 简洁版：被第三十七条合并掉的票名（只在简洁模式下非空）。 */
  const _compactMergedNames = computed(function() {
    if (!compactOpen.value) return null;
    const p = displayPlan.value;
    const nl = p && p.newDragonLife;
    if (!nl || !Array.isArray(nl.picks) || nl.picks.length === 0) return null;
    const s = new Set();
    nl.picks.forEach(function(x) {
      const nm = String((x && x.name) || '').trim();
      if (nm) s.add(nm);
    });
    return s.size > 0 ? s : null;
  });
  /** 简洁版合并：把已并进第三十七条那一行的票，从其它 extra 买点块里去掉（原版原样返回）。 */
  function _compactDropMerged(block) {
    const s = _compactMergedNames.value;
    if (!s || !block || !Array.isArray(block.picks)) return block;
    const kept = block.picks.filter(function(x) {
      return !(x && s.has(String(x.name || '').trim()));
    });
    if (kept.length === block.picks.length) return block;
    return Object.assign({}, block, { picks: kept, pickCount: kept.length });
  }
  const top30Huddle = computed(() => _compactDropMerged((displayPlan.value && displayPlan.value.top30Huddle) || null));
  /**
   * ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条【弱势市场补涨票】独立买点块：
   *   当天市龙一 30日涨幅（竞价口径）< 100%（弱势市场）⇒ 从主板 11~15 名里取排名变化 ≥ 8 且
   *   名次最靠前的那 1 只。
   * ⚠️ 与 top30Huddle 同一约定：它【不在 blocks 里】，视图必须渲染在灰化容器【之外】
   *   （它是今天真要买的那一只，不能被父级 grayscale 吞掉）。
   *   未命中 / 判不出 / gate 不成立 ⇒ null ⇒ 视图 v-if 不渲染（§10 不拿空壳冒充结论）。
   */
  const range30WeakCatchup = computed(() => _compactDropMerged((displayPlan.value && displayPlan.value.range30WeakCatchup) || null));
  /**
   * ★★ [ROUNDABOUT 2026-11-29 用户口径] 第三十九条【绕异动成功（假死回生）】独立买点块。
   * ⚠️ 与 top30Huddle 同一约定：它【不在 blocks 里】，视图必须渲染在灰化容器【之外】
   *   （它是当天唯一可买的那一只，不能被父级 grayscale 吞掉）。
   *   未命中 / 命中股已在题材块里 / 判不出 ⇒ null ⇒ 视图 v-if 不渲染（§10 不拿空壳冒充结论）。
   */
  const roundaboutBuy = computed(() => _compactDropMerged((displayPlan.value && displayPlan.value.roundaboutBuy) || null));
  /**
   * ★★ [NEW-CYCLE 2026-12-02 用户口径 / 2026-12-07 修订] 第四十条【首日破百 · 新周期】的
   *   一字最多题材 + 20日总龙 + 连板最高买点块（1~2 只）。
   * ⚠️ 与 roundaboutBuy 同一约定：它【不在 blocks 里】，视图必须渲染在灰化容器【之外】
   *   （这 1~2 只是当天唯一可买，不能被父级 grayscale 吞掉）。
   *   未命中 / 判不出 / 当天凑不齐二板三板 ⇒ null ⇒ 视图 v-if 不渲染（§10 不拿空壳冒充结论）。
   */
  const newCycleBuy = computed(() => _compactDropMerged((displayPlan.value && displayPlan.value.newCycleBuy) || null));
  /**
   * ★★ [WEAK-HUDDLE 2026-10-27 用户口径] 第三十条【弱势切抱团】那一块（20日涨幅主板前三 ∧ 与退潮题材同题材）。
   * ⚠️ 与 ebbBuy / divergeBuy / newDragon / range10Backup 同一约定：它【不在 blocks 里】，
   *   视图必须渲染在灰化容器（.tvrb-buy-list.tvrb-ebb）【之外】—— 它是今天唯一还能买的那一只，
   *   不能被父级 grayscale 吞掉；而且用户要求放在【最前面】。
   *   没有票进前三 / 判不出 ⇒ null ⇒ 视图 v-if 不渲染 ⇒ 就是纯空仓（§10 不拿空壳冒充结论）。
   */
  const weakHuddle = computed(() => _compactDropMerged((displayPlan.value && displayPlan.value.weakHuddle) || null));
  /**
   * ★★ [CATCH-UP 2026-10-27 用户口径] 第三十一条【补涨题材】那一块
   * （20日涨幅主板第 6~10 名里，灰色题材恰好占 2~3 只，且其中有连板票）。
   * ⚠️ 与 weakHuddle 同一约定：它【不在 blocks 里】，视图必须渲染在灰化容器【之外】、
   *   并且排在【弱势切抱团之后】（两条看的是不同名次区间，同一天可能各出一只）。
   *   数量不达标 / 一只连板都没有 / 判不出 ⇒ null ⇒ 视图 v-if 不渲染（§10）。
   */
  const catchUp = computed(() => _compactDropMerged((displayPlan.value && displayPlan.value.catchUp) || null));
  /**
   * ★ [DIVERGE-GATE 2026-10-21] 分歧判定未就绪的门控旗（非 null ⇒ 买点侧渲染「判定计算中」占位、
   *   不渲染旧规则选票 —— 见 data computed 里门控条件的逐条注释）。判不出 / 已就绪 ⇒ null。
   */
  const divergePending = computed(function() {
    const p = displayPlan.value;
    return (p && p.divergePending) || null;
  });
  /**
   * ★★ [TVRB-DATA-GATE 2026-11-04 用户口径 · 第七轮] 数据缺失 ⇒ 今天不能选股（硬空仓）。
   *
   * 与 `buyPending` 的区别（⛔ 别再混成一个）：
   *   · `buyPending`  = 「数据在来的路上」⇒ 挂占位、等它到 ⇒ 到了就会有票；
   *   · `buyDataGate` = 「这份数据今天根本不会有」⇒ 直接给结论【今天不能选股】+ 说清缺什么、怎么修。
   * 混用会把「永远缺失」做成「一直在等」，然后某次网络兜底放行后把票放出来（用户报的就是这个）。
   *
   * ⚠️ 读 `displayPlan`（定稿快照）而不是 `data.plan`：与其它具名 computed 同一条 §6 红线，
   *   否则定稿后提示板还会随实时数据抖动，票与提示就对不上了。
   */
  const buyDataGate = computed(function() {
    const g = displayPlanRaw.value && displayPlanRaw.value.buyDataGate;
    return g || TVRB_DATA_GATE_NONE;
  });
  /** 是否处于「数据缺失 ⇒ 不选股」状态 —— 定义在 `buyPending` 之后（它要读 buyPending，见那里的注释） */

  /**
   * ★★ [BUY-SETTLE / BUY-SETTLE-2 2026-10-31 用户口径] 买点侧「最终结果还没出来」。
   *
   * true ⇒ 视图把买点侧的选票整体收起来，只渲染一条占位横幅，标题栏同步写「结果确认中…」。
   * 为什么必须这样（用户原话，先后三次）：
   *   ②「刚开始选的是上海九百和文投控股，几秒钟后，文投控股消失……
   *      文投控股从开始就不要显示，很容易误导，或者你在标题栏那里提示下，等最终结果」
   *   ③「刷新后变成了一只，后面又跳转两只，最后又变成一只，还是没有彻底解决。」
   *
   * 两道判据（缺一不可，⛔ 别再退回只留一道）：
   *   ① `plan.buyPending`  —— 八项**已知**异步输入没落地（buy-settle.js，快、不用等）；
   *   ② 选股指纹**还没稳定** —— 结果侧的通用兜底（buy-quiesce.js）：
   *      指纹连续 BUY_QUIET_MS 不被推翻才算定稿。这条不依赖「枚举数据源」，
   *      ⇒ 题材库 / 竞价行 / 量比缓存 / 昨日名册 / 灰行来源 / 20 日涨幅前五 …… 谁后到都挡得住。
   *
   * ⛔ 它不是「空仓」结论：占位只说【在等什么】，⛔ 不说「今天没票」（§10）。
   * ⛔ 只影响买点侧；卖点侧逐字不变（卖点不吃这些口径）。
   */
  const buyPending = computed(function() {
    // ⓪ ★★ [BUY-PUBLISH 2026-10-31 · 第五版] 这一日【已定稿】⇒ 永远不挂占位。
    //    ⛔ 必须排在最前面：定稿之后 `buySelSig` / `p.buyPending` / 网络在途数 都还会继续变，
    //      刚才那七条判据里任何一条变真，都会把已经上屏的票收回去 —— 那正是用户报的
    //      「文投控股后来又消失了」。定稿 = 屏幕读冻结快照（`displayPlan`），与实时数据脱钩。
    const _pub = _buyPublished.value;
    if (_pub && currentDate.value && _pub.date === currentDate.value) return false;
    const r = data.value;
    // 未就绪时视图走「未就绪 / 失败」那一路，不在这里插一脚（否则会出现两条占位）
    if (!r || !r.ready) return false;
    const p = r.plan;
    if (p && p.buyPending) return true;                    // ① 已知输入未齐（同步可判）
    const sig = buySelSig.value;
    if (!sig) return true;                                 // ② 还没有任何选股结论
    // ③ 这一份结论已经定稿放行（闩）⇒ 网络再怎么抖都不收回（否则每次轮询都会闪一下占位）
    if (_buyRelease.value && _buyRelease.value === _buyReleaseKey()) return false;
    // ④ ★★ [NET-QUIET 2026-10-31] 上游还在读 / 名单还没装载 ⇒ 一定还会有数据落地、结论必会变。
    //    判据只有一份（_netGateOpen），见它的注释：静默 / 超时 + 名单就绪 / 45s 硬兜底。
    //    ⛔ 别改成「等 N 秒」——到货时刻由网络决定（§35）；也⛔ 别只盯已知表名（会漏新数据源）。
    //    ⛔ 也别退回「瞬时在途数」：数据分批起跑，波与波之间会瞬时归零，中途放行必换票。
    if (!_netGateOpen()) return true;
    // ⑥ ★★ [NET-QUIET 2026-10-31] 档位已定（pickCount>0）却**一个票名都没有** ⇒ 候选还没到齐。
    //    实测（10-30）：20~26s 之间就会出现这种半成品 —— 标题栏「选股 2 只」、下面一只票也没有；
    //    再过几秒才收敛成「选股 1 只」。⛔ 别把它当「今天没票」显示（§10 缺项 ≠ 结论）。
    //    ⚠️ 必须有硬兜底出口：万一某天真的判了档位却全部不合格，不能永远空着。
    if (p && p.pickCount > 0 && !_buySigHasNames(sig) && !netHardStalled.value) return true;
    return !_buyQuiesce.isStable(sig);                     // ⑦ 结果还没稳定 / 又被推翻了
  });
  /** ★ [BUY-SETTLE] 占位/标题栏里那串「还差：A · B · C」（文案在 Logic 层拼好，§21 模板零计算） */
  const buyPendingText = computed(function() {
    // [BUY-PUBLISH 第五版] 已定稿 ⇒ 没有「还差什么」可说（与 buyPending ⓪ 同一判据，⛔ 别只改一处）
    const _pub = _buyPublished.value;
    if (_pub && currentDate.value && _pub.date === currentDate.value) return '';
    const r = data.value;
    const p = r && r.plan;
    if (p && p.buyPendingText) return p.buyPendingText;
    // ① 已齐、② 还在读 / 还没稳定 ⇒ 如实说明在等什么（⛔ 不说「空仓」）
    if (r && r.ready && buyPending.value) {
      // 档位已定、候选还没到齐（实测 20~26s 之间的半成品态）
      if (p && p.pickCount > 0 && !_buySigHasNames(buySelSig.value)) {
        return '还差：候选票（档位已按题材只数定为 ' + p.pickCount + ' 只，个股数据还没到齐）';
      }
      if (!_netGateOpen()) {
        // 超时了但名单还没装载 ⇒ 这是最需要说清楚的一类等待
        if (netStalled.value && !_isAuctionWatchlistIndexReady(currentDate.value)) {
          return '还差：当日正式名单装载完成（上游已超时，仍在等名单）';
        }
        // ★ 把「还在算什么」摆出来：冷启动时上游最慢的那一项（20 日涨幅精算要拉几十只票的历史腿）
        //   可能要十几秒，只写「在途 N 个请求」会让人以为卡死了（§10 等待必须可见）。
        const pr = range20Progress.value;
        let extra = '';
        if (pr && pr.date === currentDate.value && pr.total && pr.done < pr.total) {
          extra = '（20日涨幅精算 ' + pr.done + '/' + pr.total + ' 只）';
        }
        if (netInflight.value > 0) {
          return '还差：上游数据仍在读取（在途 ' + netInflight.value + ' 个请求）' + extra;
        }
        // 在途已归零、正在等「静默确认」（NET_IDLE_MS）—— 别写成「在途 0 个请求」，那样像出错了
        return '还差：确认这一批数据已经读完（约 1~2 秒）';
      }
      return '还差：选股结果稳定（上游数据还在到货）';
    }
    return '';
  });
  /**
   * ★★ [UX-PROGRESS 2026-11-30 用户口径] 等待进度时钟（只在买点侧占位期间每秒走一次）。
   *
   * 用户原话：「你把之前那个进度去掉了……用户看到久久不能加载完成，就会手动刷新，
   *   又重新加载，这样反而更久。」⇒ 等待必须**看得见、有上限感、且明确劝阻刷新**。
   *
   * §22 / §34：这是纯 UI 状态，只被占位面板读取；⛔ 不进 plan / 不触发任何业务重算。
   * 每秒只改一个 `_buyWaitTick` ⇒ 只让那一行小字重渲染，标题栏与列表都不动。
   */
  const _buyWaitStart = ref(0);
  const _buyWaitTick = ref(0);
  let _buyWaitTimer = null;
  function _stopBuyWaitTimer() {
    if (_buyWaitTimer) { clearInterval(_buyWaitTimer); _buyWaitTimer = null; }
  }
  watch(buyPending, function(pending) {
    if (pending) {
      if (!_buyWaitStart.value) _buyWaitStart.value = Date.now();
      if (!_buyWaitTimer) {
        _buyWaitTimer = setInterval(function() { _buyWaitTick.value = Date.now(); }, 1000);
      }
    } else {
      _stopBuyWaitTimer();
      _buyWaitStart.value = 0;
    }
  }, { immediate: true });
  onUnmounted(_stopBuyWaitTimer);

  /**
   * 占位面板里的时钟文案：`已等待 X 秒 · 预计还需约 Y 秒 · 请勿刷新`。
   * · 有 20 日精算进度 ⇒ 按「已完成只数」外推（最诚实的剩余时间来源）；
   * · 没有进度 ⇒ 给实测区间（冷启动 10~30 秒，见 net-activity 的 NET_STALL_MS / NET_HARD_MS 依据），
   *   ⛔ 不编一个精确倒计时骗人。
   */
  const buyWaitClockText = computed(function() {
    if (!buyPending.value) return '';
    const started = _buyWaitStart.value;
    if (!started) return '';
    const sec = Math.max(0, Math.round(((_buyWaitTick.value || Date.now()) - started) / 1000));
    const pr = range20Progress.value;
    let eta = ' · 通常 10~30 秒';
    if (pr && pr.date === currentDate.value && pr.total > 0 && pr.done > 0 && pr.done < pr.total) {
      const per = sec / pr.done;
      const left = Math.max(1, Math.round(per * (pr.total - pr.done)));
      eta = ' · 预计还需约 ' + left + ' 秒';
    }
    return '已等待 ' + sec + ' 秒' + eta + ' · 请勿刷新（刷新会从头再加载，反而更慢）';
  });
  /**
   * 是否处于「数据缺失 ⇒ 不选股」状态（视图据此只渲染提示板，⛔ 一只票都不渲染）。
   * ⚠️ 刻意声明在 `buyPending` **之后**：它读 `buyPending.value`，
   *   提前声明会踩 TDZ（`const` 未初始化），且读起来也违背「先有等待语义、再有缺失语义」。
   */
  const buyDataBlocked = computed(function() {
    // ⓪ ★★ [TVRB-DATA-GATE] 数据还在陆续到货（buy-settle 未齐）⇒ **不宣布「缺失」**。
    //   那是「还没到」，不是「没有」—— 首帧 `rec.topics` 可能还是空的，若照直宣布
    //   就会闪一下「今天不能选股」再变成有票，正是用户最反感的误导（§10 未知 ≠ 缺失 ≠ 0）。
    //   ⚠️ 这不放松 fail-closed：买点侧这时候本来就只有占位、没有票。
    if (buyPending.value) return false;
    return !!buyDataGate.value.blocked;
  });
  /**
   * ★★ [NET-QUIET 2026-10-31] 读取超时警示（只在「上游挂了」时出现）。
   *
   * 语义：请求整体超过 25s 未归零 ⇒ 判定上游异常 ⇒ 放行已到的结果，但**必须让用户知道**
   * 这批票可能随后还会变（§10：失败/不确定必须可见，⛔ 不能假装是最终结论）。
   * 与 `buyPending` 互斥：挂着占位时不出这条（占位本身已经说明在等）。
   */
  const buyDataWarning = computed(function() {
    const r = data.value;
    if (!r || !r.ready) return '';
    if (buyPending.value) return '';
    // ★★ [BUY-PUBLISH 2026-10-31 · 第五版] 口径必须跟着「定稿」一起改 ——
    //   旧文案写的是「下面这批票…稍后可能变化」，第五版起**这句话不再成立**（屏幕已冻结）。
    //   如果还这么写，用户会以为结果还会变，反而更焦虑；真正的信息是「这批票是按已到数据给的，
    //   可能不够完整，想按最新数据重算请点刷新」。
    const _pub = _buyPublished.value;
    const _frozen = !!(_pub && currentDate.value && _pub.date === currentDate.value);
    if (_frozen) {
      if (!_pub.degraded) return '';   // 完备定稿 ⇒ 没有任何要警示的
      return '⚠️ 上游数据读取超时（' + (NET_HARD_MS / 1000) + 's 未完成）—— 这批票已按【已到数据】定稿，' +
        '不会再自己变化，但可能不够完整；点刷新可按最新数据重算。';
    }
    if (!netStalled.value) return '';
    // 网络后来真的静下来了 ⇒ 数据已到齐 ⇒ 这条警示不再成立（§10 只报真的）。
    // ⚠️ 与「放行许可」分开：放行靠**粘性**的 netStalled（撤了会闪回），
    //    警示靠 `netStalled && !netIdle`（读完了就该收）。
    if (netIdle.value) return '';
    return '⚠️ 上游数据读取超时（' + (NET_STALL_MS / 1000) + 's 未完成）—— 仍在等数据到齐，到齐后一次性给结论（不会中途先给半成品）。';
  });
  /**
   * ★★ [DIVERGE-GATE-2 2026-10-24 用户口径] 占位里那行「20日涨幅精算 X/Y」小字。
   *
   * 用户原话：「计算判断有那么久吗？要再优化下」—— 长的不是判定（1 只票 K 线），
   * 而是它必须先知道【今天的总龙一是谁】，那要 20 日涨幅前五的精算（≤25 只票 K 线）。
   * 把分母摆出来，「为什么在等」就不再是黑箱（§10 失败/等待可见）。
   * ⚠️ 只读 `range20Progress`，⛔ 不让它进 data computed 依赖（否则每算完一只票就重算整张计划，§36）。
   * @returns {string} '' = 不显示（没进度 / 已算完 / 不是本日）
   */
  const divergeWaitText = computed(function() {
    const pr = range20Progress.value;
    if (!pr || pr.date !== currentDate.value) return '';
    if (!pr.total || pr.done >= pr.total) return '';
    return '20日涨幅精算中：' + pr.done + '/' + pr.total + ' 只（判定要先知道市场总龙一是谁）';
  });
  /** 卖点股票数（头部摘要用） */
  const sellCount = computed(function() {
    return sellGroups.value.reduce(function(n, g) { return n + ((g.items || []).length); }, 0);
  });
  /** 读库 / 抓取的失败原文（§10 失败必须可见；与计算错误分开，含义不同） */
  const fetchError = computed(() => tickMinuteError.value);
  const loading = computed(() => tickMinuteLoading.value);

  const summaryText = computed(function() {
    if (!ready.value) return reasonText.value;
    // ★★ [TVRB-DATA-GATE 2026-11-04 用户口径] 数据缺失 ⇒ 标题栏必须直说【今天不选股】+ 缺什么。
    //   用户原话「数据缺失都不要选股，要有提示」「要有提示行」—— 他做决定很快，
    //   常常只看标题栏那一眼就下单，所以标题栏的话必须和买点侧一致（⛔ 不能这里写「选股 0 只」）。
    if (buyDataBlocked.value) {
      let b = '⛔ 数据缺失不选股（' + buyDataGate.value.shortText + '）';
      if (sellCount.value > 0) b += ' · 卖点 ' + sellCount.value + ' 只';
      if (loading.value) b += ' · 分笔抓取中…';
      return b;
    }
    // ★ [BUY-SETTLE 2026-10-31] 口径确认中 ⇒ 头部不能写「选股 2 只」（列表已经收起来了，
    //   写数字会让人以为那两只就是要买的票）。⛔ 也不写「0 只」——那是空仓结论（§10）。
    //   把「还差哪几项」摆出来，用户才知道为什么还没有结果（他自己要的那句提示语）。
    // ★★ [DIVERGE-FREEZE 2026-11-20 事故 · 用户原话]「那个计数标题头却显示 3 只，要修复下」。
    //   分歧占位（`divergePending`）与 `buyPending` 是同一类「在等」状态：买点侧不显示选票，
    //   标题就 ⛔ 不许出现「选股 N 只」—— 那个 N 是已经算出来但被占位挡住的中间结果，写出来必然误导
    //   （用户做决定只看标题那一行）。⚠️ 顺序必须与模板一致：数据闸门 > 分歧占位 > 结果确认中。
    if (divergePending.value) {
      let g = '⏳ 分歧判定计算中…（判定落地前不显示选票）';
      if (sellCount.value > 0) g += ' · 卖点 ' + sellCount.value + ' 只（不受影响）';
      if (loading.value) g += ' · 分笔抓取中…';
      return g;
    }
    if (buyPending.value) {
      let s = '⏳ 结果确认中…' + (buyPendingText.value ? '（' + buyPendingText.value + '）' : '');
      if (sellCount.value > 0) s += ' · 卖点 ' + sellCount.value + ' 只（不受影响）';
      if (loading.value) s += ' · 分笔抓取中…';
      return s;
    }
    let s = '选股 ' + pickCount.value + ' 只';
    if (sellCount.value > 0) s += ' · 卖点 ' + sellCount.value + ' 只';
    if (loading.value) s += ' · 分笔抓取中…';
    return s;
  });

  /**
   * 点看板条（三角）展开 / 收起时，顺手把规则说明板收起（与决策看板同一口径）——
   * 说明文字要跟着一起消失，否则收起后还悬一块面板很难看。§34：只动展示态。
   */
  function toggleExpand() {
    expanded.value = !expanded.value;
    rulesOpen.value = false;
  }
  function toggleCompact() { compactOpen.value = !compactOpen.value; }
  /** 规则面板自己上报开合（子组件无内部状态，开合真相在本文件，§6） */
  function setRulesOpen(v) { rulesOpen.value = !!v; }

  /**
   * 点【序号 / 股票名】展开或收起该股的【分笔明细】面板。
   * §34：只动纯展示态，不碰业务数据、不发请求。
   * @param {string} name 股票名
   */
  function togglePens(name) {
    const key = String(name || '').trim();
    if (!key) return;
    const next = new Set(penOpenSet.value);
    if (next.has(key)) next.delete(key); else next.add(key);
    penOpenSet.value = next;   // 换引用 → 驱动重渲染
  }

  /**
   * ★★ [DEV-TREND 2026-11-28] 点「10日/30日偏离」徽标 ⇒ 展开 / 收起这只票的 5 日趋势图。
   * 纯 UI 态：只换一个 Set 引用，⛔ 不取数、⛔ 不重算计划（取数发生在组件挂载后，且带会话缓存）。
   */
  function toggleDevTrend(name) {
    const key = String(name || '').trim();
    if (!key) return;
    const next = new Set(devTrendOpenSet.value);
    if (next.has(key)) next.delete(key); else next.add(key);
    devTrendOpenSet.value = next;
  }

  /** 只重算（供事件总线的高频刷新用；不碰任何展示态） */
  function bumpVersion() {
    version.value++;
    errorText.value = '';
  }

  // ── 分笔取数时机（只决定「什么时候」，取数本身在 store）────────────────────
  /** 本看板要抓的票 = 买点 + 卖点里出现过、且拿得到代码的股票（与分笔看板同一口径，§6） */
  const tickTargets = computed(function() {
    const seen = new Map();
    // ★ [EBB-R8] 退潮首日那只唯一买点也要抓分笔（它不在 blocks 里，见上面的 ebbBuy）
    // ★★ [WEAK-HUDDLE 2026-10-27] 「弱势切抱团」同理（第三十条，同样不在 blocks 里）
    [blocks.value,
      ebbBuy.value ? [ebbBuy.value] : [],
      // ★★ [RULE-35-RENDER 2026-11-19] 30日涨幅抱团那一只也要抓分笔（它同样不在 blocks 里）
      top30Huddle.value ? [top30Huddle.value] : [],
      weakHuddle.value ? [weakHuddle.value] : [],
      // ★★ [CATCH-UP 2026-10-27] 补涨题材同理（第三十一条，同样不在 blocks 里）
      catchUp.value ? [catchUp.value] : [],
      // ★★ [NEW-DRAGON-LIFE 2026-11-28] 第三十七条续命票也要抓分笔（同样不在 blocks 里）
      newDragonLife.value ? [newDragonLife.value] : [],
      // ★★ [ROUNDABOUT 2026-11-29] 第三十九条绕异动成功票也要抓分笔（同样不在 blocks 里）
      roundaboutBuy.value ? [roundaboutBuy.value] : [],
      // ★★ [NEW-CYCLE 2026-12-02] 第四十条新周期票也要抓分笔（同样不在 blocks 里）
      newCycleBuy.value ? [newCycleBuy.value] : [],
      // ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条【弱势市场补涨票】也要抓分笔（同样不在 blocks 里）
      range30WeakCatchup.value ? [range30WeakCatchup.value] : []].forEach(function(arr) {
      arr.forEach(function(b) {
        (b.picks || []).forEach(function(p) {
          if (p && p.name && !seen.has(p.name)) seen.set(p.name, String(p.code || ''));
        });
      });
    });
    sellGroups.value.forEach(function(g) {
      (g.items || []).forEach(function(it) {
        if (it && it.name && !seen.has(it.name)) seen.set(it.name, String(it.code || ''));
      });
    });
    return Array.from(seen.entries()).map(function(e) { return { name: e[0], code: e[1] }; });
  });

  let _tickRetryTimer = null;
  let _tickRetryCount = 0;

  function _clearTickRetry() {
    if (_tickRetryTimer) {
      clearTimeout(_tickRetryTimer);
      _tickRetryTimer = null;
    }
    _tickRetryCount = 0;
  }

  /**
   * 需要就去抓一只不落。
   * ⚠️ 必须先 `isTickMinuteReadable(date)`：读库失败（典型现场 = 表还没建）时
   *    store 的 tickMinuteDate 也已经等于该日，若不拦，就会去打一次必然失败的上游。
   */
  function _tryFetch() {
    const d = currentDate.value;
    if (!d) return;
    const targets = tickTargets.value;
    if (targets.length === 0) return;
    if (!isTickMinuteReadable(d)) return;
    // 还有「库里没有 + 本次会话没抓过」的票 ⇒ 过一会儿再试一次（见 TVRB_TICK_RETRY_MS 注释）
    ensureTickMinute(d, targets).then(function() {
      if (!tickTargets.value.some(function(t) { return _stillMissing(d, t.name); })) return;
      if (_tickRetryTimer || _tickRetryCount >= TVRB_TICK_RETRY_MAX) return;
      _tickRetryCount++;
      _tickRetryTimer = setTimeout(function() {
        _tickRetryTimer = null;
        loadTickMinute(d).then(function() { _tryFetch(); });
      }, TVRB_TICK_RETRY_MS);
    });
  }

  /** 这一只还没拿到（库里没有、也没标过「已抓过」）——只读判断，无副作用 */
  function _stillMissing(date, name) {
    const have = (tickMinuteDate.value === date) ? tickMinuteMap.value : EMPTY_MAP;
    if (have.has(name)) return false;
    const att = tickMinuteAttempted.value.get(date) || EMPTY_SET;
    return !att.has(name);
  }

  /** 读一次库 →（读成功的话）再考虑要不要抓 */
  function _loadThenMaybeFetch(date) {
    return loadTickMinute(date).then(function() { _tryFetch(); });
  }

  /** 供父级在「刷新」时调用（与其它看板同款契约：defineExpose({ refresh })） */
  function refresh() {
    // ★★ [BUY-PUBLISH 2026-10-31 · 第五版] 用户手动刷新 ⇒ **解冻**（另一个解冻口是切日期）。
    //   这是「我就是想按最新数据重算一遍」的唯一入口：先解除定稿，让数据重新到齐后再定稿一次。
    //   ⛔ 不要做成「每次数据到货都自动解冻」—— 那就回到跳变了。
    // ★★ [TVRB-PLAN-SNAPSHOT / REVISABLE 2026-11-11] 刷新时先重新校验规则指纹：
    //   命中存档且核心词没变 ⇒ 结论保持不变（不制造「屏幕没变、内部却多定稿一份」的脏状态）；
    //   核心词同义词被改过 ⇒ 判 stale ⇒ 解冻重算并修订存档（用户主动纠错的正常结果变化）。
    // ★★ [ROUNDABOUT 2026-11-30 性能修订] 用户主动刷新 ⇒ 允许重新读一次本条事实
    //   （失败 / 切日期后的重试口；无命中仍然零响应式写入）。
    _roundaboutLast.date = '';
    _roundaboutLast.status = '';
    roundaboutTried.value = '';
    _recheckPlanSnapshotFreshness('user-refresh');
    const _s2 = planSnapshot.value;
    const _stillFrozen = !!(_s2 && _s2.date === currentDate.value && _s2.status === 'hit');
    if (_buyPublished.value && !_stillFrozen) {
      _dbgLog('[TVRB-BUY-PUBLISH] 用户主动刷新 ⇒ 解除本日定稿，等数据重新到齐后再定稿一次');
      _buyPublished.value = null;
    } else if (_stillFrozen) {
      _dbgLog('[TVRB-SNAPSHOT] 用户刷新：规则未变 ⇒ 结论保持存档不变（只刷新分笔等辅助数据）');
    }
    bumpVersion();
    const d = currentDate.value;
    if (!d) return Promise.resolve();
    _clearTickRetry();
    return refreshTickMinute(d, tickTargets.value);
  }

  // 目标名单变化（首次算出发现在选谁、或结论变了）→ 补一次抓取。
  // ⛔ 用「名字串」而不是数组引用：数组每次 computed 都是新的，会导致无限循环。
  const targetSig = computed(function() {
    return tickTargets.value.map(function(t) { return t.name; }).join('|');
  });
  watch(targetSig, function() { _clearTickRetry(); _tryFetch(); });

  onMounted(function() {
    // §33 首次加载：读一次该日的分笔（读成功后才可能触发抓取）
    _loadThenMaybeFetch(currentDate.value);
  });

  // §26 日期切换 → 规则面板 / 分笔面板收起（新的一天是全新的结论，旧展开态会误导）+ 重新读分笔
  watch(currentDate, function(d) {
    rulesOpen.value = false;
    errorText.value = '';
    penOpenSet.value = new Set();
    devTrendOpenSet.value = new Set();   // [DEV-TREND] 换日期 ⇒ 趋势图全部收起（旧日期的曲线会误导）
    _clearTickRetry();
    resetTickMinuteTransient();
    _loadThenMaybeFetch(d);
  });

  // ── [BOARD-SUSPEND 2026-10-13 用户口径] 本看板入选的票「今天是否停牌」────────────────────
  //   用户原话：「选股那里也要添加停牌标签，题材量比看板……都需要标记哪一个股票停牌，打上标签」。
  //   本看板自己建计划（不走 collectDecisionData）⇒ 在【上面 decorateDecisionRows 那一步】就已收口挂好
  //   suspendTag；这里只负责触发判定加载。名单口径与决策看板一致（买卖两侧全收）。
  //   ⚠️ 键 = 日期 + version + 名单：version 入键是为了在数据刷新后补一次（TTL 内仍是 no-op）；
  //      ⛔ 别用对象身份当键（plan 每次重算都换引用）。
  const suspendKey = computed(function() {
    const plan = data.value && data.value.plan;
    const ents = suspendEntriesOf(plan && plan.buy, plan && plan.sell);
    return currentDate.value + '|v' + version.value + '|' + ents.map(function(e) { return e.stock; }).join(',');
  });
  watch(suspendKey, function() {
    const d = currentDate.value;
    if (!d) return;
    const plan = data.value && data.value.plan;
    const ents = suspendEntriesOf(plan && plan.buy, plan && plan.sell);
    if (ents.length === 0) return;
    ensureSuspendSet(d, ents).catch(function(e) {
      console.warn('[SUSPEND] 题材量比看板停牌判定加载失败:', e && e.message);
    });
  }, { immediate: true });

  // ★★ [R10-BACKUP 2026-10-24 用户口径] 第二十九条的【在列次数】按展示日补齐（切日期就补一次）。
  //   幂等 + 会话缓存 + 单飞都在 Data 层（auction-presence.js）⇒ 这里重复触发也只是命中缓存（§32）。
  //   ⚠️ 用 immediate：首屏那一次也要读（否则第一帧永远判不出「首次在列」）。
  watch(currentDate, function(d) {
    _stopPresenceWait();
    // 早盘窗口（今天 + 09:35 前）最多重试 6 次 ≈ 2 分钟：等 `auction_presence-open`（09:26）落库；
    // 历史日 / 已过窗口 ⇒ 0 次，立即按「判不出」放行（⛔ 不让买点侧永久锁死）。
    _presenceTryLeft = _presenceGaveUp(d) ? 0 : 6;
    ensureRange10Presence(d);
  }, { immediate: true });

  // §17 数据刷新（早盘竞价抓取 / 导入 / 收盘覆盖）→ 重算 + 补一次分笔读取。
  const _onRefresh = function() {
    bumpVersion();
    const d = currentDate.value;
    if (!d) return;
    _clearTickRetry();
    loadTickMinute(d).then(function() { _tryFetch(); });
  };
  _on('auction-refresh', _onRefresh);
  // §31 成对清理：本看板订阅的事件 / 自己的定时器由本看板清理
  onUnmounted(function() {
    _off('auction-refresh', _onRefresh);
    _clearTickRetry();
    // ⚠️ 这里【不】调 stopTickMinuteRetry()：「分笔买卖」看板也持有同一份 store 的定时重试，
    //    本看板卸载时把它掐掉会误伤那个看板（两个看板同页共存）。它自己的 onUnmounted 会收。
  });

  return {
    expanded,
    rulesOpen,
    compactOpen,
    rulesLines,
    penOpenSet,
    errorText,
    fetchError,
    loading,
    ready,
    reasonText,
    blocks,
    sellGroups,
    // ★ [SELL-EMPTY-GUARD] 卖点空态文案（三态区分，⛔ 模板不自己判断）
    sellEmptyText,
    notes,
    excludedTopics,
    pickCount,
    sellCount,
    cashAlert,
    // ★★ [ABNORMAL-ALL] 监管异动 ⇒ 六个独立买点容器一起灰（用户「买点侧全部灰色」）
    abnormalGray,
    // ★★ [ABN-TB 2026-11-17] 第三十四条【延伸】异动第三天「同题材不买」的提示板（{headline, detail}）
    abnormalTopicBanNotice,
    ebb,
    ebbBuy,
    ebbNodeNote,
    divergeBuy,
    // ★★ [RULE-35-RENDER 2026-11-19] 第三十五条「30日涨幅抱团」买点块（渲染在灰化容器之外、最前面）
    top30Huddle,
    // ★★ [WEAK-HUDDLE 2026-10-27 用户口径] 第三十条「弱势切抱团」买点块（渲染在灰化容器之外、最前面）
    weakHuddle,
    // ★★ [CATCH-UP 2026-10-27] 第三十一条「补涨题材」买点块
    catchUp,
    // ★★ [NEW-DRAGON-LIFE 2026-11-28 用户口径] 第三十七条「新龙续命」买点块（渲染在灰化容器之外）
    newDragonLife,
    // ★★ [ROUNDABOUT 2026-11-29 用户口径] 第三十九条「绕异动成功」买点块（渲染在灰化容器之外）
    roundaboutBuy,
    // ★★ [NEW-CYCLE 2026-12-02 用户口径] 第四十条「首日破百 · 新周期」买点块（渲染在灰化容器之外）
    newCycleBuy,
    // ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条「弱势市场补涨票」买点块（渲染在灰化容器之外）
    range30WeakCatchup,
    divergePending,
    divergeWaitText,
    // ★★ [BUY-SETTLE 2026-10-31] 买点侧 7 项异步输入未全部落地 ⇒ 视图收起选票、只挂占位
    buyPending,
    // 占位小字：把「还差哪几项」点名出来（空 ⇒ 不渲染，§21 模板零计算，文案在组合式）
    buyPendingText,
    // ★★ [UX-PROGRESS 2026-11-30] 占位面板里的等待时钟（已等 X 秒 · 预计还需 Y 秒 · 请勿刷新）
    buyWaitClockText,
    // ★★ [NET-QUIET 2026-10-31] 上游读取超时警示（§10：不确定必须可见）
    buyDataWarning,
    // ★★ [TVRB-DATA-GATE 2026-11-04 用户口径 · 第七轮] 数据缺失 ⇒ 今天不能选股（硬空仓）。
    //   `buyDataGate` = 判定对象（含 items：缺什么 / 为什么 / 怎么修，文案全在 Logic 层 §21）；
    //   `buyDataBlocked` = 视图唯一开关（true ⇒ 买点侧只渲染提示板，⛔ 一只票都不渲染）。
    buyDataGate,
    buyDataBlocked,
    // ★★ [SWITCH 2026-10-22 用户口径] 第二十八条「新龙 / 新题材切换日」
    switchDay,
    newDragon,
    // ★★ [NEXT-DAY-BUY 2026-11-27 用户口径·八修] 第二十八条【次日承接】（昨天选、今天买）
    nextDayCarry,
    // ★★ [R10-BACKUP 2026-10-24 用户口径] 第二十九条「十日涨幅 · 在列次数候补」
    range10Backup,
    summaryText,
    // ★★ [ABN-DEV 2026-11-14 用户口径] 官方偏离值面板（「看一遍市场前十就知道怎么参考」）：
    //   deviationRows = 有序行（市场前十 → 买点侧票），每行 { name, dev10Text, dev30Text,
    //                   gapText, tone, ok, title }，文案已由 Logic 层拼好（§21 模板零计算）；
    //   deviationMeta = { ready, total, asOf, basis, note, error, loading } —— 缺口如实交代（§10）。
    //   ⛔ 面板只读，绝不参与选股；买点行徽标走 displayPlan 的 p.devBadge（同一个 devMap）。
    deviationRows,
    deviationMeta,
    // ★★ [DEV-BASIS 2026-11-24 用户口径] 「竞价口径 toggle」—— 点一下切「看哪一套」，
    //   两套都已经算好（收盘 = 当日收盘腿；竞价 = 9:25 竞价涨幅 + 指数按不动），
    //   ⛔ 切换不重新请求、⛔ 不改任何选股结论，只换屏幕上那一列数字。
    toggleDeviationBasis,
    toggleExpand,
    toggleCompact,
    setRulesOpen,
    togglePens,
    // ★★ [DEV-TREND 2026-11-28 用户口径] 官方偏离值 5 日趋势图的展开态（默认收起；点徽标才展开）
    devTrendOpenSet,
    toggleDevTrend,
    refresh
  };
}
