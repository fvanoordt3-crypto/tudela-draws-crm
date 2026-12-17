-- Calendar feed: tasks with a time of day show at that time (30 minutes) instead of as all-day items.
drop function if exists public.calendar_feed(uuid);
create function public.calendar_feed(p_token uuid)
returns table (uid text, day date, title text, details text, contact_id uuid, start_at timestamptz)
language sql stable security definer set search_path = public as $$
  with u as (
    select t.user_id from public.calendar_tokens t join public.profiles p on p.id = t.user_id
    where t.token = p_token and p.active
  )
  select 'c-' || c.id::text, c.next_step_at,
         coalesce(nullif(c.next_step, ''), 'Follow up') || ': ' || c.full_name || coalesce(' (' || c.company_name || ')', ''),
         concat_ws(E'\n', c.mobile, c.phone, c.email), c.id, null::timestamptz
  from public.contacts c, u
  where c.owner_id = u.user_id and c.deleted_at is null and c.next_step_at is not null
    and c.next_step_at >= current_date - 30 and c.next_step_at <= current_date + 180
  union all
  select 't-' || k.id::text, (k.due_at at time zone 'America/Lima')::date,
         k.title || case when c.full_name is not null and position(c.full_name in k.title) = 0 then ': ' || c.full_name else '' end,
         concat_ws(E'\n', c.mobile, c.phone, c.email), k.contact_id, k.due_at
  from public.tasks k left join public.contacts c on c.id = k.contact_id, u
  where k.assignee_id = u.user_id and k.status = 'open' and k.due_at is not null
    and k.due_at >= now() - interval '30 days' and k.due_at <= now() + interval '180 days'
$$;
revoke execute on function public.calendar_feed(uuid) from public;
grant execute on function public.calendar_feed(uuid) to anon, authenticated;
