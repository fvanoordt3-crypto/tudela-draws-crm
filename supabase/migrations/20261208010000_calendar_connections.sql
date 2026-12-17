-- Connect a rep's own Google or Microsoft (Outlook / 365) account by signing in once.
-- Used to read their calendar onto My Day instantly, put meetings scheduled in the CRM
-- straight into their calendar (with an invite to the contact) and send email from their mailbox.
-- The refresh token is encrypted by the app (AES-GCM, key only in hosting settings), so even
-- the rep's own browser can't use it. Only the rep can see or change their own row.
create table if not exists public.calendar_connections (
  user_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  provider text not null check (provider in ('google', 'microsoft')),
  account_email text,
  refresh_token_enc text not null,
  scopes text not null default '',
  status text not null default 'ok' check (status in ('ok', 'error')),
  last_ok_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.calendar_connections enable row level security;
drop policy if exists calendar_connections_own on public.calendar_connections;
create policy calendar_connections_own on public.calendar_connections
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.calendar_connections from anon;

-- Admins and managers can see WHO is connected (never the token) for beta support.
create or replace function public.calendar_connection_status()
returns table (user_id uuid, provider text, account_email text, status text, last_ok_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.user_id, c.provider, c.account_email, c.status, c.last_ok_at
  from public.calendar_connections c
  where exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'manager') and p.active)
$$;
revoke execute on function public.calendar_connection_status() from public;
grant execute on function public.calendar_connection_status() to authenticated;

-- A follow-up already put straight into the rep's calendar is left out of the subscribe feed,
-- so it never shows twice.
alter table public.tasks add column if not exists external_event_id text;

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
  where k.assignee_id = u.user_id and k.status = 'open' and k.due_at is not null and k.external_event_id is null
    and k.due_at >= now() - interval '30 days' and k.due_at <= now() + interval '180 days'
$$;
revoke execute on function public.calendar_feed(uuid) from public;
grant execute on function public.calendar_feed(uuid) to anon, authenticated;
