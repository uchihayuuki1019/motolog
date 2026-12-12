-- ============================================================================
-- MotoLog マイグレーション SQL（既存データを消さずに安全に追加）
-- 車両ごとの高度な整備管理カラムを public.bikes に追加:
--   - 冷却方式 (cooling_type) / 車両タイプ (bike_category)
--   - クイック整備スペック (front_tire_pressure, rear_tire_pressure, oil_capacity)
--   - 前後タイヤ管理 (tires_info jsonb)
--   - 自由追加消耗品トラッカー (custom_trackers jsonb)
--   - 保険・税金・点検の期限メモ (deadlines jsonb)
-- ============================================================================

alter table public.bikes
  add column if not exists cooling_type text not null default ''
    check (cooling_type in ('', 'liquid', 'air')),
  add column if not exists bike_category text not null default ''
    check (bike_category in ('', 'scooter', 'sport_naked', 'tourer_adv', 'cruiser', 'offroad_motard', 'cub_business', 'mini_other')),
  add column if not exists front_tire_pressure text not null default '',
  add column if not exists rear_tire_pressure text not null default '',
  add column if not exists oil_capacity text not null default '',
  add column if not exists tires_info jsonb not null default '{}'::jsonb
    check (jsonb_typeof(tires_info) = 'object'),
  add column if not exists custom_trackers jsonb not null default '[]'::jsonb
    check (jsonb_typeof(custom_trackers) = 'array'),
  add column if not exists deadlines jsonb not null default '[]'::jsonb
    check (jsonb_typeof(deadlines) = 'array');
