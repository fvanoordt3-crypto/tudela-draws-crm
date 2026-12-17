-- Show capture (Dec 2026): keep the photo of each scanned business card and the
-- photos of the paper show-book pages, so nothing written at the booth is lost.
-- Safe to run more than once.

-- 1. Private file storage for card photos and show-book pages (free plan: 1 GB, a card photo is ~150 KB).
insert into storage.buckets (id, name, public)
values ('contact-files', 'contact-files', false)
on conflict (id) do nothing;

drop policy if exists contact_files_read on storage.objects;
create policy contact_files_read on storage.objects for select to authenticated
  using (bucket_id = 'contact-files' and public.my_role() is not null);
drop policy if exists contact_files_insert on storage.objects;
create policy contact_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'contact-files' and public.can_write());
drop policy if exists contact_files_delete on storage.objects;
create policy contact_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'contact-files' and (owner = auth.uid() or public.is_manager()));

-- 2. Pages of the paper show book, photographed at the booth and typed up later.
create table if not exists public.show_pages (
  id uuid primary key default gen_random_uuid(),
  show_id uuid not null references public.trade_shows (id) on delete cascade,
  path text not null,
  taken_by uuid not null default auth.uid() references public.profiles (id),
  taken_at timestamptz not null default now(),
  done_at timestamptz,
  done_by uuid references public.profiles (id),
  leads_added int not null default 0
);
create index if not exists show_pages_show on public.show_pages (show_id, taken_at);
alter table public.show_pages enable row level security;

drop policy if exists show_pages_read on public.show_pages;
create policy show_pages_read on public.show_pages for select to authenticated using (public.my_role() is not null);
drop policy if exists show_pages_insert on public.show_pages;
create policy show_pages_insert on public.show_pages for insert to authenticated with check (public.can_write() and taken_by = auth.uid());
drop policy if exists show_pages_update on public.show_pages;
create policy show_pages_update on public.show_pages for update to authenticated using (public.can_write()) with check (public.can_write());
drop policy if exists show_pages_delete on public.show_pages;
create policy show_pages_delete on public.show_pages for delete to authenticated using (public.can_write() and (taken_by = auth.uid() or public.is_manager()));
