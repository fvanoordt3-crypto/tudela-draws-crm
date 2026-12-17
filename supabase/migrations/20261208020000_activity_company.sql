-- Calls, emails and visits logged on a person also belong to that person's company,
-- so they show on the company page and count as "last contact" for the account.
create or replace function public.activity_company() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.company_id is null and new.contact_id is not null then
    select company_id into new.company_id from public.contacts where id = new.contact_id;
  end if;
  return new;
end $$;

drop trigger if exists activities_company on public.activities;
create trigger activities_company before insert on public.activities
  for each row execute function public.activity_company();

-- Backfill earlier activities.
update public.activities a set company_id = c.company_id
from public.contacts c
where a.company_id is null and a.contact_id = c.id and c.company_id is not null;
