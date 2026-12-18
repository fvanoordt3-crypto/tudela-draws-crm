-- 18 Dec 2026 (Franco): Tudela's own checkout and online boleta, no external systems.
-- * shop_orders / shop_order_lines: what a customer orders on the public checkout link (/tienda).
--   Prices always come from the catalog in the database, never from the browser.
-- * The customer pays by Yape, Plin or transfer and uploads the voucher on /pedido/<token>.
--   Bruno or María Pía confirm the payment in Pedidos: the sale, contact and stock update, and the boleta is issued.
-- * boletas: each electronic boleta (series B001), its signed UBL XML and its SUNAT state.
-- * boleta_summaries: the "Resumen diario" files sent to SUNAT (that is how boletas reach SUNAT).
-- * sunat_config: the emitter (RUC, name, address), the certificate and the SOL user.
--   Nobody can read it directly: only the functions below, and only an admin.
-- Safe to run more than once.

create table if not exists public.shop_orders (
  id uuid primary key default gen_random_uuid(),
  token text not null unique default encode(extensions.gen_random_bytes(12), 'hex'),
  number serial,
  status text not null default 'pending_payment'
    check (status in ('pending_payment', 'voucher_sent', 'paid', 'cancelled')),
  source text not null default 'web' check (source in ('web', 'whatsapp', 'instagram', 'facebook', 'store', 'other')),
  customer_name text not null check (length(trim(customer_name)) between 2 and 150),
  doc_type text not null default '1' check (doc_type in ('1', '4', '7', '0')), -- 1 DNI, 4 carné de extranjería, 7 pasaporte, 0 sin documento
  doc_number text check (doc_number is null or doc_number ~ '^[A-Za-z0-9-]{1,15}$'),
  email text check (email is null or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text check (phone is null or length(phone) <= 30),
  district text check (district is null or length(district) <= 80),
  address text check (address is null or length(address) <= 300),
  delivery text not null default 'delivery' check (delivery in ('delivery', 'pickup')),
  delivery_zone text,
  delivery_fee numeric(12, 2) not null default 0 check (delivery_fee >= 0),
  items_total numeric(12, 2) not null default 0,
  total numeric(12, 2) not null default 0,
  payment_method text check (payment_method is null or payment_method in ('yape', 'plin', 'transferencia', 'efectivo', 'tarjeta')),
  voucher_path text,
  notes text check (notes is null or length(notes) <= 1000),
  contact_id uuid references public.contacts(id) on delete set null,
  paid_at timestamptz,
  paid_by uuid references public.profiles(id),
  created_by uuid references public.profiles(id) default auth.uid(), -- null = the customer made it
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists shop_orders_status on public.shop_orders (status, created_at desc);

create table if not exists public.shop_order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.shop_orders(id) on delete cascade,
  position int not null default 0,
  product_id uuid references public.products(id) on delete set null,
  sku text,
  name text not null,
  variant text check (variant is null or length(variant) <= 40), -- talla / color the customer chose
  qty int not null check (qty between 1 and 50),
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  amount numeric(12, 2) not null
);
create index if not exists shop_order_lines_order on public.shop_order_lines (order_id, position);

create table if not exists public.boletas (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.shop_orders(id) on delete set null,
  env text not null default 'beta' check (env in ('beta', 'prod')),
  serie text not null default 'B001' check (serie ~ '^B[A-Z0-9]{3}$'),
  numero int not null,
  issue_date date not null default (now() at time zone 'America/Lima')::date,
  customer_name text not null,
  doc_type text not null,
  doc_number text,
  email text,
  gravada numeric(12, 2) not null default 0,
  igv numeric(12, 2) not null default 0,
  total numeric(12, 2) not null,
  xml text not null,
  hash text,                       -- DigestValue of the signature, printed on the boleta
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'accepted', 'rejected')),
  summary_id uuid,
  sunat_message text,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  unique (env, serie, numero)
);
create index if not exists boletas_pending on public.boletas (env, status, issue_date);

create table if not exists public.boleta_summaries (
  id uuid primary key default gen_random_uuid(),
  env text not null default 'beta' check (env in ('beta', 'prod')),
  file_name text not null,          -- RUC-RC-YYYYMMDD-n
  reference_date date not null,     -- the day the boletas were issued
  ticket text,
  status text not null default 'sent' check (status in ('sent', 'accepted', 'rejected', 'error')),
  sunat_code text,
  sunat_message text,
  cdr_base64 text,                  -- SUNAT's answer (zip), kept as proof
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  unique (env, file_name)
);
alter table public.boletas drop constraint if exists boletas_summary_fk;
alter table public.boletas add constraint boletas_summary_fk foreign key (summary_id) references public.boleta_summaries(id) on delete set null;

create table if not exists public.sunat_config (
  env text primary key check (env in ('beta', 'prod')),
  ruc text not null check (ruc ~ '^[12]0\d{9}$'),
  business_name text not null,
  trade_name text,
  address text,
  ubigeo text default '150122',      -- Miraflores, Lima
  district text default 'MIRAFLORES',
  serie text not null default 'B001',
  tax_mode text not null default 'gravado' check (tax_mode in ('gravado', 'exonerado')),
  sol_user text,                      -- in beta SUNAT uses MODDATOS / moddatos
  sol_password text,
  cert_pem text,                      -- the certificate (public part)
  key_pem text,                       -- the private key: never leaves the database except to sign
  updated_by uuid references public.profiles(id) default auth.uid(),
  updated_at timestamptz not null default now()
);

alter table public.shop_orders enable row level security;
alter table public.shop_order_lines enable row level security;
alter table public.boletas enable row level security;
alter table public.boleta_summaries enable row level security;
alter table public.sunat_config enable row level security;   -- no policies: only the functions below

drop policy if exists shop_orders_read on public.shop_orders;
create policy shop_orders_read on public.shop_orders for select to authenticated using (public.my_role() is not null);
drop policy if exists shop_orders_write on public.shop_orders;
create policy shop_orders_write on public.shop_orders for all to authenticated using (public.can_write()) with check (public.can_write());
drop policy if exists shop_order_lines_read on public.shop_order_lines;
create policy shop_order_lines_read on public.shop_order_lines for select to authenticated using (public.my_role() is not null);
drop policy if exists shop_order_lines_write on public.shop_order_lines;
create policy shop_order_lines_write on public.shop_order_lines for all to authenticated using (public.can_write()) with check (public.can_write());
drop policy if exists boletas_read on public.boletas;
create policy boletas_read on public.boletas for select to authenticated using (public.my_role() is not null);
drop policy if exists boletas_write on public.boletas;
create policy boletas_write on public.boletas for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists boleta_summaries_read on public.boleta_summaries;
create policy boleta_summaries_read on public.boleta_summaries for select to authenticated using (public.my_role() is not null);
drop policy if exists boleta_summaries_write on public.boleta_summaries;
create policy boleta_summaries_write on public.boleta_summaries for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Voucher pictures: the customer (not signed in) uploads into the folder of their order; the team reads them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vouchers', 'vouchers', false, 5242880, array['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do nothing;
-- (the customer cannot read orders, so the check goes through a small function)
create or replace function public.shop_order_open(p_token text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from shop_orders where token = p_token and status in ('pending_payment', 'voucher_sent'));
$$;
grant execute on function public.shop_order_open(text) to anon, authenticated;
drop policy if exists vouchers_upload on storage.objects;
create policy vouchers_upload on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'vouchers' and public.shop_order_open((storage.foldername(name))[1]));
drop policy if exists vouchers_read on storage.objects;
create policy vouchers_read on storage.objects for select to authenticated
  using (bucket_id = 'vouchers' and public.my_role() is not null);

-- ---------- Public side (no sign-in) ----------

-- What the shop and the iPad checkout show: products with price, delivery %, and how to pay.
create or replace function public.shop_catalog() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'products', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'sku', p.sku, 'name', p.name, 'category', p.category, 'price', p.price,
        'pack', p.pack_size, 'stock', coalesce(p.stock, 0), 'image', p.image_path,
        'sold_out_message', p.sold_out_message) order by p.category nulls last, p.name), '[]'::jsonb)
      from products p where p.active and p.price is not null and p.price > 0),
    'delivery_pcts', (select value from app_settings where key = 'delivery_pcts'),
    'pay_bank', (select value from app_settings where key = 'pay_bank'),
    'pay_yape_qr', (select value from app_settings where key = 'pay_yape_qr'),
    'pay_plin_qr', (select value from app_settings where key = 'pay_plin_qr'),
    'pay_yape_number', (select value from app_settings where key = 'pay_yape_number'));
$$;

-- Yape / Plin QR pictures shown at checkout: public to read, admins upload.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shop', 'shop', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists shop_obj_write on storage.objects;
create policy shop_obj_write on storage.objects for all to authenticated
  using (bucket_id = 'shop' and public.is_admin()) with check (bucket_id = 'shop' and public.is_admin());

-- Create an order. p = {name, doc_type, doc_number, email, phone, district, address, delivery,
--   delivery_zone, delivery_fee, payment_method, notes, source, lines: [{product_id, qty, variant}]}
create or replace function public.shop_create_order(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_token text; v_total numeric := 0; v_line jsonb; v_prod record; v_qty int; v_pos int := 0;
  v_fee numeric := greatest(coalesce(nullif(p ->> 'delivery_fee', '')::numeric, 0), 0);
begin
  if jsonb_typeof(p -> 'lines') <> 'array' or jsonb_array_length(p -> 'lines') = 0 then
    return jsonb_build_object('error', 'El pedido no tiene productos.');
  end if;
  if jsonb_array_length(p -> 'lines') > 20 then return jsonb_build_object('error', 'Máximo 20 productos por pedido.'); end if;
  if coalesce(trim(p ->> 'name'), '') = '' then return jsonb_build_object('error', 'Escribe tu nombre.'); end if;
  if coalesce(trim(p ->> 'email'), '') = '' then return jsonb_build_object('error', 'Escribe tu correo: ahí te llega la boleta.'); end if;
  if v_fee > 200 then v_fee := 200; end if;
  insert into shop_orders (customer_name, doc_type, doc_number, email, phone, district, address, delivery, delivery_zone,
                           delivery_fee, payment_method, notes, source, created_by)
  values (trim(p ->> 'name'), coalesce(nullif(p ->> 'doc_type', ''), '1'), nullif(upper(trim(p ->> 'doc_number')), ''),
          lower(trim(p ->> 'email')), nullif(trim(p ->> 'phone'), ''), nullif(trim(p ->> 'district'), ''),
          nullif(trim(p ->> 'address'), ''), coalesce(nullif(p ->> 'delivery', ''), 'delivery'), nullif(p ->> 'delivery_zone', ''),
          case when p ->> 'delivery' = 'pickup' then 0 else v_fee end, nullif(p ->> 'payment_method', ''),
          nullif(trim(p ->> 'notes'), ''), coalesce(nullif(p ->> 'source', ''), 'web'), auth.uid())
  returning id, token into v_id, v_token;
  for v_line in select * from jsonb_array_elements(p -> 'lines') loop
    v_qty := greatest(least(coalesce((v_line ->> 'qty')::int, 1), 50), 1);
    select id, sku, name, price, coalesce(stock, 0) as stock into v_prod from products
      where id = (v_line ->> 'product_id')::uuid and active and price > 0;
    if not found then raise exception 'Un producto ya no está disponible.'; end if;
    if v_prod.stock < v_qty then raise exception 'Solo quedan % de %.', v_prod.stock, v_prod.name; end if;
    v_pos := v_pos + 1;
    insert into shop_order_lines (order_id, position, product_id, sku, name, variant, qty, unit_price, amount)
    values (v_id, v_pos, v_prod.id, v_prod.sku, v_prod.name, nullif(left(trim(v_line ->> 'variant'), 40), ''), v_qty, v_prod.price, v_prod.price * v_qty);
    v_total := v_total + v_prod.price * v_qty;
  end loop;
  update shop_orders set items_total = v_total, total = v_total + delivery_fee where id = v_id;
  return jsonb_build_object('ok', true, 'token', v_token);
exception when others then
  return jsonb_build_object('error', sqlerrm);
end $$;

-- The customer's view of their order (by its secret link).
create or replace function public.shop_order(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'number', o.number, 'status', o.status, 'name', o.customer_name, 'email', o.email, 'total', o.total,
    'items_total', o.items_total, 'delivery_fee', o.delivery_fee, 'delivery', o.delivery, 'district', o.district,
    'payment_method', o.payment_method, 'has_voucher', o.voucher_path is not null, 'created_at', o.created_at,
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'variant', l.variant, 'qty', l.qty, 'unit_price', l.unit_price, 'amount', l.amount) order by l.position), '[]') from shop_order_lines l where l.order_id = o.id),
    'boleta', (select jsonb_build_object('id', b.id, 'serie', b.serie, 'numero', b.numero, 'issue_date', b.issue_date, 'env', b.env)
               from boletas b where b.order_id = o.id order by b.created_at desc limit 1))
  from shop_orders o where o.token = p_token;
$$;

-- After the voucher upload: remember the file and tell the team.
create or replace function public.shop_voucher_sent(p_token text, p_path text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if p_path is null or split_part(p_path, '/', 1) <> p_token then return jsonb_build_object('error', 'Archivo no válido.'); end if;
  update shop_orders set voucher_path = p_path, status = 'voucher_sent', updated_at = now()
    where token = p_token and status in ('pending_payment', 'voucher_sent');
  if not found then return jsonb_build_object('error', 'Este pedido ya no recibe comprobantes.'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- The printable boleta for the customer, by the order's secret link.
create or replace function public.shop_boleta(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('serie', b.serie, 'numero', b.numero, 'issue_date', b.issue_date, 'env', b.env,
    'customer_name', b.customer_name, 'doc_type', b.doc_type, 'doc_number', b.doc_number,
    'gravada', b.gravada, 'igv', b.igv, 'total', b.total, 'hash', b.hash, 'status', b.status,
    'ruc', c.ruc, 'business_name', c.business_name, 'trade_name', c.trade_name, 'address', c.address, 'tax_mode', c.tax_mode,
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'variant', l.variant, 'qty', l.qty, 'unit_price', l.unit_price, 'amount', l.amount) order by l.position), '[]') from shop_order_lines l where l.order_id = o.id),
    'delivery_fee', o.delivery_fee)
  from shop_orders o join boletas b on b.order_id = o.id left join sunat_config c on c.env = b.env
  where o.token = p_token order by b.created_at desc limit 1;
$$;

grant execute on function public.shop_catalog() to anon, authenticated;
grant execute on function public.shop_create_order(jsonb) to anon, authenticated;
grant execute on function public.shop_order(text) to anon, authenticated;
grant execute on function public.shop_voucher_sent(text, text) to anon, authenticated;
grant execute on function public.shop_boleta(text) to anon, authenticated;

-- ---------- Team side (admins) ----------

-- Emitter settings without the secrets (for the settings screen).
create or replace function public.sunat_settings() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then coalesce(jsonb_object_agg(env, jsonb_build_object(
    'ruc', ruc, 'business_name', business_name, 'trade_name', trade_name, 'address', address, 'ubigeo', ubigeo,
    'district', district, 'serie', serie, 'tax_mode', tax_mode, 'sol_user', sol_user,
    'has_password', sol_password is not null, 'has_cert', cert_pem is not null and key_pem is not null,
    'updated_at', updated_at)), '{}'::jsonb) end
  from sunat_config;
$$;

-- Save the emitter. Empty secrets keep the saved ones.
create or replace function public.sunat_save_settings(p_env text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then return jsonb_build_object('error', 'Solo un administrador.'); end if;
  insert into sunat_config (env, ruc, business_name, trade_name, address, ubigeo, district, serie, tax_mode, sol_user, sol_password, cert_pem, key_pem)
  values (p_env, p ->> 'ruc', p ->> 'business_name', nullif(p ->> 'trade_name', ''), nullif(p ->> 'address', ''),
          coalesce(nullif(p ->> 'ubigeo', ''), '150122'), coalesce(nullif(p ->> 'district', ''), 'MIRAFLORES'),
          coalesce(nullif(p ->> 'serie', ''), 'B001'), coalesce(nullif(p ->> 'tax_mode', ''), 'gravado'),
          nullif(p ->> 'sol_user', ''), nullif(p ->> 'sol_password', ''), nullif(p ->> 'cert_pem', ''), nullif(p ->> 'key_pem', ''))
  on conflict (env) do update set
    ruc = excluded.ruc, business_name = excluded.business_name, trade_name = excluded.trade_name, address = excluded.address,
    ubigeo = excluded.ubigeo, district = excluded.district, serie = excluded.serie, tax_mode = excluded.tax_mode,
    sol_user = coalesce(excluded.sol_user, sunat_config.sol_user),
    sol_password = coalesce(excluded.sol_password, sunat_config.sol_password),
    cert_pem = coalesce(excluded.cert_pem, sunat_config.cert_pem),
    key_pem = coalesce(excluded.key_pem, sunat_config.key_pem),
    updated_by = auth.uid(), updated_at = now();
  return jsonb_build_object('ok', true);
exception when others then
  return jsonb_build_object('error', sqlerrm);
end $$;

-- Everything needed to sign and send, for the server only, for an admin only.
create or replace function public.sunat_signing(p_env text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then to_jsonb(c) end from sunat_config c where c.env = p_env;
$$;

-- Reserve the next boleta number for an order: the row is created right away (xml filled in after signing),
-- so two people confirming at the same time never get the same number.
create or replace function public.reserve_boleta(p_env text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_serie text; v_num int; v_id uuid;
begin
  if not public.is_admin() then return jsonb_build_object('error', 'Solo un administrador puede emitir boletas.'); end if;
  select serie into v_serie from sunat_config where env = p_env;
  if v_serie is null then return jsonb_build_object('error', 'Falta configurar el emisor (RUC) en Pedidos > Configuración SUNAT.'); end if;
  perform pg_advisory_xact_lock(hashtext('boleta:' || p_env || ':' || v_serie));
  select coalesce(max(numero), 0) + 1 into v_num from boletas where env = p_env and serie = v_serie;
  insert into boletas (order_id, env, serie, numero, customer_name, doc_type, doc_number, email, gravada, igv, total, xml)
  values ((p ->> 'order_id')::uuid, p_env, v_serie, v_num, p ->> 'customer_name', p ->> 'doc_type', nullif(p ->> 'doc_number', ''),
          nullif(p ->> 'email', ''), (p ->> 'gravada')::numeric, (p ->> 'igv')::numeric, (p ->> 'total')::numeric, '')
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'serie', v_serie, 'numero', v_num,
    'issue_date', (now() at time zone 'America/Lima')::date);
end $$;

grant execute on function public.sunat_settings() to authenticated;
grant execute on function public.sunat_save_settings(text, jsonb) to authenticated;
grant execute on function public.sunat_signing(text) to authenticated;
grant execute on function public.reserve_boleta(text, jsonb) to authenticated;
revoke execute on function public.sunat_signing(text) from public, anon;
revoke execute on function public.reserve_boleta(text, jsonb) from public, anon;
revoke execute on function public.sunat_save_settings(text, jsonb) from public, anon;

drop trigger if exists shop_orders_audit on public.shop_orders;
create trigger shop_orders_audit after insert or update or delete on public.shop_orders for each row execute function public.audit();
drop trigger if exists boletas_audit on public.boletas;
create trigger boletas_audit after insert or update or delete on public.boletas for each row execute function public.audit();

notify pgrst, 'reload schema';
