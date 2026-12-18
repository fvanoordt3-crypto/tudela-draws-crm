-- Tudela, 18 Dec: delivery is charged as a % of the order by zone (from Miraflores); see src/lib/delivery.ts.
-- The fee is stored apart from the sale total, so profit (Utilidad) stays product price minus cost.
alter table public.purchases add column if not exists delivery_fee numeric(10, 2) check (delivery_fee is null or delivery_fee >= 0);
alter table public.purchases add column if not exists delivery_zone text check (delivery_zone is null or length(delivery_zone) <= 60);
