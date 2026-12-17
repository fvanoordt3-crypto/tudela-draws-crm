-- Tudela Draws, round 3:
-- * service_projects: murals, brand collabs and art licensing, on their own pipeline
--   (Brief -> Propuesta -> Adelanto -> Producción -> Entregado, or Perdido).
-- * collaborations: the brands Bruno has worked with or wants to pitch.
-- * whatsapp_inbound(): incoming WhatsApp Business messages create or find the contact
--   and log the message on its timeline (see docs/whatsapp-business.md).
-- * Loyalty: activity type 'message' is reused for reactivation and birthday WhatsApps.
-- Safe to run more than once.

create table if not exists public.service_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0 and length(name) <= 200),
  kind text not null default 'mural' check (kind in ('mural', 'brand_collab', 'licensing', 'custom_art', 'corporate_gift', 'other')),
  stage text not null default 'brief' check (stage in ('brief', 'proposal', 'deposit', 'production', 'delivered', 'lost')),
  value numeric(12, 2) check (value is null or value >= 0),
  deposit numeric(12, 2) check (deposit is null or deposit >= 0),
  due_date date,
  location text check (location is null or length(location) <= 200),
  company_id uuid references public.companies(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  notes text check (notes is null or length(notes) <= 4000),
  owner_id uuid not null default auth.uid() references public.profiles(id),
  stage_changed_at timestamptz not null default now(),
  deleted_at timestamptz,
  created_by uuid references public.profiles(id),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists service_projects_stage on public.service_projects (stage) where deleted_at is null;
create index if not exists service_projects_company on public.service_projects (company_id);
create index if not exists service_projects_contact on public.service_projects (contact_id);
drop trigger if exists service_projects_stamp on public.service_projects;
create trigger service_projects_stamp before insert or update on public.service_projects for each row execute function public.stamp_row();
alter table public.service_projects enable row level security;
drop policy if exists service_projects_read on public.service_projects;
drop policy if exists service_projects_insert on public.service_projects;
drop policy if exists service_projects_update on public.service_projects;
create policy service_projects_read on public.service_projects for select to authenticated using (public.my_role() is not null);
create policy service_projects_insert on public.service_projects for insert to authenticated with check (public.my_role() in ('admin', 'manager', 'rep'));
create policy service_projects_update on public.service_projects for update to authenticated using (public.my_role() in ('admin', 'manager', 'rep'));

create table if not exists public.collaborations (
  id uuid primary key default gen_random_uuid(),
  brand text not null check (length(trim(brand)) > 0 and length(brand) <= 120),
  status text not null default 'prospect' check (status in ('done', 'active', 'talking', 'prospect', 'paused')),
  collection text check (collection is null or length(collection) <= 200),
  year int check (year is null or year between 2000 and 2100),
  products text check (products is null or length(products) <= 500),
  instagram text check (instagram is null or length(instagram) <= 120),
  link text check (link is null or length(link) <= 500),
  company_id uuid references public.companies(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  notes text check (notes is null or length(notes) <= 4000),
  deleted_at timestamptz,
  created_by uuid references public.profiles(id),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists collaborations_brand_collection on public.collaborations (lower(brand), coalesce(lower(collection), '')) where deleted_at is null;
drop trigger if exists collaborations_stamp on public.collaborations;
create trigger collaborations_stamp before insert or update on public.collaborations for each row execute function public.stamp_row();
alter table public.collaborations enable row level security;
drop policy if exists collaborations_read on public.collaborations;
drop policy if exists collaborations_insert on public.collaborations;
drop policy if exists collaborations_update on public.collaborations;
create policy collaborations_read on public.collaborations for select to authenticated using (public.my_role() is not null);
create policy collaborations_insert on public.collaborations for insert to authenticated with check (public.my_role() in ('admin', 'manager', 'rep'));
create policy collaborations_update on public.collaborations for update to authenticated using (public.my_role() in ('admin', 'manager', 'rep'));

insert into public.collaborations (brand, status, collection, year, products, instagram, notes) values
  ('Billabong', 'done', 'Chasing Moments', 2024, 'Colección cápsula con arte de Bruno', '@billabongperu', 'Lanzada en diciembre de 2024.'),
  ('Volcom', 'prospect', null, null, null, '@volcomperu', 'Marca a proponer. Confirmar contacto con Bruno.'),
  ('Mis Olas', 'prospect', null, null, null, null, 'Marca a proponer. Confirmar contacto con Bruno.')
on conflict do nothing;

-- WhatsApp Business: each incoming message finds the contact by phone (or creates a consumer
-- lead) and is logged as a "Mensaje" on its timeline. Called by /api/whatsapp with the
-- lead-capture key, so the web app needs no server key.
create or replace function public.whatsapp_inbound(p_key text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s public.lead_capture_settings;
  v_digits text := regexp_replace(coalesce(p ->> 'from', ''), '\D', '', 'g');
  v_name text := trim(coalesce(p ->> 'name', ''));
  v_text text := left(coalesce(p ->> 'text', ''), 4000);
  v_at timestamptz := coalesce(to_timestamp(nullif(p ->> 'timestamp', '')::double precision), now());
  v_owner uuid;
  v_id uuid;
  v_created boolean := false;
begin
  select * into s from public.lead_capture_settings where id = 1;
  if s.key is null or p_key is null or p_key <> s.key then
    return jsonb_build_object('ok', false, 'error', 'bad key');
  end if;
  if length(v_digits) < 8 then return jsonb_build_object('ok', false, 'error', 'no phone'); end if;

  -- Same person: last 9 digits of mobile or phone (Peruvian mobiles have 9 digits after +51).
  select c.id, c.owner_id into v_id, v_owner from public.contacts c
  where c.deleted_at is null
    and (right(regexp_replace(coalesce(c.mobile, ''), '\D', '', 'g'), 9) = right(v_digits, 9)
      or right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 9) = right(v_digits, 9))
  order by c.created_at limit 1;

  if v_id is null then
    v_owner := s.default_owner;
    if v_owner is null then
      select pr.id into v_owner from public.profiles pr where pr.active and pr.role = 'admin' order by pr.created_at limit 1;
    end if;
    insert into public.contacts (first_name, last_name, mobile, audience, status, lead_source, source_detail, tags, owner_id, language)
    values (coalesce(nullif(initcap(split_part(v_name, ' ', 1)), ''), 'WhatsApp'),
            coalesce(nullif(initcap(substr(v_name, length(split_part(v_name, ' ', 1)) + 2)), ''), '+' || v_digits),
            '+' || v_digits, 'consumer', 'lead', 'whatsapp', 'Escribió por WhatsApp', array['whatsapp'], v_owner, 'it')
    returning id into v_id;
    v_created := true;
  end if;

  insert into public.activities (type, occurred_at, subject, body, contact_id, owner_id)
  values ('message', v_at, left('WhatsApp recibido' || case when v_created then ' (contacto nuevo)' else '' end, 200),
          nullif(v_text, ''), v_id, v_owner);
  return jsonb_build_object('ok', true, 'contact_id', v_id, 'created', v_created);
end $$;
revoke all on function public.whatsapp_inbound(text, jsonb) from public;
grant execute on function public.whatsapp_inbound(text, jsonb) to anon, authenticated;

-- capture_lead in Spanish: timeline labels and the contact's language ("it" = Spanish in this app).
create or replace function public.capture_lead(p_key text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  s public.lead_capture_settings;
  v_source text := lower(coalesce(p ->> 'source', ''));
  v_email text := nullif(lower(trim(coalesce(p ->> 'email', ''))), '');
  v_phone text := nullif(trim(coalesce(p ->> 'phone', '')), '');
  v_first text := initcap(trim(coalesce(p ->> 'first_name', '')));
  v_last text := initcap(trim(coalesce(p ->> 'last_name', '')));
  v_company text := nullif(trim(coalesce(p ->> 'company', '')), '');
  v_state text := upper(trim(coalesce(p ->> 'state', '')));
  v_city text := nullif(initcap(trim(coalesce(p ->> 'city', ''))), '');
  v_audience text;
  v_owner uuid;
  v_id uuid;
  v_created boolean := false;
  v_tag text;
  v_label text;
  v_touch jsonb;
  v_consent boolean := (p ->> 'marketing_consent')::boolean;
begin
  select * into s from public.lead_capture_settings where id = 1;
  if s.key is null or p_key is null or p_key <> s.key then
    return jsonb_build_object('ok', false, 'error', 'bad key');
  end if;
  if v_source not in ('ecommerce', 'website', 'referral', 'inbound') then v_source := 'inbound'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_email := null; end if;
  if v_email is null and v_phone is null then
    insert into public.inbound_leads (source, created, error, payload) values (v_source, false, 'no email or phone', p);
    return jsonb_build_object('ok', false, 'error', 'no email or phone');
  end if;
  if v_state !~ '^[A-Z]{2}$' then v_state := null; end if;
  if v_first = '' and v_last = '' then v_first := initcap(split_part(coalesce(v_email, 'Nuevo contacto'), '@', 1)); end if;

  -- Store shoppers are consumers; anyone giving a company is a trade lead. The sender can say which.
  v_audience := coalesce(nullif(p ->> 'audience', ''), case when v_company is not null then 'business' when v_source = 'ecommerce' then 'consumer' else 'consumer' end);
  if v_audience not in ('business', 'consumer') then v_audience := 'consumer'; end if;

  -- Owner: the rep covering the state for trade leads; otherwise the lead-capture owner (an admin).
  if v_audience = 'business' and v_state is not null then
    select pr.id into v_owner from public.profiles pr
    where pr.active and pr.role = 'rep' and v_state = any (string_to_array(replace(upper(coalesce(pr.territory, '')), ' ', ''), ','))
    order by pr.created_at limit 1;
  end if;
  if v_owner is null then v_owner := s.default_owner; end if;
  if v_owner is null then
    select pr.id into v_owner from public.profiles pr where pr.active and pr.role = 'admin' order by pr.created_at limit 1;
  end if;

  v_tag := case v_source when 'ecommerce' then 'e-commerce' when 'website' then 'website' when 'referral' then 'referral' else 'inbound' end;
  v_label := case v_source when 'ecommerce' then 'Tienda online' when 'website' then 'Formulario web' when 'referral' then 'Recomendación' else 'Nos escribió' end;
  v_touch := jsonb_strip_nulls(jsonb_build_object(
    'source', v_source, 'at', now(), 'detail', p ->> 'detail', 'page', p ->> 'page',
    'utm_source', p ->> 'utm_source', 'utm_medium', p ->> 'utm_medium', 'utm_campaign', p ->> 'utm_campaign',
    'referred_by', p ->> 'referred_by'));

  -- Same person again (by email, then phone): fill the gaps, keep the first source.
  select c.id into v_id from public.contacts c where c.deleted_at is null and v_email is not null and (c.email = v_email or c.email_personal = v_email) limit 1;
  if v_id is null and v_phone is not null then
    select c.id into v_id from public.contacts c where c.deleted_at is null and (c.phone = v_phone or c.mobile = v_phone) limit 1;
  end if;

  if v_id is not null then
    update public.contacts c set
      phone = coalesce(c.phone, v_phone),
      email = coalesce(c.email, v_email),
      city = coalesce(c.city, v_city),
      province = coalesce(c.province, v_state),
      company_name = coalesce(c.company_name, v_company),
      tags = (select array_agg(distinct t) from unnest(c.tags || array[v_tag]) t),
      lead_source = coalesce(c.lead_source, v_source),
      custom = c.custom
        || jsonb_strip_nulls(jsonb_build_object('address', coalesce(c.custom -> 'address', p -> 'address'), 'marketing_consent', coalesce(v_consent, (c.custom ->> 'marketing_consent')::boolean)))
        || jsonb_build_object('last_touch', v_touch, 'first_touch', coalesce(c.custom -> 'first_touch', v_touch))
    where c.id = v_id;
  else
    insert into public.contacts (first_name, last_name, email, phone, city, province, company_name, audience, status, lead_source, source_detail,
      lawful_basis, tags, owner_id, custom, language)
    values (v_first, v_last, v_email, v_phone, v_city, v_state, v_company, v_audience, 'lead', v_source,
      left(concat_ws(' · ', v_label, nullif(p ->> 'detail', ''), nullif(p ->> 'referred_by', '')), 200),
      case when v_consent then 'consent' else 'legitimate_interest' end,
      array[v_tag], v_owner,
      jsonb_strip_nulls(jsonb_build_object('address', p -> 'address', 'zip', p ->> 'zip', 'country', nullif(upper(coalesce(p ->> 'country', '')), 'PE'),
        'marketing_consent', v_consent, 'first_touch', v_touch, 'last_touch', v_touch)),
      case when lower(coalesce(p ->> 'language', '')) like 'en%' then 'en' else 'it' end)
    returning id into v_id;
    v_created := true;
  end if;

  -- A note on the timeline with what they wrote; trade leads also get a follow-up for today.
  insert into public.activities (type, occurred_at, subject, body, contact_id, owner_id)
  values ('note', now(), left(v_label || ': ' || case when v_created then 'contacto nuevo' else 'volvió a escribir' end, 200),
    left(concat_ws(E'\n', v_label || ': ' || case when v_created then 'contacto nuevo' else 'volvió a escribir' end || coalesce(' (' || nullif(p ->> 'detail', '') || ')', ''),
      nullif(p ->> 'message', ''), case when nullif(p ->> 'referred_by', '') is not null then 'Recomendado por: ' || (p ->> 'referred_by') end), 4000), v_id, v_owner);
  if v_audience = 'business' then
    insert into public.tasks (title, due_at, priority, status, kind, assignee_id, contact_id)
    values (left(v_label || ': responder hoy', 200), now(), 'high', 'open', 'follow_up', v_owner, v_id);
  end if;

  insert into public.inbound_leads (source, contact_id, created, payload) values (v_source, v_id, v_created, p);
  delete from public.inbound_leads where received_at < now() - interval '90 days';
  return jsonb_build_object('ok', true, 'contact_id', v_id, 'created', v_created, 'audience', v_audience);
end $$;
