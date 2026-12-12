-- ============================================================================
-- MotoLog: 既存データを消さずに給油量 0L（満タン出発の基準点登録）を許可する SQL
-- ----------------------------------------------------------------------------
-- 使い方:
--   Supabase ダッシュボード → SQL Editor に貼り付けて「Run」を実行してください。
--   既存の車両・給油・メンテナンス・旅記録は一切削除されません（冪等・再実行可）。
-- ============================================================================

-- fuel_logs.liters の既存 CHECK 制約（liters > 0）を安全に liters >= 0 へ変更
do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.fuel_logs'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%liters%'
  loop
    execute format('alter table public.fuel_logs drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.fuel_logs
  add constraint fuel_logs_liters_check
  check (liters >= 0);
