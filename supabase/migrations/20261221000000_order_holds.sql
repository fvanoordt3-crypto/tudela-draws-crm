-- Orders customer service can't enter yet (14 Dec 2026). A sent order can be put "on hold" with
-- its reasons (by customer service in the CRM, or loaded from the order desk's daily file); the
-- rep who sent it gets an alert with a reply to the customer ready to send.
-- * orders.status gains 'held'
-- * orders.hold: { reasons: [{ id, line, detail }], note, by, at, source, replied_at }
-- Nothing else changes: who may update an order is the same rule as before (writer or manager).
-- Safe to run more than once.

alter table public.orders add column if not exists hold jsonb;
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('draft', 'sent', 'held', 'confirmed', 'invoiced', 'cancelled'));
create index if not exists orders_held on public.orders (created_by) where status = 'held' and deleted_at is null;

notify pgrst, 'reload schema';
