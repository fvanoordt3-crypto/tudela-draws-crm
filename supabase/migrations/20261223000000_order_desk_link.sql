-- Orders from the CRM go to the order desk automatically (14 Dec 2026).
-- Every sales order a rep sends from the CRM is picked up by the order desk (backend
-- maestri-infinity-backend, tools/crm_intake.js), checked with the same rules as every other order,
-- and the result is written back here so the rep and customer service see it on the order:
-- * orders.desk_status: null = waiting for the desk, 'ready' = every check passed (customer service enters it),
--   'to_cs' = customer service checks it first, 'held' = the rep must ask the customer (rep gets an alert)
-- * orders.desk: { status, reasons[], headline, ack_check[], checked_at, run }
-- Nothing is entered in Infinity and nothing is sent to a customer from here.
-- Only the order desk (database owner / service role) can read the feed or write results:
-- reps and the app's public key cannot call these functions.
-- Safe to run more than once. Needs 20261221000000_order_holds.sql and _order_fulfillment.sql first.

alter table public.orders add column if not exists desk_status text;
alter table public.orders add column if not exists desk jsonb;
alter table public.orders add column if not exists desk_checked_at timestamptz;
alter table public.orders drop constraint if exists orders_desk_status_check;
alter table public.orders add constraint orders_desk_status_check
  check (desk_status is null or desk_status in ('ready', 'to_cs', 'held'));
create index if not exists orders_desk_waiting on public.orders (created_at)
  where source = 'crm' and desk_checked_at is null and deleted_at is null;

-- Orders the desk hasn't checked yet, with everything printed on the Excel the CRM sends.
create or replace function public.desk_feed(max_rows int default 50)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'created_at'), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', o.id, 'reference', o.reference, 'created_at', o.created_at, 'order_date', o.order_date,
      'po_number', o.po_number, 'delivery_date', o.delivery_date, 'payment_terms', o.payment_terms,
      'fulfillment', o.fulfillment, 'ship_to', o.ship_to, 'bill_to', o.bill_to, 'notes', o.notes, 'total', o.total, 'status', o.status,
      'account', c.name, 'customer_code', c.customer_code, 'price_list', c.price_list,
      'contact', ct.full_name, 'contact_email', ct.email, 'contact_phone', ct.phone,
      'rep', p.full_name, 'rep_email', p.email,
      'lines', (select coalesce(jsonb_agg(jsonb_build_object('position', l.position, 'sku', l.sku, 'description', l.description,
                 'qty', l.qty, 'unit', l.unit, 'unit_price', l.unit_price, 'price_unit', l.price_unit, 'price_type', l.price_type) order by l.position), '[]'::jsonb)
                from public.order_lines l where l.order_id = o.id)) as x
    from public.orders o
    join public.companies c on c.id = o.company_id
    left join public.contacts ct on ct.id = o.contact_id
    left join public.profiles p on p.id = o.created_by
    where o.source = 'crm' and o.kind = 'order' and o.status in ('sent', 'held', 'confirmed')
      and o.desk_checked_at is null and o.deleted_at is null
    order by o.created_at limit greatest(1, least(max_rows, 500))
  ) t;
$$;

-- The desk's result for one order. A rep-answerable hold puts a still-open order on hold
-- (unless customer service already did), which gives the rep the "Orders on hold" alert.
create or replace function public.desk_report(order_id uuid, result jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare st text := result->>'status'; cur text; h jsonb := result->'hold';
begin
  if st is null or st not in ('ready', 'to_cs', 'held') then raise exception 'bad desk status %', st; end if;
  select status into cur from public.orders where id = order_id and source = 'crm' and deleted_at is null for update;
  if cur is null then return 'not found'; end if;
  update public.orders set desk_status = st, desk = result - 'hold', desk_checked_at = now() where id = order_id;
  if st = 'held' and h is not null and jsonb_typeof(h->'reasons') = 'array' and cur = 'sent' then
    update public.orders set status = 'held', hold = h, updated_at = now() where id = order_id;
    return 'held';
  end if;
  return st;
end $$;

revoke all on function public.desk_feed(int) from public, anon, authenticated;
revoke all on function public.desk_report(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.desk_feed(int) to service_role;
grant execute on function public.desk_report(uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
