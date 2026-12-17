-- Quick sign-in with Face ID, Touch ID, fingerprint or Windows Hello (passkeys).
-- The face or fingerprint never leaves the phone: the phone keeps a private key
-- and we keep only its public half, which can check a signature but cannot sign.
-- No passwords are stored here.

create table public.passkeys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  credential_id text not null unique,        -- base64url, chosen by the device
  public_key text not null,                  -- base64url COSE public key
  counter bigint not null default 0,
  transports text[],
  device_name text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index passkeys_user on public.passkeys (user_id);
alter table public.passkeys enable row level security;
create policy passkeys_own_read on public.passkeys for select to authenticated using (user_id = auth.uid());
create policy passkeys_own_insert on public.passkeys for insert to authenticated with check (user_id = auth.uid());
create policy passkeys_own_update on public.passkeys for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy passkeys_own_delete on public.passkeys for delete to authenticated using (user_id = auth.uid());

-- An unlock of this device after a face/fingerprint check. Only a hash of the
-- token is stored; the token itself lives in a cookie the page scripts cannot read.
create table public.device_unlocks (
  token_hash text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index device_unlocks_user on public.device_unlocks (user_id, expires_at);
alter table public.device_unlocks enable row level security;
create policy device_unlocks_own_read on public.device_unlocks for select to authenticated using (user_id = auth.uid());
create policy device_unlocks_own_insert on public.device_unlocks for insert to authenticated with check (user_id = auth.uid() and expires_at <= now() + interval '13 hours');
create policy device_unlocks_own_delete on public.device_unlocks for delete to authenticated using (user_id = auth.uid());

-- Is this unlock token valid for the signed-in user?
create or replace function public.unlock_ok(p_token text) returns boolean
language plpgsql security invoker set search_path = public, extensions as $$
declare ok boolean;
begin
  select exists (
    select 1 from public.device_unlocks
    where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and user_id = auth.uid() and expires_at > now()
  ) into ok;
  return ok;
end $$;
revoke execute on function public.unlock_ok(text) from public, anon;
grant execute on function public.unlock_ok(text) to authenticated;
