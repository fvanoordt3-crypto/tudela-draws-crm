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
