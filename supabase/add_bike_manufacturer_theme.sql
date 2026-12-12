-- ============================================================================
-- MotoLog マイグレーション SQL（既存データを消さずに安全に追加）
-- bikes テーブルにメーカー (manufacturer) とテーマカラー (theme_color) を追加
-- ============================================================================

alter table public.bikes
  add column if not exists manufacturer text not null default '',
  add column if not exists theme_color text not null default 'orange';
