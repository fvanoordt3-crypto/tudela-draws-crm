-- 11 Dec 2026: any rep may hand a contact or company to any active rep (joe: reps agree between
-- themselves who works which client, e.g. David and Joseph in the same area).
-- The territory rule still decides by default; a hand pick (custom.assigned_to) wins over it.
-- This function changes ONLY who it is assigned to (+ who passed it and when), never other details,
-- so reps still can't edit a colleague's contact fields. Every change lands in the audit log.
-- Safe to run more than once.

drop function if exists public.assign_records(text, uuid[], uuid);
create or replace function public.assign_records(p_kind text, p_ids uuid[], p_rep uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  n int := 0;
  m int := 0;
  stamp jsonb;
begin
  if not public.can_write() then raise exception 'Not allowed'; end if;
  if p_kind not in ('contact', 'company') then raise exception 'Unknown kind'; end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 then return jsonb_build_object('n', 0, 'people', 0); end if;
  -- Reps hand over what they ticked (up to 200); managers/admin also move whole filtered lists.
  if not public.is_manager() and array_length(p_ids, 1) > 200 then raise exception 'Too many at once'; end if;
  if p_rep is not null and not exists (select 1 from public.profiles where id = p_rep and role = 'rep' and active) then
    raise exception 'Records can only be assigned to an active rep';
  end if;
  stamp := jsonb_build_object('assigned_by', auth.uid()::text, 'assigned_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));

  if p_kind = 'contact' then
    update public.contacts set custom = case when p_rep is null
        then coalesce(custom, '{}'::jsonb) - 'assigned_to' - 'assigned_by' - 'assigned_at'
        else coalesce(custom, '{}'::jsonb) || jsonb_build_object('assigned_to', p_rep::text) || stamp end
      where id = any (p_ids) and deleted_at is null;
    get diagnostics n = row_count;
  else
    update public.companies set custom = case when p_rep is null
        then coalesce(custom, '{}'::jsonb) - 'assigned_to' - 'assigned_by' - 'assigned_at'
        else coalesce(custom, '{}'::jsonb) || jsonb_build_object('assigned_to', p_rep::text) || stamp end
      where id = any (p_ids) and deleted_at is null;
    get diagnostics n = row_count;
    -- The people who work at the account go with it.
    update public.contacts set custom = case when p_rep is null
        then coalesce(custom, '{}'::jsonb) - 'assigned_to' - 'assigned_by' - 'assigned_at'
        else coalesce(custom, '{}'::jsonb) || jsonb_build_object('assigned_to', p_rep::text) || stamp end
      where company_id = any (p_ids) and deleted_at is null;
    get diagnostics m = row_count;
  end if;
  return jsonb_build_object('n', n, 'people', m);
end $$;
revoke execute on function public.assign_records(text, uuid[], uuid) from public, anon;
grant execute on function public.assign_records(text, uuid[], uuid) to authenticated;

notify pgrst, 'reload schema';
