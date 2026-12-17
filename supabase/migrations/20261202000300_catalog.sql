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
