-- ============================================================================
-- MotoLog: レンタル車などの給油記録でオドメーター（ODO）未入力を許可する SQL
-- ----------------------------------------------------------------------------
-- 既存の給油記録データを一切消さずに安全に実行できます。
-- Supabase ダッシュボードの「SQL Editor」で実行してください。
-- ============================================================================

alter table public.fuel_logs
  alter column odometer drop not null;

do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.fuel_logs'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%odometer%'
  loop
    execute format('alter table public.fuel_logs drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.fuel_logs
  add constraint fuel_logs_odometer_check
  check (odometer is null or odometer >= 0);

notify pgrst, 'reload schema';
