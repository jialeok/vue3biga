-- create_range30_cron.sql — 「30 日涨幅 · 宽池」预计算的定时触发（pg_cron + pg_net）
-- ============================================================
-- 配套 Edge Function：`range30-precompute`（代码见 supabase/functions/range30-precompute/index.ts）
-- 本文件按北京时间把该函数叫起来：开盘前主算 / 补漏 / **名单后补漏** + 收盘覆盖等。
--
-- ★ 用户硬指标（2026-12-11）：「每天 9 点 26 分全部拿到数据，不能和其它任务冲突，
--   导致获取数据失败不能正常运行。」
--   ⇒ 宽池（≈680 只）必须在 **09:26 之前**就算完并落库；09:26 打开看板时读表即有值。
--   ⇒ 时点都避开别人：09:25（20日涨幅 auc 轮 + Worker 抓名单）、09:26/09:27（Worker 当天名单轮）、
--     16:00/16:03（Worker 收盘轮）、16:30（云端自愈）。见下面「冲突矩阵」。
--   ⚠️ 唯一无法提前的是「今天才首次进名单的新面孔」——它 9:25 才有名单，物理上只能 9:26 补，
--     那几只由 Worker 的 09:26/09:27 用 4 次批量请求补（本函数的构建池里天然没有它们）。
--
-- ★★ [R30-OPEN-RETRY 2026-12-21 用户报障「下面那些股票 30日涨幅没数值」] 新增 09:35 补漏：
--   12-21 实测四层同时失守：09:05/09:20 宽池 701 行（不含当天新进名单的 7 只）、
--   Worker 09:26/09:27 两条 cron 都没跑、GitHub Actions 09:35 宽池也没跑 ⇒ 那 7 只整天空白。
--   ⇒ 在**已验证稳定的 pg_cron**上再加一趟 09:35 `mode=open`：此刻 9:25 名单已落库，
--   本函数候选池 = 当天名单 ∪ 近 40 日名单 ⇒ 新面孔一并补齐；常态已全覆盖 ⇒ 3 次只读秒退。
--   （Worker 的 09:27 gate 也同步修成「按当天名单逐只核对」，见 workers/bidding-auto-fetch/index.js）
--
-- ★ 冲突矩阵（北京时间 · 谁 · 上游用量）—— ⛔ 改时点前先看这张表
--   09:05  本 cron #1（30日宽池主算）     同花顺批量 ≈69 次，≈60s，09:06 前结束
--   09:20  本 cron #2（30日宽池补漏）     已齐 ⇒ 只读日历+名单（3 次请求）秒退；有洞才补那几只
--   09:25  20 日涨幅 auc 轮（range20）    数百次 —— 与上面两趟**不重叠**
--   09:25  Worker morning              名单/行情落库后立即补当天 30 日（不等下一条 cron）
--   09:26  本 cron range30-r20auc      先补 30 日新面孔，再算 20 日（顺序执行、不抢上游）
--   09:26/09:27 Worker 其它兜底       只补当天缺口；已有有效行不覆盖
--   09:35  本 cron #3（**名单后补漏**）  只补 9:25 后新进名单的票；常态 0 写入
--   16:00/16:03  Worker 收盘轮            当天名单 30 日收盘覆盖（≈4 次批量）
--   16:30  云端自愈（supabase-heal）      DB 侧为主
--   16:40  本 cron #4（30日宽池收盘）     ≈69 次，与 16:03 间隔 37 分钟
--   ⇒ 各趟都是幂等 upsert（主键 date,stock,leg），即使意外重叠也只会算出同一个值，
--     不会互相「覆盖成空」（本函数只 upsert 真算出来的行，算不出一律不写）。
--
-- ★ 为什么迁到 pg_cron（2026-12-11 用户口径）
--   「把 30 日宽池加进同一个函数（或另起 range30-precompute + 一条 pg_cron）成本最低。
--    这个更可靠些，因为 20 日每天都能正常获取，高效。」
--   取证：宽池原来只由 GitHub Actions（.github/workflows/range30-cloud.yml）算，而 Actions 的
--   schedule 是「尽力而为」——12-11 cron 定的是北京 09:28，实际 10:02 才落地（**晚于 9:26**），
--   且算成「含当天实时价」的第三种口径（既不是竞价口径也不是收盘口径）；11-20 那三趟全丢，
--   当天 30 日涨幅整列空白。20 日涨幅走 pg_cron 却天天准点 ⇒ 30 日宽池照抄这条路径。
--
-- ★★ 三条「谁写 stock_range30_pct（leg='close'）」—— ⛔ 别记混，也别新增第四个写入方
--   ① 本 cron → range30-precompute（**宽池主路径**，≈680 只 = 当天名单 ∪ 近 40 个交易日名单）
--        · 09:05 / 09:20 / 09:35，mode=open：窗口末日 = 上一个交易日 ⇒ 写「截至昨收」，**只填空不覆盖**；
--          09:35 那趟在 9:25 名单落库之后，专治当天新进名单的票（12-21 事故）。
--        · 16:40，mode=close：窗口末日 = 今天 ⇒ 写当天真实收盘，**覆盖**当天所有行。
--   ② Cloudflare Worker（workers/bidding-auto-fetch/logic/range30-fill.js，**只算当天名单 ≈100 只**）
--        · 09:26 / 09:27 只填空（同为「截至昨收」口径）；16:03 收盘覆盖。
--        · 它是「9:25 名单刚落库、宽池测不到今天新面孔」的即时兜底，写的是①的子集，同一个值。
--   ③ 前端 range30.js（浏览器现算）—— 只是读表失败时的加速层兜底，不是定时任务。
--   ⇒ 三者按主键 (date,stock,leg) 幂等 upsert，往返重跑都不会重复或写错。
--
-- ★ 与「20 日涨幅」的 cron 是两套独立任务，⛔ 互不影响：
--   · 20 日：db/create_range20_cron.sql → range20-precompute（09:25 写 leg='auc'，15:05 写 leg='close'）
--   · 30 日：09:05/09:20/09:35 补 close；09:26 同一 Edge 顺序补 close + 真实 auc；16:40 覆盖 close。
--     auc 使用包含今天的滚动 30 日窗口与 09:25 竞价腿，⛔ 不再用「截至昨收」close 冒充。
--
-- ★ 部署顺序（⛔ 不能反）
--   ① 先部署函数：Supabase Dashboard → Edge Functions → Deploy a new function
--      （名称必须叫 range30-precompute）→ 把 supabase/functions/range30-precompute/index.ts 全文粘贴保存
--   ② 连通性自检（不打上游、不写库，应返回 ok:true）：
--      curl 'https://tonqfgeyxnnwicjopshn.supabase.co/functions/v1/range30-precompute?token=range30-cron-2026&ping=1'
--   ③ 再执行本 SQL（SQL Editor 全文粘贴 → Run；或 Actions → Apply Supabase SQL）
--   ④ 想立刻补当天，不必等明天：
--      curl -X POST '<URL>?token=range30-cron-2026&mode=close'          # 收盘后（覆盖当天）
--      curl -X POST '<URL>?token=range30-cron-2026&mode=open'           # 开盘前（只填空）
--      curl -X POST '<URL>?token=range30-cron-2026&mode=open&dry=1'     # 干跑，只报能算几只
--
-- ⚠️ 匿名 key 是前端公开钥匙（与 20 日的 cron 同一把），写进 cron 无泄密风险；
--    ⛔ 不要改回占位符（上一套 cron 就因此恒 401、云端自愈从没真正跑起来）。
-- ============================================================

-- ① 扩展
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ② 删旧任务（本脚本可重复执行）
do $$
begin
  perform cron.unschedule('range30-open-precompute');
exception when others then null;
end $$;
do $$
begin
  perform cron.unschedule('range30-retry-precompute');
exception when others then null;
end $$;
do $$
begin
  perform cron.unschedule('range30-close-precompute');
exception when others then null;
end $$;

-- ③ 任务一：开盘前主算（北京 09:05）—— 写「截至昨收」，只填空
--    为什么这么早：宽池 ≈680 只 ≈69 次同花顺批量 ≈60s，必须给 9:26 留足余量；
--    09:05 这个时点前后没有任何别的任务（20 日在 9:25、Worker 在 9:25~9:27），不会互相抢占上游。
select cron.schedule(
  'range30-open-precompute',
  '5 1 * * 1-5',  -- UTC 01:05 周一~周五 = 北京 09:05
  $job$
  select net.http_post(
    url := 'https://tonqfgeyxnnwicjopshn.supabase.co/functions/v1/range30-precompute?token=range30-cron-2026&mode=open',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvbnFmZ2V5eG5ud2ljam9wc2huIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NjY3NzEsImV4cCI6MjA5NDI0Mjc3MX0.el-W10JIjr9iQXEKNxV7nLNdhZfOQp6waTY7ZSH27Jg'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);

-- ④ 任务二：开盘前补漏（北京 09:20）—— 同一口径，只补 09:05 那趟漏掉的票
--    作用：① 09:05 那趟上游抖动/被限流的补救；② 极少数 9:19 之前已落库的新名单也能带上。
--    成本：常态当天已全覆盖 ⇒ 函数只读日历+名单（3 次请求）就秒退，不烧上游。
select cron.schedule(
  'range30-retry-precompute',
  '20 1 * * 1-5',  -- UTC 01:20 周一~周五 = 北京 09:20
  $job$
  select net.http_post(
    url := 'https://tonqfgeyxnnwicjopshn.supabase.co/functions/v1/range30-precompute?token=range30-cron-2026&mode=open',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvbnFmZ2V5eG5ud2ljam9wc2huIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NjY3NzEsImV4cCI6MjA5NDI0Mjc3MX0.el-W10JIjr9iQXEKNxV7nLNdhZfOQp6waTY7ZSH27Jg'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);

-- ★★ [R30-OPEN-RETRY 2026-12-21] 任务三：名单后补漏（北京 09:35）—— 只填空、不覆盖
--    09:05/09:20 跑时 9:25 名单还没生成 ⇒ 「当天首次进名单的新面孔」不在宽池里；
--    这一趟名单已齐，候选池自动带上它们。常态（09:26 Worker 已补齐）只读 3 次就秒退。
--    ⛔ 不传 mode=close：开盘前必须写「截至昨收」，与 09:05/09:20 同口径。
do $$
begin
  perform cron.unschedule('range30-open-retry');
exception when others then null;
end $$;
select cron.schedule(
  'range30-open-retry',
  '35 1 * * 1-5',  -- UTC 01:35 周一~周五 = 北京 09:35
  $job$
  select net.http_post(
    url := 'https://tonqfgeyxnnwicjopshn.supabase.co/functions/v1/range30-precompute?token=range30-cron-2026&mode=open',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvbnFmZ2V5eG5ud2ljam9wc2huIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NjY3NzEsImV4cCI6MjA5NDI0Mjc3MX0.el-W10JIjr9iQXEKNxV7nLNdhZfOQp6waTY7ZSH27Jg'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);

-- ⑤ 任务四：收盘后（北京 16:40）—— 写当天真实收盘，覆盖
--    为什么是 16:40：同花顺日线实测 16:40 已有当天那根（腾讯前复权日线 16:20 还没有，
--    那正是历史上「days=29 / 算成截至昨收」的来源）；与 Worker 16:03 收盘轮隔 37 分钟，不抢上游。
select cron.schedule(
  'range30-close-precompute',
  '40 8 * * 1-5',  -- UTC 08:40 周一~周五 = 北京 16:40
  $job$
  select net.http_post(
    url := 'https://tonqfgeyxnnwicjopshn.supabase.co/functions/v1/range30-precompute?token=range30-cron-2026&mode=close',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvbnFmZ2V5eG5ud2ljam9wc2huIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NjY3NzEsImV4cCI6MjA5NDI0Mjc3MX0.el-W10JIjr9iQXEKNxV7nLNdhZfOQp6waTY7ZSH27Jg'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);

-- ⑥ 任务四：[R30-R20AUC 2026-12-19 / R30-0926 2026-12-21] 30日名单后补缺 + 20日竞价宽池（北京 09:26）
--    本趟调用 Edge 后【先顺序执行 mode=open 的 30 日补缺】，再执行 range20auc：
--      · 30 日按当天名单 ∪ 近 40 日名单逐只核对，专门补上 09:25 才首次出现的新面孔；
--      · 已有有效 close 行不覆盖；随后才跑 20 日，两个任务不会同时抢同花顺上游；
--      · 复用这条已登记的 cron，⛔ 不再为 09:26 另加一条并发任务。
--    20 日补位候选池 = 近 20 交易日名单并集（≈225 只）；历史腿 = 同花顺前复权日线，
--    T 腿 = 9:25 竞价涨幅（当天名单 change_pct / 其余票竞价终态快照 stage=final），只补缺的 auc 行。
--    为什么是 09:26：09:25 竞价终态刚出（快照 data_status=final），且 09:05/09:20 那两趟已结束。
do $$
begin
  perform cron.unschedule('range30-r20auc');
exception when others then null;
end $$;
select cron.schedule(
  'range30-r20auc',
  '26 1 * * 1-5',  -- UTC 01:26 周一~周五 = 北京 09:26
  $job$
  select net.http_post(
    url := 'https://tonqfgeyxnnwicjopshn.supabase.co/functions/v1/range30-precompute?token=range30-cron-2026&range20auc=1',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvbnFmZ2V5eG5ud2ljam9wc2huIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NjY3NzEsImV4cCI6MjA5NDI0Mjc3MX0.el-W10JIjr9iQXEKNxV7nLNdhZfOQp6waTY7ZSH27Jg'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);

-- ⑦ 任务五：20 日宽池竞价口径 · 补漏（北京 09:40）—— 09:26 那趟被限流/没跑完时补上；已齐就秒退
do $$
begin
  perform cron.unschedule('range30-r20auc-retry');
exception when others then null;
end $$;
select cron.schedule(
  'range30-r20auc-retry',
  '40 1 * * 1-5',  -- UTC 01:40 周一~周五 = 北京 09:40
  $job$
  select net.http_post(
    url := 'https://tonqfgeyxnnwicjopshn.supabase.co/functions/v1/range30-precompute?token=range30-cron-2026&range20auc=1',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvbnFmZ2V5eG5ud2ljam9wc2huIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NjY3NzEsImV4cCI6MjA5NDI0Mjc3MX0.el-W10JIjr9iQXEKNxV7nLNdhZfOQp6waTY7ZSH27Jg'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);

-- ⑧ 任务六：[R30-HEAL 2026-12-19] 自动检测 + 自动补（北京 17:10）
--    最近 HEAL_DAYS(6) 个交易日逐日检查：宽池缺 `stock_range30_pct` 行 / 缺 20 日 close 行就补
--    （只补缺、不覆盖）。场景：限流 / 漏跑导致某天宽池只有几十行（实测 12-14 只有 98 行，正常 ≈700）。
--    16:40 收盘轮之后跑，不影响当天主流程；幂等，可重复触发。
do $$
begin
  perform cron.unschedule('range30-heal');
exception when others then null;
end $$;
select cron.schedule(
  'range30-heal',
  '10 9 * * 1-5',  -- UTC 09:10 周一~周五 = 北京 17:10
  $job$
  select net.http_post(
    url := 'https://tonqfgeyxnnwicjopshn.supabase.co/functions/v1/range30-precompute?token=range30-cron-2026&heal=1',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvbnFmZ2V5eG5ud2ljam9wc2huIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NjY3NzEsImV4cCI6MjA5NDI0Mjc3MX0.el-W10JIjr9iQXEKNxV7nLNdhZfOQp6waTY7ZSH27Jg'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);

-- ============ 部署后自检（在 SQL Editor 里逐条跑）============
-- 七条任务是否已登记（range30-open / range30-retry / range30-open-retry / range30-close /
--   range30-r20auc / range30-r20auc-retry / range30-heal，应全部 active=t）：
--   select jobname, schedule, active from cron.job where jobname like 'range30-%' order by jobname;
-- 最近触发记录（status 应为 succeeded）：
--   select jobname, status, start_time from cron.job_run_details
--    where jobname like 'range30-%' order by start_time desc limit 10;
-- 函数真实的 HTTP 响应（ok / mode / asOf / written 都在这）：
--   select created, status_code, content from net._http_response order by created desc limit 5;
-- 当天行数（宽度 ≈ 680；12-10 实测 681、12-09 674）：
--   ⚠️ stock_range30_pct.date / days 是 **text** 列（历史建表如此），⛔ 不能直接和 ::date 比
--      （否则报 42883: operator does not exist: text = date），要先把日期转成 'YYYY-MM-DD' 文本。
--   select date, count(*), min(days), max(days) from stock_range30_pct
--    where date >= to_char((now() at time zone 'Asia/Shanghai')::date - 3, 'YYYY-MM-DD')
--    group by date order by date desc;
-- 09:26 硬指标不是「表里已有几百行」，而是【当天名单 ∪ 当天行情】missing=0：
--   with p as (
--     select to_char((now() at time zone 'Asia/Shanghai')::date, 'YYYY-MM-DD') as d
--   ), targets as (
--     select w.stock from auction_watchlist w, p where w.date = (select d from p)
--     union
--     select m.stock from market_metrics m, p
--      where m.date = (select d from p) and m.scope = 'auction'
--   )
--   select count(*) as targets, count(r.stock) as covered, count(*) - count(r.stock) as missing
--   from targets t
--   left join stock_range30_pct r
--     on r.date = (select d from p) and r.stock = t.stock and r.leg = 'close'
--    and nullif(r.pct, '') is not null;
-- 竞价时段把上面 r.leg='close' 改成 'auc' 再跑一次，auc missing 同样必须为 0。
-- 同时看 Edge 响应：range30Ready / range30AuctionReady 都为 true，两个 remaining 都为 0；
-- pg_cron succeeded 只代表发出了 HTTP，不能代替覆盖验收。
