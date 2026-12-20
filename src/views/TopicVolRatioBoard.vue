<!--
  TopicVolRatioBoard.vue — 「题材量比」看板（独立看板，§15 独立业务模块）

  定位：挂在【决策看板附近】。它自己不抓数据、不落库，只是把早盘竞价已有的
  题材分组 / 竞价一字 / 十日涨幅 / 竞价量比，按用户定的规则选出「今天买什么」，
  并按决策看板的同一套规则给出【买点标签 + 卖点段】。

  用户口径（2026-10-11 两轮原话）：
    【第一轮】「帮我再做一个看板，名称是题材量比……要独立组件，有规则文字说明和决策看板一样。
      按照规范实现。不要动其它看板和功能。只新增这个题材量比看板。」
    【第二轮】「你完善下，题材量比看板，把标题栏的渐变色改下，颜色变成渐变粉色（股市忌讳绿色），
      要模仿决策看板的占比，卖出，持有，竞价卖，竞价买，尾盘买，尾盘卖，龙持有，跟龙等
      所有的标签逻辑基本一样。因为买入和卖出基本逻辑一样，只是选股不同。
      把股票下方点击展开的量比图换成，分笔图（设计和分笔买卖看板的股票展开图一样，包括图上文字），
      当然我说的标签你要模仿决策看板的，不是模仿分笔买卖看板的（只是模仿它那个展开后的分笔成交图）。」

  用户口径（2026-10-13 第四轮）：空仓提醒 —— 「题材量比买点侧那里，帮我添加一个条件，数量筛选后，
    排名第一题材平均量比小于 25 的，题材，在买点侧要提示醒目的空仓……还是按照原来的正常方式选出
    排名第一，第二的题材的股票，只是在这个低量比的节点，排名第一的题材平均竞价量比小于 25 时，
    需要文字提示空仓。有空仓提醒。文字大些，醒目些，看到这些文字，我就不开仓了。……
    其它不变。」
    ⇒ 只在选股段【顶部】多一个 TvrbCashAlert（大字标语），选股 / 标签 / 卖点一行未改。

  分层（§2）：本文件只有模板与调用 ——
      views/TopicVolRatioBoard.vue
        → composables/useTopicVolRatioBoard.js   （UI 状态 + 重算 / 取数时机）
        → logic/decision/decision-collect.js     （读内存真相：题材块 + 龙位名册 + 买卖点标签上下文）
        → logic/topicvolratio/topic-vol-ratio-rules.js（本看板的选股 + 标签收口，纯规则，可单测）
        → logic/tick/tick-minute-store.js / tick-minute.js（分笔明细取数与逐行组装）

  ★ 关于「独立」（2026-10-11 第二轮的口径修正）：
    · 【组件】本看板有自己的 TvrbRulesHint / TvrbTopicHead / TvrbBuyBlock / TvrbSellBlock，
      样式前缀 tvrb- 也是独立的（⛔ 不蹭 decision- / dcb- / tick- / tbb-），UI 改版互不影响。
    · 【业务实现】一律复用别人的同一份（§6 单一真相）——用户要的就是「标签逻辑基本一样」：
      买点标签 = decision-rules#finishBuyBlock、卖点 = decision-rules#buildSellPlan、
      展开面板 = components/tick/TbbPenPanel.vue + logic/tick/tick-minute.js。
      ⛔ 各写一份「看起来一样」的实现是**最坏**的选择：第一次能对上，第一次改规则就分叉。
    · 唯一的例外是那个分笔面板组件：它是纯展示组件（零业务 / 零状态 / 零请求），
      复用才【保证】两处逐字一致（用户原话「包括图上文字」）。
-->
<template>
  <div
    class="tvrb-board trading-day-element"
    :class="{ minimized: !expanded, 'tvrb-compact': compactOpen }"
  >
    <div
      class="tvrb-header"
      @click="toggleExpand"
    >
      <span class="tvrb-title">题材量比</span>
      <TvrbRulesHint
        :lines="rulesLines"
        :open="rulesOpen"
        @update:open="setRulesOpen"
      />
      <span class="tvrb-summary">{{ summaryText }}</span>
      <span class="tvrb-toggle-btn">{{ toggleArrow }}</span>
    </div>

    <div
      v-show="expanded"
      class="tvrb-body"
    >
      <!-- 「简洁」开关：置内容区顶部（与决策看板同一位置口径）。
           打开后只留【题材行 + 股票行 + 行内标签】，隐藏解释性文字 —— 实际隐藏全在
           topic-vol-ratio-board.css 的 .tvrb-compact 里，模板不加 v-if 分支。默认打开。 -->
      <div class="tvrb-compact-bar">
        <span
          class="tvrb-compact-toggle"
          :class="{ on: compactOpen }"
          @click="toggleCompact"
        >简洁</span>
      </div>
      <!-- §10：未就绪 / 失败必须可见，绝不显示成「今天没有入选股票」的空看板 -->
      <div
        v-if="errorText"
        class="tvrb-error tvrb-selectable"
      >
        {{ errorText }}
      </div>
      <!-- 分笔读库 / 抓取的失败原文（单独一块）：分笔只是【展开面板】的数据，
           拿不到不影响选股与标签 —— 所以它单独显示，不冒充「计算失败」。 -->
      <div
        v-if="fetchError"
        class="tvrb-error tvrb-selectable"
      >
        {{ fetchError }}
      </div>
      <div
        v-if="!ready"
        class="tvrb-empty tvrb-selectable"
      >
        {{ reasonText }}
      </div>

      <template v-if="ready">
        <!-- 上：选股（本看板自己的选股口径）—— 行内标签与决策看板买点段完全同一套 -->
        <div class="tvrb-section">
          <!-- ★ [EBB 2026-10-13 第五轮用户口径] 退潮首日 ⇒ 整段标题变灰（用户「把买点侧的文字或者
               UI 全部变成灰色，这样空仓效果更加强烈些」）。⛔ 只是视觉灰化，不改任何数据。 -->
          <!-- ★ [CASH-ALERT-NOBUY 2026-10-16 用户口径] 空仓提醒命中 ⇒ 同样整段变灰（用户「这个提示下的
               买点侧，全部变成灰色……那个灰色的样式类似 10月13日的退潮首日那个买点侧整版灰色，
               你可以参考下」）。⇒ 灰化条件 = `cashAlert.show`（它【已包含】退潮首日：
               buildCashAlert 在退潮日返回的也是 show=true，见那条长注释）
               ⇒ ⛔ 一处条件同时覆盖两种成因，⛔ 绝不新造第二套灰化类。 -->
          <!-- ★ [EBB 2026-10-13 第六轮用户口径] 退潮首日 ⇒ 每只票的买点标签已被 Logic 层
               （_applyEbbBuyRules）一律改写成深墨【退潮不买】，原本的【持有】/ 竞价买 / 尾盘买 /
               先卖后买 等买信号作废 —— 用户「退潮当天，只有卖没有买」。
               ★ [CASH-ALERT-NOBUY 2026-10-16] 非退潮日命中空仓提醒 ⇒ 同样的覆盖式改写出
               【分歧日不买】（_applyCashAlertBuyRules）。
               ⛔ 模板零改动：两枚标签走的都是 p.buyActionTag 那一个出口（§6 收口不变）。 -->
          <div
            class="tvrb-section-title buy"
            :class="{ 'tvrb-ebb': cashAlert.show || buyDataBlocked }"
          >
            选股
          </div>
          <!-- ★★ [TVRB-DATA-GATE 2026-11-04 用户口径 · 第七轮] **数据缺失 ⇒ 今天一只票都不选**。
               用户原话：「题材没有平均量比的时候，题材量比看板选股就不能选票了，应该空仓或者提醒
               用户修复程序数据，那里应该有一个专门的提示板，写出不能选票的理由……竞价量比，
               20日涨幅，10日涨幅缺失等，数据缺失都不要选股，要有提示……不要把股票放进去了，
               这是个常识」。
               ⛔ 它必须排在【所有买点容器之前】：命中时这一段就是买点侧的全部内容。
               ⛔ 也不能挪到 v-if="ready" 之外：未就绪时给「不能选股」结论等于拿没数据当结论（§10）。
               ⚠️ 这里只是【视觉上的最后一道门】；票真正被清空是在规则层
                 （`topic-vol-ratio-rules.js#_clearBuySideForDataGate`）—— 只靠模板隐藏的话，
                 以后任何一条新通道读到 plan.blocks 就又把票放出去了。
               ⚠️ 与「占位」（divergePending / buyPending）互斥且优先：那两个是「在等」，
                 本板是「等不到的结论」。判定优先级在组合式的 buyDataBlocked（它会先看 buyPending）。 -->
          <TvrbDataGate
            v-if="buyDataBlocked"
            :gate="buyDataGate"
          />
          <template v-if="!buyDataBlocked">
            <!-- ★ [CASH-ALERT 2026-10-13 用户口径] 空仓提醒：买点侧【顶部】的大字标语。
               判据（能入选的排名第一题材平均竞价量比 < 25，或当日为【退潮首日】）与文案都在 Logic 层；
               ⛔ 它不改变选股 —— 命中时下面的题材块与股票行照常列出（用户「其它不变」）。
               ⛔ 不能挪到 v-if="ready" 之外：未就绪时给「空仓」结论等于拿没数据当量比低用（§10）。 -->
            <!-- ★ [EBB-R20c 2026-10-20 用户口径] 二次确认退潮 + 常规选出补涨题材 ⇒ 买点侧顶部的
               【节点说明】横幅：用户「这是个退潮节点大方向……新的题材符合条件，这些题材叫做补涨题材，
               因为这是个节点很重要，可能接下来会出现轮动行情……会进入了常规选股规则」。
               ⛔ 纯说明文字：文案与判据全在 Logic 层（out.ebbNodeNote，§21 模板零计算）；
               首次退潮 / 二次走兜底 ⇒ null 不渲染（那两种场景卖点横幅 + 灰化已把状态说满）。
               样式独立类 .tvrb-ebb-node-note（⛔ 不复用卖点 .tvrb-ebb-banner 类名 ——
               两处 head 文本不同，共用类名会让 DOM 查询/E2E 混淆）。 -->
            <!-- ★★ [DIVERGE-GATE 2026-10-21 用户口径] 分歧判定未就绪 ⇒ 买点侧只渲染「判定计算中」占位，
               ⛔ 绝不先把旧规则的选票渲染出去再换板（用户：「刚开始显示的是以前旧规则的票，后面停顿了
               几秒钟，才出现那个提示词分歧的信息板……我做决定很快，万一哪天它没跳转，我不就买错股票了」）。
               门控条件全在组合式 data computed（同步可判、无 setTimeout；判定落地自动重算放行一次成型）。
               ⛔ 未就绪时给「空仓 / 分歧」结论都是拿没数据当结论（§10）⇒ 占位只说【在算】，不说结论。 -->
            <div
              v-if="divergePending"
              class="tvrb-diverge-pending tvrb-selectable"
            >
              <div class="tvrb-diverge-pending-head">
                ⏳ 总龙分歧判定计算中……（先算 20 日涨幅总龙一，再比对它的 K 线）
              </div>
              <!-- ★★ [DIVERGE-GATE-2 2026-10-24] 进度小字：把「为什么在等」摆出来（分母 = 精算的票数，
                 不是判定的票数）。空 ⇒ 不渲染（§21 模板零计算，文案在组合式）。 -->
              <div
                v-if="divergeWaitText"
                class="tvrb-diverge-pending-wait"
              >
                {{ divergeWaitText }}
              </div>
              <div class="tvrb-diverge-pending-detail">
                今天可能是【总龙首次分歧】日（总龙竞价低开）⇒ 买点侧要等分歧判定落地才能给出结论：
                若确认分歧，买点侧将切换为「总龙一（下杀买）+ 不同题材主板高标 ≤2 只」的分歧板；
                若不是分歧日，则按常规规则渲染。为防止先看到旧规则选票再切换造成误判，
                判定落地前这里不显示选票。卖点侧不受影响。
              </div>
            </div>
            <!-- ★★ [BUY-SETTLE / BUY-SETTLE-2 2026-10-31 用户口径] 买点侧的选股结果会随上游数据陆续到货而变化
               ⇒ 结果没定稿前只渲染「结果确认中」占位，⛔ 绝不先拿半套输入选一票出来再换。
               用户原话（第一次）：「10月30日，打开时，出现上海九百和文投控股这两只票，后面文投控股又自动……
               我希望刚开始就显示正确的上海九百，文投控股如果不符合，最好不要显示出来，
               如果网络有延迟的话，很容易买错票。」
               用户原话（第二次）：「还是和原来一样，它最终显示正确的，但是要等几秒后……文投控股从开始
               就不要显示，很容易误导，或者你在标题栏那里提示下，等最终结果，最终结果还没出来之类的提示语」
               用户原话（第三次）：「刷新后变成了一只，后面又跳转两只，最后又变成一只，还是没有彻底解决。」
               ⇒ 所以占位里点名【还差什么】（buyPendingText），标题栏（summaryText）同一条文案，两处都能看到。
               🔴 为什么前两版没修好（⛔ 别再退回那种做法）：前两版都在做【输入侧白名单枚举】——
                 第一版只挡「9:26 竞价口径」1 项；第二版挡到 8 项（核心题材大类 / 9:26 口径 / 当日与昨日
                 十日涨幅 / 昨日退潮判定 / 近 20 日退潮历史 / 十日涨幅在列次数 / 20 日涨幅历史榜）。
                 但买点侧还会吃全局内存里的一大堆异步数据（题材库 / 竞价行 / 竞价量比 / 昨日龙头名册 /
                 灰行来源 / 20 日涨幅前五 ……）⇒ 枚举注定会漏，用户每次都能看到换票。
               ✅ 现在三道闸门（判据分别在 logic/topicvolratio/buy-settle.js 与 buy-quiesce.js）：
                 ① 已知输入全齐（同步判、无 setTimeout）；
                 ② 20 日涨幅前五有结论（最慢、能整段换板；带 6s 宽限，⛔ 不永久挂起）；
                 ③ 【结果侧】选股指纹连续 1.5s 不被推翻 —— 不枚举数据源，谁后到都挡得住。
               显示之后若结果又被推翻，会立刻挂回本占位等新的稳定版（⛔ 不让屏幕停在一批已作废的票上）。
               卖点侧不受影响（卖点不吃这些口径）。 -->
            <div
              v-if="buyPending && !divergePending"
              class="tvrb-buysettle-pending tvrb-selectable"
            >
              <div class="tvrb-buysettle-pending-head">
                ⏳ 结果确认中：买点侧的最终结果还没出来 —— 这一刻先不显示选票，请等提示消失（通常几秒）。
              </div>
              <!-- 进度小字：把「还在等什么」摆出来（空 ⇒ 不渲染，§21 模板零计算，文案在组合式） -->
              <div
                v-if="buyPendingText"
                class="tvrb-buysettle-pending-wait"
              >
                {{ buyPendingText }}
              </div>
              <!-- ★★ [UX-PROGRESS 2026-11-30 用户口径] 等待时钟：已等 X 秒 / 预计还需 Y 秒 / 请勿刷新。
                   用户原话「用户看到久久不能加载完成，就会手动刷新，又重新加载，这样反而更久」——
                   必须给出时间感与「别刷新」的明确提示（每秒只重渲染这一行，§22）。 -->
              <div
                v-if="buyWaitClockText"
                class="tvrb-buysettle-pending-clock tvrb-selectable"
              >
                {{ buyWaitClockText }}
              </div>
              <div class="tvrb-buysettle-pending-detail">
                买点侧要凑齐好几份数据才敢定稿：早上 9:26 竞价那一刻的十日涨幅、核心题材大类与题材库怎么分组、
                昨日退潮判定与近 20 日退潮历史、还有决定退潮替补的 20 日涨幅前五。这些数据是陆续到货的，
                中途算出来的票**还会变**。为了不让你先看到一批错票再被换掉（很容易买错），
                结果定稿前这里不显示选票；定稿后一次性给出，之后不会再变。卖点侧不受影响。
              </div>
            </div>
            <template v-if="!divergePending && !buyPending">
              <!-- ★★ [NET-QUIET 2026-10-31] 上游读取超时警示（只有「请求 25s 未归零」才出现）：
                 此时放行的是【已到的数据】，必须让用户知道这批票可能随后还会变（§10 不确定必须可见）。
                 ⛔ 不要把它做成「占位」—— 那会让看板看起来永远打不开。 -->
              <div
                v-if="buyDataWarning"
                class="tvrb-buystale-warn tvrb-selectable"
              >
                {{ buyDataWarning }}
              </div>
              <div
                v-if="ebbNodeNote"
                class="tvrb-ebb-node-note tvrb-selectable"
              >
                <div class="tvrb-ebb-node-note-head">
                  {{ ebbNodeNote.headline }}
                </div>
                <div class="tvrb-ebb-node-note-detail">
                  {{ ebbNodeNote.detail }}
                </div>
              </div>
              <TvrbCashAlert :alert="cashAlert" />
              <!-- ★★ [ABN-TB 2026-11-17 用户口径] 第三十四条【延伸】「异动第三天 · 同题材不买」提示板。
                 用户原话：「也就是重点监控第三天，第四天按照正常流程走，你添加下这个规则并在提示板上标明。」
                 ⛔ 与上面那块空仓标语【刻意分开】：空仓标语（cashAlert.show）驱动买点侧【整段灰化】，
                    那是「全场空仓」的语义；本条只禁【同题材】，其它题材今天该买照买 ⇒
                    借用那块会让今天真要买的票也被灰掉（§6 结论各自一处，⛔ 不混用一个开关）。
                 ⚠️ 判据 / 文案 / 剔除名单全在 Logic 层（abnormal-topic-ban.js + _applyAbnormalTopicBan），
                    模板只摆放（§21 零计算）。不是第三天 / 判不出且无缺口 ⇒ 组件自己 v-if 不渲染。 -->
              <TvrbAbnormalTopicBan :notice="abnormalTopicBanNotice" />
              <!-- ★★ [ABN-DEV 2026-11-14 用户口径] 官方偏离值参考面板：
                 「特别是竞价时，或者收盘后，我看一遍股票或者市场前十，就知道怎么参考了」。
                 ⚠️ 它渲染在灰化容器【之外】：偏离值是客观行情事实，买点侧整片灰（监管异动）时
                    更需要看 —— 灰色会让用户以为是「被禁的票」，而这张表说的是「离红线多远」。
                 ⛔ 面板与选股结论无关：只读，不参与任何判定。 -->
              <TvrbDeviationBoard
                :rows="deviationRows"
                :meta="deviationMeta"
                @toggle-basis="toggleDeviationBasis"
              />
              <!-- ★★ [RULE-35-RENDER 2026-11-19 用户口径] 第三十五条【30日涨幅抱团】买点：
               用户原话「11月17日……如果有同题材的股票在30日涨幅中排前三，那么就优先选，记住是竞价口径，
               上面的那个补涨题材选票要让路（也就是三十一条让路，不选，不用这条）」。
               ⛔ 必须渲染在 .tvrb-buy-list 之外（那个容器挂着父级 filter: grayscale(1)，
                  放进去等于把今天要买的那只也灰掉），且排在【最前面】—— 它是【覆盖式】的一条，
                  命中时 三十 / 三十一 / 三十二 全部让路，今天唯一能买的就是这一只。
               ⛔ 类名独立（.tvrb-top30-huddle-only-*）—— 六条规则各不相同，DOM 查询不能混。
               ⚠️ 判不出 / 同大类不在前三 ⇒ null ⇒ 不渲染（= 回到三十/三十一，§10 不拿空壳冒充结论）。 -->
              <div
                v-if="top30Huddle"
                class="tvrb-top30-huddle-only-buy"
                :class="{ 'tvrb-abnormal-gray': abnormalGray || (!!top30Huddle.abnormalTopicGray) }"
              >
                <div class="tvrb-top30-huddle-only-label tvrb-selectable">
                  30日涨幅抱团 · 买点（第三十五条 · 从30日涨幅前三选，不是选题材）
                </div>
                <div class="tvrb-top30-huddle-only-note tvrb-selectable">
                  题材已退潮（整段灰化），但它的票仍在【30日涨幅主板前三】之内（9:26 竞价口径）⇒
                  行情差时资金会继续抱团最强的那个，还没轮到补涨 —— 这一只是今天可以买的，
                  第三十条 / 第三十一条 / 第三十二条今天一条都不出票。
                </div>
                <TvrbBuyBlock
                  :block="top30Huddle"
                  :head-text="top30Huddle.block.topic"
                />
              </div>
              <!-- ★★ [NEW-DRAGON-LIFE 2026-11-28 用户口径] 第三十七条【新龙续命】买点：
               用户原话「范围对的空仓提醒日 / 标签是新龙续命 / 同日多票，原版可以分开，票重复不要紧，
               这样就能相互印证，更加说明这只票的可靠性。简洁版可以合并成一只，并同时打上标签。
               注意说明文字也一起写上。」
               ⛔ 渲染在 .tvrb-buy-list 之外（父级 filter: grayscale(1) 会把今天要持有的票也灰掉）。
               ⚠️ null ⇒ 不渲染（非空仓日 / 昨日没买 / 今日不是龙一 / 更高级规则让路，§10）。 -->
              <div
                v-if="newDragonLife"
                class="tvrb-new-dragon-life-buy"
                :class="{
                  'tvrb-abnormal-gray': abnormalGray,
                  'tvrb-new-dragon-life-buy--dev-warn': newDragonLife.devWarn
                }"
              >
                <div class="tvrb-new-dragon-life-label tvrb-selectable">
                  <span class="tvrb-new-dragon-life-rule">{{ newDragonLife.devWarn ? newDragonLife.devWarnRuleNo : '第三十七条' }}</span>
                  <span class="tvrb-new-dragon-life-title">{{ newDragonLife.devWarn ? newDragonLife.devWarnTitle : '新龙续命 · 只持有（冲高就出）' }}</span>
                  <span class="tvrb-new-dragon-life-sub">{{ newDragonLife.devWarn ? newDragonLife.devWarnSub : '昨日买过 · 今天绝不买入 · 冲高就卖' }}</span>
                </div>
                <div class="tvrb-new-dragon-life-note tvrb-selectable">
                  <template v-if="newDragonLife.devWarn">{{ newDragonLife.devWarnNote }}</template>
                  <template v-else>
                    今天建议空仓（第一题材平均竞价量比 &lt; 25、整段灰化），
                    但这一只是【昨天买点侧已经买过】、今天【仍然是所在题材龙一】的票 ⇒
                    龙头还在续命。<b>这一行不是买入信号</b>：今天绝不新开仓，只持有；
                    竞价或盘中冲高就获利了结 —— 竞价涨停 ≈ +10% 已经到顶【必出】，一般 +5% 左右就可以走。
                  </template>
                  <span class="tvrb-new-dragon-life-caveat">{{ newDragonLife.devWarn ? '❗ 只认 near / severe（10日≥90% / 30日≥180%）；watch 不算。' : '退潮题材不续命；越红线 / 逼近红线（34 / 36）优先。' }}</span>
                </div>
                <TvrbBuyBlock
                  :block="newDragonLife"
                  :head-text="newDragonLife.block.topic"
                />
              </div>
              <!-- ★★ [WEAK-HUDDLE 2026-10-27 用户口径] 第三十条【弱势切抱团】买点：
               用户原话「…从灰色的题材块中核对 20 日涨幅，看有没有排名前三的股票在其中（同题材），
               如果有再重新选入，因为行情差时，选市场龙头（也是题材龙头），叫弱势切抱团。
               并放在最前面，添加文字，弱势切抱团。」⇒ 所以它排在所有「灰化容器之外的买点」的【第一位】。
               ⛔ 与退潮替补 / 分歧买点 / 新龙 / 十日候补同一理由：必须渲染在 .tvrb-buy-list 之外
                 （那个容器挂着父级 filter: grayscale(1)，CSS 的 filter 无法被子元素撤销，
                   放进去等于把今天要买的这只也灰掉）。
               ⛔ 类名独立（.tvrb-weak-huddle-only-*）—— 五条规则各不相同，DOM 查询不能混。
               ⚠️ 没有票进 20日涨幅主板前三 ⇒ 不渲染（= 就是纯空仓，与改造前一致，§11）。 -->
              <div
                v-if="weakHuddle"
                class="tvrb-weak-huddle-only-buy"
                :class="{ 'tvrb-abnormal-gray': abnormalGray || (!!weakHuddle.abnormalTopicGray) }"
              >
                <div class="tvrb-weak-huddle-only-label tvrb-selectable">
                  弱势切抱团 · 买点（第三十条 · 从市场龙头选，不是选题材）
                </div>
                <div class="tvrb-weak-huddle-only-note tvrb-selectable">
                  题材已退潮（整段灰化、今天不开新仓），但它的票在【20日涨幅主板前三】之内 ⇒
                  行情差时资金会抱团最强的市场龙头 —— 这一只是今天可以买的。
                </div>
                <TvrbBuyBlock
                  :block="weakHuddle"
                  :head-text="weakHuddle.block.topic"
                />
              </div>
              <!-- ★★ [CATCH-UP 2026-10-27 用户口径] 第三十一条【补涨题材】买点：
               用户原话「这个题材因为平均量比不符，所以是灰色，需要添加下规则，如果20日涨幅（竞价口径），
               该题材的股票有2-3只处在6-10名中……那么称做补涨题材，补涨题材一般处在低位，所以很多时候
               该题材的平均量比不符，但是后期涨势却很好，但是选票的时候只选连板票比较强势」。
               ⛔ 与弱势切抱团同一理由：必须渲染在 .tvrb-buy-list 之外 —— 那个容器挂着父级
                 filter: grayscale(1)，CSS 的 filter 无法被子元素撤销，放进去等于把今天要买的这只也灰掉。
               ⚠️ 排在【弱势切抱团之后】（用户「放在最前面」只针对第三十条；本条是「低位补涨」，
                  强度低于「市场龙头抱团」，语序上不能抢前面）。
               ⛔ 类名独立（.tvrb-catchup-only-*）—— 六条规则各不相同，DOM 查询不能混。
               ⚠️ 没命中（数量不在 2~3 / 一只连板都没有 / 6~10 名里没这个题材）⇒ null 不渲染，
                  只在 cashAlert 的 notes 里说清为什么没生效（§11 不删不改既有内容）。 -->
              <div
                v-if="catchUp"
                class="tvrb-catchup-only-buy"
                :class="{ 'tvrb-abnormal-gray': abnormalGray || (!!catchUp.abnormalTopicGray) }"
              >
                <div class="tvrb-catchup-only-label tvrb-selectable">
                  补涨题材 · 买点（第三十一条 · 20日涨幅第 6~10 名里只选连板票）
                </div>
                <div class="tvrb-catchup-only-note tvrb-selectable">
                  题材已退潮（平均量比不达 25，整段灰化），但它在【20日涨幅主板第 6~10 名】里恰好占了
                  2~3 只 —— 这是【低位补涨题材】：题材本身还没被资金充分挖掘，先头部队已经排在后面蓄势，
                  后期往往涨得更好。这里【只选其中的连板票】，不选跟风的。
                </div>
                <TvrbBuyBlock
                  :block="catchUp"
                  :head-text="catchUp.block.topic"
                />
              </div>
              <!-- ★★ [EBB-R8 2026-10-14 → EBB-R20 2026-10-20 用户口径] 退潮日【买点侧替补（≤2 只）】：
               用户原话「从20日涨幅中的总龙一到总龙五选出两只排名靠前的……剩下的就选排名靠前的那两只」。
               ⛔ 它【必须】渲染在 .tvrb-buy-list【之外】—— 那个容器挂着父级 filter: grayscale(1)，
                  CSS 的 filter 无法被子元素撤销；放进去就等于把「今天能下手的替补」也灰掉了。
               ⛔ 它【不在】blocks 里（见组合式的 ebbBuy），是独立的一段；不是退潮日 / 选不出 ⇒ 整个容器不渲染。
               ⚠️ 容器标签由 Logic 下发（ebb.buyOnlyLabelText，§21 模板零计算）；head-text 传块的合成题材头。 -->
              <div
                v-if="ebbBuy"
                class="tvrb-ebb-only-buy"
                :class="{ 'tvrb-abnormal-gray': abnormalGray || (!!ebbBuy.abnormalTopicGray) }"
              >
                <div class="tvrb-ebb-only-label tvrb-selectable">
                  {{ ebb && ebb.buyOnlyLabelText ? ebb.buyOnlyLabelText : '退潮替补 · 买点' }}
                </div>
                <TvrbBuyBlock
                  :block="ebbBuy"
                  :head-text="ebbBuy.block.topic"
                />
              </div>
              <!-- ★★ [DIVERGE 2026-10-20 用户口径] 市场总龙一【首次分歧】日的分歧买点（总龙一下杀买 +
               不同题材主板高标 ≤2 只）。结构与退潮替补同一形态：渲染在灰化容器 .tvrb-buy-list【之外】
               （今天真要买的那几只不能被 grayscale 吞掉）；不是分歧日 / 退潮日接管 ⇒ 不渲染。
               ⛔ 类名独立（.tvrb-diverge-only-*）—— 与退潮替补是两条规则，DOM 查询不能混。 -->
              <div
                v-if="divergeBuy"
                class="tvrb-diverge-only-buy"
                :class="{ 'tvrb-abnormal-gray': abnormalGray || (!!divergeBuy.abnormalTopicGray) }"
              >
                <div class="tvrb-diverge-only-label tvrb-selectable">
                  总龙首次分歧 · 买点（第二十五条）
                </div>
                <!-- ★ [DIVERGE-MANTRA 2026-10-21 用户口径] 用户指定的口诀，要求「醒目些」——
                 纯展示文案（与上面 label 同一先例：静态标语放视图层），样式见 .tvrb-diverge-mantra。 -->
                <div class="tvrb-diverge-mantra tvrb-selectable">
                  买在分歧，卖在一致，分歧切核心，弱势切抱团
                </div>
                <TvrbBuyBlock
                  :block="divergeBuy"
                  :head-text="divergeBuy.block.topic"
                />
              </div>
              <!-- ★★ [SWITCH 2026-10-22 用户口径] 第二十八条【新龙 / 新题材切换日】的新龙那一行。
               结构与退潮替补 / 分歧买点同一形态：渲染在灰化容器 .tvrb-buy-list【之外】
               （今天真要买的那一只不能被 grayscale 吞掉）；不是切换日 / 选不出新龙 ⇒ 不渲染。
               ⛔ 类名独立（.tvrb-newdragon-only-*）—— 三条规则各不相同，DOM 查询不能混。
               注：常规侧在同一天已被 Logic 层【收紧】成「一个题材、一只票」（第二十八条），
                   所以这里看到的就是今天的全部买点：新龙 + 常规那一只。 -->
              <div
                v-if="newDragon"
                class="tvrb-newdragon-only-buy"
                :class="{ 'tvrb-abnormal-gray': abnormalGray || (!!newDragon.abnormalTopicGray) }"
              >
                <div class="tvrb-newdragon-only-label tvrb-selectable">
                  新龙 / 新题材切换日 · 买点（第二十八条）
                </div>
                <TvrbBuyBlock
                  :block="newDragon"
                  :head-text="newDragon.block.topic"
                />
              </div>
              <!-- ★★ [NEXT-DAY-BUY 2026-11-27 用户口径 · 规则手册八修] 第二十八条【次日承接 · 新龙】：
               昨天（切换日）选出的新龙，今天才是真正要买的那一天。
               结构与「新龙」那一块并列（同样在灰化容器 .tvrb-buy-list【之外】—— 今天真要买的票
               不能被 grayscale 吞掉）；没有上一日名单 ⇒ Logic 层给 null ⇒ 这里不渲染。
               ⛔ 类名独立（.tvrb-ndc-*）—— 与第二十八「新龙」块是两条时间线，DOM 查询不能混。
               ⚠️ 组件也是独立的（TvrbNextDayCarryBlock）：本块是【跨日兑现】语义，
                  塞进 TvrbBuyBlock 会让「今天选」和「昨天选」两套字段互相污染。 -->
              <TvrbNextDayCarryBlock
                v-if="nextDayCarry"
                :block="nextDayCarry"
              />
              <!-- ★★ [ROUNDABOUT 2026-11-29 用户口径] 第三十九条【绕异动成功（假死回生）】：
               前两个交易日（同一窗口）连续两天逼近红线、今天脱离且竞价高开 ⇒ 这只票是今天【唯一可买】。
               它【不在任何题材块里】时单独列在这里（灰化容器 .tvrb-buy-list【之外】——
               唯一能买的那一只不能被 grayscale 吞掉）；命中股已在题材块里 / 未命中 / 判不出 ⇒ null ⇒ 不渲染。
               ⛔ 类名独立（.tvrb-roundabout-only-*）—— 与其它通道各不相同，DOM 查询不能混。 -->
              <div
                v-if="roundaboutBuy"
                class="tvrb-roundabout-only-buy"
              >
                <div class="tvrb-roundabout-only-label tvrb-selectable">
                  绕异动成功 · 唯一可买（第三十九条 · 三天竞价口径偏离，不是选题材）
                </div>
                <TvrbBuyBlock
                  :block="roundaboutBuy"
                  :head-text="roundaboutBuy.block.topic"
                />
              </div>
              <!-- ★★ [NEW-CYCLE 2026-12-02 用户口径] 第四十条【首日破百 · 新周期】：
               前一交易日「最近多板」< 100、当天 > 100 ⇒ 新周期节点；
               只买一字最多题材里的 20日总龙 + 连板最高（相同 ⇒ 1 只），其它全部让路（唯一保留第三十七条续命）。
               它【不在常规题材块里】，单独列在灰化容器 .tvrb-buy-list【之外】——
               今天唯一能买的 1~2 只不能被 grayscale 吞掉；未命中 / 判不出 ⇒ null ⇒ 不渲染。
               ⛔ 类名独立（.tvrb-newcycle-only-*）—— DOM 查询不能与其它通道混。 -->
              <div
                v-if="newCycleBuy"
                class="tvrb-newcycle-only-buy"
              >
                <div class="tvrb-newcycle-only-label tvrb-selectable">
                  {{ newCycleBuy.title || '首日破百 · 新周期买点（第四十条 · 只买 1~2 只，旧规则全部让路）' }}
                </div>
                <TvrbBuyBlock
                  :block="newCycleBuy"
                  :head-text="newCycleBuy.block.topic"
                />
              </div>
              <!-- ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条【弱势市场补涨票】：
               当天市龙一 30日涨幅（9:25 竞价口径）< 100%（弱势市场）⇒ 从主板 11~15 名里取
               排名变化 ≥ 8 且名次最靠前的那 1 只；命中时 28/29/30/31/32/35 让路、37 续命不动。
               它【不在常规题材块里】，单独列在灰化容器 .tvrb-buy-list【之外】——
               今天真要买的那一只不能被 grayscale 吞掉；未命中 / 判不出 / gate 不成立 ⇒ null ⇒ 不渲染。
               ⛔ 类名独立（.tvrb-r30weak-only-*）—— DOM 查询不能与其它通道混。 -->
              <div
                v-if="range30WeakCatchup"
                class="tvrb-r30weak-only-buy"
                :class="{ 'tvrb-abnormal-gray': abnormalGray || (!!range30WeakCatchup.abnormalTopicGray) }"
              >
                <div class="tvrb-r30weak-only-label tvrb-selectable">
                  弱势市场补涨票 · 买点（第四十八条 · 市龙一 &lt; 100% ⇒ 主板 11~15 名里排名变化 ≥ 8，只取名次最靠前的 1 只）
                </div>
                <div class="tvrb-r30weak-only-note tvrb-selectable">
                  当天市龙一 30日涨幅（9:25 竞价口径）&lt; 100% ⇒ 龙头只打宽度、高度不够 ⇒
                  改选市场补涨的票（不是选题材）；命中时 第二十八 / 二十九 / 三十 / 三十一 / 三十二 / 三十五条今天让路，
                  第三十七条续命不变，第三十四条全场空仓更严优先。
                </div>
                <TvrbBuyBlock
                  :block="range30WeakCatchup"
                  :head-text="range30WeakCatchup.block.topic"
                />
              </div>
              <!-- ★★ [R10-BACKUP 2026-10-24 用户口径] 第二十九条【十日涨幅 · 在列次数候补】那一只。
               结构与退潮替补 / 分歧买点 / 新龙同一形态：渲染在灰化容器 .tvrb-buy-list【之外】
               （今天真要买的那一只不能被 grayscale 吞掉）；不需要候补 / 选不出 / 次数未到 ⇒ 不渲染。
               ⛔ 类名独立（.tvrb-r10backup-only-*）—— 四条规则各不相同，DOM 查询不能混。
               ★ [R10-STOCK-LEVEL 2026-10-24] 它是【股票级通道】（从全市场选股，不选题材）：
                 ① 第二题材被作废时这一块补上（被作废那块已由 Logic 层整块删除）；
                 ② 【第一题材量比不达标 ⇒ 整段灰化空仓】时也会出现在这里 —— 这一块【不灰】，
                    它与上方灰化块里的同一只票重复出现是设计如此（题材结论 ≠ 股票结论）。
                 所以本块的存在【不代表】上方一定被删掉了一个题材块。 -->
              <div
                v-if="range10Backup"
                class="tvrb-r10backup-only-buy"
                :class="{ 'tvrb-abnormal-gray': abnormalGray || (!!range10Backup.abnormalTopicGray) }"
              >
                <div class="tvrb-r10backup-only-label tvrb-selectable">
                  十日涨幅候补 · 买点（第二十九条 · 全市场选股，不是选题材）
                </div>
                <TvrbBuyBlock
                  :block="range10Backup"
                  :head-text="range10Backup.block.topic"
                />
              </div>
              <!-- 退潮首日 / 空仓提醒：股票块整体灰化（⛔ 上面的空仓标语【不灰】—— 它正是要被看见的那一条）
               ⛔ 上面那只【唯一买点】也不灰（它在本次容器之外，见上）。
               ★ [CASH-ALERT-NOBUY 2026-10-16] 条件 = cashAlert.show（含退潮首日，同上面的标题一处口径）。 -->
              <div
                class="tvrb-buy-list"
                :class="{ 'tvrb-ebb': cashAlert.show }"
              >
                <!-- ★ [EBB-D1 2026-10-21] b.prevEbbGray（Logic 层旗子）⇒ 只给【昨日二次确认退潮】那一个
                 题材块挂灰化类（第二十六条：整块灰化 + 退潮不买，其它题材块不灰）。
                 ★★ [LEADER-LIMITDOWN 2026-11-02] b.leaderLimitDownGray ⇒ 第三十二条【题材龙一竞价跌停】
                 那一个题材块同样整块灰化（块内票标签 = 【龙一跌停不买】）——
                 判断口径只有 Logic 层的旗子，⛔ 视图不自己比对涨幅 / 跌停（§6 判定唯一）。
                 ★★ [TOPIC-INNER-SELECT 2026-11-17] b.topicVolWeakGray ⇒ 第二十九条【灰块】
                 （排名第二的题材量比不达标、且在本题材内按十日涨幅前十也选不出合格票）——
                 块照常列出但整块灰化、每只票挂【题材量比不达标 · 不开新仓】。
                 ⛔ 走 TvrbBuyBlock 的可选 prop（§11 缺省 false = 其它消费方零行为），不新造灰化 CSS。
                 ★★ [ABN-TB 2026-11-17] b.abnormalTopicGray ⇒ 第三十四条【延伸】异动第三天
                 「同题材不买」那一个题材块（块内票标签 = 【异动同题材不买】）——
                 只灰这一个块，其它题材块照常（用户「其它题材不受影响」）。 -->
                <TvrbBuyBlock
                  v-for="b in blocks"
                  :key="'tvrb-buy-' + b.topic"
                  :block="b"
                  :gray="!!b.prevEbbGray || !!b.leaderLimitDownGray || !!b.topicVolWeakGray || (!!b.abnormalTopicGray) || !!b.newCycleGray"
                />
              </div>
              <div
                v-if="blocks.length === 0"
                class="tvrb-empty tvrb-selectable"
              >
                当日没有满足条件的题材（题材数量 ≥ 4 只）
              </div>
            </template>
          </template>
        </div>

        <!-- 蚂蚁线分隔（与决策看板同款视觉语言） -->
        <div class="tvrb-sep" />

        <!-- 下：卖点（与决策看板卖点段同一份实现；候选 = 昨日打过「买」标签的股票） -->
        <div class="tvrb-section">
          <div class="tvrb-section-title sell">
            卖点
          </div>
          <!-- ★ [EBB 2026-10-13 第五轮用户口径] 退潮首日的【说明】—— 用户「你帮我完善下题材量比规则，
               并改下标签和说明」里的「说明」。文案全在 Logic 层（detectEbbDay，§21 模板零计算）。 -->
          <div
            v-if="ebb"
            class="tvrb-ebb-banner tvrb-selectable"
          >
            <div class="tvrb-ebb-banner-head">
              {{ ebb.headline }}
            </div>
            <div class="tvrb-ebb-banner-detail">
              {{ ebb.detail }}
            </div>
          </div>
          <TvrbSellBlock
            v-for="g in sellGroups"
            :key="'tvrb-sell-' + g.groupKey"
            :group="g"
          />
          <div
            v-if="sellGroups.length === 0"
            class="tvrb-empty tvrb-selectable"
          >
            {{ sellEmptyText }}
          </div>
        </div>

        <!-- 看板级说明：被排除的题材（数量不足 / 不足两个题材）—— 圈起来 + 浅底色 -->
        <div
          v-for="(n, i) in notes"
          :key="'g-note-' + i"
          class="tvrb-block-note tvrb-note-box tvrb-selectable"
        >
          {{ n }}
        </div>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, provide } from 'vue';
import TvrbRulesHint from '../components/topicvolratio/TvrbRulesHint.vue';
import TvrbBuyBlock from '../components/topicvolratio/TvrbBuyBlock.vue';
import TvrbCashAlert from '../components/topicvolratio/TvrbCashAlert.vue';
// ★★ [ABN-TB 2026-11-17 用户口径] 第三十四条【延伸】异动第三天「同题材不买」提示板（纯展示）
import TvrbAbnormalTopicBan from '../components/topicvolratio/TvrbAbnormalTopicBan.vue';
// ★★ [ABN-DEV 2026-11-14 用户口径] 官方偏离值参考面板（「看一遍市场前十就知道怎么参考」）
import TvrbDeviationBoard from '../components/topicvolratio/TvrbDeviationBoard.vue';
// ★★ [TVRB-DATA-GATE 2026-11-04 用户口径 · 第七轮] 数据缺失 ⇒ 不能选股的专用提示板
import TvrbDataGate from '../components/topicvolratio/TvrbDataGate.vue';
import TvrbSellBlock from '../components/topicvolratio/TvrbSellBlock.vue';
// ★★ [NEXT-DAY-BUY 2026-11-27 用户口径·八修] 第二十八条【次日承接 · 新龙】的独立小买点块。
//    ⛔ 刻意不复用 TvrbBuyBlock：那边是「今天按题材选出来的票」，本块是「昨天选、今天买」的跨日语义，
//      混在一起以后改任一条规则都会互相污染（用户要求「避免搞混以前逻辑」）。
import TvrbNextDayCarryBlock from '../components/topicvolratio/TvrbNextDayCarryBlock.vue';
import { useTopicVolRatioBoard } from '../composables/useTopicVolRatioBoard.js';

// ⛔ 只调用一次组合式：重复调用会拿到【另一套 ref】，expose 出去的 refresh 就刷新不到本实例上
const board = useTopicVolRatioBoard();

// 把同一份 board 实例下发给【选股块 / 卖点块】两个组件（它们用 inject('topicVolRatioBoard') 取
//   penOpenSet / togglePens）——与决策看板 provide('decisionBoard') 同一范式：
//   展开态只有一份（§6 单一真相），子组件不新建状态、不复制一份 board。
provide('topicVolRatioBoard', board);

const {
  expanded,
  rulesOpen,
  compactOpen,
  errorText,
  fetchError,
  ready,
  reasonText,
  blocks,
  sellGroups,
  // ★ [SELL-EMPTY-GUARD 2026-11-12] 卖点空态文案：区分「真的没票」/「标签库没读回」/「昨日存档未知」
  sellEmptyText,
  notes,
  cashAlert,
  // ★★ [ABN-DEV 2026-11-14 用户口径] 官方偏离值面板的两份数据（行 + 表头/说明，文案全在 Logic 层）
  deviationRows,
  deviationMeta,
  // ★★ [DEV-BASIS 2026-11-24 用户口径] 「竞价口径 toggle」—— 切「看哪一套」，不重新取数
  toggleDeviationBasis,
  // ★★ [ABNORMAL-ALL 2026-11-13] 监管异动 ⇒ 买点侧【全部】灰色（含六个灰化容器之外的独立块）。
  //   判据只在 Logic 层（abnormal-overlay#isAbnormalAllGray），模板零计算（§21）。
  abnormalGray,
  // ★★ [ABN-TB 2026-11-17 用户口径] 第三十四条【延伸】异动第三天「同题材不买」的提示板
  //   （{headline, detail}，文案全在 Logic 层 abnormal-topic-ban.js，模板零计算 §21）
  abnormalTopicBanNotice,
  ebb,
  ebbBuy,
  ebbNodeNote,
  divergeBuy,
  divergePending,
  divergeWaitText,
  // ★★ [BUY-SETTLE 2026-10-31 用户口径] 买点侧 7 项异步输入未全部落地 ⇒ 收起选票、只挂占位
  buyPending,
  // 占位小字「还差：A · B · C」—— 用户明确要的「提示下，等最终结果」
  buyPendingText,
  // ★★ [UX-PROGRESS 2026-11-30 用户口径] 等待时钟（已等 X 秒 · 预计还需 Y 秒 · 请勿刷新）
  buyWaitClockText,
  // ★★ [NET-QUIET 2026-10-31] 读取超时警示（只有在途请求 25s 未归零才出现，§10 不确定必须可见）
  buyDataWarning,
  // ★★ [TVRB-DATA-GATE 2026-11-04 用户口径 · 第七轮] 数据缺失 ⇒ 今天不能选股
  //   （buyDataBlocked = 唯一开关；buyDataGate = 缺项清单，文案全在 Logic 层，模板零计算）
  buyDataGate,
  buyDataBlocked,
  // ★★ [SWITCH 2026-10-22 用户口径] 第二十八条新龙 / 切换日（switchDay 的文案已由 Logic 层写进
  //   block.reason / notes，模板不需要它 ⇒ ⛔ 不解构，免得留一个未使用变量）
  newDragon,
  // ★★ [NEXT-DAY-BUY 2026-11-27 用户口径·八修] 第二十八条【次日承接 · 新龙】（昨天选、今天买）。
  //   没有上一日名单 / 那天确实没有 ⇒ null ⇒ 不渲染（§10 不拿空壳冒充结论）。
  nextDayCarry,
  // ★★ [R10-BACKUP 2026-10-24 用户口径] 第二十九条「十日涨幅 · 在列次数候补」那一只
  //   （同样渲染在灰化容器【之外】：题材量比太小被作废后，它才是今天真正要买的那一只）
  range10Backup,
  // ★★ [RULE-35-RENDER 2026-11-19] 第三十五条「30日涨幅抱团」买点块
  //   （渲染在灰化容器【之外】、排在【最前面】—— 它命中时 三十/三十一/三十二 三条全部让路）
  top30Huddle,
  // ★★ [WEAK-HUDDLE 2026-10-27 用户口径] 第三十条「弱势切抱团」买点块
  //   （渲染在灰化容器【之外】且排在所有前置买点的【第一位】—— 用户「放在最前面」）
  weakHuddle,
  // ★★ [CATCH-UP 2026-10-27 用户口径] 第三十一条「补涨题材」买点块
  //   （渲染在灰化容器【之外】、排在弱势切抱团之后 —— 低位补涨的强度低于市场龙头抱团）
  catchUp,
  // ★★ [NEW-DRAGON-LIFE 2026-11-28 用户口径] 第三十七条「新龙续命」买点块
  //   （渲染在灰化容器【之外】—— 空仓日里昨日买过、今日仍是龙一的续命票）
  newDragonLife,
  // ★★ [ROUNDABOUT 2026-11-29 用户口径] 第三十九条「绕异动成功」买点块
  //   （渲染在灰化容器【之外】—— 当天唯一可买的那一只，常规题材块其它票已灰化）
  roundaboutBuy,
  // ★★ [NEW-CYCLE 2026-12-02 用户口径] 第四十条「首日破百 · 新周期」买点块（灰化容器之外）
  newCycleBuy,
  // ★★ [RANGE30-WEAK-CATCHUP 2026-12-19 用户口径] 第四十八条「弱势市场补涨票」买点块（灰化容器之外）
  range30WeakCatchup,
  summaryText,
  rulesLines,
  toggleExpand,
  toggleCompact,
  setRulesOpen
} = board;

// 与早盘竞价 / 涨跌停 / 决策 / 分笔同款三角（实心 ▲/▼），别再各写一套
const toggleArrow = computed(() => (expanded.value ? '▲' : '▼'));

// 与其它看板同款契约（AuctionBoard / LimitBoard / DecisionBoard 都是 defineExpose({ refresh })）
defineExpose({ refresh: board.refresh });
</script>
