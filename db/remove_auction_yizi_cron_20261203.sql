-- ============================================================================
-- remove_auction_yizi_cron_20261203.sql
-- 「竞价一字看板」整体下线 —— Supabase 侧停用脚本（幂等，可重复执行）
-- ============================================================================
--
-- 用户口径（2026-12-03 原话）：
--   「yizi-trend 是竞价一字看板那些数据吗？现在竞价一字看板很少用到了，把整个看板 UI
--     和功能，去掉 UI 和获取数据额度问题不大，你去掉吧，彻底去掉，包括它的功能，
--     主要把多余的猫抓额度留给早盘竞价看板，注意要彻底，包括获取数据层，
--     不要影响到其它数据获取……」
--
-- 背景：一字看板用的是猫抓【小号】 NUMCAT_API_KEY_YIZI，而这只小号正是早盘竞价
--   morning 主账号额度用尽后的回退 key（见 auction-yizi-fetch/index.ts 第 176 行注记）。
--   停掉这两条 cron ⇒ 小号额度不再被一字链路占用，可全部留给早盘竞价的回退链。
--
-- ⚠️ 本脚本【只停调度】，绝不删数据：
--   · auction_yizi 表 + 已有历史数据保留（用户确认「保留不删」）
--   · yizi_trend 表 + 已有历史数据保留
--   · stock_topics 共享题材库已有数据保留（只停止「从一字快照自动补题材」这个写入来源）
--
-- 执行方式：Supabase Dashboard → SQL Editor → 整段粘贴执行（或 psql）。
-- 幂等性：对不存在的 job 执行 cron.unschedule 会抛错 ⇒ 下面先用 if exists 判存在。
-- ============================================================================

-- ---------------------------------------------------------------------------
-- ① 停掉【消耗猫爪额度】的两条 job
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then

    -- 09:25 主抓（原 db/supabase_auction_yizi_cron.sql）
    if exists (select 1 from cron.job where jobname = 'auction-yizi-09-25') then
      perform cron.unschedule('auction-yizi-09-25');
      raise notice '✅ 已停用 cron job: auction-yizi-09-25（原每日 09:25 抓 auction_yizi）';
    else
      raise notice '⏭ 跳过：cron job auction-yizi-09-25 不存在';
    end if;

    -- 09:35 趋势补腿（原 db/create_yizi_trend.sql）
    if exists (select 1 from cron.job where jobname = 'yizi-trend-0935') then
      perform cron.unschedule('yizi-trend-0935');
      raise notice '✅ 已停用 cron job: yizi-trend-0935（原每日 09:35 补 yizi_trend）';
    else
      raise notice '⏭ 跳过：cron job yizi-trend-0935 不存在';
    end if;

  else
    raise notice 'ℹ️ 未安装 pg_cron，无需处理';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- ② yizi-trend-prune（每日 03:00 删 60 天前数据）—— ⛔ 保留不动
--    理由：该 job 不消耗任何上游额度，只清理 yizi_trend 老数据；而表本身按用户口径要保留，
--    保留它可防止将来手工补抓长窗口时表体积失控。若确定要一并停掉，取消下面两行注释执行：
-- ---------------------------------------------------------------------------
-- select cron.unschedule('yizi-trend-prune');

-- ---------------------------------------------------------------------------
-- ③ 核对结果（执行后应看到：只剩 yizi-trend-prune，两条抓取 job 已消失）
-- ---------------------------------------------------------------------------
select jobid, jobname, schedule, active
from cron.job
where jobname like '%yizi%'
order by jobname;

-- ============================================================================
-- ⚠️ 还需要在【函数部署层】做两件事（SQL 管不到，必须手工/Dashboard 操作）
-- ============================================================================
-- 1) 删除线上 Edge Function（本地目录已随本次改动删除，但线上部署还在的话，
--    cron 停了也不会再被调用；为「彻底」建议一并删除）：
--      supabase functions delete auction-yizi-fetch
--    或 Dashboard → Edge Functions → auction-yizi-fetch → Delete
--
-- 2) 清理只服务于一字看板的 Secret（可选，删掉后即使函数被手工调用也拿不到 key）：
--      supabase secrets unset AUCTION_YIZI_DAILY_BUDGET
--      supabase secrets unset NUMCAT_API_KEY_YIZI_AUCTION   -- 备用小号，仅一字链路使用
--    ⛔ 千万不要 unset NUMCAT_API_KEY_YIZI —— 它是早盘竞价 morning 的回退 key，删了会
--       导致主账号额度用尽时直接无 key 可用。
--
-- ----------------------------------------------------------------------------
-- 回滚（若将来想恢复一字看板）
-- ----------------------------------------------------------------------------
-- 1) 从 Git 历史恢复本次删除的文件（commit 见本次改动）；
-- 2) 重新执行 db/supabase_auction_yizi_cron.sql 与 db/create_yizi_trend.sql
--    （cron.schedule 对同名 job 是更新语义，幂等）；
-- 3) 重新部署 Edge Function：supabase functions deploy auction-yizi-fetch。
-- ℹ️ 数据层无需恢复：auction_yizi / yizi_trend 表与历史数据本次【一条都没删】。
-- ============================================================================
