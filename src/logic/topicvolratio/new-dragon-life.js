// new-dragon-life.js — 第三十七条【新龙续命】（独立模块，⛔ 不并进 tvrb-blocks 的当天买通道）
//
// 用户口径（2026-11-28，逐条确认，原话）：
//   「1.范围对的空仓提醒日 2.标签是新龙续命 3.同日多票，原版可以分开，票重复不要紧，
//     这样就能相互印证，更加说明这只票的可靠性。简洁版可以合并成一只，并同时打上标签。
//     注意说明文字也一起写上。4.你说的优先级基本对的。」
//
// ── 一句话口径 ──────────────────────────────────────────────────────────────
//   **空仓日里，昨天买点侧真的买了、今天仍是所在题材龙一的票 ⇒ 续命买入**：
//     · 只认【第十九条空仓提醒】命中的日子（cashAlert.show）；
//     · 昨日「真的买了」= `collectBuyNames` 可买口径（灰行不算）；
//     · 今日「仍是龙一」= 买点侧 9:26 竞价口径龙位 rank === 1（与选股同一把尺子，§6）。
//
// ⛔ 不加「20 日内从未进前五」这个附加条件 —— 9/18 澳弘电子反例：进了前五后续也可以很强，
//    用户明确否决该方案，回到最初口径（准确率更高）。
//
// ── 三条硬约束（以后改这个文件先读这三条）──────────────────────────────────
//   ① **只认空仓提醒日**：`cashAlert.show` 不成立 ⇒ 整块不出现（零副作用）。
//   ② **昨日买过才算**：`prevBuyNames` 必须是 `collectBuyNames(上一交易日 plan)` 的结果；
//      读不到（null）⇒ 判不出 ⇒ 本块不出现并如实说明（§10，⛔ 不把「读不到」当「昨天没买」）。
//   ③ **两侧说明同步**：买点侧行内 `actionNote` + 卖点侧 `applyNewDragonLifeSellNote` 必须
//      讲同一件事（铁律 4：昨日已买、今日仍是龙一 ⇒ 续命持有，不是今天新开仓）。
//
// §2 分层：本文件只做纯数据加工（判定 + 文案拼装），⛔ 不取数、⛔ 不碰 DOM。

import {
  NEW_DRAGON_LIFE_RULE_NO,
  NEW_DRAGON_LIFE_TAG,
  NEW_DRAGON_LIFE_TONE,
  NEW_DRAGON_LIFE_BLOCK_TOPIC,
  NEW_DRAGON_LIFE_END_TAG,
  NEW_DRAGON_LIFE_END_NOTE,
  NEW_DRAGON_LIFE_DEV_WARN_RULE_NO,
  NEW_DRAGON_LIFE_DEV_WARN_TAG,
  NEW_DRAGON_LIFE_DEV_WARN_SEVERE_TAG,
  NEW_DRAGON_LIFE_DEV_WARN_TONE,
  NEW_DRAGON_LIFE_DEV_WARN_TITLE,
  NEW_DRAGON_LIFE_DEV_WARN_SEVERE_TITLE,
  NEW_DRAGON_LIFE_DEV_WARN_SUB,
  NEW_DRAGON_LIFE_DEV_WARN_BLOCK_TOPIC
} from './tvrb-constants.js';
import { _sameTopicLoose, _num } from './tvrb-utils.js';
import { formatRangePct, HOLD_TAG } from '../decision/decision-rules.js';
import {
  deviationRuleStage,
  deviationStageText,
  DEVIATION_SELL_TAG,
  DEVIATION_SELL_TONE
} from '../auction/deviation-rule-facts.js';

/**
 * 买点侧行内说明（唯一文案来源，买 / 卖两侧共用同一件事）。
 *
 * ★ 2026-12-10 用户口径（逐字）：「新龙续命那里我本意是，**只持有，不会当天买入的**……
 *   像竞价是 10% 已经到顶了，肯定要出的，一般 5% 就可以了」⇒
 *   这一行【不是买入信号】，是【持有 · 获利了结】提示：今天绝不新买，冲高就走。
 */
export const NEW_DRAGON_LIFE_NOTE =
  '昨日已在买点侧买入、今天它【仍然是所在题材的龙一】⇒ 龙头还在续命。' +
  '⚠️ 这一行【不是买入信号】：今天【绝不新开仓】，只持有；' +
  '竞价或盘中冲高就获利了结 —— 竞价涨停 ≈ +10% 已经到顶【必出】，一般冲到 +5% 左右就可以走。';

/** 数值格式：+91.24%（缺值不写） */
function _devPctText(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(String(v).replace(/[%,+\s]/g, ''));
  if (!isFinite(n)) return '';
  return (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
}

/** 第37条·b 的偏离值清单（10日 / 30日） */
function _devNumsText(fact) {
  const f = fact || {};
  const parts = [];
  const d10 = _devPctText(f.dev10);
  const d30 = _devPctText(f.dev30);
  if (d10) parts.push('10日偏离 ' + d10);
  if (d30) parts.push('30日偏离 ' + d30);
  return parts.join('、');
}

/** 第37条·b 买点行文案（唯一来源；卖点文案见下） */
export function newDragonLifeDevWarnNote(fact) {
  const st = deviationRuleStage(fact);
  const head = deviationStageText(fact) || '已触及交易所偏离红线';
  const nums = _devNumsText(fact);
  return '【第' + NEW_DRAGON_LIFE_DEV_WARN_RULE_NO + ' · ' +
    (st === 'severe' ? NEW_DRAGON_LIFE_DEV_WARN_SEVERE_TAG : NEW_DRAGON_LIFE_DEV_WARN_TAG) + '】' +
    '昨日买过、今天仍是所在题材的龙一，但官方偏离值（9:25 竞价口径）' + head +
    (nums ? '：' + nums : '') +
    ' ⇒ 今天【竞价就出】，不要等盘中反抽；不跑当天容易吃大面。';
}

/** 第37条·b 整框红色警告文案（块头 + 说明，含所有命中票） */
export function newDragonLifeDevBlockNote(items) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return '';
  const names = list.map(function (x) { return String((x && x.name) || '').trim(); })
    .filter(Boolean).join('、');
  const worst = list.some(function (x) { return x && x.stage === 'severe'; }) ? 'severe' : 'near';
  const fact = (list.find(function (x) { return x && x.stage === worst; }) || list[0]).fact;
  const head = deviationStageText(fact) || '已触及交易所偏离红线';
  const nums = _devNumsText(fact);
  return '❗【第' + NEW_DRAGON_LIFE_DEV_WARN_RULE_NO + '】' + names +
    ' 的官方偏离值（9:25 竞价口径）' + head +
    (nums ? '：' + nums : '') +
    ' ⇒ 今天【竞价就出】，不要等盘中反抽；不跑当天容易吃大面。';
}

/** 第37条·b 卖点行文案（与买点侧同源，铁律 4） */
export function newDragonLifeDevSellNote(fact) {
  const head = deviationStageText(fact) || '已触及交易所偏离红线';
  const nums = _devNumsText(fact);
  return '【第' + NEW_DRAGON_LIFE_DEV_WARN_RULE_NO + ' · ' + DEVIATION_SELL_TAG + '】' +
    '续命票官方偏离值（9:25 竞价口径）' + head + (nums ? '：' + nums : '') +
    ' ⇒ 卖点动作【' + DEVIATION_SELL_TAG + '】= 竞价就出，不要等收盘；不跑当天容易吃大面。';
}

/**
 * 在今日题材清单里反查一只票的成员行 + 所在题材名。
 *
 * 为什么不用 `buyDragonMap.get(name).topic` 兜底到底：龙位名册的字段以 `{rank,pct}` 为主，
 *   `topic` 在不同调用方不一定挂全；从 `list`（= 今日题材块，每块含 members）反查是确定性来源。
 * §10：查不到 ⇒ 成员行 / 题材名留空（⛔ 不拿别的票或 0 顶替），行上只显示名字与龙一。
 *
 * @param {Array} list 今日题材块数组（`[{topic, members:[{name,pct,code,isYizi,...}]}]`）
 * @param {string} name
 * @returns {{member:object|null, topic:string}}
 */
function _findMemberAndTopic(list, name) {
  const nm = String(name || '').trim();
  const arr = Array.isArray(list) ? list : [];
  for (let i = 0; i < arr.length; i++) {
    const b = arr[i];
    if (!b) continue;
    const ms = Array.isArray(b.members) ? b.members : [];
    for (let j = 0; j < ms.length; j++) {
      const m = ms[j];
      if (m && String(m.name || '').trim() === nm) {
        return { member: m, topic: String(b.topic || '').trim() };
      }
    }
  }
  return { member: null, topic: '' };
}

/**
 * 第三十七条判定 + 买点块组装（纯函数，⛔ 不取数）。
 *
 * @param {object} opts
 * @param {boolean} opts.cashAlertShow 今天是否命中第十九条【空仓提醒】
 * @param {Array<string>|Set<string>|null} opts.prevBuyNames
 *        上一交易日买点侧【真的买了】的股票名（`collectBuyNames` 产出）；null/undefined = 未知
 * @param {Map} opts.buyDragonMap 买点侧 9:26 竞价口径龙位名册（`{rank,pct,topic?}`）
 * @param {Array} opts.list 今日题材块（反查成员行 / 题材名）
 * @param {Set<string>|null} [opts.skipBuyNames] 连续停牌买不进名单（停牌不选）
 * @param {Array<string>} [opts.prevBannedTopics] 昨日二次确认退潮的题材（第二十六条）—— 命中即让路
 * @param {(raw:string)=>string} [opts.coreRes] 题材大类归一（与其它规则同一把尺子）
 * @param {string} [opts.date] 今日日期（写进文案，便于复盘）
 * @param {string} [opts.prevDate] 上一交易日（写进文案）
 * @returns {{block:object|null, reason:string, names:string[]}}
 *          `block` 非空 = 今天有续命票；`reason` 说明为什么没有（no-cash-alert / no-prev / no-hit）
 */
export function buildNewDragonLifeBlock(opts) {
  const o = opts || {};
  if (o.cashAlertShow !== true) return { block: null, reason: 'no-cash-alert', names: [], ended: [] };
  // ② 昨日买点侧未知 ⇒ 判不出（§10：⛔ 不把「读不到」当「昨天没买」）
  const prevArr = (o.prevBuyNames && typeof o.prevBuyNames.forEach === 'function')
    ? Array.from(o.prevBuyNames)
    : (Array.isArray(o.prevBuyNames) ? o.prevBuyNames : null);
  if (!prevArr) return { block: null, reason: 'no-prev', names: [], ended: [] };

  // ★★ [LIFE-ONE-DAY 2026-12-11 用户口径] 续命【只续一天】：
  //   昨天已经是续命票（昨天并没有真买入，按规则昨天冲高就出了）⇒ 今天不得再续命。
  //   来源 = 上一交易日存档里的 `newDragonLife.picks`（由 composable 读档后传进来）。
  //   undefined / null = 调用方没接这条输入（旧调用 / 单测桩）⇒ 不施加限制，保持原行为。
  const lifeRaw = (o.prevLifeNames && typeof o.prevLifeNames.forEach === 'function')
    ? Array.from(o.prevLifeNames)
    : (Array.isArray(o.prevLifeNames) ? o.prevLifeNames : null);
  const life = lifeRaw ? new Set(lifeRaw.map(function (x) { return String(x || '').trim(); })) : null;
  const ended = [];

  const dm = (o.buyDragonMap instanceof Map) ? o.buyDragonMap : new Map();
  const list = Array.isArray(o.list) ? o.list : [];
  const skip = (o.skipBuyNames instanceof Set) ? o.skipBuyNames : null;
  const banned = Array.isArray(o.prevBannedTopics) ? o.prevBannedTopics.filter(function (t) { return !!t; }) : [];
  const coreRes = (typeof o.coreRes === 'function') ? o.coreRes : null;
  const dText = String(o.date || '').trim();
  const pText = String(o.prevDate || '').trim();

  const seen = new Set();
  const picked = [];
  prevArr.forEach(function (raw) {
    const name = String(raw || '').trim();
    if (!name || seen.has(name)) return;
    seen.add(name);
    // ★ [LIFE-ONE-DAY] 昨天已经续命过 ⇒ 今天不再续命（记进 ended，交给卖点侧改「不再持有」）
    if (life && life.has(name)) { ended.push(name); return; }
    // 停牌不选（连续停牌第 2 天及以上，买不进）
    if (skip && skip.has(name)) return;
    const d = dm.get(name);
    const rank = (d && d.rank) ? Number(d.rank) : null;
    // 今日必须仍是所在题材龙一
    if (rank !== 1) return;
    const found = _findMemberAndTopic(list, name);
    const topic = found.topic || String((d && d.topic) || '').trim();
    // 优先级 26 > 37：昨日二次确认退潮的题材今天禁入 ⇒ 本条让路
    if (banned.length > 0) {
      let isBanned = false;
      banned.forEach(function (bt) {
        if (_sameTopicLoose(topic, bt, coreRes)) isBanned = true;
      });
      if (isBanned) return;
    }
    const m = found.member || null;
    const pct = m ? _num(m.pct) : ((d && d.pct !== undefined) ? _num(d.pct) : null);
    const p = {
      seq: picked.length + 1,
      name: name,
      dragonLabel: '龙一',
      dragonRank: 1,
      pct: pct,
      pctText: formatRangePct(pct),
      code: String((m && m.code) || '').trim(),
      // 竞价口径字段：给 annotateAuctionYizi / 装饰器读（与其它买点行同形，⛔ 少一枚会漏标签）。
      // §10：成员行没有的值一律留 null（⛔ 不用 0 或上一帧的脏值冒充）。
      aucPct: m ? _num(m.aucPct) : null,
      // 竞价一字涨停的权威判据：成员行已判过就直接落 true（annotateAuctionYizi 优先读它，§6）。
      aucLimitUp: (m && m.isYizi === true) ? true : ((m && m.isYizi === false) ? false : undefined),
      // ⚠️ 预置 aucShare：装饰器 / finish 类逻辑会读它（与其它买点行同形，避免少一枚标签）
      aucShare: m ? _num(m.aucShare) : null,
      position: '',
      buyActionTag: NEW_DRAGON_LIFE_TAG,
      buyActionTone: NEW_DRAGON_LIFE_TONE,
      // ★★ [NEWDRAGON-HOLD-ONLY 2026-12-10 用户口径] 只持有、绝不买入：
      //   `holdOnly` 让「竞价一字涨停 · 等下杀买」那枚【买入】标签不再挂到这一行
      //   （annotateAuctionYizi 读到 true 直接跳过）—— 4-15 华远控股就是竞价涨停的持有票，
      //   屏幕上不该出现「等下杀买」这种买入提示。
      holdOnly: true,
      actionNote: '【第' + NEW_DRAGON_LIFE_RULE_NO + '条 · ' + NEW_DRAGON_LIFE_TAG + '】' + NEW_DRAGON_LIFE_NOTE +
        (pText ? ('（昨日买点侧 = ' + pText + '）') : '')
    };
    // ⛔ 这里【不再】挂 `waitBuyTag`（旧实现会挂「竞价一字涨停 · 等下杀买」）：
    //   那是买入提示，与「只持有、冲高就出」正面矛盾（2026-12-10 用户报障）。
    picked.push(p);
  });

  if (picked.length === 0) return { block: null, reason: 'no-hit', names: [], ended: ended };

  const names = picked.map(function (p) { return p.name; });
  const _lifeNotes = ended.length
    ? ['⚠️【第' + NEW_DRAGON_LIFE_RULE_NO + '条 · 续命只续一天】' + ended.join('、') +
       ' 昨天已经续命过（昨天没有真买入）⇒ 按规则昨天冲高就该出，今天【不再续命】；' +
       '卖点侧同步改成【' + NEW_DRAGON_LIFE_END_TAG + '】，不再标【持有】。']
    : [];
  const block = {
    // 决策看板「题材头」形状：本块不是题材排名 ⇒ 不给圆点 / 数量（§10 不拿 0 冒充）
    block: {
      topic: NEW_DRAGON_LIFE_BLOCK_TOPIC,
      rank: null,
      count: null,
      yiziCount: null,
      members: []
    },
    mode: 'new-dragon-life',
    ruleNo: NEW_DRAGON_LIFE_RULE_NO,
    reason: '今天建议空仓（第一题材平均竞价量比 < 25），但这 ' + picked.length +
      ' 只是昨日买点侧已经买过、今天仍是所在题材龙一的票 ⇒ 龙头还在续命 ⇒ 继续持有。',
    picks: picked,
    notes: _lifeNotes.concat([
      NEW_DRAGON_LIFE_NOTE,
      '名单来源：上一交易日（' + (pText || '—') + '）买点侧【真的买了】的票（灰行不算）' +
      ' ∩ 今天【仍是所在题材龙一】（9:26 竞价口径）；停牌不选、竞价一字照选。',
      '让路：昨天二次确认退潮的题材今天禁入（第二十六条）；越红线 / 逼近红线（三十四 / 三十六）优先级更高。' +
      '同一只票若也被第三十 / 三十一 / 三十五条选中，会各占一行、各带自己的标签（来源不同，相互印证）。'
    ]),
    qualified: true,
    pickCount: picked.length,
    isNewDragonLife: true,
    newDragonLifeDate: dText,
    ended: ended
  };
  return { block: block, reason: 'hit', names: names, ended: ended };
}

/**
 * ★★ [NEWDRAGON-HOLD 2026-12-10 用户口径] 第三十七条的【显示层叠加】：
 *   历史日读的是定稿存档（当时的标签还是【新龙续命】+ 竞价一字时挂着【竞价一字涨停 · 等下杀买】），
 *   用户打开 4-15 华远控股看到的仍是旧 UI ⇒ 必须在上屏前把这一块的行【统一改写】成
 *   「只持有 · 冲高就出」：换标签 / 换配色 / 清掉一字买入提示 / 重写说明。
 *   ⛔ 不改存档、⛔ 不改选股（只改这一块展示的票行文案）、⛔ 不动别的块。
 */
export function applyNewDragonLifeOverlay(plan, opts) {
  if (!plan || typeof plan !== 'object') return plan;
  const src = plan.newDragonLife || (plan.buy && plan.buy.newDragonLife);
  if (!src || !Array.isArray(src.picks) || src.picks.length === 0) return plan;

  // ★★ [LIFE-ONE-DAY 2026-12-11] 历史日也要遵守「续命只续一天」：
  //   10-29 的存档里 上海九百 仍是续命（当时没有这条限制）⇒ 上屏前把它从续命块里摘掉，
  //   并把卖点侧那一行从【持有】改成【续命结束 · 不再持有】。
  const o = opts || {};
  const lifeRaw = (o.prevLifeNames && typeof o.prevLifeNames.forEach === 'function')
    ? Array.from(o.prevLifeNames)
    : (Array.isArray(o.prevLifeNames) ? o.prevLifeNames : null);
  const life = lifeRaw
    ? new Set(lifeRaw.map(function (x) { return String(x || '').trim(); }))
    : null;
  const dropNames = [];
  const remainRaw = life
    ? src.picks.filter(function (p) {
      const nm = String((p && p.name) || '').trim();
      if (life.has(nm)) { dropNames.push(nm); return false; }
      return true;
    })
    : src.picks;

  const picks = remainRaw.map(function (p) {
    if (!p || typeof p !== 'object') return p;
    const oldNote = String(p.actionNote || '');
    const tail = /（昨日买点侧 = .*?）/.exec(oldNote);
    const np = Object.assign({}, p);
    np.buyActionTag = NEW_DRAGON_LIFE_TAG;
    np.buyActionTone = NEW_DRAGON_LIFE_TONE;
    np.holdOnly = true;
    np.auctionYiziTag = '';          // ⛔ 清掉「竞价一字涨停 · 等下杀买」这种买入提示（4-15 华远控股）
    np.waitBuyTag = '';
    np.actionNote = '【第' + NEW_DRAGON_LIFE_RULE_NO + '条 · ' + NEW_DRAGON_LIFE_TAG + '】' +
      NEW_DRAGON_LIFE_NOTE + (tail ? tail[0] : '');
    return np;
  });

  const out = Object.assign({}, plan);
  if (dropNames.length) {
    out.newDragonLifeEnded = (Array.isArray(plan.newDragonLifeEnded) ? plan.newDragonLifeEnded : []).concat(dropNames);
    _markEndedSellRows(out, dropNames);
  }

  if (picks.length === 0) {
    // 全部被「只续一天」摘掉 ⇒ 整块消失（今天没有续命票）
    out.newDragonLife = null;
    if (plan.buy && typeof plan.buy === 'object') {
      out.buy = Object.assign({}, plan.buy);
      // ⚠️ 存档里 `plan.newDragonLife` 与 `plan.buy.newDragonLife` 是两份独立对象（JSON 各存一份），
      //   ⛔ 不能按引用相等判断，必须一并清掉，否则视图那条兜底路径还会把旧的续命块渲染出来。
      out.buy.newDragonLife = null;
    }
    return out;
  }

  const _notes = (Array.isArray(src.notes) ? src.notes : []).concat(dropNames.length
    ? ['⚠️【第' + NEW_DRAGON_LIFE_RULE_NO + '条 · 续命只续一天】' + dropNames.join('、') +
       ' 昨天已经续命过 ⇒ 今天不再续命（昨天按规则冲高就该出）；卖点侧已改为【' +
       NEW_DRAGON_LIFE_END_TAG + '】。']
    : []);
  const nb = Object.assign({}, src, {
    picks: picks,
    topic: NEW_DRAGON_LIFE_BLOCK_TOPIC,
    pickCount: picks.length,
    notes: _notes
  });
  out.newDragonLife = nb;
  if (plan.buy && typeof plan.buy === 'object') {
    out.buy = Object.assign({}, plan.buy);
    out.buy.newDragonLife = nb;
  }
  return out;
}

/**
 * ★★ [LIFE-DEV-WARN 2026-12-15 用户口径] 第三十七条·b 的【显示层】叠加：
 *   续命票当天官方偏离值（9:25 竞价口径）为 near / severe ⇒
 *   整框红色 + 感叹号「竞价就出」，卖点侧同票同步【异动卖】。
 *
 * ⛔ 仅显示层：不改存档、不改选股结论、不改 buyNames / pickCount；
 *   用 `devFacts.auto`（恒竞价口径），⛔ 不用面板当前展示口径（收盘 toggle 不影响本条）。
 *   08-26 神奇制药这种被「续命只续一天」提前摘掉的块（newDragonLife=null）不会在这里复活。
 *
 * @param {object} plan 已过 applyNewDragonLifeOverlay 的显示 plan
 * @param {Map<string,object>|null} devFacts 竞价口径的 name → fact（`_dev.devFacts.auto`）
 * @returns {object} 新 plan；无命中时原样返回
 */
export function applyNewDragonLifeDeviationWarning(plan, devFacts) {
  if (!plan || typeof plan !== 'object') return plan;
  const src = plan.newDragonLife || (plan.buy && plan.buy.newDragonLife);
  if (!src || !Array.isArray(src.picks) || src.picks.length === 0) return plan;
  const facts = (devFacts instanceof Map) ? devFacts : null;
  if (!facts || facts.size === 0) return plan;

  const warnNames = new Set();
  const warnItems = [];
  const picks = src.picks.map(function (p) {
    if (!p || !p.name) return p;
    const nm = String(p.name).trim();
    const f = facts.get(nm);
    const st = deviationRuleStage(f);
    if (!st) return p;
    warnNames.add(nm);
    warnItems.push({ name: nm, stage: st, fact: f });
    return Object.assign({}, p, {
      buyActionTag: st === 'severe'
        ? NEW_DRAGON_LIFE_DEV_WARN_SEVERE_TAG
        : NEW_DRAGON_LIFE_DEV_WARN_TAG,
      buyActionTone: NEW_DRAGON_LIFE_DEV_WARN_TONE,
      lifeDevWarn: true,
      lifeDevWarnStage: st,
      devRuleStage: st,
      noBuyRowGray: false,
      actionNote: newDragonLifeDevWarnNote(f)
    });
  });
  if (warnNames.size === 0) return plan;

  const worstStage = warnItems.some(function (x) { return x.stage === 'severe'; })
    ? 'severe'
    : 'near';
  const blockNote = newDragonLifeDevBlockNote(warnItems);
  // ⛔ 警告态不能再留「冲高就出」的旧说明 —— 模板会整框改成竞价就出。
  const keptNotes = (Array.isArray(src.notes) ? src.notes : []).filter(function (n) {
    return !String(n || '').includes('冲高');
  });
  const notes = [blockNote].concat(keptNotes);
  const nb = Object.assign({}, src, {
    picks: picks,
    pickCount: picks.length,
    notes: notes,
    devWarn: true,
    devWarnStage: worstStage,
    devWarnTitle: worstStage === 'severe'
      ? NEW_DRAGON_LIFE_DEV_WARN_SEVERE_TITLE
      : NEW_DRAGON_LIFE_DEV_WARN_TITLE,
    devWarnSub: NEW_DRAGON_LIFE_DEV_WARN_SUB,
    devWarnNote: blockNote,
    devWarnRuleNo: NEW_DRAGON_LIFE_DEV_WARN_RULE_NO,
    devWarnNames: Array.from(warnNames),
    reason: '⚠️ 官方偏离值（9:25 竞价口径）逼近/达到交易所红线 ⇒ 续命票今天【竞价就出】，不再等盘中反抽。',
    block: Object.assign({}, src.block, { topic: NEW_DRAGON_LIFE_DEV_WARN_BLOCK_TOPIC }),
    ruleNo: NEW_DRAGON_LIFE_DEV_WARN_RULE_NO
  });
  const out = Object.assign({}, plan, { newDragonLife: nb });
  if (plan.buy && typeof plan.buy === 'object') {
    out.buy = Object.assign({}, plan.buy, { newDragonLife: nb });
  }
  if (Array.isArray(plan.sell)) {
    out.sell = plan.sell.map(function (g) {
      if (!g || !Array.isArray(g.items)) return g;
      const items = g.items.map(function (it) {
        if (!it || !it.name) return it;
        const nm = String(it.name).trim();
        if (!warnNames.has(nm)) return it;
        const f = facts.get(nm);
        const st = deviationRuleStage(f);
        if (!st) return it;
        return Object.assign({}, it, {
          sellActionTag: DEVIATION_SELL_TAG,
          sellActionTone: DEVIATION_SELL_TONE,
          buyActionTag: '',
          holdTag: '',
          devRuleStage: st,
          actionNote: newDragonLifeDevSellNote(f)
        });
      });
      return Object.assign({}, g, { items: items });
    });
  }
  return out;
}

/**
 * 卖点侧「续命结束」改写（显示层与规则层共用）：
 *   把卖点行从【持有】改成【续命结束 · 不再持有】，并前置说明。
 *   ⛔ 不删行、不改分组、不动客观数据；更高优先级（异动卖）已改写的行不动。
 */
function _markEndedSellRows(out, names) {
  if (!out || !Array.isArray(out.sell) || out.sell.length === 0) return 0;
  const set = new Set((names || []).map(function (x) { return String(x || '').trim(); }));
  if (set.size === 0) return 0;
  const sell = out.sell.map(function (g) {
    if (!g || !Array.isArray(g.items)) return g;
    const items = g.items.map(function (it) {
      if (!it || !it.name || !set.has(String(it.name).trim())) return it;
      if (it.devRuleStage) return it;
      const np = Object.assign({}, it);
      np.sellActionTag = NEW_DRAGON_LIFE_END_TAG;
      np.sellActionTone = 'sell';
      np.holdTag = '';
      np.actionNote = NEW_DRAGON_LIFE_END_NOTE +
        (String(it.actionNote || '').trim() ? (' ' + String(it.actionNote)) : '');
      return np;
    });
    return Object.assign({}, g, { items: items });
  });
  out.sell = sell;
  return set.size;
}

/**
 * 卖点侧说明同步（铁律 4）：续命那几只票在卖点侧要继续标【持有】，并写明为什么。
 *
 * ⛔ 只改【说明 / 持有标签】，⛔ 不动分组、不改客观数据、不删行；
 *    它们在 `buyNames` 里（由 plan 层加进去），`buildSellPlan` 本来就会标【持有】，
 *    这里补的是「为什么持有 = 新龙续命」，避免用户看到「持有」却不知道为什么。
 *
 * @param {object} out 计划对象（`out.sell` 已产出）
 * @returns {number} 被改写说明的行数
 */
export function applyNewDragonLifeSellNote(out) {
  if (!out || !Array.isArray(out.sell) || out.sell.length === 0) return 0;
  // ★ [LIFE-ONE-DAY] 昨天续命、今天不再续命的票 ⇒ 卖点侧从【持有】改成【续命结束 · 不再持有】
  const ended = Array.isArray(out.newDragonLifeEnded) ? out.newDragonLifeEnded : [];
  let n = ended.length ? _markEndedSellRows(out, ended) : 0;
  if (!out.newDragonLife || !Array.isArray(out.newDragonLife.picks)) return n;
  const endedSet = new Set(ended.map(function (x) { return String(x || '').trim(); }));
  const names = new Set(out.newDragonLife.picks.map(function (p) { return String((p && p.name) || '').trim(); })
    .filter(function (x) { return !endedSet.has(x); }));
  if (names.size === 0) return n;
  let cnt = 0;
  out.sell.forEach(function (g) {
    (g && Array.isArray(g.items) ? g.items : []).forEach(function (it) {
      if (!it || !it.name) return;
      if (!names.has(String(it.name).trim())) return;
      // ⛔ 更高优先级已经改写过的行（第三十六条「异动卖」/ 逼近红线）不再追加续命说明 ——
      //   那一行的动作是「今天必须出掉」，与「续命持有」正面矛盾（优先级 36 > 37）。
      if (it.devRuleStage) return;
      const lead = '【第' + NEW_DRAGON_LIFE_RULE_NO + '条 · ' + NEW_DRAGON_LIFE_TAG + '】' + NEW_DRAGON_LIFE_NOTE +
        '卖点侧动作 = 【' + HOLD_TAG + '】但【冲高就出】：昨天已经买过、今天仍在买点里 ⇒ 不是今天新开仓；' +
        '竞价涨停（≈ +10%）必出，一般 +5% 左右就可以获利了结。';
      it.actionNote = String(it.actionNote || '').trim()
        ? (lead + ' ' + String(it.actionNote))
        : lead;
      cnt++;
    });
  });
  return n + cnt;
}
