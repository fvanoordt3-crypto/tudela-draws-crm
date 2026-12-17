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
