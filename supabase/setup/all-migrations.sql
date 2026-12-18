-- ===== 20261202000000_init.sql =====
-- Tudela Draws CRM: initial schema (Phase 1 MVP)
-- Companies, contacts with employment history, activities, tasks, imports,
-- email check cache, ownership conflicts, job change alerts, audit log.
-- Access rules are enforced here with row-level security (RLS), so a bug in
-- the screens can never show or change data a user is not allowed to touch.

create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Immutable unaccent wrapper so it can be used in indexes and generated columns.
create or replace function public.fold(t text) returns text
language sql immutable parallel safe set search_path = public, extensions as $$
  select lower(regexp_replace(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(t, '')), '\s+', ' ', 'g'))
$$;

-- ---------------------------------------------------------------------------
-- Users and roles
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role text not null default 'rep' check (role in ('admin', 'manager', 'rep', 'viewer')),
  locale text not null default 'it' check (locale in ('it', 'en')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active
$$;

create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('admin', 'manager'), false)
$$;

create or replace function public.can_write() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('admin', 'manager', 'rep'), false)
$$;

-- New sign-ups get a profile. The very first user becomes admin.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    case when exists (select 1 from public.profiles) then 'rep' else 'admin' end
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- Only admins may change roles or deactivate users.
create or replace function public.guard_profile_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.role is distinct from old.role or new.active is distinct from old.active or new.email is distinct from old.email)
     and auth.uid() is not null -- the SQL editor and server-side admin tasks run without a user
     and coalesce(public.my_role(), '') <> 'admin' then
    raise exception 'Only an admin can change roles, email or active status';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_guard before update on public.profiles
for each row execute function public.guard_profile_update();

-- ---------------------------------------------------------------------------
-- Shared trigger: stamps owner, created_by, updated_by, updated_at
-- ---------------------------------------------------------------------------

create or replace function public.stamp_row() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    new.created_at := coalesce(new.created_at, now());
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Companies
-- ---------------------------------------------------------------------------

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  name_key text generated always as (public.fold(name)) stored,
  trading_name text,
  vat_number text,
  website text,
  domain text,
  channel text check (channel in ('distributor', 'gdo', 'deli', 'horeca', 'wholesaler', 'export_importer', 'broker', 'other')),
  account_type text not null default 'prospect' check (account_type in ('prospect', 'customer', 'partner', 'former_customer')),
  tier text check (tier in ('a', 'b', 'c')),
  address text,
  city text,
  province text check (province ~ '^[A-Z]{2}$'),
  country text not null default 'IT',
  parent_id uuid references public.companies (id) on delete set null,
  wholesaler_id uuid references public.companies (id) on delete set null,
  owner_id uuid not null references public.profiles (id),
  notes text,
  custom jsonb not null default '{}',
  deleted_at timestamptz,
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index companies_vat_unique on public.companies (vat_number) where vat_number is not null and deleted_at is null;
create index companies_name_trgm on public.companies using gin (name_key extensions.gin_trgm_ops);
create index companies_owner on public.companies (owner_id);
create trigger companies_stamp before insert or update on public.companies for each row execute function public.stamp_row();

-- ---------------------------------------------------------------------------
-- Contacts
-- ---------------------------------------------------------------------------

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  first_name text not null default '',
  last_name text not null default '',
  full_name text generated always as (trim(first_name || ' ' || last_name)) stored,
  search_text text generated always as (
    public.fold(first_name || ' ' || last_name || ' ' || coalesce(email, '') || ' ' || coalesce(company_name, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(mobile, ''))
  ) stored,
  email text check (email = lower(email)),
  email_status text not null default 'unchecked' check (email_status in ('unchecked', 'valid', 'risky', 'invalid', 'bounced')),
  email_reason text,
  email_checked_at timestamptz,
  email_personal text check (email_personal = lower(email_personal)),
  phone text,
  mobile text,
  linkedin_url text,
  job_title text,
  company_id uuid references public.companies (id) on delete set null,
  company_name text, -- copy of the company name for fast lists and matching
  language text not null default 'it',
  status text not null default 'new' check (status in ('new', 'contacted', 'qualified', 'customer', 'former_customer', 'not_interested')),
  relationship text check (relationship in ('cold', 'warm', 'hot', 'champion')),
  buying_role text check (buying_role in ('decision_maker', 'influencer', 'buyer', 'user', 'gatekeeper')),
  channel text check (channel in ('distributor', 'gdo', 'deli', 'horeca', 'wholesaler', 'export_importer', 'broker', 'other')),
  city text,
  province text check (province ~ '^[A-Z]{2}$'),
  tags text[] not null default '{}',
  lead_source text,
  lawful_basis text not null default 'legitimate_interest' check (lawful_basis in ('legitimate_interest', 'consent', 'contract')),
  do_not_contact boolean not null default false,
  source_detail text, -- e.g. "Import: giulia_clienti.xlsx, row 14"
  owner_id uuid not null references public.profiles (id),
  last_contacted_at timestamptz,
  next_step text,
  next_step_at date,
  custom jsonb not null default '{}',
  import_batch_id uuid,
  deleted_at timestamptz,
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contacts_has_name check (length(trim(first_name || last_name)) > 0)
);

create unique index contacts_email_unique on public.contacts (email) where email is not null and deleted_at is null;
create index contacts_search_trgm on public.contacts using gin (search_text extensions.gin_trgm_ops);
create index contacts_owner on public.contacts (owner_id) where deleted_at is null;
create index contacts_company on public.contacts (company_id);
create index contacts_next_step on public.contacts (owner_id, next_step_at) where deleted_at is null;
create index contacts_phone on public.contacts (phone) where phone is not null;
create index contacts_mobile on public.contacts (mobile) where mobile is not null;
create trigger contacts_stamp before insert or update on public.contacts for each row execute function public.stamp_row();

-- Keep company_name in step with the linked company.
create or replace function public.sync_contact_company_name() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.company_id is not null and (tg_op = 'INSERT' or new.company_id is distinct from old.company_id) then
    select name into new.company_name from public.companies where id = new.company_id;
  end if;
  return new;
end $$;
create trigger contacts_company_name before insert or update on public.contacts for each row execute function public.sync_contact_company_name();

-- Reps who also know a contact owned by someone else (from imports).
create table public.contact_known_by (
  contact_id uuid not null references public.contacts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (contact_id, user_id)
);

-- Employment history: closed and opened when a job change is confirmed.
create table public.contact_employments (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts (id) on delete cascade,
  company_id uuid references public.companies (id) on delete set null,
  company_name text not null,
  title text,
  start_date date,
  end_date date,
  source text not null default 'manual',
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index contact_employments_contact on public.contact_employments (contact_id);

-- ---------------------------------------------------------------------------
-- Activities and tasks
-- ---------------------------------------------------------------------------

create table public.activities (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('call', 'visit', 'meeting', 'email', 'message', 'note')),
  occurred_at timestamptz not null default now(),
  duration_min int check (duration_min >= 0),
  outcome text check (outcome in ('reached', 'no_answer', 'callback', 'meeting_set', 'order', 'not_interested')),
  subject text,
  body text,
  private boolean not null default false,
  contact_id uuid references public.contacts (id) on delete cascade,
  company_id uuid references public.companies (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) default auth.uid(),
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index activities_contact on public.activities (contact_id, occurred_at desc);
create index activities_owner on public.activities (owner_id, occurred_at desc);
create trigger activities_stamp before insert or update on public.activities for each row execute function public.stamp_row();

-- Logging a call or visit updates the contact's "last contacted" date.
create or replace function public.touch_last_contacted() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.contact_id is not null and new.type <> 'note' then
    update public.contacts set last_contacted_at = greatest(coalesce(last_contacted_at, new.occurred_at), new.occurred_at)
    where id = new.contact_id;
  end if;
  return new;
end $$;
create trigger activities_touch after insert on public.activities for each row execute function public.touch_last_contacted();

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  due_at timestamptz,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  kind text not null default 'follow_up' check (kind in ('follow_up', 'call', 'visit', 'email', 'reconnect', 'find_replacement', 'other')),
  assignee_id uuid not null references public.profiles (id) default auth.uid(),
  contact_id uuid references public.contacts (id) on delete cascade,
  company_id uuid references public.companies (id) on delete cascade,
  completed_at timestamptz,
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tasks_assignee on public.tasks (assignee_id, status, due_at);
create trigger tasks_stamp before insert or update on public.tasks for each row execute function public.stamp_row();

-- ---------------------------------------------------------------------------
-- Imports, email checks, conflicts, alerts
-- ---------------------------------------------------------------------------

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) default auth.uid(),
  file_name text not null,
  header_signature text,
  mapping jsonb not null default '[]',
  stats jsonb not null default '{}',
  created_contact_ids uuid[] not null default '{}',
  updated_contact_ids uuid[] not null default '{}',
  previous_values jsonb not null default '{}', -- contact id -> values before the import, for undo
  status text not null default 'committed' check (status in ('committed', 'undone')),
  created_at timestamptz not null default now(),
  undone_at timestamptz
);
alter table public.contacts add constraint contacts_import_batch_fk foreign key (import_batch_id) references public.import_batches (id) on delete set null;

-- Remembered column mapping per rep and file layout, so re-uploads skip mapping.
create table public.import_mappings (
  owner_id uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  header_signature text not null,
  mapping jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (owner_id, header_signature)
);

-- Cache of email checks: each address is checked once every 90 days.
create table public.email_checks (
  email text primary key check (email = lower(email)),
  status text not null check (status in ('unchecked', 'valid', 'risky', 'invalid', 'bounced')),
  reason text,
  suggestion text,
  checked_at timestamptz not null default now()
);

create table public.ownership_conflicts (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts (id) on delete cascade,
  claimed_by uuid not null references public.profiles (id) default auth.uid(),
  current_owner uuid not null references public.profiles (id),
  import_batch_id uuid references public.import_batches (id) on delete set null,
  status text not null default 'open' check (status in ('open', 'kept', 'transferred')),
  resolved_by uuid references public.profiles (id),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (contact_id, claimed_by)
);

create table public.job_change_alerts (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts (id) on delete cascade,
  source text not null check (source in ('bounce', 'auto_reply', 'email_domain', 'rep', 'provider')),
  detail text,
  confidence text not null default 'medium' check (confidence in ('low', 'medium', 'high')),
  status text not null default 'open' check (status in ('open', 'confirmed', 'dismissed')),
  created_by uuid references public.profiles (id) default auth.uid(),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index job_change_alerts_open on public.job_change_alerts (contact_id) where status = 'open';

-- ---------------------------------------------------------------------------
-- Audit log: every insert, update and delete on business tables
-- ---------------------------------------------------------------------------

create table public.audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  record_id uuid,
  action text not null,
  changed_by uuid,
  changed_at timestamptz not null default now(),
  old_values jsonb,
  new_values jsonb
);
create index audit_log_record on public.audit_log (table_name, record_id, changed_at desc);

create or replace function public.audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  o jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  n jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  k text;
begin
  if tg_op = 'UPDATE' then
    -- store only the fields that changed
    for k in select jsonb_object_keys(n) loop
      if o -> k = n -> k then o := o - k; n := n - k; end if;
    end loop;
    -- generated and bookkeeping columns alone are not a real change
    if (n - 'updated_at' - 'updated_by' - 'search_text' - 'full_name' - 'name_key') = '{}'::jsonb then
      return null;
    end if;
  end if;
  insert into public.audit_log (table_name, record_id, action, changed_by, old_values, new_values)
  values (tg_table_name, case when tg_op = 'DELETE' then old.id else new.id end, lower(tg_op), auth.uid(), o, n);
  return null;
end $$;

create trigger companies_audit after insert or update or delete on public.companies for each row execute function public.audit();
create trigger contacts_audit after insert or update or delete on public.contacts for each row execute function public.audit();
create trigger activities_audit after insert or update or delete on public.activities for each row execute function public.audit();
create trigger tasks_audit after insert or update or delete on public.tasks for each row execute function public.audit();
create trigger profiles_audit after update on public.profiles for each row execute function public.audit();

-- ---------------------------------------------------------------------------
-- Row-level security
-- Assumption (to confirm with joe): everyone sees every company and contact and
-- who owns it, to avoid duplicates; private notes are visible only to their
-- author and managers. Reps edit only their own records; managers edit all.
-- Nobody hard-deletes from the app: records are archived (deleted_at).
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.companies enable row level security;
alter table public.contacts enable row level security;
alter table public.contact_known_by enable row level security;
alter table public.contact_employments enable row level security;
alter table public.activities enable row level security;
alter table public.tasks enable row level security;
alter table public.import_batches enable row level security;
alter table public.import_mappings enable row level security;
alter table public.email_checks enable row level security;
alter table public.ownership_conflicts enable row level security;
alter table public.job_change_alerts enable row level security;
alter table public.audit_log enable row level security;

create policy profiles_read on public.profiles for select to authenticated using (true);
create policy profiles_update_self on public.profiles for update to authenticated using (id = auth.uid() or public.my_role() = 'admin');

create policy companies_read on public.companies for select to authenticated
  using (public.my_role() is not null and (deleted_at is null or public.is_manager()));
create policy companies_insert on public.companies for insert to authenticated
  with check (public.can_write() and (owner_id = auth.uid() or public.is_manager()));
create policy companies_update on public.companies for update to authenticated
  using (public.can_write() and (owner_id = auth.uid() or public.is_manager()))
  with check (owner_id = auth.uid() or public.is_manager());

create policy contacts_read on public.contacts for select to authenticated
  using (public.my_role() is not null and (deleted_at is null or public.is_manager()));
create policy contacts_insert on public.contacts for insert to authenticated
  with check (public.can_write() and (owner_id = auth.uid() or public.is_manager()));
create policy contacts_update on public.contacts for update to authenticated
  using (public.can_write() and (owner_id = auth.uid() or public.is_manager()))
  with check (owner_id = auth.uid() or public.is_manager());

create policy known_by_read on public.contact_known_by for select to authenticated using (public.my_role() is not null);
create policy known_by_insert on public.contact_known_by for insert to authenticated with check (public.can_write() and user_id = auth.uid());
create policy known_by_delete on public.contact_known_by for delete to authenticated using (user_id = auth.uid() or public.is_manager());

create policy employments_read on public.contact_employments for select to authenticated using (public.my_role() is not null);
create policy employments_write on public.contact_employments for insert to authenticated
  with check (public.can_write() and exists (select 1 from public.contacts c where c.id = contact_id and (c.owner_id = auth.uid() or public.is_manager())));
create policy employments_update on public.contact_employments for update to authenticated
  using (exists (select 1 from public.contacts c where c.id = contact_id and (c.owner_id = auth.uid() or public.is_manager())));

create policy activities_read on public.activities for select to authenticated
  using (public.my_role() is not null and (not private or owner_id = auth.uid() or public.is_manager()));
create policy activities_insert on public.activities for insert to authenticated
  with check (public.can_write() and owner_id = auth.uid());
create policy activities_update on public.activities for update to authenticated
  using (owner_id = auth.uid() or public.is_manager());

create policy tasks_read on public.tasks for select to authenticated using (public.my_role() is not null);
create policy tasks_insert on public.tasks for insert to authenticated with check (public.can_write());
create policy tasks_update on public.tasks for update to authenticated
  using (assignee_id = auth.uid() or created_by = auth.uid() or public.is_manager());

create policy batches_rw on public.import_batches for all to authenticated
  using (owner_id = auth.uid() or public.is_manager())
  with check (public.can_write() and owner_id = auth.uid());

create policy mappings_rw on public.import_mappings for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create policy email_checks_read on public.email_checks for select to authenticated using (public.my_role() is not null);
create policy email_checks_write on public.email_checks for insert to authenticated with check (public.can_write());
create policy email_checks_update on public.email_checks for update to authenticated using (public.can_write());

create policy conflicts_read on public.ownership_conflicts for select to authenticated
  using (claimed_by = auth.uid() or current_owner = auth.uid() or public.is_manager());
create policy conflicts_insert on public.ownership_conflicts for insert to authenticated
  with check (public.can_write() and claimed_by = auth.uid());
create policy conflicts_resolve on public.ownership_conflicts for update to authenticated using (public.is_manager());

create policy alerts_read on public.job_change_alerts for select to authenticated using (public.my_role() is not null);
create policy alerts_insert on public.job_change_alerts for insert to authenticated with check (public.can_write());
create policy alerts_update on public.job_change_alerts for update to authenticated
  using (public.is_manager() or exists (select 1 from public.contacts c where c.id = contact_id and c.owner_id = auth.uid()));

create policy audit_read on public.audit_log for select to authenticated using (public.is_manager());

-- ---------------------------------------------------------------------------
-- Functions the app calls
-- ---------------------------------------------------------------------------

-- Live duplicate warning while typing a new contact (quick add).
create or replace function public.find_similar_contacts(
  p_first text, p_last text, p_email text default null, p_phone text default null, p_company text default null
) returns table (id uuid, full_name text, company_name text, email text, owner_id uuid, owner_name text, reason text, score real)
language sql stable set search_path = public, extensions as $$
  with q as (select public.fold(coalesce(p_first, '') || ' ' || coalesce(p_last, '')) as name)
  select c.id, c.full_name, c.company_name, c.email, c.owner_id, p.full_name, r.reason, r.score
  from public.contacts c
  join public.profiles p on p.id = c.owner_id
  cross join q
  cross join lateral (
    select case
      when p_email is not null and p_email <> '' and (c.email = lower(p_email) or c.email_personal = lower(p_email)) then 'email'
      when p_phone is not null and length(regexp_replace(p_phone, '\D', '', 'g')) >= 8 and (c.phone = p_phone or c.mobile = p_phone) then 'phone'
      else 'name'
    end as reason,
    similarity(public.fold(c.full_name), q.name) as score
  ) r
  where c.deleted_at is null
    and (
      r.reason <> 'name'
      or (length(trim(q.name)) >= 3 and public.fold(c.full_name) % q.name and similarity(public.fold(c.full_name), q.name) > 0.45)
    )
  order by (r.reason <> 'name') desc, r.score desc
  limit 5
$$;

-- Fast search across contacts and companies.
create or replace function public.search_all(q text)
returns table (kind text, id uuid, title text, subtitle text, score real)
language sql stable set search_path = public, extensions as $$
  (select 'contact', c.id, c.full_name, coalesce(c.company_name, c.email, ''), word_similarity(public.fold(q), c.search_text)
   from public.contacts c
   where c.deleted_at is null and (c.search_text like '%' || public.fold(q) || '%' or public.fold(q) <% c.search_text)
   order by 5 desc limit 10)
  union all
  (select 'company', co.id, co.name, coalesce(co.city, ''), word_similarity(public.fold(q), co.name_key)
   from public.companies co
   where co.deleted_at is null and (co.name_key like '%' || public.fold(q) || '%' or public.fold(q) <% co.name_key or co.vat_number = q)
   order by 5 desc limit 10)
$$;

-- Bulk reassignment when a rep leaves (managers only; RLS still applies).
create or replace function public.reassign_records(p_from uuid, p_to uuid) returns int
language plpgsql security invoker set search_path = public as $$
declare n int;
begin
  if not public.is_manager() then raise exception 'Only managers can reassign records'; end if;
  update public.contacts set owner_id = p_to where owner_id = p_from and deleted_at is null;
  get diagnostics n = row_count;
  update public.companies set owner_id = p_to where owner_id = p_from and deleted_at is null;
  update public.tasks set assignee_id = p_to where assignee_id = p_from and status = 'open';
  return n;
end $$;

-- Any rep can report a bounce, even for a contact another rep owns: only the
-- email status changes, nothing else on the record.
create or replace function public.mark_email_bounced(p_email text)
returns table (id uuid, owner_id uuid)
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_write() then raise exception 'not allowed'; end if;
  return query
    update public.contacts c
       set email_status = 'bounced', email_reason = 'bounced', email_checked_at = now()
     where c.email = lower(p_email) and c.deleted_at is null
    returning c.id, c.owner_id;
end $$;

grant execute on function public.mark_email_bounced(text) to authenticated;
grant execute on function public.find_similar_contacts(text, text, text, text, text) to authenticated;
grant execute on function public.search_all(text) to authenticated;
grant execute on function public.reassign_records(uuid, uuid) to authenticated;

-- ===== 20261202000100_lock_functions.sql =====
-- Tighten who may call database functions through the API (Supabase security advisor).
-- Trigger functions are never called directly. Role helpers and app functions are
-- for signed-in users only, never for anonymous visitors.

revoke execute on function public.audit() from public, anon, authenticated;
revoke execute on function public.guard_profile_update() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.touch_last_contacted() from public, anon, authenticated;
revoke execute on function public.stamp_row() from public, anon, authenticated;
revoke execute on function public.sync_contact_company_name() from public, anon, authenticated;

revoke execute on function public.my_role() from public, anon;
revoke execute on function public.is_manager() from public, anon;
revoke execute on function public.can_write() from public, anon;
revoke execute on function public.mark_email_bounced(text) from public, anon;
revoke execute on function public.find_similar_contacts(text, text, text, text, text) from public, anon;
revoke execute on function public.search_all(text) from public, anon;
revoke execute on function public.reassign_records(uuid, uuid) from public, anon;

grant execute on function public.my_role() to authenticated;
grant execute on function public.is_manager() to authenticated;
grant execute on function public.can_write() to authenticated;

-- ===== 20261202000200_us_team_and_shows.sql =====
-- Fit the CRM to the US sales team (interviews with David, Mauricio, Michele
-- and Joseph, 2 Dec 2026):
--   * categories and statuses in the team's own words
--   * US defaults (English, country US, states in the "province" column)
--   * ride-alongs and trade shows as activity types
--   * trade shows: plan, budget, and the leads captured at each show

-- Categories ---------------------------------------------------------------
alter table public.companies drop constraint if exists companies_channel_check;
alter table public.contacts drop constraint if exists contacts_channel_check;

update public.companies set channel = case channel
  when 'gdo' then 'retail_chain' when 'deli' then 'specialty_retail' when 'horeca' then 'food_service'
  when 'wholesaler' then 'distributor' when 'export_importer' then 'importer' else channel end
where channel in ('gdo', 'deli', 'horeca', 'wholesaler', 'export_importer');
update public.contacts set channel = case channel
  when 'gdo' then 'retail_chain' when 'deli' then 'specialty_retail' when 'horeca' then 'food_service'
  when 'wholesaler' then 'distributor' when 'export_importer' then 'importer' else channel end
where channel in ('gdo', 'deli', 'horeca', 'wholesaler', 'export_importer');

alter table public.companies add constraint companies_channel_check check (channel in
  ('distributor', 'broker', 'retail_chain', 'specialty_retail', 'food_service', 'caterer', 'manufacturer', 'importer', 'other'));
alter table public.contacts add constraint contacts_channel_check check (channel in
  ('distributor', 'broker', 'retail_chain', 'specialty_retail', 'food_service', 'caterer', 'manufacturer', 'importer', 'other'));

-- Statuses: prospect (to reach out to), lead (showed interest), client --------
alter table public.contacts drop constraint if exists contacts_status_check;
update public.contacts set status = case status
  when 'new' then 'prospect' when 'contacted' then 'prospect' when 'qualified' then 'lead'
  when 'customer' then 'client' when 'former_customer' then 'former_client' else status end
where status in ('new', 'contacted', 'qualified', 'customer', 'former_customer');
alter table public.contacts alter column status set default 'prospect';
alter table public.contacts add constraint contacts_status_check check (status in
  ('prospect', 'lead', 'client', 'former_client', 'not_interested'));

-- Activity types -----------------------------------------------------------
alter table public.activities drop constraint if exists activities_type_check;
alter table public.activities add constraint activities_type_check check (type in
  ('call', 'visit', 'ride_along', 'trade_show', 'meeting', 'email', 'message', 'note'));

-- US defaults --------------------------------------------------------------
alter table public.profiles alter column locale set default 'en';
alter table public.contacts alter column language set default 'it'; -- 'it' = Spanish slot for Tudela Draws
alter table public.companies alter column country set default 'PE';
update public.profiles set locale = 'en' where locale = 'it';
-- Each rep's territory (West, Texas & South, Northeast, Midwest), for filters and reports.
alter table public.profiles add column if not exists territory text;

-- Trade shows --------------------------------------------------------------
create table public.trade_shows (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  kind text not null default 'national' check (kind in ('national', 'regional', 'distributor')),
  city text,
  state text check (state ~ '^[A-Z]{2}$'),
  starts_on date not null,
  ends_on date,
  booth_cost numeric(12, 2) not null default 0 check (booth_cost >= 0),
  travel_cost numeric(12, 2) not null default 0 check (travel_cost >= 0),
  hotel_nights int not null default 0 check (hotel_nights >= 0),
  hotel_cost numeric(12, 2) not null default 0 check (hotel_cost >= 0),
  other_cost numeric(12, 2) not null default 0 check (other_cost >= 0),
  attendees uuid[] not null default '{}',
  notes text,
  owner_id uuid not null references public.profiles (id),
  deleted_at timestamptz,
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trade_shows_dates check (ends_on is null or ends_on >= starts_on)
);
create index trade_shows_starts on public.trade_shows (starts_on) where deleted_at is null;
create trigger trade_shows_stamp before insert or update on public.trade_shows for each row execute function public.stamp_row();
create trigger trade_shows_audit after insert or update or delete on public.trade_shows for each row execute function public.audit();

alter table public.trade_shows enable row level security;
-- The whole team plans shows together: everyone active reads and adds; the
-- creator and managers edit.
create policy trade_shows_read on public.trade_shows for select to authenticated
  using (public.my_role() is not null and (deleted_at is null or public.is_manager()));
create policy trade_shows_insert on public.trade_shows for insert to authenticated
  with check (public.can_write() and owner_id = auth.uid());
create policy trade_shows_update on public.trade_shows for update to authenticated
  using (public.can_write() and (owner_id = auth.uid() or auth.uid() = any (attendees) or public.is_manager()))
  with check (public.can_write());

-- Which show a contact was met at.
alter table public.contacts add column if not exists trade_show_id uuid references public.trade_shows (id) on delete set null;
create index if not exists contacts_trade_show on public.contacts (trade_show_id) where trade_show_id is not null;

-- ===== 20261202000300_catalog.sql =====
-- Catalog and sales files for reps on the road: look up a product and its
-- price on the phone, and open the catalog, price list or spec sheet.

create table public.products (
  id uuid primary key default gen_random_uuid(),
  sku text,
  name text not null check (length(trim(name)) > 0),
  category text,
  description text,
  pack_size text,          -- "12 x 4 oz", "2 x 3 lb chub"
  unit text,               -- "case", "lb", "each"
  price numeric(12, 2) check (price is null or price >= 0),          -- distributor / wholesale
  retail_price numeric(12, 2) check (retail_price is null or retail_price >= 0), -- suggested retail
  shelf_life text,
  upc text,
  notes text,
  active boolean not null default true,
  search_text text generated always as (
    public.fold(name || ' ' || coalesce(sku, '') || ' ' || coalesce(category, '') || ' ' || coalesce(description, '') || ' ' || coalesce(upc, ''))
  ) stored,
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index products_sku on public.products (lower(sku)) where sku is not null;
create index products_category on public.products (category);
create trigger products_stamp before insert or update on public.products for each row execute function public.stamp_row();
create trigger products_audit after insert or update or delete on public.products for each row execute function public.audit();

alter table public.products enable row level security;
-- Everyone signed in reads prices; managers and admins keep them up to date.
create policy products_read on public.products for select to authenticated using (public.my_role() is not null);
create policy products_insert on public.products for insert to authenticated with check (public.is_manager());
create policy products_update on public.products for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy products_delete on public.products for delete to authenticated using (public.is_manager());

-- Sales folder: catalogs, price lists, spec sheets, photos (files in Storage).
create table public.sales_files (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  kind text not null default 'other' check (kind in ('catalog', 'price_list', 'spec_sheet', 'photo', 'presentation', 'other')),
  path text not null unique,
  size_bytes bigint,
  mime text,
  uploaded_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.sales_files enable row level security;
create policy sales_files_read on public.sales_files for select to authenticated using (public.my_role() is not null);
create policy sales_files_insert on public.sales_files for insert to authenticated with check (public.is_manager());
create policy sales_files_delete on public.sales_files for delete to authenticated using (public.is_manager());

insert into storage.buckets (id, name, public, file_size_limit)
values ('sales-files', 'sales-files', false, 52428800)
on conflict (id) do nothing;

create policy sales_files_obj_read on storage.objects for select to authenticated
  using (bucket_id = 'sales-files' and public.my_role() is not null);
create policy sales_files_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'sales-files' and public.is_manager());
create policy sales_files_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'sales-files' and public.is_manager());

-- ===== 20261202000400_signup_allowlist.sql =====
-- Who may create an account, managed in the app (Team page) instead of a
-- hosting setting, and enforced in the database so nobody can get around it.

create table public.signup_allowlist (
  entry text primary key check (entry = lower(trim(entry)) and length(entry) > 2),  -- "name@company.com" or "company.com"
  added_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.signup_allowlist enable row level security;
create policy signup_allowlist_read on public.signup_allowlist for select to authenticated using (public.is_manager());
create policy signup_allowlist_insert on public.signup_allowlist for insert to authenticated with check (public.is_manager());
create policy signup_allowlist_delete on public.signup_allowlist for delete to authenticated using (public.is_manager());

-- Keep whoever already has an account allowed (e.g. the owner).
insert into public.signup_allowlist (entry, added_by)
select lower(email), null from public.profiles where email is not null
on conflict do nothing;

create or replace function public.signup_allowed(p_email text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.signup_allowlist a
    where a.entry = lower(trim(p_email))
       or (position('@' in a.entry) = 0 and lower(trim(p_email)) like '%@' || a.entry)
  )
$$;
revoke execute on function public.signup_allowed(text) from public;
grant execute on function public.signup_allowed(text) to anon, authenticated;

-- New accounts: the very first becomes admin; after that only listed emails.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  first_user boolean := not exists (select 1 from public.profiles);
begin
  if not first_user and not public.signup_allowed(new.email) then
    raise exception 'This email is not on the Tudela Draws CRM sign-up list. Ask your manager to add it.';
  end if;
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    case when first_user then 'admin' else 'rep' end
  );
  return new;
end $$;

-- ===== 20261202000500_calendar_feed.sql =====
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

-- ===== 20261202000600_deals_samples.sql =====
-- Deals pipeline and sample tracking.
-- A deal is a piece of business a rep is working to win: a new account, a
-- distributor listing, a chain placement, a reorder. Stages follow the agreed
-- set (New lead .. Won/Lost), adapted to food sales.

create table public.deals (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  kind text not null default 'new_account' check (kind in ('new_account', 'distributor_listing', 'chain_placement', 'reorder', 'food_service', 'other')),
  stage text not null default 'new' check (stage in ('new', 'qualified', 'sampling', 'proposal', 'negotiation', 'won', 'lost')),
  value numeric(12, 2) check (value is null or value >= 0), -- expected first-year revenue, USD
  expected_close date,
  company_id uuid references public.companies (id) on delete set null,
  contact_id uuid references public.contacts (id) on delete set null,
  owner_id uuid not null references public.profiles (id) default auth.uid(),
  next_step text,
  next_step_at date,
  lost_reason text check (lost_reason in ('price', 'competitor', 'no_need', 'timing', 'no_response', 'shelf_space', 'other')),
  notes text,
  closed_at timestamptz,
  stage_changed_at timestamptz not null default now(),
  deleted_at timestamptz,
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index deals_owner on public.deals (owner_id, stage);
create index deals_company on public.deals (company_id);
create index deals_contact on public.deals (contact_id);
create trigger deals_stamp before insert or update on public.deals for each row execute function public.stamp_row();
create trigger deals_audit after insert or update or delete on public.deals for each row execute function public.audit();

-- Keep closed_at and stage_changed_at right without trusting the client.
create or replace function public.deal_stage_dates() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.stage is distinct from old.stage then
    new.stage_changed_at := now();
    new.closed_at := case when new.stage in ('won', 'lost') then now() else null end;
  end if;
  return new;
end $$;
create trigger deals_stage_dates before insert or update on public.deals for each row execute function public.deal_stage_dates();

alter table public.deals enable row level security;
create policy deals_read on public.deals for select to authenticated
  using (public.my_role() is not null and (deleted_at is null or public.is_manager()));
create policy deals_insert on public.deals for insert to authenticated
  with check (public.can_write() and (owner_id = auth.uid() or public.is_manager()));
create policy deals_update on public.deals for update to authenticated
  using (public.can_write() and (owner_id = auth.uid() or public.is_manager()))
  with check (owner_id = auth.uid() or public.is_manager());

-- Activities can point at a deal, and "sample sent" is its own activity type.
alter table public.activities add column if not exists deal_id uuid references public.deals (id) on delete set null;
create index if not exists activities_deal on public.activities (deal_id, occurred_at desc);
alter table public.activities drop constraint if exists activities_type_check;
alter table public.activities add constraint activities_type_check check (type in
  ('call', 'visit', 'ride_along', 'trade_show', 'meeting', 'email', 'message', 'note', 'sample'));

-- ===== 20261202000700_security.sql =====
-- Security hardening (joe, 2 Dec): nobody gets in without the owner's say-so.
--
-- 1. Two-step sign-in is enforced in the database: once a user has turned on an
--    authenticator app, their data is unreadable until they enter the 6-digit
--    code in this session (JWT "aal2"), even with a stolen password.
-- 2. New accounts: an exact invited email is active at once (the owner already
--    named that person); anyone matching only a company domain waits for approval.
-- 3. Pending or disabled accounts can't even see the team list.
-- 4. The sign-up list can no longer be probed from outside.
-- 5. Managers can see when each person last signed in.

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.active
    and (
      coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
    )
$$;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.my_role() is not null);

revoke execute on function public.signup_allowed(text) from public, anon, authenticated;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  first_user boolean := not exists (select 1 from public.profiles);
  invited boolean := exists (select 1 from public.signup_allowlist a where a.entry = lower(trim(new.email)));
begin
  if not first_user and not public.signup_allowed(new.email) then
    raise exception 'This email is not on the Tudela Draws CRM sign-up list. Ask your manager to add it.';
  end if;
  insert into public.profiles (id, email, full_name, role, active)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    case when first_user then 'admin' else 'rep' end,
    first_user or invited
  );
  return new;
end $$;

-- Last sign-in and two-step status per person, for managers only.
create or replace function public.team_security()
returns table (id uuid, last_sign_in_at timestamptz, two_step boolean)
language sql stable security definer set search_path = public as $$
  select u.id, u.last_sign_in_at,
         exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified')
  from auth.users u
  where public.is_manager()
$$;
revoke execute on function public.team_security() from public, anon;
grant execute on function public.team_security() to authenticated;

-- ===== 20261203000000_device_unlock.sql =====
-- Quick sign-in with Face ID, Touch ID, fingerprint or Windows Hello (passkeys).
-- The face or fingerprint never leaves the phone: the phone keeps a private key
-- and we keep only its public half, which can check a signature but cannot sign.
-- No passwords are stored here.

create table public.passkeys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  credential_id text not null unique,        -- base64url, chosen by the device
  public_key text not null,                  -- base64url COSE public key
  counter bigint not null default 0,
  transports text[],
  device_name text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index passkeys_user on public.passkeys (user_id);
alter table public.passkeys enable row level security;
create policy passkeys_own_read on public.passkeys for select to authenticated using (user_id = auth.uid());
create policy passkeys_own_insert on public.passkeys for insert to authenticated with check (user_id = auth.uid());
create policy passkeys_own_update on public.passkeys for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy passkeys_own_delete on public.passkeys for delete to authenticated using (user_id = auth.uid());

-- An unlock of this device after a face/fingerprint check. Only a hash of the
-- token is stored; the token itself lives in a cookie the page scripts cannot read.
create table public.device_unlocks (
  token_hash text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index device_unlocks_user on public.device_unlocks (user_id, expires_at);
alter table public.device_unlocks enable row level security;
create policy device_unlocks_own_read on public.device_unlocks for select to authenticated using (user_id = auth.uid());
create policy device_unlocks_own_insert on public.device_unlocks for insert to authenticated with check (user_id = auth.uid() and expires_at <= now() + interval '13 hours');
create policy device_unlocks_own_delete on public.device_unlocks for delete to authenticated using (user_id = auth.uid());

-- Is this unlock token valid for the signed-in user?
create or replace function public.unlock_ok(p_token text) returns boolean
language plpgsql security invoker set search_path = public, extensions as $$
declare ok boolean;
begin
  select exists (
    select 1 from public.device_unlocks
    where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and user_id = auth.uid() and expires_at > now()
  ) into ok;
  return ok;
end $$;
revoke execute on function public.unlock_ok(text) from public, anon;
grant execute on function public.unlock_ok(text) to authenticated;

-- ===== 20261203010000_fob_prices.sql =====
-- Four prices per product, as the team quotes them:
--   price             = Distributor FOB (the distributor picks up)
--   dist_delivered    = Distributor delivered (we deliver to the distributor)
--   retail_fob        = Retail FOB (the store picks up)
--   retail_delivered  = Retail delivered (we deliver to the store)
-- retail_price stays as the suggested shelf price (optional).
alter table public.products
  add column if not exists dist_delivered numeric(12, 2) check (dist_delivered is null or dist_delivered >= 0),
  add column if not exists retail_fob numeric(12, 2) check (retail_fob is null or retail_fob >= 0),
  add column if not exists retail_delivered numeric(12, 2) check (retail_delivered is null or retail_delivered >= 0);
comment on column public.products.price is 'Distributor FOB: the distributor picks up';
comment on column public.products.dist_delivered is 'Distributor delivered: we deliver to the distributor';
comment on column public.products.retail_fob is 'Retail FOB: the store picks up';
comment on column public.products.retail_delivered is 'Retail delivered: we deliver to the store';
comment on column public.products.retail_price is 'Suggested shelf price (optional)';

-- ===== 20261203020000_demo_rep.sql =====
-- Demo-rep seed removed for Tudela Draws (no demo data).

-- ===== 20261204000000_show_attendees.sql =====
-- Who is going to a trade show: the organizer's attendee list, matched to our contacts and companies.
create table public.show_attendees (
  id uuid primary key default gen_random_uuid(),
  show_id uuid not null references public.trade_shows (id) on delete cascade,
  dedupe_key text not null,
  first_name text,
  last_name text,
  job_title text,
  company_name text,
  company_key text,
  email text,
  phone text,
  website text,
  city text,
  province text,
  extra jsonb not null default '{}',
  contact_id uuid references public.contacts (id) on delete set null,
  company_id uuid references public.companies (id) on delete set null,
  match_kind text not null default 'new' check (match_kind in ('contact', 'possible', 'company', 'new')),
  match_reasons text[] not null default '{}',
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  unique (show_id, dedupe_key)
);
create index show_attendees_show on public.show_attendees (show_id);
create index show_attendees_contact on public.show_attendees (contact_id) where contact_id is not null;

alter table public.show_attendees enable row level security;
-- The whole team sees who is going; anyone who can write may add; the importer and managers remove.
create policy show_attendees_read on public.show_attendees for select to authenticated using (public.my_role() is not null);
create policy show_attendees_insert on public.show_attendees for insert to authenticated with check (public.can_write() and created_by = auth.uid());
create policy show_attendees_update on public.show_attendees for update to authenticated using (public.can_write() and (created_by = auth.uid() or public.is_manager())) with check (public.can_write());
create policy show_attendees_delete on public.show_attendees for delete to authenticated using (public.can_write() and (created_by = auth.uid() or public.is_manager()));

-- ===== 20261204010000_calendar_feed_timed.sql =====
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

-- ===== 20261204020000_contact_audience.sql =====
-- Businesses (what the reps work) and consumers (individual e-commerce customers) live in the same table
-- but never mix in the reps' lists.
alter table public.contacts add column if not exists audience text not null default 'business' check (audience in ('business', 'consumer'));
create index if not exists contacts_audience on public.contacts (audience) where deleted_at is null;

-- ===== 20261204030000_campaigns.sql =====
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

-- ===== 20261208000000_master_data.sql =====
-- Master data from the company files (8 Dec 2026):
--   * products: the full spec a rep needs on the phone (case, pallet, GTIN, status)
--   * companies: customer code and price list type, so the right price column shows
--   * sales seats: accounts belong to a sales manager by name until that person
--     joins the CRM; when they do, their accounts move to them automatically.

-- Products -----------------------------------------------------------------
alter table public.products
  add column if not exists brand text,
  add column if not exists origin text,
  add column if not exists unit_weight text,            -- per piece: "8.5" (lb) or "3" (oz) as the price list says
  add column if not exists units_per_case numeric(10, 2),
  add column if not exists cases_per_pallet integer,
  add column if not exists case_net_lb numeric(10, 3),
  add column if not exists gtin text,
  add column if not exists status text check (status is null or status in ('active', 'new', 'not_active')),
  add column if not exists retail_unit text check (retail_unit is null or retail_unit in ('lb', 'case')),
  add column if not exists promo text,
  add column if not exists image_path text;   -- product photo in the sales-files bucket
comment on column public.products.retail_unit is 'Unit of the retail prices: lb for bulk deli, case for pre-sliced. Distributor prices are always $/lb.';

alter table public.products drop column if exists search_text;
alter table public.products add column search_text text generated always as (
  public.fold(name || ' ' || coalesce(sku, '') || ' ' || coalesce(category, '') || ' ' || coalesce(brand, '') || ' ' || coalesce(description, '') || ' ' || coalesce(upc, '') || ' ' || coalesce(gtin, ''))
) stored;

-- Companies ----------------------------------------------------------------
alter table public.companies
  add column if not exists customer_code text,
  add column if not exists price_list text;     -- as written in the roster: "DISTRIBUTOR FOB", "RETAIL DELIVERED", "SPECIAL"
create index if not exists companies_customer_code on public.companies (customer_code) where customer_code is not null;
create index if not exists companies_owner on public.companies (owner_id) where deleted_at is null;

-- Sales seats --------------------------------------------------------------
create table if not exists public.sales_seats (
  key text primary key,                 -- as written in the roster: "Michele", "MAURIZIO"
  display_name text not null,
  aliases text[] not null default '{}', -- folded first names that mean this person
  email text check (email = lower(email)),
  territory text,                       -- "NY,NJ,CT" like profiles.territory; copied when they join
  profile_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.sales_seats enable row level security;
create policy sales_seats_read on public.sales_seats for select to authenticated using (public.my_role() is not null);
create policy sales_seats_admin on public.sales_seats for all to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

-- Give a seat's waiting accounts (companies and their people) to a profile.
create or replace function public.claim_sales_seat(p_key text, p_profile uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.sales_seats set profile_id = p_profile where key = p_key;
  update public.profiles p set territory = s.territory from public.sales_seats s
    where s.key = p_key and p.id = p_profile and p.territory is null and s.territory is not null;
  update public.contacts c set owner_id = p_profile, custom = c.custom - 'seat_pending'
    where c.custom ->> 'sales_manager' = p_key and c.custom ? 'seat_pending';
  update public.companies c set owner_id = p_profile, custom = c.custom - 'seat_pending'
    where c.custom ->> 'sales_manager' = p_key and c.custom ? 'seat_pending';
end $$;
revoke all on function public.claim_sales_seat(text, uuid) from public, anon, authenticated;

-- When someone joins (or their name or email is fixed), match them to a seat.
create or replace function public.match_sales_seat()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  s record;
  first text := public.fold(split_part(trim(coalesce(new.full_name, '')), ' ', 1));
begin
  if not new.active or new.role = 'viewer' then return new; end if;
  if exists (select 1 from public.sales_seats where profile_id = new.id) then return new; end if;
  select * into s from public.sales_seats
    where profile_id is null
      and ((email is not null and email = lower(new.email)) or (first <> '' and first = any (aliases)))
    order by (email is not null and email = lower(new.email)) desc
    limit 1;
  if found then perform public.claim_sales_seat(s.key, new.id); end if;
  return new;
end $$;
revoke all on function public.match_sales_seat() from public, anon, authenticated;

drop trigger if exists profiles_match_seat on public.profiles;
create trigger profiles_match_seat after insert or update of full_name, email, active on public.profiles
  for each row execute function public.match_sales_seat();

-- Names, emails and territories from the company files and rep interviews.
-- (Sales seats are added per client; none are seeded.)

-- ===== 20261208010000_calendar_connections.sql =====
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

-- ===== 20261208020000_activity_company.sql =====
-- Calls, emails and visits logged on a person also belong to that person's company,
-- so they show on the company page and count as "last contact" for the account.
create or replace function public.activity_company() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.company_id is null and new.contact_id is not null then
    select company_id into new.company_id from public.contacts where id = new.contact_id;
  end if;
  return new;
end $$;

drop trigger if exists activities_company on public.activities;
create trigger activities_company before insert on public.activities
  for each row execute function public.activity_company();

-- Backfill earlier activities.
update public.activities a set company_id = c.company_id
from public.contacts c
where a.company_id is null and a.contact_id = c.id and c.company_id is not null;

-- ===== 20261208030000_seat_claims_import_activities.sql =====
-- When a rep joins and claims their sales seat, the timeline entries that were imported
-- for them (subject "Import: <file>") move to them along with their contacts.
create or replace function public.claim_sales_seat(p_key text, p_profile uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.sales_seats set profile_id = p_profile where key = p_key;
  update public.profiles p set territory = s.territory from public.sales_seats s
    where s.key = p_key and p.id = p_profile and p.territory is null and s.territory is not null;
  update public.activities a set owner_id = p_profile
    from public.contacts c
    where a.contact_id = c.id and c.custom ->> 'sales_manager' = p_key and c.custom ? 'seat_pending'
      and a.subject like 'Import:%';
  update public.contacts c set owner_id = p_profile, custom = c.custom - 'seat_pending'
    where c.custom ->> 'sales_manager' = p_key and c.custom ? 'seat_pending';
  update public.companies c set owner_id = p_profile, custom = c.custom - 'seat_pending'
    where c.custom ->> 'sales_manager' = p_key and c.custom ? 'seat_pending';
end $$;
revoke all on function public.claim_sales_seat(text, uuid) from public, anon, authenticated;

-- ===== 20261209000000_forecast_voicemail.sql =====
-- Sales expert feedback (8 Dec 2026)
--   * deals.forecast: the rep's own call for the month a deal should close
--     (commit / best_case / stretch), reviewed in the weekly forecast meeting.
--   * activities.outcome: add "voicemail" (Left voicemail) to the call outcomes.
-- Safe to run more than once.

alter table public.deals
  add column if not exists forecast text check (forecast is null or forecast in ('commit', 'best_case', 'stretch'));
comment on column public.deals.forecast is 'Rep forecast call for the closing month: commit, best_case, stretch. Null = not called.';

alter table public.activities drop constraint if exists activities_outcome_check;
alter table public.activities
  add constraint activities_outcome_check check (outcome in ('reached', 'no_answer', 'voicemail', 'callback', 'meeting_set', 'order', 'not_interested'));

-- Weekly activity goals, set by a manager. No goal = nothing shown.
-- One row per rep, or profile_id null for the team-wide goal. A rep's own row
-- wins over the team row. Each number is optional (null = no goal for it).
-- Count outcomes that matter (meetings, orders), not just dials: big call
-- quotas make reps log calls they never made (sales expert, 8 Dec 2026).
create table if not exists public.activity_goals (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles (id) on delete cascade,
  calls int check (calls is null or calls between 0 and 1000),
  meetings int check (meetings is null or meetings between 0 and 200),
  orders int check (orders is null or orders between 0 and 200),
  updated_by uuid references public.profiles (id) default auth.uid(),
  updated_at timestamptz not null default now()
);
create unique index if not exists activity_goals_one_per_rep on public.activity_goals (coalesce(profile_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.activity_goals enable row level security;
drop policy if exists activity_goals_read on public.activity_goals;
create policy activity_goals_read on public.activity_goals for select to authenticated using (public.my_role() is not null);
drop policy if exists activity_goals_write on public.activity_goals;
create policy activity_goals_write on public.activity_goals for all to authenticated using (public.is_manager()) with check (public.is_manager());
revoke all on public.activity_goals from anon;

-- ===== 20261209000000_sequences.sql =====
-- Sequences (like Outreach): a series of steps, e.g. email on day 0, call on day 3,
-- email on day 7. Emails go from the rep's own mailbox; call and task steps land on My Day.
-- A sequence stops for a person as soon as someone logs that they reached them,
-- they ordered, said not interested, unsubscribed or their email bounced.
-- Safe to run more than once. Adds tables only; changes no existing data.

create table if not exists public.sequences (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  -- [{ "type": "email" | "call" | "task", "day": 0, "subject": "...", "body": "..." }]
  steps jsonb not null default '[]'::jsonb,
  shared boolean not null default true,
  archived boolean not null default false,
  owner_id uuid not null references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sequence_enrollments (
  id uuid primary key default gen_random_uuid(),
  sequence_id uuid not null references public.sequences (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) default auth.uid(),
  step int not null default 0,          -- index of the next step to run
  next_at timestamptz,                  -- when that step is due
  status text not null default 'active' check (status in ('active', 'finished', 'stopped', 'replied', 'bounced')),
  stop_reason text,
  started_at timestamptz not null default now(),
  last_step_at timestamptz,
  created_at timestamptz not null default now()
);
-- One running sequence per person at a time (they can be enrolled again later).
create unique index if not exists sequence_enrollments_one_active on public.sequence_enrollments (contact_id) where status = 'active';
create index if not exists sequence_enrollments_due on public.sequence_enrollments (owner_id, next_at) where status = 'active';
create index if not exists sequence_enrollments_seq on public.sequence_enrollments (sequence_id, status);

alter table public.sequences enable row level security;
alter table public.sequence_enrollments enable row level security;

drop policy if exists seq_read on public.sequences;
drop policy if exists seq_write on public.sequences;
drop policy if exists enr_read on public.sequence_enrollments;
drop policy if exists enr_write on public.sequence_enrollments;

create policy seq_read on public.sequences for select to authenticated
  using (public.my_role() is not null and (shared or owner_id = auth.uid() or public.is_manager()));
create policy seq_write on public.sequences for all to authenticated
  using (public.my_role() in ('admin', 'manager', 'rep') and (owner_id = auth.uid() or public.is_manager()))
  with check (public.my_role() in ('admin', 'manager', 'rep') and (owner_id = auth.uid() or public.is_manager()));

-- Everyone may see who is in a sequence (so two reps don't email the same buyer); only the owner or a manager changes it.
create policy enr_read on public.sequence_enrollments for select to authenticated using (public.my_role() is not null);
create policy enr_write on public.sequence_enrollments for all to authenticated
  using (public.my_role() in ('admin', 'manager', 'rep') and (owner_id = auth.uid() or public.is_manager()))
  with check (public.my_role() in ('admin', 'manager', 'rep') and (owner_id = auth.uid() or public.is_manager()));

grant select, insert, update, delete on public.sequences, public.sequence_enrollments to authenticated;

-- ===== 20261210000000_lead_capture.sql =====
-- Lead capture (joe, 9 Dec 2026): people who sign up on the e-commerce store or fill a
-- form on the website land in the CRM by themselves, with where they came from.
--
-- The store / website posts to /api/leads/<source>?key=<secret>. The web route calls
-- capture_lead() below with the anon key; the function checks the secret itself, so
-- no server key is needed in hosting. Store shoppers become consumer contacts (the
-- e-commerce side, apart from the reps); a sign-up with a company name is a trade
-- lead for the rep who covers that state, with a follow-up task for today.

create table if not exists public.lead_capture_settings (
  id int primary key default 1 check (id = 1),
  key text not null default encode(extensions.gen_random_bytes(18), 'hex'),
  -- Who owns consumer sign-ups and trade leads in states no rep covers. Null = first admin.
  default_owner uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
alter table public.lead_capture_settings enable row level security;
drop policy if exists lead_capture_settings_admin on public.lead_capture_settings;
create policy lead_capture_settings_admin on public.lead_capture_settings for select to authenticated using (public.my_role() = 'admin');
insert into public.lead_capture_settings (id) values (1) on conflict (id) do nothing;

-- Everything received, kept for 90 days of troubleshooting ("did the store send it?").
create table if not exists public.inbound_leads (
  id uuid primary key default gen_random_uuid(),
  received_at timestamptz not null default now(),
  source text not null,
  contact_id uuid references public.contacts (id) on delete set null,
  created boolean,
  error text,
  payload jsonb not null default '{}'
);
create index if not exists inbound_leads_received on public.inbound_leads (received_at desc);
alter table public.inbound_leads enable row level security;
drop policy if exists inbound_leads_read on public.inbound_leads;
create policy inbound_leads_read on public.inbound_leads for select to authenticated using (public.is_manager());

create or replace function public.capture_lead(p_key text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s public.lead_capture_settings;
  v_source text := lower(coalesce(p ->> 'source', ''));
  v_email text := nullif(lower(trim(coalesce(p ->> 'email', ''))), '');
  v_phone text := nullif(trim(coalesce(p ->> 'phone', '')), '');
  v_first text := initcap(trim(coalesce(p ->> 'first_name', '')));
  v_last text := initcap(trim(coalesce(p ->> 'last_name', '')));
  v_company text := nullif(trim(coalesce(p ->> 'company', '')), '');
  v_state text := upper(trim(coalesce(p ->> 'state', '')));
  v_city text := nullif(initcap(trim(coalesce(p ->> 'city', ''))), '');
  v_audience text;
  v_owner uuid;
  v_id uuid;
  v_created boolean := false;
  v_tag text;
  v_label text;
  v_touch jsonb;
  v_consent boolean := (p ->> 'marketing_consent')::boolean;
begin
  select * into s from public.lead_capture_settings where id = 1;
  if s.key is null or p_key is null or p_key <> s.key then
    return jsonb_build_object('ok', false, 'error', 'bad key');
  end if;
  if v_source not in ('ecommerce', 'website', 'referral', 'inbound') then v_source := 'inbound'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_email := null; end if;
  if v_email is null and v_phone is null then
    insert into public.inbound_leads (source, created, error, payload) values (v_source, false, 'no email or phone', p);
    return jsonb_build_object('ok', false, 'error', 'no email or phone');
  end if;
  if v_state !~ '^[A-Z]{2}$' then v_state := null; end if;
  if v_first = '' and v_last = '' then v_first := initcap(split_part(coalesce(v_email, 'New lead'), '@', 1)); end if;

  -- Store shoppers are consumers; anyone giving a company is a trade lead. The sender can say which.
  v_audience := coalesce(nullif(p ->> 'audience', ''), case when v_company is not null then 'business' when v_source = 'ecommerce' then 'consumer' else 'consumer' end);
  if v_audience not in ('business', 'consumer') then v_audience := 'consumer'; end if;

  -- Owner: the rep covering the state for trade leads; otherwise the lead-capture owner (an admin).
  if v_audience = 'business' and v_state is not null then
    select pr.id into v_owner from public.profiles pr
    where pr.active and pr.role = 'rep' and v_state = any (string_to_array(replace(upper(coalesce(pr.territory, '')), ' ', ''), ','))
    order by pr.created_at limit 1;
  end if;
  if v_owner is null then v_owner := s.default_owner; end if;
  if v_owner is null then
    select pr.id into v_owner from public.profiles pr where pr.active and pr.role = 'admin' order by pr.created_at limit 1;
  end if;

  v_tag := case v_source when 'ecommerce' then 'e-commerce' when 'website' then 'website' when 'referral' then 'referral' else 'inbound' end;
  v_label := case v_source when 'ecommerce' then 'Online store' when 'website' then 'Website form' when 'referral' then 'Referral' else 'Reached out' end;
  v_touch := jsonb_strip_nulls(jsonb_build_object(
    'source', v_source, 'at', now(), 'detail', p ->> 'detail', 'page', p ->> 'page',
    'utm_source', p ->> 'utm_source', 'utm_medium', p ->> 'utm_medium', 'utm_campaign', p ->> 'utm_campaign',
    'referred_by', p ->> 'referred_by'));

  -- Same person again (by email, then phone): fill the gaps, keep the first source.
  select c.id into v_id from public.contacts c where c.deleted_at is null and v_email is not null and (c.email = v_email or c.email_personal = v_email) limit 1;
  if v_id is null and v_phone is not null then
    select c.id into v_id from public.contacts c where c.deleted_at is null and (c.phone = v_phone or c.mobile = v_phone) limit 1;
  end if;

  if v_id is not null then
    update public.contacts c set
      phone = coalesce(c.phone, v_phone),
      email = coalesce(c.email, v_email),
      city = coalesce(c.city, v_city),
      province = coalesce(c.province, v_state),
      company_name = coalesce(c.company_name, v_company),
      tags = (select array_agg(distinct t) from unnest(c.tags || array[v_tag]) t),
      lead_source = coalesce(c.lead_source, v_source),
      custom = c.custom
        || jsonb_strip_nulls(jsonb_build_object('address', coalesce(c.custom -> 'address', p -> 'address'), 'marketing_consent', coalesce(v_consent, (c.custom ->> 'marketing_consent')::boolean)))
        || jsonb_build_object('last_touch', v_touch, 'first_touch', coalesce(c.custom -> 'first_touch', v_touch))
    where c.id = v_id;
  else
    insert into public.contacts (first_name, last_name, email, phone, city, province, company_name, audience, status, lead_source, source_detail,
      lawful_basis, tags, owner_id, custom, language)
    values (v_first, v_last, v_email, v_phone, v_city, v_state, v_company, v_audience, 'lead', v_source,
      left(concat_ws(' · ', v_label, nullif(p ->> 'detail', ''), nullif(p ->> 'referred_by', '')), 200),
      case when v_consent then 'consent' else 'legitimate_interest' end,
      array[v_tag], v_owner,
      jsonb_strip_nulls(jsonb_build_object('address', p -> 'address', 'zip', p ->> 'zip', 'country', nullif(upper(coalesce(p ->> 'country', '')), 'US'),
        'marketing_consent', v_consent, 'first_touch', v_touch, 'last_touch', v_touch)),
      case when lower(coalesce(p ->> 'language', '')) like 'it%' then 'it' else 'en' end)
    returning id into v_id;
    v_created := true;
  end if;

  -- A note on the timeline with what they wrote; trade leads also get a follow-up for today.
  insert into public.activities (type, occurred_at, subject, body, contact_id, owner_id)
  values ('note', now(), left(v_label || ': ' || case when v_created then 'new sign-up' else 'came back' end, 200),
    left(concat_ws(E'\n', v_label || ': ' || case when v_created then 'new sign-up' else 'came back' end || coalesce(' (' || nullif(p ->> 'detail', '') || ')', ''),
      nullif(p ->> 'message', ''), case when nullif(p ->> 'referred_by', '') is not null then 'Referred by: ' || (p ->> 'referred_by') end), 4000), v_id, v_owner);
  if v_audience = 'business' then
    insert into public.tasks (title, due_at, priority, status, kind, assignee_id, contact_id)
    values (left('New ' || lower(v_label) || ' lead: reply within a day', 200), now(), 'high', 'open', 'follow_up', v_owner, v_id);
  end if;

  insert into public.inbound_leads (source, contact_id, created, payload) values (v_source, v_id, v_created, p);
  delete from public.inbound_leads where received_at < now() - interval '90 days';
  return jsonb_build_object('ok', true, 'contact_id', v_id, 'created', v_created, 'audience', v_audience);
end $$;

revoke all on function public.capture_lead(text, jsonb) from public;
grant execute on function public.capture_lead(text, jsonb) to anon, authenticated;

-- The admin's setup panel: the secret and the last sign-ups.
create or replace function public.lead_capture_info() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if public.my_role() is distinct from 'admin' then return null; end if;
  return (select jsonb_build_object('key', key, 'default_owner', default_owner) from public.lead_capture_settings where id = 1);
end $$;
revoke all on function public.lead_capture_info() from public, anon;
grant execute on function public.lead_capture_info() to authenticated;

create or replace function public.rotate_lead_capture_key() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare k text := encode(gen_random_bytes(18), 'hex');
begin
  if public.my_role() is distinct from 'admin' then raise exception 'admins only'; end if;
  update public.lead_capture_settings set key = k, updated_at = now() where id = 1;
  return k;
end $$;
revoke all on function public.rotate_lead_capture_key() from public, anon;
grant execute on function public.rotate_lead_capture_key() to authenticated;

-- ===== 20261211000000_activity_delete.sql =====
-- Let people remove an activity logged by mistake: their own, or anyone's for managers/admins.
-- (Editing was already allowed by activities_update.) Every delete stays in the audit log.
drop policy if exists activities_delete on public.activities;
create policy activities_delete on public.activities for delete to authenticated
  using (public.can_write() and (owner_id = auth.uid() or public.is_manager()));

-- ===== 20261212000000_email_attachments.sql =====
-- Email attachments (PR: attachments, Teams links, paced campaigns).
-- Reps can upload their own files (a flyer, a custom price list) to attach to an email or campaign.
-- Each user writes only inside attachments/<their user id>/ in the private sales-files bucket.
-- Reading is already allowed for every signed-in user (policy sales_files_obj_read), which the
-- send step needs to make the one-year download links. Managers keep full control as before.

drop policy if exists sales_files_obj_insert_own_attachments on storage.objects;
create policy sales_files_obj_insert_own_attachments on storage.objects for insert to authenticated
  with check (
    bucket_id = 'sales-files'
    and public.my_role() in ('admin', 'manager', 'rep')
    and (storage.foldername(name))[1] = 'attachments'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists sales_files_obj_delete_own_attachments on storage.objects;
create policy sales_files_obj_delete_own_attachments on storage.objects for delete to authenticated
  using (
    bucket_id = 'sales-files'
    and (storage.foldername(name))[1] = 'attachments'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

-- ===== 20261212000000_rep_edit_deal_type.sql =====
-- 10 Dec 2026 walkthrough fixes.
-- 1) Reps may edit contacts and companies they added, that were handed to them by name
--    (custom.assigned_to), or that sit in one of their territory states (the person's own state,
--    or the account's state when the person has none). They may also hand such a record to another
--    rep. Only admins/managers may change who ADDED a record (owner_id) or archive someone else's.
-- 2) Deals get a "deal type": private label, Tudela Draws brand or mixed. The value stays one number.
-- Safe to run more than once.

create or replace function public.rep_can_edit(p_owner uuid, p_custom jsonb, p_province text, p_company uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.my_role() = 'rep' and (
    p_owner = auth.uid()
    or coalesce(p_custom ->> 'assigned_to', '') = auth.uid()::text
    or coalesce(nullif(upper(trim(coalesce(p_province, ''))), ''),
                (select nullif(upper(trim(coalesce(co.province, ''))), '') from public.companies co where co.id = p_company))
       = any (string_to_array(replace(upper(coalesce((select pr.territory from public.profiles pr where pr.id = auth.uid()), '')), ' ', ''), ','))
  )
$$;
revoke execute on function public.rep_can_edit(uuid, jsonb, text, uuid) from public, anon;
grant execute on function public.rep_can_edit(uuid, jsonb, text, uuid) to authenticated;

drop policy if exists contacts_update on public.contacts;
create policy contacts_update on public.contacts for update to authenticated
  using (public.can_write() and (owner_id = auth.uid() or public.is_manager() or public.rep_can_edit(owner_id, custom, province, company_id)))
  with check (public.can_write());

drop policy if exists companies_update on public.companies;
create policy companies_update on public.companies for update to authenticated
  using (public.can_write() and (owner_id = auth.uid() or public.is_manager() or public.rep_can_edit(owner_id, custom, province, null)))
  with check (public.can_write());

-- The looser update rule above must not let a rep take over or archive a colleague's record.
create or replace function public.guard_record_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Server jobs and the SQL editor (no signed-in user) and managers are not limited.
  if auth.uid() is null or public.is_manager() then return new; end if;
  -- A rep joining the CRM claims the records held for their seat.
  if new.owner_id is distinct from old.owner_id and not (coalesce(old.custom, '{}'::jsonb) ? 'seat_pending') then
    raise exception 'Only a manager can change who added a record';
  end if;
  if new.deleted_at is distinct from old.deleted_at and old.owner_id is distinct from auth.uid() then
    raise exception 'Only the person who added it or a manager can archive this';
  end if;
  return new;
end $$;

drop trigger if exists contacts_guard_owner on public.contacts;
create trigger contacts_guard_owner before update on public.contacts for each row execute function public.guard_record_owner();
drop trigger if exists companies_guard_owner on public.companies;
create trigger companies_guard_owner before update on public.companies for each row execute function public.guard_record_owner();

alter table public.deals add column if not exists deal_type text;
alter table public.deals drop constraint if exists deals_deal_type_check;
alter table public.deals add constraint deals_deal_type_check check (deal_type is null or deal_type in ('private_label', 'maestri_brand', 'mixed'));

notify pgrst, 'reload schema';

-- ===== 20261212120000_show_capture.sql =====
-- Show capture (Dec 2026): keep the photo of each scanned business card and the
-- photos of the paper show-book pages, so nothing written at the booth is lost.
-- Safe to run more than once.

-- 1. Private file storage for card photos and show-book pages (free plan: 1 GB, a card photo is ~150 KB).
insert into storage.buckets (id, name, public)
values ('contact-files', 'contact-files', false)
on conflict (id) do nothing;

drop policy if exists contact_files_read on storage.objects;
create policy contact_files_read on storage.objects for select to authenticated
  using (bucket_id = 'contact-files' and public.my_role() is not null);
drop policy if exists contact_files_insert on storage.objects;
create policy contact_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'contact-files' and public.can_write());
drop policy if exists contact_files_delete on storage.objects;
create policy contact_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'contact-files' and (owner = auth.uid() or public.is_manager()));

-- 2. Pages of the paper show book, photographed at the booth and typed up later.
create table if not exists public.show_pages (
  id uuid primary key default gen_random_uuid(),
  show_id uuid not null references public.trade_shows (id) on delete cascade,
  path text not null,
  taken_by uuid not null default auth.uid() references public.profiles (id),
  taken_at timestamptz not null default now(),
  done_at timestamptz,
  done_by uuid references public.profiles (id),
  leads_added int not null default 0
);
create index if not exists show_pages_show on public.show_pages (show_id, taken_at);
alter table public.show_pages enable row level security;

drop policy if exists show_pages_read on public.show_pages;
create policy show_pages_read on public.show_pages for select to authenticated using (public.my_role() is not null);
drop policy if exists show_pages_insert on public.show_pages;
create policy show_pages_insert on public.show_pages for insert to authenticated with check (public.can_write() and taken_by = auth.uid());
drop policy if exists show_pages_update on public.show_pages;
create policy show_pages_update on public.show_pages for update to authenticated using (public.can_write()) with check (public.can_write());
drop policy if exists show_pages_delete on public.show_pages;
create policy show_pages_delete on public.show_pages for delete to authenticated using (public.can_write() and (taken_by = auth.uid() or public.is_manager()));

-- ===== 20261212130000_catalog_format.sql =====
-- Catalog by brand and format (10 Dec 2026)
-- 1) Every product gets a stored format: bulk, small_tray, large_tray, food_service,
--    pre_sliced (tray size not in the name), chub or strips. Admins can change it in the app.
-- 2) Only admins can add, edit or remove catalog products (before: admins and managers).
-- Safe to run more than once.

alter table public.products add column if not exists format text;
alter table public.products drop constraint if exists products_format_check;
alter table public.products add constraint products_format_check
  check (format is null or format in ('bulk','small_tray','large_tray','food_service','pre_sliced','chub','strips'));

update public.products p set format = v.format
from (values
('BF0005','bulk'),
('BS0001','bulk'),
('CT0001','bulk'),
('CT0002','bulk'),
('CT0003','bulk'),
('CT0013','bulk'),
('JS0003','bulk'),
('JS0004','bulk'),
('MR0001','bulk'),
('PR0003','bulk'),
('PR0004','bulk'),
('PR0005','bulk'),
('PR0007','bulk'),
('PR0008','bulk'),
('PR0009','bulk'),
('PR0013','bulk'),
('PR0026','bulk'),
('PR0027','bulk'),
('PR0029','bulk'),
('PR0030','bulk'),
('PR0031','bulk'),
('PR0032','bulk'),
('PRB003','bulk'),
('SA0004','bulk'),
('SA0023','bulk'),
('SA0024','bulk'),
('SA0025','bulk'),
('SA0026','bulk'),
('SA0027','bulk'),
('SA0028','bulk'),
('SA0042','bulk'),
('SA0047','bulk'),
('SA0048','bulk'),
('SA0063','bulk'),
('SA0064','bulk'),
('SA0079','bulk'),
('SL0001','bulk'),
('SL0004','bulk'),
('SL0009','bulk'),
('SL0010','bulk'),
('SL0011','bulk'),
('SL0012','bulk'),
('SL0023','bulk'),
('SL0024','bulk'),
('SL0032','bulk'),
('SL0033','bulk'),
('SP0002','bulk'),
('BFS001','small_tray'),
('BSS001','small_tray'),
('CBS001','small_tray'),
('CBS009','small_tray'),
('JBS001','small_tray'),
('JSS001','small_tray'),
('PRS001','small_tray'),
('PRS004','small_tray'),
('SAS001','small_tray'),
('SAS006','small_tray'),
('SAS023','small_tray'),
('SAS028','small_tray'),
('SAS030','small_tray'),
('SAS037','small_tray'),
('SAS038','small_tray'),
('SAS039','small_tray'),
('SAS053','small_tray'),
('SLS001','small_tray'),
('SLS017','small_tray'),
('SLS020','small_tray'),
('SNS044','small_tray'),
('SPS001','small_tray'),
('BFS002','large_tray'),
('BSS002','large_tray'),
('CTS002','large_tray'),
('JSS002','large_tray'),
('MRS002','large_tray'),
('PRS002','large_tray'),
('PRS025','large_tray'),
('SAS002','large_tray'),
('SAS008','large_tray'),
('SAS021','large_tray'),
('SAS024','large_tray'),
('SAS034','large_tray'),
('SAS035','large_tray'),
('SAS036','large_tray'),
('SAS054','large_tray'),
('SLS002','large_tray'),
('SLS008','large_tray'),
('SLS019','large_tray'),
('SLS021','large_tray'),
('SNS010','large_tray'),
('SNS011','large_tray'),
('SNS012','large_tray'),
('SNS017','large_tray'),
('SNS020','large_tray'),
('SNS022','large_tray'),
('SNS028','large_tray'),
('SNS029','large_tray'),
('SNS031','large_tray'),
('SNS034','large_tray'),
('SNS035','large_tray'),
('SNS043','large_tray'),
('SPS002','large_tray'),
('BAS003','food_service'),
('BFS003','food_service'),
('BSS003','food_service'),
('CBS012','food_service'),
('CBS017','food_service'),
('CTS003','food_service'),
('JBS003','food_service'),
('JSS003','food_service'),
('MRS003','food_service'),
('PRS003','food_service'),
('SAS003','food_service'),
('SAS010','food_service'),
('SAS025','food_service'),
('SAS026','food_service'),
('SAS043','food_service'),
('SAS044','food_service'),
('SAS045','food_service'),
('SAS055','food_service'),
('SAS069','food_service'),
('SLS005','food_service'),
('SLS018','food_service'),
('SLS022','food_service'),
('SPS003','food_service'),
('CFS009','pre_sliced'),
('CFS010','pre_sliced'),
('CFS011','pre_sliced'),
('CFS012','pre_sliced'),
('CFS013','pre_sliced'),
('CFS014','pre_sliced'),
('CFS015','pre_sliced'),
('CFS016','pre_sliced'),
('CFS018','pre_sliced'),
('CFS019','pre_sliced'),
('SAS057','pre_sliced'),
('SNS018','pre_sliced'),
('SNS019','pre_sliced'),
('SNS030','pre_sliced'),
('SNS033','pre_sliced'),
('SNS036','pre_sliced'),
('SNS037','pre_sliced'),
('VGS015','pre_sliced'),
('VGS016','pre_sliced'),
('VGS032','pre_sliced'),
('SA0022','chub'),
('SA0049','chub'),
('SA0050','chub'),
('SA0051','chub'),
('SL0018','chub'),
('SL0026','chub'),
('SL0035','chub'),
('BSD001','strips'),
('CBD003','strips'),
('CBD004','strips'),
('CBD005','strips'),
('PRD001','strips'),
('PRD003','strips'),
('PRD004','strips'),
('PRD005','strips'),
('SAD004','strips'),
('SAD005','strips'),
('SLD001','strips'),
('SLD003','strips'),
('SLD004','strips'),
('SLD005','strips'),
('SLD010','strips'),
('SLD011','strips'),
('SLD021','strips'),
('SLD022','strips'),
('SPD001','strips'),
('SPD003','strips')
) as v(sku, format)
where p.sku = v.sku and p.format is null;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'admin', false)
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

drop policy if exists products_insert on public.products;
drop policy if exists products_update on public.products;
drop policy if exists products_delete on public.products;
create policy products_insert on public.products for insert to authenticated with check (public.is_admin());
create policy products_update on public.products for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy products_delete on public.products for delete to authenticated using (public.is_admin());

-- Check: how many products per format (products added later without a format are read from their name).
select coalesce(format, '(from name)') as format, count(*) from public.products group by 1 order by 1;

-- ===== 20261212140000_catalog_photos.sql =====
-- Catalog photos (10 Dec 2026), taken from the company catalog PDFs:
-- Italian Heritage trays, Gourmet antipasti and the 6 oz flow-pack chubs (the chubs used to show a sliced tray),
-- Fresh Slice collections and master tray, 'nduja food-service tray, and the same-product variants
-- (guanciale chubs, RW strips, chorizo iberico strips). "?v=2" makes phones load the corrected chub photos.
-- Safe to run more than once.
update public.products p set image_path = v.path
from (values
  ('CBD005','/products/CBD005.webp'),
  ('PRD004','/products/PRD004.webp'),
  ('SA0064','/products/SA0064.webp'),
  ('SAS034','/products/SAS034.webp'),
  ('SAS035','/products/SAS035.webp'),
  ('SAS036','/products/SAS036.webp'),
  ('SAS037','/products/SAS037.webp'),
  ('SAS038','/products/SAS038.webp'),
  ('SAS039','/products/SAS039.webp'),
  ('SAS053','/products/SAS053.webp'),
  ('SAS054','/products/SAS054.webp'),
  ('SL0018','/products/SL0018.webp'),
  ('SL0035','/products/SL0035.webp'),
  ('SLD010','/products/SLD010.webp'),
  ('SLD011','/products/SLD011.webp'),
  ('SLS017','/products/SLS017.webp'),
  ('SLS019','/products/SLS019.webp'),
  ('SLS020','/products/SLS020.webp'),
  ('SLS021','/products/SLS021.webp'),
  ('SNS031','/products/SNS031.webp'),
  ('SNS033','/products/SNS033.webp'),
  ('SNS034','/products/SNS034.webp'),
  ('SNS035','/products/SNS035.webp'),
  ('SNS036','/products/SNS036.webp'),
  ('SNS037','/products/SNS037.webp'),
  ('SA0049','/products/SA0049.webp?v=2'),
  ('SA0050','/products/SA0050.webp?v=2'),
  ('SA0051','/products/SA0051.webp?v=2')
) as v(sku, path)
where p.sku = v.sku;

select count(*) filter (where image_path is not null) as with_photo, count(*) as products from public.products where active;

-- ===== 20261213000000_easier_sign_in.sql =====
-- Easier sign-in (11 Dec 2026). Two ways to skip the 6-digit code, both decided by the
-- server only (a password alone can never skip it):
--  1. Signing in with Face ID / fingerprint / Windows Hello already proves two things
--     (this device + your face or finger), so it counts as the second step.
--  2. "Don't ask again on this computer for 30 days", ticked after entering the code once.
-- The database keeps hiding data until one of these, or the code, has been done in this session.

-- A sign-in session that passed the second step without the code.
create table if not exists public.mfa_passes (
  session_id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  reason text not null check (reason in ('passkey', 'trusted_device')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists mfa_passes_user on public.mfa_passes (user_id, expires_at);
alter table public.mfa_passes enable row level security;
-- No policies: only the server (with its own key) can write or read these rows.

-- A computer where the person entered the code and ticked "don't ask again".
-- Only a hash of the token is kept; the token is in a cookie page scripts cannot read.
create table if not exists public.mfa_trusted_devices (
  token_hash text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  device_name text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists mfa_trusted_devices_user on public.mfa_trusted_devices (user_id, expires_at);
alter table public.mfa_trusted_devices enable row level security;
drop policy if exists mfa_trusted_own_read on public.mfa_trusted_devices;
create policy mfa_trusted_own_read on public.mfa_trusted_devices for select to authenticated using (user_id = auth.uid());
drop policy if exists mfa_trusted_own_delete on public.mfa_trusted_devices;
create policy mfa_trusted_own_delete on public.mfa_trusted_devices for delete to authenticated using (user_id = auth.uid());

-- Has this sign-in session passed the second step without the code?
create or replace function public.mfa_pass_ok() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.mfa_passes p
    where p.user_id = auth.uid()
      and p.session_id::text = coalesce(auth.jwt() ->> 'session_id', '')
      and p.expires_at > now()
  )
$$;
revoke execute on function public.mfa_pass_ok() from public, anon;
grant execute on function public.mfa_pass_ok() to authenticated;

-- Same rule as before (code entered in this session, or no authenticator app turned on),
-- plus the two ways above.
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.active
    and (
      coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
      or public.mfa_pass_ok()
    )
$$;

-- ===== 20261214000000_reps_pass_records.sql =====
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

-- ===== 20261215000000_reps_edit_any_contact.sql =====
-- 11 Dec 2026 (joe): every rep may edit ANY contact's and company's details, not only their own,
-- assigned or territory ones. Still protected: only who added a record or a manager can archive it,
-- only managers change who added it (guard_record_owner trigger, unchanged), and every change
-- is in the audit log with who made it.
-- Every rep may also write a note or set the outcome on ANY activity they can see (a colleague's call,
-- an auto-logged email or booking). The note has its own column, so the text the CRM writes itself
-- (invite sent / meeting held, which calendar sync rewrites) never overwrites it. Other details of a
-- colleague's activity (type, date, text, private, who logged it) stay as they are.
-- Safe to run more than once.

-- 1) Contacts and companies: the existing update rules call rep_can_edit; now true for any rep.
create or replace function public.rep_can_edit(p_owner uuid, p_custom jsonb, p_province text, p_company uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.my_role() = 'rep'
$$;
revoke execute on function public.rep_can_edit(uuid, jsonb, text, uuid) from public, anon;
grant execute on function public.rep_can_edit(uuid, jsonb, text, uuid) to authenticated;

-- Job history (job change on a colleague's contact) follows the same rule.
drop policy if exists employments_write on public.contact_employments;
create policy employments_write on public.contact_employments for insert to authenticated
  with check (public.can_write() and exists (select 1 from public.contacts c where c.id = contact_id
    and (c.owner_id = auth.uid() or public.is_manager() or public.my_role() = 'rep')));
drop policy if exists employments_update on public.contact_employments;
create policy employments_update on public.contact_employments for update to authenticated
  using (public.can_write() and exists (select 1 from public.contacts c where c.id = contact_id
    and (c.owner_id = auth.uid() or public.is_manager() or public.my_role() = 'rep')));

-- 2) Activities: a separate note anyone on the team can add, e.g. "this is what the email was for".
alter table public.activities add column if not exists note text;
alter table public.activities drop constraint if exists activities_note_len;
alter table public.activities add constraint activities_note_len check (note is null or length(note) <= 4000);

-- Reps may update any activity they can read (private ones of others stay hidden).
drop policy if exists activities_update on public.activities;
create policy activities_update on public.activities for update to authenticated
  using (public.can_write() and (owner_id = auth.uid() or public.is_manager() or public.my_role() = 'rep'))
  with check (public.can_write());

create or replace function public.guard_activity_edit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Server jobs, managers and the person who logged it are not limited.
  if auth.uid() is null or public.is_manager() or old.owner_id = auth.uid() then return new; end if;
  if new.type is distinct from old.type or new.occurred_at is distinct from old.occurred_at
     or new.private is distinct from old.private or new.subject is distinct from old.subject
     or new.owner_id is distinct from old.owner_id or new.contact_id is distinct from old.contact_id
     or new.body is distinct from old.body
     or new.company_id is distinct from old.company_id or new.deal_id is distinct from old.deal_id or new.duration_min is distinct from old.duration_min then
    raise exception 'On a colleague''s activity you can only add a note or set the outcome';
  end if;
  return new;
end $$;

drop trigger if exists activities_guard_edit on public.activities;
create trigger activities_guard_edit before update on public.activities for each row execute function public.guard_activity_edit();

notify pgrst, 'reload schema';

-- ===== 20261216000000_show_series.sql =====
-- 11 Dec 2026 (joe): every trade show is tracked by year, so the team can compare a show's
-- 1st, 2nd, 3rd... year. Each year stays its own row (dates, budget, leads); the new "series"
-- column says which show it is a year of, when the name alone can't tell (the Winter Fancy Food
-- Show became the Winter FancyFaire in 2027: same show, new name).
-- Safe to run more than once.

-- 1) Which show this year belongs to (empty = worked out from the name).
alter table public.trade_shows add column if not exists series text
  check (series is null or length(trim(series)) between 1 and 120);

update public.trade_shows set series = 'Winter Fancy Food Show'
where series is null and deleted_at is null and (name ilike 'winter fancy food%' or name ilike 'winter fancyfaire%');

-- 2) Contacts from Maurizio's sheet whose "Source" names a show AND a year that is in the CRM:
-- link them to that year's show and tag them "<show> <year>". Sources without a year
-- ("Taste of Italy Houston", "Winter Fancy Fair") or with a year not in the CRM ("PLMA2025",
-- "Sysco Show ETX 2026") are left alone: never guess.
with map(detail, show_name, yr) as (values
  ('Sysco Show Hou 2026', 'Sysco Houston', 2026),
  ('Pizza Expo 2026', 'International Pizza Expo 2026', 2026),
  ('IDDBA 2026', 'IDDBA 2026', 2026),
  ('LRA Show 2026', 'Louisiana Restaurant Association Show', 2026),
  ('SFF 2026', 'Summer Fancy Food Show 2026', 2026)
), target as (
  select m.detail, s.id as show_id,
         left(trim(lower(regexp_replace(regexp_replace(s.name, '\m(19|20)\d{2}\M', '', 'g'), '\s+', ' ', 'g'))) || ' ' || m.yr, 60) as tag
  from map m
  join public.trade_shows s on s.name = m.show_name and extract(year from s.starts_on) = m.yr and s.deleted_at is null
)
update public.contacts c
set trade_show_id = t.show_id,
    tags = case when t.tag = any (coalesce(c.tags, '{}')) then c.tags else coalesce(c.tags, '{}') || t.tag end
from target t
where c.custom->>'lead_source_detail' = t.detail
  and c.trade_show_id is null
  and c.deleted_at is null;

-- ===== 20261217000000_deal_brokers.sql =====
-- 11 Dec 2026 (Juandiego's walkthrough, approved by joe): deals that come through a broker.
-- A broker is a company with category "Broker" (companies.channel = 'broker'). A deal keeps
-- its end customer in company_id and can also name the broker in broker_id. The deal shows on
-- both accounts but is one row, so every total counts it once.
-- Safe to run more than once.

-- 1) The broker on a deal (empty = sold direct).
alter table public.deals add column if not exists broker_id uuid references public.companies (id) on delete set null;
create index if not exists deals_broker on public.deals (broker_id) where broker_id is not null;

-- 2) Broker contacts added on 8 Dec without a company (Cruise Marketing, Star Food Sales,
-- Next Phase Enterprises, Chilay): give each broker firm its own account, category Broker,
-- owned by the rep who owns the contact, and link the contacts to it.
insert into public.companies (name, channel, account_type, owner_id)
select distinct on (lower(trim(k.company_name))) trim(k.company_name), 'broker', 'prospect', k.owner_id
from public.contacts k
where k.deleted_at is null and k.company_id is null and 'broker' = any (k.tags)
  and coalesce(trim(k.company_name), '') <> ''
  and not exists (select 1 from public.companies c where c.deleted_at is null and lower(c.name) = lower(trim(k.company_name)))
order by lower(trim(k.company_name)), k.created_at;

update public.contacts k set company_id = c.id
from public.companies c
where k.deleted_at is null and k.company_id is null and 'broker' = any (k.tags)
  and c.deleted_at is null and lower(c.name) = lower(trim(k.company_name));

notify pgrst, 'reload schema';

-- ===== 20261218000000_account_files.sql =====
-- 11 Dec 2026 (Juandiego's walkthrough, plan group B): files on each account and meeting notes.
-- * account_files: quotes, proposals, contracts and photos kept on a company for years, optionally
--   attached to one activity (a meeting, visit, call or note). The file itself sits in the private
--   sales-files bucket under accounts/<company id>/<uploader id>/.
-- * activities.meeting_notes: the notes of a meeting or visit. They open from the feed and are not
--   printed in it, so the activity feed stays short.
-- Removing a file only hides it (deleted_at): a quote deleted by mistake can be brought back.
-- Safe to run more than once.

create table if not exists public.account_files (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  activity_id uuid references public.activities(id) on delete set null,
  name text not null check (length(trim(name)) between 1 and 160),
  kind text not null default 'other' check (kind in ('quote', 'proposal', 'contract', 'photo', 'other')),
  path text not null unique check (path like 'accounts/%' and position('..' in path) = 0),
  size_bytes bigint check (size_bytes is null or size_bytes between 0 and 10485760),
  mime text,
  uploaded_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references public.profiles(id)
);
create index if not exists account_files_company on public.account_files (company_id, created_at desc) where deleted_at is null;
create index if not exists account_files_activity on public.account_files (activity_id) where activity_id is not null;

alter table public.account_files enable row level security;

-- Everyone signed in sees an account's files (reps see every account). A file on a private
-- activity is seen only by those who can see that activity.
drop policy if exists account_files_read on public.account_files;
create policy account_files_read on public.account_files for select to authenticated
  using (public.my_role() is not null
         and (activity_id is null or exists (select 1 from public.activities a where a.id = activity_id)));

drop policy if exists account_files_insert on public.account_files;
create policy account_files_insert on public.account_files for insert to authenticated
  with check (public.can_write() and uploaded_by = auth.uid() and deleted_at is null);

-- Rename, change the type or remove (soft): the person who uploaded it, or a manager.
drop policy if exists account_files_update on public.account_files;
create policy account_files_update on public.account_files for update to authenticated
  using (public.can_write() and (uploaded_by = auth.uid() or public.is_manager()))
  with check (public.can_write());

drop trigger if exists account_files_audit on public.account_files;
create trigger account_files_audit after insert or update or delete on public.account_files for each row execute function public.audit();

-- Storage: anyone who can write may add files under accounts/<company>/<their own id>/.
-- Reading is already open to every signed-in user (policy sales_files_obj_read).
drop policy if exists sales_files_obj_insert_account_files on storage.objects;
create policy sales_files_obj_insert_account_files on storage.objects for insert to authenticated
  with check (
    bucket_id = 'sales-files'
    and public.can_write()
    and (storage.foldername(name))[1] = 'accounts'
    and (storage.foldername(name))[3] = auth.uid()::text
  );

-- Meeting notes (long, dictated). Any rep may add to them, like the note on an activity:
-- guard_activity_edit only locks the other columns.
alter table public.activities add column if not exists meeting_notes text;
alter table public.activities drop constraint if exists activities_meeting_notes_len;
alter table public.activities add constraint activities_meeting_notes_len check (meeting_notes is null or length(meeting_notes) <= 20000);

notify pgrst, 'reload schema';

-- ===== 20261219000000_orders.sql =====
-- 14 Dec 2026 (joe + Renee, customer service): what each account has bought, and the order form
-- reps fill and email to customer service.
-- * orders: one per order or invoice; kind 'year_total' holds a full-year total per item from a
--   sales file (no single date), so the account page can show "2025: 3,052 lb".
-- * order_lines: the products on it (catalog item when known, code + description always kept).
-- * app_settings: small admin settings; 'orders_email' = customer service address orders go to.
-- Orders are NOT a rep metric (customer service takes orders): nothing on the dashboards reads them.
-- Safe to run more than once.

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  kind text not null default 'order' check (kind in ('order', 'invoice', 'year_total')),
  order_date date not null default current_date,
  reference text check (reference is null or length(reference) <= 120),
  po_number text check (po_number is null or length(po_number) <= 60),
  ship_to text check (ship_to is null or length(ship_to) <= 300),
  delivery_date date,
  bill_to text check (bill_to is null or length(bill_to) <= 300),
  payment_terms text check (payment_terms is null or length(payment_terms) <= 60),
  -- the deal this order closed (Send sales order on a deal marks it Won)
  deal_id uuid references public.deals(id) on delete set null,
  status text not null default 'sent' check (status in ('draft', 'sent', 'confirmed', 'invoiced', 'cancelled')),
  notes text check (notes is null or length(notes) <= 2000),
  total numeric(14, 2),
  sent_to text,
  sent_at timestamptz,
  -- 'crm' (New order form) or 'import:<file name>'
  source text not null default 'crm',
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
-- Columns added after the first version of this file (safe if they already exist).
alter table public.orders add column if not exists bill_to text;
alter table public.orders add column if not exists payment_terms text;
alter table public.orders add column if not exists deal_id uuid references public.deals(id) on delete set null;
create index if not exists orders_deal on public.orders (deal_id) where deal_id is not null;
create index if not exists orders_company on public.orders (company_id, order_date desc) where deleted_at is null;
create index if not exists orders_source on public.orders (source);

create table if not exists public.order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  position int not null default 0,
  product_id uuid references public.products(id) on delete set null,
  sku text,
  description text not null check (length(description) between 1 and 200),
  pack text,
  qty numeric(14, 3) not null,
  unit text,
  unit_price numeric(14, 4),
  amount numeric(14, 2),
  lbs numeric(14, 3)
);
alter table public.order_lines add column if not exists pack text;
create index if not exists order_lines_order on public.order_lines (order_id, position);

alter table public.orders enable row level security;
alter table public.order_lines enable row level security;

-- Everyone signed in sees what an account buys (reps see every account, joe 10 Dec).
drop policy if exists orders_read on public.orders;
create policy orders_read on public.orders for select to authenticated using (public.my_role() is not null);
drop policy if exists orders_insert on public.orders;
create policy orders_insert on public.orders for insert to authenticated
  with check (public.can_write() and created_by = auth.uid());
-- Change or cancel: whoever wrote it, or a manager. Removing is soft (deleted_at), managers only.
drop policy if exists orders_update on public.orders;
create policy orders_update on public.orders for update to authenticated
  using (public.can_write() and (created_by = auth.uid() or public.is_manager()))
  with check (public.can_write() and (deleted_at is null or public.is_manager()));
drop policy if exists orders_delete on public.orders;
create policy orders_delete on public.orders for delete to authenticated using (public.is_manager());

drop policy if exists order_lines_read on public.order_lines;
create policy order_lines_read on public.order_lines for select to authenticated using (public.my_role() is not null);
drop policy if exists order_lines_write on public.order_lines;
create policy order_lines_write on public.order_lines for all to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and public.can_write() and (o.created_by = auth.uid() or public.is_manager())))
  with check (exists (select 1 from public.orders o where o.id = order_id and public.can_write() and (o.created_by = auth.uid() or public.is_manager())));

drop trigger if exists orders_audit on public.orders;
create trigger orders_audit after insert or update or delete on public.orders for each row execute function public.audit();

create table if not exists public.app_settings (
  key text primary key check (key ~ '^[a-z_]{2,40}$'),
  value text check (value is null or length(value) <= 500),
  updated_by uuid references public.profiles(id) default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
drop policy if exists app_settings_read on public.app_settings;
create policy app_settings_read on public.app_settings for select to authenticated using (public.my_role() is not null);
drop policy if exists app_settings_write on public.app_settings;
create policy app_settings_write on public.app_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());

notify pgrst, 'reload schema';

-- ===== 20261220000000_order_prices.sql =====
-- Sales order prices (Renee, head of customer service, 14 Dec 2026).
-- Reps no longer type prices on an order: each line is the Regular list price or, when the catalog
-- has a promotion running, the Promotion price. Admins set promotions in the Catalog.
-- Safe to run more than once.

-- 1. Promotion price per price list column, with the dates it runs.
alter table public.products
  add column if not exists promo_price numeric(12,2),
  add column if not exists promo_dist_delivered numeric(12,2),
  add column if not exists promo_retail_fob numeric(12,2),
  add column if not exists promo_retail_delivered numeric(12,2),
  add column if not exists promo_start date,
  add column if not exists promo_end date;

-- The price file's promo notes ("Promo $6.68/lb to 12/31/26") are Distributor FOB promotions:
-- copy the price and end date into the new columns once. The note stays as it is.
update public.products
set promo_price = substring(promo from '\$\s*([0-9]+(?:\.[0-9]+)?)')::numeric,
    promo_end = coalesce(promo_end, to_date(substring(promo from 'to\s+([0-9]{1,2}/[0-9]{1,2}/[0-9]{2,4})'), 'MM/DD/YY'))
where promo ~ '\$\s*[0-9]' and promo_price is null;

-- 2. Order lines remember which price was used and what it is per (case or lb).
alter table public.order_lines
  add column if not exists price_type text,
  add column if not exists price_unit text;
do $$ begin
  alter table public.order_lines add constraint order_lines_price_type_check check (price_type is null or price_type in ('regular', 'promo'));
exception when duplicate_object then null; end $$;

notify pgrst, 'reload schema';

-- ===== 20261221000000_order_fulfillment.sql =====
-- Sales order: delivered by us or picked up by the customer (joe, 14 Dec 2026).
-- Decides the bulk minimum: delivered bulk needs a full (mixed) pallet, pickup does not.
-- The minimum order rules themselves are a row in app_settings ('order_rules'), set on Team → Orders.
-- Safe to run more than once.
alter table public.orders
  add column if not exists fulfillment text check (fulfillment is null or fulfillment in ('delivery', 'pickup'));
comment on column public.orders.fulfillment is 'delivery = Tudela Draws delivers, pickup = customer picks up (FOB). Null on old orders.';

-- ===== 20261221000000_order_holds.sql =====
-- Orders customer service can't enter yet (14 Dec 2026). A sent order can be put "on hold" with
-- its reasons (by customer service in the CRM, or loaded from the order desk's daily file); the
-- rep who sent it gets an alert with a reply to the customer ready to send.
-- * orders.status gains 'held'
-- * orders.hold: { reasons: [{ id, line, detail }], note, by, at, source, replied_at }
-- Nothing else changes: who may update an order is the same rule as before (writer or manager).
-- Safe to run more than once.

alter table public.orders add column if not exists hold jsonb;
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('draft', 'sent', 'held', 'confirmed', 'invoiced', 'cancelled'));
create index if not exists orders_held on public.orders (created_by) where status = 'held' and deleted_at is null;

notify pgrst, 'reload schema';

-- ===== 20261223000000_order_desk_link.sql =====
-- Orders from the CRM go to the order desk automatically (14 Dec 2026).
-- Every sales order a rep sends from the CRM is picked up by the order desk (backend
-- maestri-infinity-backend, tools/crm_intake.js), checked with the same rules as every other order,
-- and the result is written back here so the rep and customer service see it on the order:
-- * orders.desk_status: null = waiting for the desk, 'ready' = every check passed (customer service enters it),
--   'to_cs' = customer service checks it first, 'held' = the rep must ask the customer (rep gets an alert)
-- * orders.desk: { status, reasons[], headline, ack_check[], checked_at, run }
-- Nothing is entered in Infinity and nothing is sent to a customer from here.
-- Only the order desk (database owner / service role) can read the feed or write results:
-- reps and the app's public key cannot call these functions.
-- Safe to run more than once. Needs 20261221000000_order_holds.sql and _order_fulfillment.sql first.

alter table public.orders add column if not exists desk_status text;
alter table public.orders add column if not exists desk jsonb;
alter table public.orders add column if not exists desk_checked_at timestamptz;
alter table public.orders drop constraint if exists orders_desk_status_check;
alter table public.orders add constraint orders_desk_status_check
  check (desk_status is null or desk_status in ('ready', 'to_cs', 'held'));
create index if not exists orders_desk_waiting on public.orders (created_at)
  where source = 'crm' and desk_checked_at is null and deleted_at is null;

-- Orders the desk hasn't checked yet, with everything printed on the Excel the CRM sends.
create or replace function public.desk_feed(max_rows int default 50)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'created_at'), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', o.id, 'reference', o.reference, 'created_at', o.created_at, 'order_date', o.order_date,
      'po_number', o.po_number, 'delivery_date', o.delivery_date, 'payment_terms', o.payment_terms,
      'fulfillment', o.fulfillment, 'ship_to', o.ship_to, 'bill_to', o.bill_to, 'notes', o.notes, 'total', o.total, 'status', o.status,
      'account', c.name, 'customer_code', c.customer_code, 'price_list', c.price_list,
      'contact', ct.full_name, 'contact_email', ct.email, 'contact_phone', ct.phone,
      'rep', p.full_name, 'rep_email', p.email,
      'lines', (select coalesce(jsonb_agg(jsonb_build_object('position', l.position, 'sku', l.sku, 'description', l.description,
                 'qty', l.qty, 'unit', l.unit, 'unit_price', l.unit_price, 'price_unit', l.price_unit, 'price_type', l.price_type) order by l.position), '[]'::jsonb)
                from public.order_lines l where l.order_id = o.id)) as x
    from public.orders o
    join public.companies c on c.id = o.company_id
    left join public.contacts ct on ct.id = o.contact_id
    left join public.profiles p on p.id = o.created_by
    where o.source = 'crm' and o.kind = 'order' and o.status in ('sent', 'held', 'confirmed')
      and o.desk_checked_at is null and o.deleted_at is null
    order by o.created_at limit greatest(1, least(max_rows, 500))
  ) t;
$$;

-- The desk's result for one order. A rep-answerable hold puts a still-open order on hold
-- (unless customer service already did), which gives the rep the "Orders on hold" alert.
create or replace function public.desk_report(order_id uuid, result jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare st text := result->>'status'; cur text; h jsonb := result->'hold';
begin
  if st is null or st not in ('ready', 'to_cs', 'held') then raise exception 'bad desk status %', st; end if;
  select status into cur from public.orders where id = order_id and source = 'crm' and deleted_at is null for update;
  if cur is null then return 'not found'; end if;
  update public.orders set desk_status = st, desk = result - 'hold', desk_checked_at = now() where id = order_id;
  if st = 'held' and h is not null and jsonb_typeof(h->'reasons') = 'array' and cur = 'sent' then
    update public.orders set status = 'held', hold = h, updated_at = now() where id = order_id;
    return 'held';
  end if;
  return st;
end $$;

revoke all on function public.desk_feed(int) from public, anon, authenticated;
revoke all on function public.desk_report(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.desk_feed(int) to service_role;
grant execute on function public.desk_report(uuid, jsonb) to service_role;

notify pgrst, 'reload schema';

-- ===== 20261224000000_booking_links.sql =====
-- Personal booking links (joe, 14 Dec 2026): every rep has a public page /book/<name> where
-- clients pick a free time. Free times = the rep's working hours (default Mon-Fri 9-5 in their
-- time zone, editable in Settings) minus their Google/Outlook busy times and CRM bookings.
--
-- The public page has no sign-in and hosting has no server key, so it works through the
-- functions below with the anon key (same pattern as capture_lead). Anything sensitive
-- (the sealed calendar sign-in, writing a booking) needs a proof only the CRM server can make:
-- an HMAC of the rep's id with the hosting secret TOKEN_KEY. The database keeps only its hash
-- (server_check), written when the rep's settings are saved.

create table if not exists public.booking_pages (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'),
  enabled boolean not null default true,
  time_zone text not null default 'America/Lima',
  days int[] not null default '{1,2,3,4,5}', -- 0 = Sunday ... 6 = Saturday
  start_min int not null default 540 check (start_min between 0 and 1439), -- 9:00
  end_min int not null default 1020 check (end_min between 1 and 1440),    -- 17:00
  meeting_min int not null default 30 check (meeting_min between 10 and 240),
  buffer_min int not null default 0 check (buffer_min between 0 and 120),
  days_ahead int not null default 30 check (days_ahead between 1 and 90),
  notice_hours int not null default 4 check (notice_hours between 0 and 168),
  video boolean not null default true,
  intro text check (intro is null or length(intro) <= 500),
  server_check text,
  updated_at timestamptz not null default now(),
  constraint booking_pages_hours check (end_min > start_min)
);
-- The rep's own Teams/Zoom link (Settings → Video meetings), put in invites for bookings. Added 14 Dec.
alter table public.booking_pages add column if not exists meeting_url text check (meeting_url is null or (meeting_url ~ '^https://' and length(meeting_url) <= 1500));
alter table public.booking_pages enable row level security;
drop policy if exists booking_pages_read on public.booking_pages;
create policy booking_pages_read on public.booking_pages for select to authenticated using (user_id = auth.uid() or public.is_manager());
drop policy if exists booking_pages_insert on public.booking_pages;
create policy booking_pages_insert on public.booking_pages for insert to authenticated with check (user_id = auth.uid());
drop policy if exists booking_pages_update on public.booking_pages;
create policy booking_pages_update on public.booking_pages for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  name text not null,
  email text not null,
  company text,
  phone text,
  note text,
  contact_id uuid references public.contacts (id) on delete set null,
  task_id uuid references public.tasks (id) on delete set null,
  event_ref text,
  ip_hash text,
  status text not null default 'booked' check (status in ('booked', 'cancelled')),
  created_at timestamptz not null default now()
);
create index if not exists bookings_user_time on public.bookings (user_id, starts_at);
create index if not exists bookings_created on public.bookings (created_at desc);
alter table public.bookings enable row level security;
drop policy if exists bookings_read on public.bookings;
create policy bookings_read on public.bookings for select to authenticated using (user_id = auth.uid() or public.is_manager());
drop policy if exists bookings_update on public.bookings;
create policy bookings_update on public.bookings for update to authenticated using (user_id = auth.uid() or public.is_manager());

-- The public page: who the rep is, their hours, and their CRM busy times in the window.
create or replace function public.booking_page_info(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  b public.booking_pages;
  v_name text;
  v_from timestamptz := now() - interval '1 day';
  v_to timestamptz;
begin
  select * into b from public.booking_pages where slug = lower(p_slug) and enabled;
  if b.user_id is null then return null; end if;
  select full_name into v_name from public.profiles where id = b.user_id and active;
  if v_name is null then return null; end if;
  v_to := now() + make_interval(days => b.days_ahead + 1);
  return jsonb_build_object(
    'user_id', b.user_id, 'slug', b.slug, 'name', v_name, 'time_zone', b.time_zone, 'days', to_jsonb(b.days),
    'start_min', b.start_min, 'end_min', b.end_min, 'meeting_min', b.meeting_min, 'buffer_min', b.buffer_min,
    'days_ahead', b.days_ahead, 'notice_hours', b.notice_hours, 'video', b.video, 'intro', b.intro,
    'ready', b.server_check is not null,
    'busy', coalesce((
      select jsonb_agg(jsonb_build_array(s, e)) from (
        select k.starts_at as s, k.ends_at as e from public.bookings k
        where k.user_id = b.user_id and k.status = 'booked' and k.ends_at > v_from and k.starts_at < v_to
        union all
        -- planned calls and visits in the CRM (they may not be in the rep's calendar)
        select t.due_at, t.due_at + make_interval(mins => b.meeting_min) from public.tasks t
        where t.assignee_id = b.user_id and t.status = 'open' and t.kind in ('call', 'visit')
          and t.due_at > v_from and t.due_at < v_to
      ) x), '[]'::jsonb));
end $$;
revoke all on function public.booking_page_info(text) from public;
grant execute on function public.booking_page_info(text) to anon, authenticated;

create or replace function public.booking_proof_ok(p_user uuid, p_proof text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from public.booking_pages b where b.user_id = p_user and b.server_check is not null
    and p_proof is not null and b.server_check = encode(extensions.digest(p_proof, 'sha256'), 'hex'))
$$;
revoke all on function public.booking_proof_ok(uuid, text) from public, anon, authenticated;

-- The rep's sealed calendar sign-in (AES-GCM, only the server can open it), for busy times and the invite.
create or replace function public.booking_connection(p_user uuid, p_proof text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r public.calendar_connections;
begin
  if not public.booking_proof_ok(p_user, p_proof) then return null; end if;
  select * into r from public.calendar_connections where user_id = p_user and status = 'ok';
  if r.user_id is null then return null; end if;
  return jsonb_build_object('provider', r.provider, 'email', r.account_email, 'sealed', r.refresh_token_enc, 'scopes', r.scopes);
end $$;
revoke all on function public.booking_connection(uuid, text) from public;
grant execute on function public.booking_connection(uuid, text) to anon, authenticated;

-- Microsoft hands out a new refresh token on each use: keep the newest.
create or replace function public.booking_connection_save(p_user uuid, p_proof text, p_sealed text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.booking_proof_ok(p_user, p_proof) or p_sealed !~ '^v1\.' then return; end if;
  update public.calendar_connections set refresh_token_enc = p_sealed, updated_at = now() where user_id = p_user;
end $$;
revoke all on function public.booking_connection_save(uuid, text, text) from public;
grant execute on function public.booking_connection_save(uuid, text, text) to anon, authenticated;

-- A client books a time: checks, then the contact (matched, never duplicated), a task on the
-- rep's My day, a "Meeting scheduled" line on the contact, and the booking itself.
create or replace function public.booking_create(p_user uuid, p_proof text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  b public.booking_pages;
  v_start timestamptz;
  v_end timestamptz;
  v_name text := left(trim(coalesce(p ->> 'name', '')), 120);
  v_email text := lower(left(trim(coalesce(p ->> 'email', '')), 200));
  v_company text := nullif(left(trim(coalesce(p ->> 'company', '')), 160), '');
  v_phone text := nullif(left(trim(coalesce(p ->> 'phone', '')), 40), '');
  v_note text := nullif(left(trim(coalesce(p ->> 'note', '')), 1500), '');
  v_ip text := nullif(p ->> 'ip_hash', '');
  v_lang text := case when p ->> 'lang' = 'it' then 'it' else 'en' end;
  v_first text;
  v_last text;
  v_contact uuid;
  v_company_id uuid;
  v_created boolean := false;
  v_task uuid;
  v_id uuid;
  v_title text;
  v_rep_it boolean;
  v_shown_company text;
begin
  if not public.booking_proof_ok(p_user, p_proof) then return jsonb_build_object('ok', false, 'error', 'not_ready'); end if;
  select * into b from public.booking_pages where user_id = p_user and enabled;
  if b.user_id is null then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  begin
    v_start := (p ->> 'start')::timestamptz;
  exception when others then return jsonb_build_object('ok', false, 'error', 'time');
  end;
  v_end := v_start + make_interval(mins => b.meeting_min);
  if v_name = '' or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('ok', false, 'error', 'details'); end if;
  if v_start < now() + make_interval(hours => b.notice_hours) or v_start > now() + make_interval(days => b.days_ahead + 1) then
    return jsonb_build_object('ok', false, 'error', 'time');
  end if;

  -- Anti-spam: per visitor, per email and per rep.
  if v_ip is not null and (select count(*) from public.bookings where ip_hash = v_ip and created_at > now() - interval '1 hour') >= 3 then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;
  if (select count(*) from public.bookings where email = v_email and status = 'booked' and created_at > now() - interval '1 day') >= 3 then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;
  if (select count(*) from public.bookings where user_id = p_user and created_at > now() - interval '1 day') >= 20 then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;

  -- One booking per time: two people clicking the same slot, only the first gets it.
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  if exists (select 1 from public.bookings where user_id = p_user and status = 'booked'
      and starts_at < v_end + make_interval(mins => b.buffer_min) and ends_at > v_start - make_interval(mins => b.buffer_min)) then
    return jsonb_build_object('ok', false, 'error', 'taken');
  end if;

  -- The contact: same email (work or personal), then same phone; otherwise a new one for this rep.
  select c.id, c.company_id into v_contact, v_company_id from public.contacts c
  where c.deleted_at is null and (c.email = v_email or c.email_personal = v_email) limit 1;
  if v_contact is null and v_phone is not null then
    select c.id, c.company_id into v_contact, v_company_id from public.contacts c
    where c.deleted_at is null and (c.phone = v_phone or c.mobile = v_phone) limit 1;
  end if;
  if v_contact is not null then
    update public.contacts c set
      email = coalesce(c.email, case when c.email_personal = v_email then null else v_email end),
      phone = coalesce(c.phone, case when c.mobile = v_phone then null else v_phone end),
      company_name = coalesce(c.company_name, v_company)
    where c.id = v_contact;
  else
    -- Their company if the CRM already has it (same name, or same email domain); never a new company.
    if v_company is not null then
      select co.id into v_company_id from public.companies co where co.deleted_at is null and co.name_key = public.fold(v_company) limit 1;
    end if;
    if v_company_id is null and split_part(v_email, '@', 2) !~ '^(gmail|googlemail|yahoo|hotmail|outlook|live|icloud|me|aol|msn|libero|virgilio|alice|tiscali|proton|protonmail)\.' then
      select co.id into v_company_id from public.companies co where co.deleted_at is null and co.domain = split_part(v_email, '@', 2) limit 1;
    end if;
    v_first := split_part(v_name, ' ', 1);
    v_last := trim(substr(v_name, length(v_first) + 1));
    insert into public.contacts (first_name, last_name, email, phone, company_id, company_name, status, lead_source, source_detail, owner_id, tags, language)
    values (initcap(v_first), initcap(v_last), v_email, v_phone, v_company_id, v_company, 'lead', 'booking_link',
      'Booked a meeting with the booking link', p_user, array['booking-link'], v_lang)
    returning id into v_contact;
    v_created := true;
  end if;

  -- Written for the rep, in the rep's language; the company as the CRM spells it.
  select locale = 'it' into v_rep_it from public.profiles where id = p_user;
  select coalesce(c.company_name, v_company) into v_shown_company from public.contacts c where c.id = v_contact;
  v_title := left((case when v_rep_it then 'Incontro: ' else 'Meeting: ' end) || v_name || coalesce(' (' || v_shown_company || ')', ''), 200);
  insert into public.tasks (title, due_at, priority, status, kind, assignee_id, contact_id, company_id)
  values (v_title, v_start, 'high', 'open', 'follow_up', p_user, v_contact, v_company_id)
  returning id into v_task;
  insert into public.bookings (user_id, starts_at, ends_at, name, email, company, phone, note, contact_id, task_id, ip_hash)
  values (p_user, v_start, v_end, v_name, v_email, v_company, v_phone, v_note, v_contact, v_task, v_ip)
  returning id into v_id;
  -- On the contact's history right away, like a meeting the rep booked ("sch:" = scheduled entry).
  insert into public.activities (type, outcome, occurred_at, subject, body, contact_id, company_id, owner_id)
  values ('note', 'meeting_set', now(), 'sch:meeting:task-' || v_task,
    left(v_title || ' · ' || to_char(v_start at time zone b.time_zone, case when v_rep_it then 'DD/MM HH24:MI' else 'Dy Mon DD, HH12:MI AM' end) || ' · ' ||
      (case when v_rep_it then 'prenotato dal cliente con il tuo link' else 'booked by the client with your link' end) ||
      coalesce(E'\n' || v_note, ''), 500),
    v_contact, v_company_id, p_user);
  delete from public.bookings where created_at < now() - interval '400 days';
  return jsonb_build_object('ok', true, 'id', v_id, 'contact_id', v_contact, 'task_id', v_task, 'created', v_created, 'title', v_title,
    'end', v_end, 'meeting_min', b.meeting_min, 'video', b.video, 'meeting_url', case when b.video then b.meeting_url end);
end $$;
revoke all on function public.booking_create(uuid, text, jsonb) from public;
grant execute on function public.booking_create(uuid, text, jsonb) to anon, authenticated;

-- After the invite went into the rep's calendar: remember the event, so the calendar doesn't show it twice.
create or replace function public.booking_attach(p_user uuid, p_proof text, p_id uuid, p_event text, p_uid text) returns void
language plpgsql security definer set search_path = public as $$
declare k public.bookings;
begin
  if not public.booking_proof_ok(p_user, p_proof) then return; end if;
  select * into k from public.bookings where id = p_id and user_id = p_user;
  if k.id is null then return; end if;
  update public.bookings set event_ref = left(p_event, 300) where id = k.id;
  update public.tasks set external_event_id = left(p_event, 300) where id = k.task_id;
  if coalesce(p_uid, '') <> '' then
    update public.activities set subject = left('sch:meeting:' || p_uid, 200)
    where owner_id = p_user and subject = 'sch:meeting:task-' || k.task_id;
  end if;
end $$;
revoke all on function public.booking_attach(uuid, text, uuid, text, text) from public;
grant execute on function public.booking_attach(uuid, text, uuid, text, text) to anon, authenticated;

-- ===== 20261225000000_notifications_sample_approvals.sql =====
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

-- ===== 20261226000000_sales_summary.sql =====
-- 15 Dec 2026 (joe): "see in total what each client is buying and how much" (ALDI has 4,000+ invoices).
-- The account page used to add up only the newest 300 orders in the browser. These two functions add up
-- ALL invoice history in the database and send back small totals, so a big account costs the page no more
-- than a small one (Cloudflare free CPU limit, see project notes on Error 1102).
--
-- * account_sales(company, from, to, prev_from, prev_to, bucket): one account. Totals for the period and the
--   period before, every item it bought (cases, lb, $, last date), a time line (day/week/month), every year.
-- * sales_ranking(from, to, prev_from, prev_to): admin/manager only. Clients and items ranked, monthly line.
--
-- Counted: invoices only (kind 'invoice', the monthly sales file), credits included as negatives. Orders
-- typed in the CRM are left out: they come back as invoices in the next monthly file, so adding them would
-- count a sale twice. Cases = lines sold by the case; lb = pounds on every line.
-- Dollars for reps: app_settings 'sales_money_reps' = 'no' hides $ from reps here (default: shown).
-- Safe to run more than once.

create index if not exists orders_kind_date on public.orders (kind, order_date) where deleted_at is null;

create or replace function public.sales_money_visible() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_manager()
    or (public.my_role() is not null
        and coalesce((select lower(value) from public.app_settings where key = 'sales_money_reps'), 'yes') <> 'no')
$$;

create or replace function public.account_sales(
  p_company uuid, p_from date, p_to date, p_prev_from date default null, p_prev_to date default null, p_bucket text default 'month'
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  money boolean;
  b text := case when p_bucket in ('day', 'week', 'month', 'year') then p_bucket else 'month' end;
  res jsonb;
begin
  if public.my_role() is null then raise exception 'not allowed'; end if;
  money := public.sales_money_visible();

  with l as (
    select o.id as order_id, o.order_date, o.reference, coalesce(o.total, 0) as total,
           ln.sku, ln.description, ln.product_id, ln.unit,
           case when ln.unit = 'case' then ln.qty else 0 end as cases,
           coalesce(ln.lbs, 0) as lbs, coalesce(ln.amount, 0) as amount
    from public.orders o join public.order_lines ln on ln.order_id = o.id
    where o.company_id = p_company and o.kind = 'invoice' and o.deleted_at is null and o.status <> 'cancelled'
  ),
  cur as (select * from l where order_date between p_from and p_to),
  tot as (
    select count(distinct order_id) filter (where total >= 0) as invoices,
           count(distinct order_id) filter (where total < 0) as credits,
           sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs,
           min(order_date) as first_date, max(order_date) as last_date
    from cur
  ),
  prev as (
    select count(distinct order_id) filter (where total >= 0) as invoices,
           sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs
    from l where p_prev_from is not null and order_date between p_prev_from and p_prev_to
  ),
  everything as (
    select count(distinct order_id) filter (where total >= 0) as invoices,
           sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs,
           min(order_date) as first_date, max(order_date) as last_date
    from l
  ),
  items as (
    select coalesce(nullif(sku, ''), description) as k,
           max(sku) as sku, max(description) as description, (array_agg(product_id) filter (where product_id is not null))[1] as product_id,
           sum(cases) as cases, sum(lbs) as lbs, sum(amount) as amount,
           count(distinct order_id) as invoices, max(order_date) as last_date
    from cur group by 1
  ),
  prev_items as (
    select coalesce(nullif(sku, ''), description) as k, sum(cases) as cases, sum(lbs) as lbs, sum(amount) as amount
    from l where p_prev_from is not null and order_date between p_prev_from and p_prev_to group by 1
  ),
  line as (
    select date_trunc(b, order_date)::date as d, count(distinct order_id) filter (where total >= 0) as invoices,
           sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs
    from cur group by 1
  ),
  years as (
    select extract(year from order_date)::int as y, count(distinct order_id) filter (where total >= 0) as invoices,
           sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs, count(distinct coalesce(nullif(sku, ''), description)) as items
    from l group by 1
  ),
  last_inv as (
    select order_id, order_date, reference, total from l where total >= 0 order by order_date desc, order_id limit 1
  )
  select jsonb_build_object(
    'money', money,
    'totals', (select jsonb_build_object('invoices', coalesce(invoices, 0), 'credits', coalesce(credits, 0),
                 'amount', case when money then coalesce(amount, 0) end, 'cases', coalesce(cases, 0), 'lbs', coalesce(lbs, 0),
                 'first_date', first_date, 'last_date', last_date) from tot),
    'prev', (select jsonb_build_object('invoices', coalesce(invoices, 0), 'amount', case when money then coalesce(amount, 0) end,
                 'cases', coalesce(cases, 0), 'lbs', coalesce(lbs, 0)) from prev),
    'all', (select jsonb_build_object('invoices', coalesce(invoices, 0), 'amount', case when money then coalesce(amount, 0) end,
                 'cases', coalesce(cases, 0), 'lbs', coalesce(lbs, 0), 'first_date', first_date, 'last_date', last_date) from everything),
    'items', coalesce((select jsonb_agg(jsonb_build_object('sku', i.sku, 'description', i.description, 'product_id', i.product_id,
                 'cases', i.cases, 'lbs', i.lbs, 'amount', case when money then i.amount end, 'invoices', i.invoices, 'last_date', i.last_date,
                 'prev_cases', coalesce(p.cases, 0), 'prev_lbs', coalesce(p.lbs, 0), 'prev_amount', case when money then coalesce(p.amount, 0) end)
               order by i.amount desc, i.lbs desc)
               from (select * from items order by amount desc, lbs desc limit 300) i left join prev_items p on p.k = i.k), '[]'::jsonb),
    'line', coalesce((select jsonb_agg(jsonb_build_object('d', d, 'invoices', invoices, 'amount', case when money then amount end,
                 'cases', cases, 'lbs', lbs) order by d) from line), '[]'::jsonb),
    'years', coalesce((select jsonb_agg(jsonb_build_object('year', y, 'invoices', invoices, 'amount', case when money then amount end,
                 'cases', cases, 'lbs', lbs, 'items', items) order by y) from years), '[]'::jsonb),
    'last', (select jsonb_build_object('date', order_date, 'reference', reference, 'total', case when money then total end) from last_inv)
  ) into res;
  return res;
end $$;

create or replace function public.sales_ranking(
  p_from date, p_to date, p_prev_from date default null, p_prev_to date default null
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not public.is_manager() then raise exception 'not allowed'; end if;

  with l as (
    select o.id as order_id, o.company_id, o.order_date, coalesce(o.total, 0) as total, ln.sku, ln.description,
           case when ln.unit = 'case' then ln.qty else 0 end as cases, coalesce(ln.lbs, 0) as lbs, coalesce(ln.amount, 0) as amount
    from public.orders o join public.order_lines ln on ln.order_id = o.id
    where o.kind = 'invoice' and o.deleted_at is null and o.status <> 'cancelled'
      and (o.order_date between p_from and p_to or (p_prev_from is not null and o.order_date between p_prev_from and p_prev_to))
  ),
  cur as (select * from l where order_date between p_from and p_to),
  pv as (select * from l where p_prev_from is not null and order_date between p_prev_from and p_prev_to),
  clients as (
    select company_id, count(distinct order_id) filter (where total >= 0) as invoices, sum(amount) as amount,
           sum(cases) as cases, sum(lbs) as lbs, max(order_date) as last_date,
           count(distinct coalesce(nullif(sku, ''), description)) as items
    from cur group by 1
  ),
  prev_clients as (select company_id, sum(amount) as amount, sum(lbs) as lbs from pv group by 1),
  items as (
    select coalesce(nullif(sku, ''), description) as k, max(sku) as sku, max(description) as description,
           sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs, count(distinct company_id) as clients
    from cur group by 1
  ),
  prev_items as (select coalesce(nullif(sku, ''), description) as k, sum(amount) as amount from pv group by 1),
  months as (
    select date_trunc('month', order_date)::date as d, sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs,
           count(distinct order_id) filter (where total >= 0) as invoices
    from cur group by 1
  )
  select jsonb_build_object(
    'totals', (select jsonb_build_object('amount', coalesce(sum(amount), 0), 'cases', coalesce(sum(cases), 0), 'lbs', coalesce(sum(lbs), 0),
                 'invoices', count(distinct order_id) filter (where total >= 0), 'clients', count(distinct company_id)) from cur),
    'prev', (select jsonb_build_object('amount', coalesce(sum(amount), 0), 'cases', coalesce(sum(cases), 0), 'lbs', coalesce(sum(lbs), 0),
                 'clients', count(distinct company_id)) from pv),
    'clients', coalesce((select jsonb_agg(jsonb_build_object('company_id', c.company_id, 'name', co.name, 'province', co.province,
                 'channel', co.channel, 'assigned_to', co.custom ->> 'assigned_to', 'owner_id', co.owner_id,
                 'invoices', c.invoices, 'amount', c.amount, 'cases', c.cases, 'lbs', c.lbs, 'items', c.items, 'last_date', c.last_date,
                 'prev_amount', coalesce(p.amount, 0)) order by c.amount desc)
               from clients c join public.companies co on co.id = c.company_id left join prev_clients p on p.company_id = c.company_id), '[]'::jsonb),
    'lost', coalesce((select jsonb_agg(jsonb_build_object('company_id', p.company_id, 'name', co.name, 'prev_amount', p.amount) order by p.amount desc)
               from prev_clients p join public.companies co on co.id = p.company_id
               where p.amount > 0 and not exists (select 1 from clients c where c.company_id = p.company_id)), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('sku', i.sku, 'description', i.description, 'amount', i.amount, 'cases', i.cases,
                 'lbs', i.lbs, 'clients', i.clients, 'prev_amount', coalesce(p.amount, 0)) order by i.amount desc)
               from (select * from items order by amount desc limit 200) i left join prev_items p on p.k = i.k), '[]'::jsonb),
    'months', coalesce((select jsonb_agg(jsonb_build_object('d', d, 'amount', amount, 'cases', cases, 'lbs', lbs, 'invoices', invoices) order by d) from months), '[]'::jsonb)
  ) into res;
  return res;
end $$;

revoke execute on function public.sales_money_visible() from public, anon;
revoke execute on function public.account_sales(uuid, date, date, date, date, text) from public, anon;
revoke execute on function public.sales_ranking(date, date, date, date) from public, anon;
grant execute on function public.sales_money_visible() to authenticated;
grant execute on function public.account_sales(uuid, date, date, date, date, text) to authenticated;
grant execute on function public.sales_ranking(date, date, date, date) to authenticated;

-- ===== 20261227000000_long_meeting_notes.sql =====
-- 30: room for long recorded calls (joe, 15 Dec 2026: calls can run an hour or more).
-- Meeting notes = summary + next steps, then the full transcript folded underneath.
-- 250,000 characters is about a 2-hour call. Nothing else changes.
alter table public.activities drop constraint if exists activities_meeting_notes_len;
alter table public.activities add constraint activities_meeting_notes_len
  check (meeting_notes is null or length(meeting_notes) <= 250000);

-- ===== 20261229000000_email_signatures.sql =====
-- Email signatures (16 Dec 2026): each rep saves theirs once in Settings; the CRM adds it under every email
-- it sends from their mailbox. One row per person, only they can see or change it.
-- The logo lives in a public picture folder so the customer's mail app can show it.

create table if not exists public.email_signatures (
  user_id uuid primary key references auth.users (id) on delete cascade,
  html text not null default '' check (length(html) <= 30000),
  enabled boolean not null default true,
  logo_url text check (logo_url is null or logo_url ~* '^https://'),
  logo_width int not null default 170 check (logo_width between 40 and 400),
  updated_at timestamptz not null default now()
);

alter table public.email_signatures enable row level security;

drop policy if exists email_signatures_own on public.email_signatures;
create policy email_signatures_own on public.email_signatures for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.email_signatures to authenticated;

-- Logo pictures: public to read (emails show them), each person writes only in their own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('email-signatures', 'email-signatures', true, 1048576, array['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists email_signatures_obj_insert on storage.objects;
create policy email_signatures_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'email-signatures' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists email_signatures_obj_update on storage.objects;
create policy email_signatures_obj_update on storage.objects for update to authenticated
  using (bucket_id = 'email-signatures' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists email_signatures_obj_delete on storage.objects;
create policy email_signatures_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'email-signatures' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists email_signatures_obj_read on storage.objects;
create policy email_signatures_obj_read on storage.objects for select to authenticated
  using (bucket_id = 'email-signatures' and (storage.foldername(name))[1] = auth.uid()::text);

-- ===== 20261230000000_deal_stages_temperature.sql =====
-- Simpler deal stages + deal temperature (reps' feedback, 16 Dec 2026).
-- 1) Qualified and Negotiation are gone: their deals move to the nearest stage left
--    (Qualified -> New lead, Negotiation -> Proposal sent). Archived deals too, so reports stay clean.
--    stage_changed_at is kept: the trigger only touches it when the stage really changes, so we
--    put it back afterwards so "stuck 3+ weeks" warnings don't reset.
-- 2) deals.temperature: Hot / Mild / Cold, how keen the buyer is on THIS deal.
--    Separate from contacts.relationship (cold / warm / hot / champion).
-- Safe to run twice.

begin;

create temp table _keep_dates on commit drop as
  select id, stage_changed_at from public.deals where stage in ('qualified', 'negotiation');

update public.deals set stage = 'new' where stage = 'qualified';
update public.deals set stage = 'proposal' where stage = 'negotiation';
update public.deals d set stage_changed_at = k.stage_changed_at from _keep_dates k where d.id = k.id;

alter table public.deals drop constraint if exists deals_stage_check;
alter table public.deals add constraint deals_stage_check check (stage in ('new', 'sampling', 'proposal', 'won', 'lost'));

alter table public.deals add column if not exists temperature text;
alter table public.deals drop constraint if exists deals_temperature_check;
alter table public.deals add constraint deals_temperature_check check (temperature is null or temperature in ('hot', 'mild', 'cold'));

commit;

-- ===== 20261231000000_selling_manager.sql =====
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

-- ===== 20270101000000_folder_sync.sql =====
-- Automatic sync from the company folders (Franco, 16 Dec 2026: "I shouldn't be telling you when to update").
-- A small scheduled task on an office PC (scripts/folder-sync/) reads the synced SharePoint folders every
-- hour and, only when a file changed, sends its rows here:
--   * Sales report (Marketing/Analysis/Sales meeting/<date>/Sales Report by Item ... .xlsx, sheet "Doc 1")
--     -> orders (kind invoice/credit/debit), replacing the previous report, so Sales cards stay current.
--   * Item master (Operations/Master data/Product List Master Data ... .xlsx)
--     -> products.spec (case size, weights, pallet, shelf life, UPC/GTIN, ingredients) for the spec sheet.
--     Cost and purchase-price columns never leave the PC (the script only reads whitelisted headers).
-- The PC holds a sync key; only its SHA-256 is stored here (sync_keys, no policies = unreadable by users).
-- Calls are small batches so each stays well under the 3 s limit of the anon role.
-- Safe to run more than once.

create extension if not exists pgcrypto with schema extensions;

alter table public.products add column if not exists spec jsonb;
comment on column public.products.spec is 'Spec sheet facts from the item master file (folder sync). Never prices or costs.';

create table if not exists public.sync_keys (
  key_hash text primary key,
  label text,
  created_at timestamptz not null default now()
);
alter table public.sync_keys enable row level security;

-- Customer codes in the sales report that roll up to another account (ALDI stores, GFI branches, ...)
-- or are skipped (Italian suppliers, internal codes). Codes not listed match companies.customer_code.
create table if not exists public.sync_code_map (
  code text primary key,
  company_id uuid references public.companies(id) on delete cascade,
  skip boolean not null default false,
  note text
);
alter table public.sync_code_map enable row level security;
drop policy if exists sync_code_map_read on public.sync_code_map;
create policy sync_code_map_read on public.sync_code_map for select to authenticated using (public.is_manager());
drop policy if exists sync_code_map_write on public.sync_code_map;
create policy sync_code_map_write on public.sync_code_map for all to authenticated using (public.is_admin()) with check (public.is_admin());

create table if not exists public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('sales', 'items')),
  file_name text not null,
  file_stamp text not null,
  status text not null default 'running' check (status in ('running', 'done', 'held', 'failed')),
  stats jsonb not null default '{}',
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.sync_runs enable row level security;
drop policy if exists sync_runs_read on public.sync_runs;
create policy sync_runs_read on public.sync_runs for select to authenticated using (public.is_manager());

create table if not exists public.sync_seen (
  run_id uuid not null references public.sync_runs(id) on delete cascade,
  reference text not null,
  order_date date not null,
  primary key (run_id, reference, order_date)
);
alter table public.sync_seen enable row level security;

create index if not exists orders_ref_date on public.orders (reference, order_date) where kind = 'invoice';

create or replace function public.sync_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select p_key is not null and length(p_key) >= 32
     and exists (select 1 from public.sync_keys where key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex'));
$$;
revoke all on function public.sync_key_ok(text) from public, anon, authenticated;

-- Start a run. Returns null when this exact file version was already loaded (nothing to do).
create or replace function public.sync_begin(p_key text, p_source text, p_file text, p_stamp text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not public.sync_key_ok(p_key) then raise exception 'bad sync key'; end if;
  if exists (select 1 from public.sync_runs where source = p_source and file_name = p_file and file_stamp = p_stamp and status = 'done') then
    return null;
  end if;
  update public.sync_runs set status = 'failed', finished_at = now() where source = p_source and status = 'running';
  insert into public.sync_runs (source, file_name, file_stamp) values (p_source, left(p_file, 200), left(p_stamp, 60)) returning id into v;
  return v;
end $$;

-- One batch of sales documents: [{code, ref, d, po, ship, n, t, l:[{p,s,d,q,u,up,a,lb}]}].
-- Each document replaces the same reference/date from an earlier sales report.
create or replace function public.sync_sales_batch(p_key text, p_run uuid, p_docs jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_file text; v_in int; v_skip int; v_unknown text[];
begin
  if not public.sync_key_ok(p_key) then raise exception 'bad sync key'; end if;
  select file_name into v_file from public.sync_runs where id = p_run and source = 'sales' and status = 'running';
  if v_file is null then raise exception 'run not open'; end if;

  create temp table if not exists _sync_docs (code text, ref text, d date, po text, ship text, n text, t numeric, l jsonb, company uuid, skip boolean) on commit drop;
  truncate _sync_docs;
  insert into _sync_docs
  select upper(trim(x.code)), x.ref, x.d, nullif(trim(x.po), ''), nullif(trim(x.ship), ''), x.n, x.t, x.l,
         coalesce(m.company_id, (select c.id from public.companies c where c.deleted_at is null and upper(c.customer_code) = upper(trim(x.code)) order by c.created_at limit 1)),
         coalesce(m.skip, false)
  from jsonb_to_recordset(p_docs) as x(code text, ref text, d date, po text, ship text, n text, t numeric, l jsonb)
  left join public.sync_code_map m on m.code = upper(trim(x.code))
  where x.ref is not null and x.d is not null;

  insert into public.sync_seen (run_id, reference, order_date)
  select p_run, ref, d from _sync_docs where company is not null and not skip on conflict do nothing;

  delete from public.orders o using _sync_docs s
  where s.company is not null and not s.skip and o.kind = 'invoice' and o.source like 'import:Sales Report by Item%'
    and o.reference = s.ref and o.order_date = s.d;

  with ins as (
    insert into public.orders (company_id, kind, order_date, reference, po_number, ship_to, status, total, notes, source)
    select company, 'invoice', d, ref, po, ship, 'invoiced', t, n, 'import:' || left(v_file, 80)
    from _sync_docs where company is not null and not skip
    returning id, company_id, reference, order_date)
  insert into public.order_lines (order_id, position, product_id, sku, description, qty, unit, unit_price, amount, lbs)
  select ins.id, (li->>'p')::int, (select p.id from public.products p where upper(p.sku) = upper(li->>'s') limit 1),
         li->>'s', li->>'d', (li->>'q')::numeric, li->>'u', (li->>'up')::numeric, (li->>'a')::numeric, (li->>'lb')::numeric
  from ins join _sync_docs s on s.company = ins.company_id and s.ref = ins.reference and s.d = ins.order_date
  cross join lateral jsonb_array_elements(s.l) li;

  select count(*) filter (where company is not null and not skip), count(*) filter (where skip),
         array_agg(distinct code) filter (where company is null and not skip)
    into v_in, v_skip, v_unknown from _sync_docs;
  update public.sync_runs set stats = jsonb_build_object(
      'docs', coalesce((stats->>'docs')::int, 0) + v_in,
      'skipped', coalesce((stats->>'skipped')::int, 0) + v_skip,
      'unknown_codes', (select coalesce(jsonb_agg(distinct c), '[]') from (select jsonb_array_elements_text(coalesce(stats->'unknown_codes', '[]')) c union select unnest(coalesce(v_unknown, '{}'))) u))
    where id = p_run;
  return jsonb_build_object('loaded', v_in, 'skipped', v_skip, 'unknown', coalesce(to_jsonb(v_unknown), '[]'));
end $$;

-- Close a sales run: invoices from earlier reports that the new report no longer has are removed
-- (only inside the new report's date range, and never when the new report looks cut short).
create or replace function public.sync_sales_finish(p_key text, p_run uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_seen int; v_from date; v_to date; v_before int; v_removed int := 0;
begin
  if not public.sync_key_ok(p_key) then raise exception 'bad sync key'; end if;
  select count(*), min(order_date), max(order_date) into v_seen, v_from, v_to from public.sync_seen where run_id = p_run;
  select count(*) into v_before from public.orders o
    where o.kind = 'invoice' and o.source like 'import:Sales Report by Item%' and o.deleted_at is null and o.order_date between v_from and v_to;
  -- v_before counts the new report's invoices plus any older ones it no longer has.
  if v_seen = 0 or v_seen < 0.8 * v_before then
    update public.sync_runs set status = 'held', finished_at = now(), stats = stats || jsonb_build_object('note', 'new report much smaller than the loaded one: old invoices kept') where id = p_run;
    return jsonb_build_object('status', 'held');
  end if;
  with del as (
    delete from public.orders o
    where o.kind = 'invoice' and o.source like 'import:Sales Report by Item%' and o.order_date between v_from and v_to
      and not exists (select 1 from public.sync_seen s where s.run_id = p_run and s.reference = o.reference and s.order_date = o.order_date)
    returning 1)
  select count(*) into v_removed from del;
  delete from public.sync_seen where run_id <> p_run and run_id in (select id from public.sync_runs where source = 'sales');
  update public.sync_runs set status = 'done', finished_at = now(),
    stats = stats || jsonb_build_object('removed', v_removed, 'from', v_from, 'to', v_to) where id = p_run;
  return jsonb_build_object('status', 'done', 'docs', v_seen, 'removed', v_removed, 'from', v_from, 'to', v_to);
end $$;

-- Item master rows: [{sku, spec:{...}}]. Only products.spec is written; names and prices stay as the catalog has them.
create or replace function public.sync_items(p_key text, p_run uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_file text; v_n int;
begin
  if not public.sync_key_ok(p_key) then raise exception 'bad sync key'; end if;
  select file_name into v_file from public.sync_runs where id = p_run and source = 'items' and status = 'running';
  if v_file is null then raise exception 'run not open'; end if;
  with x as (
    select upper(trim(i->>'sku')) sku, i->'spec' spec from jsonb_array_elements(p_items) i
    where jsonb_typeof(i->'spec') = 'object' and coalesce(trim(i->>'sku'), '') <> ''),
  up as (
    update public.products p
       set spec = x.spec || jsonb_build_object('source', v_file, 'synced_at', now())
      from x where upper(p.sku) = x.sku and (p.spec - 'synced_at' - 'source') is distinct from x.spec
    returning 1)
  select count(*) into v_n from up;
  update public.sync_runs set stats = jsonb_build_object('updated', coalesce((stats->>'updated')::int, 0) + v_n) where id = p_run;
  return jsonb_build_object('updated', v_n);
end $$;

create or replace function public.sync_finish(p_key text, p_run uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.sync_key_ok(p_key) then raise exception 'bad sync key'; end if;
  update public.sync_runs set status = 'done', finished_at = now() where id = p_run and status = 'running' and source = 'items';
end $$;

grant execute on function public.sync_begin(text, text, text, text) to anon, authenticated;
grant execute on function public.sync_sales_batch(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.sync_sales_finish(text, uuid) to anon, authenticated;
grant execute on function public.sync_items(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.sync_finish(text, uuid) to anon, authenticated;

-- ===== 20270201000000_tudela_d2c.sql =====
-- Tudela Draws: direct-to-consumer first, some B2B.
-- * New contacts are consumers by default (audience 'consumer').
-- * Extra channels and deal kinds for a surf-art brand.
-- * purchases: what each consumer bought (web, Instagram, WhatsApp, pop-up), for loyalty and reactivation.
-- * Starter catalog (Verano 2026-27, prices in PEN).
-- Safe to run more than once.

alter table public.contacts alter column audience set default 'consumer';
alter table public.contacts add column if not exists birthday date;

alter table public.companies drop constraint if exists companies_channel_check;
alter table public.contacts drop constraint if exists contacts_channel_check;
alter table public.companies add constraint companies_channel_check check (channel in
  ('distributor', 'broker', 'retail_chain', 'specialty_retail', 'food_service', 'caterer', 'manufacturer', 'importer', 'other',
   'consumer', 'surf_shop', 'surf_school', 'hotel', 'brand', 'corporate'));
alter table public.contacts add constraint contacts_channel_check check (channel in
  ('distributor', 'broker', 'retail_chain', 'specialty_retail', 'food_service', 'caterer', 'manufacturer', 'importer', 'other',
   'consumer', 'surf_shop', 'surf_school', 'hotel', 'brand', 'corporate'));

alter table public.deals drop constraint if exists deals_kind_check;
alter table public.deals add constraint deals_kind_check check (kind in
  ('new_account', 'distributor_listing', 'chain_placement', 'reorder', 'food_service', 'other',
   'brand_collab', 'licensing', 'mural', 'corporate_gift', 'wholesale'));

create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  purchased_on date not null default current_date,
  channel text not null default 'web' check (channel in ('web', 'instagram', 'whatsapp', 'popup', 'store', 'other')),
  items text not null check (length(trim(items)) > 0 and length(items) <= 500),
  total numeric(12, 2) check (total is null or total >= 0),
  notes text check (notes is null or length(notes) <= 1000),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists purchases_contact on public.purchases (contact_id, purchased_on desc);
alter table public.purchases enable row level security;
drop policy if exists purchases_read on public.purchases;
drop policy if exists purchases_insert on public.purchases;
drop policy if exists purchases_delete on public.purchases;
create policy purchases_read on public.purchases for select to authenticated using (public.my_role() is not null);
create policy purchases_insert on public.purchases for insert to authenticated
  with check (public.my_role() in ('admin', 'manager', 'rep'));
create policy purchases_delete on public.purchases for delete to authenticated
  using (public.is_manager() or created_by = auth.uid());

-- Starter catalog. price = 1 unit, retail_price = same; pack_size holds the bundle offer.
insert into public.products (sku, name, category, pack_size, unit, price, retail_price, notes) values
  ('TOA-FEL-GP', 'Toalla felpa Golden Panic', 'Toallas', '2 x S/129', 'unidad', 69, 69, 'Microfibra felpa'),
  ('TOA-FEL-LIB', 'Toalla felpa La Isla Bombing', 'Toallas', '2 x S/129', 'unidad', 69, 69, 'Microfibra felpa'),
  ('TOA-FEL-PVF', 'Toalla felpa Puerto Viejo on Fire', 'Toallas', '2 x S/129', 'unidad', 69, 69, 'Microfibra felpa'),
  ('TOA-FEL-PVV', 'Toalla felpa Puerto Viejo Vision', 'Toallas', '2 x S/129', 'unidad', 69, 69, 'Microfibra felpa'),
  ('TOA-FEL-MPM', 'Toalla felpa Miguel Pipe Masters', 'Toallas', '2 x S/129', 'unidad', 69, 69, 'Microfibra felpa'),
  ('TOA-FEL-LTW', 'Toalla felpa Like The Waves', 'Toallas', '2 x S/129', 'unidad', 69, 69, 'Microfibra felpa'),
  ('TOA-FEL-GOP', 'Toalla felpa Goofy Paradise', 'Toallas', '2 x S/129', 'unidad', 69, 69, 'Microfibra felpa'),
  ('TOA-DEL-INT', 'Toalla delgada INTI', 'Toallas', '2 x S/149', 'unidad', 79, 79, 'Microfibra delgada'),
  ('TOA-DEL-MP', 'Toalla delgada Mal Paso', 'Toallas', '2 x S/149', 'unidad', 79, 79, 'Microfibra delgada'),
  ('TOA-DEL-SDS', 'Toalla delgada Sol del Sur', 'Toallas', '2 x S/149', 'unidad', 79, 79, 'Microfibra delgada'),
  ('TOA-DEL-FPR', 'Toalla delgada Fondo de Punta Rocas', 'Toallas', '2 x S/149', 'unidad', 79, 79, 'Microfibra delgada'),
  ('TOA-DEL-LOB', 'Toalla delgada Lobitos', 'Toallas', '2 x S/149', 'unidad', 79, 79, 'Microfibra delgada'),
  ('TOA-DEL-TUK', 'Toalla delgada Tuki', 'Toallas', '2 x S/149', 'unidad', 79, 79, 'Microfibra delgada'),
  ('GOR-TS-VM', 'Gorra Trippy Sun verde militar', 'Gorras', null, 'unidad', 49, 49, null),
  ('GOR-TC-BE', 'Gorra Trippy Crab beige', 'Gorras', null, 'unidad', 49, 49, null),
  ('POL-TS', 'Polo Trippy Sun', 'Polos', '1 x S/69 · 2 x S/119 · 3 x S/169', 'unidad', 69, 69, 'Tallas S-XL'),
  ('POL-GP', 'Polo Golden Panic', 'Polos', '1 x S/69 · 2 x S/119 · 3 x S/169', 'unidad', 69, 69, 'Tallas S-XL'),
  ('POL-SB', 'Polo Sunset Bowls', 'Polos', '1 x S/69 · 2 x S/119 · 3 x S/169', 'unidad', 69, 69, 'Tallas S-XL'),
  ('POL-PV', 'Polo Piscinas Vision', 'Polos', '1 x S/69 · 2 x S/119 · 3 x S/169', 'unidad', 69, 69, 'Tallas S-XL'),
  ('MP-GP', 'Mouse pad XL Golden Panic', 'Mouse pads', '2 x S/135', 'unidad', 75, 75, null),
  ('MP-PV', 'Mouse pad XL Puerto Viejo', 'Mouse pads', '2 x S/135', 'unidad', 75, 75, null),
  ('MP-MP', 'Mouse pad XL Mal Paso', 'Mouse pads', '2 x S/135', 'unidad', 75, 75, null),
  ('MP-SPR', 'Mouse pad XL Sol de Punta Rocas', 'Mouse pads', '2 x S/135', 'unidad', 75, 75, null),
  ('MP-FPR', 'Mouse pad XL Fondo de Punta Rocas', 'Mouse pads', '2 x S/135', 'unidad', 75, 75, null),
  ('MP-LTW', 'Mouse pad XL Like the Waves', 'Mouse pads', '2 x S/135', 'unidad', 75, 75, null)
on conflict do nothing;

-- ===== 20270202000000_allowlist_role.sql =====
-- Invited people get the role chosen when they were added (e.g. the owners as admin), not always 'rep'.
alter table public.signup_allowlist add column if not exists role text check (role in ('admin', 'manager', 'rep', 'viewer'));

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  first_user boolean := not exists (select 1 from public.profiles);
  invite record;
begin
  select a.entry, a.role into invite from public.signup_allowlist a where a.entry = lower(trim(new.email)) limit 1;
  if not first_user and not public.signup_allowed(new.email) then
    raise exception 'This email is not on the Tudela Draws CRM sign-up list. Ask your manager to add it.';
  end if;
  insert into public.profiles (id, email, full_name, role, active)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    case when first_user then 'admin' else coalesce(invite.role, 'rep') end,
    first_user or invite.entry is not null
  );
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ===== 20270203000000_tudela_services_loyalty.sql =====
-- Tudela Draws, round 3:
-- * service_projects: murals, brand collabs and art licensing, on their own pipeline
--   (Brief -> Propuesta -> Adelanto -> Producción -> Entregado, or Perdido).
-- * collaborations: the brands Bruno has worked with or wants to pitch.
-- * whatsapp_inbound(): incoming WhatsApp Business messages create or find the contact
--   and log the message on its timeline (see docs/whatsapp-business.md).
-- * Loyalty: activity type 'message' is reused for reactivation and birthday WhatsApps.
-- Safe to run more than once.

create table if not exists public.service_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0 and length(name) <= 200),
  kind text not null default 'mural' check (kind in ('mural', 'brand_collab', 'licensing', 'custom_art', 'corporate_gift', 'other')),
  stage text not null default 'brief' check (stage in ('brief', 'proposal', 'deposit', 'production', 'delivered', 'lost')),
  value numeric(12, 2) check (value is null or value >= 0),
  deposit numeric(12, 2) check (deposit is null or deposit >= 0),
  due_date date,
  location text check (location is null or length(location) <= 200),
  company_id uuid references public.companies(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  notes text check (notes is null or length(notes) <= 4000),
  owner_id uuid not null default auth.uid() references public.profiles(id),
  stage_changed_at timestamptz not null default now(),
  deleted_at timestamptz,
  created_by uuid references public.profiles(id),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists service_projects_stage on public.service_projects (stage) where deleted_at is null;
create index if not exists service_projects_company on public.service_projects (company_id);
create index if not exists service_projects_contact on public.service_projects (contact_id);
drop trigger if exists service_projects_stamp on public.service_projects;
create trigger service_projects_stamp before insert or update on public.service_projects for each row execute function public.stamp_row();
alter table public.service_projects enable row level security;
drop policy if exists service_projects_read on public.service_projects;
drop policy if exists service_projects_insert on public.service_projects;
drop policy if exists service_projects_update on public.service_projects;
create policy service_projects_read on public.service_projects for select to authenticated using (public.my_role() is not null);
create policy service_projects_insert on public.service_projects for insert to authenticated with check (public.my_role() in ('admin', 'manager', 'rep'));
create policy service_projects_update on public.service_projects for update to authenticated using (public.my_role() in ('admin', 'manager', 'rep'));

create table if not exists public.collaborations (
  id uuid primary key default gen_random_uuid(),
  brand text not null check (length(trim(brand)) > 0 and length(brand) <= 120),
  status text not null default 'prospect' check (status in ('done', 'active', 'talking', 'prospect', 'paused')),
  collection text check (collection is null or length(collection) <= 200),
  year int check (year is null or year between 2000 and 2100),
  products text check (products is null or length(products) <= 500),
  instagram text check (instagram is null or length(instagram) <= 120),
  link text check (link is null or length(link) <= 500),
  company_id uuid references public.companies(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  notes text check (notes is null or length(notes) <= 4000),
  deleted_at timestamptz,
  created_by uuid references public.profiles(id),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists collaborations_brand_collection on public.collaborations (lower(brand), coalesce(lower(collection), '')) where deleted_at is null;
drop trigger if exists collaborations_stamp on public.collaborations;
create trigger collaborations_stamp before insert or update on public.collaborations for each row execute function public.stamp_row();
alter table public.collaborations enable row level security;
drop policy if exists collaborations_read on public.collaborations;
drop policy if exists collaborations_insert on public.collaborations;
drop policy if exists collaborations_update on public.collaborations;
create policy collaborations_read on public.collaborations for select to authenticated using (public.my_role() is not null);
create policy collaborations_insert on public.collaborations for insert to authenticated with check (public.my_role() in ('admin', 'manager', 'rep'));
create policy collaborations_update on public.collaborations for update to authenticated using (public.my_role() in ('admin', 'manager', 'rep'));

insert into public.collaborations (brand, status, collection, year, products, instagram, notes) values
  ('Billabong', 'done', 'Chasing Moments', 2024, 'Colección cápsula con arte de Bruno', '@billabongperu', 'Lanzada en diciembre de 2024.'),
  ('Volcom', 'prospect', null, null, null, '@volcomperu', 'Marca a proponer. Confirmar contacto con Bruno.'),
  ('Mis Olas', 'prospect', null, null, null, null, 'Marca a proponer. Confirmar contacto con Bruno.')
on conflict do nothing;

-- WhatsApp Business: each incoming message finds the contact by phone (or creates a consumer
-- lead) and is logged as a "Mensaje" on its timeline. Called by /api/whatsapp with the
-- lead-capture key, so the web app needs no server key.
create or replace function public.whatsapp_inbound(p_key text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s public.lead_capture_settings;
  v_digits text := regexp_replace(coalesce(p ->> 'from', ''), '\D', '', 'g');
  v_name text := trim(coalesce(p ->> 'name', ''));
  v_text text := left(coalesce(p ->> 'text', ''), 4000);
  v_at timestamptz := coalesce(to_timestamp(nullif(p ->> 'timestamp', '')::double precision), now());
  v_owner uuid;
  v_id uuid;
  v_created boolean := false;
begin
  select * into s from public.lead_capture_settings where id = 1;
  if s.key is null or p_key is null or p_key <> s.key then
    return jsonb_build_object('ok', false, 'error', 'bad key');
  end if;
  if length(v_digits) < 8 then return jsonb_build_object('ok', false, 'error', 'no phone'); end if;

  -- Same person: last 9 digits of mobile or phone (Peruvian mobiles have 9 digits after +51).
  select c.id, c.owner_id into v_id, v_owner from public.contacts c
  where c.deleted_at is null
    and (right(regexp_replace(coalesce(c.mobile, ''), '\D', '', 'g'), 9) = right(v_digits, 9)
      or right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 9) = right(v_digits, 9))
  order by c.created_at limit 1;

  if v_id is null then
    v_owner := s.default_owner;
    if v_owner is null then
      select pr.id into v_owner from public.profiles pr where pr.active and pr.role = 'admin' order by pr.created_at limit 1;
    end if;
    insert into public.contacts (first_name, last_name, mobile, audience, status, lead_source, source_detail, tags, owner_id, language)
    values (coalesce(nullif(initcap(split_part(v_name, ' ', 1)), ''), 'WhatsApp'),
            coalesce(nullif(initcap(substr(v_name, length(split_part(v_name, ' ', 1)) + 2)), ''), '+' || v_digits),
            '+' || v_digits, 'consumer', 'lead', 'whatsapp', 'Escribió por WhatsApp', array['whatsapp'], v_owner, 'it')
    returning id into v_id;
    v_created := true;
  end if;

  insert into public.activities (type, occurred_at, subject, body, contact_id, owner_id)
  values ('message', v_at, left('WhatsApp recibido' || case when v_created then ' (contacto nuevo)' else '' end, 200),
          nullif(v_text, ''), v_id, v_owner);
  return jsonb_build_object('ok', true, 'contact_id', v_id, 'created', v_created);
end $$;
revoke all on function public.whatsapp_inbound(text, jsonb) from public;
grant execute on function public.whatsapp_inbound(text, jsonb) to anon, authenticated;

-- capture_lead in Spanish: timeline labels and the contact's language ("it" = Spanish in this app).
create or replace function public.capture_lead(p_key text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s public.lead_capture_settings;
  v_source text := lower(coalesce(p ->> 'source', ''));
  v_email text := nullif(lower(trim(coalesce(p ->> 'email', ''))), '');
  v_phone text := nullif(trim(coalesce(p ->> 'phone', '')), '');
  v_first text := initcap(trim(coalesce(p ->> 'first_name', '')));
  v_last text := initcap(trim(coalesce(p ->> 'last_name', '')));
  v_company text := nullif(trim(coalesce(p ->> 'company', '')), '');
  v_state text := upper(trim(coalesce(p ->> 'state', '')));
  v_city text := nullif(initcap(trim(coalesce(p ->> 'city', ''))), '');
  v_audience text;
  v_owner uuid;
  v_id uuid;
  v_created boolean := false;
  v_tag text;
  v_label text;
  v_touch jsonb;
  v_consent boolean := (p ->> 'marketing_consent')::boolean;
begin
  select * into s from public.lead_capture_settings where id = 1;
  if s.key is null or p_key is null or p_key <> s.key then
    return jsonb_build_object('ok', false, 'error', 'bad key');
  end if;
  if v_source not in ('ecommerce', 'website', 'referral', 'inbound') then v_source := 'inbound'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_email := null; end if;
  if v_email is null and v_phone is null then
    insert into public.inbound_leads (source, created, error, payload) values (v_source, false, 'no email or phone', p);
    return jsonb_build_object('ok', false, 'error', 'no email or phone');
  end if;
  if v_state !~ '^[A-Z]{2}$' then v_state := null; end if;
  if v_first = '' and v_last = '' then v_first := initcap(split_part(coalesce(v_email, 'Nuevo contacto'), '@', 1)); end if;

  -- Store shoppers are consumers; anyone giving a company is a trade lead. The sender can say which.
  v_audience := coalesce(nullif(p ->> 'audience', ''), case when v_company is not null then 'business' when v_source = 'ecommerce' then 'consumer' else 'consumer' end);
  if v_audience not in ('business', 'consumer') then v_audience := 'consumer'; end if;

  -- Owner: the rep covering the state for trade leads; otherwise the lead-capture owner (an admin).
  if v_audience = 'business' and v_state is not null then
    select pr.id into v_owner from public.profiles pr
    where pr.active and pr.role = 'rep' and v_state = any (string_to_array(replace(upper(coalesce(pr.territory, '')), ' ', ''), ','))
    order by pr.created_at limit 1;
  end if;
  if v_owner is null then v_owner := s.default_owner; end if;
  if v_owner is null then
    select pr.id into v_owner from public.profiles pr where pr.active and pr.role = 'admin' order by pr.created_at limit 1;
  end if;

  v_tag := case v_source when 'ecommerce' then 'e-commerce' when 'website' then 'website' when 'referral' then 'referral' else 'inbound' end;
  v_label := case v_source when 'ecommerce' then 'Tienda online' when 'website' then 'Formulario web' when 'referral' then 'Recomendación' else 'Nos escribió' end;
  v_touch := jsonb_strip_nulls(jsonb_build_object(
    'source', v_source, 'at', now(), 'detail', p ->> 'detail', 'page', p ->> 'page',
    'utm_source', p ->> 'utm_source', 'utm_medium', p ->> 'utm_medium', 'utm_campaign', p ->> 'utm_campaign',
    'referred_by', p ->> 'referred_by'));

  -- Same person again (by email, then phone): fill the gaps, keep the first source.
  select c.id into v_id from public.contacts c where c.deleted_at is null and v_email is not null and (c.email = v_email or c.email_personal = v_email) limit 1;
  if v_id is null and v_phone is not null then
    select c.id into v_id from public.contacts c where c.deleted_at is null and (c.phone = v_phone or c.mobile = v_phone) limit 1;
  end if;

  if v_id is not null then
    update public.contacts c set
      phone = coalesce(c.phone, v_phone),
      email = coalesce(c.email, v_email),
      city = coalesce(c.city, v_city),
      province = coalesce(c.province, v_state),
      company_name = coalesce(c.company_name, v_company),
      tags = (select array_agg(distinct t) from unnest(c.tags || array[v_tag]) t),
      lead_source = coalesce(c.lead_source, v_source),
      custom = c.custom
        || jsonb_strip_nulls(jsonb_build_object('address', coalesce(c.custom -> 'address', p -> 'address'), 'marketing_consent', coalesce(v_consent, (c.custom ->> 'marketing_consent')::boolean)))
        || jsonb_build_object('last_touch', v_touch, 'first_touch', coalesce(c.custom -> 'first_touch', v_touch))
    where c.id = v_id;
  else
    insert into public.contacts (first_name, last_name, email, phone, city, province, company_name, audience, status, lead_source, source_detail,
      lawful_basis, tags, owner_id, custom, language)
    values (v_first, v_last, v_email, v_phone, v_city, v_state, v_company, v_audience, 'lead', v_source,
      left(concat_ws(' · ', v_label, nullif(p ->> 'detail', ''), nullif(p ->> 'referred_by', '')), 200),
      case when v_consent then 'consent' else 'legitimate_interest' end,
      array[v_tag], v_owner,
      jsonb_strip_nulls(jsonb_build_object('address', p -> 'address', 'zip', p ->> 'zip', 'country', nullif(upper(coalesce(p ->> 'country', '')), 'PE'),
        'marketing_consent', v_consent, 'first_touch', v_touch, 'last_touch', v_touch)),
      case when lower(coalesce(p ->> 'language', '')) like 'en%' then 'en' else 'it' end)
    returning id into v_id;
    v_created := true;
  end if;

  -- A note on the timeline with what they wrote; trade leads also get a follow-up for today.
  insert into public.activities (type, occurred_at, subject, body, contact_id, owner_id)
  values ('note', now(), left(v_label || ': ' || case when v_created then 'contacto nuevo' else 'volvió a escribir' end, 200),
    left(concat_ws(E'\n', v_label || ': ' || case when v_created then 'contacto nuevo' else 'volvió a escribir' end || coalesce(' (' || nullif(p ->> 'detail', '') || ')', ''),
      nullif(p ->> 'message', ''), case when nullif(p ->> 'referred_by', '') is not null then 'Recomendado por: ' || (p ->> 'referred_by') end), 4000), v_id, v_owner);
  if v_audience = 'business' then
    insert into public.tasks (title, due_at, priority, status, kind, assignee_id, contact_id)
    values (left(v_label || ': responder hoy', 200), now(), 'high', 'open', 'follow_up', v_owner, v_id);
  end if;

  insert into public.inbound_leads (source, contact_id, created, payload) values (v_source, v_id, v_created, p);
  delete from public.inbound_leads where received_at < now() - interval '90 days';
  return jsonb_build_object('ok', true, 'contact_id', v_id, 'created', v_created, 'audience', v_audience);
end $$;

-- ===== 20270204000000_tudela_sales_import.sql =====
-- Tudela Draws: sales from files and folders (like Maestri's folder sync, adapted to a B2C brand).
-- Sources: web store exports (Shopify / WooCommerce), the WhatsApp / Instagram sales log spreadsheet,
-- fair (pop-up) sales sheets, payment exports. Each sale is matched to a contact by phone (last 9 digits),
-- then email, then Instagram; unknown buyers become new consumer contacts. Who sold it is matched to a
-- team member by name. The same sale (same order number, or same buyer + date + items + total) is never
-- counted twice, so a file can be uploaded again or a folder re-read safely.
--   * In the app: Ventas > Subir archivo (import_sales, as the signed-in user).
--   * From a folder: scripts/folder-sync/ on a PC posts files to /api/sales-import with a sync key
--     (import_sales_key). Create the key in Ventas > Conectar una carpeta (admins).
-- Safe to run more than once.

create extension if not exists pgcrypto with schema extensions;

alter table public.purchases drop constraint if exists purchases_channel_check;
alter table public.purchases add constraint purchases_channel_check check (channel in ('web', 'instagram', 'whatsapp', 'facebook', 'popup', 'store', 'wholesale', 'other'));
alter table public.purchases add column if not exists reference text check (reference is null or length(reference) <= 120);
alter table public.purchases add column if not exists dedupe_key text;
alter table public.purchases add column if not exists sold_by uuid references public.profiles(id);
alter table public.purchases add column if not exists source text not null default 'manual' check (source in ('manual', 'file', 'folder', 'webhook'));
alter table public.purchases add column if not exists run_id uuid;
create unique index if not exists purchases_dedupe on public.purchases (dedupe_key) where dedupe_key is not null;

create table if not exists public.sales_import_runs (
  id uuid primary key default gen_random_uuid(),
  file_name text not null check (length(file_name) <= 300),
  source text not null default 'file' check (source in ('file', 'folder', 'webhook')),
  stats jsonb not null default '{}',
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index if not exists sales_import_runs_created on public.sales_import_runs (created_at desc);
alter table public.sales_import_runs enable row level security;
drop policy if exists sales_import_runs_read on public.sales_import_runs;
create policy sales_import_runs_read on public.sales_import_runs for select to authenticated using (public.my_role() is not null);

-- sync_keys already exists in Maestri's folder-sync migration; created here too for a fresh database.
create table if not exists public.sync_keys (key_hash text primary key, label text, created_at timestamptz not null default now());
alter table public.sync_keys enable row level security;
create or replace function public.sync_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select p_key is not null and length(p_key) >= 32
     and exists (select 1 from public.sync_keys where key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex'));
$$;
revoke all on function public.sync_key_ok(text) from public, anon, authenticated;

-- Admins: make a new key for a PC folder (shown once; only its hash is kept).
create or replace function public.create_sync_key(p_label text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare k text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not public.is_admin() then raise exception 'Solo administradores'; end if;
  insert into public.sync_keys (key_hash, label) values (encode(extensions.digest(k, 'sha256'), 'hex'), left(coalesce(nullif(trim(p_label), ''), 'Carpeta'), 80));
  return k;
end $$;
revoke all on function public.create_sync_key(text) from public, anon;
grant execute on function public.create_sync_key(text) to authenticated;

-- The work: rows = [{date, ref, name, phone, email, instagram, city, dept, items, total, channel, seller}]
-- (one row per sale; the app groups order lines before sending).
create or replace function public._import_sales(p_by uuid, p_source text, p_file text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r jsonb;
  v_run uuid;
  v_owner uuid := p_by;
  v_id uuid;
  v_phone text; v_email text; v_ig text; v_name text; v_first text; v_last text;
  v_date date; v_total numeric; v_channel text; v_key text; v_seller uuid; v_dept text;
  n_rows int := 0; n_saved int := 0; n_dupe int := 0; n_new int := 0; n_matched int := 0; n_skip int := 0;
  v_errors jsonb := '[]';
begin
  if v_owner is null then
    select pr.id into v_owner from public.profiles pr where pr.active and pr.role = 'admin' order by pr.created_at limit 1;
  end if;
  insert into public.sales_import_runs (file_name, source, created_by) values (left(coalesce(p_file, 'archivo'), 300), p_source, p_by) returning id into v_run;

  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    n_rows := n_rows + 1;
    begin
      v_phone := nullif(regexp_replace(coalesce(r ->> 'phone', ''), '\D', '', 'g'), '');
      if v_phone is not null and length(v_phone) < 7 then v_phone := null; end if;
      v_email := nullif(lower(trim(coalesce(r ->> 'email', ''))), '');
      if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_email := null; end if;
      v_ig := nullif(lower(regexp_replace(trim(coalesce(r ->> 'instagram', '')), '^(https?://(www\.)?instagram\.com/|@)', '')), '');
      v_name := trim(coalesce(r ->> 'name', ''));
      v_date := coalesce(nullif(r ->> 'date', '')::date, current_date);
      v_total := nullif(r ->> 'total', '')::numeric;
      v_channel := lower(coalesce(r ->> 'channel', ''));
      if v_channel not in ('web', 'instagram', 'whatsapp', 'facebook', 'popup', 'store', 'wholesale', 'other') then v_channel := 'other'; end if;
      v_dept := upper(coalesce(r ->> 'dept', ''));
      if v_dept !~ '^[A-Z]{2}$' then v_dept := null; end if;
      if coalesce(trim(r ->> 'items'), '') = '' and v_total is null then n_skip := n_skip + 1; continue; end if;

      v_key := coalesce('ref:' || nullif(lower(trim(r ->> 'ref')), ''),
        'h:' || md5(concat_ws('|', coalesce(v_phone, v_email, v_ig, lower(v_name)), v_date, lower(coalesce(r ->> 'items', '')), v_total)));
      if exists (select 1 from public.purchases where dedupe_key = v_key) then n_dupe := n_dupe + 1; continue; end if;

      -- Who bought it.
      v_id := null;
      if v_phone is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null
          and (right(regexp_replace(coalesce(c.mobile, ''), '\D', '', 'g'), 9) = right(v_phone, 9)
            or right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 9) = right(v_phone, 9))
          order by c.created_at limit 1;
      end if;
      if v_id is null and v_email is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null and (c.email = v_email or c.email_personal = v_email) order by c.created_at limit 1;
      end if;
      if v_id is null and v_ig is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null and lower(c.custom ->> 'instagram') = v_ig order by c.created_at limit 1;
      end if;
      if v_id is null and v_phone is null and v_email is null and v_ig is null and v_name <> '' then
        select c.id into v_id from public.contacts c where c.deleted_at is null and c.audience = 'consumer' and lower(c.full_name) = lower(v_name) order by c.created_at limit 1;
      end if;

      if v_id is null then
        if v_name = '' and v_phone is null and v_email is null and v_ig is null then
          n_skip := n_skip + 1;
          v_errors := v_errors || jsonb_build_object('row', n_rows, 'error', 'sin nombre, celular, correo ni Instagram');
          continue;
        end if;
        v_first := initcap(split_part(v_name, ' ', 1));
        v_last := initcap(nullif(substr(v_name, length(split_part(v_name, ' ', 1)) + 2), ''));
        if v_first = '' then v_first := coalesce('@' || v_ig, split_part(v_email, '@', 1), '+' || v_phone); end if;
        insert into public.contacts (first_name, last_name, email, mobile, city, province, audience, status, channel, lead_source, source_detail, tags, owner_id, custom, language)
        values (v_first, coalesce(v_last, ''), v_email, case when v_phone is null then null when length(v_phone) = 9 then '+51 ' || v_phone else '+' || v_phone end,
          nullif(initcap(trim(coalesce(r ->> 'city', ''))), ''), v_dept, 'consumer', 'client', 'consumer', v_channel,
          left('Venta importada: ' || coalesce(p_file, ''), 200), array['ventas'], v_owner,
          case when v_ig is null then '{}'::jsonb else jsonb_build_object('instagram', v_ig) end, 'it')
        returning id into v_id;
        n_new := n_new + 1;
      else
        n_matched := n_matched + 1;
        update public.contacts set status = 'client' where id = v_id and status in ('prospect', 'lead', 'former_client');
      end if;

      -- Who sold it (Bruno, María Pía...): first or full name, accents ignored.
      v_seller := null;
      if coalesce(trim(r ->> 'seller'), '') <> '' then
        select pr.id into v_seller from public.profiles pr
        where public.fold(pr.full_name) = public.fold(r ->> 'seller') or split_part(public.fold(pr.full_name), ' ', 1) = split_part(public.fold(r ->> 'seller'), ' ', 1)
        order by pr.created_at limit 1;
      end if;

      insert into public.purchases (contact_id, purchased_on, channel, items, total, reference, dedupe_key, sold_by, source, run_id, created_by)
      values (v_id, v_date, v_channel, left(coalesce(nullif(trim(r ->> 'items'), ''), 'Venta'), 500), v_total, left(nullif(trim(r ->> 'ref'), ''), 120), v_key,
              v_seller, p_source, v_run, p_by);
      n_saved := n_saved + 1;
    exception when others then
      n_skip := n_skip + 1;
      v_errors := v_errors || jsonb_build_object('row', n_rows, 'error', left(sqlerrm, 200));
    end;
  end loop;

  update public.sales_import_runs set stats = jsonb_build_object('rows', n_rows, 'saved', n_saved, 'duplicates', n_dupe, 'new_contacts', n_new,
    'matched', n_matched, 'skipped', n_skip, 'errors', (select coalesce(jsonb_agg(e), '[]') from (select e from jsonb_array_elements(v_errors) e limit 20) x))
  where id = v_run;
  return (select stats || jsonb_build_object('run_id', id) from public.sales_import_runs where id = v_run);
end $$;
revoke all on function public._import_sales(uuid, text, text, jsonb) from public, anon, authenticated;

-- Signed-in team member (Ventas > Subir archivo).
create or replace function public.import_sales(p_file text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.my_role() not in ('admin', 'manager', 'rep') then raise exception 'Sin permiso para importar ventas'; end if;
  if jsonb_array_length(coalesce(p_rows, '[]')) > 2000 then raise exception 'Máximo 2000 ventas por archivo'; end if;
  return public._import_sales(auth.uid(), 'file', p_file, p_rows);
end $$;
revoke all on function public.import_sales(text, jsonb) from public, anon;
grant execute on function public.import_sales(text, jsonb) to authenticated;

-- A PC folder or a store webhook, with a sync key.
create or replace function public.import_sales_key(p_key text, p_source text, p_file text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.sync_key_ok(p_key) then return jsonb_build_object('ok', false, 'error', 'bad key'); end if;
  if jsonb_array_length(coalesce(p_rows, '[]')) > 500 then return jsonb_build_object('ok', false, 'error', 'max 500 rows per call'); end if;
  return public._import_sales(null, case when p_source = 'webhook' then 'webhook' else 'folder' end, p_file, p_rows) || jsonb_build_object('ok', true);
end $$;
revoke all on function public.import_sales_key(text, text, text, jsonb) from public;
grant execute on function public.import_sales_key(text, text, text, jsonb) to anon, authenticated;

-- ===== 20270205000000_tudela_profit_stock_events.sql =====
-- Tudela Draws, round 4 (client feedback 17 Dec 2026):
--   * sales keep what the client's Excel tracks: status, origin (IG ads / IG organic / WhatsApp...), cost, payment...
--   * re-uploading the same Excel every week never duplicates: known sales are updated (status, cost, price)
--   * products get a production cost and stock (sold out)
--   * events link to contacts (organizer, participant) and sales can come from an event

-- Sales ----------------------------------------------------------------------------------------
alter table public.purchases
  add column if not exists status text not null default 'done'
    check (status in ('done', 'in_progress', 'to_ship', 'to_receive', 'waiting_payment', 'wanted', 'on_hold', 'cancelled')),
  add column if not exists origin text check (origin is null or length(origin) <= 60),
  add column if not exists cost numeric(12, 2) check (cost is null or cost >= 0),
  add column if not exists quantity numeric(10, 2) check (quantity is null or quantity >= 0),
  add column if not exists product text check (product is null or length(product) <= 200),
  add column if not exists design text check (design is null or length(design) <= 200),
  add column if not exists payment_method text check (payment_method is null or length(payment_method) <= 60),
  add column if not exists promo_code text check (promo_code is null or length(promo_code) <= 60),
  add column if not exists delivery text check (delivery is null or length(delivery) <= 300),
  add column if not exists trade_show_id uuid references public.trade_shows(id) on delete set null,
  add column if not exists updated_at timestamptz;
create index if not exists purchases_month_idx on public.purchases (purchased_on) where status = 'done';
create index if not exists purchases_show_idx on public.purchases (trade_show_id) where trade_show_id is not null;

-- Products: production cost and stock ------------------------------------------------------------
alter table public.products
  add column if not exists unit_cost numeric(12, 2) check (unit_cost is null or unit_cost >= 0),
  add column if not exists stock integer,
  add column if not exists sold_out_message text check (sold_out_message is null or length(sold_out_message) <= 300);

-- Events <-> contacts (organizer, participant, sponsor), beyond "where we met" ---------------------
create table if not exists public.event_contacts (
  trade_show_id uuid not null references public.trade_shows(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  role text not null default 'participant' check (role in ('organizer', 'participant', 'sponsor', 'invited')),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (trade_show_id, contact_id)
);
alter table public.event_contacts enable row level security;
drop policy if exists event_contacts_read on public.event_contacts;
create policy event_contacts_read on public.event_contacts for select to authenticated using (true);
drop policy if exists event_contacts_write on public.event_contacts;
create policy event_contacts_write on public.event_contacts for all to authenticated
  using (public.my_role() in ('admin', 'manager', 'rep')) with check (public.my_role() in ('admin', 'manager', 'rep'));

-- Import: the client's Excel columns, and updates instead of duplicates ---------------------------
create or replace function public._import_sales(p_by uuid, p_source text, p_file text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r jsonb;
  v_run uuid;
  v_owner uuid := p_by;
  v_id uuid; v_pid uuid;
  v_phone text; v_email text; v_ig text; v_name text; v_first text; v_last text; v_dni text;
  v_date date; v_total numeric; v_cost numeric; v_qty numeric; v_channel text; v_key text; v_seller uuid; v_dept text;
  v_status text; v_audience text; v_custom jsonb;
  n_rows int := 0; n_saved int := 0; n_dupe int := 0; n_upd int := 0; n_new int := 0; n_matched int := 0; n_skip int := 0;
  v_errors jsonb := '[]';
begin
  if v_owner is null then
    select pr.id into v_owner from public.profiles pr where pr.active and pr.role = 'admin' order by pr.created_at limit 1;
  end if;
  insert into public.sales_import_runs (file_name, source, created_by) values (left(coalesce(p_file, 'archivo'), 300), p_source, p_by) returning id into v_run;

  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    n_rows := n_rows + 1;
    begin
      v_phone := nullif(regexp_replace(coalesce(r ->> 'phone', ''), '\D', '', 'g'), '');
      if v_phone is not null and length(v_phone) < 7 then v_phone := null; end if;
      v_email := nullif(lower(trim(coalesce(r ->> 'email', ''))), '');
      if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_email := null; end if;
      v_ig := nullif(lower(regexp_replace(trim(coalesce(r ->> 'instagram', '')), '^(https?://(www\.)?instagram\.com/|@)', '')), '');
      v_dni := nullif(regexp_replace(coalesce(r ->> 'dni', ''), '\D', '', 'g'), '');
      v_name := regexp_replace(trim(coalesce(r ->> 'name', '')), '\s+', ' ', 'g');
      v_date := coalesce(nullif(r ->> 'date', '')::date, current_date);
      v_total := nullif(r ->> 'total', '')::numeric;
      v_cost := nullif(r ->> 'cost', '')::numeric;
      v_qty := nullif(r ->> 'qty', '')::numeric;
      v_channel := lower(coalesce(r ->> 'channel', ''));
      if v_channel not in ('web', 'instagram', 'whatsapp', 'facebook', 'popup', 'store', 'wholesale', 'other') then v_channel := 'other'; end if;
      v_status := coalesce(nullif(r ->> 'status', ''), 'done');
      if v_status not in ('done', 'in_progress', 'to_ship', 'to_receive', 'waiting_payment', 'wanted', 'on_hold', 'cancelled') then v_status := 'done'; end if;
      v_audience := case when r ->> 'kind' = 'business' then 'business' else 'consumer' end;
      v_dept := upper(coalesce(r ->> 'dept', ''));
      if v_dept !~ '^[A-Z]{2}$' then v_dept := null; end if;
      if coalesce(trim(r ->> 'items'), '') = '' and v_total is null then n_skip := n_skip + 1; continue; end if;

      -- Same sale = same reference, or same buyer + day + product + price (+ its position among identical lines,
      -- so two identical towels bought the same day stay two sales). Re-uploading the file updates it.
      v_key := coalesce('ref:' || nullif(lower(trim(r ->> 'ref')), ''),
        'h:' || md5(concat_ws('|', coalesce(v_phone, v_email, v_ig, lower(v_name)), v_date, lower(coalesce(r ->> 'items', '')), v_total, coalesce(r ->> 'nth', '1'))));
      select id into v_pid from public.purchases where dedupe_key = v_key;
      if v_pid is not null then
        update public.purchases set status = v_status, cost = coalesce(v_cost, cost), total = coalesce(v_total, total), origin = coalesce(nullif(r ->> 'origin', ''), origin),
          payment_method = coalesce(nullif(r ->> 'payment', ''), payment_method), updated_at = now()
        where id = v_pid and (status is distinct from v_status or (v_cost is not null and cost is distinct from v_cost) or (v_total is not null and total is distinct from v_total)
          or (nullif(r ->> 'origin', '') is not null and origin is distinct from r ->> 'origin'));
        if found then n_upd := n_upd + 1; else n_dupe := n_dupe + 1; end if;
        continue;
      end if;

      -- Who bought it: phone, email, Instagram, DNI, then the same name.
      v_id := null;
      if v_phone is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null
          and (right(regexp_replace(coalesce(c.mobile, ''), '\D', '', 'g'), 9) = right(v_phone, 9)
            or right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 9) = right(v_phone, 9))
          order by c.created_at limit 1;
      end if;
      if v_id is null and v_email is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null and (c.email = v_email or c.email_personal = v_email) order by c.created_at limit 1;
      end if;
      if v_id is null and v_ig is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null and lower(c.custom ->> 'instagram') = v_ig order by c.created_at limit 1;
      end if;
      if v_id is null and v_dni is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null and c.custom ->> 'dni' = v_dni order by c.created_at limit 1;
      end if;
      if v_id is null and v_name <> '' then
        select c.id into v_id from public.contacts c where c.deleted_at is null and public.fold(c.full_name) = public.fold(v_name)
          and (v_phone is null or c.mobile is null and c.phone is null) order by c.created_at limit 1;
      end if;

      v_custom := jsonb_strip_nulls(jsonb_build_object('instagram', v_ig, 'dni', v_dni, 'gender', nullif(r ->> 'gender', ''),
        'age', nullif(r ->> 'age', ''), 'address', nullif(r ->> 'address', ''), 'district', nullif(r ->> 'city', '')));

      if v_id is null then
        if v_name = '' and v_phone is null and v_email is null and v_ig is null then
          n_skip := n_skip + 1;
          v_errors := v_errors || jsonb_build_object('row', n_rows, 'error', 'sin nombre, celular, correo ni Instagram');
          continue;
        end if;
        v_first := initcap(split_part(v_name, ' ', 1));
        v_last := initcap(nullif(substr(v_name, length(split_part(v_name, ' ', 1)) + 2), ''));
        if v_first = '' then v_first := coalesce('@' || v_ig, split_part(v_email, '@', 1), '+' || v_phone); end if;
        insert into public.contacts (first_name, last_name, email, mobile, city, province, audience, status, channel, lead_source, source_detail, tags, owner_id, custom, language, company_name)
        values (v_first, coalesce(v_last, ''), v_email, case when v_phone is null then null when length(v_phone) = 9 then '+51 ' || v_phone else '+' || v_phone end,
          nullif(initcap(trim(coalesce(r ->> 'city', ''))), ''), v_dept, v_audience,
          case when v_status = 'done' then 'client' else 'prospect' end, case when v_audience = 'business' then 'corporate' else 'consumer' end,
          coalesce(nullif(r ->> 'origin', ''), v_channel), left('Venta importada: ' || coalesce(p_file, ''), 200), array['ventas'], v_owner, v_custom, 'it',
          case when v_audience = 'business' then v_name end)
        returning id into v_id;
        n_new := n_new + 1;
      else
        n_matched := n_matched + 1;
        update public.contacts c set
          status = case when v_status = 'done' and c.status in ('prospect', 'lead', 'former_client') then 'client' else c.status end,
          email = coalesce(c.email, v_email),
          mobile = coalesce(c.mobile, case when v_phone is null then null when length(v_phone) = 9 then '+51 ' || v_phone else '+' || v_phone end),
          city = coalesce(c.city, nullif(initcap(trim(coalesce(r ->> 'city', ''))), '')),
          province = coalesce(c.province, v_dept),
          custom = v_custom || coalesce(c.custom, '{}')
        where c.id = v_id;
      end if;

      v_seller := null;
      if coalesce(trim(r ->> 'seller'), '') <> '' then
        select pr.id into v_seller from public.profiles pr
        where public.fold(pr.full_name) = public.fold(r ->> 'seller') or split_part(public.fold(pr.full_name), ' ', 1) = split_part(public.fold(r ->> 'seller'), ' ', 1)
        order by pr.created_at limit 1;
      end if;

      insert into public.purchases (contact_id, purchased_on, channel, items, total, reference, dedupe_key, sold_by, source, run_id, created_by,
        status, origin, cost, quantity, product, design, payment_method, promo_code, delivery)
      values (v_id, v_date, v_channel, left(coalesce(nullif(trim(r ->> 'items'), ''), 'Venta'), 500), v_total, left(nullif(trim(r ->> 'ref'), ''), 120), v_key,
              v_seller, p_source, v_run, p_by,
              v_status, left(nullif(r ->> 'origin', ''), 60), v_cost, v_qty, left(nullif(r ->> 'product', ''), 200), left(nullif(r ->> 'design', ''), 200),
              left(nullif(r ->> 'payment', ''), 60), left(nullif(r ->> 'promo', ''), 60), left(nullif(r ->> 'delivery', ''), 300));
      n_saved := n_saved + 1;

      -- Web store orders take the units out of stock (product matched by SKU or exact name).
      if p_source = 'webhook' and v_status = 'done' then
        update public.products set stock = greatest(stock - coalesce(v_qty, 1)::int, 0)
        where stock is not null and (sku = nullif(r ->> 'sku', '') or public.fold(name) = public.fold(coalesce(r ->> 'product', '')));
      end if;
    exception when others then
      n_skip := n_skip + 1;
      v_errors := v_errors || jsonb_build_object('row', n_rows, 'error', left(sqlerrm, 200));
    end;
  end loop;

  update public.sales_import_runs set stats = jsonb_build_object('rows', n_rows, 'saved', n_saved, 'duplicates', n_dupe, 'updated', n_upd, 'new_contacts', n_new,
    'matched', n_matched, 'skipped', n_skip, 'errors', (select coalesce(jsonb_agg(e), '[]') from (select e from jsonb_array_elements(v_errors) e limit 20) x))
  where id = v_run;
  return (select stats || jsonb_build_object('run_id', id) from public.sales_import_runs where id = v_run);
end $$;
revoke all on function public._import_sales(uuid, text, text, jsonb) from public, anon, authenticated;

-- Monthly profit (utilidad): sales marked done, price minus cost. One row per month.
create or replace view public.monthly_profit with (security_invoker = true) as
select date_trunc('month', purchased_on)::date as month,
  count(*) as sales,
  coalesce(sum(total), 0) as revenue,
  coalesce(sum(cost), 0) as cost,
  coalesce(sum(total), 0) - coalesce(sum(cost), 0) as profit,
  count(*) filter (where cost is null) as without_cost
from public.purchases where status = 'done'
group by 1;
grant select on public.monthly_profit to authenticated;

-- ===== 20270206000000_tudela_suppliers_expenses.sql =====
-- Tudela Draws: suppliers and business expenses from the client's Excel (Matriz de Proveedores, BD COSTOS).

-- Suppliers are companies with account type "supplier" (Proveedor).
alter table public.companies drop constraint if exists companies_account_type_check;
alter table public.companies add constraint companies_account_type_check
  check (account_type in ('prospect', 'customer', 'partner', 'former_customer', 'supplier'));

-- Expenses: stock purchases, shipping, ads... Product cost per sale stays on each sale (purchases.cost);
-- "purchase" rows are stock bought (an investment), the rest are monthly expenses shown on Utilidad.
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  spent_on date not null default current_date,
  kind text not null default 'other' check (kind in ('purchase', 'shipping', 'ads', 'event', 'services', 'other')),
  status text not null default 'paid' check (status in ('paid', 'advance', 'pending')),
  description text not null check (length(trim(description)) > 0 and length(description) <= 300),
  quantity numeric(10, 2),
  reference text check (reference is null or length(reference) <= 120),
  amount numeric(12, 2) not null default 0 check (amount >= 0),
  tax numeric(12, 2) not null default 0 check (tax >= 0),
  supplier_id uuid references public.companies(id) on delete set null,
  trade_show_id uuid references public.trade_shows(id) on delete set null,
  notes text check (notes is null or length(notes) <= 1000),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists expenses_month_idx on public.expenses (spent_on);
alter table public.expenses enable row level security;
drop policy if exists expenses_read on public.expenses;
create policy expenses_read on public.expenses for select to authenticated using (public.my_role() in ('admin', 'manager', 'viewer'));
drop policy if exists expenses_write on public.expenses;
create policy expenses_write on public.expenses for all to authenticated using (public.is_manager()) with check (public.is_manager());

-- ===== 20270207000000_tudela_buyers_merge.sql =====
-- Tudela, 18 Dec: ferias and companies are not customer contacts; duplicates are combined into one record;
-- sales outside Peru keep their country. Purchases can now belong to a person, a company or a feria.

alter table public.purchases alter column contact_id drop not null;
alter table public.purchases add column if not exists company_id uuid references public.companies (id) on delete set null;
create index if not exists purchases_company on public.purchases (company_id);
create index if not exists purchases_show on public.purchases (trade_show_id);

-- Country from a free-text place ("TX, USA", "Berlin", "Madrid"). Null = Peru or unknown.
create or replace function public.country_of(p text) returns text
language sql immutable set search_path = public, extensions as $$
  select case
    when f ~ '\m(usa|eeuu|ee\.uu|estados unidos|united states|tx|texas|virginia|california|florida|miami|new york|nueva york)\M' then 'US'
    when f ~ '\m(berlin|alemania|germany|munich|hamburgo)\M' then 'DE'
    when f ~ '\m(madrid|barcelona|espana|spain)\M' then 'ES'
    when f ~ '\m(cuba|habana)\M' then 'CU'
    when f ~ '\m(ecuador|quito|guayaquil|montanita)\M' then 'EC'
    when f ~ '\m(chile|santiago de chile)\M' then 'CL'
    when f ~ '\m(colombia|bogota|medellin)\M' then 'CO'
    when f ~ '\m(mexico|cdmx)\M' then 'MX'
    when f ~ '\m(costa rica|puerto viejo)\M' and f !~ '\mperu\M' then 'CR'
    when f ~ '\m(brasil|brazil)\M' then 'BR'
    when f ~ '\m(argentina|buenos aires)\M' then 'AR'
    when f ~ '\m(inglaterra|england|london|londres|uk|reino unido)\M' then 'GB'
    when f ~ '\m(francia|france|paris)\M' then 'FR'
    when f ~ '\m(italia|italy|roma)\M' then 'IT'
    when f ~ '\m(australia|sydney)\M' then 'AU'
    when f ~ '\m(canada|toronto)\M' then 'CA'
    end
  from (select public.fold(coalesce(p, '')) as f) x
$$;

-- What a buyer name is: a feria ('show'), a company or a person.
-- Feria: the name says feria/bazar/expo/festival, or it was sold "at the feria" with no person's details.
-- Company: marked as business in the file, a shop or hotel name, or the start of a company already in the CRM.
create or replace function public.buyer_kind(p_name text, p_kind text, p_delivery text, p_has_person boolean) returns text
language plpgsql stable set search_path = public, extensions as $$
declare f text := public.fold(coalesce(p_name, ''));
begin
  if f ~ '\m(feria|bazar|expo|festival|mercadillo|market)\M' then return 'show'; end if;
  if coalesce(p_delivery, '') ilike 'feria%' and not coalesce(p_has_person, false) then return 'show'; end if;
  if p_kind = 'business' or f ~ '\m(tienda|store|shop|s\.?a\.?c|e\.?i\.?r\.?l|hotel|hostal|surf ?camp|restaurante?)\M' then return 'company'; end if;
  if public.match_company(p_name) is not null then return 'company'; end if;
  return 'person';
end $$;

-- An existing customer company whose name starts the buyer name ("La Nave" for "La Nave Sunset"), or the other way round.
create or replace function public.match_company(p_name text) returns uuid
language sql stable set search_path = public, extensions as $$
  select c.id from public.companies c
  where c.deleted_at is null and c.account_type <> 'supplier' and length(c.name_key) >= 3
    and (public.fold(p_name) = c.name_key or public.fold(p_name) like c.name_key || ' %'
      or c.name_key like public.fold(trim(split_part(p_name, ' - ', 1))) || '%' and length(trim(split_part(p_name, ' - ', 1))) >= 3 and p_name like '% - %')
  order by length(c.name_key) limit 1
$$;

create or replace function public.find_or_add_company(p_name text, p_city text, p_dept text, p_owner uuid, p_extra jsonb) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid; n text := trim(split_part(p_name, ' - ', 1));
begin
  v := public.match_company(p_name);
  if v is null then
    if n = upper(n) and length(n) > 4 then n := initcap(n); end if;
    insert into public.companies (name, account_type, channel, city, province, country, owner_id, custom)
    values (n, 'customer',
      case when public.fold(n) ~ '\m(tienda|store|shop)\M' then 'specialty_retail' when public.fold(n) ~ '\m(hotel|hostal)\M' then 'hotel' else 'brand' end,
      p_city, p_dept, 'PE', p_owner, coalesce(p_extra, '{}') || jsonb_build_object('source', 'ventas'))
    returning id into v;
  else
    update public.companies set custom = coalesce(p_extra, '{}') || custom, account_type = case when account_type = 'prospect' then 'customer' else account_type end where id = v;
  end if;
  return v;
end $$;

create or replace function public.find_or_add_show(p_name text, p_date date, p_city text, p_dept text, p_owner uuid) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid;
begin
  select s.id into v from public.trade_shows s
  where s.deleted_at is null and public.fold(s.name) = public.fold(p_name) and abs(s.starts_on - p_date) <= 60 order by s.starts_on limit 1;
  if v is null then
    insert into public.trade_shows (name, kind, city, state, starts_on, owner_id)
    values (case when p_name = upper(p_name) then initcap(p_name) else p_name end, 'regional', p_city, coalesce(p_dept, 'LI'), p_date, p_owner)
    returning id into v;
  else
    update public.trade_shows set starts_on = least(starts_on, p_date),
      ends_on = case when greatest(coalesce(ends_on, starts_on), p_date) = least(starts_on, p_date) then ends_on else greatest(coalesce(ends_on, starts_on), p_date) end
    where id = v;
  end if;
  return v;
end $$;

-- Combine two records of the same person: the older one stays, every empty field is filled from the other,
-- tags and extra details are joined, and everything linked to the other (purchases, activities, tasks, deals...) moves over.
create or replace function public._merge_contacts(p_a uuid, p_b uuid) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare k public.contacts; d public.contacts; t text;
begin
  select * into k from public.contacts where id = p_a and deleted_at is null;
  select * into d from public.contacts where id = p_b and deleted_at is null;
  if k.id is null or d.id is null or k.id = d.id then return coalesce(k.id, d.id); end if;
  if d.created_at < k.created_at then select * into k from public.contacts where id = p_b; select * into d from public.contacts where id = p_a; end if;

  update public.contacts set
    first_name = case when coalesce(trim(first_name), '') = '' then d.first_name else first_name end,
    last_name = case when length(coalesce(trim(last_name), '')) < length(coalesce(trim(d.last_name), '')) and public.fold(d.last_name) like public.fold(last_name) || '%' then d.last_name
                     when coalesce(trim(last_name), '') = '' then d.last_name else last_name end,
    email = coalesce(email, d.email), email_personal = coalesce(email_personal, d.email_personal),
    phone = coalesce(phone, d.phone), mobile = coalesce(mobile, d.mobile), linkedin_url = coalesce(linkedin_url, d.linkedin_url),
    job_title = coalesce(job_title, d.job_title), company_id = coalesce(company_id, d.company_id), company_name = coalesce(company_name, d.company_name),
    city = coalesce(city, d.city), province = coalesce(province, d.province), relationship = coalesce(relationship, d.relationship),
    buying_role = coalesce(buying_role, d.buying_role), channel = coalesce(channel, d.channel), lead_source = coalesce(lead_source, d.lead_source),
    next_step = coalesce(next_step, d.next_step), next_step_at = coalesce(next_step_at, d.next_step_at), birthday = coalesce(birthday, d.birthday),
    trade_show_id = coalesce(trade_show_id, d.trade_show_id),
    last_contacted_at = greatest(last_contacted_at, d.last_contacted_at),
    status = case when 'client' in (status, d.status) then 'client' else status end,
    tags = (select array_agg(distinct x) from unnest(tags || d.tags) x),
    custom = coalesce(d.custom, '{}') || coalesce(custom, '{}'),
    updated_at = now()
  where id = k.id;

  foreach t in array array['contact_known_by', 'contact_employments', 'activities', 'tasks', 'ownership_conflicts', 'job_change_alerts', 'deals',
    'show_attendees', 'campaign_recipients', 'sequence_enrollments', 'inbound_leads', 'orders', 'bookings', 'sample_requests', 'collaborations',
    'purchases', 'service_projects', 'event_contacts'] loop
    begin
      execute format('update public.%I set contact_id = $1 where contact_id = $2', t) using k.id, d.id;
    exception when unique_violation then
      execute format('delete from public.%I where contact_id = $1', t) using d.id;
    end;
  end loop;

  update public.contacts set deleted_at = now(), custom = custom || jsonb_build_object('merged_into', k.id) where id = d.id;
  return k.id;
end $$;
revoke all on function public._merge_contacts(uuid, uuid) from public, anon, authenticated;

create or replace function public.merge_contacts(p_a uuid, p_b uuid) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'Solo un administrador puede combinar contactos'; end if;
  return public._merge_contacts(p_a, p_b);
end $$;
revoke all on function public.merge_contacts(uuid, uuid) from public, anon;
grant execute on function public.merge_contacts(uuid, uuid) to authenticated;


create or replace function public._import_sales(p_by uuid, p_source text, p_file text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r jsonb;
  v_run uuid;
  v_owner uuid := p_by;
  v_id uuid; v_pid uuid;
  v_phone text; v_email text; v_ig text; v_name text; v_first text; v_last text; v_dni text;
  v_date date; v_total numeric; v_cost numeric; v_qty numeric; v_channel text; v_key text; v_seller uuid; v_dept text;
  v_status text; v_audience text; v_custom jsonb; v_kind text; v_show uuid; v_comp uuid; v_country text;
  n_rows int := 0; n_saved int := 0; n_dupe int := 0; n_upd int := 0; n_new int := 0; n_matched int := 0; n_skip int := 0;
  v_errors jsonb := '[]';
begin
  if v_owner is null then
    select pr.id into v_owner from public.profiles pr where pr.active and pr.role = 'admin' order by pr.created_at limit 1;
  end if;
  insert into public.sales_import_runs (file_name, source, created_by) values (left(coalesce(p_file, 'archivo'), 300), p_source, p_by) returning id into v_run;

  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    n_rows := n_rows + 1;
    begin
      v_phone := nullif(regexp_replace(coalesce(r ->> 'phone', ''), '\D', '', 'g'), '');
      if v_phone is not null and length(v_phone) < 7 then v_phone := null; end if;
      v_email := nullif(lower(trim(coalesce(r ->> 'email', ''))), '');
      if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_email := null; end if;
      v_ig := nullif(lower(regexp_replace(trim(coalesce(r ->> 'instagram', '')), '^(https?://(www\.)?instagram\.com/|@)', '')), '');
      v_dni := nullif(regexp_replace(coalesce(r ->> 'dni', ''), '\D', '', 'g'), '');
      v_name := regexp_replace(trim(coalesce(r ->> 'name', '')), '\s+', ' ', 'g');
      v_date := coalesce(nullif(r ->> 'date', '')::date, current_date);
      v_total := nullif(r ->> 'total', '')::numeric;
      v_cost := nullif(r ->> 'cost', '')::numeric;
      v_qty := nullif(r ->> 'qty', '')::numeric;
      v_channel := lower(coalesce(r ->> 'channel', ''));
      if v_channel not in ('web', 'instagram', 'whatsapp', 'facebook', 'popup', 'store', 'wholesale', 'other') then v_channel := 'other'; end if;
      v_status := coalesce(nullif(r ->> 'status', ''), 'done');
      if v_status not in ('done', 'in_progress', 'to_ship', 'to_receive', 'waiting_payment', 'wanted', 'on_hold', 'cancelled') then v_status := 'done'; end if;
      v_audience := case when r ->> 'kind' = 'business' then 'business' else 'consumer' end;
      v_dept := upper(coalesce(r ->> 'dept', ''));
      if v_dept !~ '^[A-Z]{2}$' then v_dept := null; end if;
      if coalesce(trim(r ->> 'items'), '') = '' and v_total is null then n_skip := n_skip + 1; continue; end if;

      -- Same sale = same reference, or same buyer + day + product + price (+ its position among identical lines,
      -- so two identical towels bought the same day stay two sales). Re-uploading the file updates it.
      v_key := coalesce('ref:' || nullif(lower(trim(r ->> 'ref')), ''),
        'h:' || md5(concat_ws('|', coalesce(v_phone, v_email, v_ig, lower(v_name)), v_date, lower(coalesce(r ->> 'items', '')), v_total, coalesce(r ->> 'nth', '1'))));
      select id into v_pid from public.purchases where dedupe_key = v_key;
      if v_pid is not null then
        update public.purchases set status = v_status, cost = coalesce(v_cost, cost), total = coalesce(v_total, total), origin = coalesce(nullif(r ->> 'origin', ''), origin),
          payment_method = coalesce(nullif(r ->> 'payment', ''), payment_method), updated_at = now()
        where id = v_pid and (status is distinct from v_status or (v_cost is not null and cost is distinct from v_cost) or (v_total is not null and total is distinct from v_total)
          or (nullif(r ->> 'origin', '') is not null and origin is distinct from r ->> 'origin'));
        if found then n_upd := n_upd + 1; else n_dupe := n_dupe + 1; end if;
        continue;
      end if;

      -- Feria, company or person? A feria or a company is not a customer contact (Franco, 18 Dec).
      v_kind := public.buyer_kind(v_name, r ->> 'kind', r ->> 'delivery', coalesce(v_phone, v_email, v_dni, nullif(r ->> 'gender', '')) is not null);
      v_show := null; v_comp := null;
      if v_kind = 'show' then
        v_show := public.find_or_add_show(v_name, v_date, nullif(initcap(trim(coalesce(r ->> 'city', ''))), ''), v_dept, v_owner);
      elsif v_kind = 'company' then
        v_comp := public.find_or_add_company(v_name, nullif(initcap(trim(coalesce(r ->> 'city', ''))), ''), v_dept, v_owner,
          jsonb_strip_nulls(jsonb_build_object('phone', v_phone, 'email', v_email, 'ruc', case when length(v_dni) = 11 then v_dni end)));
      elsif coalesce(r ->> 'delivery', '') ilike 'feria%' then
        -- A person who bought at a feria: the sale counts for that feria too.
        select s.id into v_show from public.trade_shows s where s.deleted_at is null and v_date between s.starts_on and coalesce(s.ends_on, s.starts_on) + 1 order by s.starts_on desc limit 1;
      end if;

      -- Who bought it: phone, email, Instagram, DNI, then the same name.
      v_id := null;
      if v_kind = 'person' then
      if v_phone is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null
          and (right(regexp_replace(coalesce(c.mobile, ''), '\D', '', 'g'), 9) = right(v_phone, 9)
            or right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 9) = right(v_phone, 9))
          order by c.created_at limit 1;
      end if;
      if v_id is null and v_email is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null and (c.email = v_email or c.email_personal = v_email) order by c.created_at limit 1;
      end if;
      if v_id is null and v_ig is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null and lower(c.custom ->> 'instagram') = v_ig order by c.created_at limit 1;
      end if;
      if v_id is null and v_dni is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null and c.custom ->> 'dni' = v_dni order by c.created_at limit 1;
      end if;
      if v_id is null and v_name <> '' then
        select c.id into v_id from public.contacts c where c.deleted_at is null and public.fold(c.full_name) = public.fold(v_name)
          and (v_phone is null or c.mobile is null and c.phone is null) order by c.created_at limit 1;
      end if;

      v_country := case when v_dept is null then public.country_of(concat_ws(' ', r ->> 'city', r ->> 'address')) end;
      v_custom := jsonb_strip_nulls(jsonb_build_object('instagram', v_ig, 'dni', v_dni, 'gender', nullif(r ->> 'gender', ''),
        'age', nullif(r ->> 'age', ''), 'address', nullif(r ->> 'address', ''), 'district', nullif(r ->> 'city', ''), 'country', v_country));

      if v_id is null then
        if v_name = '' and v_phone is null and v_email is null and v_ig is null then
          n_skip := n_skip + 1;
          v_errors := v_errors || jsonb_build_object('row', n_rows, 'error', 'sin nombre, celular, correo ni Instagram');
          continue;
        end if;
        v_first := initcap(split_part(v_name, ' ', 1));
        v_last := initcap(nullif(substr(v_name, length(split_part(v_name, ' ', 1)) + 2), ''));
        if v_first = '' then v_first := coalesce('@' || v_ig, split_part(v_email, '@', 1), '+' || v_phone); end if;
        insert into public.contacts (first_name, last_name, email, mobile, city, province, audience, status, channel, lead_source, source_detail, tags, owner_id, custom, language, company_name)
        values (v_first, coalesce(v_last, ''), v_email, case when v_phone is null then null when length(v_phone) = 9 then '+51 ' || v_phone else '+' || v_phone end,
          nullif(initcap(trim(coalesce(r ->> 'city', ''))), ''), v_dept, v_audience,
          case when v_status = 'done' then 'client' else 'prospect' end, case when v_audience = 'business' then 'corporate' else 'consumer' end,
          coalesce(nullif(r ->> 'origin', ''), v_channel), left('Venta importada: ' || coalesce(p_file, ''), 200), array['ventas'], v_owner, v_custom, 'it',
          case when v_audience = 'business' then v_name end)
        returning id into v_id;
        n_new := n_new + 1;
      else
        n_matched := n_matched + 1;
        update public.contacts c set
          status = case when v_status = 'done' and c.status in ('prospect', 'lead', 'former_client') then 'client' else c.status end,
          email = coalesce(c.email, v_email),
          mobile = coalesce(c.mobile, case when v_phone is null then null when length(v_phone) = 9 then '+51 ' || v_phone else '+' || v_phone end),
          city = coalesce(c.city, nullif(initcap(trim(coalesce(r ->> 'city', ''))), '')),
          province = coalesce(c.province, v_dept),
          custom = v_custom || coalesce(c.custom, '{}')
        where c.id = v_id;
      end if;
      end if; -- person

      v_seller := null;
      if coalesce(trim(r ->> 'seller'), '') <> '' then
        select pr.id into v_seller from public.profiles pr
        where public.fold(pr.full_name) = public.fold(r ->> 'seller') or split_part(public.fold(pr.full_name), ' ', 1) = split_part(public.fold(r ->> 'seller'), ' ', 1)
        order by pr.created_at limit 1;
      end if;

      insert into public.purchases (contact_id, company_id, trade_show_id, purchased_on, channel, items, total, reference, dedupe_key, sold_by, source, run_id, created_by,
        status, origin, cost, quantity, product, design, payment_method, promo_code, delivery)
      values (v_id, v_comp, v_show, v_date, v_channel, left(coalesce(nullif(trim(r ->> 'items'), ''), 'Venta'), 500), v_total, left(nullif(trim(r ->> 'ref'), ''), 120), v_key,
              v_seller, p_source, v_run, p_by,
              v_status, left(nullif(r ->> 'origin', ''), 60), v_cost, v_qty, left(nullif(r ->> 'product', ''), 200), left(nullif(r ->> 'design', ''), 200),
              left(nullif(r ->> 'payment', ''), 60), left(nullif(r ->> 'promo', ''), 60), left(nullif(r ->> 'delivery', ''), 300));
      n_saved := n_saved + 1;

      -- Web store orders take the units out of stock (product matched by SKU or exact name).
      if p_source = 'webhook' and v_status = 'done' then
        update public.products set stock = greatest(stock - coalesce(v_qty, 1)::int, 0)
        where stock is not null and (sku = nullif(r ->> 'sku', '') or public.fold(name) = public.fold(coalesce(r ->> 'product', '')));
      end if;
    exception when others then
      n_skip := n_skip + 1;
      v_errors := v_errors || jsonb_build_object('row', n_rows, 'error', left(sqlerrm, 200));
    end;
  end loop;

  update public.sales_import_runs set stats = jsonb_build_object('rows', n_rows, 'saved', n_saved, 'duplicates', n_dupe, 'updated', n_upd, 'new_contacts', n_new,
    'matched', n_matched, 'skipped', n_skip, 'errors', (select coalesce(jsonb_agg(e), '[]') from (select e from jsonb_array_elements(v_errors) e limit 20) x))
  where id = v_run;
  return (select stats || jsonb_build_object('run_id', id) from public.sales_import_runs where id = v_run);
end $$;

revoke all on function public._import_sales(uuid, text, text, jsonb) from public, anon, authenticated;

-- One-time cleanup of buyers loaded before this change: ferias and companies stop being "consumers",
-- their sales move to the feria or the company, people at a feria get the sale linked to it,
-- the country is stored for sales outside Peru, and obvious duplicates are combined.
do $$
declare
  c record; p record; v_name text; v_hp boolean; v_deliv text; v_kind text; v_show uuid; v_comp uuid; seg text[];
  m record; n_loop int := 0;
begin
  for c in
    select ct.* from public.contacts ct
    where ct.deleted_at is null and exists (select 1 from public.purchases pu where pu.contact_id = ct.id)
    order by (ct.audience = 'business') desc, length(coalesce(ct.first_name, '') || coalesce(ct.last_name, ''))
  loop
    v_name := trim(concat_ws(' ', c.first_name, c.last_name));
    v_hp := coalesce(c.phone, c.mobile, c.email, c.custom ->> 'dni', nullif(c.custom ->> 'gender', '')) is not null;
    v_deliv := case when not exists (select 1 from public.purchases pu where pu.contact_id = c.id and coalesce(pu.delivery, '') not ilike 'feria%') then 'Feria' else '' end;
    v_kind := public.buyer_kind(v_name, case when c.audience = 'business' then 'business' end, v_deliv, v_hp);

    if v_kind = 'show' then
      for p in select * from public.purchases where contact_id = c.id loop
        v_show := public.find_or_add_show(v_name, p.purchased_on, c.city, c.province, c.owner_id);
        update public.purchases set trade_show_id = v_show, contact_id = null where id = p.id;
      end loop;
      update public.contacts set deleted_at = now(), custom = custom || jsonb_build_object('moved_to', 'feria') where id = c.id;

    elsif v_kind = 'company' then
      v_comp := public.find_or_add_company(v_name, c.city, c.province, c.owner_id,
        jsonb_strip_nulls(jsonb_build_object('phone', coalesce(c.mobile, c.phone), 'email', c.email)));
      update public.purchases set company_id = v_comp, contact_id = null where contact_id = c.id;
      seg := string_to_array(v_name, ' - ');
      if array_length(seg, 1) >= 3 and length(trim(seg[3])) > 2 then
        -- "Brand - Store - Person": keep the person as a contact of the company
        update public.contacts set first_name = split_part(trim(seg[3]), ' ', 1),
          last_name = trim(substr(trim(seg[3]), length(split_part(trim(seg[3]), ' ', 1)) + 1)),
          company_id = v_comp, audience = 'business' where id = c.id;
      else
        update public.contacts set deleted_at = now(), custom = custom || jsonb_build_object('moved_to', 'empresa') where id = c.id;
      end if;

    end if;
  end loop;

  -- People who bought at a feria: the sale also counts for that feria.
  update public.purchases pu set trade_show_id = (
      select s.id from public.trade_shows s where s.deleted_at is null
        and pu.purchased_on between s.starts_on and coalesce(s.ends_on, s.starts_on) + 1 order by s.starts_on desc limit 1)
  where pu.contact_id is not null and pu.trade_show_id is null and coalesce(pu.delivery, '') ilike 'feria%';

  update public.contacts set custom = custom || jsonb_build_object('country', public.country_of(concat_ws(' ', city, custom ->> 'address')))
  where deleted_at is null and province is null and public.country_of(concat_ws(' ', city, custom ->> 'address')) is not null;

  -- Same DNI, phone (last 9 digits), email or exact name: combine into one record.
  loop
    select a.id ka, b.id kb into m from public.contacts a join public.contacts b on a.id < b.id
    where a.deleted_at is null and b.deleted_at is null and (
         (nullif(a.custom ->> 'dni', '') = b.custom ->> 'dni')
      or (length(regexp_replace(coalesce(a.mobile, a.phone, ''), '\D', '', 'g')) >= 9
          and right(regexp_replace(coalesce(a.mobile, a.phone, ''), '\D', '', 'g'), 9) = right(regexp_replace(coalesce(b.mobile, b.phone, ''), '\D', '', 'g'), 9)
          and split_part(public.fold(a.first_name), ' ', 1) = split_part(public.fold(b.first_name), ' ', 1))
      or lower(a.email) = lower(b.email)
      or (public.fold(concat_ws(' ', a.first_name, a.last_name)) = public.fold(concat_ws(' ', b.first_name, b.last_name))
          and length(concat_ws(' ', a.first_name, a.last_name)) > 5))
    limit 1;
    n_loop := n_loop + 1;
    exit when m.ka is null or n_loop > 1000;
    perform public._merge_contacts(m.ka, m.kb);
  end loop;
end $$;

-- ===== 20270208000000_tudela_projects.sql =====
-- Tudela, 18 Dec: one "Proyectos" pipeline for everything that is not a product sale
-- (brand collabs, murals, licensing, commissions, service requests), each linked to a company.
-- Stages: Solicitud -> Cotización -> Confirmado -> Entregado -> Cobrado (or Perdido).
-- The old Colaboraciones list is moved into it.

alter table public.service_projects drop constraint if exists service_projects_stage_check;
update public.service_projects set stage = case stage
  when 'brief' then 'request' when 'proposal' then 'quote' when 'deposit' then 'confirmed' when 'production' then 'confirmed' else stage end;
alter table public.service_projects add constraint service_projects_stage_check
  check (stage in ('request', 'quote', 'confirmed', 'delivered', 'paid', 'lost'));
alter table public.service_projects alter column stage set default 'request';

alter table public.service_projects drop constraint if exists service_projects_kind_check;
alter table public.service_projects add constraint service_projects_kind_check
  check (kind in ('mural', 'brand_collab', 'licensing', 'custom_art', 'corporate_gift', 'service', 'other'));

insert into public.service_projects (name, kind, stage, company_id, contact_id, notes, due_date, owner_id)
select c.brand || coalesce(' · ' || c.collection, ''), 'brand_collab',
  case c.status when 'done' then 'paid' when 'active' then 'confirmed' when 'talking' then 'quote' when 'paused' then 'lost' else 'request' end,
  c.company_id, c.contact_id,
  nullif(concat_ws(E'\n', c.notes, 'Productos: ' || c.products, 'Instagram: ' || c.instagram, c.link), ''),
  case when c.year is not null then make_date(c.year, 12, 31) end,
  coalesce(c.created_by, (select p.id from public.profiles p where p.role = 'admin' order by p.created_at limit 1))
from public.collaborations c
where c.deleted_at is null
  and not exists (select 1 from public.service_projects s where s.kind = 'brand_collab' and lower(s.name) = lower(c.brand || coalesce(' · ' || c.collection, '')));

-- ===== 20270209000000_tudela_delivery.sql =====
-- Tudela, 18 Dec: delivery is charged as a % of the order by zone (from Miraflores); see src/lib/delivery.ts.
-- The fee is stored apart from the sale total, so profit (Utilidad) stays product price minus cost.
alter table public.purchases add column if not exists delivery_fee numeric(10, 2) check (delivery_fee is null or delivery_fee >= 0);
alter table public.purchases add column if not exists delivery_zone text check (delivery_zone is null or length(delivery_zone) <= 60);

