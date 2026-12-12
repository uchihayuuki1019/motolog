-- ============================================================================
-- MotoLog マイグレーション SQL（既存データを消さずに安全に追加）
-- bikes テーブルに年式/型式 (model_year_code) カラムを追加
-- ============================================================================

alter table public.bikes
  add column if not exists model_year_code text not null default '';
