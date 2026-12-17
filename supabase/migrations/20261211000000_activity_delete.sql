-- Let people remove an activity logged by mistake: their own, or anyone's for managers/admins.
-- (Editing was already allowed by activities_update.) Every delete stays in the audit log.
drop policy if exists activities_delete on public.activities;
create policy activities_delete on public.activities for delete to authenticated
  using (public.can_write() and (owner_id = auth.uid() or public.is_manager()));
