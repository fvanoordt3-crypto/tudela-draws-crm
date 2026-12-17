-- Email attachments (PR: attachments, Teams links, paced campaigns).
-- Reps can upload their own files (a flyer, a custom price list) to attach to an email or campaign.
-- Each user writes only inside attachments/<their user id>/ in the private sales-files bucket.
-- Reading is already allowed for every signed-in user (policy sales_files_obj_read), which the
-- send step needs to make the one-year download links. Managers keep full control as before.

drop policy if exists sales_files_obj_insert_own_attachments on storage.objects;
create policy sales_files_obj_insert_own_attachments on storage.objects for insert to authenticated
  with check (
    bucket_id = 'sales-files'
    and public.my_role() in ('admin', 'manager', 'rep')
    and (storage.foldername(name))[1] = 'attachments'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists sales_files_obj_delete_own_attachments on storage.objects;
create policy sales_files_obj_delete_own_attachments on storage.objects for delete to authenticated
  using (
    bucket_id = 'sales-files'
    and (storage.foldername(name))[1] = 'attachments'
    and (storage.foldername(name))[2] = auth.uid()::text
  );
