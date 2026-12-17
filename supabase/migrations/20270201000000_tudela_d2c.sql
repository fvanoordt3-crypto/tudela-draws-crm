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
