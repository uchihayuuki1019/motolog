-- ============================================================================
-- MotoLog マイグレーション SQL（既存データを消さずに安全に追加）
-- 1. bikes: 車向けクイック整備スペック（指定オイル粘度・エレメント型番・ワイパーサイズ）
-- 2. maintenance_logs: オイルエレメント（フィルター）同時交換フラグ
-- ============================================================================

alter table public.bikes
  add column if not exists oil_viscosity text not null default '',
  add column if not exists oil_filter_code text not null default '',
  add column if not exists wiper_size text not null default '';

alter table public.maintenance_logs
  add column if not exists oil_filter_changed boolean not null default false;
