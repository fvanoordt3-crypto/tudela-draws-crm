-- Email campaigns: templates, campaigns, one row per recipient, and the do-not-email list.

create table public.campaign_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'general',
  subject text not null default '',
  body text not null default '',
  shared boolean not null default true,
  owner_id uuid not null references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  subject text not null default '',
  body text not null default '',
  segment jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'sending', 'sent')),
  owner_id uuid not null references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create table public.campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  contact_id uuid references public.contacts (id) on delete set null,
  email text not null,
  first_name text,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'skipped')),
  error text,
  token uuid not null default gen_random_uuid(),
  sent_at timestamptz
);
create index campaign_recipients_campaign on public.campaign_recipients (campaign_id, status);
create unique index campaign_recipients_token on public.campaign_recipients (token);
create index campaign_recipients_contact on public.campaign_recipients (contact_id, sent_at desc);

create table public.email_optouts (
  email text primary key check (email = lower(email)),
  reason text,
  created_at timestamptz not null default now()
);

alter table public.campaign_templates enable row level security;
alter table public.campaigns enable row level security;
alter table public.campaign_recipients enable row level security;
alter table public.email_optouts enable row level security;

create policy tpl_read on public.campaign_templates for select to authenticated using (public.my_role() is not null and (shared or owner_id = auth.uid() or public.is_manager()));
create policy tpl_write on public.campaign_templates for all to authenticated
  using (public.my_role() in ('admin', 'manager', 'rep') and (owner_id = auth.uid() or public.is_manager()))
  with check (public.my_role() in ('admin', 'manager', 'rep') and (owner_id = auth.uid() or public.is_manager()));

create policy camp_read on public.campaigns for select to authenticated using (public.my_role() is not null and (owner_id = auth.uid() or public.is_manager()));
create policy camp_write on public.campaigns for all to authenticated
  using (public.my_role() in ('admin', 'manager', 'rep') and (owner_id = auth.uid() or public.is_manager()))
  with check (public.my_role() in ('admin', 'manager', 'rep') and (owner_id = auth.uid() or public.is_manager()));

create policy rcpt_read on public.campaign_recipients for select to authenticated
  using (exists (select 1 from public.campaigns c where c.id = campaign_id and (c.owner_id = auth.uid() or public.is_manager())));
create policy rcpt_write on public.campaign_recipients for all to authenticated
  using (exists (select 1 from public.campaigns c where c.id = campaign_id and (c.owner_id = auth.uid() or public.is_manager())))
  with check (exists (select 1 from public.campaigns c where c.id = campaign_id and (c.owner_id = auth.uid() or public.is_manager())));

create policy optout_read on public.email_optouts for select to authenticated using (public.my_role() is not null);
create policy optout_add on public.email_optouts for insert to authenticated with check (public.my_role() in ('admin', 'manager', 'rep'));

-- One-click unsubscribe: anyone holding the recipient's private link can opt that address out. Nothing else.
create or replace function public.unsubscribe_by_token(p_token uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_email text;
begin
  select email into v_email from public.campaign_recipients where token = p_token;
  if v_email is null then return null; end if;
  insert into public.email_optouts (email, reason) values (lower(v_email), 'unsubscribed from a campaign') on conflict (email) do nothing;
  return v_email;
end $$;
revoke execute on function public.unsubscribe_by_token(uuid) from public;
grant execute on function public.unsubscribe_by_token(uuid) to anon, authenticated;
