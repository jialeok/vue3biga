// single-ld-topic-ban.js — 第四十七条【题材龙一单日跌停 ⇒ 同题材连带灰化】
//
// 用户口径（2026-12-12，逐字）：
//   「4月9日，法尔胜作为20日竞价口径题材龙一，当天它根据46条因为单日跌停不买，作为题材龙不买变灰色，
//     会影响到同题材的选中的奥瑞德，所以奥瑞德也应该变灰色，就是连带关系，后者被连累」
//   「第一项添加下规则，连带关系，奥瑞德也受牵连，所以灰化」
//
// ══════════════════════════════════════════════════════════════════════════════════════
// 一句话：题材块的【20日竞价口径龙一】因第四十六条（单日跌停 + 次日低开）灰化不买 ⇒
//         同块其它【原本可买】的票连带灰化（后者的买点被前者连累，⛔ 不替补、⛔ 不顺延）。
//
// 触发（三条同时成立，缺一不可）：
//   ① 同一题材块内存在 `singleLimitDownNoBuy === true` 的行（第46条已判它不买）；
//   ② 该行就是本题材的【20日竞价口径题材龙一】= 该块 `top20Hits` 里 `rank20` 最小的那只
//      （⛔ 不是第三十八条的 30 日涨幅市龙一；用户口径写死「20日竞价口径题材龙一」）；
//   ③ 块内还有其它【原本可买】的行 ⇒ 这些行连带灰化。
//
// ⚠️ 与第46条的关系：【并列·延伸】——46 只灰龙一自己、47 灰同题材其它票。
//    46 的「⛔ 不替补 / 不顺延」仍成立（不换别的票顶替），本条不是替补，是连同灰化。
// ⚠️ 与第38条的关系：【并列】——38 触发源=30日市龙一偏离红线、47=20日题材龙一因46灰化；
//    同一行两条都命中时并列多枚标签（铁律 5），⛔ 不互相覆盖。
// ⚠️ 34 全场空仓时让位（空仓更严，本条零行为）。
//
// §10：`top20Hits` 读不到 / `rank20` 判不出 ⇒ 本条【判不出 ⇒ 不施加限制】并写说明，
//      ⛔ 绝不猜「没有题材龙一」；没有 46 灰行 ⇒ 与本条无关（不算判不出）。
//
// §2 分层：本文件只做纯判定 + 文案拼装，⛔ 不取数、⛔ 不碰 DOM、⛔ 不直接改 plan。

import { SINGLE_LD_TOPIC_RULE_NO } from './tvrb-constants.js';
import { SINGLE_LD_RULE_NO } from './single-limitdown-low-open.js';

/** 判定状态（只有这五种，别的写法不允许） */
export const SLD_TOPIC_STATUS_HIT = 'hit';                    // 命中：要连带灰
export const SLD_TOPIC_STATUS_NO_46 = 'no-46-gray';            // 块内没有46灰行 ⇒ 本条无关
export const SLD_TOPIC_STATUS_LEADER_UNKNOWN = 'leader-unknown'; // top20Hits / rank20 判不出（§10）
export const SLD_TOPIC_STATUS_NOT_LEADER = 'not-leader';       // 46 灰行不是 20 日题材龙一 ⇒ 不连带
export const SLD_TOPIC_STATUS_NO_OTHER = 'no-other-buyable';   // 龙一灰了但同块没有其它可买行

/** 数值化：空 / 非数 ⇒ null（⛔ 不返回 0） */
function _num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace('%', '').replace(/\+/g, '').trim());
  return isFinite(n) ? n : null;
}

/**
 * 判定一个题材块是否触发第四十七条。
 *
 * @param {object} opts
 * @param {string} [opts.topic] 题材名（只用于文案）
 * @param {Array<{name:string, rank20:number|string}>} [opts.top20Hits]
 *        该块【同题材20日涨幅前十】命中留痕（按 rank20 升序，见 tvrb-blocks 的 `top20Hits`）
 * @param {Array<object>} [opts.picks] 该块买点行（可带 `singleLimitDownNoBuy` / `noBuyRowGray`）
 * @param {(p:object)=>boolean} [opts.isBuyable] 「这一行原本能不能买」的判据（§6：由调用方注入 `_isBuyablePick`，⛔ 本文件不另写一份）
 * @returns {{hit:boolean, status:string, leader:string, rank20:number|null,
 *            others:string[], allBlocked:boolean}}
 */
export function judgeSingleLdTopicBan(opts) {
  const o = opts || {};
  const out = { hit: false, status: SLD_TOPIC_STATUS_NO_46, leader: '', rank20: null, others: [], allBlocked: false };
  const picks = Array.isArray(o.picks) ? o.picks.filter(function (p) { return p && String(p.name || '').trim(); }) : [];
  const gray46 = picks.filter(function (p) { return p.singleLimitDownNoBuy === true; });
  if (!gray46.length) return out;

  // ② 题材龙一 = 该块 top20Hits 里 rank20 最小的那只（用户口径写死 20 日竞价口径）
  const hits = Array.isArray(o.top20Hits) ? o.top20Hits.filter(function (h) { return h && String(h.name || '').trim(); }) : [];
  if (!hits.length) { out.status = SLD_TOPIC_STATUS_LEADER_UNKNOWN; return out; }
  let leader = null;
  let best = null;
  hits.forEach(function (h) {
    const r = _num(h.rank20);
    if (r === null) return;                       // §10 判不出，不猜
    if (best === null || r < best) { best = r; leader = String(h.name).trim(); }
  });
  if (!leader || best === null) { out.status = SLD_TOPIC_STATUS_LEADER_UNKNOWN; return out; }
  out.leader = leader;
  out.rank20 = best;

  const leaderGray = gray46.some(function (p) { return String(p.name).trim() === leader; });
  if (!leaderGray) { out.status = SLD_TOPIC_STATUS_NOT_LEADER; return out; }

  // ③ 同块其它【原本可买】的行（判据由调用方注入，§6 单一实现）
  const canBuy = (typeof o.isBuyable === 'function') ? o.isBuyable : function () { return true; };
  const others = picks.filter(function (p) {
    const nm = String(p.name).trim();
    if (nm === leader) return false;
    if (p.noBuyRowGray === true) return false;   // 已经灰的行保留更具体原因（铁律 5）
    return canBuy(p) !== false;
  }).map(function (p) { return String(p.name).trim(); });
  out.allBlocked = others.length === 0 && picks.some(function (p) {
    return String(p.name).trim() !== leader && p.noBuyRowGray === true;
  });
  out.others = others;
  if (!others.length) { out.status = SLD_TOPIC_STATUS_NO_OTHER; return out; }
  out.hit = true;
  out.status = SLD_TOPIC_STATUS_HIT;
  return out;
}

/**
 * 买点侧行内说明（唯一文案来源，买 / 卖两侧共用同一件事）。
 */
export function singleLdTopicBanNote(leader, topic, rank20) {
  const t = String(topic || '').trim();
  return '【第' + SINGLE_LD_TOPIC_RULE_NO + '条 · 题材龙一连带】本题材【' + (t || '—') +
    '】的【20日竞价口径题材龙一】' + (leader ? '【' + leader + '】' : '') +
    (rank20 !== null && rank20 !== undefined ? '（20日涨幅第 ' + rank20 + ' 名）' : '') +
    '今天因【第' + SINGLE_LD_RULE_NO +
    '条 · 单日跌停 · 次日竞价低开不买】已被灰化不买；' +
    '本股与它同题材，买点被它连累 ⇒ 今天也【不买】（只灰化显示，⛔ 不替补、⛔ 不顺延其它票）。';
}

/**
 * 卖点侧说明（铁律 4：买点侧说不买 ⇒ 卖点侧绝不能还标【持有】）。
 */
export function singleLdTopicBanSellNote(leader, topic) {
  const t = String(topic || '').trim();
  return '【第' + SINGLE_LD_TOPIC_RULE_NO + '条 · 题材龙一连带】本题材【' + (t || '—') +
    '】的20日竞价口径题材龙一' + (leader ? '【' + leader + '】' : '') +
    '今天因第46条（单日跌停 + 次日低开）已灰化不买，本股同题材被连累、买点侧今天也不买 ⇒ ' +
    '卖点侧不按「今天又进买点 ⇒ 持有」处理，手里有的走弱就卖。';
}
