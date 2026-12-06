<template>
  <div
    id="gestureArea"
    class="container"
  >
    <!-- 日期导航 -->
    <div class="date-nav">
      <button
        class="nav-btn"
        @click="goToPrevDay"
      >
        ‹
      </button>
      <div
        class="date-selector"
        @click="openDatePicker"
      >
        <div class="date-text" data-role="current-date">
          {{ currentDate }}
        </div>
        <div style="font-size:11px;margin-top:4px">
          <span>{{ weekdayText }}</span>
          <!-- [MARKET-STATUS 2026-10-01] 原来是硬编码的绿色「市」，假期（含周末）也照显示，
               与日历上标红的假期自相矛盾（用户反馈：日期标红了下边还写绿色的「市」）。
               改为按 isTradingDay(currentDate) 派生：交易日 → 绿「市」；非交易日 → 红「休」。
               红色样式复用 base.css 里早已存在的 .market-closed（红底红字），⛔ 不新增 CSS。 -->
          <span
            class="market-status"
            :class="isTradingDayNow ? 'market-open' : 'market-closed'"
            data-role="market-status"
            :data-trading="isTradingDayNow ? '1' : '0'"
          >{{ isTradingDayNow ? '市' : '休' }}</span>
        </div>
      </div>
      <button
        class="nav-btn"
        @click="goToNextDay"
      >
        ›
      </button>
      <button
        class="today-btn"
        @click="goToday"
      >
        今天
      </button>
    </div>

    <!-- 统计导航栏（模式看板上方） -->
    <div class="stats-nav-bar">
      <button
        class="stats-nav-btn weekly"
        :class="{ active: boardView === 'weekly' }"
        @click="statsView.setMode('weekly')"
      >
        本周统计
      </button>
      <button
        class="stats-nav-btn monthly"
        :class="{ active: boardView === 'monthly' }"
        @click="statsView.setMode('monthly')"
      >
        本月统计
      </button>
      <button
        class="stats-nav-btn back-current"
        @click="goToday"
      >
        返回当前
      </button>
    </div>

    <PatternBoard />

    <!-- [P1-8] trading 态看板由 v-if 改 v-show：跨周末/切 tab 不再 destroy→重建→重查→重算→重订阅。
         组件仅挂载一次（display 切换），日期刷新仍由各看板内部 watch(uiStore.currentDate) 驱动。

         ⚠️ [LAZY-BOARD 2026-10-26 评估后不采用] 曾试验「进视口才挂载」以减少启动请求，
           已否决：这 14 个看板【折叠态仍要显示各自的摘要】（如涨跌停头部的「涨停 59 / 跌停 3」），
           而摘要来自它们自己拉的数据；不挂载 ⇒ 页面会变成只剩几个标题、摘要是空的，
           属于功能退化（§11）。⇒ 首屏请求量的治理放在 Data 层的「同一查询合并」上
           （见 src/data/query-memo.js 及各表注释），不动这里的挂载方式。 -->
    <BiddingBoard v-show="boardView === 'trading'" />
    <JiwangBoard v-show="boardView === 'trading'" />
    <StatsBoard v-show="boardView === 'trading'" />
    <!-- 【REMOVED 2026-10-26】原 <StarStatsBoard>（「题材星标签统计」= 甜甜圈 / 扇形统计看板）。
         用户口径：「题材性标签统计那个看板去掉，就是甜甜圈，扇形统计那个，那个也没用，
         全部去除，不要隐藏」⇒ 连组件文件、样式块一并真删（同 (AC) 自选股口径）。
         ⛔ 不是 v-show / v-if 隐藏。数据层零影响：该看板是纯消费方（只读 auction 内存
         + 题材分组，不发请求、不落库），删除后 auction 数据与题材规则照旧（§6 未变）。 -->
    <EmotionBoard v-show="boardView === 'trading'" />
    <!-- 「涨跌停」看板：独立看板组件（在情绪看板之下、早盘竞价看板之上） -->
    <LimitBoard v-show="boardView === 'trading'" />
    <!-- 「连板天梯晋级」看板：独立看板组件（在涨跌停看板【下面】、竞价一字看板【上面】）。
         数据 100% 照搬早盘竞价（同一份内存数据，连板/竞价涨幅/一字/收盘停板/十日涨幅/题材
         全部复用既有单一真相），不发请求、不落库 —— 收盘覆盖涨幅后晋级成败自动跟着翻。 -->
    <LadderBoard v-show="boardView === 'trading'" />
    <!-- 【REMOVED 2026-12-03】原「竞价一字」看板（AuctionYiziBoard）整体下线 ⛔ 不是隐藏。
         用户口径：「竞价一字看板很少用到了，把整个看板 UI 和功能，去掉 UI 和获取数据额度……
         彻底去掉，包括它的功能，主要把多余的猫爪额度留给早盘竞价看板……包括获取数据层」。
         ⇒ ① 看板组件、它的组合式（useAuctionYizi）、Logic（logic/yizi/ 五个文件）、
              Data（data/auction-yizi.js / data/yizi-trend.js）、Edge Function
              （supabase/functions/auction-yizi-fetch/）一并真删；
            ② 早盘竞价看板的「补竞价一字」toggle 读的正是这张表，同批移除；
            ③ 题材自动回填（logic/topics/topic-sync.js）消费该表的 theme_kpl/theme_xgb，
              数据源被砍后必失效 ⇒ 同批删除（用户已确认「一起删，最彻底」）。
         ⛔ 数据层零影响：auction_yizi 表与已有历史数据【保留不删】（用户确认）；
            早盘竞价 / 常规组 / 观察组 / 龙头组 / 20日补 / 30日补 / 决策 / 题材量比 全部照旧。
         ✅ 一字【标签】（logic/topicvolratio/auction-yizi-tag.js）不受影响：它只用
            limit-up.js#getAuctionLimitState 判 aucLimitUp，⛔ 不读 auction_yizi 表。 -->
    <AuctionBoard v-show="boardView === 'trading'" />
    <!-- 「决策」看板：独立看板组件（紧跟在早盘竞价看板【下面】）
         它不抓数据、不落库，只是把早盘竞价已有的题材分组 / 竞价一字 / 十日涨幅 /
         昨日龙头名册 / 昨日买卖标签，按用户定的规则推演出「今天买什么、昨天买的什么时候卖」。
         组件与样式全部独立（decision- / dcb- 前缀），⛔ 不复用任何其它看板的组件，
         因此挂载在这里不会影响任何既有看板。 -->
    <DecisionBoard v-show="boardView === 'trading'" />
    <!-- 【REMOVED 2026-10-27】原 <TickBoard>（「分笔买卖」看板）已整体下线，不是隐藏。
         用户口径：「你把分笔买卖的分笔成交图放到决策看板的对应的股票下方，和竞价量比一起，
         竞价量比趋势图在上方，分笔成交图在下方，然后把分笔买卖看板去掉。」
         ⇒ ① 分笔成交面板搬进【决策看板】每只票的展开区（趋势图在上、分笔在下，见
              DecisionBuyBlock / DecisionSellBlock 的 .dcb-tick-wrap）；
           ② 看板组件、它专用的 4 个子组件、组合式、板块级样式一并真删。
         ⛔ 数据层零影响：tick_minute_open 表 / tick-minute-fetch Edge Function / tick-minute-store
            全部保留 —— 决策看板与题材量比看板仍在消费同一份数据（§6 单一真相未变）。 -->
    <!-- 「题材量比」看板：独立看板组件（放在「决策」之下，⛔ 不改决策看板一行）。
         它与决策看板一样【只用早盘竞价已有的内存数据选股】，但选股口径不同：
         按题材【平均竞价量比】降序 → 数量档位（<4 只排除 / 4~8 只选 1 / >8 只选 2）
         → 题材内按【龙一 → 龙二 → …】依次取非竞价涨停的票，取最靠前的两个题材。
         组件与样式全部独立（topicvolratio / tvrb- 前缀），⛔ 不复用任何其它看板的组件，
         因此挂载在这里不会影响任何既有看板。 -->
    <TopicVolRatioBoard v-show="boardView === 'trading'" />
    <DuibanBoard v-show="boardView === 'trading'" />
    <EtfBoard v-show="boardView === 'trading'" />
    <!-- 【REMOVED 2026-10-26】原 <HomeStocksView>（自选股：统计小方框 / 列表 / 添加·编辑·卖出·跟踪
         弹窗）整块下线。用户口径：「包括那些添加股票，编辑股票，前台后台等……还有下面那些列表
         和上面得统计小方框等等，统统去掉」，并要求「不要隐藏，是直接去掉」。
         ⛔ 不是 v-show / v-if 隐藏，而是连组件文件带挂载点一并删除（见同一提交的 11 个文件删除）。
         数据层（getStocksData / loadStocksForDate / remaining-boards）不受影响：
         stocks 数据仍由 loadAllData 自加载，竞价看板照旧消费它（§6 单一真相未变）。 -->

    <WeekendStatsBoard v-show="boardView === 'weekly'" />
    <MonthlyStatsBoard v-show="boardView === 'monthly'" />

    <!-- 底部操作栏：只剩「上一个交易日 / 下一个交易日」两个三角 -->
    <!-- 【BOTTOM-BAR 三按钮下线 2026-10-28】用户原话：「底部那三个按钮，可以去掉，只剩两个切换
         日期三角，放中间，排列好看些，大些简洁」。
         ⇒ 📤 导出 / ☁️ 云同步 / 📥 导入 三个按钮**连 DOM 带处理函数一并删除**（⛔ 不是 v-show 隐藏），
           样式 .bottom-bar-tools / .bottom-bar-cloud / .icon-btn 同步从 bottom-bar.css 移除，
           避免留下「看起来还活着」的死样式。
         数据侧的导出 / 导入能力（stocks-export.js、import 弹窗事件）本身不动，只是不再从底栏触发。 -->
    <div class="bottom-bar">
      <button
        class="date-nav-btn"
        title="上一个交易日"
        @click="goToPrevTradingDay"
      >
        ◀
      </button>
      <button
        class="date-nav-btn"
        title="下一个交易日"
        @click="goToNextTradingDay"
      >
        ▶
      </button>
    </div>

    <EditModal
      v-model="datePickerActive"
      title="选择日期"
      :show-actions="false"
    >
      <div class="date-picker-section">
        <div class="date-picker-nav">
          <button @click="prevPickerMonth">
            ‹
          </button>
          <span class="picker-month-title">{{ pickerYear }}年{{ pickerMonth + 1 }}月</span>
          <button @click="nextPickerMonth">
            ›
          </button>
        </div>
        <!-- 旧版 7 列日历：星期表头 + 圆形日期格（normal-day/weekend/holiday/selected/empty） -->
        <div class="date-picker-calendar">
          <template
            v-for="cell in pickerDays"
            :key="cell.key"
          >
            <div
              v-if="cell.type === 'header'"
              class="calendar-header"
            >
              {{ cell.label }}
            </div>
            <div
              v-else-if="cell.type === 'empty'"
              class="calendar-day empty"
            />
            <div
              v-else
              class="calendar-day"
              :class="cell.cls"
              @click="selectPickerDate(cell.key)"
            >
              {{ cell.label }}
            </div>
          </template>
        </div>
        <!-- ★★ [CALENDAR-OBS 2026-12-06] 可观测事实：日历数据版本 + 本机认得几条假期。
             用户第二次报障「还是不行」时，双方都拿不到可观测事实（页面没有版本标识，
             只能猜「是不是浏览器缓存」）。这一行让判断变成看图：
               · `CAL-12-06c` 这个 tag 变了 = 你拿到的是新构建（不是旧缓存）；
               · 「已标假期 N 天」= 内存里真实有几条 —— 标了春节 6+2 天就该 ≥ 8；
                 若标完是 0，是**数据没进去**；若数字对但格子仍白，是**渲染没跟上**。
             ⛔ 不是装饰：它读取的正是 isTradingDay / pickerDays 用的同一份 getHolidays()。 -->
        <div
          class="calendar-badge"
          data-role="calendar-badge"
          style="font-size:11px;color:#999;text-align:center;padding-top:8px"
        >
          {{ CALENDAR_UI_TAG }} · 已标假期 {{ calendarHolidayCount }} 天
        </div>
        <div class="date-picker-actions">
          <button @click="pickerGoToday">
            今天
          </button>
          <button
            class="holiday-toggle-btn"
            :class="{ 'is-holiday': pickerHolidayLabel === '取消假期' }"
            @click="togglePickerHoliday"
          >
            {{ pickerHolidayLabel }}
          </button>
          <button @click="datePickerActive = false">
            取消
          </button>
        </div>
      </div>
    </EditModal>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { setCurrentDate, saveData } from '../logic/app-core.js';
import { getPreviousTradingDay, getNextTradingDay, getPreviousCalendarDay, getNextCalendarDay, getMostRecentTradingDay, getHolidays, isTradingDay, toggleHoliday, replaceHolidayCaches } from '../logic/date/trading-day-helpers.js';
// [TRADING-DAY 2026-09-29] 假期设置必须落云端表 —— worker 只认 trading_day_overrides，
// localStorage 里的 holidays 它读不到（这正是 9/25 中秋标了假期却照跑、10/08 开市日被整轮 skip 的根因）。
import { pullTradingDayOverrides, saveTradingDayOverride } from '../data/trading-day-overrides.js';
import { useUiStore } from '../stores/uiStore.js';
import { showToast } from '../composables/useToast.js';
import EditModal from '../components/EditModal.vue';
import AuctionBoard from './AuctionBoard.vue';
import DecisionBoard from './DecisionBoard.vue';
// [REMOVED 2026-10-27] TickBoard（分笔买卖看板）已整体下线，见模板注释。
import TopicVolRatioBoard from './TopicVolRatioBoard.vue';
import BiddingBoard from './BiddingBoard.vue';
import PatternBoard from './PatternBoard.vue';
import DuibanBoard from './DuibanBoard.vue';
import EtfBoard from './EtfBoard.vue';
import JiwangBoard from './JiwangBoard.vue';
import EmotionBoard from './EmotionBoard.vue';
import LimitBoard from './LimitBoard.vue';
import LadderBoard from './LadderBoard.vue';
// 【REMOVED 2026-12-03】AuctionYiziBoard（竞价一字看板）已整体下线，import 同批移除。
import StatsBoard from './StatsBoard.vue';
// [REMOVED 2026-10-26] StarStatsBoard（题材星标签统计 / 甜甜圈扇形图）已整块下线，见模板注释。
import WeekendStatsBoard from './WeekendStatsBoard.vue';
import MonthlyStatsBoard from './MonthlyStatsBoard.vue';
import { useStatsView } from '../composables/useStatsView.js';
// [BOTTOM-BAR 2026-10-26] 导出功能从已下线的自选股模块搬到 Logic 层，底栏 📤 保持可用。

// [STATS-VIEW] 模板由当前日期派生（单一真相源在 useStatsView），手动按钮仅作覆盖。
const statsView = useStatsView();
const boardView = statsView.boardView;

// [WEEKEND-FIX 2026-10-01] 必须 immediate —— 否则「假期页面混着交易日看板」：
//   直接落在周末/假期（App 打开时当前日期就是非交易日；或午夜自然翻页后重新加载）时，
//   boardView 一上来就是 'weekly'，watch 不触发 ⇒ body 上永远没有 weekend-mode
//   ⇒ weekend.css 的 `body.weekend-mode .trading-day-element { display:none !important }` 失效
//   ⇒ 模式看板 / 最近多板等整片照常显示；而「周末统计页」走的是
//   v-show，反倒正常显示 —— 正是用户看到的「假期页面不标准、混着交易日看板」。
//   ⚠️ 另有一层原因记录在此（本轮不动，仅备查）：DuibanBoard 的模板有【多个根节点】，
//   加在它身上的 v-show 会被 Vue 静默忽略（非元素根节点），只能靠 weekend-mode 这个 body class 隐藏。
//   （原文还提到 HomeStocksView 同为此症 —— 该组件已于 2026-10-26 整体下线，故删去。）
watch(boardView, (mode) => {
  if (mode && mode !== 'trading') document.body.classList.add('weekend-mode');
  else document.body.classList.remove('weekend-mode');
}, { immediate: true });

// [A4-02] Dashboard 卸载时清理 weekend-mode 类，避免 document.body 残留样式（原只在 watch 内增删，缺卸载清理）。
onUnmounted(() => {
  document.body.classList.remove('weekend-mode');
});

const uiStore = useUiStore();
// [A4-04] 移除冗余 currentDate：getCurrentDate() 仅是 useUiStore().currentDate 的包装，
// uiStore.currentDate || getCurrentDate() 恒等于 uiStore.currentDate，统一走响应式 uiStore。
const currentDate = computed(() => uiStore.currentDate);

const weekdayText = computed(() => {
  const d = uiStore.currentDate;
  if (!d) return '';
  const days = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return days[new Date(d + 'T00:00:00').getDay()];
});

// [FEATURE] 假期双向切换：holidayTick 用于在非响应式的 allData.holidays/tradingDays（§6：allData 为内存 cache，非真相源）变更后强制重算
const holidayTick = ref(0);

// ★★ [CALENDAR-OBS 2026-12-06] 日历单元的可观测标签。改日历相关逻辑时**必须改这个 tag**
//   （与 public/sw.js 的 CACHE 版本同步升），否则「用户说是旧的、你说已修」永远无法收敛。
//   显示在日期选择器底部：`CAL-12-06c · 已标假期 N 天`。
const CALENDAR_UI_TAG = 'CAL-12-06c';

// 本机当前认得几条假期（= isTradingDay / pickerDays 用的同一份 getHolidays()）。
//   依赖 holidayTick：假期翻转后强制重算；同时因为 calendar-cache 保证数组引用稳定，
//   原地 splice/push 也会被 Vue 读到（computed 每次求值都重新取 length）。
const calendarHolidayCount = computed(() => {
  void holidayTick.value;
  const list = getHolidays();
  return Array.isArray(list) ? list.length : 0;
});

// [MARKET-STATUS 2026-10-01] 日期下方「市 / 休」徽标的判据：当前日期是不是交易日。
//   交易日 → 绿「市」；非交易日（显式假期 或 周六/周日）→ 红「休」。
//   ⚠️ isTradingDay 读的是【非响应式】的 allData.holidays（§6：它只是内存 cache，真相源在
//      Supabase 的 trading_day_overrides 表）⇒ 必须依赖 holidayTick，才能在「设为/取消假期」
//      与挂载时云端覆盖表同步（replaceHolidayCaches）之后重算 —— 与 pickerHolidayLabel / pickerDays
//      同一套 ref-driven 范式，⛔ 不要改成读某处 state。
const isTradingDayNow = computed(() => {
  void holidayTick.value;
  const d = uiStore.currentDate;
  if (!d) return true; // 日期未就绪的安全默认：按交易日显示（与 boardView 同一兜底取向）
  return isTradingDay(d);
});

// 日期选择器内选中日期的假期切换按钮文案（描述"将要执行的动作"）
const pickerHolidayLabel = computed(() => {
  void holidayTick.value;
  const d = pickerSelected.value || uiStore.currentDate;
  if (!d) return '设为假期';
  return isTradingDay(d) ? '设为假期' : '取消假期';
});

function togglePickerHoliday() {
  const d = pickerSelected.value || uiStore.currentDate;
  if (!d) return;
  // 本地先翻转：UI 零延迟（云端写入是异步的，绝不能挡住交互）
  const result = toggleHoliday(d);
  if (!result) return;
  saveData();
  holidayTick.value++;
  showToast(result === 'holiday' ? '已设为假期' : '已取消假期（设为交易日）');

  // [TRADING-DAY 2026-09-29] 同步落云端覆盖表 —— worker 只认这张表（localStorage 它读不到）。
  //   失败必须显式提示：否则用户以为标好了，实际 9:25 那轮 worker 照跑 / 照跳（§10 禁止静默失败）。
  saveTradingDayOverride(d, result === 'holiday', 'frontend')
    .catch((e) => {
      const msg = (e && e.message) || '未知错误';
      console.error('[TRADING-DAY] 假期设置落云端失败:', msg);
      showToast('⚠️ 已在本机生效，但没能同步到云端：worker 可能读不到这个假期设置（' + msg + '）');
    });
}

// [TRADING-DAY 2026-09-29] 启动时用云端覆盖表重建本地假期缓存：
//   · 跨设备一致（换台电脑也能看到自己标过的假期，不再只活在这台机器的 localStorage 里）；
//   · 把本功能上线前只存在 localStorage 的旧标注一次性迁移上云（见 pullTradingDayOverrides 的迁移保护）。
// 失败时保留本地缓存不动（函数内部已记日志），不打扰用户。
onMounted(async () => {
  try {
    const r = await pullTradingDayOverrides();
    if (r.ok) {
      replaceHolidayCaches(r.holidays, r.tradingDays);
      saveData();
      holidayTick.value++;
    }
  } catch (e) {
    console.warn('[TRADING-DAY] 假期覆盖表同步失败（保留本地缓存）:', (e && e.message) || e);
  }
});

// [A4-01] 移除日期切换的「8 路全量重算广播」。
// 各看板（Auction/Jiwang/Stats/Bidding/Emotion/StarStats）均自行
// watch(() => uiStore.currentDate) 响应日期切换；ETF/Duiban 经 useBoardData 内部
// watch(uiStore.currentDate) 重新拉取云端。日期变化已由 setCurrentDate 经响应式
// uiStore.currentDate 统一驱动，无需 Dashboard 主动广播触发无目的全量重算/重复请求。
function goToPrevTradingDay() {
  const prev = getPreviousTradingDay(uiStore.currentDate);
  if (prev) { setCurrentDate(prev); statsView.onDateChanged(); }
}
function goToNextTradingDay() {
  const next = getNextTradingDay(uiStore.currentDate);
  if (next) { setCurrentDate(next); statsView.onDateChanged(); }
}
// 顶部日期导航：按真实日历日 ±1（含周末），用于落在周六/周日展示周末看板。
function goToPrevDay() {
  const prev = getPreviousCalendarDay(uiStore.currentDate);
  if (prev) { setCurrentDate(prev); statsView.onDateChanged(); }
}
function goToNextDay() {
  const next = getNextCalendarDay(uiStore.currentDate);
  if (next) { setCurrentDate(next); statsView.onDateChanged(); }
}
function goToday() {
  statsView.resetToAuto();
  const today = getMostRecentTradingDay();
  if (today) setCurrentDate(today);
}

// [BOTTOM-BAR 2026-10-26] 原 onAddStock（打开自选股「添加股票」弹窗）随 HomeStocksView 一并移除。
//   ⛔ 不是改名或留空壳 —— 入口、函数、弹窗、统计卡、列表全部删掉，避免留下被误当成活的死角。
// [BOTTOM-BAR 2026-10-28] onExport / onImport / onPullCloud 三个处理函数同时移除：
//   用户要求「底部那三个按钮可以去掉」。⛔ 同样不留空函数、不留注释壳 —— 底栏已没有任何按钮
//   引用它们，留着只会让人以为还有入口。⚠️ stocks-export.js 本身仍是活的（别处可能直接调用）。


const datePickerActive = ref(false);
const pickerYear = ref(2026);
const pickerMonth = ref(0);
const pickerSelected = ref('');

  const pickerDays = computed(() => {
    void holidayTick.value; // 假期状态切换后强制重算日历着色
    const year = pickerYear.value;
    const month = pickerMonth.value;
    const selected = pickerSelected.value || uiStore.currentDate;

    // [PERF] 一次性取值并转 Set，逐日 O(1) 查询。
    // [A4-03/§8] holidays / tradingDays 是非业务的「交易日历参考缓存」，不属于用户业务数据，
    // 按 §8 允许保留本地，仅用于日历着色与交易日推算，不可当作业务真相源。
    // [TRADING-DAY 2026-09-29] 真相源已上移到 Supabase 的 trading_day_overrides 表 ——
    // worker 只认那张表（localStorage 它读不到），本地这份是它的缓存副本，
    // 由本组件挂载时的 pullTradingDayOverrides() → replaceHolidayCaches() 重建。
    // 若某天看到「日历标红了但 worker 照跑」，先查云端表里有没有对应行。
    // [FIX 2026-08-21] 日历着色不再做 autoHoliday 推断：未在 tradingDays 登记的 weekday 一律当假期标红是错的
    // （tradingDays 仅手动写入）。规则简化为：显式 holidays=红(假期)，周末=灰，其余 weekday=普通(白)。
    const holSet = new Set(getHolidays());

    const weekDays = ['日', '一', '二', '三', '四', '五', '六'];
  const cells = [];
  weekDays.forEach((w) => cells.push({ key: 'h-' + w, type: 'header', label: w }));

  const firstDay = new Date(year, month, 1);
  const startWeekday = firstDay.getDay();
  const lastDate = new Date(year, month + 1, 0).getDate();
  for (let i = 0; i < startWeekday; i++) cells.push({ key: 'pad-' + i, type: 'empty' });

  for (let day = 1; day <= lastDate; day++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dow = new Date(dateStr + 'T00:00:00').getDay();
    const isWeekend = dow === 0 || dow === 6;
    const isHoliday = holSet.has(dateStr);
    let cls = 'normal-day';
    if (dateStr === selected) cls = 'selected';
    else if (isHoliday) cls = 'holiday';
    else if (isWeekend) cls = 'weekend';
    cells.push({ key: dateStr, type: 'day', label: day, cls });
  }
  return cells;
});

function openDatePicker() {
  const cur = uiStore.currentDate;
  if (cur && /^\d{4}-\d{2}-\d{2}$/.test(cur)) {
    pickerYear.value = parseInt(cur.slice(0, 4));
    pickerMonth.value = parseInt(cur.slice(5, 7)) - 1;
    pickerSelected.value = cur;
  }
  datePickerActive.value = true;
}
function selectPickerDate(dateStr) {
  pickerSelected.value = dateStr;
  datePickerActive.value = false;
  setCurrentDate(dateStr);
  statsView.onDateChanged();
}
function prevPickerMonth() {
  if (pickerMonth.value === 0) { pickerMonth.value = 11; pickerYear.value--; }
  else pickerMonth.value--;
}
function nextPickerMonth() {
  if (pickerMonth.value === 11) { pickerMonth.value = 0; pickerYear.value++; }
  else pickerMonth.value++;
}
function pickerGoToday() {
  const today = getMostRecentTradingDay();
  selectPickerDate(today);
}
</script>
