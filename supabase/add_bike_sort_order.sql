-- ============================================================================
-- MotoLog: 車両並び順（sort_order）＆グループ表示順（バイク先頭 / 車先頭）追加 SQL
-- ----------------------------------------------------------------------------
-- 既存の車両・給油・メンテナンス・旅データを一切消さずに安全に追加できます。
-- Supabase ダッシュボードの「SQL Editor」で貼り付けて「Run」してください。
-- ============================================================================

-- 1. public.bikes に並び順カラム（sort_order）を追加（既存レコードは 0 で維持）
ALTER TABLE public.bikes
  ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;

-- 2. public.user_settings に「所有車両」「レンタル・代車」個別のグループ優先順を追加
ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS owned_vehicle_group_order TEXT NOT NULL DEFAULT 'bike_first'
    CHECK (owned_vehicle_group_order IN ('bike_first', 'car_first')),
  ADD COLUMN IF NOT EXISTS rental_vehicle_group_order TEXT NOT NULL DEFAULT 'bike_first'
    CHECK (rental_vehicle_group_order IN ('bike_first', 'car_first'));
