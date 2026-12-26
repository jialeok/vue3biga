<!--
  BollSignalPanel.vue — 「题材量比」买点/卖点行的 1 分钟 BOLL 信号展开面板

  用户口径（2026-12-26）：
    · 点击股票旁的进度标签展开；
    · 内容 = 信号规则 + 美国线（OHLC Bar，不是蜡烛图）+ 成交量柱 + 最下面 BOLL 副图（MID/UPPER/LOWER）；
    · 买点侧：第一次连续 2 分钟收盘价下破下轨 = 买入信号（面板左边框红）；
    · 卖点侧：第一次连续 2 分钟收盘价上穿上轨 = 卖出信号（面板左边框绿）；
    · 未出现信号也显示进度（监控中 / 未触发 / 等待次日 / 数据不足）。

  §21：本组件只负责画，坐标/颜色/信号标记全部由 Logic 层 buildBollPanelView 算好。
  §10：读取失败 / 无数据 / 数据不足都如实显示，⛔ 不用一条平线伪装成「没有信号」。
-->
<template>
  <div
    class="boll-panel"
    :class="'boll-panel-' + (role === 'sell' ? 'sell' : 'buy')"
  >
    <div class="boll-panel-head">
      <span class="boll-panel-title">{{ role === 'sell' ? 'BOLL 卖点信号' : 'BOLL 买点信号' }} · 1 分钟</span>
      <span class="boll-panel-stock">{{ name }}</span>
      <span class="boll-panel-date">{{ tradeDate }}<template v-if="isNextDayBuy"> → 次日</template></span>
      <span
        class="boll-panel-x"
        title="收起 BOLL 信号图"
        @click.stop="$emit('close')"
      >×</span>
    </div>

    <!-- 信号规则（始终显示，未出信号也能看懂判定口径） -->
    <div class="boll-panel-rule">
      {{ state.ruleText || defaultRuleText }}
    </div>

    <div
      v-if="state.status === 'loading'"
      class="boll-panel-state"
    >
      读取中…
    </div>
    <div
      v-else-if="state.status === 'error'"
      class="boll-panel-state boll-panel-err"
    >
      {{ state.progressText || '读取失败' }}
    </div>
    <div
      v-else-if="!view"
      class="boll-panel-state"
    >
      {{ state.progressText || '图表数据不足（需要前 19 根昨日尾盘 + 今日 09:30~09:40）' }}
    </div>
    <template v-else>
      <!-- 主图：美国线（OHLC Bar） -->
      <div class="boll-chart-block">
        <div class="boll-chart-cap">
          <span>美国线</span>
          <span class="boll-chart-legend">
            <i class="boll-dot boll-dot-up" />阳线
            <i class="boll-dot boll-dot-down" />阴线
          </span>
        </div>
        <svg
          class="boll-chart boll-chart-main"
          viewBox="0 0 100 56"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <g
            v-for="(c, i) in view.candles"
            :key="'c' + i"
          >
            <line
              :x1="c.x"
              :y1="c.yHigh"
              :x2="c.x"
              :y2="c.yLow"
              :stroke="c.color"
              :stroke-width="c.strokeWidth"
              vector-effect="non-scaling-stroke"
            />
            <line
              :x1="c.x - 1.1"
              :y1="c.yOpen"
              :x2="c.x"
              :y2="c.yOpen"
              :stroke="c.color"
              :stroke-width="c.strokeWidth"
              vector-effect="non-scaling-stroke"
            />
            <line
              :x1="c.x"
              :y1="c.yClose"
              :x2="c.x + 1.1"
              :y2="c.yClose"
              :stroke="c.color"
              :stroke-width="c.strokeWidth"
              vector-effect="non-scaling-stroke"
            />
          </g>
          <text
            v-if="view.signalMarker"
            class="boll-signal-text"
            :x="view.signalMarker.x"
            :y="view.signalMarker.y"
            text-anchor="middle"
            :fill="view.signalMarker.tone === 'buy' ? '#15803d' : '#b91c1c'"
          >{{ view.signalMarker.text }}</text>
        </svg>
      </div>

      <!-- 成交量 -->
      <div class="boll-chart-block">
        <div class="boll-chart-cap">
          <span>成交量（手）</span>
          <span class="boll-chart-note">每分钟</span>
        </div>
        <svg
          class="boll-chart boll-chart-vol"
          viewBox="0 0 100 18"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <rect
            v-for="(b, i) in view.volumeBars"
            :key="'v' + i"
            :x="b.x"
            :y="b.y"
            :width="b.w"
            :height="b.h"
            :fill="b.color"
          />
        </svg>
      </div>

      <!-- BOLL 副图（与同花顺软件「最下面那个 boll 图」同位置） -->
      <div class="boll-chart-block">
        <div class="boll-chart-cap">
          <span>BOLL (20,2)</span>
          <span
            v-if="view.latest"
            class="boll-chart-legend"
          >
            <i class="boll-dot boll-dot-ub" />UPPER {{ fmt(view.latest.ub) }}
            <i class="boll-dot boll-dot-mid" />MID {{ fmt(view.latest.mid) }}
            <i class="boll-dot boll-dot-lb" />LOWER {{ fmt(view.latest.lb) }}
          </span>
        </div>
        <svg
          class="boll-chart boll-chart-boll"
          viewBox="0 0 100 26"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polyline
            :points="view.upperLine"
            fill="none"
            stroke="#dc2626"
            stroke-width="1"
            vector-effect="non-scaling-stroke"
          />
          <polyline
            :points="view.midLine"
            fill="none"
            stroke="#d97706"
            stroke-width="1"
            vector-effect="non-scaling-stroke"
          />
          <polyline
            :points="view.lowerLine"
            fill="none"
            stroke="#16a34a"
            stroke-width="1"
            vector-effect="non-scaling-stroke"
          />
        </svg>
      </div>

      <div class="boll-chart-axis">
        <span>{{ view.axis.start }}</span>
        <span>{{ view.axis.mid }}</span>
        <span>{{ view.axis.end }}</span>
      </div>
    </template>

    <div class="boll-panel-foot">
      <span :class="{ 'boll-panel-ok': state.status === 'triggered' }">{{ state.progressText }}</span>
      <span
        v-if="state.updatedText"
        class="boll-panel-updated"
      >更新 {{ state.updatedText }}</span>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { useBollSignal } from '../../composables/useBollSignal.js';
import { buildBollPanelView } from '../../logic/bollsignal/boll-signal.js';

const props = defineProps({
  code: { type: String, required: true },
  name: { type: String, default: '' },
  role: { type: String, default: 'buy' },
  tradeDate: { type: String, default: '' },
  isNextDayBuy: { type: Boolean, default: false }
});
defineEmits(['close']);

const { state } = useBollSignal(function() {
  return {
    code: props.code,
    name: props.name,
    role: props.role,
    tradeDate: props.tradeDate,
    isNextDayBuy: props.isNextDayBuy
  };
});

const view = computed(function() {
  const s = state.value || {};
  if (!s.bars || s.bars.length === 0) return null;
  return buildBollPanelView(s.bars, s.signal);
});

const defaultRuleText = computed(function() {
  return props.role === 'sell'
    ? 'BOLL(20,2) 样本标准差｜只看 09:30-09:40｜第一次连续 2 分钟收盘价上穿上轨 → 卖出信号'
    : 'BOLL(20,2) 样本标准差｜只看 09:30-09:40｜第一次连续 2 分钟收盘价下破下轨 → 买入信号';
});

function fmt(n) {
  const v = Number(n);
  return Number.isFinite(v) ? v.toFixed(2) : '-';
}
</script>

<style scoped>
.boll-panel {
  flex: 0 0 calc(100% - 26px);
  margin: 2px 0 8px 26px;
  padding: 6px 8px 5px;
  background: #fafaf9;
  border: 1px solid #e2e8f0;
  border-left-width: 3px;
  border-radius: 6px;
  box-sizing: border-box;
  max-width: 100%;
  min-width: 0;
}

.boll-panel-buy {
  border-left-color: #dc2626;
}

.boll-panel-sell {
  border-left-color: #16a34a;
}

.boll-panel-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 10px;
  line-height: 15px;
  color: #475569;
}

.boll-panel-title {
  font-weight: 700;
  color: #334155;
}

.boll-panel-buy .boll-panel-title {
  color: #b91c1c;
}

.boll-panel-sell .boll-panel-title {
  color: #15803d;
}

.boll-panel-stock {
  font-weight: 600;
  color: #475569;
}

.boll-panel-date {
  color: #64748b;
}

.boll-panel-x {
  margin-left: auto;
  padding: 0 4px;
  font-size: 13px;
  line-height: 15px;
  color: #94a3b8;
  cursor: pointer;
}

.boll-panel-x:hover {
  color: #b91c1c;
}

.boll-panel-rule {
  margin-top: 2px;
  font-size: 9px;
  line-height: 13px;
  color: #64748b;
}

.boll-chart-block {
  margin-top: 4px;
}

.boll-chart-cap {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 8px;
  line-height: 11px;
  color: #64748b;
}

.boll-chart-note {
  color: #94a3b8;
}

.boll-chart-legend {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #64748b;
}

.boll-dot {
  display: inline-block;
  width: 5px;
  height: 5px;
  border-radius: 50%;
}

.boll-dot-up,
.boll-dot-ub {
  background: #dc2626;
}

.boll-dot-down,
.boll-dot-lb {
  background: #16a34a;
}

.boll-dot-mid {
  background: #d97706;
}

.boll-chart {
  display: block;
  width: 100%;
  overflow: visible;
}

.boll-chart-main {
  height: 86px;
  margin-top: 2px;
  background: #ffffff;
  border: 1px solid #f1f5f9;
}

.boll-chart-vol {
  height: 26px;
  margin-top: 2px;
  background: #ffffff;
  border: 1px solid #f1f5f9;
}

.boll-chart-boll {
  height: 34px;
  margin-top: 2px;
  background: #ffffff;
  border: 1px solid #f1f5f9;
}

.boll-signal-text {
  font-size: 4.5px;
  font-weight: 700;
}

.boll-chart-axis {
  display: flex;
  justify-content: space-between;
  margin-top: 1px;
  font-size: 8px;
  line-height: 11px;
  color: #94a3b8;
}

.boll-panel-state {
  margin-top: 4px;
  font-size: 9px;
  line-height: 13px;
  color: #64748b;
}

.boll-panel-err {
  color: #b45309;
}

.boll-panel-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 3px;
  font-size: 9px;
  line-height: 13px;
  color: #64748b;
}

.boll-panel-ok {
  color: #b91c1c;
  font-weight: 700;
}

.boll-panel-sell .boll-panel-ok {
  color: #15803d;
}

.boll-panel-updated {
  margin-left: auto;
  color: #94a3b8;
}
</style>