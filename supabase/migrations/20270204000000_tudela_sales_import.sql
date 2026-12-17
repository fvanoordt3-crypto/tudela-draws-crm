-- Tudela Draws: sales from files and folders (like Maestri's folder sync, adapted to a B2C brand).
-- Sources: web store exports (Shopify / WooCommerce), the WhatsApp / Instagram sales log spreadsheet,
-- fair (pop-up) sales sheets, payment exports. Each sale is matched to a contact by phone (last 9 digits),
-- then email, then Instagram; unknown buyers become new consumer contacts. Who sold it is matched to a
-- team member by name. The same sale (same order number, or same buyer + date + items + total) is never
-- counted twice, so a file can be uploaded again or a folder re-read safely.
--   * In the app: Ventas > Subir archivo (import_sales, as the signed-in user).
--   * From a folder: scripts/folder-sync/ on a PC posts files to /api/sales-import with a sync key
--     (import_sales_key). Create the key in Ventas > Conectar una carpeta (admins).
-- Safe to run more than once.

create extension if not exists pgcrypto with schema extensions;

alter table public.purchases drop constraint if exists purchases_channel_check;
alter table public.purchases add constraint purchases_channel_check check (channel in ('web', 'instagram', 'whatsapp', 'facebook', 'popup', 'store', 'wholesale', 'other'));
alter table public.purchases add column if not exists reference text check (reference is null or length(reference) <= 120);
alter table public.purchases add column if not exists dedupe_key text;
alter table public.purchases add column if not exists sold_by uuid references public.profiles(id);
alter table public.purchases add column if not exists source text not null default 'manual' check (source in ('manual', 'file', 'folder', 'webhook'));
alter table public.purchases add column if not exists run_id uuid;
create unique index if not exists purchases_dedupe on public.purchases (dedupe_key) where dedupe_key is not null;

create table if not exists public.sales_import_runs (
  id uuid primary key default gen_random_uuid(),
  file_name text not null check (length(file_name) <= 300),
  source text not null default 'file' check (source in ('file', 'folder', 'webhook')),
  stats jsonb not null default '{}',
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index if not exists sales_import_runs_created on public.sales_import_runs (created_at desc);
alter table public.sales_import_runs enable row level security;
drop policy if exists sales_import_runs_read on public.sales_import_runs;
create policy sales_import_runs_read on public.sales_import_runs for select to authenticated using (public.my_role() is not null);

-- sync_keys already exists in Maestri's folder-sync migration; created here too for a fresh database.
create table if not exists public.sync_keys (key_hash text primary key, label text, created_at timestamptz not null default now());
alter table public.sync_keys enable row level security;
create or replace function public.sync_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select p_key is not null and length(p_key) >= 32
     and exists (select 1 from public.sync_keys where key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex'));
$$;
revoke all on function public.sync_key_ok(text) from public, anon, authenticated;

-- Admins: make a new key for a PC folder (shown once; only its hash is kept).
create or replace function public.create_sync_key(p_label text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare k text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not public.is_admin() then raise exception 'Solo administradores'; end if;
  insert into public.sync_keys (key_hash, label) values (encode(extensions.digest(k, 'sha256'), 'hex'), left(coalesce(nullif(trim(p_label), ''), 'Carpeta'), 80));
  return k;
end $$;
revoke all on function public.create_sync_key(text) from public, anon;
grant execute on function public.create_sync_key(text) to authenticated;

-- The work: rows = [{date, ref, name, phone, email, instagram, city, dept, items, total, channel, seller}]
-- (one row per sale; the app groups order lines before sending).
create or replace function public._import_sales(p_by uuid, p_source text, p_file text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r jsonb;
  v_run uuid;
  v_owner uuid := p_by;
  v_id uuid;
  v_phone text; v_email text; v_ig text; v_name text; v_first text; v_last text;
  v_date date; v_total numeric; v_channel text; v_key text; v_seller uuid; v_dept text;
  n_rows int := 0; n_saved int := 0; n_dupe int := 0; n_new int := 0; n_matched int := 0; n_skip int := 0;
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
      v_name := trim(coalesce(r ->> 'name', ''));
      v_date := coalesce(nullif(r ->> 'date', '')::date, current_date);
      v_total := nullif(r ->> 'total', '')::numeric;
      v_channel := lower(coalesce(r ->> 'channel', ''));
      if v_channel not in ('web', 'instagram', 'whatsapp', 'facebook', 'popup', 'store', 'wholesale', 'other') then v_channel := 'other'; end if;
      v_dept := upper(coalesce(r ->> 'dept', ''));
      if v_dept !~ '^[A-Z]{2}$' then v_dept := null; end if;
      if coalesce(trim(r ->> 'items'), '') = '' and v_total is null then n_skip := n_skip + 1; continue; end if;

      v_key := coalesce('ref:' || nullif(lower(trim(r ->> 'ref')), ''),
        'h:' || md5(concat_ws('|', coalesce(v_phone, v_email, v_ig, lower(v_name)), v_date, lower(coalesce(r ->> 'items', '')), v_total)));
      if exists (select 1 from public.purchases where dedupe_key = v_key) then n_dupe := n_dupe + 1; continue; end if;

      -- Who bought it.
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
      if v_id is null and v_phone is null and v_email is null and v_ig is null and v_name <> '' then
        select c.id into v_id from public.contacts c where c.deleted_at is null and c.audience = 'consumer' and lower(c.full_name) = lower(v_name) order by c.created_at limit 1;
      end if;

      if v_id is null then
        if v_name = '' and v_phone is null and v_email is null and v_ig is null then
          n_skip := n_skip + 1;
          v_errors := v_errors || jsonb_build_object('row', n_rows, 'error', 'sin nombre, celular, correo ni Instagram');
          continue;
        end if;
        v_first := initcap(split_part(v_name, ' ', 1));
        v_last := initcap(nullif(substr(v_name, length(split_part(v_name, ' ', 1)) + 2), ''));
        if v_first = '' then v_first := coalesce('@' || v_ig, split_part(v_email, '@', 1), '+' || v_phone); end if;
        insert into public.contacts (first_name, last_name, email, mobile, city, province, audience, status, channel, lead_source, source_detail, tags, owner_id, custom, language)
        values (v_first, coalesce(v_last, ''), v_email, case when v_phone is null then null when length(v_phone) = 9 then '+51 ' || v_phone else '+' || v_phone end,
          nullif(initcap(trim(coalesce(r ->> 'city', ''))), ''), v_dept, 'consumer', 'client', 'consumer', v_channel,
          left('Venta importada: ' || coalesce(p_file, ''), 200), array['ventas'], v_owner,
          case when v_ig is null then '{}'::jsonb else jsonb_build_object('instagram', v_ig) end, 'it')
        returning id into v_id;
        n_new := n_new + 1;
      else
        n_matched := n_matched + 1;
        update public.contacts set status = 'client' where id = v_id and status in ('prospect', 'lead', 'former_client');
      end if;

      -- Who sold it (Bruno, María Pía...): first or full name, accents ignored.
      v_seller := null;
      if coalesce(trim(r ->> 'seller'), '') <> '' then
        select pr.id into v_seller from public.profiles pr
        where public.fold(pr.full_name) = public.fold(r ->> 'seller') or split_part(public.fold(pr.full_name), ' ', 1) = split_part(public.fold(r ->> 'seller'), ' ', 1)
        order by pr.created_at limit 1;
      end if;

      insert into public.purchases (contact_id, purchased_on, channel, items, total, reference, dedupe_key, sold_by, source, run_id, created_by)
      values (v_id, v_date, v_channel, left(coalesce(nullif(trim(r ->> 'items'), ''), 'Venta'), 500), v_total, left(nullif(trim(r ->> 'ref'), ''), 120), v_key,
              v_seller, p_source, v_run, p_by);
      n_saved := n_saved + 1;
    exception when others then
      n_skip := n_skip + 1;
      v_errors := v_errors || jsonb_build_object('row', n_rows, 'error', left(sqlerrm, 200));
    end;
  end loop;

  update public.sales_import_runs set stats = jsonb_build_object('rows', n_rows, 'saved', n_saved, 'duplicates', n_dupe, 'new_contacts', n_new,
    'matched', n_matched, 'skipped', n_skip, 'errors', (select coalesce(jsonb_agg(e), '[]') from (select e from jsonb_array_elements(v_errors) e limit 20) x))
  where id = v_run;
  return (select stats || jsonb_build_object('run_id', id) from public.sales_import_runs where id = v_run);
end $$;
revoke all on function public._import_sales(uuid, text, text, jsonb) from public, anon, authenticated;

-- Signed-in team member (Ventas > Subir archivo).
create or replace function public.import_sales(p_file text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.my_role() not in ('admin', 'manager', 'rep') then raise exception 'Sin permiso para importar ventas'; end if;
  if jsonb_array_length(coalesce(p_rows, '[]')) > 2000 then raise exception 'Máximo 2000 ventas por archivo'; end if;
  return public._import_sales(auth.uid(), 'file', p_file, p_rows);
end $$;
revoke all on function public.import_sales(text, jsonb) from public, anon;
grant execute on function public.import_sales(text, jsonb) to authenticated;

-- A PC folder or a store webhook, with a sync key.
create or replace function public.import_sales_key(p_key text, p_source text, p_file text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.sync_key_ok(p_key) then return jsonb_build_object('ok', false, 'error', 'bad key'); end if;
  if jsonb_array_length(coalesce(p_rows, '[]')) > 500 then return jsonb_build_object('ok', false, 'error', 'max 500 rows per call'); end if;
  return public._import_sales(null, case when p_source = 'webhook' then 'webhook' else 'folder' end, p_file, p_rows) || jsonb_build_object('ok', true);
end $$;
revoke all on function public.import_sales_key(text, text, text, jsonb) from public;
grant execute on function public.import_sales_key(text, text, text, jsonb) to anon, authenticated;
