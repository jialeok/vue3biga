// tvrb-blocks.js — 「题材量比」看板的【买点块 / 卖点块】组装（规则层的"手"）
//
// 从 topic-vol-ratio-rules.js 拆出。每个 _build*Block / _apply* 对应规则手册里的一条：
//   退潮（二十一 / 二十五 / 三十二）、切换日新龙（二十八）、十日涨幅候补（二十九）、
//   弱势切抱团（三十）、补涨题材（三十一）、空仓提醒（buildCashAlert）。
//
// ⚠️ 本文件里的 _build*Block 互相调用是**网状**的（_buildBlock ← _buildEbbPicksBlock /
//   _dragonCandidates / _buildNewDragonBlock / _buildRange10BackupBlock），
//   ⛔ 不要再往里二次细分，硬拆会把「谁先算」的次序弄丢。
//
// 外部依赖的口径说明（原 topic-vol-ratio-rules.js 头部的 import 注释，逐条搬过来）：

import { TVRB_MIN_COUNT, TVRB_MID_MAX, TVRB_PICK_MID, TVRB_PICK_BIG, TVRB_SMALL_TOPIC_MAX, TVRB_CASH_ALERT_AVG_VR, EBB_PICK_TAG, EBB_PICK_TONE, EBB_NO_BUY_TAG, EBB_NO_BUY_TONE, EBB_SECOND_BUY_TAG, EBB_SECOND_BUY_TONE, EBB_SECOND_RULE_NO, CASH_NO_BUY_TAG, CASH_NO_BUY_TONE, WEAK_HUDDLE_RULE_NO, WEAK_HUDDLE_TAG, WEAK_HUDDLE_BLOCK_TOPIC, WEAK_HUDDLE_TOP_N, WEAK_HUDDLE_TONE, WEAK_HUDDLE_LIMITDOWN_NO_BUY_TAG, WEAK_HUDDLE_LIMITDOWN_NO_BUY_TONE, CATCH_UP_RULE_NO, CATCH_UP_TAG, CATCH_UP_BLOCK_TOPIC, CATCH_UP_RANK_FROM, CATCH_UP_RANK_TO, CATCH_UP_MIN_COUNT, CATCH_UP_MAX_COUNT, CATCH_UP_MIN_STREAK, CATCH_UP_TONE, TOPIC_LEADER_LIMITDOWN_RULE_NO, TOPIC_LEADER_LIMITDOWN_TAG, TOPIC_LEADER_LIMITDOWN_BLOCK_TOPIC, TOPIC_LEADER_LIMITDOWN_NO_BUY_TAG, TOPIC_LEADER_LIMITDOWN_NO_BUY_TONE, SECOND_TOPIC_VOLWEAK_NO_BUY_TAG, SECOND_TOPIC_VOLWEAK_NO_BUY_TONE, BIG_SECOND_R10_NO_BUY_TAG, BIG_SECOND_R10_NO_BUY_TONE, DIVERGE_DIP_TAG, DIVERGE_FOLLOW_TAG, DIVERGE_NO_BUY_TAG, DIVERGE_BUY_TONE, DIVERGE_NO_BUY_TONE, DIVERGE_RULE_NO, TVRB_CASH_ALERT_NONE, SWITCH_RULE_NO, NEW_DRAGON_TAG, NEW_DRAGON_TONE, RANGE10_BACKUP_TONE, RANGE10_BACKUP_TAG, ABNORMAL_RULE_NO, ABNORMAL_NO_BUY_TAG, ABNORMAL_NO_BUY_TONE, ABNORMAL_KIND_NEXT_DAY, ABNORMAL_TOPIC_BAN_TAG, ABNORMAL_TOPIC_BAN_TONE, EBB_TOPIC_BAN_TAG, EBB_TOPIC_BAN_TONE, TOP30_HUDDLE_RULE_NO, TOP30_HUDDLE_TAG, TOP30_HUDDLE_BLOCK_TOPIC, TOP30_HUDDLE_TONE, TOP30_HUDDLE_TOP_N, LEADER_NEAR_TOPIC_RULE_NO, LEADER_NEAR_TOPIC_NO_BUY_TAG, LEADER_NEAR_TOPIC_TONE,
R29_TOPIC_GATE_MIN_COUNT, R29_TOPIC_GATE_NO_BUY_TAG, R29_TOPIC_GATE_TONE, TVRB_ABNORMAL_NONE,
ROUNDABOUT_RULE_NO, ROUNDABOUT_BUY_TAG, ROUNDABOUT_BUY_TONE, ROUNDABOUT_BLOCK_TOPIC,
ROUNDABOUT_GRAY_TAG, ROUNDABOUT_GRAY_TONE,
NEW_CYCLE_RULE_NO, NEW_CYCLE_BUY_TAG, NEW_CYCLE_BUY_TONE, NEW_CYCLE_BLOCK_TOPIC,
NEW_CYCLE_GRAY_TAG, NEW_CYCLE_GRAY_TONE, NEW_CYCLE_PREV_BELOW, NEW_CYCLE_TODAY_MIN,
AFTER_FIRST100_RULE_NO, AFTER_FIRST100_GRAY_TAG, AFTER_FIRST100_GRAY_TONE,
AFTER_FIRST100_HOLD_TAG, AFTER_FIRST100_HOLD_TONE, AFTER_FIRST100_HOLD_BLOCK_TOPIC,
NEW_CYCLE_CONTINUE_RULE_NO, NEW_CYCLE_WINDOW_RULE_NO, NEW_CYCLE_CONTINUE_BUY_TAG,
NEW_CYCLE_CONTINUE_BUY_TONE, NEW_CYCLE_CONTINUE_GRAY_TAG, NEW_CYCLE_CONTINUE_GRAY_TONE,
NEW_CYCLE_WINDOW_END_BELOW,
// ★★ [FAKE-BREACH 2026-12-07 用户口径] 第40条的【伪破百日】限制（一字 < 2 ⇒ 当天 + 次日空仓、D+2 回旧规则）
FAKE_BREACH_MIN_YIZI, FAKE_BREACH_CASH_HEADLINE, AFTER_FAKE_BREACH_CASH_HEADLINE,
FAKE_BREACH_GRAY_TAG, FAKE_BREACH_GRAY_TONE,
// ★ [PREV-LIMITDOWN 2026-12-08 用户口径] 第四十四条「前两日跌停 + 今天竞价 ≤ −8%」的不买标签
PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG, PREV_LIMITDOWN_LOW_OPEN_TONE,
// ★ [PREV-REVERSAL 2026-12-09 用户口径] 第四十五条「抢购高潮 · 反包未封板不买」的不买标签
PREV_REVERSAL_NO_BUY_TAG, PREV_REVERSAL_NO_BUY_TONE,
// ★ [SINGLE-LIMITDOWN 2026-12-10 用户口径] 第四十六条「单日跌停 · 次日竞价低开不买」的不买标签
SINGLE_LD_NO_BUY_TAG, SINGLE_LD_NO_BUY_TONE,
// ★ [SINGLE-LD-TOPIC 2026-12-12 用户口径] 第四十七条「题材龙一单日跌停 ⇒ 同题材连带灰」标签
SINGLE_LD_TOPIC_NO_BUY_TAG, SINGLE_LD_TOPIC_NO_BUY_TONE, SINGLE_LD_TOPIC_RULE_NO,
// ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条「市龙一<100% ⇒ 11~15名补涨票」标签
RANGE30_WEAK_CATCHUP_RULE_NO, RANGE30_WEAK_CATCHUP_TAG, RANGE30_WEAK_CATCHUP_TONE,
RANGE30_WEAK_CATCHUP_BLOCK_TOPIC, RANGE30_WEAK_CATCHUP_NO_BUY_TAG, RANGE30_WEAK_CATCHUP_NO_BUY_TONE,
RANGE30_WEAK_CATCHUP_SELL_TAG,
// ★★ [SUBNEW-BAN 2026-12-24 用户口径] 第四十九条「次新股 · 上市不足一年不买」的标签 / 编号
SUBNEW_RULE_NO, SUBNEW_NO_BUY_TAG, SUBNEW_NO_BUY_TONE } from './tvrb-constants.js';
// ★★ [PREV-LIMITDOWN 2026-12-08 用户口径] 第四十四条的唯一判定 + 说明文案（纯函数，§6 一份实现）
import { judgePrevLimitDownLowOpen, prevLimitDownLowOpenNote,
  PREV_LIMITDOWN_LOW_OPEN_RULE_NO, PREV_LIMITDOWN_LOW_OPEN_MAX_TEXT,
  PREV_LD_STATUS_PREV_UNKNOWN, PREV_LD_STATUS_AUC_UNKNOWN } from './prev-limitdown-low-open.js';
// ★★ [PREV-REVERSAL 2026-12-09 用户口径] 第四十五条的唯一判定 + 说明文案（纯函数，§6 一份实现）
import { judgePrevReversalNoLimit, prevReversalNoLimitNote,
  PREV_REVERSAL_RULE_NO, PREV_REVERSAL_OPEN_MAX_TEXT,
  PREV_REV_STATUS_PREV_UNKNOWN, PREV_REV_STATUS_REV_UNKNOWN } from './prev-reversal-no-limit.js';
// ★★ [SINGLE-LIMITDOWN 2026-12-10 用户口径] 第四十六条的唯一判定 + 说明文案（纯函数，§6 一份实现）
import { judgeSingleLimitDownLowOpen, singleLimitDownLowOpenNote,
  SINGLE_LD_RULE_NO, SINGLE_LD_D1_MAX_TEXT, SINGLE_LD_AUC_MAX_TEXT,
  SINGLE_LD_STATUS_PREV_UNKNOWN, SINGLE_LD_STATUS_AUC_UNKNOWN } from './single-limitdown-low-open.js';
// ★★ [NEW-CYCLE 2026-12-02 用户口径] 第四十条【首日破百 · 新周期】的唯一判定实现（纯函数）
// ★★ [AFTER-FIRST100 2026-12-03 新增 · 2026-12-07 重修] 第四十一条【首日破百次日 · 持有/买入昨日龙】的判定（同一份文件）
import { judgeNewCycleTrigger, judgeAfterFirst100 } from './new-cycle-first100.js';
// ★★ [NEW-CYCLE-CONTINUE 2026-12-03 用户口径] 第四十二/四十三条：新周期延续（总龙 + 连板最高）
import { pickNewCycleContinue } from './new-cycle-continue.js';
// ★★ [NEW-CYCLE-TOTAL-COUNT 2026-12-12 用户口径] 第40~43条的计数口径【唯一措辞来源】：
//   合计 N 行 / 同花顺最近多板 N 只（降级）。⛔ 不在本文件各写一套「N 只」。
import { countSourceText } from './new-cycle-counts.js';
// ★★ [RULE-35 2026-11-18 用户口径] 第三十五条【30日涨幅抱团】的判定纯函数（§6 唯一实现：
//   「30日涨幅前三里与本灰色题材块同大类的、名次最靠前的那 1 只」只在这里算一次）。
import { pickTop30Huddle } from './top30-huddle.js';
// ★★ [ABNORMAL-10D 2026-11-13 用户口径] 第三十四条「监管异动」的判定层不再由本文件做分级：
//   ★ [DEV-RULE 2026-11-25 + 2026-11-26 清残留] 旧的自定义分级（按十日原始涨幅 95/97 分档）
//     **已整体删除**，本文件不再 import 任何「涨幅分级」函数。
//   官方红线数值从 deviation-rule-facts 取（阈值本体在 abnormal-deviation#DEV_THRESHOLDS，§6 一份实现）。
//   ⛔ 本文件不写任何「> 95 / > 97 / >= 100」这类字面量比较 —— 那会变成第二份规则（§6）。
import { DEV_OFFICIAL_RED_LINE_10D } from '../auction/deviation-rule-facts.js';
import { _normTopic, _sameTopicLoose, _ebbEligibleNames, _ebbBuyPickNames, _num, _pct2, _findMemberByName, _streakWord, _closeRankOf, _windowTextOf, _todayRankPhrase, _rankLabelOf, _oldTopicNameOf, _oldTopicBasisOf, _isBuyablePick } from './tvrb-utils.js';

import { formatRangePct, RULE_NO, finishBuyBlock, SELL_OUT_TAG, SELL_ACTION_TONE_OUT, HOLD_TAG } from '../decision/decision-rules.js';
import { getDragonLabel } from '../auction/dragon-rank.js';
import { readRangePct } from '../auction/range-pct-sort.js';
import { totalDragonLabel } from '../auction/range20-top5-label.js';
// ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 用户口径] 「竞价跌停」的判据只有一处实现（§6）：
//   与「涨跌停」看板 / 第三十二条龙一跌停同一份 `getAuctionLimitState`（主板 10% / 创业·科创 20% /
//   北交所 30% / ST 5%，容差 0.15）。⛔ 不在这里手写 -9.9 / -10 之类的阈值。
import { getAuctionLimitState, isMainBoardRankEligible } from '../auction/limit-up.js';
// ★★ [OFFLIST-REAL-DATA 2026-11-30 用户口径「根因2一起改，彻底改掉，我只要正确数据」]
//   「同题材 20日涨幅前十」里【不在当日 9:25 名单】的候选（`inMembers === false`），原来把
//   竞价涨幅 / 竞价量比 / 竞价占比 硬编码成 null（依据是「不在名单 ⇒ 没有客观数据」）。
//   该假设是错的：`market_metrics(scope='auction')` 覆盖整个竞价池（07-23 实测 417 行、worker 逐日采集），
//   不在名单 ≠ 没参与竞价。实证：07-23 星网锐捷（20日涨幅 81.42%、主板第 3）买点侧报「缺当日竞价量」，
//   而同一份数据在早盘竞价看板同一行的 30天补位行上写着「竞价量 394 / 昨量 21882 / 占比 2%」。
//   ⇒ 三项改读【与成员行 / 卖点侧 / 看板完全同源】的内存真相（§6 一份数据、铁律 4 两侧同源）：
//     · 卖点侧 decision-collect#_mkRow 的 `aucShare: getAuctionShare(date, nm)`；
//     · 成员行 `_dragonCandidates` 的 aucPct/aucVolRatio/aucShare 都是 `_num(...)` 后的数值形态。
//   ⛔ 十日涨幅〔9:26 口径〕与龙位【仍然没有】：那是「当日名册」的属性，⛔ 绝不拿 20日涨幅冒充。
import { getAuctionShare } from '../decision/auction-share-read.js';
import { getStockHistoryValue } from '../../data/watchlist-helpers.js';
import { pickDivergeFollowers } from '../auction/leader-divergence.js';
import { RANGE10_BACKUP_RULE_NO } from './range10-backup.js';
// ★ [AUCTION-YIZI-WAIT 2026-11-12] 竞价一字那只进买点侧时的专用标签
import { AUCTION_YIZI_WAIT_TAG } from './auction-yizi-tag.js';
// ★★ [AUTO-PICK-TOP20 2026-11-14] 「前十」的唯一定义（与「10日涨幅」toggle 那十枚标签同一常量，§6）
import { PRESENCE_TOP_N } from '../auction/presence-label.js';
// ★★ [ABN-TB 2026-11-17 用户口径] 第三十四条【延伸分支】：总龙一首次异动后的【第三天】
//   ⇒ 它所在细分题材的票一律不进买点侧（临时题材也算）。判据只有一处实现（§6）：
//   `abnormal-topic-ban.js#abnormalTopicBanHit`（整段相等认亲，⛔ 不做子串模糊）。
import { abnormalTopicBanHit } from './abnormal-topic-ban.js';
// ★★ [SINGLE-LD-TOPIC 2026-12-12 用户口径] 第四十七条的判定 + 两侧文案（纯函数，§6 一份实现）
import { judgeSingleLdTopicBan, singleLdTopicBanNote,
  SLD_TOPIC_STATUS_HIT, SLD_TOPIC_STATUS_LEADER_UNKNOWN } from './single-ld-topic-ban.js';
// ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条的判定 + 两侧文案（纯函数，§6 一份实现）
import { range30WeakCatchupBuyNote, range30WeakCatchupGrayNote, range30WeakCatchupSellNote,
  RANGE30_CATCHUP_RANK_FROM, RANGE30_CATCHUP_RANK_TO, RANGE30_WEAK_LEADER_MAX,
  RANGE30_CATCHUP_MIN_DELTA } from './range30-weak-catchup.js';
// ★★ [SUBNEW-BAN 2026-12-24 用户口径] 第四十九条【次新股不选】的唯一判定 + 文案（纯函数，§6 一份实现）
import { judgeSubNew, subNewNoBuyNote, SUBNEW_LISTING_DAYS,
  SUBNEW_STATUS_DATE_UNKNOWN, SUBNEW_STATUS_LISTING_UNKNOWN } from './sub-new-ban.js';
// ★ [ABN-TB] 题材串切段（与核心词归一同一套分隔符，§6 不另写 split）
import { splitTopicSegments } from '../topic/core-category.js';
// ★ [ABN-TB] 「买点块清单」的唯一遍历（plan.blocks + buy 八槽 + 六个独立通道）——
//   ⛔ 本文件不手写枚举：历史上「新槽位忘了加进枚举」已经踩过多次（见 plan-live-overlay 头注释）。
import { eachBuyBlock } from './plan-live-overlay.js';


/**
 * 【昨日二次确认退潮题材 · 买点侧覆盖式改写】（[EBB-D1] 第二十六条的后处理，范式与
 * _applyEbbBuyRules / _applyCashAlertBuyRules 完全同一套 —— ⛔ 绝不去改 finishBuyBlock 内部）。
 *
 * 用户口径：题材【不删、照常列出】（「不用去掉，其它题材不变」），但：
 *   · 动作标签一律换成【退潮不买】（与退潮日同一枚标签 —— 语义同源：题材在退潮，不买）；
 *   · 行尾【持有】/ 仓位槽清空（同一天不可能既「禁入」又「持有」）；
 *   · 逐行说明写明原因（判定可追溯，§10）；
 *   · ⛔ 客观数据一行不动；卖点侧一行不动（用户本轮只说买点侧）。
 *
 * 视觉：整块灰化【不在本函数里做】—— 本函数只在块上挂 `prevEbbGray = true` 旗子，
 *   视图层给该块挂 `.tvrb-prev-ebb-gray`（与 .tvrb-buy-list.tvrb-ebb 同一套灰化值，
 *   ⛔ 不新造第二套灰化视觉；只灰这一个题材块，其它题材块不灰 —— 与整段灰化刻意不同）。
 *
 * ★ 它必须排在退潮 / 分歧 / 空仓提醒三条改写【之后】（调用方保证）：本规则是「按题材」的
 *   覆盖式后处理，优先级解释写进行内说明（它比前三条更具体 —— 针对的是昨日已二次确认的题材）。
 *
 * @param {Array} blocks buildTopicVolRatioPlan 的入选题材块数组（每块含 picks / notes）
 * @param {{topic:string, leaderName:string, since:string}|null} prevSecondEbb
 *        secondEbbTopicOfPrevDay 的返回；null ⇒ 零副作用（§11）
 * @param {(raw:string)=>string} [coreRes] ★ [CORE-CAT 2026-10-22] 题材大类归一函数 ——
 *        块上是细分串（「文化传媒」）、prevSecondEbb.topic 是大类（「AI应用」）⇒ 必须按大类认亲，
 *        ⛔ 不能逐字比较（否则第二十六条在题材名漂移那天静默失效）。
 */
export function _applyPrevEbbSecondNoBuy(blocks, prevSecondEbb, coreRes) {
  if (!prevSecondEbb || !prevSecondEbb.topic) return;
  const topic = String(prevSecondEbb.topic).trim();
  const lead = '【' + topic + '】昨日已【二次确认退潮】' +
    (prevSecondEbb.since ? ('（该次退潮事件自 ' + prevSecondEbb.since + ' 起）') : '') +
    ' ⇒ 第二十六条：题材退潮次日禁止买入。';
  (blocks || []).forEach(function(b) {
    if (!b) return;
    const bt = String((b.block && b.block.topic) || b.topic || '').trim();
    if (!_sameTopicLoose(bt, topic, coreRes)) return;
    b.prevEbbGray = true;                   // ★ 视图层据此给该块挂灰化类（只灰这一个题材块）
    if (!Array.isArray(b.notes)) b.notes = [];
    (b.notes).push('⚠️ ' + lead + '本题材今天【不参与买入】—— 即使它平均竞价量比排名靠前' +
      '（风险很高）；股票照常列出供参考（灰化显示），原本的买点信号一律作废，其它题材不变。');
    (b.picks || []).forEach(function(p) {
      if (!p || !p.name) return;
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = EBB_NO_BUY_TAG;      // ★ 覆盖式：与退潮日同一枚标签（语义同源）
      p.buyActionTone = EBB_NO_BUY_TONE;
      p.actionNote = lead +
        '本股今天【不开新仓】—— 原本的【' + HOLD_TAG + '】/ 竞价买 / 尾盘买 / 先卖后买 等买点信号' +
        '一律作废。（等题材重新走强 —— 总龙复牌 / 竞价占比回升 / 平均量比回来 —— 再看买点。）';
    });
  });
}

/**
 * ══ [LEADER-LIMITDOWN 2026-11-02 用户口径] 第三十二条 · 买点侧改写：题材龙一竞价跌停 ══════════
 *
 * 用户原话：「排名第一的题材……题材内龙一如果跌停，就不要选」（判据长注释见
 *   TOPIC_LEADER_LIMITDOWN_RULE_NO 那一段）。
 *
 * 只改写【那一个题材块】（按题材名精确认亲，⛔ 不是按块序号 —— 块序号在删块 / 顺延之后不可靠）：
 *   · 每只票的动作标签 ⇒【龙一跌停不买】，仓位槽 / 行尾【持有】清空；
 *   · 块上挂 `leaderLimitDownGray = true`（= 视图层可据此灰化；与 prevEbbGray 同一范式）；
 *   · ⛔ 客观数据一行不动（十日涨幅 / 涨幅 / 量比 / 占比 / 龙标 / 连板 / 封单照常）；
 *   · ⛔ 卖点侧一行不动（用户本轮只谈买点侧）。
 *
 * ⛔ 与 _applyCashAlertBuyRules / _applyEbbBuyRules 同一范式（先按原口径算完，再覆盖那三处），
 *   ⛔ 绝不改 finishBuyBlock 内部（决策看板共用，§6）。
 *
 * @param {Array} blocks buildTopicVolRatioPlan 的入选题材块数组（每块含 picks / notes）
 * @param {{topic:string, name:string, aucPctText:string, avgText:string, count:number}|null} ld
 *        out.leaderLimitDown；null ⇒ 零副作用（§11）
 */
export function _applyLeaderLimitDownNoBuy(blocks, ld) {
  if (!ld || !ld.topic) return;
  const lead = '【' + ld.topic + '】的龙一【' + ld.name + '】9:25 竞价涨幅 ' + (ld.aucPctText || '—') +
    ' = 【竞价跌停】⇒ 第三十二条：题材内最强的那只都被摁在跌停板上（也买不进）⇒ 本题材今天不选股。';
  (blocks || []).forEach(function(b) {
    if (!b) return;
    const bt = String((b.block && b.block.topic) || b.topic || '').trim();
    if (bt !== String(ld.topic).trim()) return;
    b.leaderLimitDownGray = true;         // ★ 视图层据此给该块挂灰化类（只灰这一个题材块）
    if (!Array.isArray(b.notes)) b.notes = [];
    b.notes.push('⚠️ ' + lead + '原本的买点信号（竞价买 / 尾盘买 / 先卖后买 …）一律作废；' +
      '股票照常列出供参考，原本的【' + HOLD_TAG + '】也一并取消。' +
      '今天的买点在下面那段【' + TOPIC_LEADER_LIMITDOWN_TAG + '】里（市场总龙一）。');
    (b.picks || []).forEach(function(p) {
      if (!p || !p.name) return;
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = TOPIC_LEADER_LIMITDOWN_NO_BUY_TAG;
      p.buyActionTone = TOPIC_LEADER_LIMITDOWN_NO_BUY_TONE;
      p.actionNote = lead +
        '本股今天【不开新仓】—— 原本的【' + HOLD_TAG + '】/ 竞价买 / 尾盘买 / 先卖后买 等买点信号' +
        '一律作废。（等这个题材重新走强 —— 龙一不再跌停、竞价占比回升 —— 再看买点。）';
    });
  });
}

/**
 * 【第二十九条 · 第二题材量比不达标 ⇒ 灰块】（覆盖式后处理 —— ⛔ 绝不去改 _buildBlock / finishBuyBlock 内部）
 *
 * ★★ [TOPIC-INNER-SELECT 2026-11-17 用户口径]
 *   用户原话：「文投控股也是ai应用的啊，为什么不选？……如果他平均量比不符合，10日涨幅前十
 *     又没有票，就是灰色块。」
 *
 * 旧口径（2026-10-24 ~ 11-16，**已废除**）：第二题材量比 < 25 ⇒ 整块删除（`_dropSecondBlockSlot`）。
 * 新口径：只有「在该题材内按十日涨幅前十选不出任何合格票」时才落到这里 ——
 *   而且**不再删块**：块照常列出（用户要能看见「今天这个题材被调出来了、为什么不能买」），
 *   整块灰化 + 每只票改挂【题材量比不达标 · 不开新仓】。
 *
 * ⛔ 与 _applyLeaderLimitDownNoBuy 同一范式（先按原口径算完，再覆盖那三处）：
 *   ① `b.topicVolWeakGray = true` ⇒ 视图层给该块挂灰化类（只灰这一个题材块）；
 *   ② picks 的 position / holdTag 清空（今天不买 ⇒ 也就不存在「持有」）；
 *   ③ buyActionTag / buyActionTone 覆盖成「不开新仓」。
 * ⛔ 保留一切【客观数据】（十日涨幅 / 竞价涨幅 / 量比 / 占比 / 龙标）—— 灰化只讲「今天怎么买」。
 *
 * @param {Array} blocks buildTopicVolRatioPlan 的入选题材块数组
 * @param {object|null} info `{ topic, avgText, whyText, count, slots, hitsText }`；null ⇒ 零副作用（§11）
 */
export function _applySecondTopicVolWeakNoBuy(blocks, info) {
  if (!info || !info.topic) return;
  const lead = '【第' + RANGE10_BACKUP_RULE_NO + '条 · 题材量比不达标】排名第二的入选题材【' +
    info.topic + '】平均竞价量比 ' + (info.avgText || '—') + ' ＜ ' + TVRB_CASH_ALERT_AVG_VR +
    '（门槛），按口径要改成【在本题材内按十日涨幅前十选票】，但' +
    (info.whyText || '当日十日涨幅前十没有一只本题材的票') +
    ' ⇒ 本题材今天【选不出票】= 灰色块：题目照常列出、整块灰化、今天不买。';
  (blocks || []).forEach(function(b) {
    if (!b) return;
    const bt = String((b.block && b.block.topic) || b.topic || '').trim();
    if (bt !== String(info.topic).trim()) return;
    b.topicVolWeakGray = true;            // ★ 视图层据此给该块挂灰化类（只灰这一个题材块）
    if (!Array.isArray(b.notes)) b.notes = [];
    b.notes.push('⚠️ ' + lead +
      '（等这个题材重新放量、或它的票重新进入十日前十，再看买点。）' +
      'ℹ️ 【与第四·d 的分工】第四·d 只管【平均量比达标的大题材】里那第二只票（未进十日涨幅主板前十 ⇒ 只灰那一只）；' +
      '本题材是【平均量比不达标】⇒ 按原口径整块灰（优先级更高），与第四·d 无关。');
    (b.picks || []).forEach(function(p) {
      if (!p || !p.name) return;
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = SECOND_TOPIC_VOLWEAK_NO_BUY_TAG;
      p.buyActionTone = SECOND_TOPIC_VOLWEAK_NO_BUY_TONE;
      p.actionNote = lead;
    });
  });
}

/**
 * 【第四·d · 大题材第二只十日涨幅卡】买点侧覆盖（⛔ 绝不去改 finishBuyBlock 内部）。
 *
 * 用户原话：「大题材的第 2 只票……再收紧下规则，龙二如果没有进 10 日涨幅前 10 就灰掉，
 *   也就是不能买」「判不出，算灰的，但要有提醒」「不延顺，只留龙一」。
 *
 * 为什么是后处理：`_buildBlock` 只挂 `p.bigSecondR10NoBuy` 事实，买点标签由
 *   `finishBuyBlock` 算 —— 必须在它【之后】覆盖，否则会被它覆盖回来（与
 *   `_applySecondTopicVolWeakNoBuy` / `_applyDeviationNearRule` 同一范式）。
 *
 * 只改【这一行】：`noBuyRowGray` + 标签 + 说明 + 清仓位 / 持有；⛔ 不动同块第一只、不动客观数据。
 *
 * @param {Array} blocks buildTopicVolRatioPlan 的入选题材块数组
 * @returns {Array<string>} 被灰掉的股票名（plan 层据此从 buyNames 剔除）
 */
export function _applyBigSecondR10NoBuy(blocks) {
  const names = [];
  (blocks || []).forEach(function(b) {
    if (!b || !Array.isArray(b.picks)) return;
    b.picks.forEach(function(p) {
      if (!p || !p.name || !p.bigSecondR10NoBuy) return;
      const g = p.bigSecondR10NoBuy;
      const text = String(g.text || '9:26 竞价口径').trim();
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = BIG_SECOND_R10_NO_BUY_TAG;
      p.buyActionTone = BIG_SECOND_R10_NO_BUY_TONE;
      // ★ [ROW-GRAY] 只灰这一行（视图既有 .tvrb-row-nobuy-gray），⛔ 不灰整个题材块。
      p.noBuyRowGray = true;
      p.actionNote = '【第四·d · 大题材第二只十日涨幅卡】本股是本题材（数量 > ' + TVRB_MID_MAX +
        ' 只）入选的【第二只】，' + (g.judge === 'out'
          ? ('当天十日涨幅〔' + text + '〕主板排第 ' + g.rank + ' 名，没进前十（含第 10 名）')
          : ('当天十日涨幅〔' + text + '〕主板名次【判不出】（整表没读到 / 它不在主板榜）')) +
        ' ⇒ 按规则【灰掉、今天不买】（判不出同样不能当成达标），⛔ 不延顺、不换下一只，' +
        '本题材实际只买第一只。' + (g.judge === 'out' ? '' : '数据到货后自动重判。');
      names.push(String(p.name).trim());
    });
  });
  return names;
}

/**
 * 【第四·d · 卖点侧说明同步】（铁律 4：买点说「不买」，卖点就不能还标【持有】）。
 *
 * 机制：plan 层已把这几个名字从 `buyNames` 剔除 ⇒ `buildSellPlan` 不会因「今天又进买点」
 *   给出【持有】。本函数只补【说明】，讲清「为什么不标持有」，⛔ 不改分组 / 不删行。
 *   已被更高优先级改写过的行（第三十六条「异动卖」）不再追加 —— 那一行的动作本来就该覆盖。
 *
 * @param {object} out 计划对象（`out.sell` 已产出）
 * @returns {number} 被追加说明的行数
 */
export function _applyBigSecondR10SellNote(out) {
  if (!out || !Array.isArray(out.sell) || out.sell.length === 0) return 0;
  const names = new Set();
  (out.blocks || []).forEach(function(b) {
    (b && Array.isArray(b.r10SecondNoBuyNames) ? b.r10SecondNoBuyNames : []).forEach(function(n) {
      const nm = String(n || '').trim();
      if (nm) names.add(nm);
    });
  });
  if (names.size === 0) return 0;
  let n = 0;
  out.sell.forEach(function(g) {
    (g && Array.isArray(g.items) ? g.items : []).forEach(function(it) {
      if (!it || !it.name) return;
      if (!names.has(String(it.name).trim())) return;
      if (it.devRuleStage) return;   // 第三十六条「异动卖」优先级更高，说明已写明原因
      const lead = '【第四·d · 大题材第二只十日涨幅卡】买点侧本日已把这只票灰掉' +
        '（大题材第二只未进十日涨幅主板前十 / 名次判不出 ⇒ 不买）⇒ 卖点侧【不标【' + HOLD_TAG +
        '】】，按本行原卖点动作执行。';
      it.actionNote = String(it.actionNote || '').trim()
        ? (lead + ' ' + String(it.actionNote))
        : lead;
      n++;
    });
  });
  return n;
}

/**
 * 【退潮首日 · 卖点改写】（覆盖式后处理 —— ⛔ 绝不去改 buildSellPlan 内部）。
 *
 * 为什么是「后处理」而不是「改 buildSellPlan」：那个函数是【决策看板与本看板共用的同一份实现】
 * （§6 红线），在它里面加本看板专有的分支，等于给决策看板也加了一条它不该有的规则。
 * 于是：先让它按原口径算完，再由本函数【覆盖】本看板需要改的那两枚字段
 * （`sellActionTag` / `sellActionTone` —— 它们在本看板卖点行的标签优先级里最高，见 TvrbSellBlock.vue）。
 *
 * ⛔ 保留一切【客观数据】：十日涨幅 / 竞价涨幅 / 量比 / 占比 / 龙标 / 名次变化 / 连板 / 封单额
 *   —— 退潮只改「今天怎么卖」，不篡改行情事实。
 * ⛔ 停牌票【照旧改写】：本文件是纯函数、读不到停牌事实（判定只有 suspend.js 一处，§6），
 *   而「它卖不掉」这件事由【停牌】小标 + 第十九轮的去色 CSS 表达，不在这里再判一遍。
 *
 * @param {Array} sell buildSellPlan 的返回（题材分组数组，每组含 items）
 * @param {object|null} ebb detectEbbDay 的返回
 * @param {Set<string>|null} [keepNames] [EBB-R20b] 额外放行集（二次确认 + 常规选股时 = 今日买点名单；
 *        缺省 null ⇒ 行为逐字不变）—— 与「卖点候选放行」同一不变式：今天要买的票不清仓
 */
export function _applyEbbSellRules(sell, ebb, keepNames) {
  if (!ebb) return;
  const elig = _ebbEligibleNames(ebb);
  const buyPicks = _ebbBuyPickNames(ebb);
  // ★ [EBB-R20b 2026-10-20] 可选放行集（缺省 null ⇒ 行为逐字不变，§11）：
  //   二次确认退潮 + 常规选出了补涨题材时 = 【今日买点名单】—— 这些票今天真要买，
  //   若昨天买过（在卖点候选里），保持 buildSellPlan 自己的结论（持有 / 先卖后买），
  //   ⛔ 不改写成【竞价卖】（同一天不可能既「今天要买」又「竞价清仓」—— 与替补放行同一不变式）。
  if (keepNames) keepNames.forEach(function(n) { buyPicks.add(n); });
  const topicText = ebb.leaderTopic || '—';
  const lead = '【' + ebb.phaseTitle + '】市场总龙【' + ebb.leaderName + '】（' + topicText +
    '，20日涨幅 ' + ebb.leaderPctText + '）' + ebb.whyText + ' ⇒ 题材退潮：';

  (sell || []).forEach(function(g) {
    (g.items || []).forEach(function(it) {
      if (!it || !it.name) return;
      const name = String(it.name);
      // ★ [EBB-R8 2026-10-14] 放行【今天的替补买点】（[EBB-R20] 起为 ≤2 只）：
      //   它们如果同时在卖点侧（昨天买过），按本文件退潮口径本来会被改成【竞价卖】——
      //   那就与买点侧的【退潮替补买】正面矛盾（同一天不可能既「今天要买」又「竞价清仓」）。
      //   ⇒ 它们保持 buildSellPlan 自己的结论（今天又进买点 ⇒ 持有）：留着，并在开盘买点加仓。
      if (buyPicks.has(name)) return;
      if (elig.has(name)) {
        const isSib = (name === ebb.siblingName);
        it.sellActionTag = EBB_PICK_TAG;      // ★ 覆盖式：优先级最高的那一枚
        it.sellActionTone = EBB_PICK_TONE;
        it.holdTag = '';                      // 与「看分笔卖」互斥（原口径的持有 / 先卖后买让路）
        it.buyActionTag = '';
        it.buyActionTone = '';
        // 卖点节奏提示（深低开盯盘 / 立刻出…）以【占比】为前提，与「看分笔卖」是两套口径 ⇒ 撤掉
        it.sellHint = null;
        it.actionNote = lead +
          (isSib
            ? ('本股是【' + (ebb.siblingLabel || '') + '同题材可用龙位】（' + topicText +
               ' 里龙位最靠前、且非竞价一字 / 非停牌的票）')
            : ('本股是【市场总龙二】（昨日十日涨幅第二 ' + ebb.secondPctText + '，' +
               (ebb.secondTopic || '—') + ' 的龙一）')) +
          ' ⇒ 允许【' + EBB_PICK_TAG + '】：9:25 不竞价卖，等 9:30~9:31 点开【分笔成交】看结论 —— ' +
          '提示【冲高卖】就等冲高再清、提示【立刻卖】就直接止损。' +
          '（本档【不看本股自己的占比】，也不看它原本是【' + HOLD_TAG + '】还是【' + SELL_OUT_TAG +
          '】—— 退潮日只按「是不是那两只有资格等开盘卖的票」二分。）';
      } else {
        it.sellActionTag = SELL_OUT_TAG;      // ★ 其余一律竞价卖（用户拍板：连【持有】也一起改）
        it.sellActionTone = SELL_ACTION_TONE_OUT;
        it.holdTag = '';
        it.buyActionTag = '';
        it.buyActionTone = '';
        it.sellHint = null;
        it.actionNote = lead +
          ('本股不是【同题材可用龙位】、也不是【市场总龙二】 ⇒ 一律【' + SELL_OUT_TAG +
           '】：开盘就走，降低风险。' +
           '（退潮日【不看占比】、也不因它原本标【' + HOLD_TAG + '】而留下。）');
      }
    });
  });
}

/**
 * 【退潮日 · 买点侧替补（≤2 只）】构造（第八轮建立 · [EBB-R20 2026-10-20 用户口径] 本轮升级）。
 *
 * 用户口径（本轮原话）：「从20日涨幅中的总龙一到总龙五选出两只排名靠前的。而且是不同总龙一题材的
 *   股票……也就是从这五只中，要判断是不是创业板，科创板，北交所等非主板的股票，如果是先排除，
 *   剩下的看是不是和总龙一是同题材，是也排除，剩下的就选排名靠前的那两只。」
 * （替补名单与五只去留由采集层 _ebbCtxOf 选好 / 留痕，本函数只负责【组装成可渲染的买点块】。）
 *
 * 产出 = 一个【常规买点块】（形状与 _buildBlock 完全一致）里放替补的 1~2 只票 ——
 *   ⇒ 它可以直接喂给 TvrbBuyBlock 渲染，也可以进 `buy.ebbSecond` 槽位让四个装饰器统一挂客观数据
 *   （量比趋势 / 名次变化 / 封单额 / 停牌标记，见 decision-collect#_buyBlocksOf）。
 *
 * ⚠️ 顺序（决定了本函数里那两次「覆盖」的必要性）：
 *   ① 先 `finishBuyBlock` —— 它不是用来给动作标签的，而是为了把【客观数据 + 原始买点信号】
 *      （竞价涨幅徽标 / 占比 + 门槛 / 量比方向 / 仓位 / 持有 / 逐行说明）一次算齐；
 *   ② 再【覆盖】动作标签为【退潮替补买】（用户明确要专属标签）并把原始信号写进行内说明
 *      —— 覆盖而不改写逻辑：占比达标与否这条结论一枚不丢，只是换了标签的外观。
 *   ⛔ 绝不改 finishBuyBlock 内部（那是决策看板与本看板共用的实现，§6 红线）。
 *
 * ⚠️ 为什么 `block.block` 用【合成的题材头】而不是替补票所在的真实题材块：
 *   真实题材块的 `rank` 是「题材排名圆点」，挂在这一行上会被读成本行的名次；
 *   而且本行第一行标题要写清楚它是什么（退潮替补 / 20日涨幅总龙一~五里选出来的），不是某个题材。
 *   ⚠️ `members` 放【真实成员行】—— `finishBuyBlock` 的徽标反查（_decorateAucBadge）
 *     要按名字从 members 里取 aucPct / aucShare / volRatioDelta / code。
 *   ⚠️ 替补票【不在今日列表】（20日补位票 / 停牌票）时拿不到成员行 ⇒ 该行照样给出
 *     （名字 / 代码 / 20日涨幅 / 总龙N 都是采集层的事实），只是少几个竞价徽标，并在说明里如实标注。
 *
 * @param {object} ebb detectEbbDay 的返回（必须 buyPicksOn=true）
 * @param {Array} list rankDecisionTopics 的返回 —— 用来找替补票的【真实成员行】（含代码 / 占比 / 量比）
 * @param {object} fOpts finishBuyBlock 的入参（与正常题材块同一份，保证标记口径一致）
 * @returns {object|null} 常规买点块；一只替补都没有 ⇒ null（§10 不猜）
 */
export function _buildEbbPicksBlock(ebb, list, fOpts) {
  if (!ebb || !ebb.buyPicksOn || !Array.isArray(ebb.buyPicks) || ebb.buyPicks.length === 0) return null;
  const picks = [];

  // 真实成员行：先按【它所属题材块】找（同名的其它题材成员不存在），找不到再全题材按名字兜一次
  const _memberOf = function(name, topic) {
    let member = null;
    (list || []).forEach(function(b) {
      if (member) return;
      if (topic && String(b && b.topic || '').trim() !== topic) return;
      (b.members || []).forEach(function(m) {
        if (!member && m && String(m.name || '').trim() === name) member = m;
      });
    });
    if (!member) {
      (list || []).forEach(function(b) {
        if (member) return;
        (b.members || []).forEach(function(m) {
          if (!member && m && String(m.name || '').trim() === name) member = m;
        });
      });
    }
    return member;
  };

  const members = [];
  ebb.buyPicks.forEach(function(p, idx) {
    const member = _memberOf(p.name, p.topic);
    if (member && !members.some(function(m) { return m && m.name === p.name; })) members.push(member);
    picks.push({
      seq: idx + 1,
      name: p.name,
      dragonLabel: p.label,
      dragonRank: null,
      pct: p.pct,
      // 代码优先取采集层给的（与 members 同一个值，§6 只搬运）
      code: p.code || String((member && member.code) || '').trim(),
      pctText: p.pctText,
      // ⚠️ 预置：_decorateAucBadge 之前 _markHold 要读它（与 _buildBlock 同一做法）；
      //    替补票不在今日列表 ⇒ member 为 null ⇒ 只能按缺数据处理（§10 不猜）
      aucShare: member ? _num(member.aucShare) : null,
      position: ''
    });
  });

  const namesText = ebb.buyPicks.map(function(p) {
    return '【' + (p.label || '') + p.name + '】（' + (p.topic || '—') + '，20日涨幅 ' + p.pctText + '）';
  }).join('、');

  const notes = [
    '⚠️ 本行【不是】题材选股的结果，而是【' + ebb.phaseTitle + '的退潮替补】：市场总龙【' + ebb.leaderName + '】' +
      ebb.whyText + ' ⇒ 买点侧只留替补（总龙自己今天不买）。',
    '【替补怎么选】= 从【20日涨幅】的总龙一到总龙五里：先排非主板（创业板/科创板/北交所），' +
      '再排与总龙一同题材，剩下的取排名最靠前的前两只 —— 本日 = ' + namesText + '。',
    (ebb.buyTrailText ? ('五只去留（判定可追溯）：' + ebb.buyTrailText + '。') : ''),
    '⚠️ 涨幅口径 = 【当日 20日涨幅】（与「20日涨幅」toggle 的总龙一~五同一列）——' +
      '停牌票按它自己的交易日回溯、靠补位照样进榜，这正是总龙用 20日口径的原因。'
  ].filter(function(s) { return !!s; });
  if (ebb.buySecondTrouble) notes.push(ebb.buySecondTrouble);

  const block = {
    // ── ① 决策看板形状的字段（finishBuyBlock / 装饰器要读的）──
    block: {
      topic: '退潮替补 · ' + (ebb.leaderTopic || '—'),
      rank: null,          // ⛔ 不给圆点：本行不是题材排名
      count: null,
      yiziCount: null,
      // ★ 真实成员行 —— 徽标 / 占比 / 量比方向 / 代码都从它反查（见函数头注释）
      members: members
    },
    rankWord: '',
    pickRank: null,
    reason: ebb.phaseTitle + '【退潮替补】：' + namesText +
      ' —— 总龙【' + ebb.leaderName + '】' + ebb.whyText +
      ' ⇒ 今天只买这 ' + ebb.buyPicks.length + ' 只替补（其余入选票一律【' + EBB_NO_BUY_TAG + '】）',
    mode: 'ebb',
    ruleNo: EBB_SECOND_RULE_NO,
    isCandidate: false,
    candidateTag: '',
    qualified: true,
    notQualifiedText: '',
    picks: picks,
    notes: notes,

    // ── ② 本看板自己的平铺字段（组件直接读）──
    topic: '退潮替补 · ' + (ebb.leaderTopic || '—'),
    rank: null,
    count: null,
    yiziCount: null,
    avgVolRatio: null,
    avgVolRatioText: '',
    tier: 'ebb',
    pickCount: 0,
    rangeText: '',
    skippedNames: [],
    // ★ 供视图判断「这是退潮替补那一行」（避免模板靠 tier 字符串比较，§21）
    isEbbSecond: true
  };

  // ① 让它按决策看板的同一份实现把【客观数据 + 原始买点信号】算齐
  finishBuyBlock(block, fOpts);
  // ② 再覆盖动作标签为专属的【退潮替补买】（用户拍板），并原始信号原文留进行内说明
  const lead = '【' + ebb.phaseTitle + ' · 退潮替补】市场总龙【' + ebb.leaderName + '】' + ebb.whyText +
    ' ⇒ 今天买点侧只有替补这几只（【' + EBB_SECOND_BUY_TAG + '】）：';
  (block.picks || []).forEach(function(p) {
    const me = ebb.buyPicks.filter(function(x) { return x.name === p.name; })[0] || null;
    const rawTag = p.buyActionTag || '';
    const rawNote = p.actionNote || '';
    p.buyActionTag = EBB_SECOND_BUY_TAG;      // ★ 覆盖式：本行唯一那枚标签
    p.buyActionTone = EBB_SECOND_BUY_TONE;
    p.holdTag = '';                           // 与「今天要买」互斥（原本的持有 / 先卖后买让路）
    p.position = '';
    p.actionNote = lead + '它是【' + ((me && me.label) || '') + p.name + '】= 20日涨幅全市场排名第 ' +
      ((me && me.rank20) || '—') + ' 的替补（' + ((me && me.pctText) || '') +
      '，' + ((me && me.topic) || '—') + '）。' +
      (rawTag ? ('它的常规买点信号是【' + rawTag + '】——' + (rawNote || '')) : '') +
      (me && me.trouble ? (' ' + me.trouble) : '') +
      ' 退潮日不按常规买点罗列：只留替补这几只，其余入选票一律【' + EBB_NO_BUY_TAG + '】（灰色）。';
  });
  return block;
}

/**
 * 【退潮首日 · 买点改写】（覆盖式后处理 —— ⛔ 绝不去改 finishBuyBlock 内部）。
 *
 * 用户口径（2026-10-13 第六轮）：「退潮当天，只有卖没有买」「新华文轩买点侧还标有 持有 竞价买，
 *   应该标的是，『退潮不买』」。
 *
 * 为什么是「后处理」：finishBuyBlock 是【决策看板与本看板共用的同一份实现】（§6 红线），
 *   在它里面加本看板专有的分支，等于给决策看板也加了一条它不该有的规则。
 *   于是：先让它按原口径算完，再由本函数【覆盖】买点行上那几枚「买」的字段。
 *
 * 覆盖的三处（模板 TvrbBuyBlock.vue 里买点行上所有「买」的出口，一个不漏）：
 *   · `p.buyActionTag` / `p.buyActionTone` —— 竞价买 / 尾盘买 / 先卖后买 / 下杀买 / 补涨 / 龙一字持有
 *     ⇒ 一律换成【退潮不买】；
 *   · `p.holdTag` —— 行尾【持有】（今天又进买点）
 *   · `p.position` —— 仓位槽（本看板只有「昨天真买过 ⇒ 持有」会落在这里）
 * ⛔ 只动这三处；题材级的【昨有买入】/【N 次入选】是【历史统计标记】而不是「今天的买点动作」，
 *   保留不动（用户「其它不变」）。
 * ⛔ 一切【客观数据】照旧：十日涨幅 / 竞价涨幅 / 竞价量比 / 占比 / 龙标 / 名次变化 / 连板 / 封单额
 *   —— 退潮只改「今天买不买」，不篡改行情事实。
 * ⛔ 停牌票【照旧改写】：停牌事实由【停牌】小标 + 去色 CSS 表达（判定只有 suspend.js 一处，§6），
 *   本纯函数不重复判一遍。
 *
 * @param {Array} blocks buildTopicVolRatioPlan 的入选题材块数组（每块含 picks）
 * @param {object|null} ebb detectEbbDay 的返回
 */
export function _applyEbbBuyRules(blocks, ebb) {
  if (!ebb) return;
  const topicText = ebb.leaderTopic || '—';
  const lead = '【' + ebb.phaseTitle + '】市场总龙【' + ebb.leaderName + '】（' + topicText +
    '，20日涨幅 ' + ebb.leaderPctText + '）' + ebb.whyText +
    ' ⇒ 判定为【' + ebb.phaseTitle + '】（题材退潮：总龙停牌 / 占比不符 ⇒ 整个题材的股票预期走势差）。' +
    '题材退潮【今天不买】：';
  (blocks || []).forEach(function(b) {
    (b.picks || []).forEach(function(p) {
      if (!p || !p.name) return;
      p.position = '';                      // 仓位槽（本看板此处只会是【持有】）
      p.holdTag = '';                       // 行尾【持有】
      p.buyActionTag = EBB_NO_BUY_TAG;      // ★ 覆盖式：买点行上唯一那枚「买」的标签
      p.buyActionTone = EBB_NO_BUY_TONE;
      p.actionNote = lead +
        '本股今天【不开新仓】—— 退潮日除【' + EBB_SECOND_BUY_TAG + '】替补外没有其它买点，' +
        '原本的【' + HOLD_TAG + '】/ 竞价买 / 尾盘买 / 先卖后买 等买点信号一律作废。' +
        '（等题材重新走强 —— 总龙复牌 / 竞价占比回升 / 平均量比回来 —— 再看买点。）';
    });
  });
}

/**
 * 【空仓提醒 · 买点改写】（覆盖式后处理 —— ⛔ 绝不去改 finishBuyBlock 内部）。
 *
 * 用户口径（2026-10-16 第十六轮原话）：
 *   「题材量比有这个提示时：⚠️ 今日建议空仓 · 不开仓……这个提示下的买点侧，全部变成灰色
 *     （卖点侧不变），买点侧股票标签改成"分歧日不买"。那个灰色的样式类似 10月13日的退潮首日
 *     那个买点侧整版灰色，你可以参考下。其它不变。」
 *
 * 判据 = `cashAlert.show`（= 能入选的排名第一题材 平均竞价量比 < TVRB_CASH_ALERT_AVG_VR）。
 *   ⛔ 本函数【只读】cashAlert 那个已算好的对象，⛔ 绝不自己去重算一遍量比门槛（§6 判据唯一）。
 *
 * 与 _applyEbbBuyRules 同一范式（先按原口径算完，再【覆盖】买点行上那几枚「买」的字段）：
 *   · `p.buyActionTag` / `p.buyActionTone` —— 竞价买 / 尾盘买 / 先卖后买 / 下杀买 / 补涨 / 龙一字持有
 *     ⇒ 一律换成【分歧日不买】；
 *   · `p.holdTag` —— 行尾【持有】（今天又进买点）
 *   · `p.position` —— 仓位槽（本看板只有「昨天真买过 ⇒ 持有」会落在这里）
 * ⛔ 只动这三处；题材级的【昨有买入】/【N 次入选】是【历史统计标记】而不是「今天的买点动作」，保留不动。
 * ⛔ 一切【客观数据】照旧：十日涨幅 / 竞价涨幅 / 竞价量比 / 占比 / 龙标 / 名次变化 / 连板 / 封单额
 *   —— 空仓提醒只改「今天买不买」，不篡改行情事实。
 * ⛔ 【卖点侧】一行不动（用户「卖点侧不变」）。
 * ⛔ 【整段灰化】不在本函数里做：视觉由视图层挂同一个 `.tvrb-ebb` 类表达
 *   （与退潮首日【完全同一套】灰化视觉，用户「你可以参考下」，⛔ 不新造第二套 CSS）。
 * ⛔ 停牌票【照旧改写】：停牌事实由【停牌】小标 + 去色 CSS 表达（判定只有 suspend.js 一处，§6），
 *   本纯函数不重复判一遍。
 *
 * ★ 优先级（★ 调用方保证，见 buildTopicVolRatioPlan）：退潮首日 > 空仓提醒。
 *   两者【可能同时成立】（退潮日的空仓标语本来就是走退潮口径）⇒ 退潮首日走【退潮不买】，
 *   本函数只在【非退潮日】命中空仓提醒时才介入。
 *
 * @param {Array} blocks buildTopicVolRatioPlan 的入选题材块数组（每块含 picks）
 * @param {object|null} cashAlert buildCashAlert 的返回（show=false ⇒ 直接返回，⛔ 零副作用）
 */
export function _applyCashAlertBuyRules(blocks, cashAlert) {
  if (!cashAlert || !cashAlert.show) return;
  const lead = '【空仓提醒】能入选的排名第一题材【' + cashAlert.topic + '】平均竞价量比 ' +
    cashAlert.avgVolRatioText + ' ＜ ' + cashAlert.threshold +
    ' ⇒ 题材退潮（最强的题材量比都这么低，当天什么票都容易走弱）· 分歧日：';
  (blocks || []).forEach(function(b) {
    (b.picks || []).forEach(function(p) {
      if (!p || !p.name) return;
      p.position = '';                        // 仓位槽（本看板此处只会是【持有】）
      p.holdTag = '';                         // 行尾【持有】
      p.buyActionTag = CASH_NO_BUY_TAG;       // ★ 覆盖式：买点行上唯一那枚「买」的标签
      p.buyActionTone = CASH_NO_BUY_TONE;
      p.actionNote = lead +
        '本股今天【不开新仓】—— 分歧日的买点信号一律作废，原本的【' + HOLD_TAG + '】/ 竞价买 / ' +
        '尾盘买 / 先卖后买 等买点信号不再作数。' +
        '（等题材重新走强 —— 平均竞价量比回到 ' + TVRB_CASH_ALERT_AVG_VR + ' 以上 —— 再看买点。）' +
        '⚠️ 下方股票仍按原规则【照常列出】，供你参考。';
    });
  });
}

/**
 * ══ [ABNORMAL-10D 2026-11-13 用户口径] 第三十四条 · 监管异动 ⇒ 买点侧【覆盖式】不买 ═════════
 *
 * 用户原话：「十日达到100%异动，提示空仓，选出的票整块变灰色（不用去掉）……
 *   还有总龙一异动次日……也要空仓，不再选票……不在买进任何股票」。
 *
 * ⛔ 与 _applyEbbBuyRules / _applyCashAlertBuyRules / _applyDivergeNoBuyRules 同一范式：
 *   先按原口径把客观数据与原始买点信号算完（finishBuyBlock），再【覆盖】下面三处：
 *   · `p.buyActionTag` / `p.buyActionTone` ⇒ 一律换成【异动不买】；
 *   · `p.holdTag` ⇒ 清空（同一天不可能既「不买」又「持有」）；
 *   · `p.position` ⇒ 清空。
 * ⛔ 客观数据（十日涨幅 / 竞价涨幅 / 量比 / 占比 / 龙标 / 连板 / 封单）一行不动。
 * ⛔ 卖点侧一行不动（用户本轮只说买点侧）。
 * ⛔ 票【绝不删】（用户「不用去掉」）—— 本函数只改标签与说明。
 *
 * @param {Array} blocks 入选题材块数组（每块含 picks）
 * @param {object|null} abnormal resolveAbnormalFact 的返回（show=false ⇒ 直接返回，零副作用）
 */
export function _applyAbnormalNoBuyRules(blocks, abnormal) {
  if (!abnormal || !abnormal.show) return;
  // ★ [ABN-SAME-SOURCE] 称谓必须与判定同源：不是总龙一就不这么叫。
  // ★★ [DEV-RULE 2026-11-25] 口径换成官方偏离值：文案只说【10日/30日偏离值 vs 红线】，
  //   ⛔ 不许再写任何原始涨幅阈值（旧的自定义口径已彻底删除，用户：「那个有些不准」）。
  // ★★ [MARKET-DRAGON-ONLY 2026-11-25] 触发源唯一 = 市龙一 ⇒ 原来的第三个分支
  //   「入选票 A、B 已越红线」**已删除**（那种形态不复存在，留着就是一段永远不可达的死文案）。
  const _lbl = abnormal.leaderLabel || '市龙一';
  const lead = '【第' + ABNORMAL_RULE_NO + '条 · 监管异动】' +
    (abnormal.kind === ABNORMAL_KIND_NEXT_DAY
      ? (_lbl + '【' + (abnormal.leaderName || '—') + '】昨日（收盘口径）10日偏离 ' +
         (abnormal.leaderDevPrevText || '—') + ' / 30日 ' + (abnormal.leaderDevPrev30Text || '—') +
         ' ⇒ 已越「严重异常波动」红线（+100% / +200%）⇒ 今天是异动次日（异动次日市场情绪普遍崩坏）')
      : (_lbl + '【' + (abnormal.leaderName || '—') + '】今日（9:25 竞价口径）10日偏离 ' +
         (abnormal.leaderDevTodayText || '—') + ' / 30日 ' + (abnormal.leaderDevToday30Text || '—') +
         ' ⇒ 已越「严重异常波动」红线 ⇒ 今日异动')) +
    ' ⇒ 今天【空仓、不买任何票】。';
  (blocks || []).forEach(function(b) {
    (b.picks || []).forEach(function(p) {
      if (!p || !p.name) return;
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = ABNORMAL_NO_BUY_TAG;
      p.buyActionTone = ABNORMAL_NO_BUY_TONE;
      p.actionNote = lead +
        '本股今天【不开新仓】—— 原本的【' + HOLD_TAG + '】/ 竞价买 / 尾盘买 / 先卖后买 / 龙一字持有 等' +
        '买点信号一律作废。★ 为什么整段灰化：官方口径【严重异常波动】= 连续 10 日偏离 ≥ +100% / ' +
        '30 日 ≥ +200%（负向 ≤ −50% / ≤ −70%）⇒ 全场空仓；' +
        '一旦总龙一异动，它所在题材的票次日几乎都会崩，甚至带崩整个市场情绪。' +
        '⚠️ 下方股票仍按原规则【照常列出】（买点标签已改为【' + ABNORMAL_NO_BUY_TAG +
        '】），供你核对为什么今天不买。';
    });
  });
}

/**
 * ══ [ABN-TB 2026-11-17 用户口径] 第三十四条【延伸】· 异动后的【第三天】⇒ 同题材禁入 ══════════
 *
 * 用户原话（逐字，见 tvrb-constants.js 的 ABN-TB 常量块）：
 *   「记住总龙一第一次监管异动，之后两天，次日本来现在的规则不能买，不变，在第三天都不能买
 *     它题材的股票……比如日出东方不该选入11月16日的买点侧，日出东方(家电,热泵,东方)，
 *     含有题材窜东方就不行……临时题材包括在内。也就是重点监控第三天，第四天按照正常流程走。」
 *
 * ⛔ 与「次日空仓」（`_applyAbnormalNoBuyRules`）**刻意不同**（用户口径就是这么分的）：
 *   · 次日 ⇒ **全场空仓**：cashAlert 接管 + 全部买点通道下线 + 整片灰；
 *   · 第三天 ⇒ **只禁同题材**：其它题材今天该买照买 ⇒ ⛔ 不碰 cashAlert（那个 show 会整段灰化）、
 *     ⛔ 不下线任何买点通道；只把命中的票灰化 + 改标签 + 剔出 `buyNames`。
 *
 * 认亲分两层（缺一不可）：
 *   ① 【块级】块标题（`b.block.topic || b.topic` = 题材组名，如「东方」/「农业」）命中禁令集合
 *      ⇒ 整块灰化（`b.abnormalTopicGray = true`），块内所有票一律不买；
 *   ② 【票级】块标题没命中时，逐票用注入的题材解析（`topicsOf(name)` → 该票在题材库里的
 *      全部题材段）再判一次 —— 因为票可能挂在别的块里（日出东方同时属于「家电」「热泵」「东方」）。
 *      命中则只改那一只（块不灰），块内全命中时才顺带灰化整块。
 *
 * ⛔ 客观数据（十日涨幅 / 竞价涨幅 / 量比 / 占比 / 龙标 / 连板 / 封单）一行不动。
 * ⛔ 票【绝不删】（用户「不能选入买点侧」= 不给买点，不是让它从屏幕上消失）。
 * ⛔ 卖点侧一行不动。
 *
 * @param {object} out buildTopicVolRatioPlan 正在组装的计划对象（原地改）
 * @param {object|null} ban buildAbnormalTopicBan 的返回（`active !== true` ⇒ 零副作用，§11）
 * @param {(name:string)=>string} [topicsOf] 票名 → 该票的题材串（题材库；取不到 ⇒ ''，§10 不猜）
 * @returns {{count:number, names:string[], grayBlocks:number}} 本次剔除的票（供提示板点名）
 */
export function _applyAbnormalTopicBan(out, ban, topicsOf) {
  const res = { count: 0, names: [], grayBlocks: 0 };
  if (!out || !ban || ban.active !== true) return res;
  // ★ 当天已经有【全场空仓】结论（次日 / 当日 / 入选票异动）⇒ 本条让位（空仓已经更严）
  if (out.abnormal && out.abnormal.show) return res;

  const segOf = function(text) {
    try {
      return splitTopicSegments(text);
    } catch (e) {
      return [];                        // §10：切不出来 ⇒ 空段 ⇒ 不误判成命中
    }
  };
  const resolveTopics = (typeof topicsOf === 'function') ? topicsOf : null;

  const lead = '【第' + ABNORMAL_RULE_NO + '条 · 延伸 · 异动第三天】' +
    (ban.triggerDate ? ban.triggerDate + ' ' : '') + '总龙一【' + (ban.leaderName || '—') + '】' +
    '（异动日）10日偏离 ' + (ban.leaderDevText || '—') + ' 已越「严重异常波动」红线（+100%）' +
    ' ⇒ 它所在细分题材【' + (ban.segments || []).join('、') + '】今天是异动后的【第三天】：' +
    '同题材的票一律不进买点侧（临时题材也算）。';

  eachBuyBlock(out, function(b) {
    if (!b || typeof b !== 'object') return;
    const blockText = String((b.block && b.block.topic) || b.topic || '').trim();
    const blockHit = abnormalTopicBanHit(segOf(blockText), ban);
    const picks = Array.isArray(b.picks) ? b.picks : [];
    let ownHit = 0;
    picks.forEach(function(p) {
      if (!p || !p.name) return;
      const ownText = blockHit ? '' : (resolveTopics ? resolveTopics(p.name) : '');
      const hit = blockHit || abnormalTopicBanHit(segOf(ownText), ban);
      if (!hit) return;
      ownHit++;
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = ABNORMAL_TOPIC_BAN_TAG;
      p.buyActionTone = ABNORMAL_TOPIC_BAN_TONE;
      // ★ 标记位：`pickCount` 要据此不数它（「选出 N 只」数的是今天能下单的）
      p.abnormalTopicBlocked = true;
      p.actionNote = lead +
        '本股今天【不开新仓】—— 原本的【' + HOLD_TAG + '】/ 竞价买 / 尾盘买 / 先卖后买 / 龙一字持有 等' +
        '买点信号一律作废。★ 为什么：异动当天全场空仓、次日继续空仓，但题材的崩盘节奏往往会拖到' +
        '第三天（11-16 的日出东方就是这样被选出来的）⇒ 第三天只禁同题材，其它题材照常。' +
        '⚠️ 明天（第四天）按正常流程走。' +
        '⚠️ 股票仍【照常列出】（灰化显示）供你核对，只是今天不给买点。';
      res.names.push(String(p.name).trim());
      if (out.buyNames && typeof out.buyNames.delete === 'function') out.buyNames.delete(p.name);
    });
    // 块级命中 ⇒ 整块灰；票级全命中 ⇒ 也灰（否则会出现「一个块里所有票都写着不买、块却没灰」）
    const gray = blockHit || (picks.length > 0 && ownHit === picks.length);
    if (gray) {
      b.abnormalTopicGray = true;
      res.grayBlocks++;
      if (!Array.isArray(b.notes)) b.notes = [];
      b.notes.push('⚠️ ' + lead + '本题材的票今天【一律不买】，其它题材不受影响（明天第四天恢复正常）。');
    }
    res.count += ownHit;
  });
  return res;
}

/**
 * ★★ [LEADER-NEAR-TOPIC 2026-11-29 用户口径，逐字] 第三十八条 ★★
 *   「8月17日，哈药股份作为30日涨幅竞价口径，市龙一，当天逼近红线不买，这个会影响到同题材的
 *     百花医药也不能买」「10日窗口和30日窗口看哪个先逼近了，就可以判断连带关系」「一般市龙一是30日的窗口」
 *   「同题材判定：任一题材有交集就算」「变灰色 + 标签（如同题材不买）」「不替补」「只约束30日涨幅市龙一」
 *
 * 触发（只认市龙一，⛔ 不是 20 日总龙一）：
 *   `out.abnormal.leaderName` 是【30日涨幅第1·主板】，且**当天**（9:25 竞价口径）官方偏离已逼近红线
 *   （`leaderDevTodayLevel` = near / severe；10 日 ≥ +90% 或 30 日 ≥ +180%，哪个先到都算）。
 *
 * 动作（只灰命中行，⛔ 不空仓、⛔ 不替补、⛔ 不删票）：
 *   · 与市龙一【任一题材】有交集的其它买点票 ⇒ 标签【同题材不买 · 龙一逼近红线】+ `noBuyRowGray`；
 *   · 从 `buyNames` 剔除（否则卖点侧会把它标成【持有】，与「今天不买」矛盾）；
 *   · 市龙一自己不动（第三十六条已经给它挂【逼近红线不买】）；
 *   · 已经是「不买」的票不重复改写（保留更具体的原因）；
 *   · 块内全命中 ⇒ 整块灰化。
 *
 * ⚠️ 顺序：必须紧跟 `_applyDeviationNearRule`（第三十六条）、且在卖点段之前。
 * ⚠️ 与第三十四条的分工：`abnormal.show === true`（越线 ⇒ 全场空仓）时本条让位（空仓更严）。
 * §10：读不到市龙一 / 读不到题材 / 偏离判不出 ⇒ 不施加限制，但写「判不出」，⛔ 不猜。
 *
 * @param {object} out buildTopicVolRatioPlan 正在组装的计划（原地改）
 * @param {(name:string)=>string} [topicsOf] 票名 → 题材串（题材库；取不到 ⇒ ''）
 * @returns {{count:number, names:string[], segments:string[]}}
 */
export function _applyLeaderNearTopicBan(out, topicsOf) {
  const res = { count: 0, names: [], segments: [] };
  if (!out || !out.abnormal) return res;
  if (out.abnormal.show) return res;                       // 全场空仓（三十四）⇒ 让位
  const ab = out.abnormal;
  const leader = String(ab.leaderName || '').trim();
  if (!leader) return res;
  // ★ 只约束「30日涨幅第1·主板」这个市龙一（用户：「只约束30日涨幅市龙一」）
  if (!/30日涨幅/.test(String(ab.leaderLabel || ''))) return res;
  const lv = String(ab.leaderDevTodayLevel || '');
  if (!/near|severe/.test(lv)) return res;                 // 当天不逼近 / 判不出 ⇒ 不牵连（§10）
  if (typeof topicsOf !== 'function') return res;

  let own = '';
  try { own = String(topicsOf(leader) || ''); } catch (e) { own = ''; }
  const segs = splitTopicSegments(own);
  if (!segs.length) {
    if (Array.isArray(out.notes)) {
      out.notes.push('⚠️【第' + LEADER_NEAR_TOPIC_RULE_NO + '条 · 同题材不买】市龙一【' + leader +
        '】今天已【逼近红线】、它自己被标记不买，但读不到它的题材（题材库为空 / 当天还没有题材数据）' +
        ' ⇒ 本条本次【没有执行同题材剔除】（§10：判不出 ≠ 没有同题材），请复核题材库。');
    }
    return res;
  }
  const segSet = new Set(segs);
  res.segments = segs.slice();

  const lead = '【第' + LEADER_NEAR_TOPIC_RULE_NO + '条 · 同题材不买】市龙一【' + leader +
    '】（30日涨幅第1·主板）今天 9:25 竞价口径的官方偏离已【逼近交易所红线】（10日 ' +
    (ab.leaderDevTodayText || '—') + ' / 30日 ' + (ab.leaderDevToday30Text || '—') + '）⇒ 它自己今天' +
    '【逼近红线不买】；本股与它同题材【' + segs.join('、') + '】⇒ 同题材今天也【不买】' +
    '（只灰化这一行，⛔ 不替补、⛔ 不顺延）。';

  eachBuyBlock(out, function(b) {
    if (!b || typeof b !== 'object') return;
    const picks = Array.isArray(b.picks) ? b.picks : [];
    let hit = 0;
    picks.forEach(function(p) {
      if (!p || !p.name) return;
      const nm = String(p.name).trim();
      if (nm === leader) return;                           // 龙一自己交给第三十六条
      if (!_isBuyablePick(p)) return;                      // 已经是「不买」的票不重复改写
      let tp = '';
      try { tp = String(topicsOf(nm) || ''); } catch (e) { tp = ''; }
      const ps = splitTopicSegments(tp);
      if (!ps.some(function(t) { return segSet.has(t); })) return;
      hit++;
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = LEADER_NEAR_TOPIC_NO_BUY_TAG;
      p.buyActionTone = LEADER_NEAR_TOPIC_TONE;
      p.noBuyRowGray = true;
      p.leaderNearTopicBlocked = true;
      p.actionNote = lead;
      res.names.push(nm);
      if (out.buyNames && typeof out.buyNames.delete === 'function') out.buyNames.delete(nm);
    });
    if (hit > 0 && hit === picks.length) {
      b.leaderNearTopicGray = true;
      if (!Array.isArray(b.notes)) b.notes = [];
      b.notes.push('⚠️ ' + lead + ' 本题材今天一律不买，其它题材不受影响。');
    }
    res.count += hit;
  });

  if (res.count > 0 && Array.isArray(out.notes)) {
    out.notes.push('⚠️【第' + LEADER_NEAR_TOPIC_RULE_NO + '条 · 同题材不买】市龙一【' + leader +
      '】当天已逼近红线（' + (ab.leaderDevTodayLevel === 'severe' ? '已越线' : '逼近') +
      '）⇒ 同题材【' + segs.join('、') + '】有 ' + res.count + ' 只票今天【不买】：' +
      res.names.join('、') + '。它们只灰化显示、⛔ 不替补（用户口径：不替换成别的票）。' +
      '其它题材照常。');
  }
  return res;
}

/**
 * ★★ [PREV-LIMITDOWN 2026-12-08 用户口径，逐字] 第四十四条 ★★
 *   「「竞价就接近跌停」是最稳定的排除信号……所以新增下规则 D 日竞价 ≤ -8%，要灰化，
 *     相当于再加一层防护规则」「注意这个新规是基于……前面两天有跌停情况，不是每种情况都适合，
 *     不要一棒子都打死。」「其它规则不变。」
 *
 * 触发（两个同时成立）：
 *   ① 该票在 D-1 **或** D-2（前两个交易日，任一）【收盘跌停】（判据 = `limit-up.js#getCloseLimitState`）；
 *   ② 今天 9:25 竞价涨幅 **≤ −8.00%**（阈值本体在 `prev-limitdown-low-open.js`）。
 *
 * 动作（⛔ 只灰不删、⛔ 不替补、⛔ 不顺延；只动买点侧，⛔ 不碰客观数据）：
 *   · 命中行 ⇒ 标签【`PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG`】+ `noBuyRowGray` + 清仓位/持有；
 *   · 剔出 `buyNames`（否则卖点侧会把它标成【持有】，与「今天不买」正面矛盾）；
 *   · 已经是「不买」的行不重复改写（保留更具体的原因，与第三十六条 / 第三十八条同一范式）；
 *   · 块内全命中 ⇒ 顺带灰化整块。
 *
 * ⚠️ 顺序：必须排在第三十四条（全场空仓）/ 第三十六·三十八条之后、卖点段之前。
 * ⚠️ 卖点侧：本函数只交旗子 + 记录事实；卖点侧那句「所以不按持有处理」由 plan 层补（铁律 4）。
 * §10：前两天的收盘涨幅 / 今天的竞价涨幅读不到 ⇒ **判不出 ⇒ 不施加限制**，
 *   但把「判不出」写进 notes（⛔ 不许静默当成「已确认安全」）。
 *
 * @param {object} out buildTopicVolRatioPlan 正在组装的计划（原地改）
 * @param {{prevDate?:string, prev2Date?:string,
 *          codeOf?:(name:string)=>string,
 *          closePctOf?:(date:string,name:string)=>number|null,
 *          auctionPctOf?:(name:string)=>number|null}} [opts]
 *        `closePctOf` = 某日收盘涨幅取值器（同步、内存、0 请求）；缺省 ⇒ 本条不执行（零行为）。
 * @returns {{count:number, names:string[], unknown:string[], facts:Map<string,object>}}
 */
export function _applyPrevLimitDownLowOpenNoBuy(out, opts) {
  const res = { count: 0, names: [], unknown: [], facts: new Map() };
  if (!out) return res;
  const o = opts || {};
  const prevDate = String(o.prevDate || '').trim();
  const prev2Date = String(o.prev2Date || '').trim();
  const closePctOf = (typeof o.closePctOf === 'function') ? o.closePctOf : null;
  const auctionPctOf = (typeof o.auctionPctOf === 'function') ? o.auctionPctOf : null;
  // §10：交易日链 / 收盘腿取值器缺一 ⇒ 本条判不出 ⇒ 零行为（⛔ 不猜）
  if (!prevDate || !closePctOf) return res;

  const _pctOf = function (d, n) {
    if (!d) return null;
    try {
      const v = closePctOf(d, n);
      return (v === null || v === undefined || v === '') ? null : v;
    } catch (e) { return null; }
  };

  const seenRows = new Set();
  const unknownRows = new Set();
  const factsFor = function (p, nm) {
    let auc = (p.aucPct === null || p.aucPct === undefined) ? null : p.aucPct;
    if (auc === null && auctionPctOf) {
      try { auc = auctionPctOf(nm); } catch (e) { auc = null; }
    }
    let code = String(p.code || '').trim();
    if (!code && typeof o.codeOf === 'function') {
      try { code = String(o.codeOf(nm) || '').trim(); } catch (e) { code = ''; }
    }
    return {
      name: nm,
      code: code,
      aucPct: auc,
      d1Date: prevDate, d1Pct: _pctOf(prevDate, nm),
      d2Date: prev2Date, d2Pct: _pctOf(prev2Date, nm)
    };
  };

  eachBuyBlock(out, function (b) {
    if (!b || typeof b !== 'object') return;
    const picks = Array.isArray(b.picks) ? b.picks : [];
    let hit = 0;
    picks.forEach(function (p) {
      if (!p || !p.name) return;
      if (seenRows.has(p)) return;
      seenRows.add(p);
      const nm = String(p.name).trim();
      if (!_isBuyablePick(p)) return;          // 已经是「不买」的行：保留更具体的原因，不重复改写
      const facts = factsFor(p, nm);
      const judged = judgePrevLimitDownLowOpen(facts);
      if (judged.status === PREV_LD_STATUS_PREV_UNKNOWN) { unknownRows.add(nm); return; }
      if (judged.status === PREV_LD_STATUS_AUC_UNKNOWN) { unknownRows.add(nm); return; }
      if (!judged.hit) return;
      hit++;
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG;
      p.buyActionTone = PREV_LIMITDOWN_LOW_OPEN_TONE;
      p.noBuyRowGray = true;
      p.prevLimitDownLowOpen = true;
      p.actionNote = prevLimitDownLowOpenNote(facts, judged);
      res.names.push(nm);
      res.facts.set(nm, { facts: facts, judged: judged });
      if (out.buyNames && typeof out.buyNames.delete === 'function') out.buyNames.delete(nm);
    });
    if (hit > 0 && hit === picks.length) {
      b.prevLimitDownLowOpenGray = true;
      if (!Array.isArray(b.notes)) b.notes = [];
      b.notes.push('⚠️ 本题材的票前两个交易日里收盘跌停过、今天竞价又 ≤ ' +
        PREV_LIMITDOWN_LOW_OPEN_MAX_TEXT + ' ⇒ 今天【一律不买】（只灰化显示，其它题材不受影响）。');
    }
    res.count += hit;
  });

  res.unknown = Array.from(unknownRows);
  if (res.count > 0 && Array.isArray(out.notes)) {
    out.notes.push('⚠️【第' + PREV_LIMITDOWN_LOW_OPEN_RULE_NO + '条 · ' + PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG +
      '】' + res.count + ' 只票在 D-1/D-2（' + prevDate + (prev2Date ? ' / ' + prev2Date : '') +
      '）收盘跌停过，今天 9:25 竞价又 ≤ ' + PREV_LIMITDOWN_LOW_OPEN_MAX_TEXT +
      ' ⇒ 今天【不买】：' + res.names.join('、') + '。' +
      '（只灰化这几行、⛔ 不替补、⛔ 不顺延；其它票照常。）');
  }
  if (res.unknown.length > 0 && Array.isArray(out.notes)) {
    out.notes.push('⚠️【第' + PREV_LIMITDOWN_LOW_OPEN_RULE_NO + '条 · ' + PREV_LIMITDOWN_LOW_OPEN_NO_BUY_TAG +
      '】有 ' + res.unknown.length + ' 只票的【前两日收盘涨幅 / 今天竞价涨幅】读不到，' +
      '本条对它们【判不出 ⇒ 没有施加限制】（§10：判不出 ≠ 已确认安全）：' +
      res.unknown.join('、') + '。');
  }
  return res;
}

/**
 * ★★ [PREV-REVERSAL 2026-12-09 用户口径，逐字] 第四十五条 ★★
 *   「一般大反包后+出现跌停，就是走弱迹象，这叫抢购高潮了。抢购高潮后，应该空仓的。」
 *   「京能电力和艾艾精工反包能涨停，金牛化工和一鸣食品反包却不能涨停……不用振幅来约束，
 *    就看它反包是否涨停。就可以对准了。」「卖点侧也要作用下，这样并写上理由打上标签」。
 *
 * 触发（三个同时成立）：
 *   ① 该票在 D-1 **或** D-2（任一）【收盘跌停】（`limit-up.js#getCloseLimitState`）；
 *   ② D-1 / D-2 / D-3 里存在【反包日】：竞价涨幅 < −5%、收盘涨幅 > 0（水下开盘一路拉回、收红）；
 *   ③ 该反包日【没封涨停】（封板 = 承接还在，不拦）。
 *
 * 动作（⛔ 只灰不删、⛔ 不替补、⛔ 不顺延；⛔ 不碰客观数据）：
 *   · 命中行 ⇒ 标签【`PREV_REVERSAL_NO_BUY_TAG`】+ `noBuyRowGray` + 清仓位/持有；
 *   · 剔出 `buyNames`；卖点侧的【走弱卖】由 plan 层写（铁律 4）。
 *   · ★★ [PREV-REVERSAL-STACK 2026-12-09 用户口径] 已经被别的规则灰化的行【不再跳过】：
 *     照常判定，命中就并列追加一枚本规则标签（`extraActionTags`）+ 前置本条说明，
 *     ⛔ 不覆盖原标签 / 原说明 ⇒ 用户能同时看到「哪几条规则同时生效」。
 *   · 幂等：`p.prevReversalNoLimit === true` 的行不再叠第二次（显示层叠加 + 规则层收口各跑一遍）。
 *
 * ⚠️ 顺序：紧跟第四十四条之后 ⇒ 两条同时成立时保留第四十四条（今天竞价 ≤ −8% 更具体）。
 * §10：三天里读不到 ⇒ 判不出 ⇒ 不施加限制，但把「判不出」写进 notes。
 */
export function _applyPrevReversalNoBuy(out, opts) {
  const res = { count: 0, names: [], stacked: [], unknown: [], facts: new Map() };
  if (!out) return res;
  const o = opts || {};
  const dayList = [String(o.prevDate || '').trim(), String(o.prev2Date || '').trim(), String(o.prev3Date || '').trim()];
  const closePctOf = (typeof o.closePctOf === 'function') ? o.closePctOf : null;
  const auctionPctOf = (typeof o.auctionPctOf === 'function') ? o.auctionPctOf : null;
  // §10：交易日链 / 两个取值器缺一 ⇒ 本条判不出 ⇒ 零行为（⛔ 不猜）
  if (!dayList[0] || !closePctOf || !auctionPctOf) return res;

  const _pctOf = function (d, n) {
    if (!d) return null;
    try {
      const v = closePctOf(d, n);
      return (v === null || v === undefined || v === '') ? null : v;
    } catch (e) { return null; }
  };
  const _aucOf = function (d, n) {
    if (!d) return null;
    try {
      const v = auctionPctOf(d, n);
      return (v === null || v === undefined || v === '') ? null : v;
    } catch (e) { return null; }
  };

  const seenRows = new Set();
  const unknownRows = new Set();
  const factsFor = function (p, nm) {
    let code = String(p.code || '').trim();
    if (!code && typeof o.codeOf === 'function') {
      try { code = String(o.codeOf(nm) || '').trim(); } catch (e) { code = ''; }
    }
    return {
      name: nm,
      code: code,
      d1Date: dayList[0], d1Pct: _pctOf(dayList[0], nm),
      d2Date: dayList[1], d2Pct: _pctOf(dayList[1], nm),
      revs: dayList.map(function (d) {
        return { date: d, aucPct: _aucOf(d, nm), closePct: _pctOf(d, nm) };
      })
    };
  };

  eachBuyBlock(out, function (b) {
    if (!b || typeof b !== 'object') return;
    const picks = Array.isArray(b.picks) ? b.picks : [];
    let hit = 0;
    picks.forEach(function (p) {
      if (!p || !p.name) return;
      if (seenRows.has(p)) return;
      seenRows.add(p);
      const nm = String(p.name).trim();
      // 幂等：同一条规则对同一行只叠一次（显示层叠加与规则层收口会各跑一遍，⛔ 不许出现两枚同名标签）
      if (p.prevReversalNoLimit === true) return;
      // ★★ [PREV-REVERSAL-STACK 2026-12-09 用户口径，逐字] ★★
      //   「8月21日一鸣食品买点侧也没有说明，还是之前那个竞价一字跌停起作用灰化，
      //     应该还要加上这个新规则灰化标签并添加上说明，**这个可以叠加的不冲突**。
      //     这样我才知道是那条规则同时生效。」
      //   🔴 旧实现这里是一句 `if (!_isBuyablePick(p)) return;` ⇒ 已经被别的规则灰化的行
      //     （8-21 一鸣食品就是被第三十二条【抱团不成立 · 竞价跌停】灰掉的）**被判据直接跳过**
      //     ⇒ 本条明明成立，屏幕上却既没有标签也没有说明，用户只能看到旧规则那一条。
      //   ✅ 现在：仍然照常判定；命中就【并列追加】本规则标签（`extraActionTags`）
      //     + 把本规则说明【前置】，⛔ 不覆盖原标签 / 原说明 ⇒ 两枚标签同时在屏。
      const alreadyNoBuy = !_isBuyablePick(p);
      const facts = factsFor(p, nm);
      const judged = judgePrevReversalNoLimit(facts);
      if (judged.status === PREV_REV_STATUS_PREV_UNKNOWN) { unknownRows.add(nm); return; }
      if (judged.status === PREV_REV_STATUS_REV_UNKNOWN) { unknownRows.add(nm); return; }
      if (!judged.hit) return;
      const note = prevReversalNoLimitNote(facts, judged);
      p.prevReversalNoLimit = true;
      res.facts.set(nm, { facts: facts, judged: judged });
      if (out.buyNames && typeof out.buyNames.delete === 'function') out.buyNames.delete(nm);
      if (alreadyNoBuy) {
        const prevTag = String(p.buyActionTag || '').trim();
        const prevNote = String(p.actionNote || '').trim();
        const extra = Array.isArray(p.extraActionTags) ? p.extraActionTags.slice() : [];
        extra.push({ tag: PREV_REVERSAL_NO_BUY_TAG, tone: PREV_REVERSAL_NO_BUY_TONE });
        p.extraActionTags = extra;
        p.actionNote = note +
          (prevTag ? '⚠️ 这一行【同时】被另一条规则判为不买（标签【' + prevTag + '】）——两条规则各自成立、互相印证，' +
            '⛔ 不是同一条规则的重复；那条标签与说明原样保留。' : '') +
          (prevNote ? '｜原说明：' + prevNote : '');
        res.stacked.push(nm);
        hit++;
        return;
      }
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = PREV_REVERSAL_NO_BUY_TAG;
      p.buyActionTone = PREV_REVERSAL_NO_BUY_TONE;
      p.noBuyRowGray = true;
      p.actionNote = note;
      res.names.push(nm);
      hit++;
    });
    if (hit > 0 && hit === picks.length) {
      b.prevReversalNoLimitGray = true;
      if (!Array.isArray(b.notes)) b.notes = [];
      b.notes.push('⚠️ 本题材的票前两个交易日里收盘跌停过、且反包那天【没封住涨停】⇒ 抢购高潮后走弱，' +
        '今天【一律不买】（只灰化显示，其它题材不受影响）。');
    }
    res.count += hit;
  });

  res.unknown = Array.from(unknownRows);
  if (res.count > 0 && Array.isArray(out.notes)) {
    out.notes.push('⚠️【第' + PREV_REVERSAL_RULE_NO + '条 · ' + PREV_REVERSAL_NO_BUY_TAG + '】' +
      res.count + ' 只票前两个交易日收盘跌停过、且 ' + dayList.filter(Boolean).join(' / ') +
      ' 里出现过「竞价 < ' + PREV_REVERSAL_OPEN_MAX_TEXT + ' 一路拉回收红、但没封涨停」的大反包 ⇒ ' +
      '抢购高潮（出货）后走弱，今天【不买】：' + (res.names.length ? res.names.join('、') : '（无新增灰化行）') + '。' +
      (res.stacked.length
        ? '其中 ' + res.stacked.length + ' 只本来就已被别的规则判为不买（' + res.stacked.join('、') +
          '）⇒ 本条按【叠加】处理：并列多一枚【' + PREV_REVERSAL_NO_BUY_TAG + '】标签 + 前置本条说明，' +
          '⛔ 不覆盖原标签，两条规则同时生效、互相印证。'
        : '') +
      '（只灰化这几行、⛔ 不替补、⛔ 不顺延；其它票照常。）');
  }
  if (res.unknown.length > 0 && Array.isArray(out.notes)) {
    out.notes.push('⚠️【第' + PREV_REVERSAL_RULE_NO + '条 · ' + PREV_REVERSAL_NO_BUY_TAG + '】有 ' +
      res.unknown.length + ' 只票的【前两日收盘涨幅 / 三天竞价涨幅】读不到，' +
      '本条对它们【判不出 ⇒ 没有施加限制】（§10：判不出 ≠ 已确认安全）：' + res.unknown.join('、') + '。');
  }
  return res;
}

/**
 * ★★ [SINGLE-LIMITDOWN 2026-12-10 用户口径，逐字] 第四十六条 ★★
 *   「情况 1：D-1 ≤ -9.5%（几乎跌停或跌停），并且 D 竞价 < -3%，
 *     这个还要添加一个条件，D-2 不能是小于 -9.5% 或者跌停，因为相当于是 D 前面有两个跌停板了，
 *     我只想找一个小于等于 -9.5% 的。」
 *
 * 动作（⛔ 只灰不删、⛔ 不替补、⛔ 不顺延；⛔ 不碰客观数据）：
 *   · 命中行 ⇒ 标签【`SINGLE_LD_NO_BUY_TAG`】+ `noBuyRowGray` + 清仓位/持有；
 *   · 剔出 `buyNames`；卖点侧的【走弱卖】由 plan 层写（铁律 4）。
 *   · ★ 已经被别的规则灰化的行【不跳过】：照常判定，命中就并列追加一枚本规则标签（`extraActionTags`）
 *     + 前置本条说明，⛔ 不覆盖原标签 / 原说明（铁律 5）。
 *   · 幂等：`p.singleLimitDownNoBuy === true` 的行不再叠第二次（显示层叠加 + 规则层收口各跑一遍）。
 *
 * ⚠️ 顺序：紧跟第四十五条之后。两条同时成立（前两日跌停且今天 ≤ −8%）⇒ 44 先命中，本条并列叠加。
 * §10：D-1 / D-2 收盘涨幅或今天竞价读不到 ⇒ 判不出 ⇒ 不施加限制，但把「判不出」写进 notes。
 */
export function _applySingleLimitDownNoBuy(out, opts) {
  const res = { count: 0, names: [], stacked: [], unknown: [], facts: new Map() };
  if (!out) return res;
  const o = opts || {};
  const prevDate = String(o.prevDate || '').trim();
  const prev2Date = String(o.prev2Date || '').trim();
  const closePctOf = (typeof o.closePctOf === 'function') ? o.closePctOf : null;
  const auctionPctOf = (typeof o.auctionPctOf === 'function') ? o.auctionPctOf : null;
  // §10：交易日链 / 收盘腿 / 竞价腿取值器缺一 ⇒ 本条判不出 ⇒ 零行为（⛔ 不猜）
  if (!prevDate || !prev2Date || !closePctOf || !auctionPctOf) return res;

  const _pctOf = function (d, n) {
    if (!d) return null;
    try {
      const v = closePctOf(d, n);
      return (v === null || v === undefined || v === '') ? null : v;
    } catch (e) { return null; }
  };

  const seenRows = new Set();
  const unknownRows = new Set();
  const factsFor = function (p, nm) {
    let auc = (p.aucPct === null || p.aucPct === undefined) ? null : p.aucPct;
    if (auc === null && auctionPctOf) {
      try { auc = auctionPctOf(nm); } catch (e) { auc = null; }
    }
    let code = String(p.code || '').trim();
    if (!code && typeof o.codeOf === 'function') {
      try { code = String(o.codeOf(nm) || '').trim(); } catch (e) { code = ''; }
    }
    return {
      name: nm,
      code: code,
      aucPct: auc,
      d1Date: prevDate, d1Pct: _pctOf(prevDate, nm),
      d2Date: prev2Date, d2Pct: _pctOf(prev2Date, nm)
    };
  };

  eachBuyBlock(out, function (b) {
    if (!b || typeof b !== 'object') return;
    const picks = Array.isArray(b.picks) ? b.picks : [];
    let hit = 0;
    picks.forEach(function (p) {
      if (!p || !p.name) return;
      if (seenRows.has(p)) return;
      seenRows.add(p);
      const nm = String(p.name).trim();
      if (p.singleLimitDownNoBuy === true) return;   // 幂等
      const alreadyNoBuy = !_isBuyablePick(p);
      const facts = factsFor(p, nm);
      const judged = judgeSingleLimitDownLowOpen(facts);
      if (judged.status === SINGLE_LD_STATUS_PREV_UNKNOWN) { unknownRows.add(nm); return; }
      if (judged.status === SINGLE_LD_STATUS_AUC_UNKNOWN) { unknownRows.add(nm); return; }
      if (!judged.hit) return;
      const note = singleLimitDownLowOpenNote(facts, judged);
      p.singleLimitDownNoBuy = true;
      res.facts.set(nm, { facts: facts, judged: judged });
      if (out.buyNames && typeof out.buyNames.delete === 'function') out.buyNames.delete(nm);
      if (alreadyNoBuy) {
        const prevTag = String(p.buyActionTag || '').trim();
        const prevNote = String(p.actionNote || '').trim();
        const extra = Array.isArray(p.extraActionTags) ? p.extraActionTags.slice() : [];
        extra.push({ tag: SINGLE_LD_NO_BUY_TAG, tone: SINGLE_LD_NO_BUY_TONE });
        p.extraActionTags = extra;
        p.actionNote = note +
          (prevTag ? '⚠️ 这一行【同时】被另一条规则判为不买（标签【' + prevTag + '】）——两条规则各自成立、互相印证，' +
            '⛔ 不是同一条规则的重复；那条标签与说明原样保留。' : '') +
          (prevNote ? '｜原说明：' + prevNote : '');
        res.stacked.push(nm);
        hit++;
        return;
      }
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = SINGLE_LD_NO_BUY_TAG;
      p.buyActionTone = SINGLE_LD_NO_BUY_TONE;
      p.noBuyRowGray = true;
      p.actionNote = note;
      res.names.push(nm);
      hit++;
    });
    if (hit > 0 && hit === picks.length) {
      b.singleLimitDownGray = true;
      if (!Array.isArray(b.notes)) b.notes = [];
      b.notes.push('⚠️ 本题材的票昨天几乎跌停、今天竞价又 < ' + SINGLE_LD_AUC_MAX_TEXT +
        '（且前面只有这一根跌停板）⇒ 今天【一律不买】（只灰化显示，其它题材不受影响）。');
    }
    res.count += hit;
  });

  res.unknown = Array.from(unknownRows);
  if (res.count > 0 && Array.isArray(out.notes)) {
    out.notes.push('⚠️【第' + SINGLE_LD_RULE_NO + '条 · ' + SINGLE_LD_NO_BUY_TAG + '】' +
      res.count + ' 只票 D-1（' + prevDate + '）收盘 ≤ ' + SINGLE_LD_D1_MAX_TEXT +
      '（D-2 ' + prev2Date + ' 不是跌停）、今天 9:25 竞价 < ' + SINGLE_LD_AUC_MAX_TEXT +
      ' ⇒ 今天【不买】：' + (res.names.length ? res.names.join('、') : '（无新增灰化行）') + '。' +
      (res.stacked.length
        ? '其中 ' + res.stacked.length + ' 只本来就已被别的规则判为不买（' + res.stacked.join('、') +
          '）⇒ 本条按【叠加】处理：并列多一枚【' + SINGLE_LD_NO_BUY_TAG + '】标签 + 前置本条说明，' +
          '⛔ 不覆盖原标签，两条规则同时生效、互相印证。'
        : '') +
      '（只灰化这几行、⛔ 不替补、⛔ 不顺延；其它票照常。）');
  }
  if (res.unknown.length > 0 && Array.isArray(out.notes)) {
    out.notes.push('⚠️【第' + SINGLE_LD_RULE_NO + '条 · ' + SINGLE_LD_NO_BUY_TAG + '】有 ' +
      res.unknown.length + ' 只票的【D-1 / D-2 收盘涨幅 / 今天竞价涨幅】读不到，' +
      '本条对它们【判不出 ⇒ 没有施加限制】（§10：判不出 ≠ 已确认安全）：' + res.unknown.join('、') + '。');
  }
  return res;
}

/**
 * ★★ [SINGLE-LD-TOPIC 2026-12-12 用户口径] 第四十七条【题材龙一单日跌停 ⇒ 同题材连带灰化】
 *
 *   用户原话：「法尔胜作为20日竞价口径题材龙一，当天它根据46条因为单日跌停不买，作为题材龙不买
 *     变灰色，会影响到同题材的选中的奥瑞德，所以奥瑞德也应该变灰色，就是连带关系，后者被连累」。
 *
 *   触发（三条同时）：① 块内有 `singleLimitDownNoBuy === true`（46 已灰）；
 *     ② 那只是本块【20日竞价口径题材龙一】（top20Hits 里 rank20 最小）；
 *     ③ 块内还有其它【原本可买】的行 ⇒ 这些行连带灰化。
 *   ⚠️ 只改【买点行】（⛔ 不动 46 自己、⛔ 不删票、⛔ 不替补、⛔ 不顺延）；
 *      卖点侧同步由 `tvrb-plan.js` 读 `out.singleLdTopicBan.names` 完成（铁律 4）。
 *   ⚠️ 顺序：必须在 `_applySingleLimitDownNoBuy` 之后、卖点段之前。
 *
 * @param {object} out buildTopicVolRatioPlan 正在组装的计划（原地改）
 * @returns {{count:number, names:string[], leaders:string[], unknown:string[]}}
 */
export function _applySingleLimitDownTopicBan(out) {
  const res = { count: 0, names: [], leaders: [], unknown: [] };
  if (!out || out.abnormal && out.abnormal.show) return res;  // 34 全场空仓 ⇒ 让位（更严）

  const countedNames = new Set();   // 同一只票在 `blocks[]` 与 `buy.<slot>` 里各有一份对象 ⇒ 两处都要灰，但计数 / 说明只算一次
  eachBuyBlock(out, function (b) {
    if (!b || typeof b !== 'object') return;
    const topic = String(b.topic || '').trim();
    const picks = Array.isArray(b.picks) ? b.picks : [];
    const j = judgeSingleLdTopicBan({
      topic: topic,
      top20Hits: b.top20Hits,
      picks: picks,
      isBuyable: _isBuyablePick          // §6 唯一判据（GRAY-NO-INHERIT 已包含灰行）
    });
    if (j.status === SLD_TOPIC_STATUS_LEADER_UNKNOWN) {
      res.unknown.push(topic || '（无名题材）');
      return;
    }
    if (!j.hit) return;
    const note = singleLdTopicBanNote(j.leader, topic, j.rank20);
    let hit = 0;
    picks.forEach(function (p) {
      if (!p || j.others.indexOf(String(p.name || '').trim()) < 0) return;
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = SINGLE_LD_TOPIC_NO_BUY_TAG;
      p.buyActionTone = SINGLE_LD_TOPIC_NO_BUY_TONE;
      p.noBuyRowGray = true;
      p.singleLdTopicBlocked = true;
      p.actionNote = note;
      if (out.buyNames && typeof out.buyNames.delete === 'function') out.buyNames.delete(String(p.name).trim());
      hit++;
      if (!countedNames.has(String(p.name).trim())) {
        countedNames.add(String(p.name).trim());
        res.names.push(String(p.name).trim());
      }
    });
    if (res.leaders.indexOf(j.leader) < 0) res.leaders.push(j.leader);
    if (hit > 0 && hit === picks.length) {
      if (!Array.isArray(b.notes)) b.notes = [];
      b.notes.push('⚠️ 本题材题材龙一【' + j.leader + '】因第46条灰化，同题材其它票连带不买（第' +
        SINGLE_LD_TOPIC_RULE_NO + '条）；⛔ 不替补、不顺延。');
    }
    // ★ 计数按【股票名】去重：同一只票在 blocks[] 与 buy.<slot> 各有一份视图对象，两处都要灰（UI 一致），
    //   但「连带 N 只」说明只能算一只（§6 与 collectBuyNames 同名去重同口径）。
  });
  res.count = countedNames.size;

  if (res.count > 0 && Array.isArray(out.notes)) {
    out.notes.push('⚠️【第' + SINGLE_LD_TOPIC_RULE_NO + '条 · 题材龙一连带】题材龙一【' +
      res.leaders.join('、') + '】因第46条（单日跌停 + 次日低开）灰化 ⇒ 同题材其它 ' + res.count +
      ' 只票今天【连带不买】：' + res.names.join('、') + '。只灰化显示、⛔ 不替补 / 不顺延；其它题材照常。');
  }
  if (res.unknown.length > 0 && Array.isArray(out.notes)) {
    out.notes.push('⚠️【第' + SINGLE_LD_TOPIC_RULE_NO + '条 · 题材龙一连带】题材【' +
      res.unknown.join('、') + '】虽有第46条灰化行，但读不到【20日涨幅前十】留痕（top20Hits / rank20）' +
      ' ⇒ 判不出谁是本题材的20日题材龙一，本条【没有执行连带灰化】（§10：判不出 ≠ 没有龙头）。');
  }
  return res;
}

/**
 * ★★ [SUBNEW-BAN 2026-12-24 用户口径，逐字] 第四十九条【次新股不选】（全局买点侧否决）
 *
 *   用户原话：「题材量比选股侧不应该选入次新股，像12月23日选了埃泰克，这个是次新股，不能选，
 *     应该灰化并添加说明，所有的规则都不要选次新股，应该要灰化并添加说明，
 *     因为次新股不稳定，很容易吃大面。」
 *
 * 口径：展示日 − 上市日 < 365 自然日（同花顺「新股与次新股 885598」口径）。
 *   **所有规则 / 所有通道一律适用**（不区分它本来是哪条规则选出来的）。
 *
 * 动作（⛔ 只灰不删、⛔ 不替补、⛔ 不顺延；⛔ 不碰客观数据）：
 *   · 命中行 ⇒ 标签【`SUBNEW_NO_BUY_TAG`】+ `noBuyRowGray` + 清仓位/持有；
 *   · 剔出 `buyNames`（不计入「选股 N 只」）；卖点侧的【走弱卖】由 plan 层写（铁律 4）。
 *   · ★ 已经被别的规则灰化的行【不跳过】：照常判定，命中就并列追加一枚本规则标签（`extraActionTags`）
 *     + 前置本条说明，⛔ 不覆盖原标签 / 原说明（铁律 5）。
 *   · 幂等：`p.subNewNoBuy === true` 的行不再叠第二次（显示层叠加 + 规则层收口各跑一遍）。
 *
 * §10：展示日 / 上市日期读不到（或上市日晚于展示日）⇒ 判不出 ⇒ 不施加限制，但把「判不出」写进 notes。
 *
 * @param {object} out buildTopicVolRatioPlan 正在组装的计划（原地改）
 * @param {{date?:string, listingDateOf?:Function}} [opts]
 *        `date` = 展示日（YYYY-MM-DD）；`listingDateOf(name)` = 股票名 → 上市日期（YYYY-MM-DD，读内存缓存，0 请求）。
 * @returns {{count:number, names:string[], stacked:string[], unknown:string[], facts:Map<string,object>}}
 */
export function _applySubNewNoBuy(out, opts) {
  const res = { count: 0, names: [], stacked: [], unknown: [], facts: new Map() };
  if (!out) return res;
  const o = opts || {};
  const date = String(o.date || '').trim();
  const listingDateOf = (typeof o.listingDateOf === 'function') ? o.listingDateOf : null;
  // §10：展示日 / 上市日期取值器缺一 ⇒ 本条判不出 ⇒ 零行为（⛔ 不猜）
  if (!date || !listingDateOf) return res;

  const seenRows = new Set();
  const unknownRows = new Set();
  const nameSet = new Set();      // 新灰化的票名（去重）
  const stackedSet = new Set();   // 已灰行并列叠加的票名（去重）
  const hitSet = new Set();       // 全部命中票名（去重）—— res.count 按票名算，与 pickCount / 计数口径同源
  const factsFor = function (p, nm) {
    let ld = '';
    try { ld = listingDateOf(nm); } catch (e) { ld = ''; }
    if (!ld && p && p.listingDate) ld = p.listingDate;
    return { date: date, listingDate: String(ld || '').trim() };
  };

  eachBuyBlock(out, function (b) {
    if (!b || typeof b !== 'object') return;
    const picks = Array.isArray(b.picks) ? b.picks : [];
    let hit = 0;
    picks.forEach(function (p) {
      if (!p || !p.name) return;
      if (seenRows.has(p)) return;
      seenRows.add(p);
      const nm = String(p.name).trim();
      if (p.subNewNoBuy === true) return;   // 幂等
      const alreadyNoBuy = !_isBuyablePick(p);
      const facts = factsFor(p, nm);
      const judged = judgeSubNew(facts);
      if (judged.status === SUBNEW_STATUS_DATE_UNKNOWN || judged.status === SUBNEW_STATUS_LISTING_UNKNOWN) {
        unknownRows.add(nm);
        return;
      }
      if (!judged.hit) return;
      const note = subNewNoBuyNote(facts, judged);
      p.subNewNoBuy = true;
      res.facts.set(nm, { facts: facts, judged: judged });
      hitSet.add(nm);
      if (out.buyNames && typeof out.buyNames.delete === 'function') out.buyNames.delete(nm);
      if (alreadyNoBuy) {
        const prevTag = String(p.buyActionTag || '').trim();
        const prevNote = String(p.actionNote || '').trim();
        const extra = Array.isArray(p.extraActionTags) ? p.extraActionTags.slice() : [];
        extra.push({ tag: SUBNEW_NO_BUY_TAG, tone: SUBNEW_NO_BUY_TONE });
        p.extraActionTags = extra;
        p.actionNote = note +
          (prevTag ? '⚠️ 这一行【同时】被另一条规则判为不买（标签【' + prevTag + '】）——两条规则各自成立、互相印证，' +
            '⛔ 不是同一条规则的重复；那条标签与说明原样保留。' : '') +
          (prevNote ? '｜原说明：' + prevNote : '');
        stackedSet.add(nm);
        hit++;
        return;
      }
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = SUBNEW_NO_BUY_TAG;
      p.buyActionTone = SUBNEW_NO_BUY_TONE;
      p.noBuyRowGray = true;
      p.actionNote = note;
      nameSet.add(nm);
      hit++;
    });
    if (hit > 0 && hit === picks.length) {
      b.subNewGray = true;
      if (!Array.isArray(b.notes)) b.notes = [];
      b.notes.push('⚠️ 本题材的票是【次新股】（展示日 − 上市日 < ' + SUBNEW_LISTING_DAYS +
        ' 自然日）⇒ 今天【一律不买】（只灰化显示，其它题材不受影响）。');
    }
  });

  res.names = Array.from(nameSet);
  res.stacked = Array.from(stackedSet);
  res.count = hitSet.size;
  res.unknown = Array.from(unknownRows);
  if (res.count > 0 && Array.isArray(out.notes)) {
    out.notes.push('⚠️【第' + SUBNEW_RULE_NO + '条 · ' + SUBNEW_NO_BUY_TAG + '】' +
      res.count + ' 只票是【次新股】（展示日 ' + date + ' − 上市日 < ' + SUBNEW_LISTING_DAYS +
      ' 自然日）⇒ 今天【不买】：' + (res.names.length ? res.names.join('、') : '（无新增灰化行）') + '。' +
      (res.stacked.length
        ? '其中 ' + res.stacked.length + ' 只本来就已被别的规则判为不买（' + res.stacked.join('、') +
          '）⇒ 本条按【叠加】处理：并列多一枚【' + SUBNEW_NO_BUY_TAG + '】标签 + 前置本条说明，' +
          '⛔ 不覆盖原标签，两条规则同时生效、互相印证。'
        : '') +
      '⚠️ 全局买点侧否决：所有规则 / 所有通道一律适用；⛔ 不删票、⛔ 不替补、⛔ 不顺延；其它票照常。');
  }
  if (res.unknown.length > 0 && Array.isArray(out.notes)) {
    out.notes.push('⚠️【第' + SUBNEW_RULE_NO + '条 · ' + SUBNEW_NO_BUY_TAG + '】有 ' +
      res.unknown.length + ' 只票的【上市日期】读不到（或上市日晚于展示日）⇒ 本条对它们【判不出 ⇒ 没有施加限制】' +
      '（§10：判不出 ≠ 已确认不是次新）：' + res.unknown.join('、') + '。');
  }
  return res;
}

/**
 * ★★ [ROUNDABOUT 2026-11-29 用户口径，逐字] 第三十九条 · 命中股的【独立买点块】 ★★
 *   「你就单独开一条规则给这类特殊情况，那个UI设计就像其它规则一样，要说明的，不然不清楚怎么选出来的」
 *   「灰化范围现在阶段是题材块，其它不是」
 *
 * ⚠️ 只在命中股【不在任何常规题材块里】时构造（在块里 ⇒ 就地给那一行打标签，⛔ 不重复开块）。
 *   ⛔ 不复用第三十五条那个「抱团块」构造器：那条依赖 30 日榜 / 灰块题材；本条只看三天偏离事实。
 *
 * @param {object} hit `{name, code, window, devP2, devP1, dev0, thr, aucPct}`
 * @param {Array} list 题材块数组（只为找真实成员行拿 code / 占比；取不到也照常出票）
 * @param {object} fOpts finishBuyBlock 的入参
 * @returns {object|null}
 */
export function _buildRoundaboutBuyBlock(hit, list, fOpts) {
  if (!hit || !hit.name) return null;
  const name = String(hit.name).trim();
  const member = _findMemberByName(list, name);
  const code = String(hit.code || (member && member.code) || '').trim();
  const aucText = isFinite(Number(hit.aucPct)) ? (Number(hit.aucPct) > 0 ? '+' : '') + Number(hit.aucPct).toFixed(2) + '%' : '—';
  const devText = function(v) {
    return isFinite(Number(v)) ? (Number(v) > 0 ? '+' : '') + Number(v).toFixed(2) + '%' : '—';
  };
  const winText = Number(hit.window) === 30 ? '30 日' : '10 日';
  const factText = '【' + name + '】9:25 竞价口径的官方偏离值（' + winText + '窗口）：前二交易日 ' +
    devText(hit.devP2) + ' → 前一交易日 ' + devText(hit.devP1) + ' → 今天 ' + devText(hit.dev0) +
    '（红线 ' + (isFinite(Number(hit.thr)) ? Number(hit.thr).toFixed(0) : '—') + '%，逼近档 = 红线的 90%）；' +
    '今天 9:25 竞价 ' + aucText + '（高开）。';

  const block = {
    block: {
      topic: ROUNDABOUT_BLOCK_TOPIC,
      rank: null,
      count: null,
      yiziCount: null,
      members: member ? [member] : []
    },
    rankWord: '',
    pickRank: null,
    reason: '【第' + ROUNDABOUT_RULE_NO + '条 · 绕异动成功（假死回生）】' + factText +
      '前两个交易日连续两天【逼近红线但没越线】、今天该窗口【脱离阈值】且竞价【高开】⇒ ' +
      '说明它是「假死」、绕异动成功 ⇒ 今天其它常规题材块的票一律不买，只买这一只。',
    mode: 'roundabout',
    ruleNo: ROUNDABOUT_RULE_NO,
    isCandidate: false,
    candidateTag: '',
    qualified: true,
    notQualifiedText: '',
    picks: [{
      seq: 1,
      name: name,
      dragonLabel: '',
      dragonRank: null,
      pct: null,
      code: code,
      pctText: '—',
      aucShare: member ? _num(member.aucShare) : null,
      position: ''
    }],
    notes: [
      '⚠️ 本行【不是】题材选股的结果：它按【前两个交易日连续逼近红线 + 今天脱离且高开】单独选出。',
      '【三条同时满足】① 前两个交易日（' + winText + '窗口）连续两天逼近红线（≥ 红线×90%）但没越线；' +
        '② 今天该窗口回到红线×90% 以下（脱离）；③ 今天 9:25 竞价涨幅 > 0。',
      '⚠️ 只认主板（创业板 / 科创板 / 北交所不适用）；不要求跌停、也不看收盘口径。',
      '⚠️ 它今天【不在任何常规题材块里】，所以单独列一行；常规题材块的其它票今天【全部不买】（不替补、不顺延）。',
      '⚠️ 为什么其它票不能买：这只票在监管临界点徘徊两日后还能高开、偏离回落 ⇒ 说明它绕异动成功、' +
        '是「假死」，资金还会围绕它；同一天别的票会被它压制，所以只选它。'
    ].concat(member ? [] : [
      'ℹ️【占比留空的原因】' + name + ' 不在「本日入选题材块的成员名单」里 ⇒ 行上的【竞价占比】取不到值，留空显示。' +
        '⚠️ 这不影响本条结论：判定只吃【三天竞价口径偏离 + 今天竞价涨幅】。'
    ]),
    topic: ROUNDABOUT_BLOCK_TOPIC,
    rank: null,
    count: null,
    yiziCount: null,
    avgVolRatio: null,
    avgVolRatioText: '',
    tier: ROUNDABOUT_BUY_TONE,
    pickCount: 0,
    rangeText: '',
    skippedNames: [],
    isRoundabout: true
  };

  // 客观数据 + 原始买点信号（决策看板同一份实现），再覆盖成本条的标签与说明
  finishBuyBlock(block, fOpts);
  (block.picks || []).forEach(function(p) {
    p.buyActionTag = ROUNDABOUT_BUY_TAG;
    p.buyActionTone = ROUNDABOUT_BUY_TONE;
    p.holdTag = '';
    p.position = '';
    p.roundaboutBuy = true;
    p.actionNote = '【第' + ROUNDABOUT_RULE_NO + '条 · 绕异动成功】' + factText +
      '⇒ 它是今天【唯一可买】的票（只灰常规题材块，其它通道不动）。' +
      '⚠️ 这是「假死回生」买点，不是题材选股；停牌 / 竞价一字的信息照常显示。';
  });
  return block;
}

/**
 * ★★ [ROUNDABOUT 2026-11-29 用户口径，逐字] 第三十九条 · 买点侧收口 ★★
 *
 * 触发事实由组合式注入（`o.roundaboutAbnormal`，⛔ 规则层不取数）；本函数只做「覆盖式改写」：
 *   · 命中股 = 今天【唯一可买】；
 *   · `out.blocks`（**只常规题材块**）里除命中股外的每一只可买票 ⇒ 灰化 + 【绕异动 · 其它不买】、
 *     清仓位/持有、从 `buyNames` 剔除，⛔ 不替补 / 不顺延；
 *   · 命中股在块里 ⇒ 就地打【绕异动成功】标签（⛔ 不重复开块）；
 *   · 命中股不在任何块里 ⇒ 构造独立块 `out.roundaboutBuy`（渲染在灰化容器之外）。
 *   · 其它通道（29条候补 / 抱团 / 补涨 / 新龙 / 承接 / 续命）一律不动（用户口径「现阶段只影响题材块」）。
 *
 * ⚠️ 顺序：必须排在第三十六条 / 第三十八条 / 退潮 / 空仓提醒等所有【块级】改写【之后】，
 *   且排在【卖点段之前】（剔出 buyNames 要赶在卖点判「今天又进买点 ⇒ 持有」之前）。
 * ⚠️ 与第三十四条：`out.abnormal.show === true`（全场空仓）时本条让位（空仓更严）。
 *
 * @param {object} out 计划（原地改）
 * @param {object|null} hit `{name, code, window, devP2, devP1, dev0, thr, aucPct}`
 * @param {object} fOpts finishBuyBlock 的入参
 * @param {Array} list 题材块数组
 * @returns {{count:number, names:string[], inBlock:boolean, block:object|null}}
 */
export function _applyRoundaboutSuccess(out, hit, fOpts, list) {
  const res = { count: 0, names: [], inBlock: false, block: null };
  if (!out || typeof out !== 'object') return res;
  if (out.abnormal && out.abnormal.show) return res;      // 第三十四条全场空仓 ⇒ 让位
  if (!hit || !hit.name) return res;
  const name = String(hit.name).trim();
  if (!name) return res;

  const devText = function(v) {
    return isFinite(Number(v)) ? (Number(v) > 0 ? '+' : '') + Number(v).toFixed(2) + '%' : '—';
  };
  const winText = Number(hit.window) === 30 ? '30 日' : '10 日';
  const aucText = isFinite(Number(hit.aucPct)) ? (Number(hit.aucPct) > 0 ? '+' : '') + Number(hit.aucPct).toFixed(2) + '%' : '—';
  const lead = '【第' + ROUNDABOUT_RULE_NO + '条 · 绕异动成功】今天【' + name + '】前两个交易日连续两天' +
    '（' + winText + '窗口）在监管红线附近徘徊（' + devText(hit.devP2) + ' → ' + devText(hit.devP1) + '），' +
    '今天偏离回到 ' + devText(hit.dev0) + '（脱离）且 9:25 竞价 ' + aucText + '（高开）⇒ 它是「假死回生」的' +
    '绕异动成功票，今天【唯一可买】。';

  let inBlock = false;
  (Array.isArray(out.blocks) ? out.blocks : []).forEach(function(b) {
    if (!b || typeof b !== 'object') return;
    const picks = Array.isArray(b.picks) ? b.picks : [];
    let gray = 0;
    picks.forEach(function(p) {
      if (!p || !p.name) return;
      const nm = String(p.name).trim();
      if (nm === name) {
        inBlock = true;
        p.position = '';
        p.holdTag = '';
        p.buyActionTag = ROUNDABOUT_BUY_TAG;
        p.buyActionTone = ROUNDABOUT_BUY_TONE;
        p.roundaboutBuy = true;
        p.actionNote = lead + '本股就是那只票 ⇒ 今天【照常买】，它是唯一买点（不是题材选股）。';
        if (out.buyNames && typeof out.buyNames.add === 'function') out.buyNames.add(nm);
        return;
      }
      // 已经是「不买」的票不重复改写（保留更具体的原因，§6 一把尺子）
      if (!_isBuyablePick(p)) return;
      gray++;
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = ROUNDABOUT_GRAY_TAG;
      p.buyActionTone = ROUNDABOUT_GRAY_TONE;
      p.noBuyRowGray = true;
      p.roundaboutGray = true;
      p.actionNote = lead + '本股今天【不买】—— 同一天其它常规题材块的票都被它压制；' +
        '⛔ 不替补、⛔ 不顺延（用户口径：当天只买那一只）。';
      res.names.push(nm);
      if (out.buyNames && typeof out.buyNames.delete === 'function') out.buyNames.delete(nm);
    });
    if (gray > 0) {
      b.roundaboutGray = true;
      if (!Array.isArray(b.notes)) b.notes = [];
      b.notes.push('⚠️ ' + lead + '本题材块的票今天【全部不买】（只灰这一块，其它通道不动）。');
    }
    res.count += gray;
  });

  res.inBlock = inBlock;
  if (!inBlock) {
    const blk = _buildRoundaboutBuyBlock(hit, Array.isArray(list) ? list : [], fOpts);
    if (blk) {
      out.roundaboutBuy = blk;
      if (out.buy) out.buy.roundaboutBuy = blk;
      res.block = blk;
      if (out.buyNames && typeof out.buyNames.add === 'function') out.buyNames.add(name);
    }
  }
  return res;
}

/**
 * ★★ [NEW-CYCLE 2026-12-02 用户口径，逐字] ★★
 *   第四十条【首日破百 · 新周期】独立买点块的组装（渲染在灰化容器之外）。
 *
 * 只负责「把 2 只票做成一个 buy 块」（形状与 `_buildRoundaboutBuyBlock` 同款），
 * 判定与选票在 `new-cycle-first100.js`（纯函数，§6）。
 *
 * @param {Array<object>} rows `pickNewCycleContinue` 返回的 1~2 只：`{name, code, streak, r20pct, r20rank, isYizi}`
 * @param {Array} list 题材块数组（取成员补竞价占比）
 * @param {object} fOpts finishBuyBlock 入参
 * @param {{topic?:string, count?:number|null, note?:string, calc?:Array<string>}} [meta]
 * @returns {object|null}
 */
export function _buildNewCycleBuyBlock(rows, list, fOpts, meta) {
  const arr = (Array.isArray(rows) ? rows : []).filter(function(r) { return r && r.name; });
  if (arr.length === 0) return null;
  const m = meta || {};
  const _roleOf = function(r) {
    const isD = !!(m.dragon && r.name === m.dragon.name);
    const isS = !!(m.streakTop && r.name === m.streakTop.name);
    if (isD && isS) return '总龙+连板最高';
    if (isD) return '题材总龙';
    if (isS) return '连板最高';
    return '候选';
  };
  const facts = arr.map(function(r) {
    const member = _findMemberByName(list, r.name);
    return {
      seq: 0,
      name: String(r.name).trim(),
      dragonLabel: '',
      dragonRank: _num(r.r20rank),
      pct: _num(r.r20pct),
      code: String(r.code || (member && member.code) || '').trim(),
      pctText: formatRangePct(r.r20pct),
      aucShare: member ? _num(member.aucShare) : null,
      position: ''
    };
  });
  facts.forEach(function(f, i) { f.seq = i + 1; });

  const pickText = function(r) {
    return _roleOf(r) + '（20日第 ' + (r.r20rank === null || r.r20rank === undefined ? '—' : r.r20rank) +
      ' 名 ' + (isFinite(Number(r.r20pct)) ? Number(r.r20pct).toFixed(2) + '%' : '—') +
      '；昨天 ' + (Number(r.streak) || 0) + ' 连板' +
      (r.isYizi === true ? '；竞价一字，等下杀买' : '') + '）';
  };
  const factLine = arr.map(function(r) {
    return '【' + r.name + '】' + pickText(r);
  }).join('；');

  const block = {
    block: {
      topic: NEW_CYCLE_BLOCK_TOPIC,
      rank: null,
      count: null,
      yiziCount: null,
      members: []
    },
    rankWord: '',
    pickRank: null,
    reason: '【第' + NEW_CYCLE_RULE_NO + '条 · 首日破百 · 新周期】今天「最近多板」数量首次过百' +
      (meta && isFinite(Number(m.count)) ? '（' + m.count + ' 只）' : '') +
      '，新周期开启、抱团规则让路 ⇒ 从【竞价一字最多】的题材【' + String(m.topic || '') + '】里' +
      (isFinite(Number(m.yiziCount)) ? '（一字 ' + m.yiziCount + ' 只）' : '') +
      '按 20日涨幅竞价口径选【题材总龙】+ 同题材【连板最高】（相同 ⇒ 只买 1 只；只主板；竞价一字照选、挂「等下杀买」）。' + factLine + '。',
    mode: 'newCycle',
    ruleNo: NEW_CYCLE_RULE_NO,
    isCandidate: false,
    candidateTag: '',
    qualified: true,
    notQualifiedText: '',
    picks: facts,
    notes: [
      '⚠️ 本行【不是】常规题材选股的结果：它按【最近多板首次过百 = 新周期节点】单独选出。',
      '【触发】前一交易日「最近多板」数量 < 100、当天 > 100（严格）；连续过百不重复触发，回落到 100 以下后再破百算新首日。',
      '【选题材】与题材 toggle 统计条同源：取【竞价一字最多】（统计条同口径，含各板）；并列取成员数最多；总成员 < 4 只作废。',
      '【选票】该题材里：① 20日涨幅 · 9:26 竞价口径名次最靠前 = 题材总龙；② 同题材连板最高；' +
        '两只相同 / 没有连板票 ⇒ 只买 1 只。只主板；竞价一字【照常选进、只挂「' + AUCTION_YIZI_WAIT_TAG + '」标签】（⛔ 不排除、不顺延）。'
    ].concat(Array.isArray(m.calc) ? m.calc : [])
      .concat([
        '【让路】命中日只买选出的 1~2 只：第三十四条监管异动、第十九条空仓日、抱团 / 补涨 / 候补 / 新龙 / 承接 /' +
          '绕异动等全部让路；唯一保留第三十七条【新龙续命】。卖点侧不变。',
        m.note ? ('⚠️ ' + m.note) : ''
      ]).filter(function(s) { return !!s; }),
    topic: NEW_CYCLE_BLOCK_TOPIC,
    rank: null,
    count: null,
    yiziCount: null,
    avgVolRatio: null,
    avgVolRatioText: '',
    tier: NEW_CYCLE_BUY_TONE,
    pickCount: 0,
    rangeText: '',
    skippedNames: [],
    isNewCycle: true
  };

  finishBuyBlock(block, fOpts);
  (block.picks || []).forEach(function(p, i) {
    const r = arr[i] || {};
    p.buyActionTag = NEW_CYCLE_BUY_TAG;
    p.buyActionTone = NEW_CYCLE_BUY_TONE;
    p.holdTag = '';
    p.position = '';
    p.newCycleBuy = true;
    p.actionNote = '【第' + NEW_CYCLE_RULE_NO + '条 · 首日破百 · 新周期】' + pickText(r) + ' ⇒ ' +
      '今天照常买：它是一字最多题材【' + String(m.topic || '') + '】里的' + _roleOf(r) +
      '（20日涨幅取 9:26 竞价口径；只主板）。' +
      (r.isYizi === true ? '竞价一字涨停 ⇒ 挂【' + AUCTION_YIZI_WAIT_TAG + '】，等下杀再买。' : '');
    if (r.isYizi === true) {
      p.waitBuyTag = AUCTION_YIZI_WAIT_TAG;
      p.auctionYiziTag = AUCTION_YIZI_WAIT_TAG;
    }
  });
  return block;
}

/**
 * ★★ [TOPIC-SOURCE 2026-12-03 用户报障「题材数量你计算不对吧」] ★★
 *   第42/43条按「数量最多题材」、第40条按「竞价一字最多题材」，
 *   题材分组必须与【早盘竞价看板 · 题材 toggle 统计条】同源（第40条另读同一统计条的 `yiziCount`）。
 *
 * 用户原话：「打开早盘竞价看板，单独打开题材 toggle，里面不是有很多题材分类吗？都是不重复的，
 *   每个题材上面还有一栏统计条，上面写有题材平均量比，数量等，那个数量就是题材的总数量啊。
 *   我是根据这个来判断题材数量的……12月2日，数量最多的是电子通信算力啊 70 只，
 *   你那个最多的半导体 53 只，我不知道从哪里来的」。
 *
 * 🔴 旧实现读的是 `list`（= collectDecisionTopics 的细分题材块：半导体 53 / 通信 11 / …），
 *   那是「题材库细分串」分组；而 toggle 统计条是【核心大类】分组（core_topics 归一：
 *   半导体 + 通信 + 消费电子 … ⇒ 电子/通信/算力 70）⇒ 两个口径对不上，选出来的题材必然不同。
 * ⇒ 组合式把 toggle 那一份分组（`getPrimaryTopicMap(getTodayGroupList(d), d)` 先把每只票裁到
 *   唯一主题材，再按主题材计数；✅ 与屏幕统计条同一函数/同一口径）
 *   作为 `opts.topicGroups` 注入；第42/43条取数量最高的大类，第40条取一字数量最高的大类。
 *   ⛔ 不能再直接用 `getTopicGroups` 的组：一只票可同时属于多个组，组内数量会虚高
 *      （06-22「小金属 18 只、一字 2」会被半导体的大组顶掉）。
 * ⚠️ 没注入（旧调用方 / 单测夹具）⇒ 退回按 `list` 细分题材块，§11 零行为变化。
 *
 * @param {Array} list 细分题材块（成员含 name / isYizi / code / pct / aucPct …）
 * @param {object} o 规则入参（读 o.topicGroups）
 * @returns {{topic:string, count:number|null, members:Array}|null}
 */
function _countMainBoardYizi(members) {
  let n = 0;
  (Array.isArray(members) ? members : []).forEach(function(m) {
    if (!m || m.isYizi !== true) return;
    if (isMainBoardRankEligible(String(m.code || ''))) n++;
  });
  return n;
}

/**
 * @param {Array} list 细分题材块
 * @param {object} o 规则入参（读 o.topicGroups）
 * @param {'count'|'yizi'} [pickMode] 选题材口径：
 *   · 'count'（默认 / 第42/43条）= 成员数最多；
 *   · 'yizi'（第40条，2026-12-07 用户口径）= 竞价一字最多（与题材 toggle 统计条同口径，含各板；
 *      买点侧仍只买主板，由 `pickNewCycleContinue` 单独过滤），并列取成员数最多，总成员 < 4 作废。
 */
function _pickTopicGroup(list, o, pickMode) {
  const byYizi = pickMode === 'yizi';
  const tg = (o && Array.isArray(o.topicGroups)) ? o.topicGroups : null;
  const blocks = (Array.isArray(list) ? list : []).filter(function(t) {
    return t && t.topic && Array.isArray(t.members) && t.members.length > 0;
  });
  if (tg && tg.length > 0) {
    // ① 与 toggle 同源：核心大类分组，数量 = 该组正式名单股票数
    // ② 优先用 toggle 一起带下来的 `membersDetail`（完整成员行，不依赖 list 是否收录）；
    //    旧调用方没有 `membersDetail` ⇒ 退回「成员名 → 细分题材块」映射（§11 兼容）。
    const byName = new Map();
    blocks.forEach(function(b) {
      b.members.forEach(function(m) {
        const nm = String((m && m.name) || '').trim();
        if (nm && !byName.has(nm)) byName.set(nm, m);
      });
    });
    const cands = [];
    tg.forEach(function(g) {
      if (!g || !g.topic || !Array.isArray(g.members) || g.members.length === 0) return;
      const c = _num(g.count);
      if (c === null) return;
      if (byYizi && c < 4) return;   // 用户口径：总成员 < 4 只作废（与常规门槛一致）
      let members = [];
      // ★ [NEW-CYCLE-HIDDEN-ROWS 2026-12-07 用户口径] `membersDetail` = 当天看板【全量行】
      //   （正式 + 观察组 / 龙头组 / 20天补 / 30天补灰行），用于选票；宿迁联盛这类补位票
      //   不在正式名单里，但必须参与 20日总龙 / 连板比较。`count` / `yiziCount` 仍是正式成员口径，
      //   保证题材排名与统计条数字逐字一致。
      if (Array.isArray(g.membersDetail) && g.membersDetail.length > 0) {
        members = g.membersDetail.filter(function(m) { return !!(m && m.name); });
      } else {
        g.members.forEach(function(n) {
          const nm = String(n || '').trim();
          const m = nm ? byName.get(nm) : null;
          if (m) members.push(m);
        });
      }
      if (members.length === 0) return;
      const yz = (_num(g.yiziCount) !== null) ? _num(g.yiziCount) : _countMainBoardYizi(members);
      cands.push({
        topic: String(g.topic || ''),
        count: c,
        yiziCount: yz,
        order: _num(g.order),
        members: members
      });
    });
    let best = null;
    cands.forEach(function(x) {
      if (!best) { best = x; return; }
      if (byYizi) {
        if (x.yiziCount > best.yiziCount) { best = x; return; }
        if (x.yiziCount < best.yiziCount) return;
      }
      if (x.count > best.count) { best = x; return; }
      if (x.count < best.count) return;
      const oa = (x.order === null ? 9999 : x.order);
      const ob = (best.order === null ? 9999 : best.order);
      if (oa < ob) best = x;
    });
    if (!best) return null;
    return { topic: best.topic, count: best.count, members: best.members, yiziCount: best.yiziCount };
  }
  // ③ 旧口径（未注入 topicGroups）：细分题材块
  const cands = blocks.map(function(b) {
    const c = _num(b.count);
    if (c === null) return null;
    const yz = (_num(b.yiziCount) !== null) ? _num(b.yiziCount) : _countMainBoardYizi(b.members);
    return { topic: String(b.topic || ''), count: c, yiziCount: yz, rank: _num(b.rank), members: b.members };
  }).filter(function(x) {
    if (!x) return false;
    if (byYizi && x.count < 4) return false;
    return true;
  });
  let best = null;
  cands.forEach(function(x) {
    if (!best) { best = x; return; }
    if (byYizi) {
      if (x.yiziCount > best.yiziCount) { best = x; return; }
      if (x.yiziCount < best.yiziCount) return;
    }
    if (x.count > best.count) { best = x; return; }
    if (x.count < best.count) return;
    const ra = (x.rank === null ? 9999 : x.rank);
    const rb = (best.rank === null ? 9999 : best.rank);
    if (ra < rb) best = x;
  });
  if (!best) return null;
  return { topic: best.topic, count: best.count, members: best.members, yiziCount: best.yiziCount };
}

/**
 * ★★ [NEW-CYCLE 2026-12-02 用户口径，逐字] ★★
 *   第四十条【首日破百 · 新周期】· 买点侧收口（最高优先级）。
 *
 * 用户原话：
 *   「所以这个是一个新节点，所有规则要让路的，包括异动，因为新周期开始，就开始选新股票了」
 *   「除了续命，所以其它全部灰化，因为续命实际上不是买点……续命可以保留（作为当天持有或者卖出依据）」
 *   ★ 2026-12-07 用户修订：「首次破百日，是不限制前面两天是否数量小于80」「前面门槛降低了，
 *     前面两天小于100就可以」「一字选题材只用于第40条，42-43条还是按照原来的数量计算」
 *     「第40条选票直接换成『20日总龙 + 连板最高』」。
 *
 * ⇒ 命中日：
 *   · 只买【竞价一字最多题材】里的「20日竞价总龙 + 同题材连板最高」（相同 / 无连板 ⇒ 1 只）；
 *   · 其它所有买点行灰化（【首日破百 · 其它不买】）、移出 buyNames，独立通道直接让路（置 null）；
 *   · 第三十四条（全场空仓）与第十九条（空仓提醒）也被压过（标语的 show 关掉）；
 *   · 唯一保留 `out.newDragonLife`（第三十七条续命：不是买点，是持有 / 卖出依据）。
 * ⚠️ 必须排在【所有块级改写之后、卖点段之前】；数据闸门仍在更后面（数据缺失优先硬空仓）。
 *
 * @param {object} out 计划（原地改）
 * @param {{counts?:object, streakByName?:Map, pctMap?:Map, range20Rank?:Map, topicGroups?:Array}} [opts]
 * @param {Array} list 题材块数组
 * @param {object} fOpts finishBuyBlock 入参
 * @returns {{hit:boolean, topic:string, count:number|null, picks:Array, note:string}}
 */
export function _applyNewCycleFirst100(out, opts, list, fOpts) {
  const res = { hit: false, fakeBreach: false, topic: '', count: null, yiziCount: null, picks: [], note: '' };
  if (!out || typeof out !== 'object') return res;
  const o = opts || {};
  // ★★ [NEW-CYCLE-KEY 2026-12-02 用户报障「11-30 还是老结果」] 🔴 键名对不上：
  //   组合式注入的是 `{today, prev, prev2}`，判定层契约是 `{todayCount, prevCount, prev2Count}` ⇒
  //   judge 三个值全是 undefined ⇒ ok:false ⇒ 本条永远「判不出」、永远不接管（11-30 的现场）。
  //   ⇒ 在边界做一次显式归一（两种键名都收），并保留 `today` 等原键不做就不覆盖。
  const _c = o.counts || {};
  const _counts = {
    todayCount: (_c.todayCount !== undefined) ? _c.todayCount : _c.today,
    prevCount: (_c.prevCount !== undefined) ? _c.prevCount : _c.prev,
    prev2Count: (_c.prev2Count !== undefined) ? _c.prev2Count : _c.prev2
  };
  // 🔴 [NEW-CYCLE-TOTAL-COUNT 2026-12-12] 各数的【口径来源】（total / shuliang / null）：
  //   本函数内多处文案要按来源分别措辞，统一在这里取一次（⛔ 不许各处自己猜「是不是合计」）。
  const _ncSrc = (o.counts && o.counts.sources) ? o.counts.sources : {};
  const trig = judgeNewCycleTrigger(_counts);
  if (!trig.ok) {
    // ★★ [NEW-CYCLE-PENDING 2026-12-02 用户报障「11-30 还是老结果」]
    //   事实没到齐时也**必须挂一份显式事实**（ok:false）：定稿门控 / 存档指纹靠它判
    //   「这份结论是不是在第四十条输入缺失时算出来的」，⛔ 不能只返回 null 让上层无法区分
    //   「不是节点日」和「还没读到计数」。
    out.newCycle = {
      ok: false, hit: false,
      today: trig.today, prev: trig.prev, prev2: trig.prev2,
      note: trig.note || ''
    };
    if (trig.note) out.notes.push('⚠️【第' + NEW_CYCLE_RULE_NO + '条 · 首日破百 · 新周期】' + trig.note);
    return res;
  }
  if (!trig.hit) {
    // 事实到齐、只是今天不是首次过百 ⇒ 同样留痕（ok:true），存档才允许写入。
    out.newCycle = {
      ok: true, hit: false,
      today: trig.today, prev: trig.prev, prev2: trig.prev2,
      note: ''
    };
    return res;
  }

  // ① 一字最多的题材（★ 与题材 toggle 统计条同源：核心大类分组；未注入 ⇒ 细分题材块）
  //   ★ [NEW-CYCLE-YIZI-TOPIC 2026-12-07 用户口径] 只改第40条：竞价一字最多（只主板），
  //     并列取成员数最多；总成员 < 4 只作废。第42/43条仍走默认 'count'。
  const topicBlock = _pickTopicGroup(list, o, 'yizi');

  res.hit = true;
  if (!topicBlock) {
    res.note = '读不到可用题材（总成员 ≥ 4 且有一字统计）⇒ 本条【判不出】，本次不接管（其它规则照常）。';
    out.newCycle = {
      ok: true, hit: false,
      today: trig.today, prev: trig.prev, prev2: trig.prev2,
      note: res.note
    };
    out.notes.push('⚠️【第' + NEW_CYCLE_RULE_NO + '条 · 首日破百 · 新周期】' + res.note);
    return res;
  }
  res.topic = String(topicBlock.topic || '');
  res.count = _num(topicBlock.count);
  res.yiziCount = _num(topicBlock.yiziCount);

  // ★★ [FAKE-BREACH 2026-12-07 用户口径，逐字] 第40条的【伪破百日】限制：★
  //   「如果破百日，最多一字数量是1的，那个规则是失效的……一字数量大于等于2可以。
  //     不然破百日也是空仓日，因为太弱了，很容易吃面，大亏。这个叫伪破百日。
  //     伪破百日空仓，次日也空仓，因为很危险。之后按照旧规则。」
  //   ⇒ 一字口径与老实盘破百那天选题材【同一把尺子】（`topicBlock.yiziCount` = 题材 toggle 统计条，
  //     数该题材全部正式成员，含创业板 / 北交所）—— 用户原话「不变啊」。
  //   ⚠️ 判不出（yiziCount 缺失）⇒ 不当伪破百（§10 判不出 ≠ 空仓），照常走下面的正常选票。
  if (res.yiziCount !== null && res.yiziCount < FAKE_BREACH_MIN_YIZI) {
    const _skip = '【第' + NEW_CYCLE_RULE_NO + '条 · 伪破百日】';
    const _detail = '第' + NEW_CYCLE_RULE_NO + '条：今天虽然「首日破百」（前一交易日 ' +
      countSourceText(_ncSrc.prev, trig.prev) + ' ＜ ' + NEW_CYCLE_PREV_BELOW +
      ' → 今天 ' + countSourceText(_ncSrc.today, trig.today) + ' ＞ ' + NEW_CYCLE_TODAY_MIN + '），' +
      '但【一字最多的题材】是【' + res.topic + '】（成员 ' + (res.count === null ? '—' : res.count) +
      ' 只），9:25 竞价一字只有 ' + res.yiziCount + ' 只（＜ ' + FAKE_BREACH_MIN_YIZI + '）' +
      '⇒ 判为【伪破百日】：破百了却凑不出 ' + FAKE_BREACH_MIN_YIZI + ' 只一字，说明是虚火、太弱，' +
      '当天很容易吃面大亏 ⇒ 今天【完全空仓、一只都不进】（不留观察行）。' +
      '下一个交易日（D+1）同样空仓；从 D+2 起恢复旧规则（第42/43条新周期窗口不启动），' +
      '直到下一次【真破百】（一字 ≥ ' + FAKE_BREACH_MIN_YIZI + ' 只）才重新开周期。';
    res.fakeBreach = true;
    // ① 顶部标语（cashAlert.show 驱动买点侧整段灰化；kind 触发醒目样式）
    out.cashAlert = {
      show: true,
      kind: 'fakeBreach',
      ruleNo: NEW_CYCLE_RULE_NO,
      topic: res.topic,
      rank: null,
      avgVolRatio: null,
      avgVolRatioText: '—',
      threshold: null,
      headline: FAKE_BREACH_CASH_HEADLINE,
      detail: _detail,
      abnormalNames: []
    };
    out.abnormal = TVRB_ABNORMAL_NONE;
    // ② 全部独立通道让路（含第三十七条续命：用户口径「一只不留，完全空仓」）
    const _nullKeys = ['roundaboutBuy', 'range10Backup', 'weakHuddle', 'catchUp', 'top30Huddle',
      'newDragon', 'nextDayCarry', 'divergeBuy', 'ebbBuy', 'noYizi', 'smallTopic', 'bigTopic',
      'ebbSecond', 'newDragonLife', 'newCycleBuy', 'range30WeakCatchup'];
    _nullKeys.forEach(function(k) {
      out[k] = null;
      if (out.buy && typeof out.buy === 'object') out.buy[k] = null;
    });
    // ③ 所有买点行灰化 + 写清原因（⛔ 票不删，供用户核对；买点名单清空）
    eachBuyBlock(out, function(b) {
      if (!b || typeof b !== 'object') return;
      const picks = Array.isArray(b.picks) ? b.picks : [];
      let gray = 0;
      picks.forEach(function(p) {
        if (!p || !p.name) return;
        const _alreadyNoBuy = !_isBuyablePick(p);
        gray++;
        p.position = '';
        p.holdTag = '';
        p.noBuyRowGray = true;
        p.fakeBreachGray = true;
        if (_alreadyNoBuy) {
          p.actionNote = String(p.actionNote || '') +
            '；' + _skip + '今天判为【伪破百日】（一字最多的题材【' + res.topic + '】只有 ' + res.yiziCount +
            ' 只一字 ＜ ' + FAKE_BREACH_MIN_YIZI + '）⇒ 完全空仓，本股今天同样不买。';
        } else {
          p.buyActionTag = FAKE_BREACH_GRAY_TAG;
          p.buyActionTone = FAKE_BREACH_GRAY_TONE;
          p.actionNote = _skip + '今天【伪破百日】—— 首日破百但一字最多的题材【' + res.topic +
            '】只有 ' + res.yiziCount + ' 只竞价一字（＜ ' + FAKE_BREACH_MIN_YIZI +
            '），太弱、容易吃面 ⇒ 完全空仓，本股今天【不买】（旧规则全部让路，不替补 / 不顺延）。' +
            '明日（D+1）同样空仓，D+2 起恢复旧规则。';
        }
        if (out.buyNames && typeof out.buyNames.delete === 'function') out.buyNames.delete(p.name);
      });
      if (gray > 0) b.fakeBreachGray = true;
    });
    if (out.buyNames && typeof out.buyNames.clear === 'function') out.buyNames.clear();
    out.pickCount = 0;
    // ④ 事实留痕（视图 / 存档 / 次日第41条 / D+2 判窗口是否成立）
    out.newCycle = {
      ok: true,
      hit: true,
      fakeBreach: true,
      today: trig.today,
      prev: trig.prev,
      prev2: trig.prev2,
      topic: res.topic,
      count: res.count,
      yiziCount: res.yiziCount,
      picks: [],
      missing: [],
      note: '伪破百日（一字不足 ' + FAKE_BREACH_MIN_YIZI + ' 只）⇒ 当天 + 次日空仓，D+2 起回旧规则。',
      calc: [
        '【计算过程 · 可逐条对照】① 触发：前一交易日 ' + trig.prev + ' → 当天 ' + trig.today +
          '（前一交易日 ＜ ' + NEW_CYCLE_PREV_BELOW + '、当天 ＞ ' + NEW_CYCLE_TODAY_MIN + '）⇒ 首日破百成立。',
        '② 选题材：按竞价一字数量降序 ⇒ 一字最多的是【' + res.topic + '】' +
          (res.count === null ? '' : '（总成员 ' + res.count + ' 只）') + '，它只有 ' + res.yiziCount + ' 只一字。',
        '③ 判定：一字 ' + res.yiziCount + ' ＜ ' + FAKE_BREACH_MIN_YIZI + ' ⇒ 【伪破百日】⇒ 今天完全空仓，不进票。',
        '④ 后续：D+1（下一个交易日）同样空仓；D+2 起恢复旧规则；下一次真破百（一字 ≥ ' +
          FAKE_BREACH_MIN_YIZI + '）才重新开周期。'
      ]
    };
    out.notes.push('⚠️' + _skip + _detail);
    res.note = out.newCycle.note;
    return res;
  }

  // ② 选票（★ 2026-12-07 用户口径：改用第42/43条同一方法 —— 20日总龙 + 连板最高；
  //   含竞价一字，只挂「等下杀买」；总龙=连板最高 ⇒ 只买 1 只）
  const streakMap = (o.streakByName instanceof Map) ? o.streakByName : null;
  const pctMap = (o.pctMap instanceof Map) ? o.pctMap : null;
  const r20Map = (o.range20Rank instanceof Map) ? o.range20Rank : null;
  let usedClose = false;
  const streakOf = function(name) {
    if (!streakMap) return null;
    const r = streakMap.get(String(name || '').trim());
    if (!r) return null;
    return _num(r.streak);
  };
  const pctOf = function(name, member) {
    if (pctMap) {
      const v = pctMap.get(String(name || '').trim());
      const p1 = (v && typeof v === 'object') ? _num(v.pct) : _num(v);
      if (p1 !== null) return { pct: p1, basis: 'auction' };
    }
    usedClose = true;
    return { pct: _num(member && member.pct), basis: 'close' };
  };
  const picked = pickNewCycleContinue({
    members: topicBlock.members,
    streakOf: streakOf,
    rank20Of: function(name) {
      if (!r20Map) return null;
      return r20Map.get(String(name || '').trim()) || null;
    },
    pctOf: pctOf,
    mainBoardOf: function(code) { return isMainBoardRankEligible(code); }
  });
  if (!picked.ok) {
    // ★ [§10] 20日竞价名次 / 名单未就绪 ⇒ 判不出总龙，不接管（旧规则照常），⛔ 不猜。
    res.note = picked.note;
    out.newCycle = {
      ok: true, hit: false,
      today: trig.today, prev: trig.prev, prev2: trig.prev2,
      note: res.note
    };
    out.notes.push('⚠️【第' + NEW_CYCLE_RULE_NO + '条 · 首日破百 · 新周期】' + res.note);
    return res;
  }
  const rows = (Array.isArray(picked.picks) ? picked.picks : []).slice();
  const keep = new Set(rows.map(function(r) { return r.name; }));
  res.picks = rows;
  res.note = picked.note || '';

  // ★★ [NEW-CYCLE-CALC 2026-12-03 用户要求] 「那两只股票是计算出来的，不是指定的」
  //   ⇒ 说明里逐步写出：触发计数 → 题材排名 → 两档候选与名次 → 取第 1 名。
  //   ⛔ 这里的数字全部来自本次真实计算（trig / res / picked），不许另写死的示例。
  const _pctTxt = function(v) { return isFinite(Number(v)) ? Number(v).toFixed(2) + '%' : '—'; };
  const _calcBasis = usedClose ? '收盘口径' : '9:26 竞价口径';
  const _calcBasisNote = usedClose ? '；竞价口径未就绪' : '';
  // ★ 说明区的「题材排名」必须与选票用同一份分组（toggle 统计条口径）：
  //   注入了 topicGroups ⇒ 用核心大类；否则退回细分题材块（与旧文案一致，§11）。
  const _rankSrc = (Array.isArray(o.topicGroups) && o.topicGroups.length > 0)
    ? o.topicGroups.filter(function(t) {
        return t && t.topic && Array.isArray(t.members) && t.members.length > 0 && _num(t.count) !== null;
      }).map(function(t) {
        return { topic: t.topic, count: t.count, yiziCount: _num(t.yiziCount), rank: t.order };
      })
    : list;
  const _rankTopics = (Array.isArray(_rankSrc) ? _rankSrc : []).filter(function(t) {
    return t && t.topic && Array.isArray(t.members) && t.members.length > 0 && _num(t.count) !== null;
  }).slice().sort(function(a, b) {
    const ya = _num(a.yiziCount); const yb = _num(b.yiziCount);
    const dy = (yb === null ? -1 : yb) - (ya === null ? -1 : ya);
    if (dy !== 0) return dy;
    const d = _num(b.count) - _num(a.count);
    if (d !== 0) return d;
    const ra = _num(a.rank); const rb = _num(b.rank);
    return (ra === null ? 999 : ra) - (rb === null ? 999 : rb);
  }).slice(0, 3);
  const _topicTxt = _rankTopics.map(function(t) {
    const yz = _num(t.yiziCount);
    return t.topic + '(' + _num(t.count) + '只' + (yz === null ? '' : '·一字' + yz) + ')';
  }).join(' > ');
  const _roleOf = function(r) {
    const isD = !!(picked.dragon && r.name === picked.dragon.name);
    const isS = !!(picked.streakTop && r.name === picked.streakTop.name);
    if (isD && isS) return '总龙+连板最高';
    if (isD) return '题材总龙（20日名次最靠前）';
    if (isS) return '连板最高';
    return '候选';
  };
  const _rowTxt = function(r) {
    return r.name + '（' + _roleOf(r) +
      (r.isYizi === true ? '；竞价一字，等下杀买' : '') +
      '；20日第 ' + (r.r20rank === null || r.r20rank === undefined ? '—' : r.r20rank) + ' 名 ' +
      _pctTxt(r.r20pct) + '；昨天 ' + (Number(r.streak) || 0) + ' 连板）';
  };
  const calcLines = [
    '【计算过程 · 可逐条对照】① 触发：前一交易日 ' + trig.prev +
      ' → 当天 ' + trig.today + '（看板顶部「最近多板」合计行数；前一交易日 < 100、当天 > 100，严格比较；' +
      '不再要求前两日 < 80）。',
    '② 选题材：按竞价一字数量（只主板·9:25 一字）从多到少 ' + (_topicTxt || '—') + ' ⇒ 取【' + res.topic + '】' +
      ((res.count !== null && res.count !== undefined) ? '（总成员 ' + res.count + ' 只）' : '') + '。',
    '③ 选票：该题材里【20日涨幅 · 9:26 竞价口径】名次最靠前 = 题材总龙' +
      (picked.dragon ? '【' + picked.dragon.name + '】' : '—') + '；同题材【连板最高】= ' +
      (picked.streakTop ? '【' + picked.streakTop.name + '】（' + (Number(picked.streakTop.streak) || 0) + ' 连板）' : '无（只买总龙）') +
      '；两只相同 ⇒ 只买 1 只。',
    '④ 本次买：' + (rows.length ? rows.map(_rowTxt).join('、') : '无') +
      (_calcBasisNote ? '（' + _calcBasis + _calcBasisNote + '）' : '') + '。',
    '★ 票不是预先指定的：先按计数触发 → 再按一字数量选题材 → 再按20日竞价名次 + 连板算票；换一天数据变了，票就跟着变。'
  ];
  res.calc = calcLines;

  // ③ 让路：独立通道全部置 null（第三十七条续命保留）
  const _nullKeys = ['roundaboutBuy', 'range10Backup', 'weakHuddle', 'catchUp', 'top30Huddle',
    'newDragon', 'nextDayCarry', 'divergeBuy', 'ebbBuy', 'noYizi', 'smallTopic', 'bigTopic', 'ebbSecond',
    'range30WeakCatchup'];
  _nullKeys.forEach(function(k) {
    if (k !== 'newDragonLife') out[k] = null;
    if (out.buy && typeof out.buy === 'object') out.buy[k] = null;
  });
  // 第三十四条 / 第十九条让路（标语会与「今天只买 1~2 只」正面矛盾）
  out.abnormal = TVRB_ABNORMAL_NONE;
  out.cashAlert = TVRB_CASH_ALERT_NONE;

  // ④ 灰化 / 就地打标签（命中股若已在题材块里，就地改成买点，不重复开块）
  const found = new Set();
  eachBuyBlock(out, function(b) {
    if (!b || typeof b !== 'object') return;
    if (out.newDragonLife && b === out.newDragonLife) return;   // 第三十七条保留
    const picks = Array.isArray(b.picks) ? b.picks : [];
    let gray = 0;
    picks.forEach(function(p) {
      if (!p || !p.name) return;
      const nm = String(p.name).trim();
      if (keep.has(nm)) {
        found.add(nm);
        p.position = '';
        p.holdTag = '';
        p.buyActionTag = NEW_CYCLE_BUY_TAG;
        p.buyActionTone = NEW_CYCLE_BUY_TONE;
        p.newCycleBuy = true;
        const r = rows.filter(function(x) { return x.name === nm; })[0] || {};
        p.actionNote = '【第' + NEW_CYCLE_RULE_NO + '条 · 首日破百 · 新周期】' + _roleOf(r) +
          '（20日涨幅第 ' + (r.r20rank === null || r.r20rank === undefined ? '—' : r.r20rank) + ' 名 ' +
          _pctTxt(r.r20pct) + '；昨天 ' + (Number(r.streak) || 0) + ' 连板）⇒ 今天照常买' +
          (r.isYizi === true
            ? '；竞价一字涨停 ⇒ 挂【' + AUCTION_YIZI_WAIT_TAG + '】，等下杀再买。'
            : '。');
        if (r.isYizi === true) {
          p.waitBuyTag = AUCTION_YIZI_WAIT_TAG;
          p.auctionYiziTag = AUCTION_YIZI_WAIT_TAG;
        }
        if (out.buyNames && typeof out.buyNames.add === 'function') out.buyNames.add(nm);
        return;
      }
      // ★★ [NEW-CYCLE-GRAY 2026-12-02 用户报障「九阳股份为什么还正常显示，不是灰化吗」]
      //   🔴 原实现 `if (!_isBuyablePick(p)) return;` 把【已经是「不买」的票】（如第十九条
      //   「分歧日不买」/ 第三十六「逼近红线不买」）直接跳过 ⇒ 既不写 `noBuyRowGray`，
      //   也不给块盖 `newCycleGray` ⇒ 视图按「正常行」渲染，看着就是没让路。
      //   ⇒ 保留它更具体的不买理由（标签 / 说明不动），但**必须补上灰化旗子**；
      //     能买的旧票仍然改写成「首日破百 · 其它不买」。
      const _alreadyNoBuy = !_isBuyablePick(p);
      gray++;
      p.position = '';
      p.holdTag = '';
      p.noBuyRowGray = true;
      p.newCycleGray = true;
      if (_alreadyNoBuy) {
        p.actionNote = String(p.actionNote || '') +
          '；【第' + NEW_CYCLE_RULE_NO + '条】今天只买【一字最多】题材【' + res.topic +
          '】里的「20日竞价总龙 + 连板最高」 ⇒ 本股今天不买（灰化），旧规则让路。';
      } else {
        p.buyActionTag = NEW_CYCLE_GRAY_TAG;
        p.buyActionTone = NEW_CYCLE_GRAY_TONE;
        p.actionNote = '【第' + NEW_CYCLE_RULE_NO + '条 · 首日破百 · 新周期】今天只买【一字最多】题材【' +
          res.topic + '】里的「20日竞价总龙 + 连板最高」；本股今天【不买】—— 所有旧规则（异动 / 空仓日 / 抱团 /' +
          '候补 / 新龙 / 补涨 / 承接 / 绕异动）在这个节点一律让路。⛔ 不替补、不顺延。';
      }
      if (out.buyNames && typeof out.buyNames.delete === 'function') out.buyNames.delete(nm);
    });
    if (gray > 0) b.newCycleGray = true;
  });

  // ⑤ 不在任何题材块里的命中股 ⇒ 独立块（灰化容器之外）
  const remain = rows.filter(function(r) { return !found.has(r.name); });
  let blk = null;
  if (remain.length > 0) {
    blk = _buildNewCycleBuyBlock(remain, list, fOpts, {
      topic: res.topic,
      count: res.count,
      yiziCount: res.yiziCount,
      dragon: picked.dragon,
      streakTop: picked.streakTop,
      calc: calcLines,
      note: usedClose ? '10日涨幅的竞价口径未就绪 ⇒ 展示用 10日涨幅已退回收盘口径（选票仍按 20日竞价名次 / 连板）。' : ''
    });
    if (blk) {
      out.newCycleBuy = blk;
      if (out.buy && typeof out.buy === 'object') out.buy.newCycleBuy = blk;
    }
  }

  // ⑥ buyNames 只保留：2 只命中股 + 第三十七条续命票
  if (out.buyNames && typeof out.buyNames.clear === 'function') {
    out.buyNames.clear();
    keep.forEach(function(nm) { out.buyNames.add(nm); });
    if (out.newDragonLife) {
      (out.newDragonLife.picks || []).forEach(function(p) {
        if (p && p.name && _isBuyablePick(p)) out.buyNames.add(String(p.name).trim());
      });
    }
  }

  // ⑦ 事实留痕（视图 / 存档 / 说明区）
  out.newCycle = {
    ok: true,
    hit: true,
    // ★ [FAKE-BREACH 2026-12-07] 显式写 false：D 当天的存档要能被 D+2 读到「这个窗口是真破百」，
    //   ⛔ 不能只有伪破百那天才有这个字段（否则「缺字段」和「不是伪破百」分不开）。
    fakeBreach: false,
    today: trig.today,
    prev: trig.prev,
    prev2: trig.prev2,
    topic: res.topic,
    count: res.count,
    yiziCount: res.yiziCount,
    picks: rows.map(function(r) {
      return {
        name: r.name, code: r.code, streak: r.streak,
        r20pct: r.r20pct, r20rank: r.r20rank, pct10: r.pct10,
        isYizi: r.isYizi === true
      };
    }),
    missing: [],
    note: res.note,
    calc: calcLines.slice()
  };
  // 🔴 [NEW-CYCLE-TOTAL-COUNT 2026-12-12] 事实行按【各自口径来源】写：合计就写「合计 N 行」，
  //   兜底条数就写「同花顺最近多板 N 只（已降级）」——⛔ 旧版一律写「N 只」，用户对不上看板上的 93。
  const factText = '前一交易日 ' + countSourceText(_ncSrc.prev, trig.prev) +
    '（＜ ' + NEW_CYCLE_PREV_BELOW + '），今天 ' +
    countSourceText(_ncSrc.today, trig.today) +
    '（＞ ' + NEW_CYCLE_TODAY_MIN + '）⇒ 首次破百 = 新周期节点。';
  out.notes.push('⚠️【第' + NEW_CYCLE_RULE_NO + '条 · 首日破百 · 新周期】' + factText +
    '【一字最多】的题材【' + res.topic + '】' + (res.count === null ? '' : '（' + res.count + ' 只') +
      (res.yiziCount === null ? '' : '，一字 ' + res.yiziCount + ' 只') + '）' +
    ' ⇒ 选：' + (rows.length ? rows.map(function(r) {
      return '【' + r.name + '】' + _roleOf(r) + '（20日第 ' +
        (r.r20rank === null || r.r20rank === undefined ? '—' : r.r20rank) + ' 名 ' +
        _pctTxt(r.r20pct) + '；昨 ' + (Number(r.streak) || 0) + ' 连板' +
        (r.isYizi === true ? '；竞价一字等下杀买' : '') + '）';
    }).join('、') : '无') + '。' +
    (rows.length > 0
      ? '其它买点今天【全部让路 / 灰化】（含第三十四条监管异动、第十九条空仓日、抱团 / 补涨 / 候补 /' +
        '新龙 / 承接 / 绕异动）；唯一保留第三十七条【新龙续命】。卖点侧不变。'
      : ('⚠️ ' + res.note + '（今天不出票；旧规则同样让路，不会回退去选别的票。）')));
  // ★ 计算过程逐行写进说明区（用户要「对照看逻辑是否正确」）；⛔ 数字全部来自本次计算
  calcLines.forEach(function(line) {
    out.notes.push('第' + NEW_CYCLE_RULE_NO + '条 · ' + line);
  });
  return res;
}

/**
 * 第四十二 / 四十三条【新周期延续】（2026-12-03 用户口径）。
 *
 * 窗口：D（第40条）→ D+1（第41条 持有/买入昨日龙）→ D+2（第42条）→ D+3…（第43条）→ 某天数量 < 80 恢复旧规则。
 * 选票：数量最多的题材里
 *   ① 20日涨幅竞价口径名次最靠前的那只 = 题材总龙；
 *   ② 连板票最高的那只；
 *   ③ 两只相同 ⇒ 只买 1 只。
 * 只主板；竞价一字【照常选进、只挂标签】（⛔ 不排除、不顺延）；连板并列 ⇒ 20日名次更靠前优先。
 * 其它买点全部让路（保留第三十七条续命，与第40条一致）。
 *
 * ⚠️ 本函数只负责 D+2 及以后；D / D+1 由 40 / 41 负责（`phase` 不同 ⇒ 本节零行为）。
 * ⚠️ `phase.ok === false`（今天计数未到）⇒ 不接管、说明区标注，等计数到货重算。
 *
 * @param {object} out buildTopicVolRatioPlan 的 out
 * @param {{phase?:object, streakByName?:Map, pctMap?:Map, range20Rank?:Map}} opts
 * @param {Array} list 题材块数组
 * @param {object} [fOpts]
 */
export function _applyNewCycleContinue(out, opts, list, fOpts) {
  const o = opts || {};
  // ★ §11：旧调用方 / 单测夹具没注入 phase ⇒ 整节零行为（连 out.newCycleWindow 都不写，避免污染指纹）
  if (!o.phase || typeof o.phase !== 'object') {
    return { ok: false, phase: 'none', dayIndex: null, firstDay: null, todayCount: null, ruleNo: null, topic: '', count: null, picks: [], note: '' };
  }
  const ph = o.phase;
  const res = {
    ok: !!ph.ok,
    phase: ph.phase || 'none',
    dayIndex: (ph.dayIndex === undefined) ? null : ph.dayIndex,
    firstDay: ph.firstDay || null,
    todayCount: (ph.todayCount === undefined) ? null : ph.todayCount,
    // 🔴 [NEW-CYCLE-TOTAL-COUNT 2026-12-12] 计数的【口径来源】与「窗口是哪天关的」：
    //   说明区必须能写「今天合计 93 行 ≥ 80 ⇒ 窗口内」/「12-07 合计 77 行 ＜ 80 ⇒ 关闭」，⛔ 不许只说「N 只」。
    countSource: ph.countSource || null,
    closedAt: ph.closedAt || null,
    closedCount: (ph.closedCount === undefined) ? null : ph.closedCount,
    ruleNo: null,
    topic: '',
    count: null,
    picks: [],
    note: ''
  };
  if (!out) return res;
  // ★★ [AFTER-FIRST100-HOLD 2026-12-07] 第41条（破百次日）优先级最高：
  //   今天只持有/买入昨日龙，第42/43条的新周期延续⛔不得再追加一块票。
  if (out.afterFirst100 && out.afterFirst100.hit) {
    res.note = '第四十一条命中（首日破百次日）⇒ 今天只持有/买入昨日龙，第四十二/四十三条不接管。';
    return res;
  }
  out.newCycleWindow = res;
  if (!ph.ok) {
    if (ph.note) out.notes.push('⚠️【第' + NEW_CYCLE_CONTINUE_RULE_NO + '/' + NEW_CYCLE_WINDOW_RULE_NO + '条】' + ph.note);
    return res;
  }
  if (ph.phase !== 'continue') {
    // 🔴 [NEW-CYCLE-TOTAL-COUNT 2026-12-12 用户报障「结果总会漂移，没有一套稳定的计算机制」]
    //   窗口关闭必须把【原因 + 具体哪一天 + 当时的数】写出来。
    //   旧实现这里什么都不写 ⇒ 12-07 用户看到「突然回到规则①」却没有任何解释，只好像盲猜。
    if (ph.closedAt) {
      res.note = '新周期窗口【关闭】：最近一次首日破百 D=' + (ph.firstDay || '—') +
        '；' + String(ph.closedAt) + ' ' + countSourceText(res.countSource, res.closedCount) +
        ' ＜ ' + NEW_CYCLE_WINDOW_END_BELOW +
        ' ⇒ 从该日起恢复旧规则（第' + NEW_CYCLE_CONTINUE_RULE_NO + '/' + NEW_CYCLE_WINDOW_RULE_NO + '条不再接管）。' +
        (res.todayCount === null ? '' : '今天 ' + countSourceText(res.countSource, res.todayCount) + '。');
      out.notes.push('⚠️【第' + NEW_CYCLE_CONTINUE_RULE_NO + '/' + NEW_CYCLE_WINDOW_RULE_NO + '条】' + res.note);
    }
    return res;
  }

  // ★★ [FAKE-BREACH 2026-12-07 用户口径] 窗口起点 D 是【伪破百日】⇒ 第42/43条不启动、彻底回旧规则。
  //   用户原话：「D+1 空仓后，从 D+2 起彻底回到旧规则（第 42/43 条的新周期窗口不启动）；
  //     下一次真破百（一字≥2）才重新开周期。」
  //   `windowFake` 由组合式读【D 当天定稿存档】里的 `newCycle.fakeBreach` 得到（跨日事实，规则层不取数）；
  //   没读到 / 还没读完（null）⇒ 按原行为（不接管也不排除），⛔ 不猜。
  if (o.windowFake === true) {
    res.note = '首日破百的窗口起点 D=' + (ph.firstDay || '—') + ' 是【伪破百日】（一字不足 ' +
      FAKE_BREACH_MIN_YIZI + ' 只）⇒ 第' + NEW_CYCLE_CONTINUE_RULE_NO + '/' + NEW_CYCLE_WINDOW_RULE_NO +
      '条不启动，今天按旧规则选股。';
    out.notes.push('⚠️【第' + NEW_CYCLE_CONTINUE_RULE_NO + '/' + NEW_CYCLE_WINDOW_RULE_NO + '条】' + res.note);
    return res;
  }

  // ① 数量最多的题材（★ 与题材 toggle 统计条同源：核心大类分组；未注入 ⇒ 细分题材块）
  const topicBlock = _pickTopicGroup(list, o);
  if (!topicBlock) {
    out.notes.push('⚠️【第' + NEW_CYCLE_CONTINUE_RULE_NO + '/' + NEW_CYCLE_WINDOW_RULE_NO +
      '条】没有可用的题材块 ⇒ 判不出，今天不接管。');
    return res;
  }
  res.topic = String(topicBlock.topic || '');
  res.count = _num(topicBlock.count);
  res.ruleNo = (ph.dayIndex === 2) ? NEW_CYCLE_CONTINUE_RULE_NO : NEW_CYCLE_WINDOW_RULE_NO;

  // 🔴 [NEW-CYCLE-TOTAL-COUNT 2026-12-12] 窗口【在窗口内】也要把口径写清楚：
  //   「今天合计 93 行 ≥ 80 ⇒ 继续」才是用户能对上账的说法（旧版只说「N 只」，用户对不上 77 / 93）。
  out.notes.push('ℹ️【第' + res.ruleNo + '条 · 新周期窗口】最近一次首日破百 D=' + (res.firstDay || '—') +
    '（今天 = D+' + res.dayIndex + '）；今天 ' + countSourceText(res.countSource, res.todayCount) +
    ' ≥ ' + NEW_CYCLE_WINDOW_END_BELOW + ' ⇒ 窗口内，继续按新周期方法选股。');

  // ② 选票（纯函数）
  const streakMap = (o.streakByName instanceof Map) ? o.streakByName : null;
  const pctMap = (o.pctMap instanceof Map) ? o.pctMap : null;
  const r20Map = (o.range20Rank instanceof Map) ? o.range20Rank : null;
  const picked = pickNewCycleContinue({
    members: topicBlock.members,
    streakOf: function(name) {
      if (!streakMap) return null;
      const r = streakMap.get(String(name || '').trim());
      return r ? _num(r.streak) : null;
    },
    rank20Of: function(name) {
      if (!r20Map) return null;
      return r20Map.get(String(name || '').trim()) || null;
    },
    pctOf: function(name, member) {
      if (pctMap) {
        const v = pctMap.get(String(name || '').trim());
        const p = _num(v && typeof v === 'object' ? v.pct : v);
        if (p !== null) return { pct: p, basis: 'auction' };
      }
      return { pct: _num(member && member.pct), basis: 'close' };
    },
    mainBoardOf: function(code) { return isMainBoardRankEligible(code); }
  });
  res.picks = picked.picks.map(function(r) {
    return {
      name: r.name, code: r.code, streak: r.streak, r20pct: r.r20pct, r20rank: r.r20rank,
      pct10: r.pct10, isYizi: r.isYizi === true
    };
  });
  res.note = picked.note;
  if (!picked.ok) {
    out.notes.push('⚠️【第' + res.ruleNo + '条 · 新周期延续】' + picked.note + '（今天不接管，旧规则照常。）');
    return res;
  }

  // ③ 其它买点全部让路（唯一保留第37条续命，与第40条一致）
  out.abnormal = TVRB_ABNORMAL_NONE;
  out.cashAlert = TVRB_CASH_ALERT_NONE;
  ['roundaboutBuy', 'range10Backup', 'weakHuddle', 'catchUp', 'top30Huddle', 'newDragon',
    'nextDayCarry', 'divergeBuy', 'ebbBuy', 'noYizi', 'smallTopic', 'bigTopic', 'ebbSecond',
    'newCycleBuy'].forEach(function(k) {
    out[k] = null;
    if (out.buy && typeof out.buy === 'object') out.buy[k] = null;
  });

  const rows = picked.picks;
  const keep = new Set(rows.map(function(r) { return r.name; }));
  const lifePicks = (out.newDragonLife && Array.isArray(out.newDragonLife.picks)) ? out.newDragonLife.picks : [];
  lifePicks.forEach(function(p) { if (p && p.name) keep.add(String(p.name).trim()); });
  const found = new Set();

  eachBuyBlock(out, function(b) {
    if (!b || typeof b !== 'object') return;
    const picks = Array.isArray(b.picks) ? b.picks : [];
    let gray = 0;
    picks.forEach(function(p) {
      if (!p || !p.name) return;
      const nm = String(p.name).trim();
      if (keep.has(nm)) {
        const r = rows.filter(function(x) { return x.name === nm; })[0] || null;
        if (r) {
          found.add(nm);
          p.buyActionTag = NEW_CYCLE_CONTINUE_BUY_TAG;
          p.buyActionTone = NEW_CYCLE_CONTINUE_BUY_TONE;
          p.newCycleBuy = true;
          p.noBuyRowGray = false;
          p.actionNote = '【第' + res.ruleNo + '条 · 新周期延续】' + _continuePickReason(r, res.topic) + '；今天照常买。';
          if (out.buyNames && typeof out.buyNames.add === 'function') out.buyNames.add(nm);
        }
        return;
      }
      const alreadyNoBuy = !_isBuyablePick(p);
      gray++;
      p.position = '';
      p.holdTag = '';
      p.noBuyRowGray = true;
      p.newCycleGray = true;
      if (alreadyNoBuy) {
        p.actionNote = String(p.actionNote || '') +
          '；【第' + res.ruleNo + '条】新周期延续只买【总龙 + 连板最高】⇒ 本股今天不买（灰化）。';
      } else {
        p.buyActionTag = NEW_CYCLE_CONTINUE_GRAY_TAG;
        p.buyActionTone = NEW_CYCLE_CONTINUE_GRAY_TONE;
        p.actionNote = '【第' + res.ruleNo + '条 · 新周期延续】今天只买题材【' + res.topic +
          '】的总龙 + 连板最高 ⇒ 本股今天【不买】，其它旧买点一律让路。⛔ 不替补、不顺延。';
      }
      if (out.buyNames && typeof out.buyNames.delete === 'function') out.buyNames.delete(nm);
    });
    if (gray > 0) b.newCycleGray = true;
  });

  // ④ 不在题材块里的票 ⇒ 独立块
  const remain = rows.filter(function(r) { return !found.has(r.name); });
  if (remain.length > 0) {
    const blk = _buildNewCycleContinueBlock(remain, list, fOpts, {
      topic: res.topic,
      count: res.count,
      ruleNo: res.ruleNo,
      firstDay: res.firstDay,
      dayIndex: res.dayIndex,
      todayCount: res.todayCount,
      note: picked.note,
      pools: picked.pools
    });
    if (blk) {
      out.newCycleBuy = blk;
      if (out.buy && typeof out.buy === 'object') out.buy.newCycleBuy = blk;
    }
  }

  // ⑤ buyNames = 选中票 + 续命
  if (out.buyNames && typeof out.buyNames.clear === 'function') {
    out.buyNames.clear();
    keep.forEach(function(nm) {
      const r = rows.filter(function(x) { return x.name === nm; })[0];
      if (r) out.buyNames.add(nm);
    });
    lifePicks.forEach(function(p) {
      if (p && p.name && _isBuyablePick(p)) out.buyNames.add(String(p.name).trim());
    });
  }

  // ⑥ 说明区
  const pickText = rows.map(function(r) {
    const tag = (r.name === (picked.dragon && picked.dragon.name) && r.name === (picked.streakTop && picked.streakTop.name))
      ? '总龙 + 连板最高'
      : (r.name === (picked.dragon && picked.dragon.name) ? '题材总龙' : '连板最高');
    return '【' + r.name + '】' + tag + '（20日 ' +
      (isFinite(Number(r.r20pct)) ? Number(r.r20pct).toFixed(2) + '%' : '—') +
      ' 第 ' + (r.r20rank === null ? '—' : r.r20rank) + ' 名' +
      (r.r20basis === 'close' ? '·收盘口径' : '·竞价口径') +
      '；昨 ' + (r.streak === null ? '—' : r.streak) + ' 连板）';
  }).join('、');
  out.notes.push('⚠️【第' + res.ruleNo + '条 · 新周期延续】首日破百后第 ' + res.dayIndex +
    ' 个交易日（D=' + (res.firstDay || '—') + '，今天数量 ' + (res.todayCount === null ? '—' : res.todayCount) +
    ' ≥ ' + NEW_CYCLE_WINDOW_END_BELOW + '）⇒ 按新周期方法选：数量最多的题材【' + res.topic + '】' +
    (res.count === null ? '' : '（' + res.count + ' 只）') + ' ⇒ ' + pickText + '。' +
    '其它买点全部让路（保留第37条续命）。' + (picked.note ? picked.note : ''));
  return res;
}

/** 新周期延续的行内说明（总龙 / 连板最高） */
function _continuePickReason(r, topic) {
  const parts = [];
  parts.push('数量最多题材【' + String(topic || '') + '】');
  if (r.r20rank !== null && r.r20rank !== undefined) {
    parts.push('20日涨幅' + (r.r20basis === 'close' ? '（收盘口径）' : '（9:26 竞价口径）') +
      ' ' + (isFinite(Number(r.r20pct)) ? Number(r.r20pct).toFixed(2) + '%' : '—') + ' 第 ' + r.r20rank + ' 名');
  }
  if (r.streak !== null && r.streak !== undefined) parts.push('昨天收盘 ' + r.streak + ' 连板');
  parts.push('总龙 / 连板最高二选一命中');
  // ★ [YIZI-KEEP 2026-12-03] 一字照选：行内说明把「买不进、等下杀」写清楚（标签另挂）
  if (r.isYizi === true) parts.push('竞价一字涨停 ⇒ 照常选进，挂【' + AUCTION_YIZI_WAIT_TAG + '】');
  return parts.join('、');
}

/** 新周期延续的独立买点块（灰化容器之外） */
function _buildNewCycleContinueBlock(rows, list, fOpts, meta) {
  const arr = (Array.isArray(rows) ? rows : []).filter(function(r) { return r && r.name; });
  if (arr.length === 0) return null;
  const m = meta || {};
  const facts = arr.map(function(r, i) {
    const member = _findMemberByName(list, r.name);
    return {
      seq: i + 1,
      name: String(r.name).trim(),
      dragonLabel: '',
      dragonRank: null,
      pct: _num(r.pct10),
      code: String(r.code || (member && member.code) || '').trim(),
      pctText: formatRangePct(r.pct10),
      aucShare: member ? _num(member.aucShare) : null,
      position: '',
      // ★ [YIZI-KEEP 2026-12-03] 竞价一字照选：显式带出客观标记 + 标签（独立块不过常规块的 annotate 判定，
      //   因为这里没有 aucPct；用选票时同一份成员行 isYizi，§6 单一真相）。
      aucLimitUp: r.isYizi === true,
      auctionYiziTag: r.isYizi === true ? AUCTION_YIZI_WAIT_TAG : ''
    };
  });
  const factLine = arr.map(function(r) { return '【' + r.name + '】' + _continuePickReason(r, m.topic); }).join('；');
  const title = '首日破百 · 新周期延续买点（第' + m.ruleNo + '条 · 只买总龙 / 连板最高，旧规则全部让路）';
  return {
    block: {
      topic: '新周期延续（第' + m.ruleNo + '条）',
      rank: null,
      count: m.count === undefined ? null : m.count,
      yiziCount: null,
      members: []
    },
    rankWord: '',
    pickRank: null,
    reason: '【第' + m.ruleNo + '条 · 新周期延续】首日破百（D=' + (m.firstDay || '—') + '）后第 ' +
      m.dayIndex + ' 个交易日：从数量最多的题材【' + String(m.topic || '') + '】里，按 20日涨幅竞价口径取【题材总龙】' +
      '+ 同题材【连板最高】那只（相同 ⇒ 只买 1 只）。' + factLine + '。',
    mode: 'newCycleContinue',
    ruleNo: m.ruleNo,
    title: title,
    isCandidate: false,
    candidateTag: '',
    qualified: true,
    notQualifiedText: '',
    picks: facts,
    notes: [
      '⚠️ 本行【不是】常规题材选股的结果：它按【首日破百后 D+2 起的新周期窗口】单独选出。',
      '【窗口】D=首日破百（第40条）→ D+1 持有/买入昨日龙（第41条）→ D+2 起用本方法（第42条 / D+3 以后第43条）⇒ ' +
        '某天【看板合计行数】＜ ' + NEW_CYCLE_WINDOW_END_BELOW + ' ⇒ 恢复原规则（⛔ 不是同花顺条数）。',
      '【选票】数量最多的题材里：① 20日涨幅（9:26 竞价口径）名次最靠前的那只 = 题材总龙；' +
        '② 连板最高（昨天收盘连板数）的那只；③ 两只相同 ⇒ 只买 1 只。',
      '【资格】只主板；竞价一字【照常选进、只挂「' + AUCTION_YIZI_WAIT_TAG + '」标签】（⛔ 不排除、不顺延）；' +
        '连板并列 ⇒ 20日名次更靠前优先；竞价口径未就绪 ⇒ 退收盘口径并在行内标注。',
      (m.note ? '⚠️ ' + m.note : ''),
      '【让路】其它买点（异动 / 空仓日 / 抱团 / 补涨 / 候补 / 新龙 / 承接 / 绕异动）全部灰化；唯一保留第三十七条续命。'
    ].filter(function(s) { return !!s; }),
    topic: '新周期延续（第' + m.ruleNo + '条）',
    titleText: title
  };
}

/**
 * 第四十一条【首日破百次日 · 持有/买入昨日龙】（2026-12-07 用户口径修订）
 *
 * 用户原话：「首破百次日，昨天买入的龙，次日继续持有。或者买入。添加UI在买点侧，打上标签或者说明，
 *   原来的规则是41条空仓，现在改下，首破百次日应该持有昨天的买入的股票。因为次日全市场几乎大跌，
 *   能扛跌的只有昨日买入的龙了。」
 *
 * 事实：T-1 是首日破百（prev > 100 且 prev2 < 100）⇒ 今天 T = 次日。
 * 动作（新）：不再全场空仓 —— 只保留【昨日买点侧买过的龙】：
 *   · 昨天买过的 ⇒ 今天继续持有；昨天没买的 ⇒ 今天可买入；
 *   · 其它买点通道（异动 / 空仓日 / 抱团 / 候补 / 新龙 / 补涨 / 承接 / 续命）一律让路 / 灰化；
 *   · 买点侧独立块 + 标签，卖点侧同一批票同步标【持有】并写同一原因。
 * 兜底：昨日买点名单还在读 ⇒ pending（不定稿、不猜）；读失败 / 昨天没买 ⇒ 空仓并写明。
 * ⚠️ 与第四十条互斥：40 = 破百【当天】；41 = 破百【次日】。
 * ⚠️ 判不出（计数缺失）⇒ ok:false，⛔ 不施加限制，也不许被当成结论存档（由组合式门控拦住）。
 *
 * @param {object} out buildTopicVolRatioPlan 的 out
 * @param {{counts?:object, prevBuyNames?:string[]|null, prevBuyNamesReady?:boolean}} [opts]
 *        counts = {todayCount, prevCount, prev2Count, prev3Count}（也兼容 today/prev/prev2/prev3）；
 *        prevBuyNames = 上一交易日买点侧名单；prevBuyNamesReady = 该名单是否已读完（false = 读档中）
 * @param {Array} [list] 细分题材块（只为给昨日龙补 code / 展示数据）
 * @param {object} [fOpts] finishBuyBlock 的入参（与其它买点块同一套收口）
 * @returns {{ok:boolean, hit:boolean, holdNames?:string[], pending?:boolean}}
 */
export function _applyAfterFirst100Cash(out, opts, list, fOpts) {
  const o = opts || {};
  const c = o.counts || {};
  const trig = judgeAfterFirst100({
    todayCount: (c.todayCount !== undefined) ? c.todayCount : c.today,
    prevCount: (c.prevCount !== undefined) ? c.prevCount : c.prev,
    prev2Count: (c.prev2Count !== undefined) ? c.prev2Count : c.prev2,
    prev3Count: (c.prev3Count !== undefined) ? c.prev3Count : c.prev3
  });
  const res = {
    ok: trig.ok, hit: trig.hit,
    prev: trig.prev, prev2: trig.prev2, prev3: trig.prev3,
    note: trig.note, holdNames: [], pending: false
  };
  if (!out) return res;
  // 事实留痕（视图 / 存档 / 排障；ok=false 让组合式知道「还没法判」）
  out.afterFirst100 = res;
  if (!trig.ok) {
    if (trig.note) out.notes.push('⚠️【第' + AFTER_FIRST100_RULE_NO + '条 · 首日破百次日 · 持有昨日龙】' + trig.note);
    return res;
  }
  if (!trig.hit) return res;

  // ── 昨日买点名单（第41条新的唯一输入）────────────────────────────────────────
  // ★★ [RULE41-SET 2026-12-07 用户报障复现] 名单有两种合法形状：
  //   ① 存档口径 = `collectBuyNames()` 的 Array（组合式 `prevTvrbBuyNames`）；
  //   ② 决策层口径 = `_prevBuyNames()` 的 Set（`ctx.prevBuyNames`）。
  //   🔴 原实现只认 Array ⇒ 传进来的是 Set 时被当成「未知」⇒ 8-12 永远显示
  //   「读不到（存档不可用）」，而这天 8-11 明明买过 哈药股份 / 百花医药（v75 上线后一直如此）。
  //   ⇒ 两种都认（Set 转 Array），⛔ 别再只写 Array.isArray。
  const _rawPrev = o.prevBuyNames;
  const _known = Array.isArray(_rawPrev)
    || (_rawPrev && typeof _rawPrev.forEach === 'function' && typeof _rawPrev !== 'string');
  const _prevReady = o.prevBuyNamesReady !== false;
  const _holdNames = _known
    ? Array.from(new Set(Array.from(_rawPrev).map(function(n) { return String(n || '').trim(); }).filter(Boolean)))
    : null;
  res.prevBuyNamesKnown = _known;
  res.prevBuyNamesReady = _prevReady;
  res.holdNames = _holdNames ? _holdNames.slice() : [];

  // 把所有常规买点块灰化（第41条仍然覆盖全部旧规则；持有块单独建）
  const _grayAllBlocks = function(tail) {
    eachBuyBlock(out, function(b) {
      if (!b || typeof b !== 'object') return;
      const picks = Array.isArray(b.picks) ? b.picks : [];
      let gray = 0;
      picks.forEach(function(p) {
        if (!p || !p.name) return;
        const _alreadyNoBuy = !_isBuyablePick(p);
        gray++;
        p.position = '';
        p.holdTag = '';
        p.noBuyRowGray = true;
        p.afterFirst100Gray = true;
        if (_alreadyNoBuy) {
          p.actionNote = String(p.actionNote || '') +
            '；【第' + AFTER_FIRST100_RULE_NO + '条】' + tail;
        } else {
          p.buyActionTag = AFTER_FIRST100_GRAY_TAG;
          p.buyActionTone = AFTER_FIRST100_GRAY_TONE;
          p.actionNote = '【第' + AFTER_FIRST100_RULE_NO + '条 · 首日破百次日】' + tail;
        }
      });
      if (gray > 0) b.afterFirst100Gray = true;
    });
  };

  // 兜底：名单读档中 / 读失败 / 昨天没买 ⇒ 空仓（不再猜昨日龙）
  const _cashFallback = function(pending, headline, detail, reason) {
    res.pending = !!pending;
    out.cashAlert = {
      show: true,
      kind: 'afterFirst100',
      ruleNo: AFTER_FIRST100_RULE_NO,
      topic: '',
      rank: null,
      avgVolRatio: null,
      avgVolRatioText: '—',
      threshold: null,
      headline: headline,
      detail: detail,
      abnormalNames: []
    };
    out.abnormal = TVRB_ABNORMAL_NONE;
    const _nullKeys = ['roundaboutBuy', 'range10Backup', 'weakHuddle', 'catchUp', 'top30Huddle',
      'newDragon', 'nextDayCarry', 'divergeBuy', 'ebbBuy', 'noYizi', 'smallTopic', 'bigTopic',
      'ebbSecond', 'newDragonLife', 'newCycleBuy', 'range30WeakCatchup'];
    _nullKeys.forEach(function(k) {
      out[k] = null;
      if (out.buy && typeof out.buy === 'object') out.buy[k] = null;
    });
    _grayAllBlocks(reason + '（本股今天不买）');
    if (out.buyNames && typeof out.buyNames.clear === 'function') out.buyNames.clear();
    out.pickCount = 0;
    out.notes.push('⚠️【第' + AFTER_FIRST100_RULE_NO + '条 · 首日破百次日】' + reason);
  };

  // ★★ [FAKE-BREACH 2026-12-07 用户口径] 昨日（D）是【伪破百日】⇒ 第41条不启动：
  //   用户原话「伪破百日空仓，次日也空仓，因为很危险」+「卖点侧照常（该卖的照卖）」。
  //   伪破日第40条已经一只都不买 ⇒ 本来也没有「昨日龙」可持有；这里必须【显式】说清原因，
  //   否则用户看到的还是「昨天买点侧没有买入的票」这种含糊话（他会怀疑是读档失败）。
  res.fakeBreach = (o.prevFakeBreach === true);
  if (res.fakeBreach) {
    _cashFallback(false,
      AFTER_FAKE_BREACH_CASH_HEADLINE,
      '第' + AFTER_FIRST100_RULE_NO + '条：上一交易日（' + trig.prev + ' 只）虽然是【首日破百】，' +
        '但那天判为【伪破百日】—— 一字最多的题材也凑不出 ' + FAKE_BREACH_MIN_YIZI +
        ' 只竞价一字 ⇒ 第40条当天已经空仓、一只都没买。' +
        '⇒ 第41条不启动：今天继续空仓、不进票；卖点侧照常按普通卖出规则提示（该卖的照卖）。',
      '昨日是【伪破百日】⇒ 第41条不启动，今天继续空仓（伪破日没有买入任何票）。');
    return res;
  }

  // ★★ [SNAPSHOT-TRUST 2026-12-08 用户报障] 昨日存档是【上一版规则】定的稿 ⇒ 它的结论（含「昨天买过谁」
  //   和「是不是伪破百」）都可能与现行规则相反（6-29 实证：旧存档里还留着兴业科技 / 旭光电子）。
  //   ⇒ ⛔ 绝不能用它定今天的结论，更不能把结论冻进今天的存档（否则 6-30 会永远显示「持有/买入昨日龙」）。
  //   ⇒ 占位（`pending` = 不定稿、不落库）+ 明确告诉用户怎么办：打开那一天让它按新规则重算一次。
  if (o.prevStale === true) {
    _cashFallback(true,
      '⏳ 首日破百次日 · 昨日存档待按新规则重算',
      '第' + AFTER_FIRST100_RULE_NO + '条：昨天（' + trig.prev + '）的定稿存档是【上一版规则】算出来的，' +
        '里面既没有「伪破百」判定、也可能还留着按旧规则选出的票 ⇒ 今天不拿它定结论（也不存结论）。' +
        '把 ' + trig.prev + ' 那一天打开一次，让它按新规则重算，回到本日就会自动显示正确结果。',
      '昨日存档为上一版规则（缺伪破百判定）⇒ 今天先按空仓占位、不落库，⛔ 不瞎猜。');
    return res;
  }

  // ① 读档中 ⇒ 占位，不定稿（组合式据此挂「结果确认中」，⛔ 不冻结半成品）
  if (_holdNames === null && !_prevReady) {
    _cashFallback(true,
      '⏳ 首日破百次日 · 正在读取昨日龙…',
      '第' + AFTER_FIRST100_RULE_NO + '条：前一天首次破百（' + trig.prev + ' 只）⇒ 今天要持有/买入昨天买过的龙；' +
        '昨日买点名单还在读取，先不出票，读完自动显示。',
      '正在读取昨日买点名单（昨日龙）⇒ 先按空仓占位，读完再显示持有/买入，⛔ 不瞎猜。');
    return res;
  }

  // ② 名单读失败 / 昨天没买 ⇒ 空仓兜底
  if (_holdNames === null || _holdNames.length === 0) {
    _cashFallback(false,
      '⚠️ 首日破百次日 · 空仓（没有可持有的昨日龙）',
      _holdNames === null
        ? ('第' + AFTER_FIRST100_RULE_NO + '条：昨日买点名单读不到（存档不可用）⇒ 无法确认昨天的龙，' +
          '今天暂按空仓处理，⛔ 不瞎猜。')
        : ('第' + AFTER_FIRST100_RULE_NO + '条：昨天买点侧没有买入的票 ⇒ 没有昨日龙可持有/买入，' +
          '今天空仓；其它买点一律让路。'),
      _holdNames === null
        ? ('昨日买点名单读不到（存档不可用）⇒ 暂按空仓，⛔ 不瞎猜昨日龙。')
        : ('昨日买点侧没有买入的票 ⇒ 没有昨日龙可持有，今天空仓。'));
    return res;
  }

  // ③ 持有/买入昨日龙
  res.pending = false;
  out.cashAlert = TVRB_CASH_ALERT_NONE;
  out.abnormal = TVRB_ABNORMAL_NONE;
  const _nullKeys = ['roundaboutBuy', 'range10Backup', 'weakHuddle', 'catchUp', 'top30Huddle',
    'newDragon', 'nextDayCarry', 'divergeBuy', 'ebbBuy', 'noYizi', 'smallTopic', 'bigTopic',
    'ebbSecond', 'newDragonLife', 'newCycleBuy', 'range30WeakCatchup'];
  _nullKeys.forEach(function(k) {
    out[k] = null;
    if (out.buy && typeof out.buy === 'object') out.buy[k] = null;
  });
  _grayAllBlocks('今天只处理【昨日买过的龙】（继续持有 / 昨天没买的今天可买入），其它买点一律让路。');

  // buyNames 只保留昨日龙（卖点侧据此同步标【持有】）
  if (out.buyNames && typeof out.buyNames.clear === 'function') out.buyNames.clear();
  _holdNames.forEach(function(nm) {
    if (out.buyNames && typeof out.buyNames.add === 'function') out.buyNames.add(nm);
  });
  out.pickCount = _holdNames.length;

  // 独立买点块（视图复用 newCycleBuy 的独立块位置；标题 / 标签 / 说明全部换成第41条）
  const holdRows = _holdNames.map(function(nm) {
    const m = _findMemberByName(list, nm);
    return {
      name: nm,
      code: String((m && m.code) || '').trim(),
      r20rank: null, r20pct: null, streak: 0, isYizi: false
    };
  });
  const blk = _buildNewCycleBuyBlock(holdRows, list, fOpts, {
    topic: '昨日买入的龙', count: null, yiziCount: null, calc: [], note: ''
  });
  if (blk) {
    blk.title = AFTER_FIRST100_HOLD_BLOCK_TOPIC;
    blk.ruleNo = AFTER_FIRST100_RULE_NO;
    blk.mode = 'afterFirst100Hold';
    blk.isAfterFirst100Hold = true;
    blk.isNewCycle = true;
    blk.topic = '昨日买入的龙';
    if (blk.block && typeof blk.block === 'object') blk.block.topic = '昨日买入的龙';
    blk.reason = '【第' + AFTER_FIRST100_RULE_NO + '条 · 首日破百次日】前一天首次破百（' + trig.prev +
      ' 只）⇒ 次日全市场几乎大跌，能扛跌的只有昨天买入的龙 ⇒ 今天不空仓：昨天买过的继续持有，' +
      '昨天没买的今天可买入；其它买点一律让路。';
    blk.notes = [
      '【触发】前一交易日「最近多板」首次 > ' + NEW_CYCLE_TODAY_MIN + '（前二交易日 < ' + NEW_CYCLE_PREV_BELOW +
        '）⇒ 今天是首日破百次日。',
      '【动作】只处理【昨日买点侧买过的龙】：买过的继续持有；昨天没买的，今天可买入。',
      '【让路】其它买点（异动 / 空仓日 / 抱团 / 候补 / 新龙 / 补涨 / 承接 / 续命）全部灰化，不新选票、不替补。',
      '【两侧同步】同一批票卖点侧同步标【持有】，说明写同一原因。'
    ];
    (blk.picks || []).forEach(function(p) {
      p.buyActionTag = AFTER_FIRST100_HOLD_TAG;
      p.buyActionTone = AFTER_FIRST100_HOLD_TONE;
      p.holdTag = '';
      p.position = '';
      p.newCycleBuy = false;
      p.afterFirst100Hold = true;
      p.actionNote = '【第' + AFTER_FIRST100_RULE_NO + '条 · 首日破百次日 · 持有昨日龙】' + p.name +
        ' 是昨天买点侧买过的龙；次日全市场几乎大跌，能扛跌的只有昨天的龙 ⇒ 今天继续持有' +
        '（昨天没买的，今天可买入）。其它买点全部让路。';
    });
    out.newCycleBuy = blk;
    if (out.buy && typeof out.buy === 'object') out.buy.newCycleBuy = blk;
  }
  out.afterFirst100Hold = {
    names: _holdNames.slice(),
    block: blk,
    note: '只持有/买入昨日龙；其它买点让路。'
  };
  out.notes.push('⚠️【第' + AFTER_FIRST100_RULE_NO + '条 · 首日破百次日 · 持有昨日龙】前天 ' + trig.prev2 +
    ' < ' + NEW_CYCLE_PREV_BELOW + '、昨天 ' + trig.prev + ' > ' + NEW_CYCLE_TODAY_MIN +
    ' ⇒ 今天是首日破百次日：全市场几乎大跌，能扛跌的只有昨天买入的龙 ⇒ 只持有/买入昨日龙（' +
    _holdNames.join('、') + '），其它买点一律让路。');
  return res;
}

/**
 * ══ [EBB-TOPIC-MEMBER 2026-11-27 用户口径] 第二十条买点侧分流 · 二次确认退潮 ⇒ 退潮题材【票级】灰化 ══
 *
 * 用户原话（11-27，逐字）：
 *   「大消费是符合的，只是日出东方这只股票不符合而已，可以选出日出东方，但是必须要灰色块，
 *     并打上区别标签题材退潮不选，并在下面写明原因（这类规律的股票，不指定这只），
 *     北纬科技还是照原来规则选入的……你只是多了一个判断条件，就是看大消费选出的那只票是不是在
 *     退潮题材中（就是我说的那个题材窜），如果在退潮题材中，就灰色，如果不在就是常规的就可以了，
 *     其它不变。」
 *
 * ⇒ 本条【不改任何选股结论】：题材数量 / 档位 / 候选顺延 / 选出哪只票，一律照原规则算完；
 *   只在收口处多判一次「这只票的题材串里有没有退潮题材字段」，命中就：
 *     ① 该块灰化（`b.ebbTopicGray = true`，视图与其它灰化块同一套 CSS）；
 *     ② 该行动作标签换成【题材退潮不选】、行内说明写清「为什么」；
 *     ③ 剔出 `buyNames`、不计入「选股 N 只」，并同步写一条块内说明。
 * ⛔ 别的票（题材串不含退潮字段的）一个字都不改 —— 例如同日的北纬科技（游戏,通信）照常买。
 * ⛔ 客观数据（量比 / 涨幅 / 龙标 / 一字 / 停牌）一行不动；⛔ 卖点侧动作一行不动。
 *
 * @param {object} out buildTopicVolRatioPlan 正在组装的计划对象（原地改）
 * @param {{topics:string[],test:(n:string)=>boolean,segmentOf:(n:string)=>string,rawTopicsOf:(n:string)=>string}|null} ban
 *        `makeEbbTopicBan` 的返回（null / 无 `test` ⇒ 零副作用，§11）
 * @param {string[]} [tempTopics] 禁 buy 词里【来自当日生效临时题材】的那几个（`ebbBanTopicsOf` 的 tempTopics，
 *        只为文案点名「哪些词是临时题材牵连进来的」，⛔ 不参与判定）
 * @returns {{count:number, names:string[], grayBlocks:number}} 本次灰化的票（供提示板点名）
 */
export function _applyEbbTopicBan(out, ban, tempTopics, onSwitch) {
  const res = { count: 0, names: [], grayBlocks: 0 };
  if (!out || !ban || typeof ban.test !== 'function') return res;
  const topicsText = (ban.topics || []).join('、');
  // ★ [EBB-TOPIC-TEMP 2026-11-27] 「东方」这类词是被【总龙临时题材牵连】进来的，不是落库的原有题材 ——
  //   用户要能一眼看出「为什么这个题材也在禁买集合里」，否则会以为规则乱杀。
  const tempText = (Array.isArray(tempTopics) ? tempTopics : []).filter(Boolean).join('、');
  const tempNote = tempText
    ? ('（其中【' + tempText + '】是当日生效的临时题材，总龙的题材串沾着它 ⇒ 一并牵连进禁买集合）')
    : '';
  eachBuyBlock(out, function(b) {
    if (!b || typeof b !== 'object') return;
    const picks = Array.isArray(b.picks) ? b.picks : [];
    let hit = 0;
    picks.forEach(function(p) {
      if (!p || !p.name) return;
      if (!ban.test(p.name)) return;
      hit++;
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = EBB_TOPIC_BAN_TAG;
      p.buyActionTone = EBB_TOPIC_BAN_TONE;
      // ★ 标记位：`_isBuyablePick` / `collectBuyNames` 据此不数它、不继承到次日卖点侧
      p.ebbTopicBlocked = true;
      // ★★ [ROW-GRAY 2026-11-27 用户口径·七修] 用户：「现在让它股票范围显示出来，不要整体显示灰，
      //   哪个正常就消失出来，现在还是灰色的」⇒ 灰化从【整块】下移到【这一行】（复用既有的
      //   `tvrb-row-nobuy-gray` 单行灰，与第三十六「逼近红线不买」同一个视图入口）。
      //   ⛔ 块本身不灰：同块其它票正常显示，用户一眼能分出谁被否、谁没被否。
      p.noBuyRowGray = true;
      p.actionNote = (onSwitch
        ? ('【第二十八条 · 切换日】老周期题材【' + topicsText + '】已经二次确认退潮结束，今天是切换日' + tempNote +
          '：本股题材串（' + (ban.rawTopicsOf(p.name) || '—') + '）里含有老周期题材字段【' + (ban.segmentOf(p.name) || '—') +
          '】⇒ 它还挂在老周期那条线上，切换出来的新题材不能用它，今天【不给买点】' +
          '（切换不该切回原来的题材线）。')
        : ('【第' + EBB_SECOND_RULE_NO + '条 · 二次确认退潮】主线题材【' + topicsText +
          '】今天二次确认退潮' + tempNote + '：本股题材串（' + (ban.rawTopicsOf(p.name) || '—') + '）里含有退潮题材字段【' +
          (ban.segmentOf(p.name) || '—') + '】⇒ 它属于退潮题材的票，今天【不给买点】')) +
        '（原本的【' + HOLD_TAG + '】/ 竞价买 / 尾盘买 / 先卖后买 等买点信号一律作废）。' +
        '★ 注意：本题材本身是符合常规选股条件的，被否定的是【这一只票的题材串】，' +
        '同题材其它不含该字段的票照常买。' +
        '⚠️ 客观数据与卖点侧动作照旧，只是今天不给买点。';
      res.names.push(String(p.name).trim());
      if (out.buyNames && typeof out.buyNames.delete === 'function') out.buyNames.delete(p.name);
    });
    if (hit > 0) {
      res.count += hit;
      // ★★ [ROW-GRAY 2026-11-27] ⛔ 不再设 b.ebbTopicGray（整块灰会让没被牵连的票也看着灰）。
      //   `res.grayBlocks` 保留计数，但视图不再拿它做块级灰化。
      res.grayBlocks++;
      if (!Array.isArray(b.notes)) b.notes = [];
      b.notes.push((onSwitch ? '⚠️【第二十八条 · 切换日】' : ('⚠️【第' + EBB_SECOND_RULE_NO + '条 · 二次确认退潮】')) +
        '本题材【' + String(b.topic || '—') +
        '】的常规选股结论【不变】（题材数量 / 档位 / 选出哪只票都照原规则），但选出的 ' + hit +
        ' 只票里，' + res.names.slice(-hit).join('、') + ' 的题材串含退潮题材【' + topicsText +
        '】' + tempNote + '⇒ 这只票打【' + EBB_TOPIC_BAN_TAG + '】、单独灰一行、不给买点；' +
        '⚠️ 整块【不灰】——同块其它票正常显示，谁被否只否它自己。');
    }
  });
  return res;
}

/**
 * ══ [DIVERGE 2026-10-20 用户口径] 总龙首次分歧日 · 买点侧改写（覆盖式后处理）══════════════
 *
 * 用户原话：「题材量比买点侧只有市场总龙一，还有其它不同题材的两只高标股票（20日涨幅前五的），
 *   同题材的不要……最多三只。」⇒ 分歧日的【其余入选票】今天不开新仓：动作标签一律换成
 *   【总龙分歧不买】（照常列出 + 整段灰化 —— 视觉走 cashAlert.show 那一条既有通道）。
 *
 * ⛔ 与 _applyEbbBuyRules / _applyCashAlertBuyRules 同一范式：先按原口径算完，再覆盖那三处
 *   （buyActionTag / holdTag / position），⛔ 绝不改 finishBuyBlock 内部（决策看板共用，§6）。
 * ⛔ 客观数据一行不动；卖点侧一行不动（用户本轮未提卖点）。
 *
 * @param {Array} blocks buildTopicVolRatioPlan 的入选题材块数组
 * @param {object} ld leaderDiverge（todayFirst=true 才会被调用方传入）
 */
export function _applyDivergeNoBuyRules(blocks, ld) {
  if (!ld) return;
  const lead = '【总龙首次分歧】市场总龙一【' + (ld.leaderName || '—') + '】' +
    (ld.firstBoardYmd ? ('自首板 ' + ld.firstBoardYmd + ' 以来') : '') +
    '首次竞价低开（' + (ld.aucPctText || '—') + '）⇒ 分歧日：';
  (blocks || []).forEach(function(b) {
    (b.picks || []).forEach(function(p) {
      if (!p || !p.name) return;
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = DIVERGE_NO_BUY_TAG;
      p.buyActionTone = DIVERGE_NO_BUY_TONE;
      p.actionNote = lead +
        '分歧日的买点侧【只有总龙一（下杀买）+ 不同题材的主板高标（≤2 只）】，本股今天【不开新仓】——' +
        '原本的【' + HOLD_TAG + '】/ 竞价买 / 尾盘买 / 先卖后买 等买点信号一律作废。' +
        '⚠️ 下方股票仍按原规则【照常列出】，供你参考。';
    });
  });
}

/**
 * ══ [DIVERGE 2026-10-20 用户口径] 总龙首次分歧日 · 买点块（总龙一 + 跟随高标 ≤2 只）════════
 *
 * 用户原话：「市场总龙一，第一次出现分歧的时候，是买点……一般开盘它会下杀，然后反弹，
 *   所以标签应该是下杀买。也就是题材量比买点侧只有市场总龙一，还有其它不同题材的两只高标股票
 *   （20日涨幅前五的），同题材的不要……最多三只。」
 *
 * 结构与 _buildEbbPicksBlock 同款（§6 两步走）：
 *   ① 真实成员行（今日题材成员）反查客观数据，凑不齐的按缺数据渲染（§10）；
 *   ② finishBuyBlock 按决策看板同一份实现算齐客观数据与原始买点信号，
 *      然后【覆盖式】把动作标签换成 总龙一【下杀买】/ 高标【高标跟随买】，原文留进行内说明。
 *
 * @param {object} ld 组合式下发的 leaderDiverge（todayFirst=true；含 top5 / firstBoardYmd 等）
 * @param {Array} list 今日题材块（rankDecisionTopics 的返回，成员行 = 客观数据来源）
 * @param {object} fOpts finishBuyBlock 的选项（与常规块共用同一份，§6）
 * @param {(raw:string)=>string} [coreRes] ★ [DIVERGE-TOPIC 2026-11-15] 题材【大类】归一函数
 *        —— 与退潮事件 / 弱势抱团 / 补涨同一把尺子（§6）；缺省 ⇒ 只按细分串双向分段认亲（§11）
 * @returns {object|null} null = 不渲染（调用方保证 todayFirst 才调）
 */
export function _buildDivergeBuyBlock(ld, list, fOpts, coreRes) {
  if (!ld || !ld.todayFirst || !ld.leaderName) return null;
  const sel = pickDivergeFollowers(ld.top5 || [], ld.leaderName, ld.leaderTopic || '', coreRes);
  const buyPicks = [{ name: ld.leaderName, label: '总龙一', topic: ld.leaderTopic || '',
    code: ld.leaderCode || '', pct: ld.leaderPct, pctText: ld.leaderPctText || '',
    rank20: 1, isDip: true }].concat(sel.followers.map(function(c) {
      return { name: c.name, label: '总龙' + (c.rank20 || '—'), topic: c.topic || '',
        code: c.code || '', pct: c.pct, pctText: (isFinite(Number(c.pct)) ? Number(c.pct).toFixed(2) + '%' : ''),
        rank20: c.rank20, isDip: false };
    }));

  // 真实成员行：先按【它所属题材块】找，找不到再全题材按名字兜一次（与替补块同一份查找，§6 同法）
  const _memberOf = function(name) {
    let member = null;
    (list || []).forEach(function(b) {
      if (member) return;
      (b.members || []).forEach(function(m) {
        if (!member && m && String(m.name || '').trim() === name) member = m;
      });
    });
    return member;
  };

  const members = [];
  const picks = buyPicks.map(function(p, idx) {
    const member = _memberOf(p.name);
    if (member && !members.some(function(m) { return m && m.name === p.name; })) members.push(member);
    return {
      seq: idx + 1,
      name: p.name,
      dragonLabel: p.label,
      dragonRank: null,
      pct: p.pct,
      code: p.code || String((member && member.code) || '').trim(),
      pctText: p.pctText,
      aucShare: member ? _num(member.aucShare) : null,
      position: ''
    };
  });

  const namesText = buyPicks.map(function(p) {
    return '【' + (p.label || '') + p.name + '】（' + (p.topic || '—') + '，20日涨幅 ' +
      (p.pctText || '—') + '）';
  }).join('、');
  const trailText = sel.trail.map(function(t) {
    return t.name + '（' + t.reason + '）';
  }).join('；');

  const block = {
    block: {
      topic: '总龙首次分歧 · 买点',
      rank: null,
      count: null,
      yiziCount: null,
      members: members
    },
    rankWord: '',
    pickRank: null,
    reason: '【总龙首次分歧】市场总龙一【' + ld.leaderName + '】' +
      (ld.firstBoardYmd ? '自首板 ' + ld.firstBoardYmd + ' 以来' : '') +
      '首次竞价低开（' + (ld.aucPctText || '—') + '）⇒ 分歧日买点 = 总龙一（下杀买）+ 不同题材主板高标 ≤2 只：' +
      namesText,
    mode: 'diverge',
    ruleNo: DIVERGE_RULE_NO,
    isCandidate: false,
    candidateTag: '',
    qualified: true,
    notQualifiedText: '',
    picks: picks,
    notes: [
      '⚠️ 本行【不是】题材选股的结果，而是【总龙首次分歧】的买点：总龙一连续上涨后首次竞价低开，' +
        '一般开盘下杀然后反弹 ⇒【下杀买】（别在竞价追）；同时它只会带动【不同题材】的主板高标' +
        '（20日涨幅前五里选，同题材的今天跌得厉害），最多两只。',
      '【高标怎么选】= 从【20日涨幅】总龙二~总龙五里：先排非主板（创业板/科创板/北交所），' +
        '再排与总龙一同题材，剩下的取排名最靠前的前两只 —— 本日 = ' + namesText + '。',
      (trailText ? '五只去留（判定可追溯）：' + trailText + '。' : ''),
      '⚠️ 涨幅口径 = 【当日 20日涨幅】（与「20日涨幅」toggle 的总龙一~五同一列）。' +
        '题材退潮日（如有）优先走退潮规则，本规则不叠加。',
      '★ 术语对照：首板 = 20 日内第一个涨停日（分歧计数从它起算）；首次分歧 = 首板后首次竞价涨幅 < 0；' +
        '分歧转一致 = 分歧日后再度涨停（本轮仅记录，暂不参与买点）。'
    ].filter(function(s) { return !!s; }),

    topic: '总龙首次分歧 · 买点',
    rank: null,
    count: null,
    yiziCount: null,
    avgVolRatio: null,
    avgVolRatioText: '',
    tier: 'diverge',
    pickCount: 0,
    rangeText: '',
    skippedNames: [],
    isDiverge: true
  };

  // ① 客观数据 + 原始买点信号算齐（决策看板同一份实现）
  finishBuyBlock(block, fOpts);
  // ② 覆盖式：动作标签换成分歧专属（下杀买 / 高标跟随买），原文留行内说明
  (block.picks || []).forEach(function(p) {
    const me = buyPicks.filter(function(x) { return x.name === p.name; })[0] || null;
    const rawTag = p.buyActionTag || '';
    const rawNote = p.actionNote || '';
    p.buyActionTag = (me && me.isDip) ? DIVERGE_DIP_TAG : DIVERGE_FOLLOW_TAG;
    p.buyActionTone = DIVERGE_BUY_TONE;
    p.holdTag = '';
    p.position = '';
    p.actionNote = (me && me.isDip)
      ? ('【总龙首次分歧 · 下杀买】市场总龙一【' + p.name + '】自首板 ' + (ld.firstBoardYmd || '—') +
        ' 以来首次竞价低开（' + (ld.aucPctText || '—') + '）—— 一般开盘下杀然后反弹，等下杀再买、别在竞价追。' +
        (rawTag ? ('它的常规买点信号是【' + rawTag + '】——' + (rawNote || '')) : ''))
      : ('【总龙首次分歧 · 高标跟随买】它是【' + ((me && me.label) || '') + p.name + '】= 20日涨幅全市场第 ' +
        ((me && me.rank20) || '—') + '（' + ((me && me.pctText) || '—') + '，' + ((me && me.topic) || '—') +
        '），与总龙一不同题材 ⇒ 分歧日跟着总龙一走。' +
        (rawTag ? ('它的常规买点信号是【' + rawTag + '】——' + (rawNote || '')) : ''));
  });
  return block;
}

/**
 * [DIVERGE] 分歧日的大字标语（接管 cashAlert 的顶栏 —— 与退潮接管同一形状，§6 同一消费通道）。
 * @param {object} ld leaderDiverge
 * @param {number} n 分歧买点只数（总龙一 + 跟随高标）
 */
export function _buildDivergeCashAlert(ld, n) {
  return {
    show: true,
    topic: ld.leaderTopic || '',
    rank: null,
    avgVolRatio: null,
    avgVolRatioText: '—',
    threshold: TVRB_CASH_ALERT_AVG_VR,
    headline: '⚠️ 市场总龙一【' + ld.leaderName + '】首次分歧 · 分歧买点只有这 ' + n + ' 只（下杀买）',
    detail: '市场总龙一【' + ld.leaderName + '】' + (ld.leaderTopic ? '（' + ld.leaderTopic + '）' : '') +
      '自首板 ' + (ld.firstBoardYmd || '—') + ' 以来首次竞价低开（' + (ld.aucPctText || '—') +
      '）⇒ 首次分歧。分歧日买点侧只有：总龙一（下杀买）+ 不同题材的主板高标（20日涨幅前五，≤2 只）。' +
      '其余入选票照常列出但今天不开新仓（总龙分歧不买）；卖点侧不变。' +
      '⚠️ 若当天同时命中【题材退潮】，退潮规则优先，本规则让位。'
  };
}

/**
 * ══ [WEAK-HUDDLE 2026-10-27 用户口径] 第三十条 · 【弱势切抱团】买点块 ══════════════════════
 *
 * 用户原话与判据长注释见 WEAK_HUDDLE_RULE_NO 那一段（常量区）。
 * 一句话：空仓提醒命中 ⇒ 那个灰色题材块里，若有票同时是【20日涨幅主板前三】+ 同题材 ⇒ 选出来，
 * 渲染在【最前面】、标【弱势切抱团】。一只都没有 ⇒ 仍然空仓。
 *
 * 结构与 _buildDivergeBuyBlock / _buildNewDragonBlock 完全同款（§6 两步走）：
 *   ① 先把行装出来（真实题材成员行反查客观数据，凑不齐的按缺数据渲染，§10）；
 *   ② finishBuyBlock 按决策看板同一份实现算齐客观数据与原始买点信号，
 *      再【覆盖式】把动作标签换成【弱势切抱团】（⛔ 绝不去改 finishBuyBlock 内部 —— 决策看板共用）。
 *
 * ⛔ 不许自己再排一次 20日涨幅名次：池子直接吃 `ebbCtx.top5`（已是主板降序、带 rank20 / topic）。
 * ⛔ 不许因为「它已经在下面那个灰化块里出现过」就跳过 —— 那正是本条的主角
 *   （用户 10-26 / 10-27 的例子都是同一只：大业股份既是灰色块里的龙一，又是 20日涨幅主板前三）。
 *
 * @param {Array} pool        ebbCtx.top5（主板 20日涨幅降序，已富化 topic / rank20 / suspended / isYizi）
 * @param {object} cashAlert  buildCashAlert 的返回（读 .topic = 灰色题材块的题材名）
 * @param {Array} list        今日题材块（rankDecisionTopics 的返回，成员行 = 客观数据来源）
 * @param {object} fOpts      finishBuyBlock 的选项（与常规块共用同一份，§6）
 * @param {(raw:string)=>string} [coreRes] ★ [CORE-CAT 2026-10-29 用户口径] 题材大类归一函数（见 _normTopic）
 * @returns {object|null} null = 不渲染（该题材没有票进前三 / 题材名缺失 ⇒ 调用方保持空仓）
 */
/**
 * ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 用户口径] 第三十条 / 第三十二条 共用收口：
 *   抱团票**自己** 9:25 竞价跌停 ⇒ 抱团不成立、不及预期 ⇒ 这一只今天【不买】。
 *
 * 用户原话（逐字）：
 *   「现在是抱团规则也是一样当天竞价跌停，抱团就不成立了。这是个硬性标准。
 *     8月21一鸣食品，9/16 国芳、11/2 新华都是竞价跌停，30条就不成立」
 *   「30条只加上当天竞价跌停的情况，变灰色……说明抱团不成立，不及预期，确实不能买了」
 *   「35条不用改」
 *
 * 行为（⛔ 只灰不删、⛔ 不替补、⛔ 不顺延）：
 *   · 判据 = `limit-up.js#getAuctionLimitState` —— 与「涨跌停」看板、龙一跌停同一份实现（§6），
 *     ⛔ 不在这里手写 -9.9 / -10 之类的阈值；
 *   · 命中 ⇒ 行灰化（`noBuyRowGray`）+ 标签 `WEAK_HUDDLE_LIMITDOWN_NO_BUY_TAG` + 该票不进 buyNames；
 *   · 说明里必须写清「哪只 / 竞价多少 / 为什么抱团不成立」。
 *   · §10：竞价涨幅读不到 ⇒ 判不出 ⇒ ⛔ 不按跌停算，保持原样。
 *
 * @param {object} block 已成型（含 picks）的抱团块（三十 / 三十二）
 * @param {Array}  src   与此块 picks 同名同源的池子行（必须带 `aucPct`）
 * @param {number|string} ruleNo 规则编号（三十 / 三十二）—— 只影响说明里的「第 X 条」
 */
function _applyWeakHuddleLimitDownNoBuy(block, src, ruleNo) {
  if (!block || !Array.isArray(block.picks) || block.picks.length === 0) return;
  const by = new Map();
  (Array.isArray(src) ? src : []).forEach(function(x) {
    if (x && x.name) by.set(String(x.name).trim(), x);
  });
  const downs = [];
  block.picks.forEach(function(p) {
    const s = by.get(p.name) || null;
    const raw = s ? s.aucPct : null;
    const code = String(p.code || (s && s.code) || '').trim();
    if (getAuctionLimitState(raw, code, p.name) !== 'down') return;
    const v = Number(raw);
    const txt = isFinite(v) ? ((v >= 0 ? '+' : '') + v.toFixed(2) + '%') : '—';
    downs.push({ name: p.name, txt: txt });
    p.buyActionTag = WEAK_HUDDLE_LIMITDOWN_NO_BUY_TAG;
    p.buyActionTone = WEAK_HUDDLE_LIMITDOWN_NO_BUY_TONE;
    p.holdTag = '';
    p.position = '';
    p.noBuyRowGray = true;
    p.weakHuddleLimitDownNoBuy = true;
    p.weakHuddleLimitDownPct = isFinite(v) ? v : null;
    p.actionNote = '【第' + ruleNo + '条 · 弱势切抱团】本股今天 9:25 竞价涨幅 ' + txt +
      ' = 【竞价跌停】⇒ 抱团票自己都被摁在跌停板上，抱团【不成立】、不及预期 ⇒ 今天【不买】' +
      '（这一行只灰化留档，⛔ 不替补、⛔ 不顺延）。' +
      '⚠️ 跌停判据与「涨跌停」看板同一实现（主板 10% / 创业板·科创板 20% / 北交所 30% / ST 5%，容差 0.15）；' +
      '竞价涨幅读不到时【不】按跌停算。';
  });
  if (downs.length === 0) return;

  const nm = downs.map(function(x) { return '【' + x.name + '】'; }).join('、');
  const tx = downs.map(function(x) { return x.txt; }).join('、');
  const allDown = downs.length >= block.picks.length;

  // 原说明里的「可以买」结论必须撤掉，否则会和灰色行打架（用户 2026-11-26：说不清为什么选它 = 没交付）
  block.reason = String(block.reason || '')
    .replace('这一只可以作为当天买入的票', '原本要抱团的是这一只')
    .replace('这一只今天可以买（弱势切抱团）', '原本要抱团的是这一只');
  block.reason += ' ⚠️ 但' + nm + '自己 9:25 竞价涨幅 ' + tx + ' = 【竞价跌停】⇒ 抱团不成立、不及预期 ⇒ ' +
    '今天【不买】' + (allDown ? '（空仓、不替补）' : '（这几只只灰化、不当买入票）') + '。';
  block.notes.unshift('⚠️【抱团不成立 · 竞价跌停】' + nm + '就是这次要抱团的票，但它自己 9:25 竞价涨幅 ' +
    tx + ' 已经打在【跌停价】上 ⇒ 抱团票自己都跌停了，抱团就【不成立】、不及预期 ⇒ 今天【不买】。' +
    '这一行只做灰化留档，⛔ 不替补、⛔ 不顺延。跌停判据与「涨跌停」看板同一实现（limit-up.js）；' +
    '竞价涨幅读不到时【不】按跌停算（§10）。');

  block.weakHuddleLimitDown = true;
  block.weakHuddleLimitDownAll = allDown;
  block.weakHuddleLimitDownNames = downs.map(function(x) { return x.name; });
}

export function _buildWeakHuddleBlock(pool, cashAlert, list, fOpts, coreRes) {
  const topic = _normTopic((cashAlert && cashAlert.topic) || '', coreRes);
  if (!topic) return null;
  // ① 前 WEAK_HUDDLE_TOP_N 名里，挑【与灰色题材块同题材】的
  // ★★ [CORE-CAT 2026-10-29 用户报障] 必须过【核心词大类归一】（_sameTopicLoose + coreRes），
  //   ⛔ 不能再用严格字符串相等 —— 这两侧天生是【两个层级】的名字：
  //     · `cashAlert.topic` = 题材块的块名 = 核心管理里的【大类名】（getTopicGroups 用 coreName 建组，
  //       见 topic/rules.js#getTopicGroups ⇒ 「大消费」）；
  //     · `pool[i].topic`  = 池里那票【行上的细分题材原文】（decision-collect#_topicOf 取不到今日行时
  //       退回上一交易日行情行的 topics 串 ⇒ 「家电」）。
  //   10-29 实测：灰色块【大消费】、20日涨幅主板前三含 九阳股份（家电），严格相等 ⇒ 判成
  //   「其中【没有】大消费 的股票 ⇒ 今天仍然空仓」（用户原话）。同一文件里 classifyMainTopic /
  //   detectEbbDay / _applyPrevEbbSecondNoBuy 早就走 coreRes 归一 ⇒ 这里是【第二把尺子】（违反 §6）。
  const hits = (Array.isArray(pool) ? pool.slice(0, WEAK_HUDDLE_TOP_N) : []).filter(function(t) {
    // ★★ [R20-DISPLAY-TOP 2026-11-29] 与「20日涨幅」toggle 同一份前五只决定【名次】；没有 9:25 竞价数据的票
    //   （当日不在名单 / 补位票）⛔ 不能当买入票 —— 只占名次，不选它。
    return t && t.name && t.buyable !== false && _sameTopicLoose(t.topic, topic, coreRes);
  });
  if (hits.length === 0) return null;

  const buyPicks = hits.map(function(t) {
    return {
      name: String(t.name).trim(),
      label: totalDragonLabel(Number(t.rank20)) || '',
      topic: t.topic || '',
      code: t.code || '',
      pct: t.pct,
      pctText: isFinite(Number(t.pct)) ? Number(t.pct).toFixed(2) + '%' : '',
      rank20: t.rank20,
      // ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29] 当天 9:25 竞价涨幅（decision-collect#_enrich 透出）；
      //   只用于「抱团票自己竞价跌停 ⇒ 不成立」这一条硬判据。
      aucPct: (t.aucPct === null || t.aucPct === undefined) ? null : Number(t.aucPct)
    };
  });

  // 真实成员行：全题材按名字兜一次（§6 唯一实现 = _findMemberByName，第三十二条共用同一份查找）
  const members = [];
  const picks = buyPicks.map(function(p, idx) {
    const member = _findMemberByName(list, p.name);
    if (member && !members.some(function(m) { return m && m.name === p.name; })) members.push(member);
    return {
      seq: idx + 1,
      name: p.name,
      dragonLabel: p.label,
      dragonRank: null,
      pct: p.pct,
      code: p.code || String((member && member.code) || '').trim(),
      pctText: p.pctText,
      aucShare: member ? _num(member.aucShare) : null,
      position: ''
    };
  });

  const namesText = buyPicks.map(function(p) {
    return '【' + (p.label || '') + p.name + '】（' + (p.topic || '—') + '，20日涨幅 ' +
      (p.pctText || '—') + '，主板第 ' + (p.rank20 || '—') + ' 名）';
  }).join('、');

  const block = {
    block: {
      topic: WEAK_HUDDLE_BLOCK_TOPIC,
      rank: null,
      count: null,
      yiziCount: null,
      members: members
    },
    rankWord: '',
    pickRank: null,
    reason: '【弱势切抱团】能入选的排名第一题材【' + topic + '】平均竞价量比 ' +
      cashAlert.avgVolRatioText + ' ＜ ' + cashAlert.threshold + ' ⇒ 题材退潮（第十九条：买点侧整段灰化、' +
      '建议空仓）。但它的票里有【20日涨幅主板前三】⇒ 行情差时资金会抱团最强的市场龙头，' +
      '这一只可以作为当天买入的票：' + namesText,
    mode: 'weakhuddle',
    ruleNo: WEAK_HUDDLE_RULE_NO,
    isCandidate: false,
    candidateTag: '',
    qualified: true,
    notQualifiedText: '',
    picks: picks,
    notes: [
      '⚠️ 本行【不是】题材选股的结果，也不是「题材没退潮」—— 那个题材照旧退潮、下面那一块照旧灰化。' +
        '本行是【从市场龙头里选】：行情差时资金会抱团最强的市场龙头（也是题材龙头），叫【弱势切抱团】。',
      '【怎么选】= 取【20日涨幅主板前三名】（只数主板：创业板 300/301、科创板 688/689、北交所一律不算名次；' +
        '与「20日涨幅」toggle 的总龙一~三名同一把尺子），再在其中挑【与灰色题材块同题材】的 —— 本日 = ' +
        namesText + '。',
      '⚠️ 一只都不在前三名 ⇒ 仍然空仓（不选、不替补）。',
      '⚠️ 它同时仍会在下面那个灰化块里出现一次：那一块是【题材结论】（整块灰化、标签【' +
        CASH_NO_BUY_TAG + '】），这一行是【股票结论】—— 题材结论与股票结论是两件事，' +
        '⛔ 不用合并、也不用删掉任何一处。',
      '⚠️ 涨幅口径 = 【当日 20日涨幅】（与「20日涨幅」toggle 的总龙一~五同一列）。'
    ],
    topic: WEAK_HUDDLE_BLOCK_TOPIC,
    rank: null,
    count: null,
    yiziCount: null,
    avgVolRatio: null,
    avgVolRatioText: '',
    tier: 'weakhuddle',
    pickCount: 0,
    rangeText: '',
    skippedNames: [],
    isWeakHuddle: true
  };

  // ① 客观数据 + 原始买点信号算齐（决策看板同一份实现）
  finishBuyBlock(block, fOpts);
  // ② 覆盖式：动作标签换成【弱势切抱团】，原文留进行内说明
  (block.picks || []).forEach(function(p) {
    const me = buyPicks.filter(function(x) { return x.name === p.name; })[0] || null;
    const rawTag = p.buyActionTag || '';
    const rawNote = p.actionNote || '';
    p.buyActionTag = WEAK_HUDDLE_TAG;
    p.buyActionTone = WEAK_HUDDLE_TONE;
    p.holdTag = '';
    p.position = '';
    p.actionNote = '【第' + WEAK_HUDDLE_RULE_NO + '条 · 弱势切抱团】它是【' + topic + '】的股票，' +
      '该题材平均竞价量比只有 ' + cashAlert.avgVolRatioText + '（＜ ' + cashAlert.threshold +
      '）⇒ 题材已退潮、下面那一块整段灰化不开新仓；' +
      '但它是【20日涨幅主板第 ' + ((me && me.rank20) || '—') + ' 名】（' + ((me && me.pctText) || '—') +
      '），在【前三】之内 ⇒ 行情差时资金会抱团最强的市场龙头，这一只今天可以买（弱势切抱团）。' +
      // [TVRB-AUC-YIZI 2026-11-10 用户口径] 一字票照常选进，但必须说清「等开板后进」；
      //   行上那枚橙色虚线徽标由 tvrb-plan.js 的统一后处理 annotateAuctionYizi 挂（§6 单一真相）。
      '⚠️ 停牌 / 竞价一字的信息照常显示；竞价一字涨停的票【可以买，但要等开板后再进】，别在封板上硬追。' +
      (rawTag ? ('它的常规买点信号是【' + rawTag + '】——' + (rawNote || '')) : '');
  });
  // ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 用户口径] 抱团票自己竞价跌停 ⇒ 抱团不成立（只灰这一行）
  _applyWeakHuddleLimitDownNoBuy(block, buyPicks, WEAK_HUDDLE_RULE_NO);
  return block;
}

/**
 * ══ [RULE-35 2026-11-18 用户口径] 第三十五条 · 【30日涨幅抱团（补涨让路版）】买点块 ══
 *
 * 一句话：空仓日先看【30日涨幅·9:26 竞价口径·只主板·前三】有没有与灰色题材块【同大类】的票 ——
 *   有 ⇒ 说明这个题材的龙还强势、没死透，行情差时会继续抱团最强的那个，**还没轮到补涨**；
 *   没有 ⇒ 才轮到第三十一条去选补涨票。
 *
 * ⛔ 与第三十条 `_buildWeakHuddleBlock` 的关系（同一档紫罗兰配色，但**是两条规则、两个尺子**）：
 *   · 第三十条  ：池子 = **20日**涨幅前三，同题材的【全部】选 ⇒ 可能 ≥1 只；
 *   · 第三十五条：池子 = **30日**涨幅前三，同题材的**只选最靠前 1 只**（用户拍板「只选最强的 1 只」）。
 *   用户 2026-11-18 拍板：本条命中时 **三十 / 三十一 / 三十二 全部让路**（catalog C10）。
 *
 * ⛔ 不许自己再排一次名次：池子 `ebbCtx.top30` 进来时已是【只主板 + 30日涨幅降序】，
 *   由 `tvrb-auction-board30.js` 用生产同一份 `buildAuctionLegBoard` 排好（§6）。
 * ⛔ 不许因为「它已经在下面那个灰化块里出现过」就跳过 —— 那正是本条的主角。
 *
 * @param {Array} pool        `ebbCtx.top30`（主板 30日涨幅降序，已富化 topic / rank30 / suspended / isYizi）
 * @param {object} cashAlert  buildCashAlert 的返回（读 .topic = 灰色题材块的题材名）
 * @param {Array} list        今日题材块（成员行 = 客观数据来源）
 * @param {object} fOpts      finishBuyBlock 的选项（与常规块共用同一份，§6）
 * @param {(raw:string)=>string} [coreRes] 题材大类归一函数
 * @returns {{block:object|null, reason:string, topNames:string, greyCore:string}}
 *          reason: '' 成功 / 'no-pool' 池子不可用 / 'no-topic' 灰色题材名缺失 /
 *                  'no-match' 前三没有同题材（'no-member' 已废除，见下）
 */
export function _buildTop30HuddleBlock(pool, cashAlert, list, fOpts, coreRes) {
  const res = pickTop30Huddle(pool, (cashAlert && cashAlert.topic) || '', coreRes, TOP30_HUDDLE_TOP_N);
  if (!res || !res.pick) {
    return {
      block: null,
      reason: (res && res.reason) || 'no-pool',
      topNames: (res && res.topNames) || '',
      greyCore: (res && res.greyCore) || ''
    };
  }
  const p0 = res.pick;
  const topic = res.greyCore;

  // 真实成员行：全题材按名字兜一次（§6 唯一实现 = _findMemberByName，第三十条 / 三十二条共用同一份查找）
  const member = _findMemberByName(list, p0.name);
  // ★★ [RULE-35-MEMBER 2026-11-19] ⚠️ 取不到成员行 **不再等于「不接管」**（与第三十二条逐字同款）。
  //
  //   🔴 上一版这里 `if (!member) return { block:null, reason:'no-member' }`，是**错的判据**：
  //     本条候选池 = 当日 `market_metrics(scope='auction')` 的行（含龙头组 / 观察组 / 20日补位票），
  //     比「入选题材块的 members」宽得多。实测 11-17：九阳股份在指标 75 行里，却**不在**
  //     `auction_watchlist` 那 40 行正式名单里 ⇒ 它永远不可能出现在任何题材块的 members 上
  //     ⇒ 本条对「九阳股份」这种票【永远判 no-member】⇒ 用户要的那只票永远选不出来。
  //     （对照第三十一条：它同样是按【核心词大类】从榜里认亲，不要求票在块成员里 —— 11-18 说明原文
  //      「第 6~10 名里灰色题材块【大消费】有 2 只：九阳股份（第 7 名）、青岛食品」就是这种认法。）
  //
  //   ⇒ 口径（照抄第三十二条 `_buildLeaderLimitDownHuddleBlock`）：member 取不到也照常出票，
  //     只是【占比】这一项展示数据留空（`aucShare: null` / `members: []`），并在 notes 如实说明。
  //   §10 边界：缺的是「展示用的竞价占比」，它**不参与本条判定**；本条的判定依据
  //     （30日涨幅名次 + 同大类题材）是完整判得出来的 ⇒ 这属于「判得出但某项展示数据缺」，
  //     ⛔ 不是「判不出」，不能拿它当不选的理由。
  const members = member ? [member] : [];

  const pctText = isFinite(Number(p0.pct)) ? Number(p0.pct).toFixed(2) + '%' : '';
  const namesText = '【' + p0.name + '】（' + (p0.topic || '—') + '，30日涨幅 ' + (pctText || '—') +
    '，主板第 ' + p0.rank30 + ' 名）';

  const picks = [{
    seq: 1,
    name: p0.name,
    // ⚠️ 不用「市龙N」标签：屏幕上那套是【收盘口径】（或竞价 toggle 打开时才竞价口径），
    //   而本条恒定 9:26 竞价口径 ⇒ 直接写「30日第 N 名」，口径写进行内说明，⛔ 不让两套名次打架。
    dragonLabel: '30日第' + p0.rank30 + '名',
    dragonRank: null,
    pct: p0.pct,
    code: p0.code || String((member && member.code) || '').trim(),
    pctText: pctText,
    aucShare: member ? _num(member.aucShare) : null,
    position: ''
  }];

  const block = {
    block: {
      topic: TOP30_HUDDLE_BLOCK_TOPIC,
      rank: null,
      count: null,
      yiziCount: null,
      members: members
    },
    rankWord: '',
    pickRank: null,
    reason: '【30日涨幅抱团】能入选的排名第一题材【' + topic + '】平均竞价量比 ' +
      (cashAlert && cashAlert.avgVolRatioText) + ' ＜ ' + (cashAlert && cashAlert.threshold) +
      ' ⇒ 题材退潮（第十九条：买点侧整段灰化、建议空仓）。但【30日涨幅主板前三】（9:26 竞价口径）里有' +
      '同大类的龙 ⇒ 说明这个题材还没死透、行情差时资金会继续抱团最强的那个，**还没轮到补涨** ⇒ ' +
      '选它抱团：' + namesText + '（第三十条/第三十一条/第三十二条今天一条都不用）。',
    mode: 'top30huddle',
    ruleNo: TOP30_HUDDLE_RULE_NO,
    isCandidate: false,
    candidateTag: '',
    qualified: true,
    notQualifiedText: '',
    picks: picks,
    notes: [
      '⚠️ 本行【不是】题材选股的结果，也不是「题材没退潮」—— 那个题材照旧退潮、下面那一块照旧灰化。' +
        '本行是【从 30 日涨幅榜里选】：行情差时资金会抱团最强的市场龙头（也是题材龙头），叫【30日涨幅抱团】。',
      '【怎么选】= 取【30日涨幅主板前三名】（9:26 **竞价口径**；只数主板：创业板 300/301、科创板 688/689、' +
        '北交所一律不算名次），再在其中挑【与本灰色题材块同大类】的 —— 本日 = ' + namesText + '。',
      '⚠️ 为什么不是补涨：同题材的龙还在 30 日涨幅前三 ⇒ 它强势、还没死透，行情差时会继续抱团最强的那个，' +
        '**还没轮到补涨**。所以今天【第三十条（20日涨幅抱团）/ 第三十一条（补涨题材）/ 第三十二条（龙一跌停切抱团）' +
        '三条全部让路，一条都不出票】—— 这是用户 2026-11-18 的口径。',
      '⚠️ 只选 **1** 只（同题材里名次最靠前的那只），不是「前三里同题材的全部选」—— 那是第三十条的行为。',
      '⚠️ 一只都不在前三名 ⇒ 本条不生效，回到原来的第三十一条（补涨票）。',
      '⚠️ 它同时仍会在下面那个灰化块里出现一次：那一块是【题材结论】（整块灰化、标签【' +
        CASH_NO_BUY_TAG + '】），这一行是【股票结论】—— 题材结论与股票结论是两件事，' +
        '⛔ 不用合并、也不用删掉任何一处。',
      '⚠️ 涨幅口径 = 【30日涨幅 · 9:26 竞价口径】；与「30日涨幅」toggle 上那套「市龙一~五」' +
        '（收盘口径 / 竞价 toggle 打开时才竞价）**不是同一份名次**，行上写的是「30日第 N 名」。'
    ].concat(member ? [] : [
      // ★★ [RULE-35-MEMBER 2026-11-19] §10：缺什么就说什么，⛔ 不静默（否则用户会以为「占比也是 0」）。
      'ℹ️【占比留空的原因】' + p0.name + ' 在当日【9:26 竞价指标行】里有涨幅与排名（本条据此选中它），' +
        '但它不在「本日入选题材块的成员名单」里（例如它只是龙头组 / 观察组 / 20日补位票，' +
        '或在 `auction_watchlist` 正式名单之外）⇒ 行上的【竞价占比】取不到值，留空显示。' +
        '⚠️ 这不影响本条的选择结论：本条判的是【30日涨幅名次 + 同核心词大类】，这两项都是完整判定的。'
    ]),
    topic: TOP30_HUDDLE_BLOCK_TOPIC,
    rank: null,
    count: null,
    yiziCount: null,
    avgVolRatio: null,
    avgVolRatioText: '',
    tier: TOP30_HUDDLE_TONE,
    pickCount: 0,
    rangeText: '',
    skippedNames: [],
    isTop30Huddle: true
  };

  // ① 客观数据 + 原始买点信号算齐（决策看板同一份实现）
  finishBuyBlock(block, fOpts);
  // ② 覆盖式：动作标签换成【30日涨幅抱团】，原文留进行内说明
  (block.picks || []).forEach(function(p) {
    const rawTag = p.buyActionTag || '';
    const rawNote = p.actionNote || '';
    p.buyActionTag = TOP30_HUDDLE_TAG;
    p.buyActionTone = TOP30_HUDDLE_TONE;
    p.holdTag = '';
    p.position = '';
    p.actionNote = '【第' + TOP30_HUDDLE_RULE_NO + '条 · 30日涨幅抱团】它是【' + topic + '】的股票，' +
      '该题材平均竞价量比只有 ' + (cashAlert && cashAlert.avgVolRatioText) + '（＜ ' + (cashAlert && cashAlert.threshold) +
      '）⇒ 题材已退潮、下面那一块整段灰化不开新仓；' +
      '但它是【30日涨幅主板第 ' + p0.rank30 + ' 名】（' + (pctText || '—') + '，9:26 竞价口径），在【前三】之内 ⇒ ' +
      '同题材的龙还强势、没死透，行情差时资金会继续抱团最强的那个 ⇒ 这一只今天可以买（30日涨幅抱团）。' +
      '⚠️ 停牌 / 竞价一字的信息照常显示；竞价一字涨停的票【可以买，但要等开板后再进】，别在封板上硬追。' +
      (rawTag ? ('它的常规买点信号是【' + rawTag + '】——' + (rawNote || '')) : '');
  });
  return { block: block, reason: '', topNames: res.topNames, greyCore: res.greyCore };
}

/**
 * ══ [LEADER-LIMITDOWN 2026-11-02 用户口径] 第三十二条 · 【题材龙一竞价跌停 ⇒ 弱势切抱团】买点块 ══
 *
 * 判据与用户原话见常量区 TOPIC_LEADER_LIMITDOWN_RULE_NO 的长注释。一句话：
 *   排名第一的入选题材里【最强的那只】竞价就跌停 ⇒ 这个题材今天已经弱势 ⇒ 不选它，
 *   改从 20日涨幅（竞价口径、只主板）取【市场总龙一】那一只抱团。
 *
 * ⛔ 与第三十条 _buildWeakHuddleBlock 的关系（同一枚标签、同一档紫罗兰配色，但是两条规则）：
 *   · 第三十条：池子 = 前三名，筛【与退潮题材同题材】的那几只 ⇒ 可能 ≥1 只；
 *   · 本条    ：池子 = 第 1 名，⛔ 不做题材筛选（抱团对象就是市场总龙一本身）⇒ 恒定 1 只。
 *   两者共用【weakHuddle 槽位 / 渲染通道 / 分笔抓取 / buy-quiesce 标签】，⛔ 不新开一套视觉。
 *
 * @param {Array} pool 20日涨幅主板前五富化（`ebbCtx.top5`，已按名次降序 + 带 topic / rank20）
 * @param {{topic:string, name:string, aucPctText:string, count:number, avgText:string}} ld
 *        out.leaderLimitDown（第三十二条的事实）
 * @param {Array} list 题材块数组（用来找那只票的真实成员行：code / aucShare）
 * @param {object} fOpts finishBuyBlock 的入参（§6 决策看板同一份实现）
 * @returns {{block:object|null, reason:string}} reason：'' 成功 / 'no-pool' 池子空 / 'same' 与跌停的龙一是同一只
 */
export function _buildLeaderLimitDownHuddleBlock(pool, ld, list, fOpts) {
  const arr = Array.isArray(pool) ? pool : [];
  const t = arr.length > 0 ? arr[0] : null;   // ★ 市场总龙一 = 20日涨幅主板第 1 名（池子已按名次降序）
  if (!t || !t.name) return { block: null, reason: 'no-pool' };
  const pickName = String(t.name).trim();
  // ⛔ 同一只票不可能既是「竞价跌停的题材龙一」又是「今天要抱团买的票」：
  //   数据若真的这样给（池子名次还没跟上今天的跌停），本条就判不出可买标的，如实交回调用方。
  if (ld && String(ld.name || '').trim() === pickName) return { block: null, reason: 'same' };

  const pctNum = Number(t.pct);
  const pick = {
    name: pickName,
    label: totalDragonLabel(Number(t.rank20)) || '',
    topic: t.topic || '',
    code: String(t.code || '').trim(),
    pct: t.pct,
    pctText: isFinite(pctNum) ? pctNum.toFixed(2) + '%' : '',
    rank20: t.rank20
  };
  const member = _findMemberByName(list, pickName);
  const members = member ? [member] : [];
  const picks = [{
    seq: 1,
    name: pickName,
    dragonLabel: pick.label,
    dragonRank: null,
    pct: pick.pct,
    code: pick.code || String((member && member.code) || '').trim(),
    pctText: pick.pctText,
    aucShare: member ? _num(member.aucShare) : null,
    position: ''
  }];
  const nameText = '【' + (pick.label || '') + pickName + '】（' + (pick.topic || '—') +
    '，20日涨幅 ' + (pick.pctText || '—') + '，主板第 ' + (pick.rank20 || '—') + ' 名）';
  const ldTopic = String((ld && ld.topic) || '—');
  const ldName = String((ld && ld.name) || '—');
  const ldPctText = String((ld && ld.aucPctText) || '—');

  const block = {
    block: {
      topic: TOPIC_LEADER_LIMITDOWN_BLOCK_TOPIC,
      rank: null,
      count: null,
      yiziCount: null,
      members: members
    },
    rankWord: '',
    pickRank: null,
    reason: '【弱势切抱团】排名第一的题材【' + ldTopic + '】的龙一【' + ldName + '】9:25 竞价涨幅 ' +
      ldPctText + ' = 【竞价跌停】⇒ 题材内【最强】的那只都被摁在跌停板上（也根本买不进）⇒ ' +
      '这个题材今天已经【弱势】、不再作为当日主线 ⇒ 本题材不选股；改从【20日涨幅】取【市场总龙一】' +
      '抱团：' + nameText,
    mode: 'weakhuddle',
    ruleNo: TOPIC_LEADER_LIMITDOWN_RULE_NO,
    isCandidate: false,
    candidateTag: '',
    qualified: true,
    notQualifiedText: '',
    picks: picks,
    notes: [
      '⚠️ 本行【不是】题材选股的结果：那个题材照常列在买点侧，但整块今天【不买】' +
        '（块内每只票的标签是【' + TOPIC_LEADER_LIMITDOWN_NO_BUY_TAG + '】）。' +
        '本行是【从市场龙头里选】：题材里最强的那只都跌停了，就去抱团全市场最强的那一只。',
      '【怎么选】= 取【20日涨幅主板第 1 名】（只数主板：创业板 300/301、科创板 688/689、北交所一律' +
        '不算名次；与「20日涨幅」toggle 的总龙一同一把尺子、同一份竞价口径），⛔ 不在这里另排一次名次。',
      '【为什么跌停就不选这个题材】用户口径：题材内的龙一都跌停了，说明这个题材【弱势】了 ——' +
        '龙位是题材内最强的那只，它被摁在跌停板上，龙二龙三只会更弱；从一个走弱的题材里挑次强的票，' +
        '正是本条要否掉的选法。',
      '⚠️ 跌停判据 = 该股 9:25 竞价涨幅打在【跌停价】上（主板 10% / 创业板·科创板 20% / 北交所 30% /' +
        ' ST 5%，容差 0.15），与「涨跌停」看板【同一份实现】（limit-up.js）。',
      '⚠️ 龙一的竞价涨幅读不到 ⇒ 判不出 ⇒ 本条不生效（⛔ 不把「没数据」当跌停，也不当没跌停）。',
      '⚠️ 本条成立时买点侧【只有这一只】：⛔ 不取第二只、⛔ 不顺延到排名第二的题材。',
      '⚠️ 涨幅口径 = 【当日 20日涨幅】（竞价口径，与「20日涨幅」toggle 的总龙一同一列）。'
    ],
    topic: TOPIC_LEADER_LIMITDOWN_BLOCK_TOPIC,
    rank: null,
    count: null,
    yiziCount: null,
    avgVolRatio: null,
    avgVolRatioText: '',
    tier: 'weakhuddle',
    pickCount: 0,
    rangeText: '',
    skippedNames: [],
    isWeakHuddle: true,
    // ★ 与第三十条区分用（单测 / 排查文案时能一眼看出是哪一条规则产出的）
    isLeaderLimitDownHuddle: true
  };

  // ① 客观数据 + 原始买点信号算齐（决策看板同一份实现）
  finishBuyBlock(block, fOpts);
  // ② 覆盖式：动作标签换成【弱势切抱团】，原文留进行内说明
  (block.picks || []).forEach(function(p) {
    const rawTag = p.buyActionTag || '';
    const rawNote = p.actionNote || '';
    p.buyActionTag = TOPIC_LEADER_LIMITDOWN_TAG;
    p.buyActionTone = WEAK_HUDDLE_TONE;
    p.holdTag = '';
    p.position = '';
    p.actionNote = '【第' + TOPIC_LEADER_LIMITDOWN_RULE_NO + '条 · 弱势切抱团】排名第一的题材【' +
      ldTopic + '】的龙一【' + ldName + '】竞价就跌停（' + ldPctText + '）⇒ 那个题材今天【弱势】、不选股；' +
      '本股是【20日涨幅主板第 ' + (pick.rank20 || '—') + ' 名】（' + (pick.pctText || '—') +
      '）= 【市场总龙一】⇒ 题材走弱时资金会抱团最强的市场龙头，这一只今天可以买（弱势切抱团）。' +
      // [TVRB-AUC-YIZI 2026-11-10 用户口径] 一字票照常选进，但必须说清「等开板后进」；
      //   行上那枚橙色虚线徽标由 tvrb-plan.js 的统一后处理 annotateAuctionYizi 挂（§6 单一真相）。
      '⚠️ 停牌 / 竞价一字的信息照常显示；竞价一字涨停的票【可以买，但要等开板后再进】，别在封板上硬追。' +
      (rawTag ? ('它的常规买点信号是【' + rawTag + '】——' + (rawNote || '')) : '');
  });
  // ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 用户口径] 第三十二条也收口：抱团的总龙一自己竞价跌停
  //   ⇒ 抱团不成立（只灰这一行、不替补）。第三十五条不调用本函数（用户「35条不用改」）。
  _applyWeakHuddleLimitDownNoBuy(block, arr, TOPIC_LEADER_LIMITDOWN_RULE_NO);
  return { block: block, reason: '' };
}

/**
 * ══ [CATCH-UP 2026-10-27 用户口径] 第三十一条 · 【补涨题材】买点块 ═════════════════════════
 *
 * 用户原话与判据长注释见 CATCH_UP_RULE_NO 那一段（常量区）。
 * 一句话：空仓提醒命中 ⇒ 灰色题材块里若有【恰好 2~3 只】票落在【20日涨幅主板第 6~10 名】，
 * 该题材叫【补涨题材】（低位补涨、后期往往很好）⇒ 从这几只里【只选连板票】。
 *
 * 结构与 _buildWeakHuddleBlock 完全同款（§6 两步走）：先装行 → finishBuyBlock 算客观数据 →
 * 覆盖式换动作标签。⛔ 不去改 finishBuyBlock 内部（决策看板共用）。
 *
 * @param {Array} topicPool   ebbCtx.topicPool（20日涨幅【前十】富化：name/pct/days/code/topic/rank20/streak）
 * @param {object} cashAlert  buildCashAlert 的返回（读 .topic = 灰色题材块的题材名）
 * @param {Array} list        今日题材块（成员行 = 客观数据来源）
 * @param {object} fOpts      finishBuyBlock 的选项
 * @param {(raw:string)=>string} [coreRes] ★ [CORE-CAT 2026-10-29 用户口径] 题材大类归一函数（见 _normTopic）
 * @returns {{block:object|null, reason:string}} reason = 不渲染的原因（供调用方写说明，§10 不沉默）
 */
export function _buildCatchUpBlock(topicPool, cashAlert, list, fOpts, coreRes) {
  const topic = _normTopic((cashAlert && cashAlert.topic) || '', coreRes);
  if (!topic) return { block: null, reason: 'no-topic' };
  // ① 名次区间内 ∧ 同题材（★ 与第三十条同一把尺子：走核心词大类归一，见那边的长注释）
  //   ★★ [PICK-GATE 2026-12-13 三修 用户口径] 再 ∧【今天在早盘竞价看板行内】。
  //
  //   用户原话（2026-06-12 沃格光电）：「6月12日沃格光电为什么在题材量比选股侧的买点上，
  //     它当天都不在早盘竞价看板的列表里」「不是从全市场里面选，是从当天的早盘竞价看板
  //     里面的列表里面选」。
  //
  //   🔴 病根：本条的候选是 `ebbCtx.topicPool`（20日涨幅前十富化），而那份池的白名单来自
  //      「近 20 交易日看板行并集」⇒ 一只票只要【窗口内某天】上过屏就会被兜住，哪怕它
  //      **今天根本不在屏上**。沃格光电 6-12 正是如此：当天不在正式名单、不在观察组/龙头组、
  //      不在 20/30 日补前五，但 05-29 / 06-01~06-04 在名单里 ⇒ 仍在池内，
  //      又恰好是 20日涨幅第 9 名 ⇒ 落进本条的第 6~10 名区间 ⇒ 被选成买点。
  //
  //   ⚠️ 闸门判据只认 `onBoard`（采集层按【当天】看板行打的标记），⛔ 不能用 `buyable`：
  //      `buyable` 要求「当天在正式名单且有竞价涨幅」⇒ 会把灰色行（观察组 / 龙头组 / 20日补 /
  //      30日补）整批砍掉，而用户明确说过「灰色行也算」（6-22 宿迁联盛就是这么被误砍过的）。
  //   §10：`onBoard === null`（看板行判不出）⇒ **不闸**，⛔ 绝不把「没取到」当成「不在看板」。
  //   ⚠️ 闸在【候选集】上而不是只闸最终买点：数量门槛（恰好 2~3 只）与"只选连板票"都从
  //      这份集合派生 —— 一只今天不在屏上的票不该算进「这个灰色题材有几只补涨票」。
  const inRange = (Array.isArray(topicPool) ? topicPool : []).filter(function(t) {
    if (!t || !t.name) return false;
    if (t.onBoard === false) return false;
    const r = Number(t.rank20);
    if (!isFinite(r) || r < CATCH_UP_RANK_FROM || r > CATCH_UP_RANK_TO) return false;
    return _sameTopicLoose(t.topic, topic, coreRes);
  });
  if (inRange.length === 0) return { block: null, reason: 'none' };
  // ② 数量门槛：恰好 2~3 只（4 只以上 = 已是主线，不是低位补涨）
  if (inRange.length < CATCH_UP_MIN_COUNT || inRange.length > CATCH_UP_MAX_COUNT) {
    return { block: null, reason: 'count', count: inRange.length };
  }
  // ③ 只留连板票（streak 未知 ⇒ 不算连板，§10 不猜）
  //   ⚠️ 必须显式挡 null / undefined / ''：`Number(null)` = 0、`Number('')` = 0 ⇒ 会被当成「趋势」，
  //      而「趋势」与「读不到」在文案上是两回事（§10：未知 ≠ 没有）。
  const streakOf = function(t) {
    if (!t || t.streak === null || t.streak === undefined || t.streak === '') return null;
    const n = Number(t.streak);
    return isFinite(n) ? n : null;
  };
  const hits = inRange.filter(function(t) {
    const st = streakOf(t);
    return st !== null && st >= CATCH_UP_MIN_STREAK;
  });
  if (hits.length === 0) return { block: null, reason: 'no-streak', count: inRange.length, inRange: inRange };

  const buyPicks = hits.map(function(t) {
    const st = streakOf(t);
    return {
      name: String(t.name).trim(),
      label: '',
      topic: t.topic || '',
      code: t.code || '',
      pct: t.pct,
      pctText: isFinite(Number(t.pct)) ? Number(t.pct).toFixed(2) + '%' : '',
      rank20: Number(t.rank20),
      streak: st,
      streakText: _streakWord(t, st)
    };
  });

  // 真实成员行：全题材按名字兜一次（与替补 / 分歧 / 弱抱团同一份查找，§6 同法）
  const _memberOf = function(name) {
    let member = null;
    (list || []).forEach(function(b) {
      if (member) return;
      (b.members || []).forEach(function(m) {
        if (!member && m && String(m.name || '').trim() === name) member = m;
      });
    });
    return member;
  };

  const members = [];
  const picks = buyPicks.map(function(p, idx) {
    const member = _memberOf(p.name);
    if (member && !members.some(function(m) { return m && m.name === p.name; })) members.push(member);
    return {
      seq: idx + 1,
      name: p.name,
      dragonLabel: p.label,
      dragonRank: null,
      pct: p.pct,
      code: p.code || String((member && member.code) || '').trim(),
      pctText: p.pctText,
      aucShare: member ? _num(member.aucShare) : null,
      position: ''
    };
  });

  const namesText = buyPicks.map(function(p) {
    return '【' + p.name + '】（' + (p.topic || '—') + '，20日涨幅 ' + (p.pctText || '—') +
      '，主板第 ' + p.rank20 + ' 名，' + (p.streakText || '连板天数未知') + '）';
  }).join('、');
  const inRangeText = inRange.map(function(t) {
    const st = streakOf(t);
    return t.name + '（第 ' + Number(t.rank20) + ' 名' + (st === null ? '' : '，' + _streakWord(t, st)) + '）';
  }).join('、');

  const block = {
    block: {
      topic: CATCH_UP_BLOCK_TOPIC,
      rank: null,
      count: null,
      yiziCount: null,
      members: members
    },
    rankWord: '',
    pickRank: null,
    reason: '【补涨题材】能入选的排名第一题材【' + topic + '】平均竞价量比 ' +
      cashAlert.avgVolRatioText + ' ＜ ' + cashAlert.threshold + ' ⇒ 题材退潮（第十九条：买点侧整段灰化、' +
      '建议空仓）。但该题材有 ' + inRange.length + ' 只票落在【20日涨幅主板第 ' + CATCH_UP_RANK_FROM +
      '~' + CATCH_UP_RANK_TO + ' 名】⇒ 属【低位补涨题材】（后期往往很好），' +
      '其中连板票是：' + namesText,
    mode: 'catchup',
    ruleNo: CATCH_UP_RULE_NO,
    isCandidate: false,
    candidateTag: '',
    qualified: true,
    notQualifiedText: '',
    picks: picks,
    notes: [
      '⚠️ 本行【不是】题材选股的结果，也不是「题材没退潮」—— 那个题材照旧退潮、下面那一块照旧灰化。' +
        '本行是【按市场排名选】：处在前三之外、第 6~10 名（后段）的票，往往是低位补涨资金在接。',
      '【怎么选】= 先数【20日涨幅主板第 ' + CATCH_UP_RANK_FROM + '~' + CATCH_UP_RANK_TO + ' 名】里' +
        '与灰色题材块【同题材】的票，必须【恰好 ' + CATCH_UP_MIN_COUNT + '~' + CATCH_UP_MAX_COUNT +
        ' 只】（4 只以上说明它已是主线、不是低位补涨）；再在其中【只留连板票】' +
        '（连板天数 ≥ ' + CATCH_UP_MIN_STREAK + '，收盘口径，与「连板天梯」同一把尺子）—— ' +
        '本日候选 = ' + inRangeText + '。',
      '⚠️ 数量不落在 ' + CATCH_UP_MIN_COUNT + '~' + CATCH_UP_MAX_COUNT + ' 只、或这几只里【一只连板都没有】' +
        '⇒ 仍然空仓（不选、不替补）。',
      '⚠️ 与第三十条【弱势切抱团】是两个不同名次区间：前三走第三十条，第 ' + CATCH_UP_RANK_FROM +
        '~' + CATCH_UP_RANK_TO + ' 名走本条 —— 互不影响，同一天可能各出一只。',
      '⚠️ 它同时仍会在下面那个灰化块里出现一次：那一块是【题材结论】（整块灰化、标签【' +
        CASH_NO_BUY_TAG + '】），这一行是【股票结论】—— 两处都保留。',
      '⚠️ 涨幅口径 = 【当日 20日涨幅】（9:26 竞价口径那一列），与「20日涨幅」toggle 同一列。'
    ],
    topic: CATCH_UP_BLOCK_TOPIC,
    rank: null,
    count: null,
    yiziCount: null,
    avgVolRatio: null,
    avgVolRatioText: '',
    tier: 'catchup',
    pickCount: 0,
    rangeText: '',
    skippedNames: [],
    isCatchUp: true
  };

  // ① 客观数据 + 原始买点信号算齐（决策看板同一份实现）
  finishBuyBlock(block, fOpts);
  // ② 覆盖式：动作标签换成【补涨题材】
  (block.picks || []).forEach(function(p) {
    const me = buyPicks.filter(function(x) { return x.name === p.name; })[0] || null;
    const rawTag = p.buyActionTag || '';
    const rawNote = p.actionNote || '';
    p.buyActionTag = CATCH_UP_TAG;
    p.buyActionTone = CATCH_UP_TONE;
    p.holdTag = '';
    p.position = '';
    p.actionNote = '【第' + CATCH_UP_RULE_NO + '条 · 补涨题材】它是【' + topic + '】的股票，' +
      '该题材平均竞价量比只有 ' + cashAlert.avgVolRatioText + '（＜ ' + cashAlert.threshold +
      '）⇒ 题材已退潮、下面那一块整段灰化不开新仓；' +
      '但这个题材有 ' + inRange.length + ' 只票落在【20日涨幅主板第 ' + CATCH_UP_RANK_FROM + '~' +
      CATCH_UP_RANK_TO + ' 名】⇒ 属【低位补涨题材】；它是【主板第 ' + ((me && me.rank20) || '—') +
      ' 名】（' + ((me && me.pctText) || '—') + '）、' + ((me && me.streakText) || '连板天数未知') +
      '，是这几只里【最强势的连板票】⇒ 这一只今天可以买（补涨题材只选连板票）。' +
      // [TVRB-AUC-YIZI 2026-11-10 用户口径] 一字票照常选进，但必须说清「等开板后进」；
      //   行上那枚橙色虚线徽标由 tvrb-plan.js 的统一后处理 annotateAuctionYizi 挂（§6 单一真相）。
      '⚠️ 停牌 / 竞价一字的信息照常显示；竞价一字涨停的票【可以买，但要等开板后再进】，别在封板上硬追。' +
      (rawTag ? ('它的常规买点信号是【' + rawTag + '】——' + (rawNote || '')) : '');
  });
  return { block: block, reason: 'hit', count: inRange.length, inRange: inRange };
}

/**
 * 【题材股票数量 → 本看板档位】（§6 唯一实现）。
 *
 * 用户口径（2026-10-11）：
 *   < 4 只     → 'none'：该题材【不入选】（排除，顺延到下一题材）
 *   4 ~ 8 只   → 'mid' ：入选 1 只
 *   > 8 只     → 'big' ：入选 2 只
 *
 * §10：count 缺失 / 非法 → 按 0 处理 ⇒ 落到 'none'（不入选），
 *      ⛔ 绝不因为「数字没读到」就假装它是一只大题材去铺票。
 *
 * @param {number|string|null} count 题材在早盘竞价里的股票只数（block.count）
 * @returns {{tier:'none'|'mid'|'big', count:number, pickCount:number, rangeText:string}}
 */
export function resolveTvrbTier(count) {
  const n = _num(count);
  const c = (n === null || n < 0) ? 0 : Math.floor(n);
  if (c < TVRB_MIN_COUNT) {
    return { tier: 'none', count: c, pickCount: 0, rangeText: '不足 ' + TVRB_MIN_COUNT + ' 只' };
  }
  if (c <= TVRB_MID_MAX) {
    return {
      tier: 'mid', count: c, pickCount: TVRB_PICK_MID,
      rangeText: TVRB_MIN_COUNT + ' ~ ' + TVRB_MID_MAX + ' 只'
    };
  }
  return {
    tier: 'big', count: c, pickCount: TVRB_PICK_BIG,
    rangeText: '> ' + TVRB_MID_MAX + ' 只'
  };
}

/**
 * 题材的【平均竞价量比】—— 与 rankDecisionTopics 用来排序的口径【完全一致】（§6 单一真相）。
 *
 * 口径 = 该题材组内【所有拿到量比的行】的量比之和 ÷ 拿到量比的行数。
 *   · 含灰行（不可计数的继承票）—— 与早盘竞价统计条同一个分母；
 *   · 一行都拿不到 ⇒ null（§10：绝不返回 0，那会被读成「量比极小」）。
 *
 * ⛔ 排序本身【不在这里做】：题材顺序由 rankDecisionTopics（= sortByTopicGroups）给出，
 *   本函数只负责把那个顺序背后的数值【显示出来】，两处若各写一份必然分叉。
 *
 * @param {object} block rankDecisionTopics 返回的题材块（members 里有 aucVolRatio）
 * @returns {number|null}
 */
export function avgVolRatioOf(block) {
  const ms = (block && block.members) || [];
  let sum = 0;
  let n = 0;
  ms.forEach(function(m) {
    const v = _num(m && m.aucVolRatio);
    if (v === null) return;
    sum += v;
    n++;
  });
  return n > 0 ? (sum / n) : null;
}

/** 平均竞价量比 → 展示文案（缺值 → '—'，§10 不补 0.00） */
export function formatAvgVolRatio(v) {
  const n = _num(v);
  return n === null ? '—' : n.toFixed(2);
}

/**
 * 【空仓提醒】判据 —— 见 TVRB_CASH_ALERT_AVG_VR 的长注释（用户第四轮口径）。
 *
 * 入参必须是【入选题材里排名第一的那个块】（= blocks[0]，即 buy.heavy），
 * ⛔ 不是「全部题材排名第一」——量比最高的题材常常因为数量不足 4 只已经被排除了
 *    （用户举的例子：电力新能源 45.92 / 3 只被排除 ⇒ 看 AI应用 21.51 / 14 只）。
 *
 * 三种「不提示」都必须显式处理，⛔ 绝不退化成「提示」或「不提示」的默认值：
 *   ① 没有入选题材（leadBlock 为空）⇒ 不提示（那是「没有合格题材」，看板另有说明）；
 *   ② 该题材平均量比读不出来（null）⇒ 不提示（§10：未知 ≠ 低）；
 *   ③ 平均量比 ≥ 门槛 ⇒ 不提示。
 *
 * @param {object|null} leadBlock 入选题材里排名第一的块（buildTopicVolRatioPlan 里的 blocks[0]）
 * @param {object|null} [ebb] detectEbbDay 的返回 —— ★ [EBB 2026-10-13 第五轮] 退潮首日【优先】：
 *        退潮日直接给退潮口径的空仓标语（用户口径「买点侧是提示空仓的……把买点侧的文字或者 UI
 *        全部变成灰色，这样空仓效果更加强烈些」），⛔ 不再去算平均量比那条（退潮是更强、更具体的原因）。
 * @param {object|null} [abnormal] ★★ [ABNORMAL-10D 2026-11-13 用户口径] 第三十四条【监管异动】的事实
 *        （resolveAbnormalFact 的返回）。show=true ⇒ 【最高优先级】：它讲的是【全市场】风险
 *        （用户「几乎所有的规则都适合」「会带崩情绪，市场几乎所有的票都不好」），
 *        比退潮（单个题材）/ 分歧（一只票）/ 量比低（题材资金弱）都更硬 ⇒ 直接接管标语。
 * @returns {{show:boolean, topic:string, rank:number|null, avgVolRatio:number|null,
 *            avgVolRatioText:string, threshold:number, headline:string, detail:string}}
 */
export function buildCashAlert(leadBlock, ebb, abnormal, chain) {
  // ★★ [ABNORMAL-10D 2026-11-13] 监管异动 ⇒ 最高优先级接管（异动次日 / 当日异动 / 入选票异动）
  if (abnormal && abnormal.show) {
    return {
      show: true,
      topic: abnormal.leaderTopic || '',
      rank: null,
      avgVolRatio: null,
      avgVolRatioText: '—',
      threshold: DEV_OFFICIAL_RED_LINE_10D,   // [DEV-RULE 2026-11-25] 官方 10 日红线（+100%）
      headline: abnormal.headline,
      detail: abnormal.detail,
      // ★ 附加事实（视图不读、单测 / 排障读）：与「量比低」「退潮」两种成因区分开
      kind: abnormal.kind || '',
      ruleNo: ABNORMAL_RULE_NO,
      // ★ [MARKET-DRAGON-ONLY 2026-11-25] 触发源唯一是市龙一（`leader` 那几项），
      //   原来的 `abnormalNames`（入选票越线名单）随该形态一起删除 ⇒ 恒空数组保留字段形态，⛔ 别再往里塞东西
      abnormalNames: []
    };
  }
  // ★ [EBB 2026-10-13] 退潮首日 ⇒ 空仓（理由比「量比低」更硬：最强的那只都停了 / 占比不达标）
  if (ebb) {
    return {
      show: true,
      topic: ebb.leaderTopic || '',
      rank: null,
      avgVolRatio: null,
      avgVolRatioText: '—',
      threshold: TVRB_CASH_ALERT_AVG_VR,
      headline: ebb.buyHeadline,
      detail: ebb.buyDetail
    };
  }
  if (!leadBlock || !leadBlock.block) return TVRB_CASH_ALERT_NONE;
  const avg = avgVolRatioOf(leadBlock.block);
  if (avg === null) return TVRB_CASH_ALERT_NONE;           // §10：缺数据 ⇒ 不提示
  if (!(avg < TVRB_CASH_ALERT_AVG_VR)) return TVRB_CASH_ALERT_NONE;

  const topic = String(leadBlock.topic || '');
  const avgText = formatAvgVolRatio(avg);
  // ★★ [CASH-ALERT-CHAIN 2026-12-15 用户口径 · 只改文案，⛔ 不改任何判定]
  //   用户原话：「为什么新能源电力 32.5 的量比符合为什么不入选，客户也没看到灰色块，也没解释清楚，
  //   所以就疑惑，所以要把文案写清楚，特别是当天的推导逻辑过程。只改文案，不改规则。」
  //   ⇒ ① detail 里加一句定义：这里的「能入选的排名第一题材」= 逐个体检、把不符合入选条件的题材
  //        排除（顺延）之后真正能入选的第一个题材，⛔ 不是题材排名列表的第一名；
  //     ② 新增 `derivation` 字段：当天的推导链（第 1 名为什么被弃 → 顺延 → … → 第一名入选者）。
  //   §10：chain 缺失（老调用方 / 单测不传）⇒ 只多那句定义，推导链不出现（⛔ 不编造）。
  const chainSteps = Array.isArray(chain) ? chain.filter(function(s) { return !!(s && s.topic); }) : [];
  const derivation = _cashAlertDerivation(chainSteps, topic, avgText);
  return {
    show: true,
    topic: topic,
    rank: leadBlock.rank === undefined ? null : leadBlock.rank,
    avgVolRatio: avg,
    avgVolRatioText: avgText,
    threshold: TVRB_CASH_ALERT_AVG_VR,
    // 大字标语（§21：文案在 Logic 层拼好，模板零计算）
    headline: '⚠️ 今日建议空仓 · 不开仓',
    // 小字说明：把「为什么」「股票照常列出」讲清楚 —— 用户原话「看到这些文字，我就不开仓了」
    detail: '能入选的排名第一题材【' + topic + '】平均竞价量比 ' + avgText + ' ＜ ' +
      TVRB_CASH_ALERT_AVG_VR + ' ⇒ 题材退潮（最强题材的量比都这么低，当天什么票都容易走弱）。' +
      '⚠️ 下方股票仍按原规则【照常列出】（供参考、不删不改），但看到本提示建议今天不开仓。' +
      CASH_ALERT_LEAD_MEANING,
    // ★ 当天推导链（逐个体检 / 弃掉 / 顺延的过程）；空串 ⇒ 视图不渲染这一段
    derivation: derivation
  };
}

/** 空仓提示里「能入选的排名第一题材」这句的定义（与推导链配套；判据不变，只把话说清楚） */
const CASH_ALERT_LEAD_MEANING = ' 【能入选的排名第一题材】指的是：按平均竞价量比从高到低逐个体检、' +
  '把不符合入选条件的题材排除（顺延）之后，真正能入选的第一个题材 —— 不是题材排名列表的第一名；' +
  '被规则弃掉的题材买点侧不列成块，所以看不到灰色块，只是顺延到下一个题材。';

/**
 * 空仓提示的【当天推导链】文案（§21：文案在 Logic 层拼好；⛔ 纯文案，不参与任何判定）。
 *
 * 形如：
 *   当天推导过程（按平均竞价量比排名从第 1 名往下逐个体检）：① 第 1 名【电力新能源】平均竞价量比 32.53
 *   （≥ 25 本来达标）⇒ 但数量 5 只落在 4~6 只的「小题材收紧」档，查当天十日涨幅前十没有一只本题材的票
 *   ⇒ 按规则弃掉、顺延下一名；② 第 2 名【AI应用】只有 3 只（不足 4 只）⇒ 不入选、顺延下一名；
 *   ③ 第 3 名【工业4.0】8 只 ⇒ 符合入选条件 ⇒ 它才是「能入选的排名第一题材」⇒ 空仓提示。
 *
 * @param {Array<{rank:number|null, topic:string, count:number|null, avg:number|null, why:string}>} steps
 * @returns {string} 无步骤 ⇒ ''
 */
function _cashAlertDerivation(steps, leadTopic, leadAvgText) {
  if (!Array.isArray(steps) || steps.length === 0) return '';
  const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];
  const parts = steps.map(function(s, i) {
    const no = CIRCLED[i] || ('(' + (i + 1) + ') ');
    const rankText = (s.rank === null || s.rank === undefined) ? '' : ('第 ' + s.rank + ' 名');
    const head = no + ' ' + rankText + '【' + s.topic + '】';
    const cnt = (s.count === null || s.count === undefined) ? null : s.count;
    const a = _num(s.avg);
    const aText = formatAvgVolRatio(s.avg);
    const why = String(s.why || '');
    if (why === 'lead') {
      const tierNote = (cnt === null) ? '' :
        (cnt > TVRB_MID_MAX
          ? ('（> ' + TVRB_MID_MAX + ' 只 ⇒ 取 ' + TVRB_PICK_BIG + ' 只）')
          : ('（4~' + TVRB_MID_MAX + ' 只 ⇒ 取 ' + TVRB_PICK_MID + ' 只）'));
      return head + (cnt === null ? '' : ('数量 ' + cnt + ' 只')) + tierNote +
        ' ⇒ 符合入选条件 ⇒ 它才是【能入选的排名第一题材】（平均竞价量比 ' + aText + ' ＜ ' +
        TVRB_CASH_ALERT_AVG_VR + '）；';
    }
    if (why === 'small') {
      return head + '平均竞价量比 ' + aText +
        (a !== null && a >= TVRB_CASH_ALERT_AVG_VR ? '（≥ ' + TVRB_CASH_ALERT_AVG_VR + ' 本来达标）' : '') +
        ' ⇒ 但数量 ' + (cnt === null ? '—' : cnt) + ' 只落在 ' + TVRB_MIN_COUNT + '~' +
        TVRB_SMALL_TOPIC_MAX + ' 只的「小题材收紧」档，查当天十日涨幅前十没有一只本题材的票 ' +
        '⇒ 按规则【弃掉】、顺延下一名（被弃掉的题材买点侧不列块、看不到灰色块）；';
    }
    if (why === 'count') {
      return head + (cnt === null ? '' : ('数量 ' + cnt + ' 只')) + '（不足 ' + TVRB_MIN_COUNT +
        ' 只）⇒ 不入选、顺延下一名；';
    }
    if (why === 'ebb') {
      return head + '是今天退潮的题材 ⇒ 不参与买点选股、顺延下一名；';
    }
    if (why === 'switchOld') {
      return head + '切换日：它属于二次确认退潮的老周期 ⇒ 不参与常规选股、顺延下一名；';
    }
    if (why === 'switchNew') {
      return head + '切换日：它是新龙所在题材（已由新龙那一行买入）⇒ 常规侧不重复选、顺延下一名；';
    }
    return head + '不符合入选条件 ⇒ 顺延下一名；';
  });
  return '当天推导过程（按平均竞价量比排名从第 1 名往下逐个体检）：' + parts.join('') +
    '⇒ 结论：买点侧「能入选的排名第一题材」=【' + String(leadTopic || '') + '】，平均竞价量比 ' +
    String(leadAvgText || '—') + ' ＜ ' + TVRB_CASH_ALERT_AVG_VR + ' ⇒ 本空仓提示。';
}

/**
 * ══ ★★ [AUTO-PICK-TOP20] / [MID-TOP20 2026-11-14 用户口径] 只选【同题材 20日涨幅前十】里最靠前的 N 只 ══
 *
 * ⚠️ 本函数【只判「在不在前十、名次多少」】，不知道档位；名额由调用方给：
 *   big 档（> 8 只）pickCount=2；mid 档（4~8 只）pickCount=1（[MID-TOP20]，10-21 商业航天 7 只）。
 *
 * 用户原话（逐字，10-30 大消费 17 只那天给的验收基准）：
 *   「10月30弃大消费17只，选2只没错，青岛食品也应该选入，买侧点应该是青岛食品和九阳股份……
 *     因为这两只是核心，当题材大于8数量时，选两只，只选同题材20日涨幅排名前十的最靠前两只……
 *     比如出现3只，就选排名靠前那两只，第三只不选，如果刚好两只，那就选那两只。
 *     如果有竞价涨停的，你就标注下股票标签。之前的那个顺位，就是一字涨停买不进，看下一个龙位，
 *     这个有些不准，因为核心股票基本是那些20日涨幅前排的，在题材中下一个龙位有可能是后排。
 *     所以现在竞价涨停的票也放进去，打上标签就可以，这样更加清晰些。
 *     如果只有一只出现在排名前十的，你在同题材的再找一只补上，同题材靠前的。
 *     如果没有排名前十的，你再考虑常规的。」
 *
 * ⇒ 口径四段（本函数只做第 ① 段：**在不在前十、名次多少**；取几只、怎么补位在 _buildBlock 里）：
 *   ① 池子 = `ebbCtx.topicPool` = 【20日涨幅 · 9:25 竞价口径 · 只主板】的前十
 *      （tvrb-auction-board.js，与「20日涨幅」toggle 的总龙一~五同一把尺子，§6）；
 *      ⛔ 不自己再排一次名次，只认池子给的 `rank20`。
 *   ② 同题材判定走【核心词大类归一】（`_sameTopicLoose` + coreRes）——
 *      块名是大类（「大消费」），池里是行上细分串（九阳股份 = 「家电」）⇒ 严格相等会漏掉它。
 *      ★★ [TOPIC-OWNER 2026-11-15 用户口径] 但【当日名单里已明确归属本题材块】的票，
 *      必须先过 `topicOwner` 这道闸门 —— 见下方「一只票只能属于一个块」的长注释。
 *   ③ 只认 `rank20 ≤ PRESENCE_TOP_N`（前十），按名次升序。
 *   ④ 三态返回（§10：判不出 ≠ 判出「一只都没有」）：
 *      · `no-pool` ⇒ 池子没读到 / 没注入 ⇒ 判不出 ⇒ 退回常规龙位口径 + 说明「未校验」；
 *      · `none`    ⇒ 判出来了：前十【没有】本题材的票 ⇒ 按用户口径退回常规龙位口径；
 *      · `hit`     ⇒ 前十里有 N 只 ⇒ 用它们（N < 名额时由 _buildBlock 从同题材补位）。
 *
 * ⚠️ 为什么候选必须来自【池子】而不是【块成员】：10-30 实测 —— 大消费块的 17 个成员是
 *   `auction_watchlist` 的行，而九阳股份当天【不在】那张名单里（它在 market_metrics 有竞价行、
 *   所以在 20日涨幅榜内，但不在板块成员里）⇒ 只从成员里筛恒为「一只都没有」，
 *   用户要的「青岛食品 + 九阳股份」永远出不来。
 *
 * @param {object} block 题材块（读 `topic`；⛔ 不读 members）
 * @param {Array} topicPool `ebbCtx.topicPool`（20日涨幅前十富化：name/pct/days/code/topic/rank20/rank/isYizi/suspended）
 * @param {(raw:string)=>string} [coreRes] 题材大类归一函数（缺省 ⇒ 只清洗，不归一）
 * @param {number} pickCount 本档名额（big 档 = 2 / mid 档 = 1）
 * @param {Map<string,string>} [topicOwner] ★★ [TOPIC-OWNER 2026-11-15 用户口径]
 *        「股票名 → 它所属的【唯一】题材块名」（由 `buildTopicVolRatioPlan` 从 `rec.topics` 摊平，
 *        即【早盘竞价题材 toggle 的分组结果】，§6 单一真相）。
 *        ⛔ 缺省（老调用方 / 单测）⇒ 整段不生效，退回「大类集合有交集」旧口径（§11 零行为变化）。
 * @returns {{judge:'no-pool'|'none'|'hit', hits:Array<{name:string,code:string,topic:string,
 *            pct:number|null,rank20:number,isYizi:boolean,suspended:boolean,dragonRank:number|null}>,
 *            pickCount:number}}
 */
export function pickBigTopicTop20(block, topicPool, coreRes, pickCount, topicOwner) {
  const rawN = _num(pickCount);
  const want = (rawN === null || rawN < 1) ? 0 : Math.floor(rawN);
  const topic = String((block && block.topic) || '').trim();
  // 名额 / 题材名不可用 ⇒ 判不出（不是「一只都没有」）—— 调用方照旧走常规口径（§11）
  if (!topic || want < 1) return { judge: 'no-pool', hits: [], pickCount: want };
  // ⛔ 没注入池子（老调用方 / 单测）⇒ 判不出；注入空数组同样是判不出（§10 不拿「没数据」当「没有票」）
  if (!Array.isArray(topicPool) || topicPool.length === 0) {
    return { judge: 'no-pool', hits: [], pickCount: want };
  }
  const hits = [];
  // ★★ [MID-TOP20 2026-11-14 实证修正] 「同题材」的权威定义 = **本题材块的成员名单**，⛔ 不是
  //   `stock_topics` 里那串题材字。10-21 实测：块【商业航天】的 7 个成员里有 海洋王，但库里
  //   海洋王的题材串是「LED,军工」（核心词归一后仍是「LED,军工」）⇒ 只按题材串比永远「不是同题材」
  //   ⇒ 用户要的「海洋王 20日涨幅第 9 名」永远出不来。
  //   两条判据取并集：
  //     ① 名字在块成员里 ⇒ 同题材（块怎么分的，它就是怎么归的，§6 不另判）；
  //     ② 不在成员里（例如 10-30 的 九阳股份：只在榜内、不在当日 9:25 名单）⇒ 退回题材串的核心词归一。
  //
  // ★★ [TOPIC-OWNER 2026-11-15 用户报障 · 10-13 新华文轩] 判据 ② 必须再加一道【归属闸门】：
  //   用户原话：「10月13日，新华文轩又进入了大消费题材，怎么回事……你要按照早盘竞价看板题材
  //   toggle 的题材来啊，为什么都解决不了呢？灰色块虽然不买但也不能出现样错误信息啊」
  //
  //   实测（真实库）：10-13 新华文轩 的题材串 = 「人工智能,体育产业,平台经济,文化传媒」。
  //     平台经济 ∈ 大消费 的同义词、文化传媒/人工智能 ∈ AI应用 的同义词
  //     ⇒ `coreRes` 归一成【两个大类】：'AI应用,大消费,体育产业'
  //     ⇒ `_sameTopicLoose(..., '大消费', coreRes)` 因为「大消费」这一段沾边就返回 true
  //     ⇒ 明明【早盘竞价题材 toggle 把新华文轩归到了 AI应用】（19 只 > 大消费 7 只，站队数量多的一边），
  //        它却被 mid 档当成「大消费同题材」选进大消费块 ⇒ 同一只票同时挂在两个块下面（用户截图）。
  //   🔴 本质：`_sameTopicLoose` 是「两个题材【描述】是否同线」的认亲尺子（多段串取交集），
  //      而本题问的是「这只票【归哪个块】」—— 归块是【唯一】的，必须用 toggle 那一套
  //      （`getPrimaryTopicMap` 的「站队到数量多的一边」）。两件事不能共用一把尺子（§6 各司其职）。
  //   ⇒ 当日名单内的票：`topicOwner` 查到 = 别的块 ⇒ ⛔ 直接排除（哪怕大类沾边）；
  //      查不到（块被 <2 只过滤 / 不在当日名单，如 10-30 九阳股份）⇒ 才退回判据 ② 的核心词归一。
  const memberSet = new Set();
  ((block && block.members) || []).forEach(function(m) {
    if (m && m.name) memberSet.add(String(m.name).trim());
  });
  const ownerMap = (topicOwner instanceof Map && topicOwner.size > 0) ? topicOwner : null;
  topicPool.forEach(function(t) {
    if (!t || !t.name) return;
    const r = Number(t.rank20);
    // 名次读不到 / 不在前十 ⇒ 不进候选（⛔ 不拿「没名次」当「第十一名」）
    if (!isFinite(r) || r <= 0 || r > PRESENCE_TOP_N) return;
    const nm = String(t.name).trim();
    if (!memberSet.has(nm)) {
      const owner = ownerMap ? ownerMap.get(nm) : undefined;
      if (owner !== undefined) {
        // 当日名单里已明确归属【别的题材块】⇒ ⛔ 不认亲（这正是用户要的「按早盘竞价题材 toggle 来」）
        if (owner !== topic) return;
      } else if (!_sameTopicLoose(t.topic, topic, coreRes)) {
        return;   // 归属查不到 ⇒ 退回核心词大类归一（既有口径，§11）
      }
    }
    const dr = Number(t.rank);
    hits.push({
      name: nm,
      code: String(t.code || '').trim(),
      topic: String(t.topic || ''),
      pct: _num(t.pct),
      rank20: r,
      isYizi: !!t.isYizi,
      suspended: !!t.suspended,
      // 它是不是"今日早盘竞价名单"里的成员（决定十日涨幅/量比/占比这些列有没有数据，见 _buildBlock）
      inMembers: memberSet.has(nm),
      // 池子里的「今日龙位」是采集层用 rec.dragonMap 算的；本看板买点侧用的是【9:26 名册】
      //   ⇒ 只当参考字段留着，⛔ 不直接当龙标用（龙标一律由 _buildBlock 从 buyDragonMap 取，§6）。
      dragonRank: (t.rank === null || t.rank === undefined || !isFinite(dr)) ? null : dr
    });
  });
  hits.sort(function(a, b) {
    if (a.rank20 !== b.rank20) return a.rank20 - b.rank20;
    return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
  });
  return { judge: hits.length > 0 ? 'hit' : 'none', hits: hits, pickCount: want };
}

/**
 * 题材块 → 本看板的【可买候选序列】（按【龙位升序】：龙一 → 龙二 → …）。
 *
 * 成分（§6：只做「成员 × 龙位名册」的联结与排序，⛔ 不自己判板块）：
 *   · 龙位取自 dragonMap（= rankDragons 的返回）。⭐【只发主板龙标签】的闸门就在
 *     computeDragonRankMap 里：创业板 300/301、科创板 688/689 的 rank 恒为 null ⇒
 *     这里 `rank === null` 直接剔除，与早盘竞价「没有龙标签」的判定完全同源
 *     （⛔ 绝不在这里另写 getBoardKind / startsWith('30') 之类的板块判断 —— 那就是第二份规则）。
 *   · ⛔ 竞价一字的成员【保留】在序列里（由调用方跳过并顺延）——
 *     用户口径是「龙一竞价涨停的，看龙二」，所以它必须占在序列里才能被识别为「被跳过的那一档」。
 *   · 排序：龙位升序；同龙位（理论上不会出现）按股票名，保证结果可复现、不随机。
 *
 * ⚠️ 同时带上 `aucShare`（竞价占比）：它是【选票无关】的展示 / 判定输入 ——
 *    decision-rules#_markHold（跑在 _decorateAucBadge 之前）要靠它判【先卖后买】，
 *    所以必须在进 finishBuyBlock 之前就挂在 pick 上（与决策看板 _buyCandidates 同一做法，§6）。
 *
 * @param {object} block 题材块（含 members；members 里有 name / isYizi / pct / aucPct / aucVolRatio / aucShare）
 * @param {Map} dragonMap 龙位名册（rankDragons / rankDragonsWithPctMap 的返回）
 * @param {Map<string,{pct:number|null}>} [pctMap] ★ [TVRB-926] 【9:26 口径】的区间涨幅
 *        （readAuctionLegRangeMap 的返回）—— 有它时，行上的十日涨幅取它（与龙位同源），
 *        ⛔ 缺这只票 ⇒ 退回成员自带的 pct（§10 不补 0，理由见 decision-rules#rankDragonsWithPctMap）。
 * @returns {Array<{name:string, isYizi:boolean, pct:number|null, aucPct:number|null,
 *                  aucVolRatio:number|null, aucShare:number|null, rank:number}>}
 */
export function _dragonCandidates(block, dragonMap, pctMap) {
  const dm = dragonMap || new Map();
  const out = [];
  ((block && block.members) || []).forEach(function(m) {
    if (!m || !m.name) return;
    const d = dm.get(m.name);
    const rank = (d && d.rank) ? d.rank : null;
    if (rank === null) return;   // 无龙位（创业板 / 科创板）⇒ 不参与本看板选股（与决策看板同口径）
    // ★ [TVRB-926 2026-10-14] 十日涨幅 = 【9:26 口径】那份（与上面算龙位用的是同一份，§6）：
    //   ⛔ 绝不让「龙一」的标签配着收盘口径的数值 —— 那是最难查的一种内部不一致。
    const p926 = pctMap ? readRangePct(pctMap, m.name) : null;
    out.push({
      name: m.name,
      isYizi: !!m.isYizi,
      pct: (p926 === null) ? _num(m.pct) : p926,
      aucPct: _num(m.aucPct),
      aucVolRatio: _num(m.aucVolRatio),
      aucShare: _num(m.aucShare),
      // 股票代码：原样透传（§6 不另查一份）。用途 = 分笔抓取的目标代码
      //   （logic/tick/tick-minute.js#decorateTickRow 优先读行上的 code）。
      code: String(m.code || '').trim(),
      rank: rank
    });
  });
  out.sort(function(a, b) {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
  });
  return out;
}

/**
 * ★★ [RULE-4D 2026-11-29 用户口径] 第四·d：大题材第二只票的【十日涨幅主板前十】名次。
 *
 * 用户原话：「大题材的第 2 只票……再收紧下规则，龙二如果没有进 10 日涨幅前 10 就灰掉，
 *   也就是不能买」「判不出，算灰的，但要有提醒」「不延顺，只留龙一」。
 *
 * 三态（§10 判不出 ≠ 判出「没进」）：
 *   · `pass`    ⇒ 名次 ≤ PRESENCE_TOP_N（含第 10 名）⇒ 正常；
 *   · `out`     ⇒ 名次 > 10 ⇒ 灰掉不买；
 *   · `unknown` ⇒ 名次表里查不到 / 名次为空 ⇒ 判不出 ⇒ **同样灰掉**，但文案必须写提醒。
 *
 * ⛔ 名次表必须由调用方注入【9:26 竞价口径】（`_range10RankMapOf(_withAuctionLegPct(...))`）——
 *   本函数不另排一次名次（§6 同一把尺子）。
 *
 * @param {string} name 第二只票
 * @param {Map<string,{rank:number|null,pct:number|null}>|null} rankMap 十日涨幅主板名次表
 * @returns {{name:string, rank:number|null, judge:'pass'|'out'|'unknown'}}
 */
function _judgeBigSecondR10(name, rankMap) {
  const nm = String(name || '').trim();
  if (!nm) return { name: '', rank: null, judge: 'unknown' };
  const hit = (rankMap instanceof Map) ? rankMap.get(nm) : null;
  const raw = hit ? Number(hit.rank) : NaN;
  const rank = (isFinite(raw) && raw > 0) ? raw : null;
  if (rank === null) return { name: nm, rank: null, judge: 'unknown' };
  return { name: nm, rank: rank, judge: (rank > PRESENCE_TOP_N) ? 'out' : 'pass' };
}

/**
 * 构造一个入选题材的块 —— ★形状与 decision-rules#_buildTopicBuyBlock【完全一致】★。
 *
 * ⛔ 为什么必须同形状（这是本文件最容易踩的坑）：块要交给 decision-rules#finishBuyBlock
 *    做标签收口，而收口里的每一步都在读固定字段（block.block.topic / block.block.members /
 *    picks[].name / picks[].dragonRank / picks[].aucShare …）。少一个字段就是【静默】少一枚标签
 *    （不报错、不显示，最难查的那种）。
 *
 * 选股（用户口径「按龙一龙二……，龙一竞价涨停的看龙二……」）：
 *   ① 候选序列 = _dragonCandidates(block, dragonMap, pctMap) —— 已剔除无龙位票（创业板 / 科创板）、
 *      已按【龙位升序】排好（龙一 → 龙二 → …）；
 *      ★★ [AUTO-PICK-TOP20 2026-11-14] + [MID-TOP20] **big 档（> 8 只）与 mid 档（4~8 只）另走一条**：
 *      候选改「同题材 20日涨幅前十（按名次升序）→ 同题材其余成员（按龙位升序）」，
 *      见下面 `topicTop20` 那一段；
 *   ② 从高到低依次取票，直到【名额】用满（本档只数 1 或 2 个名额）；
 *   ③ 【竞价涨停（竞价一字）】⇒ **照常选进、占一档、只打标签**（★ [YIZI-NO-SHIFT 2026-11-20]
 *      全部通道统一，⛔ 「跳过后顺延下一龙位」的旧口径已废除 —— 理由：这类票盘中常会下杀后回封，
 *      跳过就可能错过大票）；
 *      【连续停牌】买不进 ⇒ 跳过、**占掉一个名额**（不补位，题材跟着少取）。
 *      ⛔ 与决策看板的「占名次不递补」不同：本看板停牌是名额作废（一字已不再顺延）。
 *
 * ⛔ 本看板【没有仓位口径】：picks 的 position 一律留空（用户第二轮点名的标签里没有重仓 / 轻仓，
 *    而本看板按龙位取票、本来就没有「前 N 只重仓」这回事 —— ⛔ 不凭空造一条仓位规则）。
 *    昨天真买过的票仍会被 finishBuyBlock 内部的 _markPrevBought 改写成【持有】（那是决策看板的口径）。
 *
 * ★ [TVRB-926 2026-10-14 用户口径] `dragonMap` / `pctMap` 都是【9:26 口径】那一套
 *   （rankDragonsWithPctMap + readAuctionLegRangeMap 的产物，由组合式注入）：
 *   用户要的是「早上 9:26 那一刻选中的股票，任何时候翻回来都是同一批」——
 *   收盘后 T 腿换腿会把组内十日涨幅重排、进而换掉龙一，必须用竞价腿那一份才稳定。
 *
 * ★★ [SMALL-TOPIC 2026-10-24 用户口径] `opt.order` / `opt.smallTopic` —— 小题材收紧专用：
 *   · `order`      = 指定【候选序列】（只含「当天十日涨幅前十」里的同题材票，顺序 = 龙位升序）。
 *                    给了就用它，⛔ 不再走 `_dragonCandidates` 的全量龙位序列。只用于
 *                    【排名第一 + 数量 4~6 只】那一段（见 TVRB_SMALL_TOPIC_MAX）；
 *                    ⚠️ 序列里的元素仍是 `_dragonCandidates` 的产物（同一形状、同一字段），
 *                    一字/停牌的处理走下面【全通道统一】那一套（一字照选、停牌作废）。
 *   · `smallTopic` = 说明文案标记：本块走的是收紧口径（`reason` 里讲清「只在十日涨幅前十的同题材票里
 *                    取组内最强的那一只」），⛔ 不传 ⇒ 文案与加规则之前逐字相同（§11 零行为变化）。
 *   · `baseText`   = 十日涨幅池的口径时间文案（'9:26 竞价口径' / '收盘口径（…未读到）'），只进文案。
 *
 * ★★ [AUTO-PICK-TOP20 2026-11-14 用户口径] `opt.topicPool` / `opt.coreRes` / `opt.top20Text`
 *   —— **big 档（> 8 只）与 mid 档（4~8 只）** 共用（[MID-TOP20] 2026-11-14 扩档）：
 *   · 给了 `topicPool`（数组，哪怕是空数组）⇒ 该档改走「只选【同题材 20日涨幅前十】里最靠前的 N 只」
 *     （big N=2 / mid N=1），**竞价一字不再跳过、改为照选 + 打标签**（见 pickBigTopicTop20 的注释与循环里那一段）；
 *   · ⛔ 没给（`undefined`，老调用方 / 单测）⇒ 逐字退回「龙位顺延」旧口径（§11 零行为变化）；
 *   · `top20Text` = 20日涨幅榜的口径文案，只进说明文字（§10：不拿默认值冒充「竞价口径」）。
 *
 * @param {object} block   题材块（含 rank / topic / count / yiziCount / members）
 * @param {Map} dragonMap  龙位名册（rankDragons / rankDragonsWithPctMap 的返回）
 * @param {object} tier    resolveTvrbTier 的返回
 * @param {Map} [pctMap]   ★ [TVRB-926] 9:26 口径区间涨幅（行上十日涨幅取它；缺 ⇒ 退回成员自带值）
 * @param {Set} [skipBuyNames] 连续停牌第 2 天及以上的票（买不进 ⇒ 占档不补位）
 * @param {object} [opt]   {order, smallTopic, baseText}（SMALL-TOPIC）+ {topicPool, coreRes, top20Text, topicOwner}（AUTO-PICK-TOP20）
 * @returns {object} 决策看板形状的买点块（+ 本看板自己的几个平铺别名，见返回值末尾）
 */
/** 三项客观数据的「全缺」常量（每次返回新对象，⛔ 不共享可变引用） */
function _noOffListFacts() {
  return { aucPct: null, aucVolRatio: null, aucShare: null };
}

/**
 * ★★ [OFFLIST-REAL-DATA 2026-11-30 用户口径「根因2一起改，彻底改掉，没有隐患，我只要正确数据」]
 *
 * 读一只【不在当日 9:25 名单】的 20日涨幅前十候选的**当天竞价事实**（竞价涨幅 / 竞价量比 / 竞价占比）。
 *
 * ── 为什么必须读，而不是像旧实现那样写死 null ─────────────────────────────────────
 *   旧实现把两件事混成一件：「量比 / 占比 / 竞价涨幅都没有成员行 ⇒ null」。真实区别是：
 *     · 「名册属性」= 龙位、十日涨幅〔9:26 口径〕—— 只有当日名单成员才有，**确实没有**；
 *     · 「当天竞价事实」= 竞价涨幅 / 竞价量比 / 竞价占比 —— 来自 `market_metrics(scope='auction')`，
 *       它覆盖【整个竞价池】，不在名单 ≠ 没参与竞价。
 *   07-23 实证：星网锐捷不在当日名单（60 只里没有它），但 metrics 当天有
 *   竞价量 394 / 昨量 21882 / 量比 4.65 / 竞价涨幅 +1.94%，早盘竞价看板的补位行也照样显示这些数。
 *   ⇒ 买点侧写「缺当日竞价量 / 缺昨日成交量」= 把有数据说成没抓到（§10 反向违反），
 *     且与卖点侧 `decision-collect#_mkRow` 的 `getAuctionShare(date, nm)` **不同源**（违反铁律 4：
 *     买点说缺数据、卖点同一个函数给出 1.8% —— 用户两边都看，只会更困惑）。
 *
 * ── 形态与成员行一致（§6 同一份数据、同一种形状）──────────────────────────────────
 *   成员行走 `_dragonCandidates`：`aucPct/aucVolRatio/aucShare = _num(...)` 后的**数值**。
 *   这里同样用 `_num` / `getAuctionShare`（后者本身返回数值或 null），⛔ 不返回原始字符串。
 *
 * ── §10 红线 ─────────────────────────────────────────────────────────────────────
 *   缺行 / 空串 / 非数字 ⇒ null（⛔ 绝不 0）；读抛异常 ⇒ 三项全 null 且不外抛（渲染层不受影响）。
 *   `date` 缺省（老调用方 / 单测）⇒ 三项全 null，与旧实现逐字一致（§11 零行为变化）。
 *
 * @param {string} date 展示日 YYYY-MM-DD
 * @param {string} stockName
 * @returns {{aucPct:number|null, aucVolRatio:number|null, aucShare:number|null}}
 */
function _readOffListFacts(date, stockName) {
  const d = String(date || '').trim();
  const nm = String(stockName || '').trim();
  if (!d || !nm) return _noOffListFacts();
  try {
    return {
      aucPct: _num(getStockHistoryValue(d, nm, 'aucPctChg')),
      aucVolRatio: _num(getStockHistoryValue(d, nm, 'aucVolRatio')),
      aucShare: getAuctionShare(d, nm)
    };
  } catch (e) {
    return _noOffListFacts();
  }
}

export function _buildBlock(block, dragonMap, tier, pctMap, skipBuyNames, opt) {
  const o = opt || {};
  const avg = avgVolRatioOf(block);
  // ★★ [AUTO-PICK-TOP20 2026-11-14] + [MID-TOP20 2026-11-14] 「同题材 20日涨幅前十优先」这条口径
  //   适用于【big 档（> 8 只，取 2 只）】和【mid 档（4~8 只，取 1 只）】两档：
  //   · big：只选前十（竞价口径·只主板）里名次最靠前的 2 只；
  //   · mid：用户原话（10-21 商业航天 7 只）「题材总数量7按理来说选一只最强的，那就是海洋王，
  //     海洋王20日涨幅竞价口径刚好排名第十，前十有它的出现，**这个才是核心**」⇒ 只在前十里
  //     取名次最靠前的 1 只（⛔ 不再是「龙一竞价一字就顺延龙二龙三」）。
  //   ⛔ `< 4`（none 档）根本不入选，走不到这里；
  //   ⛔ 也不与 SMALL-TOPIC 的 `opt.order` 抢通道（那个只用于「排名第一 + 4~6 只」，两个条件天然互斥，
  //      这里再挡一次：`order` 有值 ⇒ 本段整段不跑，SMALL-TOPIC 的十日涨幅口径优先）。
  //   ⚠️ 启用的判据是【`o.topicPool` 是不是数组】—— 老调用方 / 单测根本不传这个键 ⇒ 整段不跑、
  //      一条说明都不加（§11 零行为变化，与 SMALL-TOPIC 的 `r10PoolGiven` 同一套写法）；
  //      传了【空数组】才算「读到了但没有数据」⇒ 由 pickBigTopicTop20 回 'no-pool' 并如实写「未校验」。
  const tierIsBig = tier.tier === 'big';
  const tierIsMid = tier.tier === 'mid';
  const topicTop20 = ((tierIsBig || tierIsMid) && Array.isArray(o.topicPool) &&
      !(Array.isArray(o.order) && o.order.length > 0))
    ? pickBigTopicTop20(block, o.topicPool, o.coreRes, tier.pickCount, o.topicOwner)
    : null;
  const useTop20 = !!(topicTop20 && topicTop20.judge === 'hit');
  const dragonCands = (Array.isArray(o.order) && o.order.length > 0)
    ? o.order
    : _dragonCandidates(block, dragonMap, pctMap);
  // ── 候选序列 ────────────────────────────────────────────────────────────────
  // 常规 = 龙位升序（_dragonCandidates）；big 档命中前十 ⇒ 【前十先排（按 20日涨幅名次升序）】，
  // 其后接【同题材其余成员（仍按龙位升序）】—— 这一截正是用户说的
  // 「如果只有一只出现在排名前十的，你在同题材的再找一只补上，同题材靠前的」。
  let cands = dragonCands;
  if (useTop20) {
    const byName = new Map();
    dragonCands.forEach(function(c) { if (c && c.name) byName.set(String(c.name).trim(), c); });
    const hitNames = new Set();
    const head = topicTop20.hits.map(function(h) {
      hitNames.add(h.name);
      const dm = byName.get(h.name) || null;
      if (dm) {
        // 是今日题材成员 ⇒ 客观数据（量比 / 占比 / code / 一字）全用它，只补上 20日涨幅名次
        return {
          name: dm.name, isYizi: dm.isYizi, pct: dm.pct,
          aucPct: dm.aucPct, aucVolRatio: dm.aucVolRatio, aucShare: dm.aucShare,
          code: dm.code, rank: dm.rank,
          rank20: h.rank20, poolPct: h.pct, inMembers: true
        };
      }
      // ⛔ 不在今日题材成员里（不在 9:25 名单，10-30 的九阳股份就是这种）：
      //   · 十日涨幅【只从 9:26 口径那份读】，读不到 ⇒ null（⛔ 绝不拿 20日涨幅去冒充十日涨幅）；
      //   · 龙位同理留空（买点侧名册里没有它）⇒ 行上不显示龙标，改用 20日涨幅名次徽标标识；
      //   · ★★ [OFFLIST-REAL-DATA 2026-11-30] 量比 / 占比 / 竞价涨幅【改为照实读】——
      //     它们不是「名册属性」而是「当天竞价事实」，`market_metrics(scope='auction')` 覆盖整个
      //     竞价池（不在名单 ≠ 没参与竞价）。⛔ 旧实现无条件写 null，等于把「有数据」说成「没抓到」
      //     （§10 反向违反），并导致买点侧与看板 / 卖点侧同一天同一票给出相反说法（铁律 4）。
      //     `o.date` 缺省（老调用方 / 单测）⇒ 三项仍为 null，逐字零行为变化（§11）。
      const _offFacts = _readOffListFacts(o.date, h.name);
      return {
        name: h.name, isYizi: h.isYizi, pct: readRangePct(pctMap, h.name),
        aucPct: _offFacts.aucPct, aucVolRatio: _offFacts.aucVolRatio, aucShare: _offFacts.aucShare,
        code: h.code, rank: null,
        rank20: h.rank20, poolPct: h.pct, inMembers: false,
        suspended: h.suspended
      };
    });
    const tail = dragonCands.filter(function(c) { return c && !hitNames.has(String(c.name).trim()); });
    cands = head.concat(tail);
  }
  const picked = [];
  const skipped = [];
  const skippedSuspend = [];
  // ★★ [SUSPEND-OCCUPY 2026-10-15 用户口径] 「档位」计数（= 已经用掉几只的名额）。
  //
  // 用户原话（逐字，2026-10-15）：
  //   「比如龙一停牌占位，龙二是一字，那就顺位取龙三，只取一只，如果龙一没停牌，也不是一字，
  //     买龙一或者顺位下一只，买两只，相当于有龙一可以买两只，如果龙一是一字，那就可以买龙二和龙三，
  //     因为龙一比较强。停牌看不出来，舍掉龙一，只买一只靠前的」
  //   ⚠️ 其中「龙一是一字 ⇒ 买龙二和龙三」这一段【已于 2026-11-20 废除】
  //      （[YIZI-NO-SHIFT]：一字照选 + 打标签，见下面 isYizi 分支的长注释）。
  //
  // ⇒ 两种「买不进」的语义【不同】，必须分开算：
  //   · 【竞价一字】⇒ **照常选进、占一档、只打标签**（⛔ 不再「不占档位顺延下一龙位」）。
  //     理由（2026-11-20 用户原话）：竞价涨停的票盘中常会下杀后回封，跳过就可能错过好票。
  //   · 【连续停牌】买不进 ⇒ **占档位**（不补位）：龙一停牌 ⇒ 该档作废 ⇒ 只剩 1 个名额。
  //     理由：停牌票连竞价都没有，占着龙位也买不到，名额跟着作废才符合「实际能买到的票」。
  //     实测（2026-10-14 AI应用，13 只 ⇒ 取 2 只）：龙一 新华传媒【连续停牌】占掉 1 档
  //     ⇒ 只选龙二 慈文传媒 1 只（用户口径：「AI应用题材当天只选一只更加合理」）。
  let slotsUsed = 0;
  for (let i = 0; i < cands.length && slotsUsed < tier.pickCount; i++) {
    const c = cands[i];
    // ★★ [DEV-RULE 2026-11-25 口径整体替换] 这里原来有一段「候选票十日涨幅 > 97% ⇒ 本块只展示这一只、
    //   停止选股」的分支（[ABNORMAL-10D] / [FULL-MARKET]）。**已删除**：
    //   · 用户 2026-11-25 换了口径（官方偏离值），并明确「只灰这一行，不灰整个题材块」；
    //   · 本层（题材块）手里只有十日涨幅、拿不到官方偏离值（那要逐日腿 + 指数腿）⇒ 在这里判必然是另一把尺子；
    //   · 现在改由规则层收口后的【第三十六条】统一处理：买点票里档位 ∈ {near, severe} 的**那一行**灰化 +
    //     标签【逼近红线不买】+ 不计入「选出 N 只」，⛔ 不再影响同块其它票（见 tvrb-plan#_applyDeviationNearRule）。
    //   §11：只删「停止选股」这个副作用，票本身照常参与选股 → 由后置通道改标签，用户仍然看得见它。
    if (c.isYizi) {
      // ═══════════════════════════════════════════════════════════════════════════════════
      // ★★ [YIZI-NO-SHIFT 2026-11-20 用户口径 · 全通道统一] 竞价一字涨停 ⇒ **照常选进、只打标签**。
      // ⛔ 「龙一涨停看龙二、龙二涨停看龙三……」这条【顺延口径已废除】。
      //
      // 用户原话（2026-11-20，逐字）：
      //   「现在新规是不跳过竞价一字涨停了吗，不用顺延这个规则了……现在改成可以选竞价涨停一字的，
      //    因为这些竞价涨停的票很有可能，盘中下杀后回封（涨停），如果跳过可能就错过好票了，
      //    所以打上那个标签竞价一字涨停，等下杀买。」
      //   「再说一次，不用这个规则了：龙位 龙一盛剑科技 竞价涨停（买不进）⇒ 已顺延到下一个龙位……，
      //    这个口径现在发现不是很好。」
      //
      // 🔴 事故现场（11-20 早，就是这段话的来源）：小题材收紧档（6 只、排名第一 ⇒ 只在
      //   当天的十日涨幅前十的同题材票里取「组内最强」那只）里，龙一 盛剑科技 竞价一字涨停
      //   ⇒ 旧口径把它跳过 ⇒ 顺延到 兴欣新材。用户判定的正确答案是【盛剑科技】。
      //
      // 历史演进（⛔ 别只看最后一条就改回去，每一条都是用户当场拍板）：
      //   · 2026-10-15「龙一是一字，那就可以买龙二和龙三」⇒ 旧顺延口径（现已废除）；
      //   · 2026-11-14 [AUTO-PICK-TOP20] / [MID-TOP20] big 档与 mid 档命中「同题材 20日涨幅前十」
      //     ⇒ 先在这两档改成「照选 + 打标签」（用户：「下一个龙位有可能是后排」）；
      //   · 2026-11-16 [R10-YIZI-REPEAL] 十日候补（第二十九条）同样改成照选；
      //   · 2026-11-17 [TOPIC-INNER-SELECT] 第二题材内选票加 `yiziKeep` 开关再补一路；
      //   · 2026-11-20 [YIZI-NO-SHIFT]（本条）**收口成一条通则**：不管是哪条通道、有没有走 TOP20
      //     口径、是不是小题材收紧 —— 一字一律照选 + 占一档 + 挂统一标签。
      //     ⇒ `opt.yiziKeep` 随之作废（参数保留但已无意义，见 tvrb-plan.js 传参处的退役说明）。
      //
      // ⚠️ 它【照常占一档】：它本来就是被选中的那一只，不再「让位给下一个龙位」（§11 会改变选股结论）。
      // ⚠️ 标签唯一来源仍是 `auction-yizi-tag.js#annotateAuctionYizi`（plan 层统一后处理，§6）——
      //    ⛔ 不要在这里自己写标签字面量。
      // ⚠️ 【连续停牌】不受本条影响：停牌是「连竞价都没有」，仍按买不进占档不补位（见下一条分支）。
      // ═══════════════════════════════════════════════════════════════════════════════════
      picked.push(c);
      slotsUsed++;
      continue;
    }
    // ★★ [SUSPEND-NOBUY 2026-10-14 用户口径] 连续停牌（第 2 天及以上）⇒ 买不进 ⇒ 占档位、不补位。
    //   用户原话：「停牌的股票根本不能买，也买不进……停牌首日可选入（已实现），
    //   次日还是停牌（没有竞价涨幅，竞价量，昨日成交量等），就不要选进去了……
    //   相当于一字买不进」（[SUSPEND-OCCUPY 2026-10-15] 名额语义已按用户口径区分，见上）。
    //   ⛔ 这里只【跳过 + 占一档】，不改 tier（题材只数照旧按全部成员算，用户：「当天有 14 只，选 2 只」）。
    //   ★ [AUTO-PICK-TOP20 2026-11-14] 来自 20日涨幅榜、**没有成员行**的候选（`inMembers === false`）没有
    //     `skipBuyNames` 那条记录 ⇒ 用采集层富化的 `suspended` 判：当日停牌同样买不进 ⇒ 占档不补位（§10
    //     判不出时它是 false ⇒ 照常选，⛔ 不把「没数据」当停牌）。
    if (skipBuyNames && skipBuyNames.has(c.name)) { skippedSuspend.push(c); slotsUsed++; continue; }
    if (c.inMembers === false && c.suspended === true) { skippedSuspend.push(c); slotsUsed++; continue; }
    picked.push(c);
    slotsUsed++;
  }

  const picks = picked.map(function(c, i) {
    const p = {
      seq: i + 1,
      name: c.name,
      dragonLabel: c.rank ? getDragonLabel(c.rank) : '',
      dragonRank: c.rank,
      pct: c.pct,
      // 股票代码（分笔抓取目标用；与决策看板卖点行的 code 同一含义，§6 只透传）
      code: c.code || '',
      // 十日涨幅文案：与决策看板同一份格式化函数（§6），模板零计算（§21）
      pctText: formatRangePct(c.pct),
      // ★★ [OFFLIST-REAL-DATA 2026-11-30 用户口径「根因2一起改，彻底改掉，我只要正确数据」]
      //   竞价事实三项必须【同时】透到行上，⛔ 不能只透 aucShare：
      //     · 成员行走 _decorateAucBadge 回 block.members 反查，透不透都拿得到；
      //     · off-list 行（同题材 20日涨幅前十、当天不在 9:25 名单）**不在 members 里** ⇒
      //       反查必然落空 ⇒ 如果这里不透，明明读到的真数据也会在装饰阶段被抹成 null
      //       （§10 反向违反：把「有数据」说成「没抓到」）。
      //   ⛔ 缺值统一为 null（不是 undefined）：模板 / 单测 / §10 判据一律按 null 认「没抓到」。
      // ⚠️ aucShare 还必须【预置】：decision-rules#_markHold 跑在 _decorateAucBadge 之前，
      //   它要靠 p.aucShare 判「先卖后买档」（与决策看板 _buyCandidates → _toPick 同一口径，§6）。
      aucPct: (c.aucPct === undefined) ? null : c.aucPct,
      aucVolRatio: (c.aucVolRatio === undefined) ? null : c.aucVolRatio,
      aucShare: (c.aucShare === undefined) ? null : c.aucShare,
      // ⛔ 见函数头：本看板无仓位口径，留空；昨天买过的会被 _markPrevBought 改写为【持有】
      position: ''
    };
    // ★★ [AUTO-PICK-TOP20 2026-11-14 用户口径] big 档：把「20日涨幅主板第 N 名（值）」挂进行上 ——
    //   用户要「更加清晰些」，能一眼看出这几只凭什么被选（就是 20日涨幅前排那两只）。
    //   ⛔ 它【不是】十日涨幅：别塞进 pctText（那只认 9:26 口径的十日涨幅，口径混用 = 最难查的一类错）。
    if (useTop20) {
      p.rank20 = c.rank20;
      // ★ [OFFLIST-REAL-DATA 2026-11-30] 这只票【当天在不在 9:25 名单】—— 行上靠它区分
      //   「名册属性缺失（正常，off-list 本来就没有龙位 / 十日涨幅）」与「竞价事实缺失（异常）」。
      //   ⛔ 纯标记，不参与任何选票 / 仓位 / 买卖时机判定。缺省（成员 / o.order 通道）⇒ true。
      p.inMembers = (c.inMembers !== false);
      p.range20Pct = (c.poolPct === null || c.poolPct === undefined) ? null : c.poolPct;
      p.range20Label = c.rank20
        ? ('20日涨幅第 ' + c.rank20 + ' 名' + (p.range20Pct === null ? '' : ' ' + formatRangePct(p.range20Pct)))
        : '';
      // ★ 竞价一字那只（10-30 青岛食品）：挂「等下杀买」的专属文案 —— 由 annotateAuctionYizi 读 p.waitBuyTag。
      if (c.isYizi) p.waitBuyTag = AUCTION_YIZI_WAIT_TAG;
    }
    return p;
  });

  // ★★ [RULE-4D 2026-11-29 用户口径] 第四·d：大题材第二只票必须进【十日涨幅主板前十】。
  //   · 只在 bigOpt 注入 `r10Rank926` 时才生效（老调用方 / 单测不注入 ⇒ 零行为变化，§11）；
  //   · 判出 `out` / 判不出 `unknown` ⇒ 只灰这一行（标签在 finishBuyBlock 之后由
  //     `_applyBigSecondR10NoBuy` 覆盖），⛔ 不延顺、不补位，本题材实际只买第一只；
  //   · 第一只（picks[0]）不受任何影响。
  const r10GateMap = (o.r10Rank926 instanceof Map) ? o.r10Rank926 : null;
  const r10GateText = String(o.r10TopText || '9:26 竞价口径').trim();
  let bigSecondGate = null;
  if (tierIsBig && r10GateMap && picks.length >= 2) {
    const gate = _judgeBigSecondR10(picks[1].name, r10GateMap);
    if (gate.judge !== 'pass') {
      bigSecondGate = { name: gate.name, rank: gate.rank, judge: gate.judge, text: r10GateText };
      picks[1].bigSecondR10NoBuy = bigSecondGate;
    }
  }
  const bigSecondNoBuyNames = bigSecondGate ? [bigSecondGate.name] : [];

  const skippedNames = skipped.map(function(c) {
    return (c.rank ? getDragonLabel(c.rank) : '') + c.name;
  });
  // ★ [SUSPEND-NOBUY 2026-10-14] 被【连续停牌】跳过的那几只（与一字分开列，文案不同、理由不同）
  const skippedSuspendNames = skippedSuspend.map(function(c) {
    return (c.rank ? getDragonLabel(c.rank) : '') + c.name;
  });

  // ★★ [SMALL-TOPIC 2026-10-24 用户口径] 收紧档的 reason 必须换口径说明：
  //   用户原话「如果排名第一的题材数量4-6只，要看10日涨幅，看有没有同题材票进入前10，
  //   如果有就选最靠前那一只」⇒ 这一档【不是】按龙一 → 龙二 顺序取票，而是按【当天十日涨幅名次】取。
  //   ⛔ 文案与判定同处一处（§6）：改取票口径时这两句必须一起改。
  // ★★ [AUTO-PICK-TOP20 2026-11-14 用户口径] big 档（> 8 只）的取票口径说明 ——
  //   用户原话：「当题材大于8数量时，选两只，只选同题材20日涨幅排名前十的最靠前两只……
  //   之前的那个顺位，就是一字涨停买不进，看下一个龙位，这个有些不准……所以现在竞价涨停的票
  //   也放进去，打上标签就可以，这样更加清晰些。」
  // ★★ [MID-TOP20 2026-11-14 用户口径] mid 档（4~8 只）同一套口径、只是名额 1 只 —— 用户原话
  //   （10-21 商业航天 7 只）：「题材总数量7按理来说选一只最强的，那就是海洋王，海洋王20日涨幅
  //   竞价口径刚好排名第十，前十有它的出现，这个才是核心，但是竞价涨停，没办法，你打上那个涨停标签」。
  //   ⛔ 文案与判定同处一处（§6）：改取票口径时这几句必须一起改。
  const top20Text = String(o.top20Text || '指数口径未知').trim();
  const top20Expr = '【同题材的 20日涨幅〔' + top20Text + '〕前十】';
  // 档位文案（⛔ 不要把 mid 说成「大题材」：7 只不是大题材，用户会当成错）
  const top20Label = tierIsMid ? '中档 20日涨幅口径' : '大题材口径';
  const top20ScopeLead = tierIsMid
    ? ('本题材数量落在【' + TVRB_MIN_COUNT + '~' + TVRB_MID_MAX + ' 只】的中档 ⇒ 按最强的一只买：只选')
    : ('本题材数量 > ' + TVRB_MID_MAX + ' 只 ⇒ 只选');
  // 命中前十的那几只（按名次升序）→ 「第 1 名 九阳股份 +135.78%；…」一行文案（判定可追溯）
  const top20TraceText = (useTop20 ? topicTop20.hits : []).slice(0, 6).map(function(h) {
    return '第 ' + h.rank20 + ' 名 ' + h.name +
      (h.pct === null ? '' : ' ' + formatRangePct(h.pct));
  }).join('；');
  const top20YiziNames = picked.filter(function(c) { return useTop20 && c.isYizi; })
    .map(function(c) { return c.name; });
  // ★★ [YIZI-NO-SHIFT 2026-11-20 用户口径] 一字票的统一说法 —— **唯一来源**（reason / notes / 手册同款）。
  //   ⛔ 各分支不许再各写一句「竞价一字顺延」/「不再顺延」（同一条口径两种说法 = 本类事故的第一成因）。
  const YIZI_KEEP_TEXT_SENTENCE =
    '竞价一字涨停的票【照常选进、只打标签】「' + AUCTION_YIZI_WAIT_TAG + '」（⛔ 不再顺延下一个龙位：' +
    '盘中它常会下杀后回封，跳过就可能错过大票）；';
  // ★★ [CASE-1123-HAILI 2026-11-26 用户报障] 第二十九条（题材量比不达标 ⇒ 题材内选票）通道：
  //   本块实际按 `o.order`（= 本题材内十日涨幅〔9:26 竞价口径〕排序，再过「首次/二次在列」闸门）
  //   取票，⛔ 不是「龙一 → 龙二」；照抄龙位口径会与判定相反 —— 11-23 半导体选「海立股份」
  //   就是这么被误读成「龙位第 3 名被选、第 1/2 名被跳过」（用户原话：「是不是口径没对上啊，非常乱」）。
  //   `o.smallTopic` 是「排名第一 + 4~6 只」的另一条收紧档，文案已单列，⛔ 不要重复命中。
  const useSecondTopicInner = !!(o.secondTopic && Array.isArray(o.order) && o.order.length > 0) && !o.smallTopic;
  let reason = o.smallTopic
    ? ('按【平均竞价量比 ' + formatAvgVolRatio(avg) + '】排第 ' + block.rank +
       '，股票数量 ' + tier.count + ' 只（' + tier.rangeText + '）⇒ 取 ' + tier.pickCount +
       ' 只；★ 本题材数量落在【' + TVRB_MIN_COUNT + '~' + TVRB_SMALL_TOPIC_MAX +
       ' 只】且是排名第一 ⇒ 收紧：只在【当天十日涨幅〔' + (o.baseText || '9:26 竞价口径') +
       '〕前十】的同题材票里取【组内最强（龙位最前）】的那一只（数量少的题材次日顶多活一只，' +
       '只买最强的）；' + YIZI_KEEP_TEXT_SENTENCE + '连续停牌作废。')
    : (useSecondTopicInner
      ? ('按【平均竞价量比 ' + formatAvgVolRatio(avg) + '】排第 ' + block.rank +
         '，股票数量 ' + tier.count + ' 只（' + tier.rangeText + '）⇒ 取 ' + tier.pickCount +
         ' 只；★【第二十九条 · 题材量比不达标 ⇒ 题材内选票】本题材【不作废】，改在' +
         '【本题材内十日涨幅〔' + (o.baseText || '9:26 竞价口径') + '〕前十】里按【首次在列 > 二次在列】选票' +
         '（⛔ 不按龙位取票，龙位只作对照）：' + YIZI_KEEP_TEXT_SENTENCE + '连续停牌作废。')
      : (useTop20
        ? ('按【平均竞价量比 ' + formatAvgVolRatio(avg) + '】排第 ' + block.rank +
           '，股票数量 ' + tier.count + ' 只（' + tier.rangeText + '）⇒ 取 ' + tier.pickCount +
           ' 只；★ ' + top20ScopeLead + top20Expr +
           '里【排名最靠前的 ' + tier.pickCount + ' 只】（出现第 ' + (tier.pickCount + 1) + ' 只起不选）—— ' +
           '核心票基本就是 20日涨幅前排那几只；' + YIZI_KEEP_TEXT_SENTENCE +
           '前十不足 ' + tier.pickCount + ' 只时用【同题材靠前的票】补足；' +
           '前十一只都没有 ⇒ 退回常规龙位口径。')
        : ('按【平均竞价量比 ' + formatAvgVolRatio(avg) + '】排第 ' + block.rank +
           '，股票数量 ' + tier.count + ' 只（' + tier.rangeText + '）⇒ 取 ' + tier.pickCount +
           ' 只；按【龙一 → 龙二 → …】从高到低依次取票：' + YIZI_KEEP_TEXT_SENTENCE +
           '遇到【连续停牌】买不进 ⇒ 该龙位【不再补位】（本题材实际少取相应只数）。')));
  // ★★ [RULE-4D 2026-11-29 用户口径] 块头「取 2 只」必须写明第二只的附加条件（⛔ 判定与文案同处，§6）。
  if (tierIsBig && r10GateMap) {
    reason += '★【第四·d · 大题材第二只十日涨幅卡】第二只还须进【当天十日涨幅〔' + r10GateText +
      '〕· 只主板前十（含第 10 名）】：没进 / 名次判不出 ⇒ 只灰那一只、今天不买，' +
      '⛔ 不延顺、不换下一只，本题材只买第一只。';
  }

  const notes = [];
  notes.push(o.smallTopic
    ? ('本题材按平均竞价量比排第 ' + block.rank + '（量比 ' + formatAvgVolRatio(avg) +
       '），数量 ' + tier.count + ' 只 → ' + tier.rangeText + ' ⇒ 取 ' + tier.pickCount +
       ' 只；★【小题材收紧】数量落在 ' + TVRB_MIN_COUNT + '~' + TVRB_SMALL_TOPIC_MAX +
       ' 只且是排名第一 ⇒ 不按全部龙位取票，只在【当天十日涨幅〔' + (o.baseText || '9:26 竞价口径') +
       '〕前十】的同题材票里取【组内最强（龙位最前）】的那一只（用户口径：这种数量少的，' +
       '次日能存活下来的顶多有一只，所以就买最强的）。' + YIZI_KEEP_TEXT_SENTENCE +
       '【连续停牌】仍买不进 ⇒ 该名额作废。')
    : (useSecondTopicInner
      ? ('本题材按平均竞价量比排第 ' + block.rank + '（量比 ' + formatAvgVolRatio(avg) +
         '），数量 ' + tier.count + ' 只 → ' + tier.rangeText + ' ⇒ 取 ' + tier.pickCount +
         ' 只；★【第二十九条 · 题材量比不达标 ⇒ 题材内选票】本题材【不作废】，' +
         '改在【本题材内十日涨幅〔' + (o.baseText || '9:26 竞价口径') + '〕前十】里按' +
         '【首次在列（1 次）> 二次在列（2 次）】选票 ⇒ ⛔ 不按龙位取票（本题材的龙位只作对照，见下一条）。' +
         YIZI_KEEP_TEXT_SENTENCE + '【连续停牌】仍买不进 ⇒ 该名额作废。')
        : (useTop20
          ? ('本题材按平均竞价量比排第 ' + block.rank + '（量比 ' + formatAvgVolRatio(avg) +
             '），数量 ' + tier.count + ' 只 → ' + tier.rangeText + ' ⇒ 取 ' + tier.pickCount +
             ' 只；★【' + top20Label + '】' + top20ScopeLead + top20Expr +
             '里【排名最靠前的 ' + tier.pickCount + ' 只】—— 不从龙位往下顺延，' +
             '核心票基本就是 20日涨幅前排那几只，题材内的下一个龙位很可能是后排。' +
             YIZI_KEEP_TEXT_SENTENCE + '【连续停牌】仍买不进 ⇒ 该名额作废、不补位。')
          : ('本题材按平均竞价量比排第 ' + block.rank + '（量比 ' + formatAvgVolRatio(avg) +
             '），数量 ' + tier.count + ' 只 → ' + tier.rangeText + ' ⇒ 取 ' + tier.pickCount +
             ' 只；入选股票按龙位从高到低依次取：' + YIZI_KEEP_TEXT_SENTENCE +
             '【连续停牌】买不进 ⇒ 该龙位【不再补位】（停牌票连竞价都没有，占着龙位也买不到，名额跟着作废）。'))));
  // ★★ [RULE-4D 2026-11-29 用户口径] 第四·d 的块内说明（判不出也要写提醒，⛔ 不静默）。
  if (tierIsBig && r10GateMap) {
    notes.push('★【第四·d · 大题材第二只十日涨幅卡】本题材数量 > ' + TVRB_MID_MAX + ' 只（取 ' +
      tier.pickCount + ' 只）⇒ 第二只还须进【当天十日涨幅〔' + r10GateText + '〕· 只主板前十（含第 10 名）】；' +
      '没进 / 名次判不出 ⇒ 只把那一只灰掉、今天不买（⛔ 不延顺、不换下一只），本题材实际只买第一只。' +
      '第一只不受本条影响。');
    if (bigSecondGate) {
      notes.push(bigSecondGate.judge === 'out'
        ? ('⚠️ 本题材第二只【' + bigSecondGate.name + '】当天十日涨幅〔' + r10GateText + '〕主板第 ' +
           bigSecondGate.rank + ' 名（未进前十）⇒ 按第四·d 灰掉、今天不买；⛔ 不延顺，本题材只买第一只。')
        : ('⚠️ 本题材第二只【' + bigSecondGate.name + '】当天十日涨幅〔' + r10GateText +
           '〕主板名次【判不出】（整表没读到 / 它不在主板榜）⇒ 按第四·d 同样灰掉、今天不买' +
           '（判不出不能当成达标，§10），⛔ 不延顺，只买第一只；数据到货后自动重判。'));
    }
  }
  // ★★ [AUTO-PICK-TOP20] / [MID-TOP20] 判定可追溯：前十命中哪几只、取的是哪几只、第几名起不再选（用户要能逐只核对）
  if (useTop20) {
    const got = picks.map(function(p) { return String(p.name || '').trim(); }).filter(Boolean);
    notes.push('★【' + top20Label + ' · 判定可追溯】20日涨幅〔' + top20Text + '〕前十里有本题材的票 ' +
      topicTop20.hits.length + ' 只：' + top20TraceText +
      ' ⇒ 按名次取最靠前的 ' + Math.min(topicTop20.hits.length, tier.pickCount) + ' 只' +
      (got.length > 0 ? '：' + got.join('、') : '（全被停牌占档，实际 0 只）') +
      (topicTop20.hits.length > tier.pickCount
        ? '（第 ' + (tier.pickCount + 1) + ' 名起的 ' +
          topicTop20.hits.slice(tier.pickCount).map(function(h) { return h.name; }).join('、') +
          ' 不再选）'
        : '') + '。');
    if (topicTop20.hits.length < tier.pickCount) {
      notes.push('⚠️ 前十只有 ' + topicTop20.hits.length + ' 只本题材的票 ⇒ 剩下的 ' +
        (tier.pickCount - topicTop20.hits.length) + ' 只从【同题材其余票里按龙位靠前的】补上' +
        '（用户口径：「如果只有一只出现在排名前十的，你在同题材的再找一只补上，同题材靠前的」）。' +
        ((tierIsBig && r10GateMap)
          ? ('⚠️ 补上来的第二只同样要过【第四·d】那道卡：当天十日涨幅〔' + r10GateText +
             '〕主板没进前十（或名次判不出）⇒ 灰掉不买、⛔ 不延顺，本题材只买第一只。')
          : ''));
    }
    if (top20YiziNames.length > 0) {
      notes.push('★ ' + top20YiziNames.join('、') + ' 是【竞价一字涨停】（9:25 竞价就封在板上、' +
        '竞价阶段买不进）⇒ 按用户口径【照常选入】、只打标签【' + AUCTION_YIZI_WAIT_TAG +
        '】：等它开板 / 下杀再接，别在封板上硬追。⛔ 不再顺延到下一个龙位' +
        '（顺延到的往往是后排，不如这只核心票清晰）。');
    }
    // §10：从 20日涨幅榜取来的票如果【不在今日早盘竞价名单】里，它就没有十日涨幅 / 竞价涨幅 /
    //   量比 / 占比 / 龙位这五样（本看板的一切客观数据都来自成员行）。⛔ 不补 0、不拿 20日涨幅顶替，
    //   但必须【说清为什么这一行是空的】，否则用户会以为「数据丢了」。
    // ★★ [OFFLIST-REAL-DATA 2026-11-30] 说明必须【逐项如实】：
    //   名册类（龙位 / 十日涨幅〔9:26 口径〕）确实没有；竞价事实（涨幅 / 量比 / 占比）照 metrics 实读，
    //   有值就把数值写出来，没值才说没抓到。⛔ 旧文案一句「这几列都没有数据」在 07-23 是假话
    //   （看板同一行明明写着量 394 / 昨量 21882 / 占比 2%），用户当场就发现「提示和我看到的不一样」。
    const offListCands = picked.filter(function(c) { return useTop20 && c.inMembers === false; });
    if (offListCands.length > 0) {
      const _factText = offListCands.map(function(c) {
        const got = [];
        const miss = [];
        if (c.aucPct === null || c.aucPct === undefined) miss.push('竞价涨幅');
        else got.push('竞价涨幅 ' + _pct2(c.aucPct));
        if (c.aucVolRatio === null || c.aucVolRatio === undefined) miss.push('竞价量比');
        else got.push('竞价量比 ' + (Number(c.aucVolRatio)).toFixed(2));
        if (c.aucShare === null || c.aucShare === undefined) miss.push('竞价占比');
        else got.push('竞价占比 ' + (Number(c.aucShare)).toFixed(1) + '%');
        return String(c.name || '').trim() +
          (got.length > 0 ? '：' + got.join('、') : '') +
          (miss.length > 0
            ? (got.length > 0 ? '；' : '：') + miss.join('、') + '【当日确实没抓到】（§10 不补 0）'
            : '');
      }).join('；');
      notes.push('ℹ️ ' + offListCands.map(function(c) { return c.name; }).join('、') +
        ' 当日【不在早盘竞价名单】里（它只在 20日涨幅榜内）⇒ 龙位、十日涨幅〔9:26 口径〕这两列【本来就没有】' +
        '（那是「当日名册」的属性，§10 不拿 20日涨幅冒充）；' +
        '竞价事实照 market_metrics(scope=auction) 实读（与早盘竞价看板、卖点侧同一份数据）——' + _factText + '。' +
        '它进买点侧的唯一依据 = ' + top20Expr + '的名次。');
    }
  } else if (topicTop20 && topicTop20.judge === 'none') {
    // ★ 判出来了、确实一只都没有 ⇒ 按用户口径退回常规龙位口径（⛔ 不弃题材）
    notes.push('⚠️【' + top20Label + ' · 未命中】20日涨幅〔' + top20Text + '〕前十【没有】本题材的票 ⇒ ' +
      '按用户口径退回【常规龙位口径】取票（龙一 → 龙二 → …；' + YIZI_KEEP_TEXT_SENTENCE + '连续停牌作废）。');
  } else if (topicTop20 && topicTop20.judge === 'no-pool') {
    // §10：判不出 ≠ 一只都没有 ⇒ 本次不生效、如实写「未校验」
    notes.push('⚠️【' + top20Label + ' · 未校验】20日涨幅前十名单没读到（本日还没发布 / 读失败 / 为空）⇒ ' +
      '判不出「前十有没有本题材的票」⇒ 本条【本次不生效】，退回常规龙位口径取票；' +
      '数据到货后自动重判。');
  }
  // ★★ [YIZI-NO-SHIFT 2026-11-20] `skipped` 只剩「历史残留」语义：一字已不再进这里。
  //   ⚠️ 保留这段只为兜住极端情况（万一将来又有通道 push 进来），文案必须与新口径一致 ——
  //      ⛔ 绝不能再写「已顺延到下一个龙位」（那是已废除的旧口径）。
  if (skippedNames.length > 0) {
    notes.push('⚠️ 龙位 ' + skippedNames.join('、') +
      ' 竞价涨停（买不进）⇒ 按用户口径【照常选进 + 挂「' + AUCTION_YIZI_WAIT_TAG + '」标签】，⛔ 不顺延。');
  }
  if (skippedSuspendNames.length > 0) {
    notes.push('⚠️ ' + skippedSuspendNames.join('、') +
      ' 【连续停牌】（今天停牌、昨天也停牌：没有竞价涨幅 / 竞价量 / 昨日成交量）⇒ 买不进，' +
      '该名额【不再补位】（⛔ 与「竞价一字」不同：一字【照常选进、只打标签】，' +
      '停牌是该名额直接作废、本题材少取 ' + skippedSuspendNames.length + ' 只）。' +
      '⚠️ 停牌【首日】不跳（用户口径：昨天首日停牌还可以入选）——' +
      '只有连着第 2 天及以上停牌才按「买不进」处理。');
  }
  if (picks.length < tier.pickCount) {
    notes.push(o.smallTopic
      ? ('⚠️ 本题材【当天十日涨幅前十】里可买入（非连续停牌；竞价一字算可买）的票不足 ' +
         tier.pickCount + ' 只 ⇒ 实际取 ' + picks.length +
         ' 只（⛔ 不从第十名之外补位 —— 收紧口径就是【只买最强的】）。')
      : (useTop20
        ? ('⚠️ 本题材可买入（非连续停牌；竞价一字算可买）的票不足 ' + tier.pickCount + ' 只 ⇒ 实际取 ' +
           picks.length + ' 只（⛔ 不从其它题材补位）。')
        : ('⚠️ 本题材有龙位、且可买入（非连续停牌；竞价一字算可买）的票不足 ' + tier.pickCount +
           ' 只 ⇒ 实际取 ' + picks.length + ' 只（⛔ 不从其它题材补位）。')));
  }
  return {
    // ── ① 决策看板形状的字段（finishBuyBlock / decorateDecisionRows / 通用装饰器要读的）──
    block: block,
    rankWord: '第 ' + block.rank + ' 名',
    // 圆点里的数字：本看板内按平均竞价量比的排名（数量不足 4 只的题材已剔除、不占名次）
    pickRank: block.rank,
    reason: reason,
    // mode = 档位（'mid' / 'big'）—— 与决策看板的 mode 同字段同含义（'small'/'mid'/'big'）
    mode: tier.tier,
    // 规则编号借决策看板买点段的 ①：本看板的选股口径就是「按题材数量分档、题材内取票」，
    // 说明文字里出现【规则①】时用户能对着决策看板的规则清单读（⛔ 不另立一套编号）。
    ruleNo: RULE_NO.FIRST,
    isCandidate: false,
    candidateTag: '',
    qualified: picks.length > 0,
    notQualifiedText: '',
    picks: picks,
    // 本看板自己的说明（顺延 / 少取）—— finishBuyBlock 会往同一个数组里追加 ③④⑤ 的说明
    notes: notes,

    // ── ② 本看板自己的平铺字段（组件直接读；⛔ 与决策看板字段名不冲突）──
    topic: block.topic,
    rank: block.rank,
    count: block.count,
    yiziCount: block.yiziCount,
    avgVolRatio: avg,
    avgVolRatioText: formatAvgVolRatio(avg),
    tier: tier.tier,
    pickCount: tier.pickCount,
    rangeText: tier.rangeText,
    skippedNames: skippedNames,
    // ★★ [ABNORMAL-10D 2026-11-13 用户口径] 第三十四条：本块里踩到红线的【异动票】
    //   `{name, code, topic, pct, pctText}`；null = 本块没有异动票（§11 零行为变化）。
    //   ⚠️ [审查订正 2026-11-13] 这是【留痕 / 排障】字段，⛔ 没有 `abnormalGray` 这个字段：
    //      整块灰化由 `buildCashAlert` 产出的 `cashAlert.show` 驱动视图既有的
    //      `.tvrb-buy-list.tvrb-ebb`（§6 同一套灰化），"不计入选出 N 只" 由
    //      `_applyAbnormalSweep` 清空 `out.buyNames` 实现。旧注释把人往不存在的实现上引。
    abnormalPick: null,
    /**
     * ★★ [DEV-RULE 2026-11-25 口径整体替换] `abnormalPick` **恒为 null，保留字段只为兼容历史存档 / 视图读取**。
     *   旧语义：候选票十日涨幅 ＞ 97% ⇒ 本块「只展示这一只」、停止选股 ⇒ 写在这里。
     *   新口径下这一段**整段删除**：偏离值要逐日腿、`_buildBlock` 这一层拿不到，
     *   而且「谁越线 ⇒ 全场空仓」已经由 `_applyAbnormalSweep`（规则层）+ `applyAbnormalOverlay`（显示层）收口，
     *   本条不再从中间截断选股（用户 11-25：「不含偏离放大（留意），因为这个不是很严重」）。
     *   ⛔ 别在这里补一个「后置写入」的通道：会造出第二套判据。
     */
    /**
     * ★★ [FULL-MARKET 2026-11-13 用户当场纠正] 「被跳过、顺延下一龙位」的**票级概念已撤销**：
     *   > 越线 ⇒ 全场整片灰 + 空仓（⛔ 不顺延任何票、不换次强的买）。
     *   ⇒ 本字段恒为空数组。保留字段名只是为了兼容历史存档 / 视图读取（§11 不删字段、只撤语义），
     *     真正踩线的那只票由规则层的异动事实点名（`cashAlert.detail` 里）供核对（用户「不用去掉」）。
     */
    skippedAbnormalNames: [],
    /**
     * ★★ [AUTO-PICK-TOP20] + [MID-TOP20 2026-11-14] 20日涨幅取票口径的【留痕】（排障 / 复盘用，视图不读）：
     *   · `top20Judge` = `'hit'` 命中前十 / `'none'` 前十没有本题材 / `''` 本档没走这条口径；
     *   · `top20Hits`  = 命中的那几只（按 20日涨幅名次升序）`{name, rank20, pct}`。
     *   ⛔ 只做记录，不改任何结论 —— 结论在 `picks` 里。
     */
    top20Judge: (topicTop20 && useTop20) ? topicTop20.judge : ((topicTop20 && topicTop20.judge === 'hit') ? 'hit' : ''),
    top20Hits: useTop20 ? topicTop20.hits.map(function(h) {
      return { name: h.name, rank20: h.rank20, pct: h.pct };
    }) : [],
    /**
     * ★★ [RULE-4D 2026-11-29 用户口径] 第四·d 留痕：
     *   · `r10SecondNoBuyNames` = 被这条规则灰掉的名字（plan 层据此从 buyNames 剔除 ⇒ 卖点侧不标【持有】）；
     *   · `r10SecondNoBuyInfo`  = `{name, rank, judge:'out'|'unknown', text}`；null = 第二只达标 / 本档不适用。
     * ⛔ 视图不读这两个字段（行上已由 `_applyBigSecondR10NoBuy` 覆盖标签 + `noBuyRowGray`）。
     */
    r10SecondNoBuyNames: bigSecondNoBuyNames,
    r10SecondNoBuyInfo: bigSecondGate
  };
}

/**
 * 【新龙 · 买点块】—— 与退潮替补（_buildEbbPicksBlock）/ 分歧买点同一形态：
 * 单只票、独立容器、渲染在灰化容器【之外】（今天真要买的票不能被 grayscale 吞掉）。
 *
 * ⛔ 仍然要过 finishBuyBlock：客观数据（十日涨幅 / 竞价涨幅 / 量比 / 占比 / 龙标 / 连板 / 封单）
 *   全部由它算齐（§6 同一实现），本函数只在【算完之后】把动作标签覆盖成【新龙买】。
 *
 * @param {object} nd pickNewDragon 的返回（pick 必须非空）
 * @param {Array} list 当日题材块列表（反查成员行，拿量比 / 占比 / 代码）
 * @param {object} fOpts finishBuyBlock 的入参（与常规块同一份）
 * @param {{topic:string, leaderName:string, ebbDate:string}} switchDay
 * @param {number} windowDays 历史榜实际覆盖天数
 * @returns {object} 决策看板形状的买点块（+ 本看板平铺字段）
 */
export function _buildNewDragonBlock(nd, list, fOpts, switchDay, windowDays, tierPick) {
  const p = nd && nd.pick;
  if (!p || !p.name) return null;
  const name = String(p.name).trim();
  // ★★ [R3 2026-11-12 用户口径] 题材按【核心词（大类）】印（规则层已归一，见 `nd.topicText`）。
  //   用户原话：「你提就要提核心词（大类）不要说一些同义词细分」。
  const topic = String((nd && nd.topicText) || '').trim() || String(p.topic || '').trim();
  const oldTopic = _oldTopicNameOf(switchDay) || String(nd.oldTopic || '').trim() || '老龙题材';
  // ★★ [LEADER-FIRST-TOPIC 2026-11-12 用户口径] 「老题材怎么定」的完整依据（判定日 + 成员 + 霸榜天数）。
  //   用户原话：「顺便你把判断的日期选股逻辑写进选股提示那里，这样更清晰。」
  //   ⛔ 判不出首霸日 ⇒ 空串（不硬编一句话），说明文案里自然不会出现这段。
  const oldTopicBasis = _oldTopicBasisOf(switchDay);
  // ★★ [NEW-DRAGON-CERTIFY 2026-11-12] 认证龙 vs 新龙本身（两者都用第二十八条同一个买点信号）
  const cert = (nd && nd.certifier) || null;
  const isCert = !!cert && cert.name !== name;
  // ★★ [NEW-DRAGON-FAMILY 2026-11-12] 新题材（字号 / 字辈）路径 —— 最多 2 只买点
  const fam = (nd && nd.family) || null;
  const extraList = (nd && Array.isArray(nd.extras)) ? nd.extras : [];

  // 真实成员行（与退潮替补同一取法：先按题材块找，再全表按名字兜一次）
  const _findMember = function(nm) {
    let hit = null;
    (list || []).forEach(function(b) {
      if (hit) return;
      (b.members || []).forEach(function(m) {
        if (!hit && m && String(m.name || '').trim() === nm) hit = m;
      });
    });
    return hit;
  };
  const _mkPick = function(src, seq) {
    const nm = String((src && src.name) || '').trim();
    const mm = _findMember(nm);
    return {
      seq: seq,
      name: nm,
      dragonLabel: totalDragonLabel(Number(src && src.rank20) || 0),
      dragonRank: null,
      pct: _num(src && src.pct),
      code: String((src && src.code) || (mm && mm.code) || '').trim(),
      pctText: formatRangePct(_num(src && src.pct)),
      // ⚠️ 预置：finishBuyBlock 内部 _markHold 要读它（§6 与 _buildBlock 同一做法）
      aucShare: mm ? _num(mm.aucShare) : null,
      position: ''
    };
  };
  // ★★ [NEW-DRAGON-FAMILY-OLD 2026-11-12 用户口径] 竞价一字那只【也要进买点侧】，挂「等下杀买」。
  //   用户原话：「东方海洋是竞价一字涨停，所以打上标签【竞价一字涨停 等下杀买】，买点侧一样要有。」
  //   ⚠️ 停牌 / 非主板 仍然只作题材认证（真的买不进），只有 `role==='wait-buy'` 才进 picks。
  const waitBuy = !!(cert && cert.role === 'wait-buy' && String(cert.name || '').trim() !== name);
  const certSrc = (waitBuy && fam)
    ? (fam.members || []).filter(function(m) { return String(m.name || '').trim() === String(cert.name || '').trim(); })[0]
    : null;
  const certRow = waitBuy ? Object.assign(_mkPick(certSrc || cert, 1), { waitBuyTag: AUCTION_YIZI_WAIT_TAG }) : null;
  const picks = (certRow ? [certRow] : [])
    .concat([_mkPick(p, certRow ? 2 : 1)])
    .concat(extraList.map(function(x, i) { return _mkPick(x, i + (certRow ? 3 : 2)); }));

  const windowText = _windowTextOf(windowDays);
  const trailText = (nd.trail || []).map(function(t) {
    return '【' + _rankLabelOf(t.rank20) + t.name + '】' + t.reason;
  }).join('；');

  // ── 新题材路径的说明文字（§21：文案在 Logic 层拼好，模板零计算）──
  const famMemberText = fam
    ? (fam.members || []).map(function(m) {
      return m.name + '（' + _rankLabelOf(m.rank20) + (m.everBefore ? '·老面孔' : '·新面孔') + '）';
    }).join('、')
    : '';
  const famBuyText = [name].concat(extraList.map(function(x) { return String(x.name || '').trim(); })).join('、');
  // ★ [NEW-DRAGON-FAMILY-OLD] 一字那只进买点侧后，「买点」要把两只都算上（用户「买点侧一样要有」）
  const famBuyAllText = (waitBuy ? [String(cert.name || '').trim()].concat([name]) : [name])
    .concat(extraList.map(function(x) { return String(x.name || '').trim(); })).join('、');
  const famReason = fam
    ? ('【' + SWITCH_RULE_NO + '】切换日新龙·新题材【' + fam.topic + '】：' + oldTopic +
       '（老龙一 ' + (switchDay.leaderName || '—') + '）二次确认退潮（= 第二十五条【二次分歧】）后的第 2 个交易日 ⇒ 老周期结束。' +
       // ★ [LEADER-FIRST-TOPIC] 「老题材」为什么是它 —— 判定日 + 当天十几成员 + 霸榜天数（用户要的「逻辑写进提示」）
       (oldTopicBasis ? ('〔老题材怎么定：' + oldTopicBasis + '〕') : '') +
       '今日 20日涨幅（9:25 竞价口径）前十里有 ' + fam.count + ' 只【' + fam.topic + '】：' +
       famMemberText + ' ⇒ 同一题材 ≥' + fam.count + ' 只，构成【补涨新题材】。' +
       '最强的那只是【' + fam.primaryName + '】（' + _rankLabelOf(fam.bestRank) + '）' +
       (fam.primaryEverBefore
         ? '，它本身就是老周期总龙 ⇒ 具备【双重属性】（既是老龙、又是新龙），按用户口径不能一棒子打死 ⇒ 可以选入；'
         : '（不是老面孔）⇒ 只买它这一只；') +
       (cert && cert.role === 'wait-buy'
         ? ('但它今日【竞价一字涨停】⇒ 买点侧照样列出、挂【' + AUCTION_YIZI_WAIT_TAG +
            '】；实际能竞价成交的买点 = ' + famBuyText + '。')
         : (cert && cert.role === 'certify-only'
           ? ('但它今日【' + (cert.reason === 'suspended' ? '停牌' : '非主板') +
              '·买不进】⇒ 只作题材认证，实际买点 = ' + famBuyText + '。')
           : '')) +
       '⇒ 买点 = 【' + famBuyAllText + '】。')
    : null;

  const reason = fam
    ? famReason
    : ('【' + SWITCH_RULE_NO + '】切换日' + (isCert ? '新龙·认证龙' : '新龙') + '：' + (oldTopic) +
      '（老龙一 ' + (switchDay.leaderName || '—') +
      '）二次确认退潮后的第 2 个交易日 ⇒ 老周期结束。' +
      (oldTopicBasis ? ('〔老题材怎么定：' + oldTopicBasis + '〕') : '') +
      (isCert
        ? (name + '（' + (topic || '—') + '，20日涨幅 ' + formatRangePct(_num(p.pct)) + '，' +
           _rankLabelOf(p.rank20) + '）为【认证龙】：同题材【' + (cert.topic || topic || '—') +
           '】里由【' + cert.name + '】（' + _rankLabelOf(cert.rank20) + '，近 ' + windowText +
           '【首次】进入前五）认证该题材为新题材；' + name + ' 同题材且竞价口径【更靠前】' +
           '（' + _rankLabelOf(p.rank20) + '）⇒ 按口径只买最靠前的那一只，' + cert.name +
           ' 只作为判断条件。且与老龙一【不同题材】⇒ 新龙（老龙→新龙交接）。')
        : (name + '（' + (topic || '—') + '，20日涨幅 ' + formatRangePct(_num(p.pct)) + '，' +
           _rankLabelOf(p.rank20) + '）近 ' + windowText + '【首次】进入前列（此前未进前五），' +
           _todayRankPhrase(p.rank20) + '，且与老龙一【不同题材】⇒ 新龙（老龙→新龙交接）。')));

  const block = {
    block: {
      topic: (fam ? '新题材 · ' : '新龙 · ') + (topic || '—'),
      rank: null,          // ⛔ 不给圆点：本行不是题材排名
      count: null,
      yiziCount: null,
      members: picks.map(function(x) { return _findMember(x.name); }).filter(function(m) { return !!m; })
    },
    rankWord: '',
    pickRank: null,
    reason: reason,
    mode: 'newdragon',
    ruleNo: SWITCH_RULE_NO,
    isCandidate: false,
    candidateTag: '',
    qualified: true,
    notQualifiedText: '',
    picks: picks,
    notes: [
      // ★★ [LEADER-FIRST-TOPIC 2026-11-12 用户口径] 「老题材」是怎么定出来的 —— 放在第一条，
      //   因为下面所有句子里的「老题材」都取它（用户：「顺便你把判断的日期选股逻辑写进选股提示」）。
      ('【老题材怎么定】= 老龙一在近 20 个交易日内【第一次霸榜总龙一】那天，' +
       '它所在的题材组里【成员最多的那一段】（≥2 只才算）⇒ 那就是老周期炒的那条线（大类）。' +
       '⛔ 不拿「退潮当天那条落库题材」直接下结论 —— 那一条可能只是核心词归一出来的细分' +
       '（例：东方海洋的「水产品」被归成「农业」），不是它霸榜时的炒作线。' +
       (oldTopicBasis
         ? ('本日命中：' + oldTopicBasis + '。')
         : ('本日【没算出首霸日】（组合式未读到历史竞价榜 / 当天题材不足 2 只）⇒ 暂用退潮行落库题材【' +
            oldTopic + '】。'))),
      // ★★ [NEW-DRAGON-FAMILY 2026-11-12] 新题材（字号 / 字辈）—— 本轮口径，放在第一条
      (fam
        ? ('【新题材怎么找 · 字号字辈】把今日 20日涨幅（9:25 竞价口径）前十按【题材段】分组' +
           '（一个题材串可以有多段，如「水产品,农业,东方,羊字辈」）：' +
           '一个题材要算【新题材】，必须①同一题材在前十里有 ≥2 只；②组内至少有一只近 ' + windowText +
           '【没进过前五】（全是老面孔的组 = 老周期阵营，不算新题材）。' +
           '多个都成立 ⇒ 取最强的（组内最靠前那只名次最小）。' +
           '买点 = 该题材最靠前那只；它本身就是老面孔（老龙换题材）⇒ 再补一只该题材的【新面孔】；' +
           '它买不进（竞价一字 / 停牌 / 非主板）⇒ 只作题材认证。' +
           '本日各组：' + (fam.groups || []).map(function(g) {
             return g.topic + ' ' + g.count + ' 只（新面孔 ' + g.freshCount + '）';
           }).join('；') + '。')
        : ''),
      '【新龙怎么选】= 今日 20日涨幅前八（前五不够就顺延到前八）自上而下：跳过老龙一自己 → ' +
        '跳过非主板 / 竞价一字 / 停牌（买不进）→ 跳过近 ' + windowText +
        ' 已上过前五的（不是首次上榜）→ 跳过与老龙一同题材的（老周期）⇒ 剩下第一只即新龙。'
        + '⚠️ 名次按【当前时点】口径：15:00 前 = 前 19 日收盘 × 今日竞价（auc），15:00 后 = 20 日全收盘（close）'
        + '—— 同一只票早晚名次会不一样，属正常。',
      // ★★ [NEW-DRAGON-CERTIFY 2026-11-12 用户口径] 同题材择优（认证龙）—— 旧路径兜底时才生效
      (fam
        ? ''
        : ('【同题材择优 · 前五】新龙那只只用来【证明这个题材是新的】：拿到它的题材后，再回【前五】里找' +
          '同题材的其它票（同题材 = 细分题材；⛔ 与退潮判定的「主线题材 ≥3 只」不是一回事），' +
          '有 ⇒ 只买【竞价口径最靠前】的那只（= 认证龙），首次进前五的那只【只作判断条件、不单独买】；' +
          '没有 ⇒ 就买它自己（例：10-22 冰山冷热）。认证龙同样要能买进（非主板 / 竞价一字 / 停牌一律跳过）。' +
          (isCert
            ? '本日命中：' + cert.name + '（' + _rankLabelOf(cert.rank20) + '）⇒ ' + name +
              '（' + _rankLabelOf(p.rank20) + '，同题材 ' + (cert.topic || topic || '—') + '）。'
            : '本日未命中：前五里没有与它同题材的其它票 ⇒ 直接买它自己。'))),
      (trailText ? ('前十去留（判定可追溯）：' + trailText + '。') : ''),
      '⚠️ 常规侧同日【收紧】：切换日只选一个题材、只取一只（排名最前且数量达标，退潮题材与新题材跳过）'
        + (tierPick ? ('——本日常规那只 = ' + tierPick + '。') : '。')
    ].filter(function(s) { return !!s; })
  };

  // ① 客观数据 + 原始买点信号（同一份实现）
  finishBuyBlock(block, fOpts);
  // ② 覆盖动作标签为【新龙买】（fam 路径同样覆盖，最多两只）
  (block.picks || []).forEach(function(row) {
    const rawTag = row.buyActionTag || '';
    const rawNote = row.actionNote || '';
    row.buyActionTag = NEW_DRAGON_TAG;
    row.buyActionTone = NEW_DRAGON_TONE;
    row.holdTag = '';       // 与「今天要买」互斥
    row.position = '';
    row.actionNote = '【第二十八条 · ' + (fam ? '新题材' : (isCert ? '新龙 · 认证龙' : '新龙')) + '】' + oldTopic +
      '（老龙一 ' + (switchDay.leaderName || '—') +
      '）二次确认退潮后第 2 个交易日 = 切换日：老周期结束、新周期开启。' +
      // ★ [LEADER-FIRST-TOPIC] 行内只印「首霸日 + 当天几只」（完整成员在说明区，⛔ 不让行内说明失控）
      (oldTopicBasis
        ? ('〔老题材 ' + oldTopic + ' = 它第一次霸榜总龙一那天（' + String(switchDay.oldTopicDate || '—') +
           '）的题材大类，当天前十有 ' + (Number(switchDay.oldTopicCount) || 0) + ' 只〕')
        : '') +
      (fam
        ? ('今日 20日涨幅前十里有 ' + fam.count + ' 只【' + fam.topic + '】⇒ 构成补涨新题材；本只是该题材' +
           (fam.primaryName === String(row.name || '').trim()
             ? '最靠前的那只' + (fam.primaryEverBefore ? '，且本身就是老周期总龙 ⇒【双重属性】（既是老龙、又是新龙）' : '')
             : '里的【新面孔】（近 ' + windowText + ' 没进过前五）⇒ 与老龙换题材的【' + fam.primaryName + '】一起买') +
           '；买点共 ' + picks.length + ' 只（' + famBuyText + '）。')
        : (isCert
          ? ('它【不是】首次进前五的那只 —— 首次进前五的是同题材的【' + cert.name + '】（' +
             _rankLabelOf(cert.rank20) + '），那只只用来认证「' + (cert.topic || topic || '—') +
             ' 是新题材」；本只同样是 ' + (cert.topic || topic || '—') + '，且竞价口径【更靠前】（' +
             _rankLabelOf(p.rank20) + '）⇒ 按用户口径只买最靠前的那一只 ⇒ 判定为【认证龙】。' +
             '与老龙一【不同题材】⇒ 新龙（老龙→新龙交接）。')
          : ('它近 ' + windowText + '【首次】进入前列（此前未进前五），' + _todayRankPhrase(p.rank20) +
             '，且与老龙一【不同题材】（' + (topic || '—') + '）⇒ 判定为新龙（前五里没有同题材的其它票）。'))) +
      (rawTag ? ('它的常规买点信号是【' + rawTag + '】——' + (rawNote || '')) : '') +
      ' 切换日买点侧只有【' + (fam ? '新题材' : (isCert ? '认证龙' : '新龙')) + '】+ 常规收紧后的那【一只】（第二十八条）。';
    // ★ [AUCTION-YIZI-WAIT] 一字那只：明确「竞价买不进 / 等下杀接」
    if (row.waitBuyTag) {
      row.actionNote = row.actionNote + ' ⚠️ 本只今日【竞价一字涨停】⇒ 竞价阶段买不进，' +
        '按【' + AUCTION_YIZI_WAIT_TAG + '】处理：等开板、等一次下杀再接；真正能在竞价成交的是同题材的另一只。';
    }
  });

  // 本看板平铺字段
  block.topic = (fam ? '新题材 · ' : (isCert ? '认证龙 · ' : '新龙 · ')) + (topic || '—');
  block.rank = null;
  block.count = null;
  block.yiziCount = null;
  block.avgVolRatio = null;
  block.avgVolRatioText = '';
  block.tier = 'newdragon';
  block.pickCount = picks.length;
  block.rangeText = '';
  block.skippedNames = [];
  block.isNewDragon = true;
  // ★ [NEW-DRAGON-CERTIFY] 认证龙标记（UI / 说明 / 复盘据此区分「新龙」与「认证龙」）
  block.isCertifyDragon = isCert;
  // ★ [NEW-DRAGON-FAMILY 2026-11-12] 新题材标记（复盘要能看出「这是字辈/字号题材选出来的」）
  block.isFamilyDragon = !!fam;
  block.familyTopic = fam ? fam.topic : '';
  block.familyMembers = fam ? fam.members.map(function(m) { return m.name + (m.everBefore ? '·老' : '·新'); }) : [];
  // 认证那只（竞价一字 / 停牌 / 非主板）不进 picks，但必须在行上标出来「它只作题材认证」
  block.certifiedOnlyName = (cert && cert.role === 'certify-only') ? cert.name : '';
  // ★ [NEW-DRAGON-FAMILY-OLD] 竞价一字那只已进买点侧 ⇒ 单独留痕（复盘能看出「这只是等下杀买」）
  block.waitBuyName = (cert && cert.role === 'wait-buy') ? String(cert.name || '') : '';
  block.waitBuyTag = block.waitBuyName ? AUCTION_YIZI_WAIT_TAG : '';
  return block;
}

/**
 * ★★ [R10-926 2026-10-24 用户口径] 把十日涨幅候选池的 `pct` 换成【9:26 竞价口径】那一份。
 *
 * 用户原话：「所以买点侧的10日涨幅和20日涨幅的股票，如果有入选时也应该按照9点26分的口径，
 *   因为一般都是早上选出来，收盘看的时候就不一样的」。
 *
 * 为什么能直接换（而不是另算一遍）：
 *   · `o.range10Rows`（decision-collect#range10Rows）与 `pctMap`（range-auction-leg#readAuctionLegRangeMap）
 *     **同源** —— 都是 `stock_range_pct` 那一天的行，前者取原值（收盘口径），后者用
 *     `market_metrics.auc_pct_chg / change_pct` 把 T 腿反解回竞价口径（§6 同一把尺子）。
 *     ⇒ 键集合一致，只需逐行覆盖 `pct`，⛔ 不需要补票、也不会漏票。
 *   · 覆盖后排序 / 主板名次 / 「前十」判定全部自动走 9:26 口径 —— 因为 `range10-backup.js`
 *     只认 `pct` 一个输入（sortIndicesByRangePct 与 presence-label 同一把尺子）。
 *
 * §10 / §11 两条安全降级：
 *   · `pctMap` 缺失 / 为空（该日 9:26 口径还没读到、或反解前提不满足）⇒ **原样返回**，
 *     一个字都不改（= 退回收盘口径，行为与加本函数之前逐字节相同）；
 *   · 某只票在 `pctMap` 里没有 / 值为空 ⇒ 保留该行原 `pct`（⛔ 不补 0、不当 0%）。
 *
 * @param {Array|null} rows decision-collect#range10Rows（含「20天」补位行）
 * @param {Map|null} pctMap 9:26 口径区间涨幅（readAuctionLegRangeMap 的返回）
 * @returns {{rows:Array|null, used:boolean}} used=true 表示本次真的用了 9:26 口径（文案据此标注）
 */
export function _withAuctionLegPct(rows, pctMap) {
  // ★★ [R10-926-CAPTION 2026-12-15 用户口径 · 只改文案] 返回值补 `given` / `matched`：
  //   旧调用方只看 `used`（有没有任何一行的值被替换）⇒ 「9:26 值 = 收盘值（盘中 T 腿本来就是竞价腿）」
  //   会被读成「9:26 口径未读到」，文案误报。真正「未读到」= pctMap 根本没给 / 一只都没匹配上。
  if (!Array.isArray(rows) || rows.length === 0) return { rows: rows || null, used: false, given: false, matched: 0 };
  if (!pctMap || typeof pctMap.get !== 'function' || pctMap.size === 0) return { rows: rows, used: false, given: false, matched: 0 };
  let used = false;
  let matched = 0;
  const out = rows.map(function(r) {
    const nm = String((r && r.name) || '').trim();
    if (!nm) return r;
    const v = pctMap.get(nm);
    const p = v ? _num(v.pct) : null;
    if (p === null) return r;
    matched++;
    if (_num(r.pct) === p) return r;          // 值没变 ⇒ 保持原对象（§19 引用稳定，不白触发下游重算）
    used = true;
    return Object.assign({}, r, { pct: p });
  });
  return { rows: out, used: used, given: true, matched: matched };
}

/**
 * ★★ [R10-BACKUP 2026-10-24 用户口径] 第二十九条：把 range10-backup#pickRange10Backup 选出的
 * 【那一只候补】组装成买点块（形状与 _buildNewDragonBlock / 退潮替补【完全一致】）。
 *
 * ⛔ 为什么必须同形状：块要交给 decision-rules#finishBuyBlock 收口（占比 / 动作标签 / 持有 /
 *   题材标记），少一个字段就是【静默】少一枚标签（不报错、不显示，最难查的那种）。
 *
 * ⛔ 顺序（与另外三段同一条铁律）：
 *   ① 先 finishBuyBlock（拿到客观数据 + 原始买点信号）；
 *   ② 再【覆盖】动作标签为【十日涨幅候补买】—— 它是「常规题材作废后的替换买点」，
 *      不是竞价买 / 尾盘买，也不是退潮替补（用户拍板：单独一枚标签）。
 *
 * §10：票的十日涨幅读不到 ⇒ pctText 显示 '—'，⛔ 不补 0；龙标【留空】
 *   （它不是本题材的龙N，冒充「龙一」会让人以为它是题材龙头）。
 *
 * @param {object} bk   pickRange10Backup 的返回
 * @param {Array} list  当日题材块（取 member 拿 aucShare / code，与另外三段同一取法）
 * @param {object} fOpts finishBuyBlock 的入参
 * @param {{weakTopics?:Array<{topic:string,avgText:string,reasonText:string}>,
 *          top1Topic?:string, top1Name?:string,
 *          grayed?:{topic:string,tag:string}|null, overlap?:{topic:string,tag:string}|null}} [info]
 *        说明文案用的事实（谁作废了 / 总龙一是谁 / 同一只票在上方是什么身份）：
 *        · grayed  = 上方那一块已被改成「不开新仓」并灰化（10-23 兆威机电）；
 *        · overlap = 上方那一块里它是【今天要买】的买点（10-20 海洋王 ⇒ 两条通道叠加确认）。
 * @returns {object|null}
 */
export function _buildRange10BackupBlock(bk, list, fOpts, info) {
  const p = bk && bk.pick;
  if (!p || !p.name) return null;
  const name = String(p.name).trim();
  const topic = String(p.topic || '').trim();
  const inf = info || {};
  // ★★ [R10-926 2026-10-24] 本次「十日涨幅 / 名次」用的口径时间（'9:26 竞价口径' / '收盘口径（…未读到）'）。
  //   ⛔ 只在文案里出现，不参与任何判定（§21：模板零计算，文案在 Logic 层拼好）。
  const baseText = String(inf.baseText || '');
  // ★★ [DUAL-RANK 2026-10-24 用户口径] 同一只票在【收盘口径】下的名次（复盘对照，⛔ 不参与选股）。
  //   名次表缺失 / 这只票不在原始池里 ⇒ null ⇒ 下面三处文案一个字都不加（§10 判不出就不猜）。
  const closeInfo = _closeRankOf(inf.closeRankMap, name, p.rank);

  // 真实成员行（与退潮替补 / 新龙同一取法：先按题材块找，再全表按名字兜一次）
  let member = null;
  (list || []).forEach(function(b) {
    if (member) return;
    (b.members || []).forEach(function(m) {
      if (!member && m && String(m.name || '').trim() === name) member = m;
    });
  });

  const pct = _num(p.pct);
  const picks = [{
    seq: 1,
    name: name,
    // ⛔ 龙标留空：它来自十日涨幅榜，与题材内的龙位无关（§10 不冒充「龙一」）
    dragonLabel: '',
    dragonRank: null,
    pct: pct,
    code: String(p.code || (member && member.code) || '').trim(),
    pctText: formatRangePct(pct),
    // ★ 本行专属徽标（Logic 层拼好，模板零计算 §21）：
    //   「9:26 竞价口径 · 十日涨幅第 N 名 · 首次在列」—— ★ [R10-926 2026-10-24] 必须写明【口径时间】：
    //   名次是按早上 9:26 那一刻算的，收盘回看时数值会变，⛔ 不能让人以为那一列是收盘口径。
    range10Label: (baseText ? ('〔' + baseText + '〕') : '') + '十日涨幅第 ' +
      (p.rank === null || p.rank === undefined ? '—' : p.rank) +
      ' 名 · ' + (p.label || '在列次数未知') +
      // ★★ [DUAL-RANK 2026-10-24 用户口径] 收盘口径名次【并列】写在后面（只在两套不同时写，
      //   §11 零噪声）—— 复盘时一眼能看出「早上第 8 名、收盘回看是第 11 名」这种错觉的来源。
      //   ⛔ 前半段（竞价口径）永远是选股用的那一份，顺序不许颠倒。
      (closeInfo && closeInfo.rank !== null && !closeInfo.same
        ? (' · 收盘口径第 ' + closeInfo.rank + ' 名')
        : '') +
      // ★ [R10-NOEXCLUDE 2026-10-24] 与题材买点重叠时把「叠加确认」直接写进徽标 ——
      //   用户要的是「一眼看见确定性」，⛔ 不能只藏在点开后的说明里。
      (inf.overlap ? ' · 叠加确认' : ''),
    // ★ [R10-TRAIL 2026-10-24] 徽标的悬停说明：把「名次」与「屏幕行号」两个数一次讲清，
    //   ⛔ 免得用户看到「第 8 名」却在第 9 行找不到对不上的感觉（两种数法都没错，是口径不同）。
    range10Title: (baseText ? ('涨幅与名次都按【' + baseText + '】算（' + _pct2(pct) +
      '）；收盘后这个数会变，但选股与名次固定为早上那一刻。') : '') +
      '十日涨幅第 ' + (p.rank === null || p.rank === undefined ? '—' : p.rank) +
      ' 名（只算主板名次：创业板 / 科创板 / 北交所不占名次，所以它在屏幕上是第 ' +
      (p.rowNo === undefined || p.rowNo === null ? '—' : p.rowNo) + ' 行）｜' +
      (p.label || '在列次数未知') + ' = 这 10 个交易日里它出现在当日名单的次数' +
      '（含今天；1 次 = 首次在列，2 次 = 二次在列）' +
      // ★★ [DUAL-RANK 2026-10-24 用户口径] 悬停里把两套口径一次讲清。
      //   ⚠️ 只在【确实不同】时才写（§11 零噪声）：老调用方不传 pctMap ⇒ 两张名次表逐项相同
      //      ⇒ 悬停逐字回到加本功能之前的样子（⛔ 不拿一句「两套相同」去污染一条旧文案）；
      //      而且此时 baseText 本身就是「收盘口径（9:26 口径未读到）」，再写一段「收盘口径是第 N 名」
      //      等于同一句话说了两遍。
      //   §10：收盘口径下它【不占名次】这种情况必须写（那是一句新信息，不是重复）。
      (closeInfo && !closeInfo.same
        ? (closeInfo.rank === null
          ? '｜【复盘对照】同一只票在【收盘口径（现价）】下不占名次（非主板 / 缺十日涨幅）—— 屏幕上那一份也没有它。'
          : ('｜【复盘对照】同一只票在【收盘口径（现价）】是第 ' + closeInfo.rank + ' 名（' +
             _pct2(closeInfo.pct) + '） ⇒ 名次与竞价口径不同：这是同一批票在两个时刻' +
             '（早上 9:26 与现价）的排序差异，不是算错了。' +
             '选股永远用【竞价口径】那一份，这里的收盘名次只用于复盘对照。'))
        : '') +
      (inf.overlap
        ? ('｜叠加确认：它同时是上方【' + (inf.overlap.topic || '—') + '】题材块的买点 —— ' +
           '题材通道与市场通道选中同一只票，确定性更高，两处各显示一行')
        : ''),
    // ⚠️ 预置：finishBuyBlock 内部 _markHold 要读它（§6 与 _buildBlock 同一做法）
    aucShare: member ? _num(member.aucShare) : null,
    position: ''
  }];

  // ★★ [R29-TOPIC-GATE 2026-11-29 用户口径] 第二十九条追加闸门：候选所在题材
  //   【只数 < 4 **且** 平均竞价量比 < 25】⇒ 灰化不选；§10 特例（用户明确要求）：判不出 ⇒ 同样灰化。
  //   只数 ≥4 或 量比 ≥25 任一达标 ⇒ 照常选（是「两个都不达标才剔」，不是「两个都达标才买」）。
  const gateCnt = _num(inf.topicCnt);
  const gateAvg = _num(inf.topicAvgVr);
  let gateJudge = 'pass';
  if (gateCnt !== null && gateCnt >= R29_TOPIC_GATE_MIN_COUNT) gateJudge = 'pass';
  else if (gateAvg !== null && gateAvg >= TVRB_CASH_ALERT_AVG_VR) gateJudge = 'pass';
  else if (gateCnt !== null && gateAvg !== null) gateJudge = 'fail';
  else gateJudge = 'unknown';

  const weakText = (inf.weakTopics || []).map(function(w) {
    return '【' + w.topic + '】平均竞价量比 ' + w.avgText + ' ＜ ' + TVRB_CASH_ALERT_AVG_VR +
      '（' + (w.reasonText || '题材量比太小') + '）';
  }).join('；');
  // ★ [R10-926 2026-10-24] 每一只都带【涨幅 + 名次】（只列事实，便于用户逐只核对，⛔ 不下结论）
  // ★★ [DUAL-RANK 2026-10-24 用户口径] 括号里再并一个【收盘口径名次】（两套不同才写）——
  //   复盘时逐只对上号，⛔ 不用再去早盘竞价看板比对一遍。
  let closeDiffN = 0;
  const trailParts = (bk.trail || []).map(function(t) {
    const cs = _closeRankOf(inf.closeRankMap, t.name, t.rank);
    const csText = (cs && cs.rank !== null && !cs.same) ? ('（收盘口径第 ' + cs.rank + ' 名）') : '';
    if (csText) closeDiffN += 1;
    return '【第 ' + t.rank + ' 名 ' + t.name + ' ' + _pct2(t.pct) + csText + '】' +
      (t.reason ? t.reason : (t.label || '') + (t.cnt === 1 || t.cnt === 2 ? ' ⇒ 候选' : '（不是首次 / 二次在列）'));
  });
  const trailText = trailParts.join('；');
  const tierText = (bk.tier === 'first')
    ? '前十名里【有首次在列】⇒ 只选这一只（首次在列优先）'
    : '前十名里【没有可用的首次在列】⇒ 退到【二次在列】里取排名最靠前的这一只';
  const top1Text = inf.top1Name
    ? ('20日涨幅总龙一【' + inf.top1Name + '】（' + (inf.top1Topic || '—') + '）')
    : '20日涨幅总龙一';
  // ★★ [R10-STOCK-LEVEL 2026-10-24 用户口径] 同一只票在上方以「不开新仓」身份出现过
  //   （10-23 兆威机电 属工业4.0，题材平均量比 15.18 ＜ 25 ⇒ 整块灰化空仓）⇒ 必须讲清为什么还选它：
  //   本规则是【股票级】通道（从总市场选股），题材块灰化是【题材级】结论，两者互不否决
  //   ⇒ 同一只票会重复出现一次，这是设计如此（用户原话「上面是重复出现的兆威机电也是逻辑」）。
  const grayed = inf.grayed || null;
  // ★★ [R10-NOEXCLUDE 2026-10-24 第三次修正] 同一只票是上方某题材块的【买点】（10-20 海洋王 / 商业航天）
  //   ⇒ 两条通道叠加确认，⛔ 这不是「重复选错」，也⛔ 不许因为它已被选中就顺延到下一名。
  const overlap = inf.overlap || null;
  const dupText = grayed
    ? ('本股同时也在上方【' + (grayed.topic || '—') + '】题材块里（那一块已被改成【' +
       (grayed.tag || '不开新仓') + '】并灰化，照旧展示、不恢复）—— ' +
       '但本行不是按题材选的，是按【十日涨幅前十 + 在列次数 + 与总龙一不同题材】从全市场选的，' +
       '所以同一只票会重复出现一次。')
    : '';
  const overlapText = overlap
    ? ('本股同时是上方【' + (overlap.topic || '—') + '】题材块里的买点（' +
       (overlap.tag || '买') + '）—— 【题材通道】和【市场通道】同时选中了同一只票：' +
       '这是叠加确认（确定性更高），不是重复选错，也不用分成两只。' +
       '两处照旧各显示一行，看到两次不必担心。')
    : '';

  const block = {
    block: {
      topic: '十日周期候补 · ' + (topic || '—'),
      rank: null,          // ⛔ 不给圆点：本行不是题材排名
      count: null,
      yiziCount: null,
      // ★ [R10-YIZI-REPEAL 2026-11-16] 候补票是【从全市场十日涨幅榜】选的，很可能不属于今天入选的
      //   任何题材块 ⇒ 按名字在 list 里查不到 member；即便查到了，那条 member 也可能没有 aucPct
      //   ⇒ finishBuyBlock 的 _decorateAucBadge 反查不到竞价涨幅 ⇒ aucLimitUp 恒 false
      //   ⇒ 「竞价一字涨停 · 等下杀买」标签挂不上（用户明确要求候补一字票必须有这枚标签）。
      //   ⇒ 用池子里的 aucPct 补上（池子是同一份 9:26 竞价腿，§6 不引入第二套数据）；
      //     **只喂反查表**，⛔ 不参与任何判定、不改名次/涨幅。
      //   补位行（aucPct 缺失）仍然不补 —— §10 判不出就不标，⛔ 不猜。
      members: (function() {
        const base = member || null;
        const baseAuc = base ? _num(base.aucPct) : null;
        const poolAuc = _num(p.aucPct);
        if (baseAuc !== null) return [base];
        if (poolAuc === null) return base ? [base] : [];
        return [Object.assign(
          base || { name: name, code: String(p.code || '').trim() },
          { aucPct: poolAuc }
        )];
      })()
    },
    rankWord: '',
    pickRank: null,
    reason: '【第' + RANGE10_BACKUP_RULE_NO + '条】十日涨幅候补（★ 股票级通道：从全市场选股，不是选题材）：' +
      (weakText ? (weakText + ' ⇒ 该题材作废；') : '') +
      dupText + overlapText +
      '按「十日涨幅前十 + ' + (bk.tier === 'first' ? '首次在列' : '二次在列') + ' + 与' + top1Text +
      '不同题材」选出 ' + name + '（' + (topic || '—') + '，〔' + (baseText || '当日口径') +
      '〕十日涨幅 ' + _pct2(pct) +
      '，第 ' + p.rank + ' 名，' + (p.label || '') + '）—— 十日周期的新面孔。',
    mode: 'r10backup',
    ruleNo: RANGE10_BACKUP_RULE_NO,
    isCandidate: false,
    candidateTag: '',
    qualified: true,
    notQualifiedText: '',
    picks: picks,
    notes: [
      '【本规则的性质】科目【股票级】——从【总市场】选股，不参与题材排名、也不受题材量比门槛约束。' +
        '和「题材量比买点」是两条线：那条线先选题材再在题材里选股，这条线只认股票自己的三个条件' +
        '（十日涨幅前十 + 首次/二次在列 + 与 20日涨幅总龙一不同题材）。',
      '【候补怎么选】十日涨幅前 ' + (bk.topN || 10) + ' 名（只算主板名次，非主板不占名次）自上而下：' +
        '跳过题材未知的（判不出是否与总龙一同题材）→ 跳过与' + top1Text + '同类的 ⇒ ' + tierText + '。' +
        '⛔ 不会因为某只票【已经在题材块里当选】就跳过它 —— 那会把最强的票换成更弱的票' +
        '（10-20 事故：海洋王 29.51% 被跳过、换成京城股份 27.26%）。',
      grayed ? ('⚠️ ' + dupText) : '',
      overlap ? ('✅ ' + overlapText) : '',
      '⚠️ 为什么用十日涨幅而不是 20日涨幅：20 日老周期已经结束（总龙二次确认退潮），现在轮到【十日周期】 ——' +
        '龙头的量比都比题材大，十日周期的新面孔才是接下来的核心。20日涨幅列表里的老票会逐渐换成新票，' +
        '本看板 20日涨幅榜上的老面孔也会一天天被十日周期的新票替换掉（这是正常的周期切换，不是数据错乱）。',
      '十个名次去留（' + (baseText || '当日口径') + '，判定可追溯）：' + (trailText || '—') + '。' +
        // ★★ [DUAL-RANK 2026-10-24 用户口径] 括号里的收盘口径名次是什么，一句话交代清楚
        //   （§10：有差异就必须能解释，⛔ 不能让两个数字并排摆着却没人说明）。
        (closeDiffN > 0
          ? ('（括号里的「收盘口径第 N 名」= 同一只票在【收盘口径（现价）】下排第 N 名，' +
             '仅用于复盘对照；【选股与前面的名次一律用竞价口径（9:26）】。' +
             '两套对不上不是算错，是同一批票在早上 9:26 与现价两个时刻的排序差异。）')
          : ''),
      '⚠️ 窗口覆盖：' + (bk.coveredDays || 0) + ' / ' + (bk.windowDays || 10) +
        ' 个交易日有名单数据（在列次数 = 这 ' + (bk.coveredDays || 0) + ' 天里它出现在早盘竞价名单的几次）。'
    ].filter(function(s) { return !!s; })
  };

  // ① 客观数据 + 原始买点信号（同一份实现）
  finishBuyBlock(block, fOpts);
  // ② 覆盖动作标签为【十日涨幅候补买】
  (block.picks || []).forEach(function(row) {
    const rawTag = row.buyActionTag || '';
    const rawNote = row.actionNote || '';
    // ★★ [R29-TOPIC-GATE 2026-11-29 用户口径] 双不达标 / 判不出 ⇒ 已在上方灰化，⛔ 不能再覆盖成
    //   【十日涨幅候补买】（那就是「灰化着还买」的矛盾）。保留灰化标签与逐条原因，只清掉持有/仓位。
    if (row.range10TopicGate) {
      row.holdTag = '';
      row.position = '';
      return;
    }
    row.buyActionTag = RANGE10_BACKUP_TAG;
    row.buyActionTone = RANGE10_BACKUP_TONE;
    row.holdTag = '';       // 与「今天要买」互斥
    row.position = '';
    row.actionNote = '【第' + RANGE10_BACKUP_RULE_NO + '条 · 十日涨幅候补】' +
      (weakText ? (weakText + ' ⇒ 该题材【作废】；') : '') +
      (grayed ? ('⚠️ 本股在上方【' + (grayed.topic || '—') + '】题材块里已被改成【' +
        (grayed.tag || '不开新仓') + '】（题材量比不达标 ⇒ 那一块照旧灰化、不恢复）；' +
        '但本行是【股票级】通道另选出来的，不是那个题材块要买它 —— ') : '') +
      // ★ [R10-NOEXCLUDE 2026-10-24] 与题材通道叠加时也要在行内讲一句（用户会点开行看说明）
      (overlap ? ('✅ 本股同时是上方【' + (overlap.topic || '—') + '】题材块的买点 —— ' +
        '两条通道叠加确认（确定性更高），不是重复选错 —— ') : '') +
      '按「十日涨幅前十 + ' + (bk.tier === 'first' ? '首次在列' : '二次在列') + ' + 与' + top1Text +
      '不同题材」选出本股（〔' + (baseText || '当日口径') + '〕十日涨幅 ' + _pct2(pct) +
      '，第 ' + p.rank + ' 名，' + (p.label || '') + '）。' +
      (rawTag ? ('它的常规买点信号是【' + rawTag + '】——' + (rawNote || '')) : '') +
      ' 这是十日周期的新面孔买点（20日老周期已结束），不是题材量比买点。';
  });

  // 本看板平铺字段
  block.topic = '十日周期候补 · ' + (topic || '—');
  block.rank = null;
  block.count = null;
  block.yiziCount = null;
  block.avgVolRatio = null;
  block.avgVolRatioText = '';
  block.tier = 'r10backup';
  block.pickCount = 1;
  block.rangeText = '';
  block.skippedNames = [];
  block.isRange10Backup = true;

  // ★★ [R29-TOPIC-GATE 2026-11-29 用户口径] 必须【最后】落标签：
  //   `finishBuyBlock` 与上面的「候补买」覆盖都会重置它不认识的标签（否则灰化着还挂「候补买」）。
  //   只数 <4 且 量比 <25 ⇒ 灰化不选；§10 特例（用户明确要求）：判不出 ⇒ 同样灰化。
  if (gateJudge !== 'pass') {
    (block.picks || []).forEach(function(gp) {
      if (!gp || !gp.name) return;
      gp.buyActionTag = R29_TOPIC_GATE_NO_BUY_TAG;
      gp.buyActionTone = R29_TOPIC_GATE_TONE;
      gp.noBuyRowGray = true;
      gp.holdTag = '';
      gp.position = '';
      gp.range10TopicGate = gateJudge;
      gp.actionNote = '【第' + RANGE10_BACKUP_RULE_NO + '条 · 十日涨幅候补】候选【' + name + '】所在题材【' +
        (topic || '—') + '】' + (gateCnt === null ? '只数判不出' : (gateCnt + ' 只')) +
        '、平均竞价量比 ' + (gateAvg === null ? '判不出' : gateAvg.toFixed(2)) + ' ⇒ ' +
        (gateJudge === 'fail'
          ? ('只数 ＜ ' + R29_TOPIC_GATE_MIN_COUNT + ' 且 量比 ＜ ' + TVRB_CASH_ALERT_AVG_VR +
             '，两个常规阈值都不达标')
          : '数据判不出（§10：不知道达不达标，按用户要求灰化）') +
        ' ⇒ 本日【灰化不选】（⛔ 不替补、⛔ 不顺延）。';
    });
  }
  return block;
}

/**
 * ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条【弱势市场补涨票】独立买点块。
 *
 * 与第三十五 / 三十九条同一约定：它【不在 blocks 里】，视图必须渲染在灰化容器（.tvrb-buy-list.tvrb-ebb）
 * 【之外】—— 它是今天真要买的那一只，不能被父级 grayscale 吞掉。
 * 渲染形状照 `_buildTop30HuddleBlock`：只 1 只（seq: 1），member 取不到也照常出票（占比留空并说明）。
 *
 * @param {object} res judgeRange30WeakCatchup 的返回（status 必须 = 'hit'）
 * @param {Array} list 今日题材块（成员行 = 客观数据来源）
 * @param {object} fOpts finishBuyBlock 的入参（与常规块共用同一份，§6）
 * @returns {{block:object|null, reason:string}}
 */
export function _buildRange30WeakCatchupBlock(res, list, fOpts) {
  if (!res || res.status !== 'hit' || !res.pick) {
    return { block: null, reason: res ? String(res.status || '') : 'no-table' };
  }
  const p0 = res.pick;
  const name = String(p0.stock || '').trim();
  const member = _findMemberByName(list, name);
  const members = member ? [member] : [];
  const pctText = isFinite(Number(p0.pct)) ? Number(p0.pct).toFixed(2) + '%' : '—';
  const deltaText = (p0.delta === null || p0.delta === undefined || !isFinite(Number(p0.delta)))
    ? '—' : ((Number(p0.delta) > 0 ? '+' : '') + Number(p0.delta));
  const rankText = Number(p0.rank);
  const namesText = '【' + name + '】（' + (member && member.topic ? (member.topic + '，') : '') +
    '30日涨幅 ' + pctText + '，主板第 ' + rankText + ' 名，排名变化 ' + deltaText + '）';

  const picks = [{
    seq: 1,
    name: name,
    // 与第三十五条同一理由：⛔ 不用「市龙N」（那套是收盘口径），直接写「30日第 N 名」。
    dragonLabel: '30日第' + rankText + '名',
    dragonRank: null,
    pct: p0.pct,
    code: String(p0.code || (member && member.code) || '').trim(),
    pctText: pctText,
    aucShare: member ? _num(member.aucShare) : null,
    position: ''
  }];

  const block = {
    block: {
      topic: RANGE30_WEAK_CATCHUP_BLOCK_TOPIC,
      rank: null,
      count: null,
      yiziCount: null,
      members: members
    },
    rankWord: '',
    pickRank: null,
    reason: '当天市龙一【' + String(res.shilongName || '—') + '】30日涨幅（竞价口径）' +
      String(res.shilongPctText || '—') + ' ＜ ' + RANGE30_WEAK_LEADER_MAX + '% ⇒ 弱势市场（龙头只打宽度、高度不够）⇒ 从主板 ' +
      RANGE30_CATCHUP_RANK_FROM + '~' + RANGE30_CATCHUP_RANK_TO + ' 名里取排名变化 ≥ ' +
      RANGE30_CATCHUP_MIN_DELTA + ' 且名次最靠前的 1 只：' + namesText + '（28/29/30/31/32/35 条今天让路）。',
    mode: 'range30weakcatchup',
    ruleNo: RANGE30_WEAK_CATCHUP_RULE_NO,
    isCandidate: false,
    candidateTag: '',
    qualified: true,
    notQualifiedText: '',
    picks: picks,
    notes: [
      '⚠️ 本行【不是】题材选股的结果：它是第四十八条【弱势市场补涨票】—— 当天市龙一 30 日涨幅' +
        '（9:25 竞价口径）＜ ' + RANGE30_WEAK_LEADER_MAX + '% ⇒ 龙头只打宽度、高度不够 ⇒ 改选市场补涨的票。',
      '【怎么选】= ① 市龙一 30 日涨幅（竞价口径）＜ ' + RANGE30_WEAK_LEADER_MAX + '%；② 主板名次 ' +
        RANGE30_CATCHUP_RANK_FROM + '~' + RANGE30_CATCHUP_RANK_TO + ' 名里排名变化 ≥ ' + RANGE30_CATCHUP_MIN_DELTA + '；' +
        '③ 同时满足才触发；多只只取名次最靠前的那 1 只（本日 = ' + namesText + '）。',
      '⚠️ 命中时第二十八 / 二十九 / 三十 / 三十一 / 三十二 / 三十五条让路（不出票）；第三十七条续命不动；' +
        '第三十四条全场空仓更严优先。',
      '⚠️ 若常规题材块里有票在 ' + RANGE30_CATCHUP_RANK_FROM + '~' + RANGE30_CATCHUP_RANK_TO + ' 名范围内、但不是这一只 ⇒ 它灰化不买；不在 ' +
        RANGE30_CATCHUP_RANK_FROM + '~' + RANGE30_CATCHUP_RANK_TO + ' 名范围内的票原样照常可买（叠加显示）。',
      '⚠️ 不出现满足条件的票 ⇒ 本条不触发，按旧规则运行（⛔ 本条不是空仓通道）。'
    ].concat(member ? [] : [
      'ℹ️【占比留空的原因】' + name + ' 在当日【9:26 竞价指标行】里有 30 日涨幅与名次（本条据此选中它），' +
        '但它不在「本日入选题材块的成员名单」里 ⇒ 行上的【竞价占比】取不到值，留空显示（不影响本条结论）。'
    ]),
    topic: RANGE30_WEAK_CATCHUP_BLOCK_TOPIC,
    rank: null,
    count: null,
    yiziCount: null,
    avgVolRatio: null,
    avgVolRatioText: '',
    tier: RANGE30_WEAK_CATCHUP_TONE,
    pickCount: 0,
    rangeText: '',
    skippedNames: [],
    isRange30WeakCatchup: true
  };

  finishBuyBlock(block, fOpts);
  (block.picks || []).forEach(function(p) {
    const rawTag = p.buyActionTag || '';
    const rawNote = p.actionNote || '';
    p.buyActionTag = RANGE30_WEAK_CATCHUP_TAG;
    p.buyActionTone = RANGE30_WEAK_CATCHUP_TONE;
    p.holdTag = '';
    p.position = '';
    p.actionNote = range30WeakCatchupBuyNote(res, p0, rawTag, rawNote);
  });
  return { block: block, reason: '' };
}

/**
 * ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条【11~15 名内未选中 ⇒ 灰化不买】。
 *
 * 口径（用户逐字）：「如果题材块的票在 11-15 的范围，但是又不选中它，它就变成灰化；如果不是在
 * 11-15 范围，正常可以叠加，正常显示」。⇒ 只遍历【常规题材块】（与第三十九条同一范围），
 * 对主板名次在 11~15、且不是选中那只的【原本可买】行做覆盖式改写（已有更具体「不买」标签的行保留）。
 * ⛔ 不删票 / ⛔ 不替补 / ⛔ 不顺延 / ⛔ 不动客观数据；被灰化的票从 buyNames 剔除（铁律 4）。
 *
 * @param {object} out 计划对象
 * @param {object} res judgeRange30WeakCatchup 的返回（status = 'hit'）
 * @returns {{count:number, names:string[]}}
 */
export function _applyRange30WeakCatchupGray(out, res) {
  const r = { count: 0, names: [] };
  if (!out || !res || res.status !== 'hit' || !res.pick) return r;
  const pickName = String(res.pick.stock || '').trim();
  const byName = (res.byName instanceof Map) ? res.byName : new Map();
  const seen = new Set();
  const hitNames = new Set();

  (Array.isArray(out.blocks) ? out.blocks : []).forEach(function(b) {
    if (!b || typeof b !== 'object') return;
    const picks = Array.isArray(b.picks) ? b.picks : [];
    let grayInBlock = 0;
    picks.forEach(function(p) {
      if (!p || !p.name) return;
      const nm = String(p.name).trim();
      if (nm === pickName) return;
      const row = byName.get(nm);
      if (!row || row.main !== true) return;
      const rk = Number(row.rank);
      if (!isFinite(rk) || rk < RANGE30_CATCHUP_RANK_FROM || rk > RANGE30_CATCHUP_RANK_TO) return;
      if (!_isBuyablePick(p)) return;   // 已经是「不买」的行保留更具体的原因（§6 一把尺子）
      p.position = '';
      p.holdTag = '';
      p.buyActionTag = RANGE30_WEAK_CATCHUP_NO_BUY_TAG;
      p.buyActionTone = RANGE30_WEAK_CATCHUP_NO_BUY_TONE;
      p.noBuyRowGray = true;
      p.range30WeakGray = true;
      p.actionNote = range30WeakCatchupGrayNote(res, row, pickName);
      if (out.buyNames && typeof out.buyNames.delete === 'function') out.buyNames.delete(nm);
      grayInBlock++;
      if (!seen.has(nm)) {
        seen.add(nm);
        r.names.push(nm);
        hitNames.add(nm);
      }
    });
    if (grayInBlock > 0) {
      b.range30WeakGray = true;
      if (!Array.isArray(b.notes)) b.notes = [];
      b.notes.push('⚠️【第' + RANGE30_WEAK_CATCHUP_RULE_NO + '条 · 弱势市场补涨票】本题材块里主板 ' +
        RANGE30_CATCHUP_RANK_FROM + '~' + RANGE30_CATCHUP_RANK_TO + ' 名范围内的票未被新规则选中 ⇒ 灰化不买（' +
        grayInBlock + ' 只）；不在 ' + RANGE30_CATCHUP_RANK_FROM + '~' + RANGE30_CATCHUP_RANK_TO + ' 名范围内的票照常可买。');
    }
  });
  r.count = r.names.length;
  return r;
}

/**
 * ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径 · 铁律 4] 第四十八条卖点侧同步。
 * 买点侧把被让位的行灰化不买 ⇒ 卖点侧若原来标【持有】必须改成【补涨让位 · 走弱卖】+ 同一原因，
 * ⛔ 不能还写「持有」（与第四十六条 / 第四十七条同一范式）。
 *
 * @param {object} out 计划对象（已 buildSellPlan）
 * @param {object} res judgeRange30WeakCatchup 的返回
 * @param {{names:string[]}} grayRes `_applyRange30WeakCatchupGray` 的返回
 */
export function _applyRange30WeakCatchupSellSync(out, res, grayRes) {
  if (!out || !res || res.status !== 'hit' || !res.pick) return 0;
  const names = (grayRes && Array.isArray(grayRes.names)) ? grayRes.names : [];
  if (!names.length || !Array.isArray(out.sell)) return 0;
  const pickName = String(res.pick.stock || '').trim();
  const set = new Set(names.map(function(n) { return String(n || '').trim(); }).filter(Boolean));
  let count = 0;
  out.sell.forEach(function(g) {
    (g && Array.isArray(g.items) ? g.items : []).forEach(function(it) {
      if (!it || !it.name) return;
      const nm = String(it.name).trim();
      if (!set.has(nm) || nm === pickName) return;
      const row = range30WeakRowOf(res, nm);
      const old = String(it.actionNote || '').trim();
      it.sellActionTag = RANGE30_WEAK_CATCHUP_SELL_TAG;
      it.sellActionTone = 'sell';
      it.holdTag = '';
      it.range30WeakGray = true;
      it.actionNote = range30WeakCatchupSellNote(res, row || { stock: nm }, pickName,
        row ? row.rank : null, row ? row.delta : null) + (old ? ' ' + old : '');
      count++;
    });
  });
  return count;
}

/** 内部小工具：在 res.byName 里找行（避免本文件直接依赖 range30-weak-catchup 的区间辅助） */
function range30WeakRowOf(res, name) {
  const nm = String(name || '').trim();
  if (!nm || !res || !(res.byName instanceof Map)) return null;
  return res.byName.get(nm) || null;
}
