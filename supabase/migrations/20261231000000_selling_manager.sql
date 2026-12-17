-- 34: Joseph Saracino becomes Sales Manager (with Stefano) while still covering his own states
-- (16 Dec 2026). A "selling manager" = role 'manager' with a territory: manager rights (team views,
-- reassigning, dashboards) plus his own My day and territory like an Account Executive.

-- 1. Records can be hand-assigned to an active AE OR to a manager who still covers states.
create or replace function public.assign_records(p_kind text, p_ids uuid[], p_rep uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  n int := 0;
  m int := 0;
  stamp jsonb;
begin
  if not public.can_write() then raise exception 'Not allowed'; end if;
  if p_kind not in ('contact', 'company') then raise exception 'Unknown kind'; end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 then return jsonb_build_object('n', 0, 'people', 0); end if;
  if not public.is_manager() and array_length(p_ids, 1) > 200 then raise exception 'Too many at once'; end if;
  if p_rep is not null and not exists (
    select 1 from public.profiles
    where id = p_rep and active
      and (role = 'rep' or (role = 'manager' and coalesce(trim(territory), '') <> ''))
  ) then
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
    update public.contacts set custom = case when p_rep is null
        then coalesce(custom, '{}'::jsonb) - 'assigned_to' - 'assigned_by' - 'assigned_at'
        else coalesce(custom, '{}'::jsonb) || jsonb_build_object('assigned_to', p_rep::text) || stamp end
      where company_id = any (p_ids) and deleted_at is null;
    get diagnostics m = row_count;
  end if;
  return jsonb_build_object('n', n, 'people', m);
end $function$;
