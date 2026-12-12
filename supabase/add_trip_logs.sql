-- ============================================================================
-- MotoLog: 既存データを消さずに「旅・ツーリングログ（trip_logs）」テーブル・
--          RLS ポリシー・Realtime 購読を追加する SQL
-- ----------------------------------------------------------------------------
-- 使い方:
--   Supabase ダッシュボード → SQL Editor に貼り付けて「Run」を実行してください。
--   既存の車両・給油・メンテナンス記録は一切削除されません（冪等・再実行可）。
-- ============================================================================

-- 1. 旅・ツーリングログテーブル作成
create table if not exists public.trip_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  bike_id uuid not null references public.bikes(id) on delete cascade,
  title text not null check (char_length(trim(title)) > 0),
  start_date date not null,
  end_date date not null,
  start_odo numeric(10, 1) check (start_odo is null or start_odo >= 0),
  end_odo numeric(10, 1) check (end_odo is null or end_odo >= 0),
  route_url text not null default '',
  toll_cost numeric(12, 2) not null default 0 check (toll_cost >= 0),
  parking_cost numeric(12, 2) not null default 0 check (parking_cost >= 0),
  memo text not null default '',
  spots jsonb not null default '[]'::jsonb
    check (jsonb_typeof(spots) = 'array'),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_trip_logs_user_date
  on public.trip_logs (user_id, start_date desc, created_at desc);

create index if not exists idx_trip_logs_user_bike
  on public.trip_logs (user_id, bike_id, start_date desc);

-- 2. updated_at 自動更新トリガー
drop trigger if exists trg_trip_logs_updated_at on public.trip_logs;
create trigger trg_trip_logs_updated_at
  before update on public.trip_logs
  for each row execute function public.handle_updated_at();

-- 3. テーブル権限と RLS (Row Level Security)
grant usage on schema public to authenticated;
revoke all on table public.trip_logs from anon;
grant select, insert, update, delete on table public.trip_logs to authenticated;

alter table public.trip_logs enable row level security;

drop policy if exists "trip_logs_select_own" on public.trip_logs;
create policy "trip_logs_select_own"
  on public.trip_logs for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "trip_logs_insert_own" on public.trip_logs;
create policy "trip_logs_insert_own"
  on public.trip_logs for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.bikes b
      where b.id = bike_id and b.user_id = auth.uid()
    )
  );

drop policy if exists "trip_logs_update_own" on public.trip_logs;
create policy "trip_logs_update_own"
  on public.trip_logs for update
  to authenticated
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.bikes b
      where b.id = bike_id and b.user_id = auth.uid()
    )
  );

drop policy if exists "trip_logs_delete_own" on public.trip_logs;
create policy "trip_logs_delete_own"
  on public.trip_logs for delete
  to authenticated
  using (auth.uid() = user_id);

-- 4. Realtime 購読へ追加（DELETEイベント同期用の REPLICA IDENTITY FULL 含む）
alter table public.trip_logs replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'trip_logs'
  ) then
    alter publication supabase_realtime add table public.trip_logs;
  end if;
end;
$$;
