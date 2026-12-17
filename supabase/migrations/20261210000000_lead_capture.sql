-- Lead capture (joe, 9 Dec 2026): people who sign up on the e-commerce store or fill a
-- form on the website land in the CRM by themselves, with where they came from.
--
-- The store / website posts to /api/leads/<source>?key=<secret>. The web route calls
-- capture_lead() below with the anon key; the function checks the secret itself, so
-- no server key is needed in hosting. Store shoppers become consumer contacts (the
-- e-commerce side, apart from the reps); a sign-up with a company name is a trade
-- lead for the rep who covers that state, with a follow-up task for today.

create table if not exists public.lead_capture_settings (
  id int primary key default 1 check (id = 1),
  key text not null default encode(extensions.gen_random_bytes(18), 'hex'),
  -- Who owns consumer sign-ups and trade leads in states no rep covers. Null = first admin.
  default_owner uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
alter table public.lead_capture_settings enable row level security;
drop policy if exists lead_capture_settings_admin on public.lead_capture_settings;
create policy lead_capture_settings_admin on public.lead_capture_settings for select to authenticated using (public.my_role() = 'admin');
insert into public.lead_capture_settings (id) values (1) on conflict (id) do nothing;

-- Everything received, kept for 90 days of troubleshooting ("did the store send it?").
create table if not exists public.inbound_leads (
  id uuid primary key default gen_random_uuid(),
  received_at timestamptz not null default now(),
  source text not null,
  contact_id uuid references public.contacts (id) on delete set null,
  created boolean,
  error text,
  payload jsonb not null default '{}'
);
create index if not exists inbound_leads_received on public.inbound_leads (received_at desc);
alter table public.inbound_leads enable row level security;
drop policy if exists inbound_leads_read on public.inbound_leads;
create policy inbound_leads_read on public.inbound_leads for select to authenticated using (public.is_manager());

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
  if v_first = '' and v_last = '' then v_first := initcap(split_part(coalesce(v_email, 'New lead'), '@', 1)); end if;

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
  v_label := case v_source when 'ecommerce' then 'Online store' when 'website' then 'Website form' when 'referral' then 'Referral' else 'Reached out' end;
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
      jsonb_strip_nulls(jsonb_build_object('address', p -> 'address', 'zip', p ->> 'zip', 'country', nullif(upper(coalesce(p ->> 'country', '')), 'US'),
        'marketing_consent', v_consent, 'first_touch', v_touch, 'last_touch', v_touch)),
      case when lower(coalesce(p ->> 'language', '')) like 'it%' then 'it' else 'en' end)
    returning id into v_id;
    v_created := true;
  end if;

  -- A note on the timeline with what they wrote; trade leads also get a follow-up for today.
  insert into public.activities (type, occurred_at, subject, body, contact_id, owner_id)
  values ('note', now(), left(v_label || ': ' || case when v_created then 'new sign-up' else 'came back' end, 200),
    left(concat_ws(E'\n', v_label || ': ' || case when v_created then 'new sign-up' else 'came back' end || coalesce(' (' || nullif(p ->> 'detail', '') || ')', ''),
      nullif(p ->> 'message', ''), case when nullif(p ->> 'referred_by', '') is not null then 'Referred by: ' || (p ->> 'referred_by') end), 4000), v_id, v_owner);
  if v_audience = 'business' then
    insert into public.tasks (title, due_at, priority, status, kind, assignee_id, contact_id)
    values (left('New ' || lower(v_label) || ' lead: reply within a day', 200), now(), 'high', 'open', 'follow_up', v_owner, v_id);
  end if;

  insert into public.inbound_leads (source, contact_id, created, payload) values (v_source, v_id, v_created, p);
  delete from public.inbound_leads where received_at < now() - interval '90 days';
  return jsonb_build_object('ok', true, 'contact_id', v_id, 'created', v_created, 'audience', v_audience);
end $$;

revoke all on function public.capture_lead(text, jsonb) from public;
grant execute on function public.capture_lead(text, jsonb) to anon, authenticated;

-- The admin's setup panel: the secret and the last sign-ups.
create or replace function public.lead_capture_info() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if public.my_role() is distinct from 'admin' then return null; end if;
  return (select jsonb_build_object('key', key, 'default_owner', default_owner) from public.lead_capture_settings where id = 1);
end $$;
revoke all on function public.lead_capture_info() from public, anon;
grant execute on function public.lead_capture_info() to authenticated;

create or replace function public.rotate_lead_capture_key() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare k text := encode(gen_random_bytes(18), 'hex');
begin
  if public.my_role() is distinct from 'admin' then raise exception 'admins only'; end if;
  update public.lead_capture_settings set key = k, updated_at = now() where id = 1;
  return k;
end $$;
revoke all on function public.rotate_lead_capture_key() from public, anon;
grant execute on function public.rotate_lead_capture_key() to authenticated;
