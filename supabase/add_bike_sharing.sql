-- ============================================================================
-- MotoLog: 他ユーザーとの車両共有・招待コード・リアルタイム同期 追加 SQL
-- ----------------------------------------------------------------------------
-- 既存の車両・給油・メンテナンス・旅・写真データを一切消さずに安全に適用できます。
-- Supabase ダッシュボードの「SQL Editor」で貼り付けて「Run」してください（冪等構成）。
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. 共有メンバー管理テーブル & 招待コード管理テーブル
-- ----------------------------------------------------------------------------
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

drop trigger if exists trg_bike_invites_updated_at on public.bike_invites;
create trigger trg_bike_invites_updated_at
  before update on public.bike_invites
  for each row execute function public.handle_updated_at();

-- ----------------------------------------------------------------------------
-- 2. RLS 無限再帰を防ぐアクセス判定ヘルパー関数 & オーナー改ざん防止トリガー
-- ----------------------------------------------------------------------------
create or replace function public.is_bike_owner(p_bike_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.bikes b
    where b.id = p_bike_id
      and b.user_id = auth.uid()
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
    select 1
    from public.bike_members m
    where m.bike_id = p_bike_id
      and m.user_id = auth.uid()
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

-- 共有メンバーが bikes を更新してもオーナー（user_id）は絶対に書き換え不可にする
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

-- ----------------------------------------------------------------------------
-- 3. 招待コード発行・参加 RPC（SECURITY DEFINER）
-- ----------------------------------------------------------------------------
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

  select * into v_invite
  from public.bike_invites
  where code = v_norm
  limit 1;

  if not found then
    raise exception '招待コードが見つかりません。コードを確認してください';
  end if;

  if v_invite.expires_at < timezone('utc', now()) then
    raise exception 'この招待コードは有効期限が切れています。オーナーに再発行を依頼してください';
  end if;

  select id, user_id, name into v_bike
  from public.bikes
  where id = v_invite.bike_id;

  if not found then
    raise exception '対象の車両が見つかりません';
  end if;

  if v_bike.user_id = v_uid then
    return jsonb_build_object(
      'status', 'already_owner',
      'bike_id', v_bike.id,
      'bike_name', v_bike.name
    );
  end if;

  if exists (
    select 1 from public.bike_members m
    where m.bike_id = v_bike.id and m.user_id = v_uid
  ) then
    return jsonb_build_object(
      'status', 'already_member',
      'bike_id', v_bike.id,
      'bike_name', v_bike.name
    );
  end if;

  insert into public.bike_members (bike_id, user_id, role, member_email)
  values (v_bike.id, v_uid, 'editor', v_email);

  return jsonb_build_object(
    'status', 'joined',
    'bike_id', v_bike.id,
    'bike_name', v_bike.name
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. テーブル権限（GRANT）と RLS ポリシー更新
-- ----------------------------------------------------------------------------
revoke all on table public.bike_members, public.bike_invites from anon;
grant select, insert, update, delete on table public.bike_members, public.bike_invites to authenticated;

grant execute on function public.is_bike_owner(uuid) to authenticated;
grant execute on function public.is_bike_member(uuid) to authenticated;
grant execute on function public.can_access_bike(uuid) to authenticated;
grant execute on function public.can_access_bike_text(text) to authenticated;
grant execute on function public.create_bike_invite(uuid, integer) to authenticated;
grant execute on function public.join_bike_by_invite_code(text) to authenticated;

alter table public.bike_members enable row level security;
alter table public.bike_invites enable row level security;

-- bike_members ポリシー（閲覧: オーナー・メンバー / 解除: オーナーまたは本人退出 / 追加はRPCのみ）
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

-- bike_invites ポリシー（招待コードの閲覧・無効化はオーナーのみ）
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

-- bikes ポリシー（閲覧・更新: オーナー＆共有メンバー / 登録・削除: オーナーのみ）
drop policy if exists "bikes_select_own" on public.bikes;
create policy "bikes_select_own"
  on public.bikes for select
  to authenticated
  using (public.can_access_bike(id));

drop policy if exists "bikes_insert_own" on public.bikes;
create policy "bikes_insert_own"
  on public.bikes for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "bikes_update_own" on public.bikes;
create policy "bikes_update_own"
  on public.bikes for update
  to authenticated
  using (public.can_access_bike(id))
  with check (public.can_access_bike(id));

drop policy if exists "bikes_delete_own" on public.bikes;
create policy "bikes_delete_own"
  on public.bikes for delete
  to authenticated
  using (auth.uid() = user_id);

-- fuel_logs ポリシー（対象車両のオーナー＆共有メンバーが閲覧・追加・更新・削除可能）
drop policy if exists "fuel_logs_select_own" on public.fuel_logs;
create policy "fuel_logs_select_own"
  on public.fuel_logs for select
  to authenticated
  using (public.can_access_bike(bike_id));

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

-- maintenance_logs ポリシー（対象車両のオーナー＆共有メンバーが閲覧・追加・更新・削除可能）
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

-- trip_logs ポリシー（対象車両のオーナー＆共有メンバーが閲覧・追加・更新・削除可能）
drop policy if exists "trip_logs_select_own" on public.trip_logs;
create policy "trip_logs_select_own"
  on public.trip_logs for select
  to authenticated
  using (public.can_access_bike(bike_id));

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
  using (public.can_access_bike(bike_id))
  with check (public.can_access_bike(bike_id));

drop policy if exists "trip_logs_delete_own" on public.trip_logs;
create policy "trip_logs_delete_own"
  on public.trip_logs for delete
  to authenticated
  using (public.can_access_bike(bike_id));

-- ----------------------------------------------------------------------------
-- 5. Storage RLS 更新（共有車両のカバー・整備・スポット写真を双方で閲覧・保存可）
--    パス形式: {user_id}/{bike_id}/...
-- ----------------------------------------------------------------------------
drop policy if exists "maintenance_photos_select_own" on storage.objects;
create policy "maintenance_photos_select_own"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'maintenance-photos'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.can_access_bike_text((storage.foldername(name))[2])
    )
  );

drop policy if exists "maintenance_photos_insert_own" on storage.objects;
create policy "maintenance_photos_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'maintenance-photos'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.can_access_bike_text((storage.foldername(name))[2])
    )
  );

drop policy if exists "maintenance_photos_update_own" on storage.objects;
create policy "maintenance_photos_update_own"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'maintenance-photos'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.can_access_bike_text((storage.foldername(name))[2])
    )
  )
  with check (
    bucket_id = 'maintenance-photos'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.can_access_bike_text((storage.foldername(name))[2])
    )
  );

drop policy if exists "maintenance_photos_delete_own" on storage.objects;
create policy "maintenance_photos_delete_own"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'maintenance-photos'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.can_access_bike_text((storage.foldername(name))[2])
    )
  );

-- ----------------------------------------------------------------------------
-- 6. Supabase Realtime に bike_members を追加
-- ----------------------------------------------------------------------------
alter table public.bike_members replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'bike_members'
  ) then
    execute 'alter publication supabase_realtime add table public.bike_members';
  end if;
end;
$$;
