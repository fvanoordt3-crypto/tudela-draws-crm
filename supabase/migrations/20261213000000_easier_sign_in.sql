-- Easier sign-in (11 Dec 2026). Two ways to skip the 6-digit code, both decided by the
-- server only (a password alone can never skip it):
--  1. Signing in with Face ID / fingerprint / Windows Hello already proves two things
--     (this device + your face or finger), so it counts as the second step.
--  2. "Don't ask again on this computer for 30 days", ticked after entering the code once.
-- The database keeps hiding data until one of these, or the code, has been done in this session.

-- A sign-in session that passed the second step without the code.
create table if not exists public.mfa_passes (
  session_id uuid primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  reason text not null check (reason in ('passkey', 'trusted_device')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists mfa_passes_user on public.mfa_passes (user_id, expires_at);
alter table public.mfa_passes enable row level security;
-- No policies: only the server (with its own key) can write or read these rows.

-- A computer where the person entered the code and ticked "don't ask again".
-- Only a hash of the token is kept; the token is in a cookie page scripts cannot read.
create table if not exists public.mfa_trusted_devices (
  token_hash text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  device_name text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists mfa_trusted_devices_user on public.mfa_trusted_devices (user_id, expires_at);
alter table public.mfa_trusted_devices enable row level security;
drop policy if exists mfa_trusted_own_read on public.mfa_trusted_devices;
create policy mfa_trusted_own_read on public.mfa_trusted_devices for select to authenticated using (user_id = auth.uid());
drop policy if exists mfa_trusted_own_delete on public.mfa_trusted_devices;
create policy mfa_trusted_own_delete on public.mfa_trusted_devices for delete to authenticated using (user_id = auth.uid());

-- Has this sign-in session passed the second step without the code?
create or replace function public.mfa_pass_ok() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.mfa_passes p
    where p.user_id = auth.uid()
      and p.session_id::text = coalesce(auth.jwt() ->> 'session_id', '')
      and p.expires_at > now()
  )
$$;
revoke execute on function public.mfa_pass_ok() from public, anon;
grant execute on function public.mfa_pass_ok() to authenticated;

-- Same rule as before (code entered in this session, or no authenticator app turned on),
-- plus the two ways above.
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.active
    and (
      coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
      or public.mfa_pass_ok()
    )
$$;
