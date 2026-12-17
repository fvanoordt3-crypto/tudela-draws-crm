-- 14 Dec 2026 (joe): sample requests need a manager's OK (mainly Stefano), and the app must notify
-- people: managers/admins when a request comes in, the rep when it is approved or declined.
-- * notifications: the in-app list behind the bell (one row per person), reusable for any approval.
-- * push_subscriptions: phones/computers that turned on notifications (free Web Push, no payload:
--   the phone asks the app what is new). Endpoints are readable through push_endpoints() only.
-- * sample_requests: the request as the rep wrote it, Pending until a manager approves or declines.
-- Safe to run more than once.

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (length(kind) <= 40),
  title text not null check (length(title) <= 200),
  body text check (body is null or length(body) <= 1000),
  href text check (href is null or length(href) <= 300),
  ref_id uuid,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifications_user on public.notifications (user_id, created_at desc);
create index if not exists notifications_unread on public.notifications (user_id) where read_at is null;
alter table public.notifications enable row level security;
drop policy if exists notifications_read on public.notifications;
create policy notifications_read on public.notifications for select to authenticated using (user_id = auth.uid());
drop policy if exists notifications_insert on public.notifications;
create policy notifications_insert on public.notifications for insert to authenticated with check (public.can_write() and created_by = auth.uid());
drop policy if exists notifications_update on public.notifications;
create policy notifications_update on public.notifications for update to authenticated using (user_id = auth.uid());
drop policy if exists notifications_delete on public.notifications;
create policy notifications_delete on public.notifications for delete to authenticated using (user_id = auth.uid());

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  endpoint text not null unique check (length(endpoint) <= 1000),
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
drop policy if exists push_own on public.push_subscriptions;
create policy push_own on public.push_subscriptions for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Where to knock for these people (the knock carries no content: the device then reads its own notifications).
create or replace function public.push_endpoints(uids uuid[]) returns setof text
language sql stable security definer set search_path = public as $$
  select endpoint from public.push_subscriptions where user_id = any(uids) and public.can_write()
$$;
-- A device that unsubscribed or was reset: forget its endpoint.
create or replace function public.drop_push_endpoint(ep text) returns void
language sql security definer set search_path = public as $$
  delete from public.push_subscriptions where endpoint = ep and public.can_write()
$$;
revoke execute on function public.push_endpoints(uuid[]) from public, anon;
revoke execute on function public.drop_push_endpoint(text) from public, anon;
grant execute on function public.push_endpoints(uuid[]) to authenticated;
grant execute on function public.drop_push_endpoint(text) to authenticated;

create table if not exists public.sample_requests (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles(id) default auth.uid(),
  company_id uuid references public.companies(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  deal_id uuid references public.deals(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  draft jsonb not null,
  summary text check (summary is null or length(summary) <= 2000),
  activity_id uuid references public.activities(id) on delete set null,
  task_id uuid references public.tasks(id) on delete set null,
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  sent_via text,
  created_at timestamptz not null default now()
);
create index if not exists sample_requests_pending on public.sample_requests (created_at) where status = 'pending';
alter table public.sample_requests enable row level security;
drop policy if exists sample_requests_read on public.sample_requests;
create policy sample_requests_read on public.sample_requests for select to authenticated using (created_by = auth.uid() or public.is_manager());
drop policy if exists sample_requests_insert on public.sample_requests;
create policy sample_requests_insert on public.sample_requests for insert to authenticated with check (public.can_write() and created_by = auth.uid());
drop policy if exists sample_requests_update on public.sample_requests;
create policy sample_requests_update on public.sample_requests for update to authenticated using (public.is_manager());
