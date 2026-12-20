-- ============================================================================
-- MotoLog クローズドβテスト開始準備マイグレーション（冪等・再実行可能）
-- 1. オーナー管理権限テーブル（public.owner_admins）＋ RLS
-- 2. ご意見・不具合報告テーブル（public.feedback_reports）＋ RLS ＋ 列保護トリガー
-- 3. フィードバック添付画像用 非公開バケット（feedback-attachments）＋ Storage RLS
-- 4. 利用規約・プライバシーポリシー同意記録カラム（public.profiles）
-- ============================================================================

-- 0. updated_at 自動更新トリガー関数（未定義環境でも安全に動作するよう冪等定義）
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := timezone('utc', now());
  return new;
end;
$$;

revoke all on function public.set_updated_at() from public;

-- ============================================================================
-- 1. オーナー管理権限テーブル（public.owner_admins）
--    - 運営機能（フィードバック閲覧・ステータス更新・返信）のみに限定
--    - 他のユーザーの非公開ツーリング・車両・写真・GPS へのアクセス権限は付与しない
--    - クライアントからの INSERT / UPDATE / DELETE は一切許可しない（SQL Editor のみ手動登録）
-- ============================================================================
create table if not exists public.owner_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now())
);

alter table public.owner_admins enable row level security;

drop policy if exists "owner_admins_select_self" on public.owner_admins;
create policy "owner_admins_select_self"
  on public.owner_admins
  for select
  to authenticated
  using (auth.uid() = user_id);

-- クライアント権限の最小化（SELECT のみ許可・書換不可）
revoke insert, update, delete on public.owner_admins from anon, authenticated;
grant select on public.owner_admins to authenticated;

create or replace function public.is_owner_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.owner_admins
    where user_id = auth.uid()
  );
$$;

revoke all on function public.is_owner_admin() from public;
grant execute on function public.is_owner_admin() to authenticated;

-- ============================================================================
-- 2. ご意見・不具合報告テーブル（public.feedback_reports）
-- ============================================================================
create table if not exists public.feedback_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category text not null check (category in ('bug', 'feature', 'ux', 'other')),
  message text not null check (char_length(message) between 1 and 2000),
  attachment_path text,
  app_version text,
  client_info jsonb,
  status text not null default 'received' check (status in ('received', 'reviewing', 'planned', 'done', 'wontfix')),
  owner_reply text check (owner_reply is null or char_length(owner_reply) <= 1000),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_feedback_reports_user_created
  on public.feedback_reports (user_id, created_at desc);

create index if not exists idx_feedback_reports_status_created
  on public.feedback_reports (status, created_at desc);

alter table public.feedback_reports enable row level security;

-- updated_at 自動更新トリガー
drop trigger if exists trg_feedback_reports_updated_at on public.feedback_reports;
create trigger trg_feedback_reports_updated_at
  before update on public.feedback_reports
  for each row execute function public.set_updated_at();

-- オーナーによる更新でも status / owner_reply 以外の改ざんを防止するトリガー
create or replace function public.guard_feedback_reports_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.id is distinct from old.id
    or new.user_id is distinct from old.user_id
    or new.category is distinct from old.category
    or new.message is distinct from old.message
    or new.attachment_path is distinct from old.attachment_path
    or new.app_version is distinct from old.app_version
    or new.client_info is distinct from old.client_info
    or new.created_at is distinct from old.created_at
  then
    raise exception 'status と owner_reply 以外のカラムは更新できません';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_feedback_reports_update() from public;

drop trigger if exists trg_feedback_reports_guard_update on public.feedback_reports;
create trigger trg_feedback_reports_guard_update
  before update on public.feedback_reports
  for each row execute function public.guard_feedback_reports_update();

-- RLS ポリシー
drop policy if exists "feedback_reports_select_own_or_owner" on public.feedback_reports;
create policy "feedback_reports_select_own_or_owner"
  on public.feedback_reports
  for select
  to authenticated
  using (user_id = auth.uid() or public.is_owner_admin());

drop policy if exists "feedback_reports_insert_own" on public.feedback_reports;
create policy "feedback_reports_insert_own"
  on public.feedback_reports
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and status = 'received'
    and owner_reply is null
  );

drop policy if exists "feedback_reports_update_owner_only" on public.feedback_reports;
create policy "feedback_reports_update_owner_only"
  on public.feedback_reports
  for update
  to authenticated
  using (public.is_owner_admin())
  with check (public.is_owner_admin());

revoke delete on public.feedback_reports from anon, authenticated;
grant select, insert, update on public.feedback_reports to authenticated;

-- ============================================================================
-- 3. フィードバック添付画像用 非公開バケット（feedback-attachments）＋ Storage RLS
--    - パス規則: {auth.uid()}/{uuid}.jpg
--    - 本人のアップロード／閲覧／削除 + オーナーの閲覧のみ許可
-- ============================================================================
insert into storage.buckets (id, name, public)
values ('feedback-attachments', 'feedback-attachments', false)
on conflict (id) do update set public = false;

drop policy if exists "feedback_attachments_select_own_or_owner" on storage.objects;
create policy "feedback_attachments_select_own_or_owner"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'feedback-attachments'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_owner_admin()
    )
  );

drop policy if exists "feedback_attachments_insert_own" on storage.objects;
create policy "feedback_attachments_insert_own"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'feedback-attachments'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "feedback_attachments_delete_own" on storage.objects;
create policy "feedback_attachments_delete_own"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'feedback-attachments'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ============================================================================
-- 4. 利用規約・プライバシーポリシー同意記録カラム（public.profiles）
-- ============================================================================
alter table public.profiles
  add column if not exists agreed_policy_version text;

alter table public.profiles
  add column if not exists agreed_policy_at timestamptz;
