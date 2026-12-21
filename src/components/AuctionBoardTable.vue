<!--
  AuctionBoardTable.vue — 早盘竞价第一页：龙头组 / 观察组 / 正式组行列表。
  纯物理重组：模板与逻辑来自 src/views/AuctionBoard.vue，经 inject('auctionBoard') 共享同一 composable 实例。

  [DRAGON-GROUP 2026-09-14] 三个区块（龙头组 / 观察组 / 常规组）的行【全部由 AuctionEntityRow 渲染】，
  保证行布局、列（竞价量 / 昨成交量 / 占比）、展开收起、四要素面板在三种分组下完全一致。
  本组件只决定「每个区块有哪些 item、区块之间怎么分隔」。

  【REMOVED 2026-12-03】原 [YIZI-SUP 2026-09-20]「补竞价一字」（把竞价一字看板的一字股按题材
       融入常规组题材组内）已随【竞价一字看板】整体下线：组件、组合式、Logic（logic/auction/
       yizi-supplement.js / yizi-topic-order.js）、Data（data/auction-yizi.js）、Edge Function
       （auction-yizi-fetch）一并真删。删后本组件的渲染序列回到「观察组 → 龙头组 → 常规组」原样。

  [ROW-CLASS 2026-11-02 用户口径] 「四类行分账」：第一页最上方加一行 合计 / 正式成员 / 自动补，
  并给四个区块标题各带上数量（常规组原本【没有标题】，本次补上）。
  · 数字全部来自 Logic 层 `viewData.rowClassCounts`，本组件 ⛔ 不自己数 ——
    否则「标题上的数字」与「区块里的行数」就会变成两把尺子（§6）。
  · 详见 view-helpers.js 里 rowClassCounts 的整段说明与 logic/auction/row-class-counts.js。
-->
<template>
  <!-- ★ [EMPTY-REASON 2026-12-07 用户报障「显示的数量和我在软件看到的真实数量不一样 / 提示名单源不可用」]
       下面那行「合计 / 同花顺最近多板 / 正式成员」整块是绑在 `items.length > 0` 上的，
       ⇒ 名单一旦严格留空（883410 抓不到时不再写前一交易日兜底名单），这行连同「名单源不可用」一起消失，
       只剩一句「暂无数据」，用户又回到「是我操作错了 / 网慢 / 还是上游挂了」的老困惑。
       §10：空必须说明【为什么空】。这里只复述 Logic 层 ladderSource 已经给出的原因，
       ⛔ 模板不自己编原因、⛔ 不显示 0 只（那会被读成「同花顺只有 0 只」）。 -->
  <div
    v-if="!viewData.items || viewData.items.length === 0"
    class="auction-empty"
    @dblclick="openBackend"
  >
    <div>暂无数据，双击打开后台</div>
    <div v-if="emptyReasonText" class="auction-empty-reason">{{ emptyReasonText }}</div>
  </div>

  <!-- ============================================================
       [ROW-CLASS 2026-11-02 用户口径] 「四类行分账」说明行（第一页最上方，紧贴表头之下）。

       为什么加这一行（用户原话）：
         「历史的股票数量根本不对，怎么进了很多脏数据在里面……每天基本都是90多条股票记录，
           肯定不对……列表里面有正式成员，龙头组，观察组，20日补的，要分清楚啊」
       拍板口径（AskUserQuestion）：「看板第一页四个区块合起来」+「四类分开显示，各自给数量」。

       数字全部来自 Logic 层 `viewData.rowClassCounts`（view-helpers.js 一处算定），
       本模板 ⛔ 不自己数 —— 否则「标题上的数字」和「区块里的行数」就会有两把尺子。
       等式（默认模式恒成立）：合计 = 正式成员 + 自动补；
       四个区块（常规组/龙头组/观察组/20日补位）互斥且相加 = 合计。
       ============================================================ -->
  <div
    v-if="viewData.items && viewData.items.length > 0"
    class="auction-row-counts"
  >
    <!-- ★ [LADDER-SRC-UI 2026-11-03 用户报障「你在那个合计上标注啊，我都看不到这个数值是多少」]
         源数据条数【紧跟合计】：这两个数必须并排，用户才能一眼看出差了多少。
         它是「源头」= worker 9:25 从同花顺「最近多板」(883410) 拉到的成分股条数，
         ⛔ 不等于 watchlist 行数、也不等于合计（差额来自注入行与历史合并名单）。
         ⚠️ 非 ready 时不显示数字、也不显示 0，而是显示「为什么没有数字」（待 9:25 / 无记录 / 读取失败…）
         —— 文案与状态全部来自 logic/auction/ladder-source.js，⛔ 模板不做判断、⛔ 不用 `|| 0`。 -->
    <span class="auction-row-counts-total">合计 {{ rowClassCounts.total }} 行</span>
    <span
      class="auction-row-counts-item auction-row-counts-source"
      :class="{ 'is-pending': ladderSource.status !== 'ready' }"
      :title="ladderSource.text || 'worker 9:25 从同花顺「最近多板」(883410) 拉取的成分股条数（源数据）'"
    >同花顺最近多板 {{ ladderSourceText }}</span>
    <span
      class="auction-row-counts-item auction-row-counts-formal"
      title="今日 9:25 正式名单成员数（= 强度统计的分母，不含纯观察组继承行）"
    >正式成员 {{ rowClassCounts.formal }}</span>
    <span
      v-if="rowClassCounts.injected > 0"
      class="auction-row-counts-item auction-row-counts-injected"
      title="今日正式名单里没有、由龙头组 / 观察组 / 20日补位自动补进来的行（只用于看盘，不写库）"
    >自动补 {{ rowClassCounts.injected }}</span>
    <span
      v-if="rowClassCounts.hidden > 0"
      class="auction-row-counts-item auction-row-counts-hidden"
      title="竞昨高光模式下被折叠掉的观察组行（不命中高光且非今日正式成员）"
    >折叠 {{ rowClassCounts.hidden }}</span>
    <span
      v-if="rowClassCounts.dragon > 0"
      class="auction-row-counts-item auction-row-counts-dragon"
    >龙头组 {{ rowClassCounts.dragon }}</span>
    <span
      v-if="rowClassCounts.range20 > 0"
      class="auction-row-counts-item auction-row-counts-r20"
    >20日补位 {{ rowClassCounts.range20 }}</span>
    <!-- ★ [RANGE30 2026-11-18] 第五组分账：不加这一项，区块合计就会比「合计行数」少，对账立刻失真 -->
    <span
      v-if="rowClassCounts.range30 > 0"
      class="auction-row-counts-item auction-row-counts-r30"
    >30天补位 {{ rowClassCounts.range30 }}</span>
    <span
      v-if="rowClassCounts.obs > 0"
      class="auction-row-counts-item auction-row-counts-obs"
    >观察组 {{ rowClassCounts.obs }}</span>
    <span
      v-if="rowClassCounts.split"
      class="auction-row-counts-item auction-row-counts-regular"
      :class="{ 'is-pending': rowClassCounts.regular === 0 }"
    >常规组 {{ rowClassCounts.regular }}</span>
    <!-- ★ [REGULAR-CHIP-ALWAYS 2026-12-04] 折叠模式下四组并成一条列表、没有独立常规组区块，
         但「常规组」这三个字也不许从分账行里消失（用户报障「连字都没有了」）⇒ 显示「常规组 合并」。 -->
    <span
      v-else
      class="auction-row-counts-item auction-row-counts-regular is-pending"
      title="当前模式把四组折叠成一条列表，常规组已并入下方列表"
    >常规组 合并</span>
  </div>

  <!-- [DRAGON-GROUP 2026-09-14] 龙头组：第一页最上方独立区块（观察组之上），用蚂蚁线与观察组隔开。
       数据/索引全部来自 Logic 层（viewData.dragonIndices）；题材模式下 dragonIndices=[] →
       本区块自动不渲染，改用行内「龙」标记辨认。 -->
  <AuctionDragonGroup :items="filteredDragonItems" />
  <div
    v-if="showDragonSeparator"
    class="auction-dragon-separator"
  />

  <!-- [RANGE20-TOP5 2026-10-19 用户口径] 「20日强势补位」独立小组件（紧跟龙头组之后、观察组之前）。
       数据/索引全部来自 Logic 层（viewData.range20LeaderIndices，由 range20-leaders.js 检索）。
       ⚠️ 与龙头组区块【分开渲染】：用户要求「新建一个小组件给它们，这样就不会乱，以后改的时候也方便」
       —— 补位票在行上另有「20天」标签，两者身份不混。空数组时本组件整体不渲染。 -->
  <AuctionRange20Leaders :items="filteredRange20LeaderItems" />

  <!-- ★ [RANGE30 2026-11-18 用户口径] 「30日强势补位」独立小组件（紧跟 20 日补位之后、观察组之前）。
       数据/索引全部来自 Logic 层（viewData.range30LeaderIndices，由 range30-leaders.js 检索）。
       用户要求：「取前五进行补位，标签是30天，这个和20天补的逻辑差不多」⇒ 与 20 日区块并列但**分开渲染**，
       行上打「30天」标签。空数组时本组件整体不渲染（没得补就不出现，⛔ 不留空标题）。 -->
  <AuctionRange30Leaders :items="filteredRange30LeaderItems" />

  <!-- [ROW-CLASS 2026-11-02] 观察组标题带数量（与区块行数同源：Logic 层的 obsIndices.length）。
       ⛔ 不要改成 filteredObsItems.length：搜索过滤一旦启用，两者就会分叉。 -->
  <div
    v-if="filteredObsItems.length > 0"
    class="auction-group-label auction-obs-group-label"
  >
    观察组<span class="auction-group-count">{{ rowClassCounts.obs }} 只</span>
  </div>
  <template
    v-for="(item, idx) in filteredObsItems"
    :key="item.index"
    v-memo="rowMemo(item)"
  >
    <AuctionEntityRow
      :item="item"
      :idx="idx"
    />
  </template>
  <div
    v-if="showObsSeparator"
    class="auction-obs-separator"
  />

  <!-- 【REMOVED 2026-12-03】原「补竞价一字」状态行 + 按题材融入序列（AuctionYiziSupplementStatus /
       AuctionYiziSupplementRow / displayRows 分支）随【竞价一字看板】整体下线。
       用户口径：「竞价一字看板很少用到了，把整个看板 UI 和功能，去掉……包括获取数据层……
       把多余的猫抓额度留给早盘竞价看板……早盘竞价看板那个一字 toggle 也一起去掉它的功能」。
       ⛔ 不是 v-show 隐藏，是连组件、组合式、Logic、Data 取数一并真删。
       ✅ 常规组 / 观察组 / 龙头组 / 20日补 / 30日补 五条渲染路径一字未动（见下方原循环）。 -->
  <!-- ★ [REGULAR-GROUP-REDESIGN 2026-12-04 用户报障「只显示龙头/观察/20日补/30日补，常规组连字都没有」]
       原实现把「标题 + 空态 + 合并提示 + 行列表」四段内联在 v-if / v-else-if / v-else 链里，
       条件组合一多就出现「哪一支都没命中 ⇒ 一个字都不渲染」的黑洞。
       现在收敛成独立组件 AuctionRegularGroup：三种模式（split / empty / merged）**都渲染标题**，
       ⛔ 结构上不再存在「常规组整块消失」的可能。 -->
  <AuctionRegularGroup
    :items="filteredRegularItems"
    :count="rowClassCounts.regular"
    :mode="rowClassCounts.split ? (filteredRegularItems.length > 0 ? 'split' : 'empty') : 'merged'"
    :row-memo="rowMemo"
  />
</template>

<script setup>
import { computed, inject, watch, nextTick } from 'vue';
import AuctionDragonGroup from './AuctionDragonGroup.vue';
// [RANGE20-TOP5 2026-10-19] 「20日涨幅前五补位」独立小组件（用户：「新建一个小组件给它们」）。
import AuctionRange20Leaders from './AuctionRange20Leaders.vue';
// ★ [RANGE30 2026-11-18] 「30日涨幅前五补位」独立小组件（第五组，与 20 日补位并列）。
import AuctionRange30Leaders from './AuctionRange30Leaders.vue';
// ★ [REGULAR-GROUP-REDESIGN 2026-12-04] 常规组独立区块（三种模式都渲染标题，结构上不会整块消失）。
import AuctionRegularGroup from './AuctionRegularGroup.vue';
import AuctionEntityRow from './AuctionEntityRow.vue';
const board = inject('auctionBoard');
// 只解构本组件真正用到的东西：行本体（含展开面板、所有列、所有点击交互）已全部下沉到
// AuctionEntityRow，三个区块在这里只决定「哪些 item、怎么分隔」。
// 之前那份 90 项的大解构是「模板与行内联」时代的产物，行搬走后即为死代码（§42 不留 dead code）。
const {
  sortState, expandedSet, viewData,
  filteredObsItems, filteredRegularItems, filteredDragonItems,
  // [RANGE20-TOP5 2026-10-19] 「20日涨幅前五补位」区块的行（同样支持搜索过滤）。
  filteredRange20LeaderItems,
  // ★ [RANGE30 2026-11-18] 30 天补位行（第五组，与上面 20 日同款：同一套搜索过滤）
  filteredRange30LeaderItems,
  showObsSeparator, showDragonSeparator,
  // [ROW-CLASS 2026-11-02 用户口径] 四类行分账（Logic 层唯一真相的只读透出）
  rowClassCounts,
  // [LADDER-SRC 2026-11-03 用户口径] 同花顺「最近多板」源数据条数（status/count/text）
  ladderSource,
  highlightStockSet, openBackend
} = board;

// ★ [LADDER-SRC-UI 2026-11-03] 源数据条数的显示文案：ready 才给数字，其余给【原因】。
// 旧版非 ready 只显示一个 `--` —— 用户看到的是"没标注"，根本不知道是没跑、读失败还是旧日志没记。
// 现在由 Logic 层给 short（待 9:25 / 无记录 / 读取失败 / 名单源不可用 / 日志无此项），模板只摆位置。
// ⛔ 不要在这里 `|| 0`：那会把「没记录 / 读失败 / 降级」全变成「0 只」，用户会以为同花顺只有 0 只
//   （§10：未知就显示未知，不许伪装成 0）。
const ladderSourceText = computed(() => {
  const s = ladderSource.value;
  if (!s) return '--';
  if (s.status === 'ready') return s.count + ' 只';
  return s.short || '--';
});

// ★ [EMPTY-REASON 2026-12-07] 空态下的原因说明（模板见 auction-empty 段注释）。
//   只做「复述」：文案全部来自 logic/auction/ladder-source.js 的 short（§6 单一真相），
//   ⛔ 本组件不新增判据、不猜原因、⛔ 不出现任何数字（那会变成「同花顺只有 0 只」）。
//   为什么不能直接复用 ladderSourceText：那栏只在 `items.length > 0` 时才渲染，
//   而这里要回答的恰恰是「为什么一只都没有」。
const emptyReasonText = computed(() => {
  const s = ladderSource.value;
  if (!s || s.status === 'ready') return '';
  if (s.status === 'degraded') {
    return '同花顺最近多板（883410）名单源不可用 ⇒ 今日名单严格留空，未用前一交易日名单冒充';
  }
  return '同花顺最近多板（883410）' + (s.short || '状态未知');
});

// 【REMOVED 2026-12-03】原 `inject('auctionYiziSupplement')` 解构（补竞价一字的
//   active / segments / trendExpanded / trendLoading / trendMap）随一字看板整体下线。

// [TOPIC-TREND 2026-09-20] 题材统计条的五日趋势展开态（provide 在 AuctionBoard.vue）。
// ⚠️ 只读：这里唯一要做的事是把它【塞进行级 v-memo 指纹】—— 与既有 expandedSet.has() 完全同一个理由：
//    只变「展开态」而不变任何行内容时，v-memo 会跳过整行重渲染 → 点了统计条没反应。
const topicTrend = inject('auctionTopicTrend');
const topicTrendExpanded = topicTrend.expanded;

// 行级 v-memo 指纹（原有行）：与改动前模板里那份 28 项内联表达式逐项一致（顺序、项数都没变）。
// 抽成函数的原因：现在有【两条】渲染路径要用它（观察组 / 常规组），
// 在模板里写两份 = 改一处漏一处 → 高光 / 展开态 / 统计条陈旧的经典成因。
// ⚠️ expandedSet 是 ref，脚本里取 .value；sortState 是 reactive，直接读属性。
function rowMemo(item) {
  return [
    item.itemClass, item.numberClass, item.stockClass, item.ratio, item.ratioArrow,
    item.volumeDisplay, item.yestVolumeDisplay, item.yestColorClass, item.ratioClass,
    item.topicsDisplay, item.topicBg, expandedSet.value.has(item.stock), sortState.byTopic,
    // [RANGE-COLS 2026-10-24 用户口径] 区间涨幅模式（十日 / 二十日 / 三十日）的列结构开关
    //   （隐两列 / 加题材列）：⛔ 必须入指纹 —— 若 range20 数据未到、排序与所有字段都没变，
    //   切 toggle 时 v-memo 会因「内容全等」跳过整行 ⇒ 竞价量列该隐的没隐、题材列该出的没出
    //   （陈旧列结构）。三档合并成一个 0/1：它们【列结构完全相同】，区分没有意义。
    //   ★ [RANGE30 2026-12-19 补漏] 原来漏了 byRangePct30（与 rangeColsMode 判据不一致）⇒ 切 30日涨幅 时列结构可能陈旧。
    (sortState.byRangePct20 || sortState.byRangePct30 || sortState.byRangePct) ? 1 : 0,
    item.dragonRank, item.dragonPct, item.aucPctNum, item.isYiZi, item.topicStats, item.seqNo,
    // [BOARD-SEQ 2026-10-25 用户口径] 序号列留空标记（区间涨幅模式下非主板 = true）。
    //   ⚠️ 必须单独入指纹：非主板那行 seqNo 恒为 0，只靠上面的 item.seqNo 判不出来，
    //   漏掉 ⇒ 代码补齐 / 切 toggle 后该行仍是旧号（陈旧序号）。
    item.seqBlank,
    item.closeLimit, item.closePct, item.closeNameTone, item.streakLabel,
    // [PRESENCE 2026-10-23 / RANK-BOX 2026-10-24] 「n次在列」标签 + 序号小方框的 class：
    //   两者都是 presence 数据【异步到货】后才有的（先没有 → 随后出现），
    //   漏进指纹 ⇒ 次数/颜色到了但行不重渲染（标签与方框都不出现）。
    item.presenceLabel, item.presenceRankClass,
    // [HIGH-LIMIT-BOARD 2026-09-21] 科创/创业/北交所的浅灰删除线：漏进指纹 → 代码补上后行不重渲染
    item.isHighLimitBoard,
    // [NOT-FORMAL 2026-09-23] 是否在今日 9:25 正式名单（决定股票名/题材是黑还是灰）：
    //   索引是异步到货的，行内输入（volume/note…）可能一个字都没变 → 不入指纹则整行颜色陈旧。
    item.isFormalMember ? 1 : 0,
    item.isDragonGroupMember, item.dragonGroupTopic, item.dragonGroupFormalStar,
    item.dragonGroupPct, item.obsFormalStar,
    // [RANGE-PCT 2026-10-14] 「十日涨幅」toggle 下行上直接显示的数值（= 该模式排序键）：
    //   漏进指纹 → 区间涨幅到货后整行不重渲染（数值不出现 / 顺序与数值对不上）。
    item.rangePct,
    // [RANGE20 2026-10-19] 「20日涨幅」toggle 下行上显示的数值 + 实际参与累乘的天数（悬停 n/20日）。
    //   同款理由必须入指纹：它是两阶段异步到货的（库内腿 → 同花顺补缺），漏掉则整行不重渲染。
    item.rangePct20, item.rangePct20Days,
    // [RANGE30-CLOUD-REFRESH 2026-12-21] 30 日数值/有效天数同样是异步到货；
    // 漏进指纹 ⇒ 云端已补齐、item 也已更新，v-memo 仍跳过该行，屏幕继续空白。
    item.rangePct30, item.rangePct30Days,
    // [RANGE20-TOTAL-DRAGON 2026-10-20 用户口径] 「20日涨幅」toggle 下的「总龙一…总龙五」名次：
    //   名次是 rangePct20 到货后【异步】才有的（先没有值 → 置底无标，随后置顶打标），
    //   漏进指纹 ⇒ 数值到了、顺序也换了，但标签不出现（与 rangePct20 同款理由）。
    item.totalDragonRank,
    // ★ [MARKET-DRAGON 2026-11-18 用户口径] 「30日涨幅」toggle 下的「市龙一…市龙五」名次：
    //   同款理由必须入指纹 —— 它是 rangePct30 到货后【异步】才有的（先无标，随后打标），
    //   漏进指纹 ⇒ 数值到了、顺序也换了，但标签不出现。
    item.marketDragonRank,
    // [RANGE-DELTA 2026-10-28 / 2026-12-19 用户口径] 区间涨幅 toggle（10日 / 20日 / 30日）下
    //   占比列 → 【名次变化】的文案与配色档：
    //   它们由【异步到货】的昨日名次表派生，行内其它输入可以一个字都没变（先全是 '—'，
    //   名次表到货后才有 +6 / -7）⇒ 漏进指纹 ⇒ Vue 按「内容全等」跳过整行重渲染，
    //   表现为「数据算出来了、屏幕上还是 —」（2026-10-28 实测：50 行里只有 10 行跟着别的字段变化一起刷新）。
    //   ⚠️ tone 单独入指纹：它决定 CSS 类（红/绿/灰），文案相同但档位变化的可能性必须挡住。
    //   ★ 2026-10-28 第二次修正追加：口径（auc/close）与悬停文案 —— 口径变了同一行也要重渲染，
    //     否则会出现「数值已经是竞价口径、悬停还写着收盘口径」这种自相矛盾的中间态。
    //   ★ 2026-12-19 追加 kind（r10/r20/r30）：同样 '+3' 在不同区间涨幅下含义不同。
    item.rangeRankDeltaKind, item.rangeRankDeltaText, item.rangeRankDeltaTone,
    item.rangeRankDeltaLeg, item.rangeRankDeltaTitle,
    // [TOPIC-TREND 2026-09-20] 题材统计条的五日趋势展开态：漏进指纹 → 点统计条整行不重渲染。
    //   只对本行【带有统计条】时才有意义（统计条只在题材块第一行出现），其余行恒为 false。
    item.topicStats ? topicTrendExpanded.value.has(item.topicStats.topic) : false
  ];
}

// [FEAT 2026-08-18] 表头搜索高光：watch highlightStockSet 直接操作行 DOM 加/移除高光类 + 滚动定位。
// 不走 :class 响应式（v-memo 对 ref(Set).has() 追踪不可靠），改用 watch + DOM 确定生效。
// §17 UI 操作自己渲染的 DOM（行由本组件渲染），非业务逻辑；数据变化后重新加高光避免 v-memo 重渲染覆盖。
// [DRAGON-GROUP 2026-09-14] 龙头组的行已改为与观察组同款标准行（.auction-item），不再是独立胶囊，
// 因此选择器只需扫 .auction-item[data-stock] 即可覆盖三个区块（原先额外扫 .dragon-chip 的说法已作废）。
function applyHighlight() {
  nextTick(() => {
    const s = highlightStockSet.value;
    const rows = document.querySelectorAll('.auction-item[data-stock]');
    rows.forEach(row => {
      const stock = row.getAttribute('data-stock') || '';
      if (s.has(stock)) row.classList.add('auction-row-highlight');
      else row.classList.remove('auction-row-highlight');
    });
    if (s.size > 0) {
      const first = document.querySelector('.auction-item.auction-row-highlight');
      if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  });
}
watch(highlightStockSet, applyHighlight);
watch(viewData, () => { if (highlightStockSet.value.size > 0) applyHighlight(); });
</script>
