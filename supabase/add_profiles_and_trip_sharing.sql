-- ============================================================================
-- MotoLog: ユーザープロフィール（profiles）＆ 旅・ツーリングログ共有（trip_members / trip_invites）SQL
-- ----------------------------------------------------------------------------
-- 既存の車両・給油・整備・旅・写真データを一切消さずに安全に適用できます。
-- ※ タイムラインのスポット情報は trip_logs.spots (JSONB) に保存されているため
--    DB カラム上のスポット名 NOT NULL 制約はありません（アプリ側で空欄・写真のみ投稿に対応済み）。
-- Supabase ダッシュボードの「SQL Editor」に貼り付けて「Run」してください（冪等構成）。
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. ユーザープロフィールテーブル（ニックネーム・プロフィール写真）
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null default '',
  avatar_url text not null default '',
  email text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 2. 旅・ツーリング共有メンバーテーブル & 旅招待コードテーブル
-- ----------------------------------------------------------------------------
create table if not exists public.trip_members (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trip_logs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'editor' check (role in ('editor')),
  member_email text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  unique (trip_id, user_id)
);

create index if not exists idx_trip_members_trip
  on public.trip_members (trip_id);

create index if not exists idx_trip_members_user
  on public.trip_members (user_id);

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

drop trigger if exists trg_trip_invites_updated_at on public.trip_invites;
create trigger trg_trip_invites_updated_at
  before update on public.trip_invites
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 3. 旅共有アクセス判定ヘルパー関数（RLS 無限再帰防止）& 作成者改ざん防止トリガー
-- ----------------------------------------------------------------------------
create or replace function public.is_trip_owner(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.trip_logs t
    where t.id = p_trip_id
      and t.user_id = auth.uid()
  );
$$;

create or replace function public.is_trip_member(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.trip_members tm
    where tm.trip_id = p_trip_id
      and tm.user_id = auth.uid()
  );
$$;

create or replace function public.can_access_trip(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_trip_owner(p_trip_id)
    or public.is_trip_member(p_trip_id)
    or exists (
      select 1
      from public.trip_logs t
      where t.id = p_trip_id
        and public.can_access_bike(t.bike_id)
    );
$$;

create or replace function public.can_access_trip_text(p_trip_id_text text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_trip_id uuid;
begin
  if p_trip_id_text is null or p_trip_id_text = '' then
    return false;
  end if;
  begin
    v_trip_id := p_trip_id_text::uuid;
  exception when others then
    return false;
  end;
  return public.can_access_trip(v_trip_id);
end;
$$;

create or replace function public.can_view_bike_for_trip(p_bike_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.trip_logs t
    join public.trip_members tm on tm.trip_id = t.id
    where t.bike_id = p_bike_id
      and tm.user_id = auth.uid()
  );
$$;

create or replace function public.can_view_bike_for_trip_text(p_bike_id_text text)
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
  return public.can_view_bike_for_trip(v_bike_id);
end;
$$;

-- 旅メンバーが trip_logs を共同編集しても作成者（user_id）は書き換え不可にする
create or replace function public.prevent_trip_owner_change()
returns trigger
language plpgsql
as $$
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

-- ----------------------------------------------------------------------------
-- 4. 旅の招待コード発行・参加 RPC（SECURITY DEFINER）
-- ----------------------------------------------------------------------------
create or replace function public.create_trip_invite(
  p_trip_id uuid,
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

  if not public.is_trip_owner(p_trip_id) then
    raise exception '旅の招待コード発行は作成者のみ行えます';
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
      select 1 from public.trip_invites ti where ti.code = v_code and ti.trip_id <> p_trip_id
    ) or v_try >= 20;
  end loop;

  insert into public.trip_invites (trip_id, created_by, code, expires_at)
  values (p_trip_id, v_uid, v_code, v_expires)
  on conflict (trip_id) do update set
    created_by = excluded.created_by,
    code = excluded.code,
    expires_at = excluded.expires_at,
    updated_at = timezone('utc', now());

  return jsonb_build_object(
    'trip_id', p_trip_id,
    'code', v_code,
    'expires_at', v_expires
  );
end;
$$;

create or replace function public.join_trip_by_invite_code(p_code text)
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
  v_trip record;
begin
  if v_uid is null then
    raise exception 'ログインが必要です';
  end if;

  v_norm := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if char_length(v_norm) <> 6 then
    raise exception '6桁の招待コードを入力してください';
  end if;

  select * into v_invite
  from public.trip_invites
  where code = v_norm
  limit 1;

  if not found then
    raise exception '旅の招待コードが見つかりません。コードを確認してください';
  end if;

  if v_invite.expires_at < timezone('utc', now()) then
    raise exception 'この招待コードは有効期限が切れています。作成者に再発行を依頼してください';
  end if;

  select id, user_id, title into v_trip
  from public.trip_logs
  where id = v_invite.trip_id;

  if not found then
    raise exception '対象の旅ログが見つかりません';
  end if;

  if v_trip.user_id = v_uid then
    return jsonb_build_object(
      'status', 'already_owner',
      'trip_id', v_trip.id,
      'trip_title', v_trip.title
    );
  end if;

  if exists (
    select 1 from public.trip_members tm
    where tm.trip_id = v_trip.id and tm.user_id = v_uid
  ) then
    return jsonb_build_object(
      'status', 'already_member',
      'trip_id', v_trip.id,
      'trip_title', v_trip.title
    );
  end if;

  insert into public.trip_members (trip_id, user_id, role, member_email)
  values (v_trip.id, v_uid, 'editor', v_email);

  insert into public.profiles (id, email)
  values (v_uid, v_email)
  on conflict (id) do update set
    email = case when public.profiles.email = '' then excluded.email else public.profiles.email end;

  return jsonb_build_object(
    'status', 'joined',
    'trip_id', v_trip.id,
    'trip_title', v_trip.title
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. 権限（GRANT）& RLS ポリシー設定・更新
-- ----------------------------------------------------------------------------
revoke all on table public.profiles, public.trip_members, public.trip_invites from anon;
grant select, insert, update, delete on table public.profiles, public.trip_members, public.trip_invites to authenticated;

grant execute on function public.is_trip_owner(uuid) to authenticated;
grant execute on function public.is_trip_member(uuid) to authenticated;
grant execute on function public.can_access_trip(uuid) to authenticated;
grant execute on function public.can_access_trip_text(text) to authenticated;
grant execute on function public.can_view_bike_for_trip(uuid) to authenticated;
grant execute on function public.can_view_bike_for_trip_text(text) to authenticated;
grant execute on function public.create_trip_invite(uuid, integer) to authenticated;
grant execute on function public.join_trip_by_invite_code(text) to authenticated;

alter table public.profiles enable row level security;
alter table public.trip_members enable row level security;
alter table public.trip_invites enable row level security;

-- profiles ポリシー（認証済みユーザー同士でニックネーム・アイコンを参照可、編集は本人のみ）
drop policy if exists "profiles_select_authenticated" on public.profiles;
create policy "profiles_select_authenticated"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own"
  on public.profiles for delete
  to authenticated
  using (auth.uid() = id);

-- trip_members / trip_invites ポリシー
drop policy if exists "trip_members_select_accessible" on public.trip_members;
create policy "trip_members_select_accessible"
  on public.trip_members for select
  to authenticated
  using (public.can_access_trip(trip_id));

drop policy if exists "trip_members_delete_owner_or_self" on public.trip_members;
create policy "trip_members_delete_owner_or_self"
  on public.trip_members for delete
  to authenticated
  using (public.is_trip_owner(trip_id) or auth.uid() = user_id);

drop policy if exists "trip_invites_select_owner" on public.trip_invites;
create policy "trip_invites_select_owner"
  on public.trip_invites for select
  to authenticated
  using (public.is_trip_owner(trip_id));

drop policy if exists "trip_invites_delete_owner" on public.trip_invites;
create policy "trip_invites_delete_owner"
  on public.trip_invites for delete
  to authenticated
  using (public.is_trip_owner(trip_id));

-- trip_logs ポリシー（作成者・招待メンバー・車両共有メンバーが閲覧＆共同編集可、削除は作成者のみ）
drop policy if exists "trip_logs_select_own" on public.trip_logs;
create policy "trip_logs_select_own"
  on public.trip_logs for select
  to authenticated
  using (public.can_access_trip(id));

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
  using (public.can_access_trip(id))
  with check (public.can_access_trip(id));

drop policy if exists "trip_logs_delete_own" on public.trip_logs;
create policy "trip_logs_delete_own"
  on public.trip_logs for delete
  to authenticated
  using (auth.uid() = user_id);

-- bikes / fuel_logs の SELECT に「招待された旅に紐づく車両の閲覧」を安全に追加（編集権限は付与しない）
drop policy if exists "bikes_select_own" on public.bikes;
create policy "bikes_select_own"
  on public.bikes for select
  to authenticated
  using (
    public.can_access_bike(id)
    or public.can_view_bike_for_trip(id)
  );

drop policy if exists "fuel_logs_select_own" on public.fuel_logs;
create policy "fuel_logs_select_own"
  on public.fuel_logs for select
  to authenticated
  using (
    public.can_access_bike(bike_id)
    or public.can_view_bike_for_trip(bike_id)
  );

-- ----------------------------------------------------------------------------
-- 6. Storage RLS 更新（プロフィール写真 avatars/{user_id}/... ＆ 旅共有メンバーの写真投稿対応）
-- ----------------------------------------------------------------------------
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
      (
        (storage.foldername(name))[1] = 'avatars'
        and (storage.foldername(name))[2] = auth.uid()::text
      )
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
      (
        (storage.foldername(name))[1] = 'avatars'
        and (storage.foldername(name))[2] = auth.uid()::text
      )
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
      (
        (storage.foldername(name))[1] = 'avatars'
        and (storage.foldername(name))[2] = auth.uid()::text
      )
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
      (
        (storage.foldername(name))[1] = 'avatars'
        and (storage.foldername(name))[2] = auth.uid()::text
      )
      or (storage.foldername(name))[1] = auth.uid()::text
      or public.can_access_bike_text((storage.foldername(name))[2])
      or (
        (storage.foldername(name))[3] = 'trips'
        and public.can_access_trip_text((storage.foldername(name))[4])
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 7. Supabase Realtime に profiles / trip_members を追加
-- ----------------------------------------------------------------------------
alter table public.profiles replica identity full;
alter table public.trip_members replica identity full;

do $$
declare
  tbl text;
  tables text[] := array['profiles', 'trip_members'];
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
