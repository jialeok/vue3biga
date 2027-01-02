<!--
  BollSignalBadge.vue — 「题材量比」买点/卖点行的 1 分钟 BOLL 信号进度标签

  用户口径（2026-12-26）：
    · 买点侧：第一次连续 2 分钟收盘价【下破下轨】= 买入信号（标签红色）；
    · 卖点侧：第一次连续 2 分钟收盘价【上穿上轨】= 卖出信号（标签绿色）；
    · 只看 09:30~09:40；没出现信号也要显示进度（监控中 / 未触发 / 等待次日）；
    · 点击标签展开「信号规则 + 美国线 + BOLL 副图 + 成交量」；
    · 独立进度：本组件自己的请求/状态，不参与题材量比看板加载进度。

  §21：模板只读 state 与预拼好的文案，不做阈值判断。
-->
<template>
  <span
    class="boll-badge"
    :class="badgeClass"
    :title="badgeTitle"
    role="button"
    tabindex="0"
    @click.stop="onClick"
    @keydown.enter.stop.prevent="onClick"
  >
    <i class="boll-badge-dot" />
    <span class="boll-badge-text">{{ badgeText }}</span>
  </span>
</template>

<script setup>
import { computed } from 'vue';
import { useBollSignal, useBollSignalUI } from '../../composables/useBollSignal.js';

const props = defineProps({
  /** 6 位股票代码 */
  code: { type: String, required: true },
  /** 股票名（只用于 title / 面板标题） */
  name: { type: String, default: '' },
  /** 买点侧 = buy（下破下轨）；卖点侧 = sell（上穿上轨） */
  role: { type: String, default: 'buy' },
  /** 当前看板日期 YYYY-MM-DD（买点「次日买」由本组件内部换算成次日） */
  tradeDate: { type: String, default: '' },
  /** 买点侧是否为「次日买」（股票名带删除符的那只） */
  isNextDayBuy: { type: Boolean, default: false },
  /** 卖点侧档位：weak=弱票 / normal=普通票 / strong=强势股（2026-12-28 v2.0；买点侧忽略） */
  stockTier: { type: String, default: '' }
});

const { key, state } = useBollSignal(function() {
  return {
    code: props.code,
    name: props.name,
    role: props.role,
    tradeDate: props.tradeDate,
    isNextDayBuy: props.isNextDayBuy,
    tier: props.stockTier
  };
});
const { toggleBollOpen, isBollOpen } = useBollSignalUI();

const badgeText = computed(function() {
  const s = state.value;
  if (!s) return '…';
  if (s.status === 'triggered' && s.signal) {
    return (props.role === 'sell' ? '卖点' : '买点') + ' ' + s.signal.timeText;
  }
  if (s.status === 'monitoring') {
    const m = String(s.progressText || '').match(/已到\s*(\d{1,2}:\d{2})/);
    return m ? '监控 ' + m[1] : '监控中';
  }
  if (s.status === 'waiting') {
    return props.isNextDayBuy ? '等待次日' : '等待开盘';
  }
  // ★ [BOLL-LIMIT-UP-GATE 2027-01-02 用户口径 · B10] 买点信号落在涨停价（此刻买不进）
  //   ⇒ 不直接标买入，改标「涨停价·看开板」提示自行决定（等盘中观察，开板符合条件可下杀买）
  if (s.status === 'limit-up') return '涨停价·看开板';
  if (s.status === 'manual') return props.role === 'sell' ? '自行卖出' : '自行决定';
  if (s.status === 'no-signal') return '未触发';
  if (s.status === 'no-data') return '无数据';
  if (s.status === 'error') return '读取失败';
  return '…';
});

const badgeClass = computed(function() {
  const s = state.value || {};
  const status = s.status || 'loading';
  return [
    'boll-badge-' + (props.role === 'sell' ? 'sell' : 'buy'),
    'boll-badge-status-' + status,
    { 'boll-badge-open': isBollOpen(key.value) }
  ];
});

const badgeTitle = computed(function() {
  const s = state.value || {};
  const rule = s.ruleText || (props.role === 'sell'
    ? '卖点：普通票 B2/B4 → B6 → B7；弱票 B8（第2根起1根跌破下轨 / 9:40兜底）；强势股 B9（9:41起延长监控到收盘）'
    : '买点：第一次 1 根收盘价下破下轨（B1）/ 前5根后首次跌破中轨（B3）/ 第3根起连续2根上穿上轨（B5）；买点闸门（B10）：信号落在涨停价（此刻买不进）⇒ 不直接标买入，自行决定：等盘中观察，若开板符合条件可下杀买');
  return (props.name ? props.name + '｜' : '') + rule + '｜' + (s.progressText || '读取中…') + '｜点击查看图表';
});

function onClick() {
  if (!key.value) return;
  toggleBollOpen(key.value);
}
</script>

<style scoped>
.boll-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 14px;
  padding: 0 4px;
  border: 1px solid #e2e8f0;
  border-radius: 3px;
  background: #f8fafc;
  color: #64748b;
  font-size: 9px;
  line-height: 12px;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  vertical-align: middle;
  flex: 0 0 auto;
}

.boll-badge:hover {
  filter: brightness(0.97);
  text-decoration: underline dotted;
}

.boll-badge-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #94a3b8;
  flex: 0 0 auto;
}

/* 买点侧：出现买入信号时红色（用户口径） */
.boll-badge-buy.boll-badge-status-triggered {
  color: #b91c1c;
  background: #fef2f2;
  border-color: #fecaca;
}

.boll-badge-buy.boll-badge-status-triggered .boll-badge-dot {
  background: #dc2626;
}

/* 卖点侧：出现卖出信号时绿色（用户口径） */
.boll-badge-sell.boll-badge-status-triggered {
  color: #15803d;
  background: #f0fdf4;
  border-color: #bbf7d0;
}

.boll-badge-sell.boll-badge-status-triggered .boll-badge-dot {
  background: #16a34a;
}

.boll-badge-status-monitoring .boll-badge-dot {
  background: #f59e0b;
}

/* 买点信号落在涨停价（此刻买不进）⇒ 不直接标买入，自行决定看开板：琥珀色提示（⛔ 不用红色，红色只代表可直接买入的信号） */
.boll-badge-buy.boll-badge-status-limit-up {
  color: #b45309;
  background: #fffbeb;
  border-color: #fde68a;
}

.boll-badge-buy.boll-badge-status-limit-up .boll-badge-dot {
  background: #f59e0b;
}

/* 两个10分钟均无信号：提示人工，不用红/绿冒充信号 */
.boll-badge-status-manual {
  color: #b45309;
  background: #fffbeb;
  border-color: #fde68a;
}

.boll-badge-status-manual .boll-badge-dot {
  background: #f59e0b;
}

.boll-badge-status-error,
.boll-badge-status-no-data {
  color: #b45309;
  background: #fffbeb;
  border-color: #fde68a;
}

.boll-badge-status-error .boll-badge-dot,
.boll-badge-status-no-data .boll-badge-dot {
  background: #f59e0b;
}

.boll-badge-open {
  box-shadow: 0 0 0 1px currentColor inset;
}
</style>