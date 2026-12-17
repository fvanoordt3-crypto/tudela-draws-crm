-- 11 Dec 2026 (Juandiego's walkthrough, approved by joe): deals that come through a broker.
-- A broker is a company with category "Broker" (companies.channel = 'broker'). A deal keeps
-- its end customer in company_id and can also name the broker in broker_id. The deal shows on
-- both accounts but is one row, so every total counts it once.
-- Safe to run more than once.

-- 1) The broker on a deal (empty = sold direct).
alter table public.deals add column if not exists broker_id uuid references public.companies (id) on delete set null;
create index if not exists deals_broker on public.deals (broker_id) where broker_id is not null;

-- 2) Broker contacts added on 8 Dec without a company (Cruise Marketing, Star Food Sales,
-- Next Phase Enterprises, Chilay): give each broker firm its own account, category Broker,
-- owned by the rep who owns the contact, and link the contacts to it.
insert into public.companies (name, channel, account_type, owner_id)
select distinct on (lower(trim(k.company_name))) trim(k.company_name), 'broker', 'prospect', k.owner_id
from public.contacts k
where k.deleted_at is null and k.company_id is null and 'broker' = any (k.tags)
  and coalesce(trim(k.company_name), '') <> ''
  and not exists (select 1 from public.companies c where c.deleted_at is null and lower(c.name) = lower(trim(k.company_name)))
order by lower(trim(k.company_name)), k.created_at;

update public.contacts k set company_id = c.id
from public.companies c
where k.deleted_at is null and k.company_id is null and 'broker' = any (k.tags)
  and c.deleted_at is null and lower(c.name) = lower(trim(k.company_name));

notify pgrst, 'reload schema';
