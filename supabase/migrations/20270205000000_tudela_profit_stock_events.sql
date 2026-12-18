-- Tudela Draws, round 4 (client feedback 17 Dec 2026):
--   * sales keep what the client's Excel tracks: status, origin (IG ads / IG organic / WhatsApp...), cost, payment...
--   * re-uploading the same Excel every week never duplicates: known sales are updated (status, cost, price)
--   * products get a production cost and stock (sold out)
--   * events link to contacts (organizer, participant) and sales can come from an event

-- Sales ----------------------------------------------------------------------------------------
alter table public.purchases
  add column if not exists status text not null default 'done'
    check (status in ('done', 'in_progress', 'to_ship', 'to_receive', 'waiting_payment', 'wanted', 'on_hold', 'cancelled')),
  add column if not exists origin text check (origin is null or length(origin) <= 60),
  add column if not exists cost numeric(12, 2) check (cost is null or cost >= 0),
  add column if not exists quantity numeric(10, 2) check (quantity is null or quantity >= 0),
  add column if not exists product text check (product is null or length(product) <= 200),
  add column if not exists design text check (design is null or length(design) <= 200),
  add column if not exists payment_method text check (payment_method is null or length(payment_method) <= 60),
  add column if not exists promo_code text check (promo_code is null or length(promo_code) <= 60),
  add column if not exists delivery text check (delivery is null or length(delivery) <= 300),
  add column if not exists trade_show_id uuid references public.trade_shows(id) on delete set null,
  add column if not exists updated_at timestamptz;
create index if not exists purchases_month_idx on public.purchases (purchased_on) where status = 'done';
create index if not exists purchases_show_idx on public.purchases (trade_show_id) where trade_show_id is not null;

-- Products: production cost and stock ------------------------------------------------------------
alter table public.products
  add column if not exists unit_cost numeric(12, 2) check (unit_cost is null or unit_cost >= 0),
  add column if not exists stock integer,
  add column if not exists sold_out_message text check (sold_out_message is null or length(sold_out_message) <= 300);

-- Events <-> contacts (organizer, participant, sponsor), beyond "where we met" ---------------------
create table if not exists public.event_contacts (
  trade_show_id uuid not null references public.trade_shows(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  role text not null default 'participant' check (role in ('organizer', 'participant', 'sponsor', 'invited')),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (trade_show_id, contact_id)
);
alter table public.event_contacts enable row level security;
drop policy if exists event_contacts_read on public.event_contacts;
create policy event_contacts_read on public.event_contacts for select to authenticated using (true);
drop policy if exists event_contacts_write on public.event_contacts;
create policy event_contacts_write on public.event_contacts for all to authenticated
  using (public.my_role() in ('admin', 'manager', 'rep')) with check (public.my_role() in ('admin', 'manager', 'rep'));

-- Import: the client's Excel columns, and updates instead of duplicates ---------------------------
create or replace function public._import_sales(p_by uuid, p_source text, p_file text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r jsonb;
  v_run uuid;
  v_owner uuid := p_by;
  v_id uuid; v_pid uuid;
  v_phone text; v_email text; v_ig text; v_name text; v_first text; v_last text; v_dni text;
  v_date date; v_total numeric; v_cost numeric; v_qty numeric; v_channel text; v_key text; v_seller uuid; v_dept text;
  v_status text; v_audience text; v_custom jsonb;
  n_rows int := 0; n_saved int := 0; n_dupe int := 0; n_upd int := 0; n_new int := 0; n_matched int := 0; n_skip int := 0;
  v_errors jsonb := '[]';
begin
  if v_owner is null then
    select pr.id into v_owner from public.profiles pr where pr.active and pr.role = 'admin' order by pr.created_at limit 1;
  end if;
  insert into public.sales_import_runs (file_name, source, created_by) values (left(coalesce(p_file, 'archivo'), 300), p_source, p_by) returning id into v_run;

  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    n_rows := n_rows + 1;
    begin
      v_phone := nullif(regexp_replace(coalesce(r ->> 'phone', ''), '\D', '', 'g'), '');
      if v_phone is not null and length(v_phone) < 7 then v_phone := null; end if;
      v_email := nullif(lower(trim(coalesce(r ->> 'email', ''))), '');
      if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_email := null; end if;
      v_ig := nullif(lower(regexp_replace(trim(coalesce(r ->> 'instagram', '')), '^(https?://(www\.)?instagram\.com/|@)', '')), '');
      v_dni := nullif(regexp_replace(coalesce(r ->> 'dni', ''), '\D', '', 'g'), '');
      v_name := regexp_replace(trim(coalesce(r ->> 'name', '')), '\s+', ' ', 'g');
      v_date := coalesce(nullif(r ->> 'date', '')::date, current_date);
      v_total := nullif(r ->> 'total', '')::numeric;
      v_cost := nullif(r ->> 'cost', '')::numeric;
      v_qty := nullif(r ->> 'qty', '')::numeric;
      v_channel := lower(coalesce(r ->> 'channel', ''));
      if v_channel not in ('web', 'instagram', 'whatsapp', 'facebook', 'popup', 'store', 'wholesale', 'other') then v_channel := 'other'; end if;
      v_status := coalesce(nullif(r ->> 'status', ''), 'done');
      if v_status not in ('done', 'in_progress', 'to_ship', 'to_receive', 'waiting_payment', 'wanted', 'on_hold', 'cancelled') then v_status := 'done'; end if;
      v_audience := case when r ->> 'kind' = 'business' then 'business' else 'consumer' end;
      v_dept := upper(coalesce(r ->> 'dept', ''));
      if v_dept !~ '^[A-Z]{2}$' then v_dept := null; end if;
      if coalesce(trim(r ->> 'items'), '') = '' and v_total is null then n_skip := n_skip + 1; continue; end if;

      -- Same sale = same reference, or same buyer + day + product + price (+ its position among identical lines,
      -- so two identical towels bought the same day stay two sales). Re-uploading the file updates it.
      v_key := coalesce('ref:' || nullif(lower(trim(r ->> 'ref')), ''),
        'h:' || md5(concat_ws('|', coalesce(v_phone, v_email, v_ig, lower(v_name)), v_date, lower(coalesce(r ->> 'items', '')), v_total, coalesce(r ->> 'nth', '1'))));
      select id into v_pid from public.purchases where dedupe_key = v_key;
      if v_pid is not null then
        update public.purchases set status = v_status, cost = coalesce(v_cost, cost), total = coalesce(v_total, total), origin = coalesce(nullif(r ->> 'origin', ''), origin),
          payment_method = coalesce(nullif(r ->> 'payment', ''), payment_method), updated_at = now()
        where id = v_pid and (status is distinct from v_status or (v_cost is not null and cost is distinct from v_cost) or (v_total is not null and total is distinct from v_total)
          or (nullif(r ->> 'origin', '') is not null and origin is distinct from r ->> 'origin'));
        if found then n_upd := n_upd + 1; else n_dupe := n_dupe + 1; end if;
        continue;
      end if;

      -- Who bought it: phone, email, Instagram, DNI, then the same name.
      v_id := null;
      if v_phone is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null
          and (right(regexp_replace(coalesce(c.mobile, ''), '\D', '', 'g'), 9) = right(v_phone, 9)
            or right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 9) = right(v_phone, 9))
          order by c.created_at limit 1;
      end if;
      if v_id is null and v_email is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null and (c.email = v_email or c.email_personal = v_email) order by c.created_at limit 1;
      end if;
      if v_id is null and v_ig is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null and lower(c.custom ->> 'instagram') = v_ig order by c.created_at limit 1;
      end if;
      if v_id is null and v_dni is not null then
        select c.id into v_id from public.contacts c where c.deleted_at is null and c.custom ->> 'dni' = v_dni order by c.created_at limit 1;
      end if;
      if v_id is null and v_name <> '' then
        select c.id into v_id from public.contacts c where c.deleted_at is null and public.fold(c.full_name) = public.fold(v_name)
          and (v_phone is null or c.mobile is null and c.phone is null) order by c.created_at limit 1;
      end if;

      v_custom := jsonb_strip_nulls(jsonb_build_object('instagram', v_ig, 'dni', v_dni, 'gender', nullif(r ->> 'gender', ''),
        'age', nullif(r ->> 'age', ''), 'address', nullif(r ->> 'address', ''), 'district', nullif(r ->> 'city', '')));

      if v_id is null then
        if v_name = '' and v_phone is null and v_email is null and v_ig is null then
          n_skip := n_skip + 1;
          v_errors := v_errors || jsonb_build_object('row', n_rows, 'error', 'sin nombre, celular, correo ni Instagram');
          continue;
        end if;
        v_first := initcap(split_part(v_name, ' ', 1));
        v_last := initcap(nullif(substr(v_name, length(split_part(v_name, ' ', 1)) + 2), ''));
        if v_first = '' then v_first := coalesce('@' || v_ig, split_part(v_email, '@', 1), '+' || v_phone); end if;
        insert into public.contacts (first_name, last_name, email, mobile, city, province, audience, status, channel, lead_source, source_detail, tags, owner_id, custom, language, company_name)
        values (v_first, coalesce(v_last, ''), v_email, case when v_phone is null then null when length(v_phone) = 9 then '+51 ' || v_phone else '+' || v_phone end,
          nullif(initcap(trim(coalesce(r ->> 'city', ''))), ''), v_dept, v_audience,
          case when v_status = 'done' then 'client' else 'prospect' end, case when v_audience = 'business' then 'corporate' else 'consumer' end,
          coalesce(nullif(r ->> 'origin', ''), v_channel), left('Venta importada: ' || coalesce(p_file, ''), 200), array['ventas'], v_owner, v_custom, 'it',
          case when v_audience = 'business' then v_name end)
        returning id into v_id;
        n_new := n_new + 1;
      else
        n_matched := n_matched + 1;
        update public.contacts c set
          status = case when v_status = 'done' and c.status in ('prospect', 'lead', 'former_client') then 'client' else c.status end,
          email = coalesce(c.email, v_email),
          mobile = coalesce(c.mobile, case when v_phone is null then null when length(v_phone) = 9 then '+51 ' || v_phone else '+' || v_phone end),
          city = coalesce(c.city, nullif(initcap(trim(coalesce(r ->> 'city', ''))), '')),
          province = coalesce(c.province, v_dept),
          custom = v_custom || coalesce(c.custom, '{}')
        where c.id = v_id;
      end if;

      v_seller := null;
      if coalesce(trim(r ->> 'seller'), '') <> '' then
        select pr.id into v_seller from public.profiles pr
        where public.fold(pr.full_name) = public.fold(r ->> 'seller') or split_part(public.fold(pr.full_name), ' ', 1) = split_part(public.fold(r ->> 'seller'), ' ', 1)
        order by pr.created_at limit 1;
      end if;

      insert into public.purchases (contact_id, purchased_on, channel, items, total, reference, dedupe_key, sold_by, source, run_id, created_by,
        status, origin, cost, quantity, product, design, payment_method, promo_code, delivery)
      values (v_id, v_date, v_channel, left(coalesce(nullif(trim(r ->> 'items'), ''), 'Venta'), 500), v_total, left(nullif(trim(r ->> 'ref'), ''), 120), v_key,
              v_seller, p_source, v_run, p_by,
              v_status, left(nullif(r ->> 'origin', ''), 60), v_cost, v_qty, left(nullif(r ->> 'product', ''), 200), left(nullif(r ->> 'design', ''), 200),
              left(nullif(r ->> 'payment', ''), 60), left(nullif(r ->> 'promo', ''), 60), left(nullif(r ->> 'delivery', ''), 300));
      n_saved := n_saved + 1;

      -- Web store orders take the units out of stock (product matched by SKU or exact name).
      if p_source = 'webhook' and v_status = 'done' then
        update public.products set stock = greatest(stock - coalesce(v_qty, 1)::int, 0)
        where stock is not null and (sku = nullif(r ->> 'sku', '') or public.fold(name) = public.fold(coalesce(r ->> 'product', '')));
      end if;
    exception when others then
      n_skip := n_skip + 1;
      v_errors := v_errors || jsonb_build_object('row', n_rows, 'error', left(sqlerrm, 200));
    end;
  end loop;

  update public.sales_import_runs set stats = jsonb_build_object('rows', n_rows, 'saved', n_saved, 'duplicates', n_dupe, 'updated', n_upd, 'new_contacts', n_new,
    'matched', n_matched, 'skipped', n_skip, 'errors', (select coalesce(jsonb_agg(e), '[]') from (select e from jsonb_array_elements(v_errors) e limit 20) x))
  where id = v_run;
  return (select stats || jsonb_build_object('run_id', id) from public.sales_import_runs where id = v_run);
end $$;
revoke all on function public._import_sales(uuid, text, text, jsonb) from public, anon, authenticated;

-- Monthly profit (utilidad): sales marked done, price minus cost. One row per month.
create or replace view public.monthly_profit with (security_invoker = true) as
select date_trunc('month', purchased_on)::date as month,
  count(*) as sales,
  coalesce(sum(total), 0) as revenue,
  coalesce(sum(cost), 0) as cost,
  coalesce(sum(total), 0) - coalesce(sum(cost), 0) as profit,
  count(*) filter (where cost is null) as without_cost
from public.purchases where status = 'done'
group by 1;
grant select on public.monthly_profit to authenticated;
