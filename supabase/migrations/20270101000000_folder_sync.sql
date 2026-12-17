-- Automatic sync from the company folders (Franco, 16 Dec 2026: "I shouldn't be telling you when to update").
-- A small scheduled task on an office PC (scripts/folder-sync/) reads the synced SharePoint folders every
-- hour and, only when a file changed, sends its rows here:
--   * Sales report (Marketing/Analysis/Sales meeting/<date>/Sales Report by Item ... .xlsx, sheet "Doc 1")
--     -> orders (kind invoice/credit/debit), replacing the previous report, so Sales cards stay current.
--   * Item master (Operations/Master data/Product List Master Data ... .xlsx)
--     -> products.spec (case size, weights, pallet, shelf life, UPC/GTIN, ingredients) for the spec sheet.
--     Cost and purchase-price columns never leave the PC (the script only reads whitelisted headers).
-- The PC holds a sync key; only its SHA-256 is stored here (sync_keys, no policies = unreadable by users).
-- Calls are small batches so each stays well under the 3 s limit of the anon role.
-- Safe to run more than once.

create extension if not exists pgcrypto with schema extensions;

alter table public.products add column if not exists spec jsonb;
comment on column public.products.spec is 'Spec sheet facts from the item master file (folder sync). Never prices or costs.';

create table if not exists public.sync_keys (
  key_hash text primary key,
  label text,
  created_at timestamptz not null default now()
);
alter table public.sync_keys enable row level security;

-- Customer codes in the sales report that roll up to another account (ALDI stores, GFI branches, ...)
-- or are skipped (Italian suppliers, internal codes). Codes not listed match companies.customer_code.
create table if not exists public.sync_code_map (
  code text primary key,
  company_id uuid references public.companies(id) on delete cascade,
  skip boolean not null default false,
  note text
);
alter table public.sync_code_map enable row level security;
drop policy if exists sync_code_map_read on public.sync_code_map;
create policy sync_code_map_read on public.sync_code_map for select to authenticated using (public.is_manager());
drop policy if exists sync_code_map_write on public.sync_code_map;
create policy sync_code_map_write on public.sync_code_map for all to authenticated using (public.is_admin()) with check (public.is_admin());

create table if not exists public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('sales', 'items')),
  file_name text not null,
  file_stamp text not null,
  status text not null default 'running' check (status in ('running', 'done', 'held', 'failed')),
  stats jsonb not null default '{}',
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.sync_runs enable row level security;
drop policy if exists sync_runs_read on public.sync_runs;
create policy sync_runs_read on public.sync_runs for select to authenticated using (public.is_manager());

create table if not exists public.sync_seen (
  run_id uuid not null references public.sync_runs(id) on delete cascade,
  reference text not null,
  order_date date not null,
  primary key (run_id, reference, order_date)
);
alter table public.sync_seen enable row level security;

create index if not exists orders_ref_date on public.orders (reference, order_date) where kind = 'invoice';

create or replace function public.sync_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select p_key is not null and length(p_key) >= 32
     and exists (select 1 from public.sync_keys where key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex'));
$$;
revoke all on function public.sync_key_ok(text) from public, anon, authenticated;

-- Start a run. Returns null when this exact file version was already loaded (nothing to do).
create or replace function public.sync_begin(p_key text, p_source text, p_file text, p_stamp text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not public.sync_key_ok(p_key) then raise exception 'bad sync key'; end if;
  if exists (select 1 from public.sync_runs where source = p_source and file_name = p_file and file_stamp = p_stamp and status = 'done') then
    return null;
  end if;
  update public.sync_runs set status = 'failed', finished_at = now() where source = p_source and status = 'running';
  insert into public.sync_runs (source, file_name, file_stamp) values (p_source, left(p_file, 200), left(p_stamp, 60)) returning id into v;
  return v;
end $$;

-- One batch of sales documents: [{code, ref, d, po, ship, n, t, l:[{p,s,d,q,u,up,a,lb}]}].
-- Each document replaces the same reference/date from an earlier sales report.
create or replace function public.sync_sales_batch(p_key text, p_run uuid, p_docs jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_file text; v_in int; v_skip int; v_unknown text[];
begin
  if not public.sync_key_ok(p_key) then raise exception 'bad sync key'; end if;
  select file_name into v_file from public.sync_runs where id = p_run and source = 'sales' and status = 'running';
  if v_file is null then raise exception 'run not open'; end if;

  create temp table if not exists _sync_docs (code text, ref text, d date, po text, ship text, n text, t numeric, l jsonb, company uuid, skip boolean) on commit drop;
  truncate _sync_docs;
  insert into _sync_docs
  select upper(trim(x.code)), x.ref, x.d, nullif(trim(x.po), ''), nullif(trim(x.ship), ''), x.n, x.t, x.l,
         coalesce(m.company_id, (select c.id from public.companies c where c.deleted_at is null and upper(c.customer_code) = upper(trim(x.code)) order by c.created_at limit 1)),
         coalesce(m.skip, false)
  from jsonb_to_recordset(p_docs) as x(code text, ref text, d date, po text, ship text, n text, t numeric, l jsonb)
  left join public.sync_code_map m on m.code = upper(trim(x.code))
  where x.ref is not null and x.d is not null;

  insert into public.sync_seen (run_id, reference, order_date)
  select p_run, ref, d from _sync_docs where company is not null and not skip on conflict do nothing;

  delete from public.orders o using _sync_docs s
  where s.company is not null and not s.skip and o.kind = 'invoice' and o.source like 'import:Sales Report by Item%'
    and o.reference = s.ref and o.order_date = s.d;

  with ins as (
    insert into public.orders (company_id, kind, order_date, reference, po_number, ship_to, status, total, notes, source)
    select company, 'invoice', d, ref, po, ship, 'invoiced', t, n, 'import:' || left(v_file, 80)
    from _sync_docs where company is not null and not skip
    returning id, company_id, reference, order_date)
  insert into public.order_lines (order_id, position, product_id, sku, description, qty, unit, unit_price, amount, lbs)
  select ins.id, (li->>'p')::int, (select p.id from public.products p where upper(p.sku) = upper(li->>'s') limit 1),
         li->>'s', li->>'d', (li->>'q')::numeric, li->>'u', (li->>'up')::numeric, (li->>'a')::numeric, (li->>'lb')::numeric
  from ins join _sync_docs s on s.company = ins.company_id and s.ref = ins.reference and s.d = ins.order_date
  cross join lateral jsonb_array_elements(s.l) li;

  select count(*) filter (where company is not null and not skip), count(*) filter (where skip),
         array_agg(distinct code) filter (where company is null and not skip)
    into v_in, v_skip, v_unknown from _sync_docs;
  update public.sync_runs set stats = jsonb_build_object(
      'docs', coalesce((stats->>'docs')::int, 0) + v_in,
      'skipped', coalesce((stats->>'skipped')::int, 0) + v_skip,
      'unknown_codes', (select coalesce(jsonb_agg(distinct c), '[]') from (select jsonb_array_elements_text(coalesce(stats->'unknown_codes', '[]')) c union select unnest(coalesce(v_unknown, '{}'))) u))
    where id = p_run;
  return jsonb_build_object('loaded', v_in, 'skipped', v_skip, 'unknown', coalesce(to_jsonb(v_unknown), '[]'));
end $$;

-- Close a sales run: invoices from earlier reports that the new report no longer has are removed
-- (only inside the new report's date range, and never when the new report looks cut short).
create or replace function public.sync_sales_finish(p_key text, p_run uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_seen int; v_from date; v_to date; v_before int; v_removed int := 0;
begin
  if not public.sync_key_ok(p_key) then raise exception 'bad sync key'; end if;
  select count(*), min(order_date), max(order_date) into v_seen, v_from, v_to from public.sync_seen where run_id = p_run;
  select count(*) into v_before from public.orders o
    where o.kind = 'invoice' and o.source like 'import:Sales Report by Item%' and o.deleted_at is null and o.order_date between v_from and v_to;
  -- v_before counts the new report's invoices plus any older ones it no longer has.
  if v_seen = 0 or v_seen < 0.8 * v_before then
    update public.sync_runs set status = 'held', finished_at = now(), stats = stats || jsonb_build_object('note', 'new report much smaller than the loaded one: old invoices kept') where id = p_run;
    return jsonb_build_object('status', 'held');
  end if;
  with del as (
    delete from public.orders o
    where o.kind = 'invoice' and o.source like 'import:Sales Report by Item%' and o.order_date between v_from and v_to
      and not exists (select 1 from public.sync_seen s where s.run_id = p_run and s.reference = o.reference and s.order_date = o.order_date)
    returning 1)
  select count(*) into v_removed from del;
  delete from public.sync_seen where run_id <> p_run and run_id in (select id from public.sync_runs where source = 'sales');
  update public.sync_runs set status = 'done', finished_at = now(),
    stats = stats || jsonb_build_object('removed', v_removed, 'from', v_from, 'to', v_to) where id = p_run;
  return jsonb_build_object('status', 'done', 'docs', v_seen, 'removed', v_removed, 'from', v_from, 'to', v_to);
end $$;

-- Item master rows: [{sku, spec:{...}}]. Only products.spec is written; names and prices stay as the catalog has them.
create or replace function public.sync_items(p_key text, p_run uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_file text; v_n int;
begin
  if not public.sync_key_ok(p_key) then raise exception 'bad sync key'; end if;
  select file_name into v_file from public.sync_runs where id = p_run and source = 'items' and status = 'running';
  if v_file is null then raise exception 'run not open'; end if;
  with x as (
    select upper(trim(i->>'sku')) sku, i->'spec' spec from jsonb_array_elements(p_items) i
    where jsonb_typeof(i->'spec') = 'object' and coalesce(trim(i->>'sku'), '') <> ''),
  up as (
    update public.products p
       set spec = x.spec || jsonb_build_object('source', v_file, 'synced_at', now())
      from x where upper(p.sku) = x.sku and (p.spec - 'synced_at' - 'source') is distinct from x.spec
    returning 1)
  select count(*) into v_n from up;
  update public.sync_runs set stats = jsonb_build_object('updated', coalesce((stats->>'updated')::int, 0) + v_n) where id = p_run;
  return jsonb_build_object('updated', v_n);
end $$;

create or replace function public.sync_finish(p_key text, p_run uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.sync_key_ok(p_key) then raise exception 'bad sync key'; end if;
  update public.sync_runs set status = 'done', finished_at = now() where id = p_run and status = 'running' and source = 'items';
end $$;

grant execute on function public.sync_begin(text, text, text, text) to anon, authenticated;
grant execute on function public.sync_sales_batch(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.sync_sales_finish(text, uuid) to anon, authenticated;
grant execute on function public.sync_items(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.sync_finish(text, uuid) to anon, authenticated;
