-- Tudela, 18 Dec: ferias and companies are not customer contacts; duplicates are combined into one record;
-- sales outside Peru keep their country. Purchases can now belong to a person, a company or a feria.

alter table public.purchases alter column contact_id drop not null;
alter table public.purchases add column if not exists company_id uuid references public.companies (id) on delete set null;
create index if not exists purchases_company on public.purchases (company_id);
create index if not exists purchases_show on public.purchases (trade_show_id);

-- Country from a free-text place ("TX, USA", "Berlin", "Madrid"). Null = Peru or unknown.
create or replace function public.country_of(p text) returns text
language sql immutable set search_path = public, extensions as $$
  select case
    when f ~ '\m(usa|eeuu|ee\.uu|estados unidos|united states|tx|texas|virginia|california|florida|miami|new york|nueva york)\M' then 'US'
    when f ~ '\m(berlin|alemania|germany|munich|hamburgo)\M' then 'DE'
    when f ~ '\m(madrid|barcelona|espana|spain)\M' then 'ES'
    when f ~ '\m(cuba|habana)\M' then 'CU'
    when f ~ '\m(ecuador|quito|guayaquil|montanita)\M' then 'EC'
    when f ~ '\m(chile|santiago de chile)\M' then 'CL'
    when f ~ '\m(colombia|bogota|medellin)\M' then 'CO'
    when f ~ '\m(mexico|cdmx)\M' then 'MX'
    when f ~ '\m(costa rica|puerto viejo)\M' and f !~ '\mperu\M' then 'CR'
    when f ~ '\m(brasil|brazil)\M' then 'BR'
    when f ~ '\m(argentina|buenos aires)\M' then 'AR'
    when f ~ '\m(inglaterra|england|london|londres|uk|reino unido)\M' then 'GB'
    when f ~ '\m(francia|france|paris)\M' then 'FR'
    when f ~ '\m(italia|italy|roma)\M' then 'IT'
    when f ~ '\m(australia|sydney)\M' then 'AU'
    when f ~ '\m(canada|toronto)\M' then 'CA'
    end
  from (select public.fold(coalesce(p, '')) as f) x
$$;

-- What a buyer name is: a feria ('show'), a company or a person.
-- Feria: the name says feria/bazar/expo/festival, or it was sold "at the feria" with no person's details.
-- Company: marked as business in the file, a shop or hotel name, or the start of a company already in the CRM.
create or replace function public.buyer_kind(p_name text, p_kind text, p_delivery text, p_has_person boolean) returns text
language plpgsql stable set search_path = public, extensions as $$
declare f text := public.fold(coalesce(p_name, ''));
begin
  if f ~ '\m(feria|bazar|expo|festival|mercadillo|market)\M' then return 'show'; end if;
  if coalesce(p_delivery, '') ilike 'feria%' and not coalesce(p_has_person, false) then return 'show'; end if;
  if p_kind = 'business' or f ~ '\m(tienda|store|shop|s\.?a\.?c|e\.?i\.?r\.?l|hotel|hostal|surf ?camp|restaurante?)\M' then return 'company'; end if;
  if public.match_company(p_name) is not null then return 'company'; end if;
  return 'person';
end $$;

-- An existing customer company whose name starts the buyer name ("La Nave" for "La Nave Sunset"), or the other way round.
create or replace function public.match_company(p_name text) returns uuid
language sql stable set search_path = public, extensions as $$
  select c.id from public.companies c
  where c.deleted_at is null and c.account_type <> 'supplier' and length(c.name_key) >= 3
    and (public.fold(p_name) = c.name_key or public.fold(p_name) like c.name_key || ' %'
      or c.name_key like public.fold(trim(split_part(p_name, ' - ', 1))) || '%' and length(trim(split_part(p_name, ' - ', 1))) >= 3 and p_name like '% - %')
  order by length(c.name_key) limit 1
$$;

create or replace function public.find_or_add_company(p_name text, p_city text, p_dept text, p_owner uuid, p_extra jsonb) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid; n text := trim(split_part(p_name, ' - ', 1));
begin
  v := public.match_company(p_name);
  if v is null then
    if n = upper(n) and length(n) > 4 then n := initcap(n); end if;
    insert into public.companies (name, account_type, channel, city, province, country, owner_id, custom)
    values (n, 'customer',
      case when public.fold(n) ~ '\m(tienda|store|shop)\M' then 'specialty_retail' when public.fold(n) ~ '\m(hotel|hostal)\M' then 'hotel' else 'brand' end,
      p_city, p_dept, 'PE', p_owner, coalesce(p_extra, '{}') || jsonb_build_object('source', 'ventas'))
    returning id into v;
  else
    update public.companies set custom = coalesce(p_extra, '{}') || custom, account_type = case when account_type = 'prospect' then 'customer' else account_type end where id = v;
  end if;
  return v;
end $$;

create or replace function public.find_or_add_show(p_name text, p_date date, p_city text, p_dept text, p_owner uuid) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare v uuid;
begin
  select s.id into v from public.trade_shows s
  where s.deleted_at is null and public.fold(s.name) = public.fold(p_name) and abs(s.starts_on - p_date) <= 60 order by s.starts_on limit 1;
  if v is null then
    insert into public.trade_shows (name, kind, city, state, starts_on, owner_id)
    values (case when p_name = upper(p_name) then initcap(p_name) else p_name end, 'regional', p_city, coalesce(p_dept, 'LI'), p_date, p_owner)
    returning id into v;
  else
    update public.trade_shows set starts_on = least(starts_on, p_date),
      ends_on = case when greatest(coalesce(ends_on, starts_on), p_date) = least(starts_on, p_date) then ends_on else greatest(coalesce(ends_on, starts_on), p_date) end
    where id = v;
  end if;
  return v;
end $$;

-- Combine two records of the same person: the older one stays, every empty field is filled from the other,
-- tags and extra details are joined, and everything linked to the other (purchases, activities, tasks, deals...) moves over.
create or replace function public._merge_contacts(p_a uuid, p_b uuid) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare k public.contacts; d public.contacts; t text;
begin
  select * into k from public.contacts where id = p_a and deleted_at is null;
  select * into d from public.contacts where id = p_b and deleted_at is null;
  if k.id is null or d.id is null or k.id = d.id then return coalesce(k.id, d.id); end if;
  if d.created_at < k.created_at then select * into k from public.contacts where id = p_b; select * into d from public.contacts where id = p_a; end if;

  update public.contacts set
    first_name = case when coalesce(trim(first_name), '') = '' then d.first_name else first_name end,
    last_name = case when length(coalesce(trim(last_name), '')) < length(coalesce(trim(d.last_name), '')) and public.fold(d.last_name) like public.fold(last_name) || '%' then d.last_name
                     when coalesce(trim(last_name), '') = '' then d.last_name else last_name end,
    email = coalesce(email, d.email), email_personal = coalesce(email_personal, d.email_personal),
    phone = coalesce(phone, d.phone), mobile = coalesce(mobile, d.mobile), linkedin_url = coalesce(linkedin_url, d.linkedin_url),
    job_title = coalesce(job_title, d.job_title), company_id = coalesce(company_id, d.company_id), company_name = coalesce(company_name, d.company_name),
    city = coalesce(city, d.city), province = coalesce(province, d.province), relationship = coalesce(relationship, d.relationship),
    buying_role = coalesce(buying_role, d.buying_role), channel = coalesce(channel, d.channel), lead_source = coalesce(lead_source, d.lead_source),
    next_step = coalesce(next_step, d.next_step), next_step_at = coalesce(next_step_at, d.next_step_at), birthday = coalesce(birthday, d.birthday),
    trade_show_id = coalesce(trade_show_id, d.trade_show_id),
    last_contacted_at = greatest(last_contacted_at, d.last_contacted_at),
    status = case when 'client' in (status, d.status) then 'client' else status end,
    tags = (select array_agg(distinct x) from unnest(tags || d.tags) x),
    custom = coalesce(d.custom, '{}') || coalesce(custom, '{}'),
    updated_at = now()
  where id = k.id;

  foreach t in array array['contact_known_by', 'contact_employments', 'activities', 'tasks', 'ownership_conflicts', 'job_change_alerts', 'deals',
    'show_attendees', 'campaign_recipients', 'sequence_enrollments', 'inbound_leads', 'orders', 'bookings', 'sample_requests', 'collaborations',
    'purchases', 'service_projects', 'event_contacts'] loop
    begin
      execute format('update public.%I set contact_id = $1 where contact_id = $2', t) using k.id, d.id;
    exception when unique_violation then
      execute format('delete from public.%I where contact_id = $1', t) using d.id;
    end;
  end loop;

  update public.contacts set deleted_at = now(), custom = custom || jsonb_build_object('merged_into', k.id) where id = d.id;
  return k.id;
end $$;
revoke all on function public._merge_contacts(uuid, uuid) from public, anon, authenticated;

create or replace function public.merge_contacts(p_a uuid, p_b uuid) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'Solo un administrador puede combinar contactos'; end if;
  return public._merge_contacts(p_a, p_b);
end $$;
revoke all on function public.merge_contacts(uuid, uuid) from public, anon;
grant execute on function public.merge_contacts(uuid, uuid) to authenticated;


create or replace function public._import_sales(p_by uuid, p_source text, p_file text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r jsonb;
  v_run uuid;
  v_owner uuid := p_by;
  v_id uuid; v_pid uuid;
  v_phone text; v_email text; v_ig text; v_name text; v_first text; v_last text; v_dni text;
  v_date date; v_total numeric; v_cost numeric; v_qty numeric; v_channel text; v_key text; v_seller uuid; v_dept text;
  v_status text; v_audience text; v_custom jsonb; v_kind text; v_show uuid; v_comp uuid; v_country text;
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

      -- Feria, company or person? A feria or a company is not a customer contact (Franco, 18 Dec).
      v_kind := public.buyer_kind(v_name, r ->> 'kind', r ->> 'delivery', coalesce(v_phone, v_email, v_dni, nullif(r ->> 'gender', '')) is not null);
      v_show := null; v_comp := null;
      if v_kind = 'show' then
        v_show := public.find_or_add_show(v_name, v_date, nullif(initcap(trim(coalesce(r ->> 'city', ''))), ''), v_dept, v_owner);
      elsif v_kind = 'company' then
        v_comp := public.find_or_add_company(v_name, nullif(initcap(trim(coalesce(r ->> 'city', ''))), ''), v_dept, v_owner,
          jsonb_strip_nulls(jsonb_build_object('phone', v_phone, 'email', v_email, 'ruc', case when length(v_dni) = 11 then v_dni end)));
      elsif coalesce(r ->> 'delivery', '') ilike 'feria%' then
        -- A person who bought at a feria: the sale counts for that feria too.
        select s.id into v_show from public.trade_shows s where s.deleted_at is null and v_date between s.starts_on and coalesce(s.ends_on, s.starts_on) + 1 order by s.starts_on desc limit 1;
      end if;

      -- Who bought it: phone, email, Instagram, DNI, then the same name.
      v_id := null;
      if v_kind = 'person' then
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

      v_country := case when v_dept is null then public.country_of(concat_ws(' ', r ->> 'city', r ->> 'address')) end;
      v_custom := jsonb_strip_nulls(jsonb_build_object('instagram', v_ig, 'dni', v_dni, 'gender', nullif(r ->> 'gender', ''),
        'age', nullif(r ->> 'age', ''), 'address', nullif(r ->> 'address', ''), 'district', nullif(r ->> 'city', ''), 'country', v_country));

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
      end if; -- person

      v_seller := null;
      if coalesce(trim(r ->> 'seller'), '') <> '' then
        select pr.id into v_seller from public.profiles pr
        where public.fold(pr.full_name) = public.fold(r ->> 'seller') or split_part(public.fold(pr.full_name), ' ', 1) = split_part(public.fold(r ->> 'seller'), ' ', 1)
        order by pr.created_at limit 1;
      end if;

      insert into public.purchases (contact_id, company_id, trade_show_id, purchased_on, channel, items, total, reference, dedupe_key, sold_by, source, run_id, created_by,
        status, origin, cost, quantity, product, design, payment_method, promo_code, delivery)
      values (v_id, v_comp, v_show, v_date, v_channel, left(coalesce(nullif(trim(r ->> 'items'), ''), 'Venta'), 500), v_total, left(nullif(trim(r ->> 'ref'), ''), 120), v_key,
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

-- One-time cleanup of buyers loaded before this change: ferias and companies stop being "consumers",
-- their sales move to the feria or the company, people at a feria get the sale linked to it,
-- the country is stored for sales outside Peru, and obvious duplicates are combined.
do $$
declare
  c record; p record; v_name text; v_hp boolean; v_deliv text; v_kind text; v_show uuid; v_comp uuid; seg text[];
  m record; n_loop int := 0;
begin
  for c in
    select ct.* from public.contacts ct
    where ct.deleted_at is null and exists (select 1 from public.purchases pu where pu.contact_id = ct.id)
    order by (ct.audience = 'business') desc, length(coalesce(ct.first_name, '') || coalesce(ct.last_name, ''))
  loop
    v_name := trim(concat_ws(' ', c.first_name, c.last_name));
    v_hp := coalesce(c.phone, c.mobile, c.email, c.custom ->> 'dni', nullif(c.custom ->> 'gender', '')) is not null;
    v_deliv := case when not exists (select 1 from public.purchases pu where pu.contact_id = c.id and coalesce(pu.delivery, '') not ilike 'feria%') then 'Feria' else '' end;
    v_kind := public.buyer_kind(v_name, case when c.audience = 'business' then 'business' end, v_deliv, v_hp);

    if v_kind = 'show' then
      for p in select * from public.purchases where contact_id = c.id loop
        v_show := public.find_or_add_show(v_name, p.purchased_on, c.city, c.province, c.owner_id);
        update public.purchases set trade_show_id = v_show, contact_id = null where id = p.id;
      end loop;
      update public.contacts set deleted_at = now(), custom = custom || jsonb_build_object('moved_to', 'feria') where id = c.id;

    elsif v_kind = 'company' then
      v_comp := public.find_or_add_company(v_name, c.city, c.province, c.owner_id,
        jsonb_strip_nulls(jsonb_build_object('phone', coalesce(c.mobile, c.phone), 'email', c.email)));
      update public.purchases set company_id = v_comp, contact_id = null where contact_id = c.id;
      seg := string_to_array(v_name, ' - ');
      if array_length(seg, 1) >= 3 and length(trim(seg[3])) > 2 then
        -- "Brand - Store - Person": keep the person as a contact of the company
        update public.contacts set first_name = split_part(trim(seg[3]), ' ', 1),
          last_name = trim(substr(trim(seg[3]), length(split_part(trim(seg[3]), ' ', 1)) + 1)),
          company_id = v_comp, audience = 'business' where id = c.id;
      else
        update public.contacts set deleted_at = now(), custom = custom || jsonb_build_object('moved_to', 'empresa') where id = c.id;
      end if;

    end if;
  end loop;

  -- People who bought at a feria: the sale also counts for that feria.
  update public.purchases pu set trade_show_id = (
      select s.id from public.trade_shows s where s.deleted_at is null
        and pu.purchased_on between s.starts_on and coalesce(s.ends_on, s.starts_on) + 1 order by s.starts_on desc limit 1)
  where pu.contact_id is not null and pu.trade_show_id is null and coalesce(pu.delivery, '') ilike 'feria%';

  update public.contacts set custom = custom || jsonb_build_object('country', public.country_of(concat_ws(' ', city, custom ->> 'address')))
  where deleted_at is null and province is null and public.country_of(concat_ws(' ', city, custom ->> 'address')) is not null;

  -- Same DNI, phone (last 9 digits), email or exact name: combine into one record.
  loop
    select a.id ka, b.id kb into m from public.contacts a join public.contacts b on a.id < b.id
    where a.deleted_at is null and b.deleted_at is null and (
         (nullif(a.custom ->> 'dni', '') = b.custom ->> 'dni')
      or (length(regexp_replace(coalesce(a.mobile, a.phone, ''), '\D', '', 'g')) >= 9
          and right(regexp_replace(coalesce(a.mobile, a.phone, ''), '\D', '', 'g'), 9) = right(regexp_replace(coalesce(b.mobile, b.phone, ''), '\D', '', 'g'), 9)
          and split_part(public.fold(a.first_name), ' ', 1) = split_part(public.fold(b.first_name), ' ', 1))
      or lower(a.email) = lower(b.email)
      or (public.fold(concat_ws(' ', a.first_name, a.last_name)) = public.fold(concat_ws(' ', b.first_name, b.last_name))
          and length(concat_ws(' ', a.first_name, a.last_name)) > 5))
    limit 1;
    n_loop := n_loop + 1;
    exit when m.ka is null or n_loop > 1000;
    perform public._merge_contacts(m.ka, m.kb);
  end loop;
end $$;
