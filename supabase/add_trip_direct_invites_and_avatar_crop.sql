-- ============================================================================
-- MotoLog: プロフィールアイコン表示範囲調整 ＆ 車両共有メンバーからのダイレクト旅招待 SQL
-- ----------------------------------------------------------------------------
-- 既存の車両・給油・整備・旅・プロフィール・共有データを一切消さずに安全に適用できます。
-- ※ 旅のカバー画像・表示範囲（pos_x, pos_y, scale）は既存の trip_logs.spots (JSONB) に保存するため
--    trip_logs テーブルへのカラム追加は不要です。
-- Supabase ダッシュボードの「SQL Editor」に貼り付けて「Run」してください（冪等構成）。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. profiles テーブルにアイコン表示位置・拡大率カラムを安全に追加
-- ----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists avatar_pos_x integer not null default 50,
  add column if not exists avatar_pos_y integer not null default 50,
  add column if not exists avatar_scale numeric(4, 2) not null default 1.00;

-- ----------------------------------------------------------------------------
-- 2. trip_members テーブルに招待ステータス（pending / accepted）＆招待者カラムを追加
--    既存メンバーはすべて default 'accepted' としてそのまま維持されます
-- ----------------------------------------------------------------------------
alter table public.trip_members
  add column if not exists status text not null default 'accepted'
    check (status in ('pending', 'accepted')),
  add column if not exists invited_by uuid references auth.users(id) on delete set null;

create index if not exists idx_trip_members_user_status
  on public.trip_members (user_id, status);

-- ----------------------------------------------------------------------------
-- 3. 旅アクセス判定ヘルパーの更新（承諾済みメンバーのみ共同編集・招待中は通知閲覧のみ）
-- ----------------------------------------------------------------------------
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
      and coalesce(tm.status, 'accepted') = 'accepted'
  );
$$;

create or replace function public.has_pending_trip_invite(p_trip_id uuid)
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
      and tm.status = 'pending'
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
    or public.is_trip_member(p_trip_id);
$$;

-- 招待通知カードにも使用車両名を表示できるよう、pending / accepted ともに車両 SELECT を許可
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
      and coalesce(tm.status, 'accepted') in ('accepted', 'pending')
  );
$$;

-- ----------------------------------------------------------------------------
-- 4. 招待コード参加 RPC 更新（pending 招待がある場合はそのまま accepted へ昇格）
-- ----------------------------------------------------------------------------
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
  v_existing record;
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

  select * into v_existing
  from public.trip_members tm
  where tm.trip_id = v_trip.id and tm.user_id = v_uid
  limit 1;

  if found then
    if coalesce(v_existing.status, 'accepted') = 'accepted' then
      return jsonb_build_object(
        'status', 'already_member',
        'trip_id', v_trip.id,
        'trip_title', v_trip.title
      );
    else
      update public.trip_members
      set status = 'accepted',
          member_email = case when member_email = '' then v_email else member_email end
      where id = v_existing.id;
    end if;
  else
    insert into public.trip_members (trip_id, user_id, role, status, invited_by, member_email)
    values (v_trip.id, v_uid, 'editor', 'accepted', v_trip.user_id, v_email);
  end if;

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
-- 5. 車両共有メンバーをコードなしで直接旅へ招待する RPC
-- ----------------------------------------------------------------------------
create or replace function public.invite_user_to_trip(
  p_trip_id uuid,
  p_target_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_trip record;
  v_is_shared_coowner boolean := false;
  v_existing record;
  v_target_email text := '';
  v_row public.trip_members%rowtype;
begin
  if v_uid is null then
    raise exception 'ログインが必要です';
  end if;

  if p_target_user_id is null or p_target_user_id = v_uid then
    raise exception '自分以外のユーザーを指定してください';
  end if;

  select id, user_id, bike_id, title into v_trip
  from public.trip_logs
  where id = p_trip_id;

  if not found then
    raise exception '対象の旅ログが見つかりません';
  end if;

  if v_trip.user_id <> v_uid then
    raise exception 'メンバーの直接招待は旅の作成者のみ行えます';
  end if;

  -- 対象ユーザーがこの旅の使用車両のオーナーまたは共有メンバーであることを検証
  select (
    exists (
      select 1 from public.bikes b
      where b.id = v_trip.bike_id and b.user_id = p_target_user_id
    )
    or exists (
      select 1 from public.bike_members bm
      where bm.bike_id = v_trip.bike_id and bm.user_id = p_target_user_id
    )
  ) into v_is_shared_coowner;

  if not v_is_shared_coowner then
    raise exception 'この車両を共有しているユーザーのみコードなしで直接招待できます';
  end if;

  select * into v_existing
  from public.trip_members tm
  where tm.trip_id = p_trip_id and tm.user_id = p_target_user_id
  limit 1;

  if found then
    if coalesce(v_existing.status, 'accepted') = 'accepted' then
      return jsonb_build_object(
        'status', 'already_member',
        'member', to_jsonb(v_existing)
      );
    else
      return jsonb_build_object(
        'status', 'already_invited',
        'member', to_jsonb(v_existing)
      );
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

  return jsonb_build_object(
    'status', 'invited',
    'member', to_jsonb(v_row)
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. 届いた旅の招待へ応答（承諾 / 辞退）する RPC
-- ----------------------------------------------------------------------------
create or replace function public.respond_trip_invitation(
  p_trip_id uuid,
  p_accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_row public.trip_members%rowtype;
  v_trip_title text := '';
begin
  if v_uid is null then
    raise exception 'ログインが必要です';
  end if;

  select * into v_row
  from public.trip_members tm
  where tm.trip_id = p_trip_id
    and tm.user_id = v_uid
  limit 1;

  if not found then
    raise exception '対象の招待が見つかりません（すでに取り消された可能性があります）';
  end if;

  select coalesce(title, '') into v_trip_title
  from public.trip_logs
  where id = p_trip_id;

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

    return jsonb_build_object(
      'status', 'accepted',
      'trip_id', p_trip_id,
      'trip_title', v_trip_title,
      'member', to_jsonb(v_row)
    );
  else
    delete from public.trip_members where id = v_row.id;
    return jsonb_build_object(
      'status', 'declined',
      'trip_id', p_trip_id,
      'trip_title', v_trip_title
    );
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. 権限（GRANT）と RLS ポリシー更新
-- ----------------------------------------------------------------------------
grant execute on function public.has_pending_trip_invite(uuid) to authenticated;
grant execute on function public.invite_user_to_trip(uuid, uuid) to authenticated;
grant execute on function public.respond_trip_invitation(uuid, boolean) to authenticated;

drop policy if exists "trip_members_select_accessible" on public.trip_members;
create policy "trip_members_select_accessible"
  on public.trip_members for select
  to authenticated
  using (public.can_access_trip(trip_id) or auth.uid() = user_id);

drop policy if exists "trip_logs_select_own" on public.trip_logs;
create policy "trip_logs_select_own"
  on public.trip_logs for select
  to authenticated
  using (
    auth.uid() = user_id
    or public.is_trip_member(id)
    or public.has_pending_trip_invite(id)
  );
