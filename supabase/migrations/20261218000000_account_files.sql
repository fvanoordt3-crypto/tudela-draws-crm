-- 11 Dec 2026 (Juandiego's walkthrough, plan group B): files on each account and meeting notes.
-- * account_files: quotes, proposals, contracts and photos kept on a company for years, optionally
--   attached to one activity (a meeting, visit, call or note). The file itself sits in the private
--   sales-files bucket under accounts/<company id>/<uploader id>/.
-- * activities.meeting_notes: the notes of a meeting or visit. They open from the feed and are not
--   printed in it, so the activity feed stays short.
-- Removing a file only hides it (deleted_at): a quote deleted by mistake can be brought back.
-- Safe to run more than once.

create table if not exists public.account_files (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  activity_id uuid references public.activities(id) on delete set null,
  name text not null check (length(trim(name)) between 1 and 160),
  kind text not null default 'other' check (kind in ('quote', 'proposal', 'contract', 'photo', 'other')),
  path text not null unique check (path like 'accounts/%' and position('..' in path) = 0),
  size_bytes bigint check (size_bytes is null or size_bytes between 0 and 10485760),
  mime text,
  uploaded_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references public.profiles(id)
);
create index if not exists account_files_company on public.account_files (company_id, created_at desc) where deleted_at is null;
create index if not exists account_files_activity on public.account_files (activity_id) where activity_id is not null;

alter table public.account_files enable row level security;

-- Everyone signed in sees an account's files (reps see every account). A file on a private
-- activity is seen only by those who can see that activity.
drop policy if exists account_files_read on public.account_files;
create policy account_files_read on public.account_files for select to authenticated
  using (public.my_role() is not null
         and (activity_id is null or exists (select 1 from public.activities a where a.id = activity_id)));

drop policy if exists account_files_insert on public.account_files;
create policy account_files_insert on public.account_files for insert to authenticated
  with check (public.can_write() and uploaded_by = auth.uid() and deleted_at is null);

-- Rename, change the type or remove (soft): the person who uploaded it, or a manager.
drop policy if exists account_files_update on public.account_files;
create policy account_files_update on public.account_files for update to authenticated
  using (public.can_write() and (uploaded_by = auth.uid() or public.is_manager()))
  with check (public.can_write());

drop trigger if exists account_files_audit on public.account_files;
create trigger account_files_audit after insert or update or delete on public.account_files for each row execute function public.audit();

-- Storage: anyone who can write may add files under accounts/<company>/<their own id>/.
-- Reading is already open to every signed-in user (policy sales_files_obj_read).
drop policy if exists sales_files_obj_insert_account_files on storage.objects;
create policy sales_files_obj_insert_account_files on storage.objects for insert to authenticated
  with check (
    bucket_id = 'sales-files'
    and public.can_write()
    and (storage.foldername(name))[1] = 'accounts'
    and (storage.foldername(name))[3] = auth.uid()::text
  );

-- Meeting notes (long, dictated). Any rep may add to them, like the note on an activity:
-- guard_activity_edit only locks the other columns.
alter table public.activities add column if not exists meeting_notes text;
alter table public.activities drop constraint if exists activities_meeting_notes_len;
alter table public.activities add constraint activities_meeting_notes_len check (meeting_notes is null or length(meeting_notes) <= 20000);

notify pgrst, 'reload schema';
