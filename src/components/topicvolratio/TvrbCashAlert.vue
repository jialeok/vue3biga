<!--
  TvrbCashAlert.vue — 「题材量比」看板【买点侧顶部】的【空仓提醒】标语

  用户口径（2026-10-13 第四轮原话）：
    「题材量比买点侧那里，帮我添加一个条件，数量筛选后，排名第一题材平均量比小于 25 的，题材，
      在买点侧要提示醒目的空仓。……还是按照原来的正常方式选出排名第一，第二的题材的股票，
      只是在这个低量比的节点，排名第一的题材平均竞价量比小于 25 时，需要文字提示空仓。
      有空仓提醒。文字大些，醒目些，看到这些文字，我就不开仓了。记住就是按照正常流程选出股票，
      只是多添加了空仓提醒文字。其它不变。」

  ★★ [ABNORMAL-10D 2026-11-13 用户口径] 第三十四条【监管异动】复用同一个组件（§6 不造第二个标语板）：
    「十日达到100%异动，提示空仓，选出的票整块变灰色（不用去掉）……有文字提醒说明醒目些」
    ⇒ 只多一个【样式修饰类】`.tvrb-cash-alert-abnormal`（边框更粗、大字更大），
      判据 = `alert.kind` 非空（只有异动那几种才会带 kind，见 buildCashAlert 的 abnormal 分支）。

  ⇒ 定位：一个【纯展示】组件（§21 模板零计算 / §11 可安全删除）——
      · 判据（< 25 / 退潮 / 监管异动）全在 Logic 层（tvrb-blocks#buildCashAlert）；
      · 文案（大字标语 + 说明）也在那一份 Logic 里拼好，本组件只负责摆放与配色；
      · ⛔ 它不删票、不改档位、不隐藏任何股票行：命中时股票照常在下方按原规则列出。

  ⚠️ 为什么不用 .tvrb-block-note 那套类名：那类被【简洁模式】隐藏（.tvrb-compact 的选择器），
     而这条标语是用户明确要求「醒目、看到就不开仓」的 —— 它在任何模式下都必须可见，
     所以这里用独立的 .tvrb-cash-alert（不在任何隐藏选择器里）。
  ⚠️ 配色：走本看板既有的「风险 / 告警」色系（深红字 + 浅红底 + 红边框，
     与 .tvrb-error / .tvrb-note-box.unqualified 同一套语义色），
     ⛔ 与「涨红跌绿」那条股价语义色无关（这里红 = 风险，不是「涨」）。

  §10：alert.show 为假（缺数据 / 没入选题材 / 量比达标）⇒ 整个组件不渲染，
       ⛔ 绝不显示一个「空仓 0.00」之类的假标语。
-->
<template>
  <div
    v-if="alert && alert.show"
    class="tvrb-cash-alert tvrb-selectable"
    :class="{ 'tvrb-cash-alert-abnormal': isAbnormal }"
  >
    <div class="tvrb-cash-alert-head">
      {{ alert.headline }}
    </div>
    <div class="tvrb-cash-alert-detail">
      {{ alert.detail }}
    </div>
    <!-- ★★ [CASH-ALERT-CHAIN 2026-12-15 用户口径 · 只改文案] 当天推导链（按平均量比排名从第 1 名往下
         逐个体检：第 1 名为什么被弃 ⇒ 顺延到谁 ⇒ 谁是「能入选的排名第一题材」）。
         ⛔ 纯展示：文案在 Logic 层（tvrb-blocks#buildCashAlert）拼好；空 / 缺失 ⇒ 不渲染这一段。 -->
    <div v-if="alert.derivation" class="tvrb-cash-alert-derivation">
      {{ alert.derivation }}
    </div>
  </div>
</template>

<script setup>
// ⛔ 零业务计算：只接一个由 Logic 层算好的对象（§21 / §34）。
// ⚠️ isAbnormal 只看「有没有 kind」—— kind 是 buildCashAlert 在【监管异动】分支才挂的字段
//   （量比低 / 退潮那两条不带它），所以这不是「在组件里重判规则」，只是把已有事实映射成类名。
import { computed } from 'vue';

const props = defineProps({
  alert: {
    type: Object,
    required: true
  }
});

const isAbnormal = computed(function() {
  return !!(props.alert && props.alert.show && props.alert.kind);
});
</script>
