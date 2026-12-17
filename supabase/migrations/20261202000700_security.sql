-- Security hardening (joe, 2 Dec): nobody gets in without the owner's say-so.
--
-- 1. Two-step sign-in is enforced in the database: once a user has turned on an
--    authenticator app, their data is unreadable until they enter the 6-digit
--    code in this session (JWT "aal2"), even with a stolen password.
-- 2. New accounts: an exact invited email is active at once (the owner already
--    named that person); anyone matching only a company domain waits for approval.
-- 3. Pending or disabled accounts can't even see the team list.
-- 4. The sign-up list can no longer be probed from outside.
-- 5. Managers can see when each person last signed in.

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.active
    and (
      coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
    )
$$;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.my_role() is not null);

revoke execute on function public.signup_allowed(text) from public, anon, authenticated;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  first_user boolean := not exists (select 1 from public.profiles);
  invited boolean := exists (select 1 from public.signup_allowlist a where a.entry = lower(trim(new.email)));
begin
  if not first_user and not public.signup_allowed(new.email) then
    raise exception 'This email is not on the Tudela Draws CRM sign-up list. Ask your manager to add it.';
  end if;
  insert into public.profiles (id, email, full_name, role, active)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    case when first_user then 'admin' else 'rep' end,
    first_user or invited
  );
  return new;
end $$;

-- Last sign-in and two-step status per person, for managers only.
create or replace function public.team_security()
returns table (id uuid, last_sign_in_at timestamptz, two_step boolean)
language sql stable security definer set search_path = public as $$
  select u.id, u.last_sign_in_at,
         exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified')
  from auth.users u
  where public.is_manager()
$$;
revoke execute on function public.team_security() from public, anon;
grant execute on function public.team_security() to authenticated;
