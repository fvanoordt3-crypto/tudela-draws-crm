-- Email signatures (16 Dec 2026): each rep saves theirs once in Settings; the CRM adds it under every email
-- it sends from their mailbox. One row per person, only they can see or change it.
-- The logo lives in a public picture folder so the customer's mail app can show it.

create table if not exists public.email_signatures (
  user_id uuid primary key references auth.users (id) on delete cascade,
  html text not null default '' check (length(html) <= 30000),
  enabled boolean not null default true,
  logo_url text check (logo_url is null or logo_url ~* '^https://'),
  logo_width int not null default 170 check (logo_width between 40 and 400),
  updated_at timestamptz not null default now()
);

alter table public.email_signatures enable row level security;

drop policy if exists email_signatures_own on public.email_signatures;
create policy email_signatures_own on public.email_signatures for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.email_signatures to authenticated;

-- Logo pictures: public to read (emails show them), each person writes only in their own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('email-signatures', 'email-signatures', true, 1048576, array['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists email_signatures_obj_insert on storage.objects;
create policy email_signatures_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'email-signatures' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists email_signatures_obj_update on storage.objects;
create policy email_signatures_obj_update on storage.objects for update to authenticated
  using (bucket_id = 'email-signatures' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists email_signatures_obj_delete on storage.objects;
create policy email_signatures_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'email-signatures' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists email_signatures_obj_read on storage.objects;
create policy email_signatures_obj_read on storage.objects for select to authenticated
  using (bucket_id = 'email-signatures' and (storage.foldername(name))[1] = auth.uid()::text);
