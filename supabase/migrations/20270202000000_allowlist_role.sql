-- Invited people get the role chosen when they were added (e.g. the owners as admin), not always 'rep'.
alter table public.signup_allowlist add column if not exists role text check (role in ('admin', 'manager', 'rep', 'viewer'));

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  first_user boolean := not exists (select 1 from public.profiles);
  invite record;
begin
  select a.entry, a.role into invite from public.signup_allowlist a where a.entry = lower(trim(new.email)) limit 1;
  if not first_user and not public.signup_allowed(new.email) then
    raise exception 'This email is not on the Tudela Draws CRM sign-up list. Ask your manager to add it.';
  end if;
  insert into public.profiles (id, email, full_name, role, active)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    case when first_user then 'admin' else coalesce(invite.role, 'rep') end,
    first_user or invite.entry is not null
  );
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
