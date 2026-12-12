-- ============================================================================
-- MotoLog マイグレーション SQL（既存データを消さずに安全に追加）
-- 1. bikes: 車/バイク種別 (vehicle_type)、所有/レンタル区分 (ownership_type)、
--           ナンバー (license_plate / show_license_plate)、レンタル情報 (rental_info)
-- 2. bike_category の CHECK 制約を車（自動車）カテゴリにも対応するよう更新
-- ============================================================================

alter table public.bikes
  add column if not exists vehicle_type text not null default 'bike'
    check (vehicle_type in ('bike', 'car')),
  add column if not exists ownership_type text not null default 'owned'
    check (ownership_type in ('owned', 'rental')),
  add column if not exists license_plate text not null default '',
  add column if not exists show_license_plate boolean not null default true,
  add column if not exists rental_info jsonb not null default '{}'::jsonb
    check (jsonb_typeof(rental_info) = 'object');

do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.bikes'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%bike_category%'
  loop
    execute format('alter table public.bikes drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.bikes
  add constraint bikes_bike_category_check
  check (bike_category in (
    '',
    'scooter', 'sport_naked', 'tourer_adv', 'cruiser', 'offroad_motard', 'cub_business', 'mini_other',
    'car_kei', 'car_sedan_hatch', 'car_suv', 'car_minivan', 'car_sport', 'car_hybrid_ev', 'car_commercial'
  ));
