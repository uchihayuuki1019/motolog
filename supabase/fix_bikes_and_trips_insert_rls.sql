-- ============================================================================
-- MotoLog: 車両（bikes）・旅（trip_logs）新規登録時の RLS ポリシーエラー修正 SQL
-- ----------------------------------------------------------------------------
-- 原因:
--   bikes_select_own / trip_logs_select_own の RLS ポリシーが STABLE 関数
--   (can_access_bike / can_access_trip) 経由で自テーブルを SELECT していたため、
--   新規登録（INSERT ... RETURNING *）時に挿入直後の新規行が STABLE 関数の
--   スナップショットから見えず "new row violates row-level security policy" が発生していました。
--
-- 対策:
--   SELECT / UPDATE ポリシーの先頭に直接 auth.uid() = user_id を明記することで、
--   新規登録時の RETURNING 評価でも自テーブル再照会なしで即座に通過するようにします。
--   既存データは一切消さずに安全に適用できます（冪等構成）。
-- ============================================================================

-- 1. bikes テーブルの SELECT / UPDATE ポリシーを修正
drop policy if exists "bikes_select_own" on public.bikes;
create policy "bikes_select_own"
  on public.bikes for select
  to authenticated
  using (
    auth.uid() = user_id
    or public.is_bike_member(id)
    or public.can_view_bike_for_trip(id)
  );

drop policy if exists "bikes_update_own" on public.bikes;
create policy "bikes_update_own"
  on public.bikes for update
  to authenticated
  using (auth.uid() = user_id or public.is_bike_member(id))
  with check (auth.uid() = user_id or public.is_bike_member(id));

-- 2. trip_logs テーブルの SELECT / UPDATE ポリシーを修正
drop policy if exists "trip_logs_select_own" on public.trip_logs;
create policy "trip_logs_select_own"
  on public.trip_logs for select
  to authenticated
  using (
    auth.uid() = user_id
    or public.is_trip_member(id)
    or public.has_pending_trip_invite(id)
  );

drop policy if exists "trip_logs_update_own" on public.trip_logs;
create policy "trip_logs_update_own"
  on public.trip_logs for update
  to authenticated
  using (auth.uid() = user_id or public.is_trip_member(id))
  with check (auth.uid() = user_id or public.is_trip_member(id));
