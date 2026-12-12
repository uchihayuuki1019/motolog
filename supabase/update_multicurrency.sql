-- ============================================================================
-- MotoLog: 6通貨（JPY/NTD/USD/EUR/KRW/THB）＆多通貨為替・生活拠点通貨 対応 SQL
-- ----------------------------------------------------------------------------
-- 既存の車両・給油・メンテナンス・旅データを消さずに安全に制約更新＆カラム追加します。
-- Supabase ダッシュボードの「SQL Editor」に貼り付けて「Run」してください。
-- ============================================================================

-- 1. bikes.currency の CHECK 制約を 6通貨（JPY/NTD/USD/EUR/KRW/THB）へ拡張
do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.bikes'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%currency%'
  loop
    execute format('alter table public.bikes drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.bikes
  add constraint bikes_currency_check
  check (currency in ('JPY', 'NTD', 'USD', 'EUR', 'KRW', 'THB'));

-- 2. user_settings に多通貨為替レート・生活拠点通貨カラムを追加し summary_currency 制約を拡張
alter table public.user_settings
  add column if not exists exchange_rates jsonb not null default '{"NTD":4.7,"USD":152,"EUR":165,"KRW":0.11,"THB":4.5}'::jsonb check (jsonb_typeof(exchange_rates) = 'object'),
  add column if not exists home_currencies jsonb not null default '["JPY"]'::jsonb check (jsonb_typeof(home_currencies) = 'array');

do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.user_settings'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%summary_currency%'
  loop
    execute format('alter table public.user_settings drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.user_settings
  add constraint user_settings_summary_currency_check
  check (summary_currency in ('JPY', 'NTD', 'USD', 'EUR', 'KRW', 'THB'));
