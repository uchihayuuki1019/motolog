-- ============================================================================
-- MotoLog: 既存データを消さずに「洗車・外装・状態記録」カテゴリ＆
--          トラッカー自動連動の選択状態（synced_trackers）を追加する SQL
-- ----------------------------------------------------------------------------
-- 使い方:
--   Supabase ダッシュボード → SQL Editor に貼り付けて「Run」を実行してください。
--   既存の車両・給油・メンテナンス記録は一切削除されません（冪等・再実行可）。
-- ============================================================================

-- 1. メンテナンス記録ごとにトラッカー自動連動の選択状態を保持するカラムを追加
alter table public.maintenance_logs
  add column if not exists synced_trackers jsonb not null default '{}'::jsonb
  check (jsonb_typeof(synced_trackers) = 'object');

-- 2. maintenance_logs.category の既存 CHECK 制約を安全に差し替え
--    （「洗車・外装・状態記録: wash_condition」を許可、既存 'custom' は「カスタム・パーツ取付」として継続利用）
do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.maintenance_logs'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%category%'
  loop
    execute format('alter table public.maintenance_logs drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.maintenance_logs
  add constraint maintenance_logs_category_check
  check (category in (
    'oil',
    'tire',
    'brake',
    'chain_drive',
    'repair',
    'wash_condition',
    'custom',
    'other'
  ));
