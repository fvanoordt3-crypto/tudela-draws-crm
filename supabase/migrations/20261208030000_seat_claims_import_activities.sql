-- When a rep joins and claims their sales seat, the timeline entries that were imported
-- for them (subject "Import: <file>") move to them along with their contacts.
create or replace function public.claim_sales_seat(p_key text, p_profile uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.sales_seats set profile_id = p_profile where key = p_key;
  update public.profiles p set territory = s.territory from public.sales_seats s
    where s.key = p_key and p.id = p_profile and p.territory is null and s.territory is not null;
  update public.activities a set owner_id = p_profile
    from public.contacts c
    where a.contact_id = c.id and c.custom ->> 'sales_manager' = p_key and c.custom ? 'seat_pending'
      and a.subject like 'Import:%';
  update public.contacts c set owner_id = p_profile, custom = c.custom - 'seat_pending'
    where c.custom ->> 'sales_manager' = p_key and c.custom ? 'seat_pending';
  update public.companies c set owner_id = p_profile, custom = c.custom - 'seat_pending'
    where c.custom ->> 'sales_manager' = p_key and c.custom ? 'seat_pending';
end $$;
revoke all on function public.claim_sales_seat(text, uuid) from public, anon, authenticated;
