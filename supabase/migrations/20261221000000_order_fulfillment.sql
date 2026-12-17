-- Sales order: delivered by us or picked up by the customer (joe, 14 Dec 2026).
-- Decides the bulk minimum: delivered bulk needs a full (mixed) pallet, pickup does not.
-- The minimum order rules themselves are a row in app_settings ('order_rules'), set on Team → Orders.
-- Safe to run more than once.
alter table public.orders
  add column if not exists fulfillment text check (fulfillment is null or fulfillment in ('delivery', 'pickup'));
comment on column public.orders.fulfillment is 'delivery = Tudela Draws delivers, pickup = customer picks up (FOB). Null on old orders.';
