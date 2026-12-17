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
