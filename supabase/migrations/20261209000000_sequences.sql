-- Sequences (like Outreach): a series of steps, e.g. email on day 0, call on day 3,
-- email on day 7. Emails go from the rep's own mailbox; call and task steps land on My Day.
-- A sequence stops for a person as soon as someone logs that they reached them,
-- they ordered, said not interested, unsubscribed or their email bounced.
-- Safe to run more than once. Adds tables only; changes no existing data.

create table if not exists public.sequences (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  -- [{ "type": "email" | "call" | "task", "day": 0, "subject": "...", "body": "..." }]
  steps jsonb not null default '[]'::jsonb,
  shared boolean not null default true,
  archived boolean not null default false,
  owner_id uuid not null references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sequence_enrollments (
  id uuid primary key default gen_random_uuid(),
  sequence_id uuid not null references public.sequences (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) default auth.uid(),
  step int not null default 0,          -- index of the next step to run
  next_at timestamptz,                  -- when that step is due
  status text not null default 'active' check (status in ('active', 'finished', 'stopped', 'replied', 'bounced')),
  stop_reason text,
  started_at timestamptz not null default now(),
  last_step_at timestamptz,
  created_at timestamptz not null default now()
);
-- One running sequence per person at a time (they can be enrolled again later).
create unique index if not exists sequence_enrollments_one_active on public.sequence_enrollments (contact_id) where status = 'active';
create index if not exists sequence_enrollments_due on public.sequence_enrollments (owner_id, next_at) where status = 'active';
create index if not exists sequence_enrollments_seq on public.sequence_enrollments (sequence_id, status);

alter table public.sequences enable row level security;
alter table public.sequence_enrollments enable row level security;

drop policy if exists seq_read on public.sequences;
drop policy if exists seq_write on public.sequences;
drop policy if exists enr_read on public.sequence_enrollments;
drop policy if exists enr_write on public.sequence_enrollments;

create policy seq_read on public.sequences for select to authenticated
  using (public.my_role() is not null and (shared or owner_id = auth.uid() or public.is_manager()));
create policy seq_write on public.sequences for all to authenticated
  using (public.my_role() in ('admin', 'manager', 'rep') and (owner_id = auth.uid() or public.is_manager()))
  with check (public.my_role() in ('admin', 'manager', 'rep') and (owner_id = auth.uid() or public.is_manager()));

-- Everyone may see who is in a sequence (so two reps don't email the same buyer); only the owner or a manager changes it.
create policy enr_read on public.sequence_enrollments for select to authenticated using (public.my_role() is not null);
create policy enr_write on public.sequence_enrollments for all to authenticated
  using (public.my_role() in ('admin', 'manager', 'rep') and (owner_id = auth.uid() or public.is_manager()))
  with check (public.my_role() in ('admin', 'manager', 'rep') and (owner_id = auth.uid() or public.is_manager()));

grant select, insert, update, delete on public.sequences, public.sequence_enrollments to authenticated;
