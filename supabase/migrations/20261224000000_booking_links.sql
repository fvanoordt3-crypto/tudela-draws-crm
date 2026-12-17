-- Personal booking links (joe, 14 Dec 2026): every rep has a public page /book/<name> where
-- clients pick a free time. Free times = the rep's working hours (default Mon-Fri 9-5 in their
-- time zone, editable in Settings) minus their Google/Outlook busy times and CRM bookings.
--
-- The public page has no sign-in and hosting has no server key, so it works through the
-- functions below with the anon key (same pattern as capture_lead). Anything sensitive
-- (the sealed calendar sign-in, writing a booking) needs a proof only the CRM server can make:
-- an HMAC of the rep's id with the hosting secret TOKEN_KEY. The database keeps only its hash
-- (server_check), written when the rep's settings are saved.

create table if not exists public.booking_pages (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'),
  enabled boolean not null default true,
  time_zone text not null default 'America/Lima',
  days int[] not null default '{1,2,3,4,5}', -- 0 = Sunday ... 6 = Saturday
  start_min int not null default 540 check (start_min between 0 and 1439), -- 9:00
  end_min int not null default 1020 check (end_min between 1 and 1440),    -- 17:00
  meeting_min int not null default 30 check (meeting_min between 10 and 240),
  buffer_min int not null default 0 check (buffer_min between 0 and 120),
  days_ahead int not null default 30 check (days_ahead between 1 and 90),
  notice_hours int not null default 4 check (notice_hours between 0 and 168),
  video boolean not null default true,
  intro text check (intro is null or length(intro) <= 500),
  server_check text,
  updated_at timestamptz not null default now(),
  constraint booking_pages_hours check (end_min > start_min)
);
-- The rep's own Teams/Zoom link (Settings → Video meetings), put in invites for bookings. Added 14 Dec.
alter table public.booking_pages add column if not exists meeting_url text check (meeting_url is null or (meeting_url ~ '^https://' and length(meeting_url) <= 1500));
alter table public.booking_pages enable row level security;
drop policy if exists booking_pages_read on public.booking_pages;
create policy booking_pages_read on public.booking_pages for select to authenticated using (user_id = auth.uid() or public.is_manager());
drop policy if exists booking_pages_insert on public.booking_pages;
create policy booking_pages_insert on public.booking_pages for insert to authenticated with check (user_id = auth.uid());
drop policy if exists booking_pages_update on public.booking_pages;
create policy booking_pages_update on public.booking_pages for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  name text not null,
  email text not null,
  company text,
  phone text,
  note text,
  contact_id uuid references public.contacts (id) on delete set null,
  task_id uuid references public.tasks (id) on delete set null,
  event_ref text,
  ip_hash text,
  status text not null default 'booked' check (status in ('booked', 'cancelled')),
  created_at timestamptz not null default now()
);
create index if not exists bookings_user_time on public.bookings (user_id, starts_at);
create index if not exists bookings_created on public.bookings (created_at desc);
alter table public.bookings enable row level security;
drop policy if exists bookings_read on public.bookings;
create policy bookings_read on public.bookings for select to authenticated using (user_id = auth.uid() or public.is_manager());
drop policy if exists bookings_update on public.bookings;
create policy bookings_update on public.bookings for update to authenticated using (user_id = auth.uid() or public.is_manager());

-- The public page: who the rep is, their hours, and their CRM busy times in the window.
create or replace function public.booking_page_info(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  b public.booking_pages;
  v_name text;
  v_from timestamptz := now() - interval '1 day';
  v_to timestamptz;
begin
  select * into b from public.booking_pages where slug = lower(p_slug) and enabled;
  if b.user_id is null then return null; end if;
  select full_name into v_name from public.profiles where id = b.user_id and active;
  if v_name is null then return null; end if;
  v_to := now() + make_interval(days => b.days_ahead + 1);
  return jsonb_build_object(
    'user_id', b.user_id, 'slug', b.slug, 'name', v_name, 'time_zone', b.time_zone, 'days', to_jsonb(b.days),
    'start_min', b.start_min, 'end_min', b.end_min, 'meeting_min', b.meeting_min, 'buffer_min', b.buffer_min,
    'days_ahead', b.days_ahead, 'notice_hours', b.notice_hours, 'video', b.video, 'intro', b.intro,
    'ready', b.server_check is not null,
    'busy', coalesce((
      select jsonb_agg(jsonb_build_array(s, e)) from (
        select k.starts_at as s, k.ends_at as e from public.bookings k
        where k.user_id = b.user_id and k.status = 'booked' and k.ends_at > v_from and k.starts_at < v_to
        union all
        -- planned calls and visits in the CRM (they may not be in the rep's calendar)
        select t.due_at, t.due_at + make_interval(mins => b.meeting_min) from public.tasks t
        where t.assignee_id = b.user_id and t.status = 'open' and t.kind in ('call', 'visit')
          and t.due_at > v_from and t.due_at < v_to
      ) x), '[]'::jsonb));
end $$;
revoke all on function public.booking_page_info(text) from public;
grant execute on function public.booking_page_info(text) to anon, authenticated;

create or replace function public.booking_proof_ok(p_user uuid, p_proof text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from public.booking_pages b where b.user_id = p_user and b.server_check is not null
    and p_proof is not null and b.server_check = encode(extensions.digest(p_proof, 'sha256'), 'hex'))
$$;
revoke all on function public.booking_proof_ok(uuid, text) from public, anon, authenticated;

-- The rep's sealed calendar sign-in (AES-GCM, only the server can open it), for busy times and the invite.
create or replace function public.booking_connection(p_user uuid, p_proof text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r public.calendar_connections;
begin
  if not public.booking_proof_ok(p_user, p_proof) then return null; end if;
  select * into r from public.calendar_connections where user_id = p_user and status = 'ok';
  if r.user_id is null then return null; end if;
  return jsonb_build_object('provider', r.provider, 'email', r.account_email, 'sealed', r.refresh_token_enc, 'scopes', r.scopes);
end $$;
revoke all on function public.booking_connection(uuid, text) from public;
grant execute on function public.booking_connection(uuid, text) to anon, authenticated;

-- Microsoft hands out a new refresh token on each use: keep the newest.
create or replace function public.booking_connection_save(p_user uuid, p_proof text, p_sealed text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.booking_proof_ok(p_user, p_proof) or p_sealed !~ '^v1\.' then return; end if;
  update public.calendar_connections set refresh_token_enc = p_sealed, updated_at = now() where user_id = p_user;
end $$;
revoke all on function public.booking_connection_save(uuid, text, text) from public;
grant execute on function public.booking_connection_save(uuid, text, text) to anon, authenticated;

-- A client books a time: checks, then the contact (matched, never duplicated), a task on the
-- rep's My day, a "Meeting scheduled" line on the contact, and the booking itself.
create or replace function public.booking_create(p_user uuid, p_proof text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  b public.booking_pages;
  v_start timestamptz;
  v_end timestamptz;
  v_name text := left(trim(coalesce(p ->> 'name', '')), 120);
  v_email text := lower(left(trim(coalesce(p ->> 'email', '')), 200));
  v_company text := nullif(left(trim(coalesce(p ->> 'company', '')), 160), '');
  v_phone text := nullif(left(trim(coalesce(p ->> 'phone', '')), 40), '');
  v_note text := nullif(left(trim(coalesce(p ->> 'note', '')), 1500), '');
  v_ip text := nullif(p ->> 'ip_hash', '');
  v_lang text := case when p ->> 'lang' = 'it' then 'it' else 'en' end;
  v_first text;
  v_last text;
  v_contact uuid;
  v_company_id uuid;
  v_created boolean := false;
  v_task uuid;
  v_id uuid;
  v_title text;
  v_rep_it boolean;
  v_shown_company text;
begin
  if not public.booking_proof_ok(p_user, p_proof) then return jsonb_build_object('ok', false, 'error', 'not_ready'); end if;
  select * into b from public.booking_pages where user_id = p_user and enabled;
  if b.user_id is null then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  begin
    v_start := (p ->> 'start')::timestamptz;
  exception when others then return jsonb_build_object('ok', false, 'error', 'time');
  end;
  v_end := v_start + make_interval(mins => b.meeting_min);
  if v_name = '' or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('ok', false, 'error', 'details'); end if;
  if v_start < now() + make_interval(hours => b.notice_hours) or v_start > now() + make_interval(days => b.days_ahead + 1) then
    return jsonb_build_object('ok', false, 'error', 'time');
  end if;

  -- Anti-spam: per visitor, per email and per rep.
  if v_ip is not null and (select count(*) from public.bookings where ip_hash = v_ip and created_at > now() - interval '1 hour') >= 3 then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;
  if (select count(*) from public.bookings where email = v_email and status = 'booked' and created_at > now() - interval '1 day') >= 3 then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;
  if (select count(*) from public.bookings where user_id = p_user and created_at > now() - interval '1 day') >= 20 then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;

  -- One booking per time: two people clicking the same slot, only the first gets it.
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  if exists (select 1 from public.bookings where user_id = p_user and status = 'booked'
      and starts_at < v_end + make_interval(mins => b.buffer_min) and ends_at > v_start - make_interval(mins => b.buffer_min)) then
    return jsonb_build_object('ok', false, 'error', 'taken');
  end if;

  -- The contact: same email (work or personal), then same phone; otherwise a new one for this rep.
  select c.id, c.company_id into v_contact, v_company_id from public.contacts c
  where c.deleted_at is null and (c.email = v_email or c.email_personal = v_email) limit 1;
  if v_contact is null and v_phone is not null then
    select c.id, c.company_id into v_contact, v_company_id from public.contacts c
    where c.deleted_at is null and (c.phone = v_phone or c.mobile = v_phone) limit 1;
  end if;
  if v_contact is not null then
    update public.contacts c set
      email = coalesce(c.email, case when c.email_personal = v_email then null else v_email end),
      phone = coalesce(c.phone, case when c.mobile = v_phone then null else v_phone end),
      company_name = coalesce(c.company_name, v_company)
    where c.id = v_contact;
  else
    -- Their company if the CRM already has it (same name, or same email domain); never a new company.
    if v_company is not null then
      select co.id into v_company_id from public.companies co where co.deleted_at is null and co.name_key = public.fold(v_company) limit 1;
    end if;
    if v_company_id is null and split_part(v_email, '@', 2) !~ '^(gmail|googlemail|yahoo|hotmail|outlook|live|icloud|me|aol|msn|libero|virgilio|alice|tiscali|proton|protonmail)\.' then
      select co.id into v_company_id from public.companies co where co.deleted_at is null and co.domain = split_part(v_email, '@', 2) limit 1;
    end if;
    v_first := split_part(v_name, ' ', 1);
    v_last := trim(substr(v_name, length(v_first) + 1));
    insert into public.contacts (first_name, last_name, email, phone, company_id, company_name, status, lead_source, source_detail, owner_id, tags, language)
    values (initcap(v_first), initcap(v_last), v_email, v_phone, v_company_id, v_company, 'lead', 'booking_link',
      'Booked a meeting with the booking link', p_user, array['booking-link'], v_lang)
    returning id into v_contact;
    v_created := true;
  end if;

  -- Written for the rep, in the rep's language; the company as the CRM spells it.
  select locale = 'it' into v_rep_it from public.profiles where id = p_user;
  select coalesce(c.company_name, v_company) into v_shown_company from public.contacts c where c.id = v_contact;
  v_title := left((case when v_rep_it then 'Incontro: ' else 'Meeting: ' end) || v_name || coalesce(' (' || v_shown_company || ')', ''), 200);
  insert into public.tasks (title, due_at, priority, status, kind, assignee_id, contact_id, company_id)
  values (v_title, v_start, 'high', 'open', 'follow_up', p_user, v_contact, v_company_id)
  returning id into v_task;
  insert into public.bookings (user_id, starts_at, ends_at, name, email, company, phone, note, contact_id, task_id, ip_hash)
  values (p_user, v_start, v_end, v_name, v_email, v_company, v_phone, v_note, v_contact, v_task, v_ip)
  returning id into v_id;
  -- On the contact's history right away, like a meeting the rep booked ("sch:" = scheduled entry).
  insert into public.activities (type, outcome, occurred_at, subject, body, contact_id, company_id, owner_id)
  values ('note', 'meeting_set', now(), 'sch:meeting:task-' || v_task,
    left(v_title || ' · ' || to_char(v_start at time zone b.time_zone, case when v_rep_it then 'DD/MM HH24:MI' else 'Dy Mon DD, HH12:MI AM' end) || ' · ' ||
      (case when v_rep_it then 'prenotato dal cliente con il tuo link' else 'booked by the client with your link' end) ||
      coalesce(E'\n' || v_note, ''), 500),
    v_contact, v_company_id, p_user);
  delete from public.bookings where created_at < now() - interval '400 days';
  return jsonb_build_object('ok', true, 'id', v_id, 'contact_id', v_contact, 'task_id', v_task, 'created', v_created, 'title', v_title,
    'end', v_end, 'meeting_min', b.meeting_min, 'video', b.video, 'meeting_url', case when b.video then b.meeting_url end);
end $$;
revoke all on function public.booking_create(uuid, text, jsonb) from public;
grant execute on function public.booking_create(uuid, text, jsonb) to anon, authenticated;

-- After the invite went into the rep's calendar: remember the event, so the calendar doesn't show it twice.
create or replace function public.booking_attach(p_user uuid, p_proof text, p_id uuid, p_event text, p_uid text) returns void
language plpgsql security definer set search_path = public as $$
declare k public.bookings;
begin
  if not public.booking_proof_ok(p_user, p_proof) then return; end if;
  select * into k from public.bookings where id = p_id and user_id = p_user;
  if k.id is null then return; end if;
  update public.bookings set event_ref = left(p_event, 300) where id = k.id;
  update public.tasks set external_event_id = left(p_event, 300) where id = k.task_id;
  if coalesce(p_uid, '') <> '' then
    update public.activities set subject = left('sch:meeting:' || p_uid, 200)
    where owner_id = p_user and subject = 'sch:meeting:task-' || k.task_id;
  end if;
end $$;
revoke all on function public.booking_attach(uuid, text, uuid, text, text) from public;
grant execute on function public.booking_attach(uuid, text, uuid, text, text) to anon, authenticated;
