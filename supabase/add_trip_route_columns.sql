-- ============================================================================
-- MotoLog: 「旅・お出かけ」ルートマップ機能（第1弾・第2弾互換）用カラム追加 SQL
-- ----------------------------------------------------------------------------
-- 使い方:
--   Supabase ダッシュボード → SQL Editor に貼り付けて「Run」を実行してください。
--   既存の旅ログ・写真・費用・割り勘データは一切削除されません（冪等・再実行可）。
--   ※本 SQL 未実行の状態でも、アプリは trip_logs.spots JSONB 内の route_meta へ
--     自動フォールバック保存するためクラッシュせず動作します。
-- ============================================================================

-- 1. trip_logs にルートマップ関連カラムを追加
alter table public.trip_logs
  add column if not exists waypoints jsonb not null default '[]'::jsonb,
  add column if not exists route_geojson jsonb default null,
  add column if not exists route_profile text not null default 'motorcycle',
  add column if not exists avoid_highways boolean not null default false,
  add column if not exists route_distance_km numeric(10, 2) default null,
  add column if not exists route_duration_min numeric(10, 1) default null,
  add column if not exists map_style text not null default 'positron';

-- 2. 値域チェック制約（冪等）
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'trip_logs_waypoints_is_array'
  ) then
    alter table public.trip_logs
      add constraint trip_logs_waypoints_is_array
      check (jsonb_typeof(waypoints) = 'array');
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'trip_logs_route_profile_check'
  ) then
    alter table public.trip_logs
      add constraint trip_logs_route_profile_check
      check (route_profile in ('motorcycle', 'motor_scooter', 'auto'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'trip_logs_map_style_check'
  ) then
    alter table public.trip_logs
      add constraint trip_logs_map_style_check
      check (map_style in ('positron', 'liberty', 'fiord'));
  end if;
end;
$$;

-- 3. RLS（Row Level Security）について
--   public.trip_logs には既存の RLS ポリシー（作成者 + 旅参加メンバー向け SELECT / UPDATE 等）
--   がテーブル単位で適用されているため、追加カラムもそのまま既存 RLS の保護対象になります。
--   念のため RLS が有効であることを保証します。
alter table public.trip_logs enable row level security;
