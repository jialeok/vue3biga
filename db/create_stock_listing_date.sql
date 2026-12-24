-- ============================================================================
-- 「股票上市日期」参考表（第四十九条【次新股不选】的唯一数据来源）
--
-- 应用层：src/data/stock-listing-date.js（拉全量到内存 + getListingDate 同步读）
-- 规则层：src/logic/topicvolratio/sub-new-ban.js（展示日 − 上市日 < 365 自然日 ⇒ 次新）
-- 回填 / 每日补新：db/scripts/backfill-stock-listing-date.mjs（.github/workflows/stock-listing-date.yml）
--
-- 为什么要有它：
--   用户 2026-12-24 口径：「题材量比选股侧不应该选入次新股，像12月23日选了埃泰克……所有的规则
--   都不要选次新股……因为次新股不稳定，很容易吃大面。」次新口径 = 同花顺「新股与次新股 885598」
--   官方定义：**上市时间小于 365 天**（自然日）。
--   同花顺 fuyao 接口 / 网页 F10 都没有上市日期字段；库里 49 张表也没有任何上市日期列。
--   东财 F10 `CompanySurvey/PageAjax` 的 `LISTING_DATE` 实测稳定（20/20，约 160ms/只）⇒ 落本表。
--
-- 口径说明：
--   · code 主键 = 6 位代码（⛔ 不含 SH/SZ/BJ 前缀）；stock = 股票名（与看板 / stockcodemap 同名）；
--   · listing_date = 东财 F10 的 LISTING_DATE（'YYYY-MM-DD'）；
--   · source = 'eastmoney-f10'（数据来源留痕，§10 可追溯）。
--   · 本表是【静态参考数据】：只读不频繁写；前端启动一次性拉入内存（判定 0 请求）。
--   · 表读不到 / 某只票不在表里 ⇒ 应用侧返回 ''（判不出）⇒ 规则层【不施加限制】并写说明（§10），
--     ⛔ 绝不拿数据起点 / 在列天数冒充上市日期。
--
-- 执行方式：Supabase Dashboard -> SQL Editor -> 新建 Query -> Run（幂等，可重复执行）
-- ============================================================================

create table if not exists stock_listing_date (
  code         text primary key,               -- 6 位代码（不含交易所前缀）
  stock        text not null,                  -- 股票名称（与看板 / stockcodemap 同名）
  listing_date date not null,                  -- 上市日期（东财 F10 LISTING_DATE）
  source       text not null default 'eastmoney-f10',
  updated_at   timestamptz not null default now()
);

comment on table stock_listing_date is
  '股票上市日期参考表（第四十九条【次新股不选】的唯一数据来源；东财 F10 LISTING_DATE，回填脚本 db/scripts/backfill-stock-listing-date.mjs）';
comment on column stock_listing_date.code is '6 位股票代码（不含 SH/SZ/BJ 前缀）';
comment on column stock_listing_date.listing_date is '上市日期（自然日；次新股 = 展示日 − 上市日 < 365 天）';
comment on column stock_listing_date.source is '数据来源（eastmoney-f10）';

-- 行级安全：与 stockcodemap / stock_range30_pct 保持一致（anon 全开放：前端只读、回填脚本 upsert）
alter table stock_listing_date enable row level security;

drop policy if exists "allow_all_stock_listing_date" on stock_listing_date;
create policy "allow_all_stock_listing_date"
  on stock_listing_date for all to anon using (true) with check (true);

-- 常用查询：按股票名查（表里有 byName / byCode 两个内存索引，库里这两个索引都建上）
create index if not exists idx_stock_listing_date_stock on stock_listing_date (stock);
