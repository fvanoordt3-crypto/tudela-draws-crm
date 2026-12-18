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
