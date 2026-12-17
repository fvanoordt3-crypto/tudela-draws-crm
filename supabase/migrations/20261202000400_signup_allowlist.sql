-- Who may create an account, managed in the app (Team page) instead of a
-- hosting setting, and enforced in the database so nobody can get around it.

create table public.signup_allowlist (
  entry text primary key check (entry = lower(trim(entry)) and length(entry) > 2),  -- "name@company.com" or "company.com"
  added_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.signup_allowlist enable row level security;
create policy signup_allowlist_read on public.signup_allowlist for select to authenticated using (public.is_manager());
create policy signup_allowlist_insert on public.signup_allowlist for insert to authenticated with check (public.is_manager());
create policy signup_allowlist_delete on public.signup_allowlist for delete to authenticated using (public.is_manager());

-- Keep whoever already has an account allowed (e.g. the owner).
insert into public.signup_allowlist (entry, added_by)
select lower(email), null from public.profiles where email is not null
on conflict do nothing;

create or replace function public.signup_allowed(p_email text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.signup_allowlist a
    where a.entry = lower(trim(p_email))
       or (position('@' in a.entry) = 0 and lower(trim(p_email)) like '%@' || a.entry)
  )
$$;
revoke execute on function public.signup_allowed(text) from public;
grant execute on function public.signup_allowed(text) to anon, authenticated;

-- New accounts: the very first becomes admin; after that only listed emails.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  first_user boolean := not exists (select 1 from public.profiles);
begin
  if not first_user and not public.signup_allowed(new.email) then
    raise exception 'This email is not on the Tudela Draws CRM sign-up list. Ask your manager to add it.';
  end if;
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    case when first_user then 'admin' else 'rep' end
  );
  return new;
end $$;
