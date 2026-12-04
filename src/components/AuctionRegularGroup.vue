<!--
  AuctionRegularGroup.vue — 早盘竞价第一页【常规组】区块（重做版 2026-12-04）

  用户报障：「只显示龙头组 / 观察组 / 20日补 / 30日补，就是不显示常规组，
             连『常规组』这几个字也没有了」。

  旧实现把「标题 + 空态提示 + 合并提示 + 行列表」四段内联在 AuctionBoardTable 的
  v-if / v-else-if / v-else 链里，靠 `rowClassCounts.split` 与 `filteredRegularItems.length`
  两个条件组合出三种形态。链越长、条件越多，「某一种组合什么都不渲染」就越难被发现。

  本组件把常规组收敛成一个**永远有标题**的独立区块：
    · 三种模式（split / empty / merged）**都渲染 header**，⛔ 不存在「一个字都没有」的分支；
    · 行列表 = 传进来的 items（默认模式下是正式名单剩余行，折叠模式下是合并后的整列表）；
    · 数量与文案全部由调用方按 Logic 层事实传入，组件自己不算数（§6 单一真相）。
-->
<template>
  <div
    class="arg-block"
    :class="'arg-' + mode"
    data-role="regular-group"
  >
    <div class="arg-header">
      <span class="arg-title">常规组</span>
      <span
        v-if="mode !== 'merged'"
        class="arg-count"
      >{{ count }} 只</span>
      <span class="arg-hint">{{ hint }}</span>
    </div>
    <template
      v-for="(item, idx) in items"
      :key="item.index"
      v-memo="rowMemo(item)"
    >
      <AuctionEntityRow
        :item="item"
        :idx="idx"
      />
    </template>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import AuctionEntityRow from './AuctionEntityRow.vue';

const props = defineProps({
  // 要渲染的行（默认模式 = 正式名单剩余行；折叠模式 = 合并后的整列表）
  items: { type: Array, default: () => [] },
  // 块内行数（来自 Logic 层 rowClassCounts.regular，⛔ 不在组件里数）
  count: { type: Number, default: 0 },
  // split = 四块分开展示；empty = 分块但当天 0 行；merged = 当前模式把四组折叠成一条列表
  mode: { type: String, default: 'split' },
  // 行级 v-memo 指纹（与观察组/龙头组共用同一个函数，避免两套指纹）
  rowMemo: { type: Function, default: () => [] }
});

const hint = computed(() => {
  if (props.mode === 'empty') return '当日 9:25 正式名单尚未生成（自动抓取后出现）';
  if (props.mode === 'merged') return '当前模式已与其他组合并到下方列表（关闭题材 / 涨幅 / 竞昨开关可恢复分块）';
  return '9:25 正式名单里、未进入上面各组的行';
});
</script>

<style scoped>
.arg-block {
  border-top: 2px solid #e2e8f0;
  margin-top: 6px;
}
.arg-header {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 6px 12px;
  background: #f8fafc;
  border-bottom: 1px solid #e2e8f0;
  font-size: 11px;
  font-weight: 600;
  color: #475569;
}
.arg-count {
  font-weight: 700;
  color: #334155;
}
.arg-hint {
  font-weight: 400;
  font-size: 9px;
  color: #94a3b8;
}
.arg-merged .arg-header {
  border-bottom-style: dashed;
  color: #64748b;
}
.arg-empty .arg-header {
  border-bottom-style: dashed;
}
.arg-empty .arg-count {
  color: #94a3b8;
}
</style>
