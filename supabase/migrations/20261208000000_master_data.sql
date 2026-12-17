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
