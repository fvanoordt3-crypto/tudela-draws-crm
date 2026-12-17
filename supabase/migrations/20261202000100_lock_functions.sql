-- Tighten who may call database functions through the API (Supabase security advisor).
-- Trigger functions are never called directly. Role helpers and app functions are
-- for signed-in users only, never for anonymous visitors.

revoke execute on function public.audit() from public, anon, authenticated;
revoke execute on function public.guard_profile_update() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.touch_last_contacted() from public, anon, authenticated;
revoke execute on function public.stamp_row() from public, anon, authenticated;
revoke execute on function public.sync_contact_company_name() from public, anon, authenticated;

revoke execute on function public.my_role() from public, anon;
revoke execute on function public.is_manager() from public, anon;
revoke execute on function public.can_write() from public, anon;
revoke execute on function public.mark_email_bounced(text) from public, anon;
revoke execute on function public.find_similar_contacts(text, text, text, text, text) from public, anon;
revoke execute on function public.search_all(text) from public, anon;
revoke execute on function public.reassign_records(uuid, uuid) from public, anon;

grant execute on function public.my_role() to authenticated;
grant execute on function public.is_manager() to authenticated;
grant execute on function public.can_write() to authenticated;
