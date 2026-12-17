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
