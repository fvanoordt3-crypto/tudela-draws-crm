-- 11 Dec 2026 (joe): every trade show is tracked by year, so the team can compare a show's
-- 1st, 2nd, 3rd... year. Each year stays its own row (dates, budget, leads); the new "series"
-- column says which show it is a year of, when the name alone can't tell (the Winter Fancy Food
-- Show became the Winter FancyFaire in 2027: same show, new name).
-- Safe to run more than once.

-- 1) Which show this year belongs to (empty = worked out from the name).
alter table public.trade_shows add column if not exists series text
  check (series is null or length(trim(series)) between 1 and 120);

update public.trade_shows set series = 'Winter Fancy Food Show'
where series is null and deleted_at is null and (name ilike 'winter fancy food%' or name ilike 'winter fancyfaire%');

-- 2) Contacts from Maurizio's sheet whose "Source" names a show AND a year that is in the CRM:
-- link them to that year's show and tag them "<show> <year>". Sources without a year
-- ("Taste of Italy Houston", "Winter Fancy Fair") or with a year not in the CRM ("PLMA2025",
-- "Sysco Show ETX 2026") are left alone: never guess.
with map(detail, show_name, yr) as (values
  ('Sysco Show Hou 2026', 'Sysco Houston', 2026),
  ('Pizza Expo 2026', 'International Pizza Expo 2026', 2026),
  ('IDDBA 2026', 'IDDBA 2026', 2026),
  ('LRA Show 2026', 'Louisiana Restaurant Association Show', 2026),
  ('SFF 2026', 'Summer Fancy Food Show 2026', 2026)
), target as (
  select m.detail, s.id as show_id,
         left(trim(lower(regexp_replace(regexp_replace(s.name, '\m(19|20)\d{2}\M', '', 'g'), '\s+', ' ', 'g'))) || ' ' || m.yr, 60) as tag
  from map m
  join public.trade_shows s on s.name = m.show_name and extract(year from s.starts_on) = m.yr and s.deleted_at is null
)
update public.contacts c
set trade_show_id = t.show_id,
    tags = case when t.tag = any (coalesce(c.tags, '{}')) then c.tags else coalesce(c.tags, '{}') || t.tag end
from target t
where c.custom->>'lead_source_detail' = t.detail
  and c.trade_show_id is null
  and c.deleted_at is null;
