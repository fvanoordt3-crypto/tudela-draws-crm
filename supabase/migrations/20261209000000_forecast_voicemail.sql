-- Sales expert feedback (8 Dec 2026)
--   * deals.forecast: the rep's own call for the month a deal should close
--     (commit / best_case / stretch), reviewed in the weekly forecast meeting.
--   * activities.outcome: add "voicemail" (Left voicemail) to the call outcomes.
-- Safe to run more than once.

alter table public.deals
  add column if not exists forecast text check (forecast is null or forecast in ('commit', 'best_case', 'stretch'));
comment on column public.deals.forecast is 'Rep forecast call for the closing month: commit, best_case, stretch. Null = not called.';

alter table public.activities drop constraint if exists activities_outcome_check;
alter table public.activities
  add constraint activities_outcome_check check (outcome in ('reached', 'no_answer', 'voicemail', 'callback', 'meeting_set', 'order', 'not_interested'));

-- Weekly activity goals, set by a manager. No goal = nothing shown.
-- One row per rep, or profile_id null for the team-wide goal. A rep's own row
-- wins over the team row. Each number is optional (null = no goal for it).
-- Count outcomes that matter (meetings, orders), not just dials: big call
-- quotas make reps log calls they never made (sales expert, 8 Dec 2026).
create table if not exists public.activity_goals (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles (id) on delete cascade,
  calls int check (calls is null or calls between 0 and 1000),
  meetings int check (meetings is null or meetings between 0 and 200),
  orders int check (orders is null or orders between 0 and 200),
  updated_by uuid references public.profiles (id) default auth.uid(),
  updated_at timestamptz not null default now()
);
create unique index if not exists activity_goals_one_per_rep on public.activity_goals (coalesce(profile_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.activity_goals enable row level security;
drop policy if exists activity_goals_read on public.activity_goals;
create policy activity_goals_read on public.activity_goals for select to authenticated using (public.my_role() is not null);
drop policy if exists activity_goals_write on public.activity_goals;
create policy activity_goals_write on public.activity_goals for all to authenticated using (public.is_manager()) with check (public.is_manager());
revoke all on public.activity_goals from anon;
