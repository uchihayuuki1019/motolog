-- ============================================================================
-- MotoLog: 車両テーマカラー＆塗装質感（カスタムカラー対応）カラム追加 SQL
-- ----------------------------------------------------------------------------
-- 既存の車両・給油・メンテナンス・旅データを一切消さずに安全に実行できます。
-- Supabase ダッシュボードの「SQL Editor」で実行してください。
-- ============================================================================

alter table public.bikes
  add column if not exists theme_preset text,
  add column if not exists theme_primary text default '#1e293b',
  add column if not exists theme_accent text default '#3b82f6',
  add column if not exists theme_finish text default 'gloss';

-- theme_finish の許可値チェック制約を安全に設定（再実行しても冪等）
do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.bikes'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%theme_finish%'
  loop
    execute format('alter table public.bikes drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.bikes
  add constraint bikes_theme_finish_check
  check (
    theme_finish is null
    or theme_finish in ('pearl', 'metallic', 'gloss', 'matte', 'twotone', 'mirror')
  );

-- PostgREST スキーマキャッシュを再読み込み
notify pgrst, 'reload schema';
