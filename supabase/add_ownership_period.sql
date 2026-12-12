-- ============================================================================
-- MotoLog: 所有車両の「所有期間（納車日・手放した日）」カラム追加用 SQL
-- ----------------------------------------------------------------------------
-- 既存の車両・給油・メンテナンス・旅データを消さずに安全にカラムを追加します。
-- Supabase ダッシュボードの「SQL Editor」に貼り付けて「Run」してください。
-- ============================================================================

alter table public.bikes
  add column if not exists owned_start_date text not null default '',
  add column if not exists owned_end_date text not null default '';
