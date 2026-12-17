-- Simpler deal stages + deal temperature (reps' feedback, 16 Dec 2026).
-- 1) Qualified and Negotiation are gone: their deals move to the nearest stage left
--    (Qualified -> New lead, Negotiation -> Proposal sent). Archived deals too, so reports stay clean.
--    stage_changed_at is kept: the trigger only touches it when the stage really changes, so we
--    put it back afterwards so "stuck 3+ weeks" warnings don't reset.
-- 2) deals.temperature: Hot / Mild / Cold, how keen the buyer is on THIS deal.
--    Separate from contacts.relationship (cold / warm / hot / champion).
-- Safe to run twice.

begin;

create temp table _keep_dates on commit drop as
  select id, stage_changed_at from public.deals where stage in ('qualified', 'negotiation');

update public.deals set stage = 'new' where stage = 'qualified';
update public.deals set stage = 'proposal' where stage = 'negotiation';
update public.deals d set stage_changed_at = k.stage_changed_at from _keep_dates k where d.id = k.id;

alter table public.deals drop constraint if exists deals_stage_check;
alter table public.deals add constraint deals_stage_check check (stage in ('new', 'sampling', 'proposal', 'won', 'lost'));

alter table public.deals add column if not exists temperature text;
alter table public.deals drop constraint if exists deals_temperature_check;
alter table public.deals add constraint deals_temperature_check check (temperature is null or temperature in ('hot', 'mild', 'cold'));

commit;
