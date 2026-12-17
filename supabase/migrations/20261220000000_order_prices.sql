-- Sales order prices (Renee, head of customer service, 14 Dec 2026).
-- Reps no longer type prices on an order: each line is the Regular list price or, when the catalog
-- has a promotion running, the Promotion price. Admins set promotions in the Catalog.
-- Safe to run more than once.

-- 1. Promotion price per price list column, with the dates it runs.
alter table public.products
  add column if not exists promo_price numeric(12,2),
  add column if not exists promo_dist_delivered numeric(12,2),
  add column if not exists promo_retail_fob numeric(12,2),
  add column if not exists promo_retail_delivered numeric(12,2),
  add column if not exists promo_start date,
  add column if not exists promo_end date;

-- The price file's promo notes ("Promo $6.68/lb to 12/31/26") are Distributor FOB promotions:
-- copy the price and end date into the new columns once. The note stays as it is.
update public.products
set promo_price = substring(promo from '\$\s*([0-9]+(?:\.[0-9]+)?)')::numeric,
    promo_end = coalesce(promo_end, to_date(substring(promo from 'to\s+([0-9]{1,2}/[0-9]{1,2}/[0-9]{2,4})'), 'MM/DD/YY'))
where promo ~ '\$\s*[0-9]' and promo_price is null;

-- 2. Order lines remember which price was used and what it is per (case or lb).
alter table public.order_lines
  add column if not exists price_type text,
  add column if not exists price_unit text;
do $$ begin
  alter table public.order_lines add constraint order_lines_price_type_check check (price_type is null or price_type in ('regular', 'promo'));
exception when duplicate_object then null; end $$;

notify pgrst, 'reload schema';
