-- ============================================================================
-- MotoLog: バイク燃費・写真付きメンテナンス管理 PWA
-- Supabase PostgreSQL スキーマ / RLS / Storage / Realtime 設定 SQL
-- ----------------------------------------------------------------------------
-- 使い方:
--   Supabase ダッシュボードの「SQL Editor」にこのファイル全体を貼り付けて
--   「Run」を実行してください（再実行しても安全な冪等構成です）。
-- ============================================================================

-- UUID生成用拡張（通常はデフォルトで有効）
create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. updated_at 自動更新トリガー関数
-- ----------------------------------------------------------------------------
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. テーブル定義
-- ----------------------------------------------------------------------------

-- 2-1. ユーザー設定テーブル（多通貨為替レート・生活拠点通貨・サマリー設定を端末間で同期）
create table if not exists public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  ntd_to_jpy_rate numeric(10, 4) not null default 4.7000
    check (ntd_to_jpy_rate > 0),
  exchange_rates jsonb not null default '{"NTD":4.7,"USD":152,"EUR":165,"KRW":0.11,"THB":4.5}'::jsonb
    check (jsonb_typeof(exchange_rates) = 'object'),
  home_currencies jsonb not null default '["JPY"]'::jsonb
    check (jsonb_typeof(home_currencies) = 'array'),
  rate_updated_at timestamptz,
  rate_source text not null default 'manual'
    check (rate_source in ('manual', 'api')),
  summary_currency text not null default 'JPY'
    check (summary_currency in ('JPY', 'NTD', 'USD', 'EUR', 'KRW', 'THB')),
  owned_vehicle_group_order text not null default 'bike_first'
    check (owned_vehicle_group_order in ('bike_first', 'car_first')),
  rental_vehicle_group_order text not null default 'bike_first'
    check (rental_vehicle_group_order in ('bike_first', 'car_first')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 既存の user_settings テーブルがある場合でも安全に多通貨対応カラム・制約を更新
alter table public.user_settings
  add column if not exists exchange_rates jsonb not null default '{"NTD":4.7,"USD":152,"EUR":165,"KRW":0.11,"THB":4.5}'::jsonb check (jsonb_typeof(exchange_rates) = 'object'),
  add column if not exists home_currencies jsonb not null default '["JPY"]'::jsonb check (jsonb_typeof(home_currencies) = 'array'),
  add column if not exists owned_vehicle_group_order text not null default 'bike_first' check (owned_vehicle_group_order in ('bike_first', 'car_first')),
  add column if not exists rental_vehicle_group_order text not null default 'bike_first' check (rental_vehicle_group_order in ('bike_first', 'car_first'));

do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.user_settings'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%summary_currency%'
  loop
    execute format('alter table public.user_settings drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.user_settings
  add constraint user_settings_summary_currency_check
  check (summary_currency in ('JPY', 'NTD', 'USD', 'EUR', 'KRW', 'THB'));

-- 2-2. 車両テーブル
create table if not exists public.bikes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  displacement_cc integer check (displacement_cc is null or displacement_cc >= 0),
  initial_odometer numeric(10, 1) not null default 0 check (initial_odometer >= 0),
  currency text not null default 'JPY' check (currency in ('JPY', 'NTD', 'USD', 'EUR', 'KRW', 'THB')),
  memo text not null default '',
  photo_url text not null default '',
  photo_pos_x integer not null default 50 check (photo_pos_x >= 0 and photo_pos_x <= 100),
  photo_pos_y integer not null default 50 check (photo_pos_y >= 0 and photo_pos_y <= 100),
  photo_scale numeric(4, 2) not null default 1.00 check (photo_scale >= 1.00 and photo_scale <= 2.50),
  oil_change_interval_km integer not null default 3000 check (oil_change_interval_km > 0),
  default_fuel_type text not null default '',
  cooling_type text not null default '' check (cooling_type in ('', 'liquid', 'air')),
  bike_category text not null default '',
  front_tire_pressure text not null default '',
  rear_tire_pressure text not null default '',
  oil_capacity text not null default '',
  oil_viscosity text not null default '',
  oil_filter_code text not null default '',
  wiper_size text not null default '',
  tires_info jsonb not null default '{}'::jsonb check (jsonb_typeof(tires_info) = 'object'),
  custom_trackers jsonb not null default '[]'::jsonb check (jsonb_typeof(custom_trackers) = 'array'),
  deadlines jsonb not null default '[]'::jsonb check (jsonb_typeof(deadlines) = 'array'),
  manufacturer text not null default '',
  model_year_code text not null default '',
  theme_color text not null default 'orange',
  theme_preset text,
  theme_primary text default '#1e293b',
  theme_accent text default '#3b82f6',
  theme_finish text default 'gloss' check (
    theme_finish is null
    or theme_finish in ('pearl', 'metallic', 'gloss', 'matte', 'twotone', 'mirror')
  ),
  vehicle_type text not null default 'bike' check (vehicle_type in ('bike', 'car')),
  ownership_type text not null default 'owned' check (ownership_type in ('owned', 'rental', 'wishlist')),
  license_plate text not null default '',
  show_license_plate boolean not null default true,
  owned_start_date text not null default '',
  owned_end_date text not null default '',
  sort_order integer not null default 0,
  rental_info jsonb not null default '{}'::jsonb check (jsonb_typeof(rental_info) = 'object'),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

-- 既存の bikes テーブルがある場合でも安全にカラム追加
alter table public.bikes
  add column if not exists photo_url text not null default '',
  add column if not exists photo_pos_x integer not null default 50 check (photo_pos_x >= 0 and photo_pos_x <= 100),
  add column if not exists photo_pos_y integer not null default 50 check (photo_pos_y >= 0 and photo_pos_y <= 100),
  add column if not exists photo_scale numeric(4, 2) not null default 1.00 check (photo_scale >= 1.00 and photo_scale <= 2.50),
  add column if not exists oil_change_interval_km integer not null default 3000 check (oil_change_interval_km > 0),
  add column if not exists default_fuel_type text not null default '',
  add column if not exists cooling_type text not null default '' check (cooling_type in ('', 'liquid', 'air')),
  add column if not exists bike_category text not null default '',
  add column if not exists front_tire_pressure text not null default '',
  add column if not exists rear_tire_pressure text not null default '',
  add column if not exists oil_capacity text not null default '',
  add column if not exists oil_viscosity text not null default '',
  add column if not exists oil_filter_code text not null default '',
  add column if not exists wiper_size text not null default '',
  add column if not exists tires_info jsonb not null default '{}'::jsonb check (jsonb_typeof(tires_info) = 'object'),
  add column if not exists custom_trackers jsonb not null default '[]'::jsonb check (jsonb_typeof(custom_trackers) = 'array'),
  add column if not exists deadlines jsonb not null default '[]'::jsonb check (jsonb_typeof(deadlines) = 'array'),
  add column if not exists manufacturer text not null default '',
  add column if not exists model_year_code text not null default '',
  add column if not exists theme_color text not null default 'orange',
  add column if not exists theme_preset text,
  add column if not exists theme_primary text default '#1e293b',
  add column if not exists theme_accent text default '#3b82f6',
  add column if not exists theme_finish text default 'gloss',
  add column if not exists vehicle_type text not null default 'bike' check (vehicle_type in ('bike', 'car')),
  add column if not exists ownership_type text not null default 'owned' check (ownership_type in ('owned', 'rental', 'wishlist')),
  add column if not exists license_plate text not null default '',
  add column if not exists show_license_plate boolean not null default true,
  add column if not exists owned_start_date text not null default '',
  add column if not exists owned_end_date text not null default '',
  add column if not exists sort_order integer not null default 0,
  add column if not exists rental_info jsonb not null default '{}'::jsonb check (jsonb_typeof(rental_info) = 'object');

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

do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.bikes'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%ownership_type%'
  loop
    execute format('alter table public.bikes drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.bikes
  add constraint bikes_ownership_type_check
  check (ownership_type in ('owned', 'rental', 'wishlist'));

do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.bikes'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%currency%'
  loop
    execute format('alter table public.bikes drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.bikes
  add constraint bikes_currency_check
  check (currency in ('JPY', 'NTD', 'USD', 'EUR', 'KRW', 'THB'));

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

create index if not exists idx_bikes_user_created
  on public.bikes (user_id, created_at asc);

-- 2-3. 給油・燃費記録テーブル
create table if not exists public.fuel_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  bike_id uuid not null references public.bikes(id) on delete cascade,
  recorded_at timestamptz not null default timezone('utc', now()),
  odometer numeric(10, 1) check (odometer is null or odometer >= 0),
  liters numeric(8, 3) not null default 0 check (liters >= 0),
  amount numeric(12, 2) not null default 0 check (amount >= 0),
  is_full_tank boolean not null default true,
  fuel_type text not null default '',
  memo text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

alter table public.fuel_logs
  add column if not exists fuel_type text not null default '',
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

do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.fuel_logs'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%liters%'
  loop
    execute format('alter table public.fuel_logs drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.fuel_logs
  add constraint fuel_logs_liters_check
  check (liters >= 0);

create index if not exists idx_fuel_logs_user_bike_odo
  on public.fuel_logs (user_id, bike_id, odometer asc, recorded_at asc);

-- 2-4. メンテナンス・修理記録テーブル
create table if not exists public.maintenance_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  bike_id uuid not null references public.bikes(id) on delete cascade,
  recorded_at timestamptz not null default timezone('utc', now()),
  category text not null default 'other'
    check (category in ('oil', 'tire', 'brake', 'chain_drive', 'repair', 'wash_condition', 'custom', 'other')),
  odometer numeric(10, 1) not null check (odometer >= 0),
  details text not null default '',
  amount numeric(12, 2) not null default 0 check (amount >= 0),
  oil_filter_changed boolean not null default false,
  synced_trackers jsonb not null default '{}'::jsonb
    check (jsonb_typeof(synced_trackers) = 'object'),
  photo_paths jsonb not null default '[]'::jsonb
    check (jsonb_typeof(photo_paths) = 'array'),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

alter table public.maintenance_logs
  add column if not exists oil_filter_changed boolean not null default false,
  add column if not exists synced_trackers jsonb not null default '{}'::jsonb
    check (jsonb_typeof(synced_trackers) = 'object');

do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.maintenance_logs'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%category%'
  loop
    execute format('alter table public.maintenance_logs drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.maintenance_logs
  add constraint maintenance_logs_category_check
  check (category in ('oil', 'tire', 'brake', 'chain_drive', 'repair', 'wash_condition', 'custom', 'other'));

create index if not exists idx_maintenance_logs_user_bike_date
  on public.maintenance_logs (user_id, bike_id, recorded_at desc);

-- 2-5. 旅・ツーリングログテーブル
create table if not exists public.trip_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  bike_id uuid not null references public.bikes(id) on delete cascade,
  title text not null check (char_length(trim(title)) > 0),
  start_date date not null,
  end_date date not null,
  start_odo numeric(10, 1) check (start_odo is null or start_odo >= 0),
  end_odo numeric(10, 1) check (end_odo is null or end_odo >= 0),
  route_url text not null default '',
  toll_cost numeric(12, 2) not null default 0 check (toll_cost >= 0),
  parking_cost numeric(12, 2) not null default 0 check (parking_cost >= 0),
  memo text not null default '',
  spots jsonb not null default '[]'::jsonb
    check (jsonb_typeof(spots) = 'array'),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_trip_logs_user_date
  on public.trip_logs (user_id, start_date desc, created_at desc);

create index if not exists idx_trip_logs_user_bike
  on public.trip_logs (user_id, bike_id, start_date desc);

-- 2-6. 車両共有メンバーテーブル & 招待コードテーブル
create table if not exists public.bike_members (
  id uuid primary key default gen_random_uuid(),
  bike_id uuid not null references public.bikes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'editor' check (role in ('editor')),
  member_email text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  unique (bike_id, user_id)
);

create index if not exists idx_bike_members_bike
  on public.bike_members (bike_id);

create index if not exists idx_bike_members_user
  on public.bike_members (user_id);

create table if not exists public.bike_invites (
  id uuid primary key default gen_random_uuid(),
  bike_id uuid not null unique references public.bikes(id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code text not null unique check (char_length(code) = 6),
  expires_at timestamptz not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_bike_invites_code
  on public.bike_invites (code);

-- 2-7. ユーザープロフィールテーブル（ニックネーム・プロフィール写真・表示位置）
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null default '',
  avatar_url text not null default '',
  avatar_pos_x integer not null default 50,
  avatar_pos_y integer not null default 50,
  avatar_scale numeric(4, 2) not null default 1.00,
  email text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

alter table public.profiles
  add column if not exists avatar_pos_x integer not null default 50,
  add column if not exists avatar_pos_y integer not null default 50,
  add column if not exists avatar_scale numeric(4, 2) not null default 1.00;

-- 2-8. 旅・ツーリング共有メンバー & 招待コードテーブル
create table if not exists public.trip_members (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trip_logs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'editor' check (role in ('editor')),
  status text not null default 'accepted' check (status in ('pending', 'accepted')),
  invited_by uuid references auth.users(id) on delete set null,
  member_email text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  unique (trip_id, user_id)
);

alter table public.trip_members
  add column if not exists status text not null default 'accepted' check (status in ('pending', 'accepted')),
  add column if not exists invited_by uuid references auth.users(id) on delete set null;

create index if not exists idx_trip_members_trip
  on public.trip_members (trip_id);

create index if not exists idx_trip_members_user
  on public.trip_members (user_id);

create index if not exists idx_trip_members_user_status
  on public.trip_members (user_id, status);

create table if not exists public.trip_invites (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null unique references public.trip_logs(id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code text not null unique check (char_length(code) = 6),
  expires_at timestamptz not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_trip_invites_code
  on public.trip_invites (code);

-- ----------------------------------------------------------------------------
-- 3. updated_at トリガー登録
-- ----------------------------------------------------------------------------
drop trigger if exists trg_user_settings_updated_at on public.user_settings;
create trigger trg_user_settings_updated_at
  before update on public.user_settings
  for each row execute function public.handle_updated_at();

drop trigger if exists trg_bikes_updated_at on public.bikes;
create trigger trg_bikes_updated_at
  before update on public.bikes
  for each row execute function public.handle_updated_at();

drop trigger if exists trg_fuel_logs_updated_at on public.fuel_logs;
create trigger trg_fuel_logs_updated_at
  before update on public.fuel_logs
  for each row execute function public.handle_updated_at();

drop trigger if exists trg_maintenance_logs_updated_at on public.maintenance_logs;
create trigger trg_maintenance_logs_updated_at
  before update on public.maintenance_logs
  for each row execute function public.handle_updated_at();

drop trigger if exists trg_trip_logs_updated_at on public.trip_logs;
create trigger trg_trip_logs_updated_at
  before update on public.trip_logs
  for each row execute function public.handle_updated_at();

drop trigger if exists trg_bike_invites_updated_at on public.bike_invites;
create trigger trg_bike_invites_updated_at
  before update on public.bike_invites
  for each row execute function public.handle_updated_at();

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.handle_updated_at();

drop trigger if exists trg_trip_invites_updated_at on public.trip_invites;
create trigger trg_trip_invites_updated_at
  before update on public.trip_invites
  for each row execute function public.handle_updated_at();

-- 共有アクセス判定ヘルパー & オーナー改ざん防止 & 招待コードRPC
create or replace function public.is_bike_owner(p_bike_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.bikes b
    where b.id = p_bike_id and b.user_id = auth.uid()
  );
$$;

create or replace function public.is_bike_member(p_bike_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.bike_members m
    where m.bike_id = p_bike_id and m.user_id = auth.uid()
  );
$$;

create or replace function public.can_access_bike(p_bike_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_bike_owner(p_bike_id) or public.is_bike_member(p_bike_id);
$$;

create or replace function public.can_access_bike_text(p_bike_id_text text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_bike_id uuid;
begin
  if p_bike_id_text is null or p_bike_id_text = '' then
    return false;
  end if;
  begin
    v_bike_id := p_bike_id_text::uuid;
  exception when others then
    return false;
  end;
  return public.can_access_bike(v_bike_id);
end;
$$;

create or replace function public.prevent_bike_owner_change()
returns trigger
language plpgsql
as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception '車両のオーナー（user_id）は変更できません';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_bikes_prevent_owner_change on public.bikes;
create trigger trg_bikes_prevent_owner_change
  before update on public.bikes
  for each row execute function public.prevent_bike_owner_change();

create or replace function public.create_bike_invite(
  p_bike_id uuid,
  p_expires_hours integer default 168
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
  v_expires timestamptz;
  v_hours integer := greatest(1, least(coalesce(p_expires_hours, 168), 720));
  v_try integer := 0;
begin
  if v_uid is null then
    raise exception 'ログインが必要です';
  end if;
  if not public.is_bike_owner(p_bike_id) then
    raise exception '招待コードの発行は車両のオーナーのみ行えます';
  end if;

  v_expires := timezone('utc', now()) + make_interval(hours => v_hours);

  loop
    v_try := v_try + 1;
    v_bytes := gen_random_bytes(6);
    v_code := '';
    for i in 0..5 loop
      v_code := v_code || substr(v_chars, (get_byte(v_bytes, i) % length(v_chars)) + 1, 1);
    end loop;
    exit when not exists (
      select 1 from public.bike_invites bi where bi.code = v_code and bi.bike_id <> p_bike_id
    ) or v_try >= 20;
  end loop;

  insert into public.bike_invites (bike_id, created_by, code, expires_at)
  values (p_bike_id, v_uid, v_code, v_expires)
  on conflict (bike_id) do update set
    created_by = excluded.created_by,
    code = excluded.code,
    expires_at = excluded.expires_at,
    updated_at = timezone('utc', now());

  return jsonb_build_object(
    'bike_id', p_bike_id,
    'code', v_code,
    'expires_at', v_expires
  );
end;
$$;

create or replace function public.join_bike_by_invite_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_norm text;
  v_invite record;
  v_bike record;
begin
  if v_uid is null then
    raise exception 'ログインが必要です';
  end if;

  v_norm := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if char_length(v_norm) <> 6 then
    raise exception '6桁の招待コードを入力してください';
  end if;

  select * into v_invite from public.bike_invites where code = v_norm limit 1;
  if not found then
    raise exception '招待コードが見つかりません。コードを確認してください';
  end if;
  if v_invite.expires_at < timezone('utc', now()) then
    raise exception 'この招待コードは有効期限が切れています。オーナーに再発行を依頼してください';
  end if;

  select id, user_id, name into v_bike from public.bikes where id = v_invite.bike_id;
  if not found then
    raise exception '対象の車両が見つかりません';
  end if;
  if v_bike.user_id = v_uid then
    return jsonb_build_object('status', 'already_owner', 'bike_id', v_bike.id, 'bike_name', v_bike.name);
  end if;
  if exists (select 1 from public.bike_members m where m.bike_id = v_bike.id and m.user_id = v_uid) then
    return jsonb_build_object('status', 'already_member', 'bike_id', v_bike.id, 'bike_name', v_bike.name);
  end if;

  insert into public.bike_members (bike_id, user_id, role, member_email)
  values (v_bike.id, v_uid, 'editor', v_email);

  return jsonb_build_object('status', 'joined', 'bike_id', v_bike.id, 'bike_name', v_bike.name);
end;
$$;

-- 旅共有アクセス判定ヘルパー & 作成者改ざん防止 & 旅招待RPC
create or replace function public.is_trip_owner(p_trip_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trip_logs t where t.id = p_trip_id and t.user_id = auth.uid());
$$;

create or replace function public.is_trip_member(p_trip_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trip_members tm
    where tm.trip_id = p_trip_id
      and tm.user_id = auth.uid()
      and coalesce(tm.status, 'accepted') = 'accepted'
  );
$$;

create or replace function public.has_pending_trip_invite(p_trip_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trip_members tm
    where tm.trip_id = p_trip_id
      and tm.user_id = auth.uid()
      and tm.status = 'pending'
  );
$$;

create or replace function public.can_access_trip(p_trip_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select
    public.is_trip_owner(p_trip_id)
    or public.is_trip_member(p_trip_id);
$$;

create or replace function public.can_access_trip_text(p_trip_id_text text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_trip_id uuid;
begin
  if p_trip_id_text is null or p_trip_id_text = '' then return false; end if;
  begin
    v_trip_id := p_trip_id_text::uuid;
  exception when others then
    return false;
  end;
  return public.can_access_trip(v_trip_id);
end;
$$;

create or replace function public.can_view_bike_for_trip(p_bike_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trip_logs t
    join public.trip_members tm on tm.trip_id = t.id
    where t.bike_id = p_bike_id
      and tm.user_id = auth.uid()
      and coalesce(tm.status, 'accepted') in ('accepted', 'pending')
  );
$$;

create or replace function public.can_view_bike_for_trip_text(p_bike_id_text text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_bike_id uuid;
begin
  if p_bike_id_text is null or p_bike_id_text = '' then return false; end if;
  begin
    v_bike_id := p_bike_id_text::uuid;
  exception when others then
    return false;
  end;
  return public.can_view_bike_for_trip(v_bike_id);
end;
$$;

create or replace function public.prevent_trip_owner_change()
returns trigger language plpgsql as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception '旅の作成者（user_id）は変更できません';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_trip_logs_prevent_owner_change on public.trip_logs;
create trigger trg_trip_logs_prevent_owner_change
  before update on public.trip_logs
  for each row execute function public.prevent_trip_owner_change();

create or replace function public.create_trip_invite(p_trip_id uuid, p_expires_hours integer default 168)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := auth.uid();
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
  v_expires timestamptz;
  v_hours integer := greatest(1, least(coalesce(p_expires_hours, 168), 720));
  v_try integer := 0;
begin
  if v_uid is null then raise exception 'ログインが必要です'; end if;
  if not public.is_trip_owner(p_trip_id) then raise exception '旅の招待コード発行は作成者のみ行えます'; end if;

  v_expires := timezone('utc', now()) + make_interval(hours => v_hours);
  loop
    v_try := v_try + 1;
    v_bytes := gen_random_bytes(6);
    v_code := '';
    for i in 0..5 loop
      v_code := v_code || substr(v_chars, (get_byte(v_bytes, i) % length(v_chars)) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.trip_invites ti where ti.code = v_code and ti.trip_id <> p_trip_id) or v_try >= 20;
  end loop;

  insert into public.trip_invites (trip_id, created_by, code, expires_at)
  values (p_trip_id, v_uid, v_code, v_expires)
  on conflict (trip_id) do update set
    created_by = excluded.created_by,
    code = excluded.code,
    expires_at = excluded.expires_at,
    updated_at = timezone('utc', now());

  return jsonb_build_object('trip_id', p_trip_id, 'code', v_code, 'expires_at', v_expires);
end;
$$;

create or replace function public.join_trip_by_invite_code(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_norm text;
  v_invite record;
  v_trip record;
begin
  if v_uid is null then raise exception 'ログインが必要です'; end if;
  v_norm := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if char_length(v_norm) <> 6 then raise exception '6桁の招待コードを入力してください'; end if;

  select * into v_invite from public.trip_invites where code = v_norm limit 1;
  if not found then raise exception '旅の招待コードが見つかりません。コードを確認してください'; end if;
  if v_invite.expires_at < timezone('utc', now()) then raise exception 'この招待コードは有効期限が切れています。作成者に再発行を依頼してください'; end if;

  select id, user_id, title into v_trip from public.trip_logs where id = v_invite.trip_id;
  if not found then raise exception '対象の旅ログが見つかりません'; end if;
  if v_trip.user_id = v_uid then
    return jsonb_build_object('status', 'already_owner', 'trip_id', v_trip.id, 'trip_title', v_trip.title);
  end if;
  if exists (select 1 from public.trip_members tm where tm.trip_id = v_trip.id and tm.user_id = v_uid and coalesce(tm.status, 'accepted') = 'accepted') then
    return jsonb_build_object('status', 'already_member', 'trip_id', v_trip.id, 'trip_title', v_trip.title);
  end if;

  insert into public.trip_members (trip_id, user_id, role, status, invited_by, member_email)
  values (v_trip.id, v_uid, 'editor', 'accepted', v_trip.user_id, v_email)
  on conflict (trip_id, user_id) do update set
    status = 'accepted',
    member_email = case when public.trip_members.member_email = '' then excluded.member_email else public.trip_members.member_email end;

  insert into public.profiles (id, email)
  values (v_uid, v_email)
  on conflict (id) do update set
    email = case when public.profiles.email = '' then excluded.email else public.profiles.email end;

  return jsonb_build_object('status', 'joined', 'trip_id', v_trip.id, 'trip_title', v_trip.title);
end;
$$;

create or replace function public.invite_user_to_trip(p_trip_id uuid, p_target_user_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_trip record;
  v_is_shared_coowner boolean := false;
  v_existing record;
  v_target_email text := '';
  v_row public.trip_members%rowtype;
begin
  if v_uid is null then raise exception 'ログインが必要です'; end if;
  if p_target_user_id is null or p_target_user_id = v_uid then raise exception '自分以外のユーザーを指定してください'; end if;
  select id, user_id, bike_id, title into v_trip from public.trip_logs where id = p_trip_id;
  if not found then raise exception '対象の旅ログが見つかりません'; end if;
  if v_trip.user_id <> v_uid then raise exception 'メンバーの直接招待は旅の作成者のみ行えます'; end if;

  select (
    exists (select 1 from public.bikes b where b.id = v_trip.bike_id and b.user_id = p_target_user_id)
    or exists (select 1 from public.bike_members bm where bm.bike_id = v_trip.bike_id and bm.user_id = p_target_user_id)
  ) into v_is_shared_coowner;
  if not v_is_shared_coowner then raise exception 'この車両を共有しているユーザーのみコードなしで直接招待できます'; end if;

  select * into v_existing from public.trip_members tm where tm.trip_id = p_trip_id and tm.user_id = p_target_user_id limit 1;
  if found then
    if coalesce(v_existing.status, 'accepted') = 'accepted' then
      return jsonb_build_object('status', 'already_member', 'member', to_jsonb(v_existing));
    else
      return jsonb_build_object('status', 'already_invited', 'member', to_jsonb(v_existing));
    end if;
  end if;

  select coalesce(
    (select p.email from public.profiles p where p.id = p_target_user_id and p.email <> '' limit 1),
    (select bm.member_email from public.bike_members bm where bm.bike_id = v_trip.bike_id and bm.user_id = p_target_user_id and bm.member_email <> '' limit 1),
    ''
  ) into v_target_email;

  insert into public.trip_members (trip_id, user_id, role, status, invited_by, member_email)
  values (p_trip_id, p_target_user_id, 'editor', 'pending', v_uid, v_target_email)
  returning * into v_row;

  return jsonb_build_object('status', 'invited', 'member', to_jsonb(v_row));
end;
$$;

create or replace function public.respond_trip_invitation(p_trip_id uuid, p_accept boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_row public.trip_members%rowtype;
  v_trip_title text := '';
begin
  if v_uid is null then raise exception 'ログインが必要です'; end if;
  select * into v_row from public.trip_members tm where tm.trip_id = p_trip_id and tm.user_id = v_uid limit 1;
  if not found then raise exception '対象の招待が見つかりません（すでに取り消された可能性があります）'; end if;
  select coalesce(title, '') into v_trip_title from public.trip_logs where id = p_trip_id;

  if p_accept then
    update public.trip_members
    set status = 'accepted',
        member_email = case when member_email = '' then v_email else member_email end
    where id = v_row.id
    returning * into v_row;

    insert into public.profiles (id, email)
    values (v_uid, v_email)
    on conflict (id) do update set
      email = case when public.profiles.email = '' then excluded.email else public.profiles.email end;

    return jsonb_build_object('status', 'accepted', 'trip_id', p_trip_id, 'trip_title', v_trip_title, 'member', to_jsonb(v_row));
  else
    delete from public.trip_members where id = v_row.id;
    return jsonb_build_object('status', 'declined', 'trip_id', p_trip_id, 'trip_title', v_trip_title);
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. テーブル権限（GRANT）と RLS (Row Level Security) 有効化 & ポリシー
--    ログインしたユーザー本人のデータのみ読み書き可能
-- ----------------------------------------------------------------------------
grant usage on schema public to authenticated;

revoke all on table
  public.user_settings,
  public.bikes,
  public.fuel_logs,
  public.maintenance_logs,
  public.trip_logs,
  public.bike_members,
  public.bike_invites,
  public.profiles,
  public.trip_members,
  public.trip_invites
from anon;

grant select, insert, update, delete on table
  public.user_settings,
  public.bikes,
  public.fuel_logs,
  public.maintenance_logs,
  public.trip_logs,
  public.bike_members,
  public.bike_invites,
  public.profiles,
  public.trip_members,
  public.trip_invites
to authenticated;

grant execute on function public.is_bike_owner(uuid) to authenticated;
grant execute on function public.is_bike_member(uuid) to authenticated;
grant execute on function public.can_access_bike(uuid) to authenticated;
grant execute on function public.can_access_bike_text(text) to authenticated;
grant execute on function public.create_bike_invite(uuid, integer) to authenticated;
grant execute on function public.join_bike_by_invite_code(text) to authenticated;
grant execute on function public.is_trip_owner(uuid) to authenticated;
grant execute on function public.is_trip_member(uuid) to authenticated;
grant execute on function public.has_pending_trip_invite(uuid) to authenticated;
grant execute on function public.can_access_trip(uuid) to authenticated;
grant execute on function public.can_access_trip_text(text) to authenticated;
grant execute on function public.can_view_bike_for_trip(uuid) to authenticated;
grant execute on function public.can_view_bike_for_trip_text(text) to authenticated;
grant execute on function public.create_trip_invite(uuid, integer) to authenticated;
grant execute on function public.join_trip_by_invite_code(text) to authenticated;
grant execute on function public.invite_user_to_trip(uuid, uuid) to authenticated;
grant execute on function public.respond_trip_invitation(uuid, boolean) to authenticated;

alter table public.user_settings enable row level security;
alter table public.bikes enable row level security;
alter table public.fuel_logs enable row level security;
alter table public.maintenance_logs enable row level security;
alter table public.trip_logs enable row level security;
alter table public.bike_members enable row level security;
alter table public.bike_invites enable row level security;
alter table public.profiles enable row level security;
alter table public.trip_members enable row level security;
alter table public.trip_invites enable row level security;

-- user_settings ポリシー
drop policy if exists "user_settings_select_own" on public.user_settings;
create policy "user_settings_select_own"
  on public.user_settings for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "user_settings_insert_own" on public.user_settings;
create policy "user_settings_insert_own"
  on public.user_settings for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "user_settings_update_own" on public.user_settings;
create policy "user_settings_update_own"
  on public.user_settings for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_settings_delete_own" on public.user_settings;
create policy "user_settings_delete_own"
  on public.user_settings for delete
  to authenticated
  using (auth.uid() = user_id);

-- profiles ポリシー
drop policy if exists "profiles_select_authenticated" on public.profiles;
create policy "profiles_select_authenticated" on public.profiles for select to authenticated using (true);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles for insert to authenticated with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own" on public.profiles for delete to authenticated using (auth.uid() = id);

-- trip_members / trip_invites ポリシー
drop policy if exists "trip_members_select_accessible" on public.trip_members;
create policy "trip_members_select_accessible" on public.trip_members for select to authenticated using (public.can_access_trip(trip_id) or auth.uid() = user_id);

drop policy if exists "trip_members_delete_owner_or_self" on public.trip_members;
create policy "trip_members_delete_owner_or_self" on public.trip_members for delete to authenticated using (public.is_trip_owner(trip_id) or auth.uid() = user_id);

drop policy if exists "trip_invites_select_owner" on public.trip_invites;
create policy "trip_invites_select_owner" on public.trip_invites for select to authenticated using (public.is_trip_owner(trip_id));

drop policy if exists "trip_invites_delete_owner" on public.trip_invites;
create policy "trip_invites_delete_owner" on public.trip_invites for delete to authenticated using (public.is_trip_owner(trip_id));

-- bike_members / bike_invites ポリシー
drop policy if exists "bike_members_select_accessible" on public.bike_members;
create policy "bike_members_select_accessible"
  on public.bike_members for select
  to authenticated
  using (public.can_access_bike(bike_id));

drop policy if exists "bike_members_delete_owner_or_self" on public.bike_members;
create policy "bike_members_delete_owner_or_self"
  on public.bike_members for delete
  to authenticated
  using (public.is_bike_owner(bike_id) or auth.uid() = user_id);

drop policy if exists "bike_invites_select_owner" on public.bike_invites;
create policy "bike_invites_select_owner"
  on public.bike_invites for select
  to authenticated
  using (public.is_bike_owner(bike_id));

drop policy if exists "bike_invites_delete_owner" on public.bike_invites;
create policy "bike_invites_delete_owner"
  on public.bike_invites for delete
  to authenticated
  using (public.is_bike_owner(bike_id));

-- bikes ポリシー（オーナー＋共有メンバーが閲覧・更新、旅メンバーも閲覧可、登録・削除はオーナーのみ）
drop policy if exists "bikes_select_own" on public.bikes;
create policy "bikes_select_own"
  on public.bikes for select
  to authenticated
  using (
    auth.uid() = user_id
    or public.is_bike_member(id)
    or public.can_view_bike_for_trip(id)
  );

drop policy if exists "bikes_insert_own" on public.bikes;
create policy "bikes_insert_own"
  on public.bikes for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "bikes_update_own" on public.bikes;
create policy "bikes_update_own"
  on public.bikes for update
  to authenticated
  using (auth.uid() = user_id or public.is_bike_member(id))
  with check (auth.uid() = user_id or public.is_bike_member(id));

drop policy if exists "bikes_delete_own" on public.bikes;
create policy "bikes_delete_own"
  on public.bikes for delete
  to authenticated
  using (auth.uid() = user_id);

-- fuel_logs ポリシー（対象車両のオーナー＆共有メンバーが操作可能、旅メンバーも閲覧可）
drop policy if exists "fuel_logs_select_own" on public.fuel_logs;
create policy "fuel_logs_select_own"
  on public.fuel_logs for select
  to authenticated
  using (public.can_access_bike(bike_id) or public.can_view_bike_for_trip(bike_id));

drop policy if exists "fuel_logs_insert_own" on public.fuel_logs;
create policy "fuel_logs_insert_own"
  on public.fuel_logs for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and public.can_access_bike(bike_id)
  );

drop policy if exists "fuel_logs_update_own" on public.fuel_logs;
create policy "fuel_logs_update_own"
  on public.fuel_logs for update
  to authenticated
  using (public.can_access_bike(bike_id))
  with check (public.can_access_bike(bike_id));

drop policy if exists "fuel_logs_delete_own" on public.fuel_logs;
create policy "fuel_logs_delete_own"
  on public.fuel_logs for delete
  to authenticated
  using (public.can_access_bike(bike_id));

-- maintenance_logs ポリシー（対象車両のオーナー＆共有メンバーが操作可能）
drop policy if exists "maintenance_logs_select_own" on public.maintenance_logs;
create policy "maintenance_logs_select_own"
  on public.maintenance_logs for select
  to authenticated
  using (public.can_access_bike(bike_id));

drop policy if exists "maintenance_logs_insert_own" on public.maintenance_logs;
create policy "maintenance_logs_insert_own"
  on public.maintenance_logs for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and public.can_access_bike(bike_id)
  );

drop policy if exists "maintenance_logs_update_own" on public.maintenance_logs;
create policy "maintenance_logs_update_own"
  on public.maintenance_logs for update
  to authenticated
  using (public.can_access_bike(bike_id))
  with check (public.can_access_bike(bike_id));

drop policy if exists "maintenance_logs_delete_own" on public.maintenance_logs;
create policy "maintenance_logs_delete_own"
  on public.maintenance_logs for delete
  to authenticated
  using (public.can_access_bike(bike_id));

-- trip_logs ポリシー（作成者・承諾済み旅メンバーが閲覧＆共同編集可、招待中ユーザーは通知表示用に閲覧のみ、削除は作成者のみ）
drop policy if exists "trip_logs_select_own" on public.trip_logs;
create policy "trip_logs_select_own"
  on public.trip_logs for select
  to authenticated
  using (
    auth.uid() = user_id
    or public.is_trip_member(id)
    or public.has_pending_trip_invite(id)
  );

drop policy if exists "trip_logs_insert_own" on public.trip_logs;
create policy "trip_logs_insert_own"
  on public.trip_logs for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and public.can_access_bike(bike_id)
  );

drop policy if exists "trip_logs_update_own" on public.trip_logs;
create policy "trip_logs_update_own"
  on public.trip_logs for update
  to authenticated
  using (auth.uid() = user_id or public.is_trip_member(id))
  with check (auth.uid() = user_id or public.is_trip_member(id));

drop policy if exists "trip_logs_delete_own" on public.trip_logs;
create policy "trip_logs_delete_own"
  on public.trip_logs for delete
  to authenticated
  using (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 5. Supabase Storage（プライベートバケット + ユーザー別 RLS）
--    写真パス形式: {user_id}/{bike_id}/{log_id}/{filename}.jpg
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'maintenance-photos',
  'maintenance-photos',
  false,
  5242880, -- 最大 5MB（クライアント側で長辺1200px・JPEG 0.8に圧縮済み）
  array['image/jpeg', 'image/webp', 'image/png']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "maintenance_photos_select_own" on storage.objects;
create policy "maintenance_photos_select_own"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'maintenance-photos'
    and (
      (storage.foldername(name))[1] = 'avatars'
      or (storage.foldername(name))[1] = auth.uid()::text
      or public.can_access_bike_text((storage.foldername(name))[2])
      or public.can_view_bike_for_trip_text((storage.foldername(name))[2])
      or (
        (storage.foldername(name))[3] = 'trips'
        and public.can_access_trip_text((storage.foldername(name))[4])
      )
    )
  );

drop policy if exists "maintenance_photos_insert_own" on storage.objects;
create policy "maintenance_photos_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'maintenance-photos'
    and (
      ((storage.foldername(name))[1] = 'avatars' and (storage.foldername(name))[2] = auth.uid()::text)
      or (storage.foldername(name))[1] = auth.uid()::text
      or public.can_access_bike_text((storage.foldername(name))[2])
      or (
        (storage.foldername(name))[3] = 'trips'
        and public.can_access_trip_text((storage.foldername(name))[4])
      )
    )
  );

drop policy if exists "maintenance_photos_update_own" on storage.objects;
create policy "maintenance_photos_update_own"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'maintenance-photos'
    and (
      ((storage.foldername(name))[1] = 'avatars' and (storage.foldername(name))[2] = auth.uid()::text)
      or (storage.foldername(name))[1] = auth.uid()::text
      or public.can_access_bike_text((storage.foldername(name))[2])
      or (
        (storage.foldername(name))[3] = 'trips'
        and public.can_access_trip_text((storage.foldername(name))[4])
      )
    )
  )
  with check (
    bucket_id = 'maintenance-photos'
    and (
      ((storage.foldername(name))[1] = 'avatars' and (storage.foldername(name))[2] = auth.uid()::text)
      or (storage.foldername(name))[1] = auth.uid()::text
      or public.can_access_bike_text((storage.foldername(name))[2])
      or (
        (storage.foldername(name))[3] = 'trips'
        and public.can_access_trip_text((storage.foldername(name))[4])
      )
    )
  );

drop policy if exists "maintenance_photos_delete_own" on storage.objects;
create policy "maintenance_photos_delete_own"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'maintenance-photos'
    and (
      ((storage.foldername(name))[1] = 'avatars' and (storage.foldername(name))[2] = auth.uid()::text)
      or (storage.foldername(name))[1] = auth.uid()::text
      or public.can_access_bike_text((storage.foldername(name))[2])
      or (
        (storage.foldername(name))[3] = 'trips'
        and public.can_access_trip_text((storage.foldername(name))[4])
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 6. Supabase Realtime 設定
--    DELETEイベントでも削除レコードの識別子が確実に届くよう REPLICA IDENTITY FULL を設定
-- ----------------------------------------------------------------------------
alter table public.user_settings replica identity full;
alter table public.bikes replica identity full;
alter table public.fuel_logs replica identity full;
alter table public.maintenance_logs replica identity full;
alter table public.trip_logs replica identity full;
alter table public.bike_members replica identity full;
alter table public.profiles replica identity full;
alter table public.trip_members replica identity full;

do $$
declare
  tbl text;
  tables text[] := array['user_settings', 'bikes', 'fuel_logs', 'maintenance_logs', 'trip_logs', 'bike_members', 'profiles', 'trip_members'];
begin
  foreach tbl in array tables loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end;
$$;
