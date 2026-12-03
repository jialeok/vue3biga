// §14 App.vue 瘦身 — 应用引导逻辑组合式
// 将原来堆在 App.vue <script setup> 中的登录 / Migration / Realtime /
// 股票同步 / 竞价同步 / 热点同步 / 数据迁移 / VisibilityChange 等引导逻辑
// 统一收敛到此处，App.vue 仅保留模板与最小脚本。
import { ref, onMounted, watch } from 'vue';
import { useAuthStore } from '../stores/authStore.js';
import { startSessionPoll, pullAuctionMarketDataForDate, _isAuctionWatchlistIndexReady, _getAuctionWatchlistSet } from '../data/watchlist-and-metrics.js';
import { pullDailyHighlights } from '../data/daily-highlights.js';
import { pullHotStocksHighlights, loadHotStocksFromCloud } from '../data/hot-stocks.js';
import { loadCoreTopicsFromCloud } from '../logic/topic/rules.js';
// ★★ [HOT-TOPIC-SYNC 2026-11-25] hot 到货后重建题材缓存的唯一入口（§6 单一数据源）
import { rebuildTopicCacheForHotData } from '../data/stock-topics.js';
import { ensureTempCoreTopics } from '../data/temp-core-topics.js';
import { pullFromCloud } from '../logic/workflows/auction-sync.js';
import { initApp, getCurrentDate } from '../logic/app-core.js';
import { migrateAuctionToTable, migrateAuctionDataToNewTables } from '../data/legacy-migration.js';
import { loadAllData } from '../data/supabase-client.js';
import { hydrateEtfBoardData } from '../data/etf-board-data.js';
import { loadFumianTopics } from '../data/fumian-sync.js';
import { _emit, _on } from '../stores/eventBus.js';
import { _dbgLog } from '../data/debug-log.js';
import { pullBiddingForDate, migrateBiddingToTable } from '../data/bidding-data.js';
import { migrateJiwangToTable, pullJiwangForDate, pullJiwangFromTable } from '../data/jiwang-data.js';
import { showToast, showWarningToast } from './useToast.js';
import { state } from '../logic/app-state.js';
import { useUiStore } from '../stores/uiStore.js';
import { startMorningSync, _todayDataArrived } from '../logic/auction/morning-sync.js';
import { ensureAuctionDateAndRefresh, beijingTodayStr } from '../logic/auction/auction-pull-window.js';
import { getPreviousTradingDay } from '../logic/date/trading-day-helpers.js';
// ★★ [BOOT-DEFER 2026-10-31] 首屏分期调度（§33）唯一实现 —— 见 logic/boot/boot-phases.js 顶部说明。
import { whenFirstPaint, _setBootLog } from '../logic/boot/boot-phases.js';

// 让 boot-phases 的日志并进应用日志面板（同一个出口，方便排查「首屏到哪一步了」）
_setBootLog(_dbgLog);

// 日期切换「按天补拉」的 watch 只挂一次（onLoginSuccess 可能被重复调用）
let _dateLoaderWatchBound = false;
// 「切回前台」监听只挂一次（同上；重复绑定会成倍放大切回前台的请求）
let _visibilityBound = false;
// ★★ [BOOT-IDEMPOTENT 2026-10-31] 首屏引导只允许跑一次（见 onLoginSuccess 里的说明）
let _bootStarted = false;

// ★ [HISTORY-DAY-RETRY 2026-12-04 用户报障「所有历史日期的常规组都不显示」]
//   切到历史日期只补那一天；弱网下第一次可能失败、或只拉到 metrics 影子行（正式索引为空）。
//   旧实现把「试过一次」记成「已加载」，整场会话不再重试 ⇒ 常规组整块消失，而龙头组 / 20日补 /
//   30日补走别的云表照样出现 ⇒ 看起来像「数据层坏了」。这里对【过去日 + 无正式行】做有限重试
//   （最多 3 次、间隔 6s，用户切走即停）；当天交给 morning-sync 的 9:24~9:55 窗口。
function _ensureHistoryDayWithRetry(v, attempt) {
  ensureAuctionDateAndRefresh(v).then(function () {
    const rows = (state._auctionMemCache && state._auctionMemCache[v]) || [];
    const usable = rows.length > 0 && _isAuctionWatchlistIndexReady(v);
    if (usable) return;
    if (v >= beijingTodayStr()) return;          // 当天 / 未来日：等 9:25 抓取，不在这里重试
    if (attempt >= 3) {
      _dbgLog('[BOOTSTRAP] ' + v + ' 连续 ' + attempt + ' 次补拉仍无正式名单（网络失败或云端确实无数据）');
      return;
    }
    if (useUiStore().currentDate !== v) return;  // 用户已切到别的日期
    setTimeout(function () { _ensureHistoryDayWithRetry(v, attempt + 1); }, 6000);
  }).catch(function (e) {
    _dbgLog('[BOOTSTRAP] 按天补拉 ' + v + ' 失败: ' + (e && e.message || e));
  });
}

// loginRef: App.vue 持有的 LoginOverlay 组件 ref，用于 forceLogout / showPassword 调用
export function useAppBootstrap(loginRef) {
  const authReady = ref(false);
  const authStore = useAuthStore();

  function setupGlobalListeners() {
    // [COPY 2026-09-29 用户要求] 决策看板的「说明类文字」（灰色问号展开的规则面板 + 内容区的
    //   选择理由 / 提示 / 未就绪说明）要能【长按选中复制】，方便用户把原文发给 AI 核对。
    //   挡路的是这里的两条全局拦截 + base.css 的 * { user-select:none }。
    //   改法：白名单放行 —— 命中 .dcb-selectable（或其内部任意子节点）就不拦截；
    //   ⛔ 其它区域行为【一字不改】（仍然禁止选中 / 长按菜单），
    //      否则会波及早盘竞价的「长按股票名打标签」等既有手势（§6 只动该动的）。
    //   [TVRB 2026-10-11] 新增 .tvrb-selectable：让「题材量比」看板的规则面板 / 选择理由同样可长按复制
    //     （与决策看板同一诉求、同一实现；⛔ 只是多一个白名单类，不改变任何既有区域的行为）。
    // 事件 target 可能是文本节点 → 统一取元素再判 closest。
    const _isCopyableTarget = function (target) {
      const el = (target && target.nodeType === 3) ? target.parentElement : target;
      return !!(el && el.closest && el.closest('.dcb-selectable, .tvrb-selectable'));
    };
    document.addEventListener('contextmenu', function (e) {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return true;
      if (_isCopyableTarget(e.target)) return true;
      e.preventDefault();
    });
    document.addEventListener('selectstart', function (e) {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return true;
      if (_isCopyableTarget(e.target)) return true;
      e.preventDefault();
    });
  }

  function runMigrations() {
    try { migrateAuctionToTable(); } catch (e) { _dbgLog('[MIGRATE] auctionToTable: ' + e); }
    try { migrateAuctionDataToNewTables(); } catch (e) { _dbgLog('[MIGRATE] auctionDataToNewTables: ' + e); }
    try { migrateBiddingToTable(); } catch (e) { _dbgLog('[MIGRATE] biddingToTable: ' + e); }
    try { migrateJiwangToTable(); } catch (e) { _dbgLog('[MIGRATE] jiwangToTable: ' + e); }
  }

  /**
   * ★★ [BOOT-DEFER 2026-10-31 · §33 首屏与维护分离] 一次性历史迁移全部移出首屏关键路径。
   *
   * 🔴 改造前：`onLoginSuccess()` 第三行就同步调用 `runMigrations()`。它在首屏同一 tick 内
   *    发出 3~4 条「表是否可用」探测，而在新设备 / 清过缓存的浏览器上，
   *    `migrateAuctionDataToNewTables` 还会把旧表 `auction_data` 全表 **8 页串行**拉一遍
   *    再加两个 upsert（实测 10.7s + 1.9s）——
   *    perf-timeline.cjs 抓到首屏最后一条请求落在 **+34s**，尾巴几乎全是这一段。
   *    用户原话：「首次加载时要快，早上不可能等那么长时间，不然竞价时间一过就没法交易了。」
   *
   * ✅ 现在：首屏画完 + 8 秒后再跑。正常用户因 localStorage 标记 + `_auctionMemCache` 内存短路，
   *    **一条请求都不会发**；只有真没迁移过的设备才会真跑，而那时首屏早已可用。
   * ⚠️ 不可删：尚未迁移的用户/设备靠它保住最后一道数据保护（见 legacy-migration.js 顶部说明）。
   */
  function scheduleMigrations() {
    whenFirstPaint(function () {
      _dbgLog('[BOOT-PHASE] 开始一次性历史迁移（首屏已可用，此任务不阻塞任何显示）');
      runMigrations();
    }, { delayMs: 8000, name: '一次性历史迁移' });
  }

  // §8/§10 稳健性安全网：确保首屏把 jiwang_data 全量灌入 _jiwangMemCache。
  // 主路径已由 pullFromCloud() 完成；此处作为独立、fail-soft 的兜底，避免：
  //  (1) pullFromCloud 的 jiwang 段被静默吞错（auction-sync.js 的 catch 仅 console.warn），
  //      或 pullFromCloud 在某前置 await 异常后整段未执行，导致 _jiwangMemCache 为空；
  //  (2) 共享统计看板（MonthlyStatsBoard / WeekendStatsBoard）因缓存为空而「一片空白」。
  // pullJiwangFromTable 是幂等全量读取；若缓存已非空则跳过，避免重复请求（§32）。
  function hydrateJiwangAtStartup() {
    if (state._jiwangMemCache && Object.keys(state._jiwangMemCache).length > 0) {
      return Promise.resolve();
    }
    return pullJiwangFromTable().then(function (tableJiwang) {
      if (!state._jiwangMemCache) state._jiwangMemCache = {};
      Object.keys(tableJiwang).forEach(function (d) {
        state._jiwangMemCache[d] = tableJiwang[d];
      });
      if (state.allData) state.allData.jiwang = state._jiwangMemCache;
      _emit('jiwang-refresh');
      _dbgLog('[BOOTSTRAP] jiwang 首屏 hydrate 完成，共 ' + Object.keys(state._jiwangMemCache).length + ' 天');
    }).catch(function (e) {
      // §10/§11：fail-soft —— 出错不破坏其它启动流程，也绝不把读取失败伪装成空去触发删除。
      console.error('[BOOTSTRAP] jiwang 首屏 hydrate 失败（统计看板可能为空，但云端数据未被破坏）:', e && e.message || e);
      _dbgLog('[BOOTSTRAP] jiwang hydrate 失败: ' + (e && e.message));
    });
  }

  /** 撤掉 index.html 里的启动蒙层（应用已经有可见内容了） */
  function bootDone() {
    try { if (typeof window !== 'undefined' && window.__bootDone) window.__bootDone(); } catch (e) {}
  }
  /** 启动链异常 ⇒ 让蒙层把原因显示出来（⛔ 不再静默白屏） */
  function bootFail(reason) {
    try { if (typeof window !== 'undefined' && window.__bootFail) window.__bootFail(reason); } catch (e) {}
  }

  /**
   * 显示密码框。
   * ★★ [BOOT-VEIL 2026-10-31] 必须同时撤掉启动蒙层 —— 否则蒙层盖在密码框上面，用户看不到也点不了。
   */
  function revealLogin() {
    if (loginRef.value && loginRef.value.showPassword) loginRef.value.showPassword();
    bootDone();
  }

  function setupEventBus() {
    _on('data:realtime-update', function (data) {
      if (!data || !data.boards || data.boards === 'all') {
        _emit('stocks-refresh');
        _emit('jiwang-refresh');
        _emit('auction-refresh');
        _emit('board-refresh');
        _emit('bidding-refresh');
        _emit('duiban-refresh');
        _emit('emotion-refresh');
        _emit('etf-refresh');
        return;
      }
      var b = data.boards;
      if (b === 'auction') _emit('auction-refresh');
      else if (b === 'jiwang') _emit('jiwang-refresh');
      else if (b === 'bidding') _emit('bidding-refresh');
      else if (b === 'hot') _emit('stocks-refresh');
      else if (b === 'limitpool') _emit('limit-refresh');
      else if (b === 'marketStage') _emit('bidding-refresh');
    });

    _on('ui:toast', function (data) {
      if (data && data.type === 'warning') showWarningToast(data.msg, data.duration || 3000);
      else if (data && data.type === 'success') showToast(data.msg);
    });

    _on('auth:force-logout', function () {
      // ★★ [BOOT-IDEMPOTENT 2026-10-31] 退出登录 ⇒ 放开幂等闸门，
      //   让下一次登录重新走一遍首屏引导（否则守卫会把重新登录后的数据拉取挡掉）。
      _bootStarted = false;
      loginRef.value && loginRef.value.forceLogout();
    });

    _on('data:cloud-changed', function () {
      pullFromCloud().then(function () {
        // [BOOT-PARALLEL 2026-10-31] pullFromCloud 内部已置空 allData，这里只负责重建（§32 不做两遍）
        loadAllData();
        _emit('data:realtime-update', { boards: 'all' });
        _dbgLog('Realtime: pullFromCloud 完成并已重新渲染');
      }).catch(function (e) { _dbgLog('Realtime: pullFromCloud 失败: ' + (e && e.message)); });
    });
  }

  function setupVisibilityChange() {
    // 幂等：onLoginSuccess 可能因重新登录被再次调用，重复绑定会成倍放大「切回前台」的请求（§32）。
    if (_visibilityBound) return;
    _visibilityBound = true;
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      _dbgLog('visibilitychange: 切回前台, useUiStore().currentDate=' + useUiStore().currentDate);
      state.allData = null;
      loadAllData();
      _emit('stocks-refresh');
      _emit('auction-refresh');

      // ★★ [VIS-AUCTION 2026-10-28 · §32 同一条链路必须补齐] 切回前台要补【当天正式名单】。
      //   🔴 【定位】（.tmpdiag/audit-refresh-safety.cjs，真实网络）：原实现这一段只发
      //      `market_metrics?date=gte.…` 的区间请求，**`auction_watchlist` 一条都不发** ——
      //      于是「晚上开着页面 → 次日切回标签页（不按 F5）」时，行情列被刷新了、正式名单
      //      却还是昨晚那一份，两边对不上（看板会出现「有行情没票 / 有票没行情」）。
      //   ✅ 【改法】条件化补拉：只在【确实缺】的时候发（§32 不重复请求）——
      //      ① 内存里根本没有这一天的竞价行；或
      //      ② **正式名单索引 `_auctionWatchlistIndex[date]` 未就绪**
      //         （= auction_watchlist 那张表这次没读到 / 没拉过。⚠️ 只看「有没有行」是不够的：
      //           首屏若只有 market_metrics 的影子行成功、名单那条失败，内存里【有行】但【没有成员】，
      //           看板会显示一堆票、但「总数量 / 观察组 / 正式成员」全对不上）；或
      //      ③ 看的是系统今天、且当天这批行情还没到（9:25 前后切回来最典型）。
      //      其它情况一律不发（历史日、今天数据已到齐）。
      var visDate = useUiStore().currentDate;
      var cachedAuc = visDate && state._auctionMemCache ? state._auctionMemCache[visDate] : undefined;
      var listReady = !!visDate && _isAuctionWatchlistIndexReady(visDate);
      var needToday = !!visDate && visDate === beijingTodayStr() && !_todayDataArrived(visDate);
      // [BOOT-SELFHEAL-ROWS 2026-12-03] 空数组也算「没行」：手机网络下 30 天窗口可能只拉到早期
      //   日期、当天日期不在窗口里 ⇒ 第一页空白。补拉单日即可恢复，不能因为「是数组」就跳过。
      var _visEmpty = Array.isArray(cachedAuc) && cachedAuc.length === 0;
      if (visDate && (!Array.isArray(cachedAuc) || _visEmpty || !listReady || needToday)) {
        _dbgLog('[VIS] 切回前台补当天竞价 date=' + visDate +
          '（无内存行=' + (!Array.isArray(cachedAuc) || _visEmpty) + ', 名单未就绪=' + !listReady + ', 当天行情未到=' + needToday + '）');
        pullAuctionMarketDataForDate(visDate)
          .then(function () { _emit('auction-refresh'); })
          .catch(function (e) { _dbgLog('[AUCTION-ERR] 切回前台补竞价失败: ' + (e && e.message || e)); });
      }

      pullBiddingForDate(useUiStore().currentDate).then(() => _emit('bidding-refresh')).catch(e => console.warn('切回前台 bidding:', e.message));
      state._emotionDataCache = null;
      _emit('emotion-refresh');
      const jiwangPending = (state._jiwangDirtyDates && state._jiwangDirtyDates.has(useUiStore().currentDate)) ||
        (state._jiwangPushTimers && state._jiwangPushTimers[useUiStore().currentDate]);
      if (!jiwangPending) {
        pullJiwangForDate(useUiStore().currentDate).then(() => _emit('jiwang-refresh')).catch(e => console.warn('切回前台 jiwang:', e.message));
      }
    });
  }

  function onLoginSuccess() {
    // ★★ [BOOT-IDEMPOTENT 2026-10-31 · §32 不重复请求] 首屏引导只跑一次。
    // 本函数有两个入口：① onMounted 里检测到已登录 ⇒ 直接调用；② EventBus 的 auth:login-success。
    // 两者同时触发时，整条首屏链路（9 条 fire-and-forget + 4 条并发读取 + 迁移补写）会被跑两遍，
    // 请求数直接翻倍 —— 这正是 §32 要禁止的行为。真需要刷新数据的是
    // visibilitychange / Realtime 推送 / 用户手动刷新，不是「再引导一次」。
    if (_bootStarted) {
      _dbgLog('[BOOT-PHASE] onLoginSuccess 重复触发 ⇒ 跳过（首屏链路只跑一次）');
      return;
    }
    _bootStarted = true;

    authReady.value = true;
    try { initApp(); } catch (e) { console.error('initApp failed:', e); }
    // ★ [BOOT-DEFER] 一次性历史迁移移出首屏（改到首屏画完 + 8s，见 scheduleMigrations 注释）
    scheduleMigrations();
    setupEventBus();
    setupVisibilityChange();

    // ★★ [BOOT-ORDER 2026-10-27 首屏提速] `pullFromCloud()` 必须是【第一个发起】的异步链路。
    //
    // 🔴 【定位】（.tmpdiag/audit-timeline.cjs，真实网络，2026-10-27）
    //   原实现把它放在本函数【最后一行】⇒ 前面 9 条 fire-and-forget 链路在同一 tick 内
    //   先抢走浏览器的 6 条连接：实测首屏「竞价 30 天窗口」那 7 个请求，
    //   最早一个直到 **2513ms** 才发出，且单条耗时被挤到 2.6~11 秒，
    //   整段窗口从 2.5s 拖到 **21.9s** —— 决策看板/题材量比等的就是这一段。
    //   根因属于 §33「首屏与后续刷新必须分离」的执行顺序问题，不是数据量问题。
    //
    // ✅ 【改法】只把这一次调用【挪到最前面】，⛔ 不删任何链路、⛔ 不改任何 `.then` 内部逻辑。
    //   竞价窗口是首屏唯一的关键路径（决策看板 / 题材量比 / 退潮判定全靠它灌内存），
    //   其它看板（ETF / 浮面 / 记忘 / 热门影子）都是补充数据，晚几百毫秒无感。
    //   ⚠️ 必须在 `setupEventBus()` 之后发起：`pullFromCloud()` 会 emit auction-refresh 等事件。
    // ★★ [SELFHEAL-CRITICAL 2026-12-03 · 用户报障「常规组不显示、次日没有继承」根治] ★★
    //   第一页（常规组）要的是【当天】数据；观察组 / 龙头组 / 次日继承要的是【前一交易日】的
    //   竞昨高光全集（row-groups/obs-group.js → getJingYestHighlightSetForDate(prevDate)，
    //   只从内存读）。所以首屏必须独立保障这【两天】：少了前一日，就算当天数据回来了，
    //   观察组 / 龙头组仍然是空的，明天切过去也没有继承源 —— 两者是同一个根因。
    //   原来自愈只写在 pullFromCloud().then()：手机弱网下窗口挂起/失败 ⇒ 自愈根本不执行。
    //   这里改为独立函数（成功 / 失败 / 超时三条路都跑），且 realtime 强制跳过
    //   「已解析但为空」的单飞 memo。
    let _selfHealInFlight = false;
    function _criticalAuctionDays() {
      const d = getCurrentDate();
      if (!d) return [];
      const days = [d];
      try {
        const prev = getPreviousTradingDay(d);
        if (prev) days.push(prev);
      } catch (e) { /* 交易日历未就绪：先补当天，前一日交给窗口 / 切日期补拉 */ }
      return days;
    }
    // 某日是否「数据可用」：索引就绪，且（有行 ⇒ 正式成员非空；无行 ⇒ 云端确实空日）。
    // 「就绪但空集 + 有行」会被 getTodayGroupList 过滤成 0（历史事故），必须继续补拉。
    function _isAuctionDayUsable(d) {
      const rows = (state._auctionMemCache && state._auctionMemCache[d]) || [];
      if (!_isAuctionWatchlistIndexReady(d)) return false;
      if (rows.length === 0) return true;
      if (_getAuctionWatchlistSet(d).size > 0) return true;
      // 云端当前只有观察组继承壳（9:25 名单未生成）是合法状态，不要当成失败反复补拉。
      return rows.every(function (r) { return r && r.obsAutoAdded === true; });
    }
    function _syncAuctionAliasAndEmit() {
      // 内存有行 ≠ 界面能看到：loadAllData() 挂出的 allData.auction 别名可能建立于数据到达之前。
      state.allData = null;
      loadAllData();
      _emit('auction-refresh');
    }
    // 单日补拉必须有超时：手机弱网下请求可能既不 resolve 也不 reject（挂起）。
    // 没有超时就会把 _selfHealInFlight 永久占住，连 3s / 10s 兜底都进不来。
    const SELFHEAL_PULL_TIMEOUT_MS = 12000;
    function _pullAuctionDayWithTimeout(d) {
      return Promise.race([
        pullAuctionMarketDataForDate(d, { realtime: true }),
        new Promise(function (_, reject) {
          setTimeout(function () { reject(new Error('单日补拉超时 ' + SELFHEAL_PULL_TIMEOUT_MS + 'ms')); }, SELFHEAL_PULL_TIMEOUT_MS);
        })
      ]);
    }
    function _selfHealAuctionCritical(reason, attempt) {
      try {
        if (_selfHealInFlight) return;
        const days = _criticalAuctionDays();
        if (days.length === 0) return;
        const missing = days.filter(function (d) { return !_isAuctionDayUsable(d); });
        if (missing.length === 0) { _syncAuctionAliasAndEmit(); return; }
        _dbgLog('[BOOT-SELFHEAL] reason=' + reason + ' 缺 ' + missing.join(',') + '（当天 / 前一日继承源），补拉单日');
        _selfHealInFlight = true;
        Promise.all(missing.map(function (d) {
          // realtime:true ⇒ 跳过单飞 memo：窗口可能留下「已解析但为空」的同键 promise。
          return _pullAuctionDayWithTimeout(d).catch(function (e) {
            _dbgLog('[BOOT-SELFHEAL] 补拉 ' + d + ' 失败(attempt ' + (attempt || 1) + '): ' + (e && e.message || e));
          });
        })).then(function () {
          _syncAuctionAliasAndEmit();
          const still = days.filter(function (d) { return !_isAuctionDayUsable(d); });
          if (still.length > 0 && (attempt || 1) < 3) {
            _dbgLog('[BOOT-SELFHEAL] 仍缺 ' + still.join(',') + ' ⇒ 5s 后重试');
            setTimeout(function () { _selfHealAuctionCritical(reason + '-retry', (attempt || 1) + 1); }, 5000);
          }
        }).finally(function () { _selfHealInFlight = false; });
      } catch (e) { _dbgLog('[BOOT-SELFHEAL] 异常: ' + (e && e.message || e)); }
    }
    // 兜底：窗口请求可能长时间挂起（既不 resolve 也不 reject）⇒ 3s 后独立检查一次。
    setTimeout(function () { _selfHealAuctionCritical('boot-timeout-3s'); }, 3000);
    // 窗口拉取可能长时间挂起（既不 resolve 也不 reject）：10s 再独立兜一次（幂等）。
    setTimeout(function () { _selfHealAuctionCritical('boot-timeout-10s'); }, 10000);

    // ★ [SELFHEAL-PRIME 2026-12-03] 立即抢占首屏：先发当天 + 前一交易日这两条小查询，
    //   再启动 30 天窗口。手机弱网下连接池会被窗口的大请求挤满，单日的关键数据排到几十秒后
    //   ⇒ 第一页长时间空白、观察组无继承源。这里把最关键的两条查询提到最前面。
    _selfHealAuctionCritical('boot-prime');

    pullFromCloud().then(() => {
      // ★★ [BOOT-PARALLEL 2026-10-31] 这里原来还有一句 `state.allData = null;` ——
      //   `pullFromCloud()` 内部（auction-sync-pull.js）已经置空过一次，这里再置空一次
      //   只会让 `loadAllData()` 多重建一次（实测首屏重建 3 次，每次都要重新挂 11 个模块别名）。
      //   §32：同一个「重置」动作不要做两遍。
      loadAllData();
      _emit('auction-refresh');
      _emit('stocks-refresh');
      _emit('bidding-refresh');
      _emit('board-refresh');
      _emit('jiwang-refresh');
      // [SELFHEAL-INDEPENDENT] 窗口成功后仍需检查一次（可能分页只到早期日期）：走同一实现。
      _selfHealAuctionCritical('boot-then');
      // [MORNING-SYNC 2026-09-11] 早盘自愈：9:25 worker 写完当天数据要 3~5 分钟，
      // 页面若更早打开就只能靠这一层把数据补回来（不再需要手点「连抓五天」）。
      startMorningSync();
    }).catch(e => {
      _dbgLog('[AUCTION-ERR] background pullFromCloud ' + (e && e.message || e));
      // [SELFHEAL-INDEPENDENT] 窗口失败也必须自愈当天（今天的数据不得依赖历史窗口）。
      _selfHealAuctionCritical('boot-catch');
    });

    pullDailyHighlights().then(() => _emit('auction-refresh')).catch(e => _dbgLog('[AUCTION-ERR] daily_highlights ' + (e && e.message || e)));
    pullHotStocksHighlights().catch(e => console.warn('hot_stocks_highlights:', e.message));
    // ★★ [HOT-TOPIC-SYNC 2026-11-25] hot 到货后必须重建题材缓存，再 emit 刷新——
    //   只存在于 hot note 里的题材（如原尚股份「跨境电商」）靠 buildTopicCache 扫 hot 数据拿到；
    //   题材缓存常在 hot 到货前已幂等建立，不 invalidate+build 就永远缺这批题材（显示 '-'）。
    //   统一走 Data 层 rebuildTopicCacheForHotData（§6），⛌ 不在这里另写一遍。
    loadHotStocksFromCloud()
      .then(() => { rebuildTopicCacheForHotData(); _emit('auction-refresh'); })
      .catch(e => {
        // §10：读失败也算「读过」——同样要置就绪标志 + 重建（用现有 hot 数据，可能为空），
        // ⛌ 否则门控第⑱项永久挂起买点侧。rebuildTopicCacheForHotData 内含 finally 置位。
        console.warn('hot_stocks:', e.message);
        rebuildTopicCacheForHotData();
        _emit('auction-refresh');
      });
    pullBiddingForDate(getCurrentDate()).then(() => _emit('bidding-refresh')).catch(e => _dbgLog('[BIDDING] 首屏快速加载失败 ' + (e && e.message || e)));
    loadCoreTopicsFromCloud().then(() => _emit('auction-refresh')).catch(e => console.warn('core_topics:', e && e.message || e));
    // [TEMP-CORE] 临时词全量只读一次（切日期只做内存筛选，§32）；与主流词表并行加载，互不阻塞。
    ensureTempCoreTopics().then(() => _emit('auction-refresh')).catch(e => console.warn('core_topic_temp:', e && e.message || e));
    hydrateEtfBoardData().then(() => _emit('etf-refresh')).catch(e => _dbgLog('[ETF] 启动 hydrate 失败: ' + (e && e.message || e)));
    loadFumianTopics().then(() => _emit('etf-refresh')).catch(e => _dbgLog('[FUMIAN] 启动 hydrate 失败: ' + (e && e.message || e)));

    // §A 类安全网：独立 hydrate jiwang_data 到 _jiwangMemCache（幂等，已填充则跳过，不重复请求）。
    hydrateJiwangAtStartup();

    // §33 首屏与后续刷新分离：日期切到「窗口外」的历史日时按天补拉，
    // 而不是启动就全表扫描三张大表（那是早盘白屏 25~40 秒的根因）。
    // 只挂一次：onLoginSuccess 可能因重新登录被再次调用（EventBus 绑定），重复 watch 会重复请求。
    if (!_dateLoaderWatchBound) {
      _dateLoaderWatchBound = true;
      // [FIX 2026-09-14] 原为裸 `uiStore.currentDate` —— 本文件从未声明/导入 uiStore（同名变量只在
      // 各 .vue 里由 inject('auctionBoard') 解构而来），模块化后是**自由变量**，watch 首次求值即抛
      // `ReferenceError: uiStore is not defined`，被 Vue errorHandler 记为 [APP ERROR]。
      // 后果不只是报错：该 watch 是「首屏 30 天窗口之外的历史日按天补拉」的**唯一入口**
      // （ensureAuctionDateAndRefresh 全项目仅此处调用），异常后 watch 失效且 _dateLoaderWatchBound
      // 已置 true、永不再绑定 → 历史日补拉长期不生效。§6 单源：日期一律走 useUiStore()。
      watch(() => useUiStore().currentDate, (v) => {
        if (!v) return;
        // ★ [SWITCH-EMPTY-RETRY 2026-12-03] 不再「有数组就直接 return」；
        // ★ [HISTORY-DAY-RETRY 2026-12-04] 过去日补拉失败时有限重试，保证历史日期能拿到正式名单。
        _ensureHistoryDayWithRetry(v, 1);
      });
    }
  }

  onMounted(async () => {
    setupGlobalListeners();
    _on('auth:login-success', onLoginSuccess);

    // Dev auto-login: ?autologin=1 bypasses password for testing
    if (new URLSearchParams(location.search).get('autologin') === '1') {
      localStorage.setItem('unlocked', '1'); // 合规：登录会话标记（§8 允许）
      localStorage.setItem('sessionToken', 'dev-autologin'); // 合规：登录会话标记（§8 允许）
    }

    if (localStorage.getItem('unlocked') !== '1' && sessionStorage.getItem('unlocked') === '1') {
      localStorage.setItem('unlocked', '1'); // 合规：登录会话标记（§8 允许）
      const oldToken = sessionStorage.getItem('sessionToken');
      if (oldToken) localStorage.setItem('sessionToken', oldToken); // 合规：登录会话标记（§8 允许）
    }

    if (localStorage.getItem('unlocked') === '1') {
      const savedToken = localStorage.getItem('sessionToken'); // 合规：登录会话标记（§8 允许）
      if (!savedToken) {
        localStorage.removeItem('unlocked'); // 合规：登录会话标记（§8 允许）
        revealLogin();
        return;
      }

      // ★★ [BOOT-ORDER 2026-10-31] 🔴 这里原来把 `startSessionPoll()` 放在 `onLoginSuccess()`
      //   【之前】，而且**没有任何 try/catch**。它是 12 个 Realtime 频道订阅的同步入口，
      //   只要其中任何一个抛错（Supabase 建频道失败 / 配置缺失 / 某张表的订阅句柄异常），
      //   `onLoginSuccess()` 就【永远不会执行】 ⇒ `authReady` 恒为 false
      //   ⇒ `<RouterView v-if="authReady">` 不渲染、`LoginOverlay` 的 `v-if` 也是关的
      //   ⇒ #app 里一个可见元素都没有 = **纯白屏**，连「正在加载」都被 Vue 挂载时清掉了。
      //   ✅ 改法（两件事，缺一不可）：
      //     ① 顺序反过来：先让应用上屏（authReady=true ⇒ 渲染），再启动实时订阅；
      //     ② 实时订阅包一层 try/catch —— 它挂了只是「不实时」，绝不该导致打不开。
      //   ⛔ 订阅本身一行没删、参数没改，只是降级成「失败可见但可忽略」（§10）。
      authStore.sessionToken = savedToken;
      onLoginSuccess();
      try {
        startSessionPoll();
      } catch (e) {
        console.error('[BOOT] startSessionPoll 失败（实时刷新不可用，但应用照常可用）:', e);
        _dbgLog('[BOOT] startSessionPoll 失败: ' + ((e && e.message) || e));
      }
    } else {
      revealLogin();
    }
  });

  return { authReady };
}
