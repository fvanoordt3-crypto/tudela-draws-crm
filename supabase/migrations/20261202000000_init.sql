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
