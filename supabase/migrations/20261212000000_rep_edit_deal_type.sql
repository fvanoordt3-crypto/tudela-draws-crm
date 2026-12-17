-- 10 Dec 2026 walkthrough fixes.
-- 1) Reps may edit contacts and companies they added, that were handed to them by name
--    (custom.assigned_to), or that sit in one of their territory states (the person's own state,
--    or the account's state when the person has none). They may also hand such a record to another
--    rep. Only admins/managers may change who ADDED a record (owner_id) or archive someone else's.
-- 2) Deals get a "deal type": private label, Tudela Draws brand or mixed. The value stays one number.
-- Safe to run more than once.

create or replace function public.rep_can_edit(p_owner uuid, p_custom jsonb, p_province text, p_company uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.my_role() = 'rep' and (
    p_owner = auth.uid()
    or coalesce(p_custom ->> 'assigned_to', '') = auth.uid()::text
    or coalesce(nullif(upper(trim(coalesce(p_province, ''))), ''),
                (select nullif(upper(trim(coalesce(co.province, ''))), '') from public.companies co where co.id = p_company))
       = any (string_to_array(replace(upper(coalesce((select pr.territory from public.profiles pr where pr.id = auth.uid()), '')), ' ', ''), ','))
  )
$$;
revoke execute on function public.rep_can_edit(uuid, jsonb, text, uuid) from public, anon;
grant execute on function public.rep_can_edit(uuid, jsonb, text, uuid) to authenticated;

drop policy if exists contacts_update on public.contacts;
create policy contacts_update on public.contacts for update to authenticated
  using (public.can_write() and (owner_id = auth.uid() or public.is_manager() or public.rep_can_edit(owner_id, custom, province, company_id)))
  with check (public.can_write());

drop policy if exists companies_update on public.companies;
create policy companies_update on public.companies for update to authenticated
  using (public.can_write() and (owner_id = auth.uid() or public.is_manager() or public.rep_can_edit(owner_id, custom, province, null)))
  with check (public.can_write());

-- The looser update rule above must not let a rep take over or archive a colleague's record.
create or replace function public.guard_record_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Server jobs and the SQL editor (no signed-in user) and managers are not limited.
  if auth.uid() is null or public.is_manager() then return new; end if;
  -- A rep joining the CRM claims the records held for their seat.
  if new.owner_id is distinct from old.owner_id and not (coalesce(old.custom, '{}'::jsonb) ? 'seat_pending') then
    raise exception 'Only a manager can change who added a record';
  end if;
  if new.deleted_at is distinct from old.deleted_at and old.owner_id is distinct from auth.uid() then
    raise exception 'Only the person who added it or a manager can archive this';
  end if;
  return new;
end $$;

drop trigger if exists contacts_guard_owner on public.contacts;
create trigger contacts_guard_owner before update on public.contacts for each row execute function public.guard_record_owner();
drop trigger if exists companies_guard_owner on public.companies;
create trigger companies_guard_owner before update on public.companies for each row execute function public.guard_record_owner();

alter table public.deals add column if not exists deal_type text;
alter table public.deals drop constraint if exists deals_deal_type_check;
alter table public.deals add constraint deals_deal_type_check check (deal_type is null or deal_type in ('private_label', 'maestri_brand', 'mixed'));

notify pgrst, 'reload schema';
