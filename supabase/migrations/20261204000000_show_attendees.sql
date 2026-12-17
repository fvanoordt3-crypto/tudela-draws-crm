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
