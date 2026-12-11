-- create_range30_cron.sql — 「30 日涨幅 · 宽池」预计算的定时触发（pg_cron + pg_net）
-- ============================================================
-- 配套 Edge Function：`range30-precompute`（代码见 supabase/functions/range30-precompute/index.ts）
-- 本文件只做一件事：按北京时间把该函数叫起来两次。
--
-- ★ 为什么改用 pg_cron（2026-12-11 用户口径）
--   「把 30 日宽池加进同一个函数（或另起 range30-precompute + 一条 pg_cron）成本最低。
--    这个更可靠些，因为 20 日每天都能正常获取，高效。」
--   取证：宽池原来只由 GitHub Actions（.github/workflows/range30-cloud.yml）算，而 Actions 的
--   schedule 是「尽力而为」——2026-12-11 cron 定的是北京 09:28，实际 10:02 才落地，
--   且算成「含当天实时价」的第三种口径（既不是竞价口径也不是收盘口径）；11-20 那三趟全丢，
--   当天 30 日涨幅整列空白。20 日涨幅走 pg_cron 却天天准点 ⇒ 30 日宽池照抄这条路径。
--
-- ★★ 三条「谁写 stock_range30_pct（leg='close'）」—— ⛔ 别记混，也别新增第四个写入方
--   ① 本 cron → range30-precompute（**宽池主路径**，≈680 只 = 当天名单 ∪ 近 40 个交易日名单）
--        · UTC 01:28 = 北京 09:28，mode=open ：窗口末日 = 上一个交易日 ⇒ 写「截至昨收」，
--          只填空、不覆盖（已有的行一根不碰）；
--        · UTC 08:40 = 北京 16:40，mode=close：窗口末日 = 今天 ⇒ 写当天真实收盘，
--          覆盖当天所有行（同花顺收盘后立刻有当天那根日线）。
--   ② Cloudflare Worker（workers/bidding-auto-fetch/logic/range30-fill.js，**只算当天名单 ≈100 只**）
--        · 北京 09:26 / 09:27 只填空（同为「截至昨收」口径）；16:03 收盘覆盖。
--        · 它是「9:25 名单刚落库、宽池还没跑」的即时兜底，写的是①的子集，同一个值。
--   ③ 前端 range30.js（浏览器现算）—— 只是读表失败时的加速层兜底，不是定时任务。
--   ⇒ 三者按主键 (date,stock,leg) 幂等 upsert，往返重跑都不会重复或写错。
--
-- ★ 与「20 日涨幅」的 cron 是两套独立任务，⛔ 互不影响：
--   · 20 日：db/create_range20_cron.sql → range20-precompute（09:25 写 leg='auc'，15:05 写 leg='close'）
--   · 30 日：本文件              → range30-precompute（09:28 / 16:40 都只写 leg='close'）
--     为什么 30 日没有 leg='auc'：竞价口径不落库，由前端 `range30-auction-leg.js`
--     用 recoverAuctionLeg 在「截至昨收」的收盘行上实时反解（与十日/二十日同一把尺子）。
--
-- ★ 部署顺序（⛔ 不能反）
--   ① 先部署函数：Actions → Deploy Edge Function → 选 range30-precompute
--      （或本机 `supabase functions deploy range30-precompute`）
--   ② 连通性自检（不打上游、不写库，应返回 ok:true）：
--      curl 'https://tonqfgeyxnnwicjopshn.supabase.co/functions/v1/range30-precompute?token=range30-cron-2026&ping=1'
--   ③ 再执行本 SQL（Actions → Apply Supabase SQL → sql_file=db/create_range30_cron.sql → confirm=YES）
--   ④ 想立刻补当天，不必等明天 9:28：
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
  perform cron.unschedule('range30-close-precompute');
exception when others then null;
end $$;

-- ③ 任务一：开盘前（北京 09:28）—— 写「截至昨收」，只填空
--    为什么是 09:28：9:25 名单 + 9:26 量比已落库，留 2 分钟给 worker 的 9:26/9:27 先补当天名单，
--    宽池只补它没覆盖的部分；⛔ 再晚就开盘了，竞价口径就没意义。
select cron.schedule(
  'range30-open-precompute',
  '28 1 * * 1-5',  -- UTC 01:28 周一~周五 = 北京 09:28
  $job$
  select net.http_post(
    url := 'https://tonqfgeyxnnwicjopshn.supabase.co/functions/v1/range30-precompute?token=range30-cron-2026&mode=open',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRvbnFmZ2V5eG5ud2ljam9wc2huIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg2NjY3NzEsImV4cCI6MjA5NDI0Mjc3MX0.el-W10JIjr9iQXEKNxV7nLNdhZfOQp6waTY7ZSH27Jg'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
  $job$
);

-- ④ 任务二：收盘后（北京 16:40）—— 写当天真实收盘，覆盖
--    为什么是 16:40：同花顺日线实测 16:40 已有当天那根（腾讯前复权日线 16:20 还没有，
--    那正是历史上「days=29 / 算成截至昨收」的来源）；再留一点余量给 16:03 的 worker 收盘轮。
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
    timeout_milliseconds := 5000
  );
  $job$
);

-- ============ 部署后自检（在 SQL Editor 里逐条跑）============
-- 两条任务是否已登记（应看到 range30-open-precompute / range30-close-precompute）：
--   select jobname, schedule, active from cron.job order by jobname;
-- 最近触发记录（status 应为 succeeded）：
--   select jobname, status, start_time from cron.job_run_details
--    where jobname like 'range30-%' order by start_time desc limit 10;
-- 函数真实的 HTTP 响应（ok / mode / asOf / written 都在这）：
--   select created, status_code, content
--     from net._http_response order by created desc limit 5;
-- 当天行数（宽度 ≈ 680；12-10 实测 681、12-09 674）：
--   select date, count(*), min(days), max(days) from stock_range30_pct
--    where date >= (now() at time zone 'Asia/Shanghai')::date - 3
--    group by date order by date desc;
-- 抽查一只票「窗口末日 = 上一个交易日」的痕迹（open 轮写完后，当天行应等于前一交易日的收盘行）：
--   select date, stock, pct, days, updated_at from stock_range30_pct
--    where stock = '三未信安' and date >= (now() at time zone 'Asia/Shanghai')::date - 3
--    order by date desc;
