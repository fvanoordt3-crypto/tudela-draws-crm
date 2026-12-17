-- 15 Dec 2026 (joe): "see in total what each client is buying and how much" (ALDI has 4,000+ invoices).
-- The account page used to add up only the newest 300 orders in the browser. These two functions add up
-- ALL invoice history in the database and send back small totals, so a big account costs the page no more
-- than a small one (Cloudflare free CPU limit, see project notes on Error 1102).
--
-- * account_sales(company, from, to, prev_from, prev_to, bucket): one account. Totals for the period and the
--   period before, every item it bought (cases, lb, $, last date), a time line (day/week/month), every year.
-- * sales_ranking(from, to, prev_from, prev_to): admin/manager only. Clients and items ranked, monthly line.
--
-- Counted: invoices only (kind 'invoice', the monthly sales file), credits included as negatives. Orders
-- typed in the CRM are left out: they come back as invoices in the next monthly file, so adding them would
-- count a sale twice. Cases = lines sold by the case; lb = pounds on every line.
-- Dollars for reps: app_settings 'sales_money_reps' = 'no' hides $ from reps here (default: shown).
-- Safe to run more than once.

create index if not exists orders_kind_date on public.orders (kind, order_date) where deleted_at is null;

create or replace function public.sales_money_visible() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_manager()
    or (public.my_role() is not null
        and coalesce((select lower(value) from public.app_settings where key = 'sales_money_reps'), 'yes') <> 'no')
$$;

create or replace function public.account_sales(
  p_company uuid, p_from date, p_to date, p_prev_from date default null, p_prev_to date default null, p_bucket text default 'month'
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  money boolean;
  b text := case when p_bucket in ('day', 'week', 'month', 'year') then p_bucket else 'month' end;
  res jsonb;
begin
  if public.my_role() is null then raise exception 'not allowed'; end if;
  money := public.sales_money_visible();

  with l as (
    select o.id as order_id, o.order_date, o.reference, coalesce(o.total, 0) as total,
           ln.sku, ln.description, ln.product_id, ln.unit,
           case when ln.unit = 'case' then ln.qty else 0 end as cases,
           coalesce(ln.lbs, 0) as lbs, coalesce(ln.amount, 0) as amount
    from public.orders o join public.order_lines ln on ln.order_id = o.id
    where o.company_id = p_company and o.kind = 'invoice' and o.deleted_at is null and o.status <> 'cancelled'
  ),
  cur as (select * from l where order_date between p_from and p_to),
  tot as (
    select count(distinct order_id) filter (where total >= 0) as invoices,
           count(distinct order_id) filter (where total < 0) as credits,
           sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs,
           min(order_date) as first_date, max(order_date) as last_date
    from cur
  ),
  prev as (
    select count(distinct order_id) filter (where total >= 0) as invoices,
           sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs
    from l where p_prev_from is not null and order_date between p_prev_from and p_prev_to
  ),
  everything as (
    select count(distinct order_id) filter (where total >= 0) as invoices,
           sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs,
           min(order_date) as first_date, max(order_date) as last_date
    from l
  ),
  items as (
    select coalesce(nullif(sku, ''), description) as k,
           max(sku) as sku, max(description) as description, (array_agg(product_id) filter (where product_id is not null))[1] as product_id,
           sum(cases) as cases, sum(lbs) as lbs, sum(amount) as amount,
           count(distinct order_id) as invoices, max(order_date) as last_date
    from cur group by 1
  ),
  prev_items as (
    select coalesce(nullif(sku, ''), description) as k, sum(cases) as cases, sum(lbs) as lbs, sum(amount) as amount
    from l where p_prev_from is not null and order_date between p_prev_from and p_prev_to group by 1
  ),
  line as (
    select date_trunc(b, order_date)::date as d, count(distinct order_id) filter (where total >= 0) as invoices,
           sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs
    from cur group by 1
  ),
  years as (
    select extract(year from order_date)::int as y, count(distinct order_id) filter (where total >= 0) as invoices,
           sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs, count(distinct coalesce(nullif(sku, ''), description)) as items
    from l group by 1
  ),
  last_inv as (
    select order_id, order_date, reference, total from l where total >= 0 order by order_date desc, order_id limit 1
  )
  select jsonb_build_object(
    'money', money,
    'totals', (select jsonb_build_object('invoices', coalesce(invoices, 0), 'credits', coalesce(credits, 0),
                 'amount', case when money then coalesce(amount, 0) end, 'cases', coalesce(cases, 0), 'lbs', coalesce(lbs, 0),
                 'first_date', first_date, 'last_date', last_date) from tot),
    'prev', (select jsonb_build_object('invoices', coalesce(invoices, 0), 'amount', case when money then coalesce(amount, 0) end,
                 'cases', coalesce(cases, 0), 'lbs', coalesce(lbs, 0)) from prev),
    'all', (select jsonb_build_object('invoices', coalesce(invoices, 0), 'amount', case when money then coalesce(amount, 0) end,
                 'cases', coalesce(cases, 0), 'lbs', coalesce(lbs, 0), 'first_date', first_date, 'last_date', last_date) from everything),
    'items', coalesce((select jsonb_agg(jsonb_build_object('sku', i.sku, 'description', i.description, 'product_id', i.product_id,
                 'cases', i.cases, 'lbs', i.lbs, 'amount', case when money then i.amount end, 'invoices', i.invoices, 'last_date', i.last_date,
                 'prev_cases', coalesce(p.cases, 0), 'prev_lbs', coalesce(p.lbs, 0), 'prev_amount', case when money then coalesce(p.amount, 0) end)
               order by i.amount desc, i.lbs desc)
               from (select * from items order by amount desc, lbs desc limit 300) i left join prev_items p on p.k = i.k), '[]'::jsonb),
    'line', coalesce((select jsonb_agg(jsonb_build_object('d', d, 'invoices', invoices, 'amount', case when money then amount end,
                 'cases', cases, 'lbs', lbs) order by d) from line), '[]'::jsonb),
    'years', coalesce((select jsonb_agg(jsonb_build_object('year', y, 'invoices', invoices, 'amount', case when money then amount end,
                 'cases', cases, 'lbs', lbs, 'items', items) order by y) from years), '[]'::jsonb),
    'last', (select jsonb_build_object('date', order_date, 'reference', reference, 'total', case when money then total end) from last_inv)
  ) into res;
  return res;
end $$;

create or replace function public.sales_ranking(
  p_from date, p_to date, p_prev_from date default null, p_prev_to date default null
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not public.is_manager() then raise exception 'not allowed'; end if;

  with l as (
    select o.id as order_id, o.company_id, o.order_date, coalesce(o.total, 0) as total, ln.sku, ln.description,
           case when ln.unit = 'case' then ln.qty else 0 end as cases, coalesce(ln.lbs, 0) as lbs, coalesce(ln.amount, 0) as amount
    from public.orders o join public.order_lines ln on ln.order_id = o.id
    where o.kind = 'invoice' and o.deleted_at is null and o.status <> 'cancelled'
      and (o.order_date between p_from and p_to or (p_prev_from is not null and o.order_date between p_prev_from and p_prev_to))
  ),
  cur as (select * from l where order_date between p_from and p_to),
  pv as (select * from l where p_prev_from is not null and order_date between p_prev_from and p_prev_to),
  clients as (
    select company_id, count(distinct order_id) filter (where total >= 0) as invoices, sum(amount) as amount,
           sum(cases) as cases, sum(lbs) as lbs, max(order_date) as last_date,
           count(distinct coalesce(nullif(sku, ''), description)) as items
    from cur group by 1
  ),
  prev_clients as (select company_id, sum(amount) as amount, sum(lbs) as lbs from pv group by 1),
  items as (
    select coalesce(nullif(sku, ''), description) as k, max(sku) as sku, max(description) as description,
           sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs, count(distinct company_id) as clients
    from cur group by 1
  ),
  prev_items as (select coalesce(nullif(sku, ''), description) as k, sum(amount) as amount from pv group by 1),
  months as (
    select date_trunc('month', order_date)::date as d, sum(amount) as amount, sum(cases) as cases, sum(lbs) as lbs,
           count(distinct order_id) filter (where total >= 0) as invoices
    from cur group by 1
  )
  select jsonb_build_object(
    'totals', (select jsonb_build_object('amount', coalesce(sum(amount), 0), 'cases', coalesce(sum(cases), 0), 'lbs', coalesce(sum(lbs), 0),
                 'invoices', count(distinct order_id) filter (where total >= 0), 'clients', count(distinct company_id)) from cur),
    'prev', (select jsonb_build_object('amount', coalesce(sum(amount), 0), 'cases', coalesce(sum(cases), 0), 'lbs', coalesce(sum(lbs), 0),
                 'clients', count(distinct company_id)) from pv),
    'clients', coalesce((select jsonb_agg(jsonb_build_object('company_id', c.company_id, 'name', co.name, 'province', co.province,
                 'channel', co.channel, 'assigned_to', co.custom ->> 'assigned_to', 'owner_id', co.owner_id,
                 'invoices', c.invoices, 'amount', c.amount, 'cases', c.cases, 'lbs', c.lbs, 'items', c.items, 'last_date', c.last_date,
                 'prev_amount', coalesce(p.amount, 0)) order by c.amount desc)
               from clients c join public.companies co on co.id = c.company_id left join prev_clients p on p.company_id = c.company_id), '[]'::jsonb),
    'lost', coalesce((select jsonb_agg(jsonb_build_object('company_id', p.company_id, 'name', co.name, 'prev_amount', p.amount) order by p.amount desc)
               from prev_clients p join public.companies co on co.id = p.company_id
               where p.amount > 0 and not exists (select 1 from clients c where c.company_id = p.company_id)), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('sku', i.sku, 'description', i.description, 'amount', i.amount, 'cases', i.cases,
                 'lbs', i.lbs, 'clients', i.clients, 'prev_amount', coalesce(p.amount, 0)) order by i.amount desc)
               from (select * from items order by amount desc limit 200) i left join prev_items p on p.k = i.k), '[]'::jsonb),
    'months', coalesce((select jsonb_agg(jsonb_build_object('d', d, 'amount', amount, 'cases', cases, 'lbs', lbs, 'invoices', invoices) order by d) from months), '[]'::jsonb)
  ) into res;
  return res;
end $$;

revoke execute on function public.sales_money_visible() from public, anon;
revoke execute on function public.account_sales(uuid, date, date, date, date, text) from public, anon;
revoke execute on function public.sales_ranking(date, date, date, date) from public, anon;
grant execute on function public.sales_money_visible() to authenticated;
grant execute on function public.account_sales(uuid, date, date, date, date, text) to authenticated;
grant execute on function public.sales_ranking(date, date, date, date) to authenticated;
