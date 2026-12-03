-- ============================================================================
-- remove_zombie_cron_20261203.sql
-- 清理 10 条「僵尸 cron」—— 它们指向早已删除的 Edge Function，每天空打 404
-- ============================================================================
--
-- 背景（2026-12-03 排查额度时发现）：
--   cron.job 里 jobid 1~10 共 10 条 job，命中的 Edge Function
--   `premarket-snap` / `snapshot-cron` 在仓库里早已不存在（全库 grep 0 命中），
--   每次调度都是一次必然 404 的 HTTP 调用。它们**不消耗猫爪额度**
--   （请求根本没到上游），但会：
--     · 污染 bidding_fetch_log / net._http_response，干扰「谁在烧额度」的判断
--     · 让「每天失败次数」虚高，掩盖真正需要关注的失败
--     · 一旦日后有人重建同名函数，会突然复活成真实写入源（隐患）
--
--   另有一处时区遗留：这 10 条的 cron 表达式写的是 `13 UTC`（= 北京 21:00），
--   与设计意图「早上 9:00~9:30 拍竞价快照」完全不符，属历史算错的产物。
--   ⇒ 直接停用，不修时间：对应能力已由 bidding-t0915/t0920/t0925 系列替代。
--
-- ⚠️ 执行顺序：【第 0 段】只读核对 → 肉眼确认 → 【第 1 段】停用 → 【第 2 段】验证
-- ⚠️ 本脚本只 unschedule，不 drop 任何表、不删任何数据。
-- ⚠️ 幂等：可重复执行；不存在的 job 会跳过并 raise notice。
-- ============================================================================


-- ---------------------------------------------------------------------------
-- 【第 0 段 · 只读】先把要停的东西打印出来，确认「函数确实已删」再动手
-- ---------------------------------------------------------------------------
-- 判读方法：看 command 里的 URL 末段函数名，与仓库现状对账。
--   期望看到：URL 含 /functions/v1/premarket-snap 或 /functions/v1/snapshot-cron
--   仓库现状：supabase/functions/ 下【没有】这两个目录 ⇒ 必然 404
-- ---------------------------------------------------------------------------
select
  jobid,
  jobname,
  schedule,
  active,
  -- 从 command 里抠出函数名，便于一眼辨认
  substring(command from '/functions/v1/([a-zA-Z0-9_-]+)') as func_name,
  command
from cron.job
where jobname like 'premarket-col%'
   or jobname like 'snap-%'
order by jobid;


-- ---------------------------------------------------------------------------
-- 【第 0-b 段 · 只读】旁证：这些 job 最近真的在报 404（有 pg_net 才有数据）
-- ---------------------------------------------------------------------------
-- 若返回一堆 status_code = 404 的行，即坐实「僵尸」身份。
-- 若表不存在/无数据，直接跳过本段，不影响后续。
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.tables
             where table_schema = 'net' and table_name = '_http_response') then
    raise notice '提示：net._http_response 存在，可手工执行下一句查看 404 记录';
  else
    raise notice '提示：net._http_response 不存在（未启用 pg_net 或已清理），跳过';
  end if;
end $$;

-- 手工执行（可选）：
-- select id, status_code, left(content, 120) as body, created
-- from net._http_response
-- where status_code = 404
-- order by created desc
-- limit 20;


-- ---------------------------------------------------------------------------
-- 【第 1 段】停用 10 条僵尸 job
-- ---------------------------------------------------------------------------
-- 匹配条件写「双保险」：jobname 前缀 + command 里确实指向那两个已删函数，
-- 避免误伤以后可能新建的同前缀 job。
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  n int := 0;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice '⏭ pg_cron 未安装，跳过';
    return;
  end if;

  for r in
    select jobid, jobname
    from cron.job
    where (jobname like 'premarket-col%' or jobname like 'snap-%')
      and (command like '%premarket-snap%' or command like '%snapshot-cron%')
    order by jobid
  loop
    perform cron.unschedule(r.jobid);
    raise notice '✅ 已停用 cron job: %（jobid=%）', r.jobname, r.jobid;
    n := n + 1;
  end loop;

  if n = 0 then
    raise notice '⏭ 没有匹配到僵尸 job（可能已清理过，或 jobname/command 变了）';
  else
    raise notice '—— 共停用 % 条 ——', n;
  end if;
end $$;


-- ---------------------------------------------------------------------------
-- 【第 2 段】验证：应返回 0 行
-- ---------------------------------------------------------------------------
select jobid, jobname, schedule, active
from cron.job
where jobname like 'premarket-col%'
   or jobname like 'snap-%'
order by jobid;

-- 顺便看一眼剩余全部 job，确认早盘竞价链路一条没少（应有 bidding-t0915 /
-- bidding-t0920 / bidding-t0925-start / bidding-t0926 / bidding-close 等）
select jobid, jobname, schedule, active
from cron.job
order by jobid;


-- ---------------------------------------------------------------------------
-- 【第 3 段】回滚（仅在确实需要恢复时手工执行，按需取消注释）
-- ---------------------------------------------------------------------------
-- 注意：下面是「原样重建」，函数已被删除 ⇒ 重建后仍会 404，仅供留档。
-- 如需真正恢复该能力，应改为调用现存函数（bidding-a 等），不是照抄本段。
-- ---------------------------------------------------------------------------
-- select cron.schedule('premarket-col0', '13 0 * * 1-5', $$ select net.http_post(
--   url := 'https://<PROJECT_REF>.supabase.co/functions/v1/premarket-snap',
--   headers := '{"Content-Type":"application/json"}'::jsonb,
--   body := '{}'::jsonb) $$);
-- ……（其余 9 条同理，实际 command 见第 0 段查询结果）


-- ============================================================================
-- 附：停完之后，早盘竞价完整链路应当是这些（供核对，勿删）
-- ============================================================================
--   bidding-t0915          09:15  同花顺竞价
--   bidding-t0920          09:20  同花顺竞价
--   bidding-t0915-start    09:15  启动旗标
--   bidding-t0925-start    09:25  启动旗标
--   bidding-t0926          09:26  ladder 补
--   bidding-close          15:0x  收盘
--   range20-auc-precompute 08:50 / 09:25 / 15:05
--   auction-close-fetch-daily
--   limit-pool-*
--   auction-presence-open / auction-presence-close
--   tick-minute-09-32      09:32  分笔（猫爪 tick_history）
--   yizi-trend-prune       仅删 60 天前数据，不耗额度
-- ============================================================================
