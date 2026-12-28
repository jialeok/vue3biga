<!--
  BollSignalPanel.vue — 「题材量比」买点/卖点行的 1 分钟 BOLL 信号展开面板

  用户口径（2026-12-27 修订）：
    · 点击股票旁的进度标签展开；
    · 主图 = 美国线（价格线，OHLC Bar，不是蜡烛图）与 BOLL 三线【叠加在同一张图、同一个价格轴】，
      一眼就能看出价格有没有突破上轨/下轨；
    · 成交量柱独立放在最下面（不叠加进主图）；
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
      <span class="boll-panel-date">{{ tradeDate }}<template v-if="isNextDayBuy"> → 次日</template><template v-if="state.tierText"> · {{ state.tierText }}</template> · {{ state.windowText || '前10分钟' }}</span>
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
      <!-- 主图：美国线（价格线） + BOLL 三线【叠加同一张图、同一个价格轴】 -->
      <div class="boll-chart-block">
        <div class="boll-chart-cap">
          <span>美国线 + BOLL(20,2)</span>
          <span class="boll-chart-legend">
            <i class="boll-dot boll-dot-up" />阳线
            <i class="boll-dot boll-dot-down" />阴线
            <template v-if="view.latest">
              <i class="boll-dot boll-dot-ub" />UPPER {{ fmt(view.latest.ub) }}
              <i class="boll-dot boll-dot-mid" />MID {{ fmt(view.latest.mid) }}
              <i class="boll-dot boll-dot-lb" />LOWER {{ fmt(view.latest.lb) }}
            </template>
          </span>
        </div>
        <svg
          class="boll-chart boll-chart-main"
          viewBox="0 0 100 56"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <!-- BOLL 三线先画（垫在美国线下面，避免盖住价格线） -->
          <polyline
            :points="view.upperLine"
            class="boll-line boll-line-ub"
            vector-effect="non-scaling-stroke"
          />
          <polyline
            :points="view.midLine"
            class="boll-line boll-line-mid"
            vector-effect="non-scaling-stroke"
          />
          <polyline
            :points="view.lowerLine"
            class="boll-line boll-line-lb"
            vector-effect="non-scaling-stroke"
          />
          <!-- 美国线（OHLC Bar） -->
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

      <!-- 关键时间刻度（最多 10 个：首尾 / 信号根 / 破位起点 / 均匀补点 —— 只减文字标签，图不变） -->
      <div class="boll-time-axis">
        <span
          v-for="(m, i) in view.timeMarks"
          :key="'tm' + i"
          :style="{ left: m.x + '%' }"
          :class="m.tone ? ('boll-time-mark-' + m.tone) : ''"
        >{{ m.text }}</span>
      </div>

      <!-- 成交量（独立副图，放最后） -->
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
    </template>

    <div class="boll-panel-foot">
      <span :class="{ 'boll-panel-ok': state.status === 'triggered' }">{{ state.progressText }}</span>
      <button
        v-if="state.explainRows && state.explainRows.length"
        class="boll-explain-btn"
        type="button"
        @click="showExplain = !showExplain"
      >
        {{ showExplain ? '收起说明' : '规则说明' }}
      </button>
      <span
        v-if="state.updatedText"
        class="boll-panel-updated"
      >更新 {{ state.updatedText }}</span>
    </div>

    <!-- 规则说明：默认收起；点「规则说明」展开，逐步写清第 1 根 / 第 2 根 / 结论 -->
    <div
      v-if="showExplain && state.explainRows && state.explainRows.length"
      class="boll-explain"
    >
      <div
        v-for="(row, i) in state.explainRows"
        :key="'ex' + i"
        class="boll-explain-row"
      >
        <span class="boll-explain-label">{{ row.label }}</span>
        <span class="boll-explain-text">{{ row.text }}</span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { useBollSignal } from '../../composables/useBollSignal.js';
import { buildBollPanelView } from '../../logic/bollsignal/boll-signal.js';

const props = defineProps({
  code: { type: String, required: true },
  name: { type: String, default: '' },
  role: { type: String, default: 'buy' },
  tradeDate: { type: String, default: '' },
  isNextDayBuy: { type: Boolean, default: false },
  /** 卖点侧档位：weak=弱票 / normal=普通票 / strong=强势股（2026-12-28 v2.0；买点侧忽略） */
  stockTier: { type: String, default: '' }
});
defineEmits(['close']);

const { state } = useBollSignal(function() {
  return {
    code: props.code,
    name: props.name,
    role: props.role,
    tradeDate: props.tradeDate,
    isNextDayBuy: props.isNextDayBuy,
    tier: props.stockTier
  };
});

const view = computed(function() {
  const s = state.value || {};
  if (!s.bars || s.bars.length === 0) return null;
  return buildBollPanelView(s.bars, s.signal);
});

/** 规则说明默认收起（用户 2026-12-27：点「规则说明」才展开） */
const showExplain = ref(false);

const defaultRuleText = computed(function() {
  return props.role === 'sell'
    ? 'B2 卖点：BOLL(20,2) 样本标准差｜只看 9:30-9:40｜第一次连续 2 分钟收盘价上穿上轨 → 卖出信号；' +
      'B4 卖点：从第 3 根起，第一次连续 2 根收盘价跌破下轨 → 卖出信号；' +
      'B6 卖点：后10分钟（9:41-9:50）连续 2 根收盘价上穿中轨 → 卖出信号；' +
      'B8 卖点：弱票（十日涨幅未进前 10）第 2 根起 1 根跌破下轨即卖，9:40 无信号兜底卖，不进第二窗口；' +
      'B9 卖点：强势股（30/20/10 日涨幅均前 10）9:41 起延长监控到收盘（连续 2 根上穿上轨 或 连续 2 根跌破下轨），全天无信号尾盘卖'
    : 'B1 买点：BOLL(20,2) 样本标准差｜只看 9:30-9:40｜第一次 1 根收盘价下破下轨 → 买入信号；' +
      'B3 买点：前 5 根未跌破下轨，首次跌破中轨 → 强势回调买点；' +
      'B5 买点：从第 3 根起，第一次连续 2 根收盘价上穿上轨 → 强势突破买点';
});

function fmt(n) {
  const v = Number(n);
  return Number.isFinite(v) ? v.toFixed(2) : '-';
}
</script>

<style scoped>
.boll-panel {
  /* 用户口径（2026-12-27）：尽量占满外部容器宽度，不再缩进 26px，避免图挤在一起 */
  flex: 0 0 100%;
  margin: 2px 0 8px 0;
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
  height: 100px;
  margin-top: 2px;
  background: #ffffff;
  border: 1px solid #f1f5f9;
}

/* BOLL 三线叠加在主图：虚线区分于美国线，垫在价格线下面 */
.boll-line {
  fill: none;
  stroke-width: 1;
  opacity: 0.9;
}

.boll-line-ub {
  stroke: #dc2626;
  stroke-dasharray: 3 2;
}

.boll-line-mid {
  stroke: #d97706;
}

.boll-line-lb {
  stroke: #16a34a;
  stroke-dasharray: 3 2;
}

.boll-chart-vol {
  height: 26px;
  margin-top: 2px;
  background: #ffffff;
  border: 1px solid #f1f5f9;
}

.boll-signal-text {
  font-size: 4.5px;
  font-weight: 700;
}

/* 每根美国线下方的时间刻度：与 bar 的 x 一一对应（首尾贴边，中间居中） */
.boll-time-axis {
  position: relative;
  height: 12px;
  margin: 1px 0 0;
}

.boll-time-axis span {
  position: absolute;
  top: 0;
  transform: translateX(-50%);
  font-size: 7px;
  line-height: 10px;
  color: #94a3b8;
  white-space: nowrap;
}

.boll-time-axis span:first-child {
  transform: translateX(0);
}

.boll-time-axis span:last-child {
  transform: translateX(-100%);
}

/* 破位 / 信号根的时间标签加重一点（其余保持浅灰，手机上看得清又不挤） */
.boll-time-axis span.boll-time-mark-break {
  color: #475569;
  font-weight: 600;
}

.boll-time-axis span.boll-time-mark-signal {
  color: #b91c1c;
  font-weight: 700;
}

.boll-panel-sell .boll-time-axis span.boll-time-mark-signal {
  color: #15803d;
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

/* 规则说明按钮：低调灰色，不抢主图注意力 */
.boll-explain-btn {
  padding: 0 4px;
  border: 1px solid #cbd5e1;
  border-radius: 3px;
  background: #f8fafc;
  color: #475569;
  font-size: 9px;
  line-height: 13px;
  cursor: pointer;
}

.boll-explain-btn:hover {
  color: #1f2937;
  border-color: #94a3b8;
}

/* 规则说明展开区：与选股规则说明同类的「小字说明框」，用灰色不用黄底 */
.boll-explain {
  margin-top: 4px;
  padding: 5px 7px;
  border: 1px solid #e2e8f0;
  border-left: 3px solid #94a3b8;
  border-radius: 6px;
  background: #f8fafc;
  font-size: 9px;
  line-height: 14px;
  color: #475569;
}

.boll-explain-row {
  display: flex;
  gap: 5px;
}

.boll-explain-label {
  flex: 0 0 auto;
  font-weight: 700;
  color: #334155;
}

.boll-explain-text {
  flex: 1 1 auto;
  min-width: 0;
}
</style>