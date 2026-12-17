-- Calendar feed: each rep subscribes once (iPhone, Google or Outlook calendar)
-- and their CRM follow-ups and tasks show up in their own calendar.

create table public.calendar_tokens (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);
alter table public.calendar_tokens enable row level security;
create policy calendar_tokens_own on public.calendar_tokens for select to authenticated using (user_id = auth.uid());

-- The signed-in user's private feed token (created on first use); p_reset makes a new one.
create or replace function public.my_calendar_token(p_reset boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  if auth.uid() is null then return null; end if;
  if p_reset then delete from public.calendar_tokens where user_id = auth.uid(); end if;
  insert into public.calendar_tokens (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  select token into t from public.calendar_tokens where user_id = auth.uid();
  return t;
end $$;
revoke execute on function public.my_calendar_token(boolean) from public, anon;
grant execute on function public.my_calendar_token(boolean) to authenticated;

-- Feed rows for a token: the rep's open tasks and contact follow-ups.
create or replace function public.calendar_feed(p_token uuid)
returns table (uid text, day date, title text, details text, contact_id uuid)
language sql stable security definer set search_path = public as $$
  with u as (
    select t.user_id from public.calendar_tokens t join public.profiles p on p.id = t.user_id
    where t.token = p_token and p.active
  )
  select 'c-' || c.id::text, c.next_step_at,
         coalesce(nullif(c.next_step, ''), 'Follow up') || ': ' || c.full_name || coalesce(' (' || c.company_name || ')', ''),
         concat_ws(E'\n', c.mobile, c.phone, c.email), c.id
  from public.contacts c, u
  where c.owner_id = u.user_id and c.deleted_at is null and c.next_step_at is not null
    and c.next_step_at >= current_date - 30 and c.next_step_at <= current_date + 180
  union all
  select 't-' || k.id::text, (k.due_at at time zone 'America/Lima')::date,
         k.title || coalesce(': ' || c.full_name, ''),
         concat_ws(E'\n', c.mobile, c.phone, c.email), k.contact_id
  from public.tasks k left join public.contacts c on c.id = k.contact_id, u
  where k.assignee_id = u.user_id and k.status = 'open' and k.due_at is not null
    and k.due_at >= now() - interval '30 days' and k.due_at <= now() + interval '180 days'
$$;
revoke execute on function public.calendar_feed(uuid) from public;
grant execute on function public.calendar_feed(uuid) to anon, authenticated;
