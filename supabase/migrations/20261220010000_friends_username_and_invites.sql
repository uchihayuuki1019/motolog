-- ============================================================================
-- MotoLog Migration: ユーザーID（username）・フレンド機能・自動フレンド化・直接招待
-- 実行場所: Supabase SQL Editor または supabase db push
-- 冪等設計: 再実行してもエラーにならない（既存データ・RLS・権限は維持）
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. updated_at 自動更新トリガー関数（冪等定義・他マイグレーション非依存）
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

revoke all on function public.set_updated_at() from public;

-- ----------------------------------------------------------------------------
-- 1. public.profiles.username カラム追加・制約・大文字小文字無視ユニークインデックス
-- ----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists username text;

alter table public.profiles
  drop constraint if exists profiles_username_lower_check;
alter table public.profiles
  add constraint profiles_username_lower_check
  check (username is null or username = lower(username));

alter table public.profiles
  drop constraint if exists profiles_username_format_check;
alter table public.profiles
  add constraint profiles_username_format_check
  check (
    username is null
    or (char_length(username) between 3 and 20 and username ~ '^[a-z0-9_]+(\.[a-z0-9_]+)*$')
  );

create unique index if not exists profiles_username_lower_key
  on public.profiles (lower(username))
  where username is not null;

-- ----------------------------------------------------------------------------
-- 2. public.friendships テーブル（ペア正規化 user_low < user_high）
-- ----------------------------------------------------------------------------
create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  user_low uuid not null references auth.users(id) on delete cascade,
  user_high uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  requested_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  responded_at timestamptz,
  constraint friendships_pair_order_check check (user_low < user_high),
  constraint friendships_pair_unique unique (user_low, user_high)
);

create index if not exists idx_friendships_user_low
  on public.friendships (user_low, status);

create index if not exists idx_friendships_user_high
  on public.friendships (user_high, status);

drop trigger if exists trg_friendships_updated_at on public.friendships;
create trigger trg_friendships_updated_at
  before update on public.friendships
  for each row execute function public.set_updated_at();

alter table public.friendships enable row level security;

revoke all on table public.friendships from anon, authenticated;
grant select on table public.friendships to authenticated;

drop policy if exists "friendships_select_own" on public.friendships;
create policy "friendships_select_own"
  on public.friendships
  for select
  to authenticated
  using (auth.uid() in (user_low, user_high));

-- ----------------------------------------------------------------------------
-- 3. 既存車両共有アカウントの自動フレンド登録（バックフィル SQL）
--    bikes.user_id（オーナー）と bike_members.user_id（共有メンバー）の同一 bike_id 所属全ペアを
--    UUID ベースで抽出し、accepted フレンドとして冪等登録（ハードコードなし・username NULL 可）
-- ----------------------------------------------------------------------------
with bike_participants as (
  select b.id as bike_id, b.user_id
  from public.bikes b
  where b.user_id is not null
  union
  select bm.bike_id, bm.user_id
  from public.bike_members bm
  where bm.user_id is not null
),
shared_pairs as (
  select distinct
    least(p1.user_id, p2.user_id) as user_low,
    greatest(p1.user_id, p2.user_id) as user_high
  from bike_participants p1
  join bike_participants p2
    on p1.bike_id = p2.bike_id
   and p1.user_id < p2.user_id
)
insert into public.friendships (user_low, user_high, status, requested_by, responded_at)
select
  sp.user_low,
  sp.user_high,
  'accepted',
  sp.user_low,
  timezone('utc', now())
from shared_pairs sp
on conflict (user_low, user_high) do nothing;

-- ----------------------------------------------------------------------------
-- 4. public.invitations テーブル（車両共有・旅の直接招待・承認前アクセス分離）
-- ----------------------------------------------------------------------------
create table if not exists public.invitations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('bike', 'trip')),
  target_id uuid not null,
  target_label text not null default '',
  role text not null default 'editor' check (role in ('editor')),
  inviter_id uuid not null references auth.users(id) on delete cascade,
  invitee_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default timezone('utc', now()),
  responded_at timestamptz,
  constraint invitations_distinct_users_check check (inviter_id <> invitee_id)
);

create unique index if not exists invitations_pending_unique
  on public.invitations (kind, target_id, invitee_id)
  where status = 'pending';

create index if not exists idx_invitations_invitee_status
  on public.invitations (invitee_id, status, created_at desc);

create index if not exists idx_invitations_inviter_status
  on public.invitations (inviter_id, status, created_at desc);

create index if not exists idx_invitations_target
  on public.invitations (kind, target_id, status);

alter table public.invitations enable row level security;

revoke all on table public.invitations from anon, authenticated;
grant select on table public.invitations to authenticated;

drop policy if exists "invitations_select_own" on public.invitations;
create policy "invitations_select_own"
  on public.invitations
  for select
  to authenticated
  using (auth.uid() in (inviter_id, invitee_id));

-- ----------------------------------------------------------------------------
-- 5. ユーザーID 正規化・予約語検証 内部ヘルパー関数
-- ----------------------------------------------------------------------------
create or replace function public._normalize_and_validate_username(p_raw text)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_norm text;
  v_reserved text[] := array[
    'admin', 'administrator', 'motolog', 'official', 'support', 'system',
    'root', 'help', 'null', 'undefined', 'me', 'api', 'settings', 'friends'
  ];
begin
  v_norm := lower(regexp_replace(trim(coalesce(p_raw, '')), '^@+', ''));
  if v_norm = '' then
    return jsonb_build_object('ok', false, 'normalized', '', 'reason', 'EMPTY');
  end if;
  if char_length(v_norm) < 3 or char_length(v_norm) > 20 then
    return jsonb_build_object('ok', false, 'normalized', v_norm, 'reason', 'INVALID_LENGTH');
  end if;
  if v_norm !~ '^[a-z0-9_]+(\.[a-z0-9_]+)*$' then
    return jsonb_build_object('ok', false, 'normalized', v_norm, 'reason', 'INVALID_FORMAT');
  end if;
  if v_norm = any(v_reserved) then
    return jsonb_build_object('ok', false, 'normalized', v_norm, 'reason', 'RESERVED');
  end if;
  return jsonb_build_object('ok', true, 'normalized', v_norm, 'reason', 'OK');
end;
$$;

revoke all on function public._normalize_and_validate_username(text) from public;

-- ----------------------------------------------------------------------------
-- 6. SECURITY DEFINER RPC 群
-- ----------------------------------------------------------------------------

-- 6-1. check_username_available(p_username)
create or replace function public.check_username_available(p_username text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_val jsonb;
  v_norm text;
  v_taken_by_other boolean;
  v_is_mine boolean;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;

  v_val := public._normalize_and_validate_username(p_username);
  v_norm := v_val ->> 'normalized';
  if not coalesce((v_val ->> 'ok')::boolean, false) then
    return jsonb_build_object(
      'available', false,
      'normalized', v_norm,
      'reason', v_val ->> 'reason'
    );
  end if;

  select exists (
    select 1 from public.profiles p
    where lower(p.username) = v_norm and p.id = v_uid
  ) into v_is_mine;

  if v_is_mine then
    return jsonb_build_object(
      'available', true,
      'normalized', v_norm,
      'reason', 'CURRENT_OWN'
    );
  end if;

  select exists (
    select 1 from public.profiles p
    where lower(p.username) = v_norm and p.id <> v_uid
  ) into v_taken_by_other;

  if v_taken_by_other then
    return jsonb_build_object(
      'available', false,
      'normalized', v_norm,
      'reason', 'USERNAME_TAKEN'
    );
  end if;

  return jsonb_build_object(
    'available', true,
    'normalized', v_norm,
    'reason', 'AVAILABLE'
  );
end;
$$;

revoke all on function public.check_username_available(text) from public;
grant execute on function public.check_username_available(text) to authenticated;

-- 6-2. set_my_username(p_username)
create or replace function public.set_my_username(p_username text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_val jsonb;
  v_norm text;
  v_current text;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;

  v_val := public._normalize_and_validate_username(p_username);
  v_norm := v_val ->> 'normalized';
  if not coalesce((v_val ->> 'ok')::boolean, false) then
    return jsonb_build_object(
      'ok', false,
      'code', v_val ->> 'reason',
      'normalized', v_norm
    );
  end if;

  select p.username into v_current
  from public.profiles p
  where p.id = v_uid;

  if v_current = v_norm then
    return jsonb_build_object(
      'ok', true,
      'username', v_norm,
      'unchanged', true
    );
  end if;

  begin
    insert into public.profiles (id, email, username)
    values (v_uid, v_email, v_norm)
    on conflict (id) do update
      set username = excluded.username,
          email = case when public.profiles.email = '' then excluded.email else public.profiles.email end;
  exception when unique_violation then
    return jsonb_build_object(
      'ok', false,
      'code', 'USERNAME_TAKEN',
      'normalized', v_norm
    );
  end;

  return jsonb_build_object(
    'ok', true,
    'username', v_norm,
    'unchanged', false
  );
end;
$$;

revoke all on function public.set_my_username(text) from public;
grant execute on function public.set_my_username(text) to authenticated;

-- 6-3. lookup_friend_by_username(p_username)
create or replace function public.lookup_friend_by_username(p_username text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_norm text;
  v_target record;
  v_low uuid;
  v_high uuid;
  v_fs record;
  v_rel text := 'none';
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;

  v_norm := lower(regexp_replace(trim(coalesce(p_username, '')), '^@+', ''));
  if v_norm = '' or char_length(v_norm) < 3 or char_length(v_norm) > 20 or v_norm !~ '^[a-z0-9_]+(\.[a-z0-9_]+)*$' then
    return jsonb_build_object('found', false, 'reason', 'INVALID_FORMAT');
  end if;

  select p.id, coalesce(p.nickname, '') as display_name, coalesce(p.avatar_url, '') as avatar_url, p.username
  into v_target
  from public.profiles p
  where lower(p.username) = v_norm
  limit 1;

  if not found then
    return jsonb_build_object('found', false, 'reason', 'NOT_FOUND');
  end if;

  if v_target.id = v_uid then
    return jsonb_build_object('found', false, 'reason', 'SELF');
  end if;

  v_low := least(v_uid, v_target.id);
  v_high := greatest(v_uid, v_target.id);

  select f.id, f.status, f.requested_by
  into v_fs
  from public.friendships f
  where f.user_low = v_low and f.user_high = v_high
  limit 1;

  if found then
    if v_fs.status = 'accepted' then
      v_rel := 'accepted';
    elsif v_fs.status = 'pending' then
      v_rel := case when v_fs.requested_by = v_uid then 'pending_outgoing' else 'pending_incoming' end;
    else
      v_rel := 'none';
    end if;
  end if;

  return jsonb_build_object(
    'found', true,
    'user', jsonb_build_object(
      'id', v_target.id,
      'display_name', v_target.display_name,
      'avatar_url', v_target.avatar_url,
      'username', v_target.username
    ),
    'relation_status', v_rel,
    'friendship_id', case when found and v_fs.status in ('accepted', 'pending') then v_fs.id else null end
  );
end;
$$;

revoke all on function public.lookup_friend_by_username(text) from public;
grant execute on function public.lookup_friend_by_username(text) to authenticated;

-- 6-4. send_friend_request(p_username)
create or replace function public.send_friend_request(p_username text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_norm text;
  v_target record;
  v_low uuid;
  v_high uuid;
  v_fs public.friendships%rowtype;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;

  v_norm := lower(regexp_replace(trim(coalesce(p_username, '')), '^@+', ''));
  if v_norm = '' or char_length(v_norm) < 3 or char_length(v_norm) > 20 or v_norm !~ '^[a-z0-9_]+(\.[a-z0-9_]+)*$' then
    return jsonb_build_object('ok', false, 'code', 'INVALID_FORMAT');
  end if;

  select p.id, coalesce(p.nickname, '') as display_name, coalesce(p.avatar_url, '') as avatar_url, p.username
  into v_target
  from public.profiles p
  where lower(p.username) = v_norm
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;

  if v_target.id = v_uid then
    return jsonb_build_object('ok', false, 'code', 'SELF');
  end if;

  v_low := least(v_uid, v_target.id);
  v_high := greatest(v_uid, v_target.id);

  select * into v_fs
  from public.friendships f
  where f.user_low = v_low and f.user_high = v_high
  limit 1;

  if found then
    if v_fs.status = 'accepted' then
      return jsonb_build_object('ok', true, 'status', 'already_friends', 'friendship_id', v_fs.id);
    elsif v_fs.status = 'pending' then
      return jsonb_build_object(
        'ok', true,
        'status', case when v_fs.requested_by = v_uid then 'already_sent' else 'incoming_pending' end,
        'friendship_id', v_fs.id
      );
    else
      update public.friendships
      set status = 'pending',
          requested_by = v_uid,
          responded_at = null
      where id = v_fs.id
      returning * into v_fs;

      return jsonb_build_object('ok', true, 'status', 'requested', 'friendship_id', v_fs.id);
    end if;
  end if;

  insert into public.friendships (user_low, user_high, status, requested_by)
  values (v_low, v_high, 'pending', v_uid)
  returning * into v_fs;

  return jsonb_build_object('ok', true, 'status', 'requested', 'friendship_id', v_fs.id);
end;
$$;

revoke all on function public.send_friend_request(text) from public;
grant execute on function public.send_friend_request(text) to authenticated;

-- 6-5. respond_friend_request(p_friendship_id, p_action)
create or replace function public.respond_friend_request(p_friendship_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_action text := lower(trim(coalesce(p_action, '')));
  v_fs public.friendships%rowtype;
  v_next_status text;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;
  if v_action not in ('accept', 'decline', 'cancel') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_ACTION');
  end if;

  select * into v_fs
  from public.friendships f
  where f.id = p_friendship_id
    and v_uid in (f.user_low, f.user_high)
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if v_fs.status <> 'pending' then
    return jsonb_build_object('ok', false, 'code', 'NOT_PENDING', 'status', v_fs.status);
  end if;

  if v_action = 'cancel' then
    if v_fs.requested_by <> v_uid then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
    end if;
    v_next_status := 'cancelled';
  else
    if v_fs.requested_by = v_uid then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
    end if;
    v_next_status := case when v_action = 'accept' then 'accepted' else 'declined' end;
  end if;

  update public.friendships
  set status = v_next_status,
      responded_at = timezone('utc', now())
  where id = v_fs.id;

  return jsonb_build_object('ok', true, 'status', v_next_status, 'friendship_id', v_fs.id);
end;
$$;

revoke all on function public.respond_friend_request(uuid, text) from public;
grant execute on function public.respond_friend_request(uuid, text) to authenticated;

-- 6-6. remove_friend(p_friend_id)
--      フレンド関係のみ解除し、既存の車両共有・旅メンバーからは自動削除しない
create or replace function public.remove_friend(p_friend_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_low uuid;
  v_high uuid;
  v_fs public.friendships%rowtype;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;
  if p_friend_id is null or p_friend_id = v_uid then
    return jsonb_build_object('ok', false, 'code', 'INVALID_TARGET');
  end if;

  v_low := least(v_uid, p_friend_id);
  v_high := greatest(v_uid, p_friend_id);

  select * into v_fs
  from public.friendships f
  where f.user_low = v_low and f.user_high = v_high and f.status = 'accepted'
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FRIENDS');
  end if;

  update public.friendships
  set status = 'cancelled',
      responded_at = timezone('utc', now())
  where id = v_fs.id;

  return jsonb_build_object('ok', true, 'status', 'removed', 'friendship_id', v_fs.id);
end;
$$;

revoke all on function public.remove_friend(uuid) from public;
grant execute on function public.remove_friend(uuid) to authenticated;

-- 6-7. list_friends_overview()
create or replace function public.list_friends_overview()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_my_username text;
  v_friends jsonb := '[]'::jsonb;
  v_incoming_requests jsonb := '[]'::jsonb;
  v_outgoing_requests jsonb := '[]'::jsonb;
  v_incoming_invites jsonb := '[]'::jsonb;
  v_outgoing_invites jsonb := '[]'::jsonb;
  v_pending_count integer := 0;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;

  select p.username into v_my_username
  from public.profiles p
  where p.id = v_uid;

  -- 承認済みフレンド一覧（username が NULL の既存共有ユーザーも含む）
  select coalesce(jsonb_agg(row_json order by sort_name asc), '[]'::jsonb)
  into v_friends
  from (
    select
      coalesce(nullif(p.nickname, ''), p.username, 'ユーザー') as sort_name,
      jsonb_build_object(
        'friendship_id', f.id,
        'id', other_uid,
        'display_name', coalesce(p.nickname, ''),
        'avatar_url', coalesce(p.avatar_url, ''),
        'username', p.username,
        'since', f.responded_at,
        'shared_bike_count', (
          select count(distinct b.id)
          from public.bikes b
          where (
            b.user_id = v_uid or exists (select 1 from public.bike_members bm1 where bm1.bike_id = b.id and bm1.user_id = v_uid)
          )
          and (
            b.user_id = other_uid or exists (select 1 from public.bike_members bm2 where bm2.bike_id = b.id and bm2.user_id = other_uid)
          )
        ),
        'shared_trip_count', (
          select count(distinct t.id)
          from public.trip_logs t
          where (
            t.user_id = v_uid or exists (select 1 from public.trip_members tm1 where tm1.trip_id = t.id and tm1.user_id = v_uid and coalesce(tm1.status, 'accepted') = 'accepted')
          )
          and (
            t.user_id = other_uid or exists (select 1 from public.trip_members tm2 where tm2.trip_id = t.id and tm2.user_id = other_uid and coalesce(tm2.status, 'accepted') = 'accepted')
          )
        )
      ) as row_json
    from (
      select
        f.id,
        f.responded_at,
        case when f.user_low = v_uid then f.user_high else f.user_low end as other_uid
      from public.friendships f
      where f.status = 'accepted'
        and v_uid in (f.user_low, f.user_high)
    ) f
    left join public.profiles p on p.id = f.other_uid
  ) sub;

  -- 受信したフレンド申請
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'friendship_id', f.id,
      'created_at', f.created_at,
      'user', jsonb_build_object(
        'id', f.requested_by,
        'display_name', coalesce(p.nickname, ''),
        'avatar_url', coalesce(p.avatar_url, ''),
        'username', p.username
      )
    ) order by f.created_at desc
  ), '[]'::jsonb)
  into v_incoming_requests
  from public.friendships f
  left join public.profiles p on p.id = f.requested_by
  where f.status = 'pending'
    and v_uid in (f.user_low, f.user_high)
    and f.requested_by <> v_uid;

  -- 送信中のフレンド申請
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'friendship_id', f.id,
      'created_at', f.created_at,
      'user', jsonb_build_object(
        'id', case when f.user_low = v_uid then f.user_high else f.user_low end,
        'display_name', coalesce(p.nickname, ''),
        'avatar_url', coalesce(p.avatar_url, ''),
        'username', p.username
      )
    ) order by f.created_at desc
  ), '[]'::jsonb)
  into v_outgoing_requests
  from public.friendships f
  left join public.profiles p
    on p.id = (case when f.user_low = v_uid then f.user_high else f.user_low end)
  where f.status = 'pending'
    and f.requested_by = v_uid;

  -- 受信した直接招待（車両・旅）
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', inv.id,
      'kind', inv.kind,
      'target_id', inv.target_id,
      'target_label', inv.target_label,
      'role', inv.role,
      'status', inv.status,
      'created_at', inv.created_at,
      'inviter', jsonb_build_object(
        'id', inv.inviter_id,
        'display_name', coalesce(p.nickname, ''),
        'avatar_url', coalesce(p.avatar_url, ''),
        'username', p.username
      )
    ) order by inv.created_at desc
  ), '[]'::jsonb)
  into v_incoming_invites
  from public.invitations inv
  left join public.profiles p on p.id = inv.inviter_id
  where inv.invitee_id = v_uid
    and inv.status = 'pending';

  -- 送信中の直接招待（車両・旅）
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', inv.id,
      'kind', inv.kind,
      'target_id', inv.target_id,
      'target_label', inv.target_label,
      'role', inv.role,
      'status', inv.status,
      'created_at', inv.created_at,
      'invitee', jsonb_build_object(
        'id', inv.invitee_id,
        'display_name', coalesce(p.nickname, ''),
        'avatar_url', coalesce(p.avatar_url, ''),
        'username', p.username
      )
    ) order by inv.created_at desc
  ), '[]'::jsonb)
  into v_outgoing_invites
  from public.invitations inv
  left join public.profiles p on p.id = inv.invitee_id
  where inv.inviter_id = v_uid
    and inv.status = 'pending';

  v_pending_count :=
    coalesce(jsonb_array_length(v_incoming_requests), 0) +
    coalesce(jsonb_array_length(v_incoming_invites), 0);

  return jsonb_build_object(
    'my_username', v_my_username,
    'friends', v_friends,
    'incoming_requests', v_incoming_requests,
    'outgoing_requests', v_outgoing_requests,
    'incoming_invites', v_incoming_invites,
    'outgoing_invites', v_outgoing_invites,
    'pending_count', v_pending_count
  );
end;
$$;

revoke all on function public.list_friends_overview() from public;
grant execute on function public.list_friends_overview() to authenticated;

-- 6-8. send_direct_invitation(p_kind, p_target_id, p_invitee_id, p_role)
create or replace function public.send_direct_invitation(
  p_kind text,
  p_target_id uuid,
  p_invitee_id uuid,
  p_role text default 'editor'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_kind text := lower(trim(coalesce(p_kind, '')));
  v_role text := lower(trim(coalesce(p_role, 'editor')));
  v_label text := '';
  v_is_friend boolean := false;
  v_inv public.invitations%rowtype;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;
  if v_kind not in ('bike', 'trip') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_KIND');
  end if;
  if v_role <> 'editor' then
    return jsonb_build_object('ok', false, 'code', 'INVALID_ROLE');
  end if;
  if p_target_id is null or p_invitee_id is null or p_invitee_id = v_uid then
    return jsonb_build_object('ok', false, 'code', 'INVALID_TARGET');
  end if;

  -- accepted フレンドであることを検証
  select exists (
    select 1 from public.friendships f
    where f.user_low = least(v_uid, p_invitee_id)
      and f.user_high = greatest(v_uid, p_invitee_id)
      and f.status = 'accepted'
  ) into v_is_friend;

  if not v_is_friend then
    return jsonb_build_object('ok', false, 'code', 'NOT_FRIENDS');
  end if;

  if v_kind = 'bike' then
    -- 車両オーナーのみ招待可能
    select coalesce(b.name, '車両') into v_label
    from public.bikes b
    where b.id = p_target_id and b.user_id = v_uid;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN_OR_NOT_FOUND');
    end if;
    -- すでに共有メンバーでないことを検証
    if exists (
      select 1 from public.bike_members bm
      where bm.bike_id = p_target_id and bm.user_id = p_invitee_id
    ) then
      return jsonb_build_object('ok', true, 'status', 'already_member');
    end if;
  else
    -- 旅の作成者のみ招待可能
    select coalesce(t.title, '旅の記録') into v_label
    from public.trip_logs t
    where t.id = p_target_id and t.user_id = v_uid;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN_OR_NOT_FOUND');
    end if;
    -- すでに承認済み参加メンバーでないことを検証
    if exists (
      select 1 from public.trip_members tm
      where tm.trip_id = p_target_id
        and tm.user_id = p_invitee_id
        and coalesce(tm.status, 'accepted') = 'accepted'
    ) then
      return jsonb_build_object('ok', true, 'status', 'already_member');
    end if;
  end if;

  -- 既存の pending 招待チェック
  select * into v_inv
  from public.invitations inv
  where inv.kind = v_kind
    and inv.target_id = p_target_id
    and inv.invitee_id = p_invitee_id
    and inv.status = 'pending'
  limit 1;

  if found then
    return jsonb_build_object('ok', true, 'status', 'already_invited', 'invitation_id', v_inv.id);
  end if;

  insert into public.invitations (kind, target_id, target_label, role, inviter_id, invitee_id, status)
  values (v_kind, p_target_id, v_label, v_role, v_uid, p_invitee_id, 'pending')
  returning * into v_inv;

  return jsonb_build_object(
    'ok', true,
    'status', 'invited',
    'invitation_id', v_inv.id,
    'target_label', v_label
  );
end;
$$;

revoke all on function public.send_direct_invitation(text, uuid, uuid, text) from public;
grant execute on function public.send_direct_invitation(text, uuid, uuid, text) to authenticated;

-- 6-9. respond_direct_invitation(p_invitation_id, p_action)
create or replace function public.respond_direct_invitation(p_invitation_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_action text := lower(trim(coalesce(p_action, '')));
  v_inv public.invitations%rowtype;
  v_exists boolean := false;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;
  if v_action not in ('accept', 'decline', 'cancel') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_ACTION');
  end if;

  select * into v_inv
  from public.invitations inv
  where inv.id = p_invitation_id
    and v_uid in (inv.inviter_id, inv.invitee_id)
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if v_inv.status <> 'pending' then
    return jsonb_build_object('ok', false, 'code', 'NOT_PENDING', 'status', v_inv.status);
  end if;

  if v_action = 'cancel' then
    if v_inv.inviter_id <> v_uid then
      return jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
    end if;
    update public.invitations
    set status = 'cancelled', responded_at = timezone('utc', now())
    where id = v_inv.id;
    return jsonb_build_object('ok', true, 'status', 'cancelled', 'invitation_id', v_inv.id);
  end if;

  -- accept / decline は受信者本人のみ
  if v_inv.invitee_id <> v_uid then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
  end if;

  if v_action = 'decline' then
    update public.invitations
    set status = 'declined', responded_at = timezone('utc', now())
    where id = v_inv.id;
    return jsonb_build_object('ok', true, 'status', 'declined', 'invitation_id', v_inv.id);
  end if;

  -- accept: 1 トランザクション内で対象存在確認 → メンバー追加 → 招待 accepted 更新
  if v_inv.kind = 'bike' then
    select exists (select 1 from public.bikes b where b.id = v_inv.target_id) into v_exists;
    if not v_exists then
      update public.invitations
      set status = 'cancelled', responded_at = timezone('utc', now())
      where id = v_inv.id;
      return jsonb_build_object('ok', false, 'code', 'TARGET_NOT_FOUND');
    end if;

    insert into public.bike_members (bike_id, user_id, role, member_email)
    values (v_inv.target_id, v_uid, v_inv.role, v_email)
    on conflict (bike_id, user_id) do nothing;
  else
    select exists (select 1 from public.trip_logs t where t.id = v_inv.target_id) into v_exists;
    if not v_exists then
      update public.invitations
      set status = 'cancelled', responded_at = timezone('utc', now())
      where id = v_inv.id;
      return jsonb_build_object('ok', false, 'code', 'TARGET_NOT_FOUND');
    end if;

    insert into public.trip_members (trip_id, user_id, role, status, invited_by, member_email)
    values (v_inv.target_id, v_uid, v_inv.role, 'accepted', v_inv.inviter_id, v_email)
    on conflict (trip_id, user_id) do update
      set status = 'accepted',
          member_email = case when public.trip_members.member_email = '' then excluded.member_email else public.trip_members.member_email end;
  end if;

  insert into public.profiles (id, email)
  values (v_uid, v_email)
  on conflict (id) do update
    set email = case when public.profiles.email = '' then excluded.email else public.profiles.email end;

  update public.invitations
  set status = 'accepted', responded_at = timezone('utc', now())
  where id = v_inv.id;

  return jsonb_build_object(
    'ok', true,
    'status', 'accepted',
    'kind', v_inv.kind,
    'target_id', v_inv.target_id,
    'target_label', v_inv.target_label,
    'invitation_id', v_inv.id
  );
end;
$$;

revoke all on function public.respond_direct_invitation(uuid, text) from public;
grant execute on function public.respond_direct_invitation(uuid, text) to authenticated;
