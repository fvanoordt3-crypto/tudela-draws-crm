-- 11 Dec 2026 (joe): every rep may edit ANY contact's and company's details, not only their own,
-- assigned or territory ones. Still protected: only who added a record or a manager can archive it,
-- only managers change who added it (guard_record_owner trigger, unchanged), and every change
-- is in the audit log with who made it.
-- Every rep may also write a note or set the outcome on ANY activity they can see (a colleague's call,
-- an auto-logged email or booking). The note has its own column, so the text the CRM writes itself
-- (invite sent / meeting held, which calendar sync rewrites) never overwrites it. Other details of a
-- colleague's activity (type, date, text, private, who logged it) stay as they are.
-- Safe to run more than once.

-- 1) Contacts and companies: the existing update rules call rep_can_edit; now true for any rep.
create or replace function public.rep_can_edit(p_owner uuid, p_custom jsonb, p_province text, p_company uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.my_role() = 'rep'
$$;
revoke execute on function public.rep_can_edit(uuid, jsonb, text, uuid) from public, anon;
grant execute on function public.rep_can_edit(uuid, jsonb, text, uuid) to authenticated;

-- Job history (job change on a colleague's contact) follows the same rule.
drop policy if exists employments_write on public.contact_employments;
create policy employments_write on public.contact_employments for insert to authenticated
  with check (public.can_write() and exists (select 1 from public.contacts c where c.id = contact_id
    and (c.owner_id = auth.uid() or public.is_manager() or public.my_role() = 'rep')));
drop policy if exists employments_update on public.contact_employments;
create policy employments_update on public.contact_employments for update to authenticated
  using (public.can_write() and exists (select 1 from public.contacts c where c.id = contact_id
    and (c.owner_id = auth.uid() or public.is_manager() or public.my_role() = 'rep')));

-- 2) Activities: a separate note anyone on the team can add, e.g. "this is what the email was for".
alter table public.activities add column if not exists note text;
alter table public.activities drop constraint if exists activities_note_len;
alter table public.activities add constraint activities_note_len check (note is null or length(note) <= 4000);

-- Reps may update any activity they can read (private ones of others stay hidden).
drop policy if exists activities_update on public.activities;
create policy activities_update on public.activities for update to authenticated
  using (public.can_write() and (owner_id = auth.uid() or public.is_manager() or public.my_role() = 'rep'))
  with check (public.can_write());

create or replace function public.guard_activity_edit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Server jobs, managers and the person who logged it are not limited.
  if auth.uid() is null or public.is_manager() or old.owner_id = auth.uid() then return new; end if;
  if new.type is distinct from old.type or new.occurred_at is distinct from old.occurred_at
     or new.private is distinct from old.private or new.subject is distinct from old.subject
     or new.owner_id is distinct from old.owner_id or new.contact_id is distinct from old.contact_id
     or new.body is distinct from old.body
     or new.company_id is distinct from old.company_id or new.deal_id is distinct from old.deal_id or new.duration_min is distinct from old.duration_min then
    raise exception 'On a colleague''s activity you can only add a note or set the outcome';
  end if;
  return new;
end $$;

drop trigger if exists activities_guard_edit on public.activities;
create trigger activities_guard_edit before update on public.activities for each row execute function public.guard_activity_edit();

notify pgrst, 'reload schema';
