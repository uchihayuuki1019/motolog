-- ============================================================================
-- MotoLog マイグレーション SQL（既存データを消さずに安全に追加）
-- 1. bikes: 愛車写真の表示位置(X/Y)・拡大率、オイル交換目安(km)、デフォルト油種
-- 2. fuel_logs: 給油した油種
-- ============================================================================

alter table public.bikes
  add column if not exists photo_pos_x integer not null default 50
    check (photo_pos_x >= 0 and photo_pos_x <= 100),
  add column if not exists photo_pos_y integer not null default 50
    check (photo_pos_y >= 0 and photo_pos_y <= 100),
  add column if not exists photo_scale numeric(4, 2) not null default 1.00
    check (photo_scale >= 1.00 and photo_scale <= 2.50),
  add column if not exists oil_change_interval_km integer not null default 3000
    check (oil_change_interval_km > 0),
  add column if not exists default_fuel_type text not null default '';

alter table public.fuel_logs
  add column if not exists fuel_type text not null default '';
