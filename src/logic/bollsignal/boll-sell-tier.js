// ===========================================================================
// boll-sell-tier.js — BOLL 卖点侧「档位」（弱票 / 普通票 / 强势股）的唯一判定（Logic 层，纯函数）
//
// 用户口径（2026-12-28 背景文件逐条拍板）：
//   · 只作用于【卖点侧】（买点侧完全不动）；
//   · 判定顺序：先判弱票 → 再判强势股 → 其余普通票；
//   · 名次口径：10 / 20 / 30 日涨幅一律【9:26 竞价口径 · 只算主板】；
//   · 弱票  = 十日涨幅名次 > 10（不在前 10）⇒ B8 早卖（第 2 根起 1 根跌破下轨 / 9:40 兜底卖）；
//   · 强势股 = 30 日 且 20 日 且 10 日 名次都 ≤ 10 ⇒ B9 延长监控到收盘；
//   · 普通票 = 其余（含「十日前 10 但 30 日不在前 10」）⇒ 维持 B2/B4 → B6 → B7；
//   · §10 判不出（名次表未就绪 / 票不在表内 / 9:26 十日口径未读到）⇒ 按【普通票】保守处理
//     （⛔ 不判弱、不延长），绝不拿「没名次」冒充「不在前 10」。
//
// §6：本文件是档位判定的唯一实现；`tvrb-plan.js` 只负责把三份名次表喂进来并把结果写回卖点行。
// ===========================================================================

export const BOLL_SELL_TIER = {
    WEAK: 'weak',
    NORMAL: 'normal',
    STRONG: 'strong'
};

/** 档位中文名（UI 只读，不在模板里做业务判断） */
export function bollSellTierText(tier) {
    if (tier === BOLL_SELL_TIER.WEAK) return '弱票';
    if (tier === BOLL_SELL_TIER.STRONG) return '强势股';
    return '普通票';
}

function _rankOf(v) {
    const n = Number(v);
    return (Number.isFinite(n) && n > 0) ? n : null;
}

function _nameOf(v) {
    return String(v === null || v === undefined ? '' : v).trim();
}

/**
 * 【纯函数】按三份名次判定卖点档位。
 *
 * @param {{r10?: number|null, r20?: number|null, r30?: number|null}} ranks
 *        各周期名次（1 起）；null / undefined / 非正数 = 判不出（§10）
 * @returns {'weak'|'normal'|'strong'}
 */
export function resolveBollSellTier(ranks) {
    const r = ranks || {};
    const r10 = _rankOf(r.r10);
    const r20 = _rankOf(r.r20);
    const r30 = _rankOf(r.r30);
    // ① 先判弱票：十日在表内且排在前 10 之外 ⇒ 弱票（无护城河）
    if (r10 !== null && r10 > 10) return BOLL_SELL_TIER.WEAK;
    // ② 再判强势股：30 / 20 / 10 日名次【都在】前 10（三项缺一不可，缺项 = 判不出 ⇒ 不判强势）
    if (r10 !== null && r10 <= 10 && r20 !== null && r20 <= 10 && r30 !== null && r30 <= 10) {
        return BOLL_SELL_TIER.STRONG;
    }
    // ③ 其余（含名次判不出）⇒ 普通票（保守档）
    return BOLL_SELL_TIER.NORMAL;
}

/** 把 30 日名次列表（降序数组，下标+1 = 名次）转成 `Map<name, rank>` */
export function buildRank30Map(rankList) {
    const m = new Map();
    if (!Array.isArray(rankList)) return m;
    for (let i = 0; i < rankList.length; i++) {
        const row = rankList[i];
        const name = _nameOf(row && (row.stock || row.name));
        if (!name || m.has(name)) continue;
        m.set(name, i + 1);
    }
    return m;
}

/** 名次表取值：兼容 `Map<name, {rank}>` 与 `Map<name, rank>`；取不到 ⇒ null */
function _rankInMap(map, name) {
    if (!(map instanceof Map) || map.size === 0 || !name) return null;
    const hit = map.get(name);
    if (hit === null || hit === undefined) return null;
    if (typeof hit === 'object') return _rankOf(hit.rank);
    return _rankOf(hit);
}

/** 档位悬停说明（纯文案，UI 直接挂 title） */
export function bollSellTierTitle(tier, ranks) {
    const r = ranks || {};
    const r10 = _rankOf(r.r10);
    const r20 = _rankOf(r.r20);
    const r30 = _rankOf(r.r30);
    const fmt = function(n) { return n === null ? '—' : ('第 ' + n + ' 名'); };
    const rankText = '十日 ' + fmt(r10) + ' / 二十日 ' + fmt(r20) + ' / 三十日 ' + fmt(r30) +
        '（9:26 竞价口径·只主板）';
    if (tier === BOLL_SELL_TIER.WEAK) {
        return '弱票：' + rankText + '｜十日涨幅未进前 10（无护城河）⇒ 第 2 根起 1 根跌破下轨即卖；' +
            '9:40 仍无信号兜底卖；不进第二窗口';
    }
    if (tier === BOLL_SELL_TIER.STRONG) {
        return '强势股：' + rankText + '｜30/20/10 日涨幅均前 10 ⇒ 9:41 起延长监控到收盘' +
            '（连续 2 根上穿上轨 或 连续 2 根跌破下轨）；全天无信号尾盘最后一根卖';
    }
    return '普通票：' + rankText + '｜两窗口 9:30~9:50（B2/B4 → B6 → 无信号 9:50 兜底卖）';
}

/**
 * 【纯函数·就地写入】给卖点分组（`out.sell`）的每一行挂上 BOLL 档位字段：
 *   · `it.bollTier`       'weak' | 'normal' | 'strong'
 *   · `it.bollTierText`   '弱票' | '普通票' | '强势股'
 *   · `it.bollTierTitle`  悬停说明（含三个周期名次）
 *   · `it.bollRank10/20/30` 名次（number|null，§10 判不出为 null）
 *
 * ⛔ 只加字段，不改分组 / 不删行 / 不覆盖任何既有卖点动作。
 *
 * @param {Array<object>} sellGroups `buildSellPlan` 产出的分组数组
 * @param {object} sources
 *   · r10RankMap {Map<string,{rank}>|null} 十日涨幅 9:26 竞价口径名次（`r10Rank926`）
 *   · r20RankMap {Map<string,{rank}>|null} 二十日涨幅 9:26 竞价口径名次（`_aucBoard.rankMap`）
 *   · r30RankList {Array<{stock}>|null}   三十日涨幅 9:26 竞价口径榜（`_board30.rank`，下标+1）
 * @returns {{total:number, weak:number, normal:number, strong:number}}
 */
export function attachSellBollTier(sellGroups, sources) {
    const src = sources || {};
    const r10Map = (src.r10RankMap instanceof Map && src.r10RankMap.size > 0) ? src.r10RankMap : null;
    const r20Map = (src.r20RankMap instanceof Map && src.r20RankMap.size > 0) ? src.r20RankMap : null;
    const r30Map = buildRank30Map(src.r30RankList);
    const stat = { total: 0, weak: 0, normal: 0, strong: 0 };
    (Array.isArray(sellGroups) ? sellGroups : []).forEach(function(g) {
        (g && Array.isArray(g.items) ? g.items : []).forEach(function(it) {
            if (!it) return;
            const name = _nameOf(it.name);
            const ranks = {
                r10: _rankInMap(r10Map, name),
                r20: _rankInMap(r20Map, name),
                r30: _rankInMap(r30Map.size ? r30Map : null, name)
            };
            const tier = resolveBollSellTier(ranks);
            it.bollTier = tier;
            it.bollTierText = bollSellTierText(tier);
            it.bollTierTitle = bollSellTierTitle(tier, ranks);
            it.bollRank10 = ranks.r10;
            it.bollRank20 = ranks.r20;
            it.bollRank30 = ranks.r30;
            stat.total++;
            stat[tier]++;
        });
    });
    return stat;
}
