-- Access rule tests. Run on a local PostgreSQL after supabase_stub.sql and the
-- migrations (see README). Each block raises an error if a rule is broken.
\set ON_ERROR_STOP on

-- Four people. The first sign-up becomes admin automatically.
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'joe@example.com', '{"full_name":"Joe"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'giulia@example.com', '{"full_name":"Giulia"}'),
  ('00000000-0000-0000-0000-0000000000c1', 'marco@example.com', '{"full_name":"Marco"}'),
  ('00000000-0000-0000-0000-0000000000d1', 'board@example.com', '{"full_name":"Board"}');

do $$ begin
  assert (select role from profiles where email = 'joe@example.com') = 'admin', 'first user should be admin';
  assert (select role from profiles where email = 'giulia@example.com') = 'rep', 'later users should be reps';
end $$;
update profiles set role = 'viewer' where email = 'board@example.com'; -- as superuser, setup only

-- Giulia (rep) creates a company, a contact and a private note.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
insert into companies (id, name, owner_id, channel, province, vat_number)
  values ('10000000-0000-0000-0000-000000000001', 'Salumificio Rossi S.r.l.', auth.uid(), 'specialty_retail', 'NY', '01114601006');
insert into contacts (id, first_name, last_name, email, phone, company_id, owner_id)
  values ('20000000-0000-0000-0000-000000000001', 'Franco', 'Venord', 'franco.venord@rossi.it', '+390521123456', '10000000-0000-0000-0000-000000000001', auth.uid());
insert into activities (type, body, private, contact_id, owner_id) values ('note', 'Prefers calls after 15:00', true, '20000000-0000-0000-0000-000000000001', auth.uid());
insert into activities (type, outcome, contact_id, owner_id) values ('call', 'reached', '20000000-0000-0000-0000-000000000001', auth.uid());
do $$ begin
  assert (select company_name from contacts where id = '20000000-0000-0000-0000-000000000001') = 'Salumificio Rossi S.r.l.', 'company name copied';
  assert (select last_contacted_at from contacts where id = '20000000-0000-0000-0000-000000000001') is not null, 'call sets last contacted';
  assert (select count(*) from find_similar_contacts('Franco', 'Venor')) = 1, 'similar name found while typing';
  assert (select reason from find_similar_contacts('X', 'Y', 'FRANCO.VENORD@rossi.it')) = 'email', 'same email found';
  assert (select count(*) from search_all('venord')) >= 1, 'search finds the contact';
  assert (select count(*) from search_all('rossi')) >= 1, 'search finds the company';
end $$;
-- A rep cannot give herself a new role.
do $$ begin
  begin
    update profiles set role = 'admin' where id = auth.uid();
    raise exception 'rep changed own role';
  exception when raise_exception then
    if sqlerrm = 'rep changed own role' then raise; end if;
  end;
end $$;
commit;

-- Marco (another rep) sees the contact and who owns it, but not the private note, and cannot edit it.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c1';
do $$ declare n int; begin
  assert (select count(*) from contacts) = 1, 'other reps can see the contact exists';
  assert (select count(*) from activities where private) = 0, 'private note hidden from other reps';
  assert (select count(*) from activities where not private) = 1, 'call visible to the team';
  update contacts set first_name = 'Hacked' where id = '20000000-0000-0000-0000-000000000001';
  get diagnostics n = row_count;
  assert n = 0, 'other rep cannot edit';
  assert (select count(*) from audit_log) = 0, 'reps cannot read the audit log';
end $$;
-- Marco cannot create a contact in Giulia's name.
do $$ begin
  begin
    insert into contacts (first_name, last_name, owner_id) values ('Fake', 'Owner', '00000000-0000-0000-0000-0000000000b1');
    raise exception 'rep created record for someone else';
  exception when insufficient_privilege then null;
  end;
end $$;
-- Duplicate email is blocked by the database.
do $$ begin
  begin
    insert into contacts (first_name, last_name, email, owner_id) values ('Franco', 'V', 'franco.venord@rossi.it', auth.uid());
    raise exception 'duplicate email accepted';
  exception when unique_violation then null;
  end;
end $$;
-- Marco records that he also knows Franco and raises an ownership question.
insert into contact_known_by (contact_id, user_id) values ('20000000-0000-0000-0000-000000000001', auth.uid());
insert into ownership_conflicts (contact_id, claimed_by, current_owner) values ('20000000-0000-0000-0000-000000000001', auth.uid(), '00000000-0000-0000-0000-0000000000b1');
commit;

-- Viewer (leadership) reads but cannot write.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
do $$ begin
  assert (select count(*) from contacts) = 1, 'viewer can read';
  begin
    insert into contacts (first_name, last_name, owner_id) values ('No', 'Way', auth.uid());
    raise exception 'viewer wrote';
  exception when insufficient_privilege then null;
  end;
end $$;
commit;

-- Admin sees everything, edits anyone's record, reads the audit log, reassigns records.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ declare n int; begin
  assert (select count(*) from activities) = 2, 'admin sees private notes';
  update contacts set relationship = 'warm' where id = '20000000-0000-0000-0000-000000000001';
  get diagnostics n = row_count;
  assert n = 1, 'admin can edit';
  assert (select count(*) from audit_log where table_name = 'contacts' and action = 'update' and new_values ? 'relationship') = 1, 'change logged';
  assert (select count(*) from ownership_conflicts where status = 'open') = 1, 'manager sees the conflict';
  assert reassign_records('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000c1') = 1, 'bulk reassign';
  assert (select owner_id from contacts) = '00000000-0000-0000-0000-0000000000c1', 'new owner set';
end $$;
-- Admin can deactivate a user; data stays.
update profiles set active = false where email = 'giulia@example.com';
commit;

-- A deactivated user sees nothing.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
do $$ begin
  assert (select count(*) from contacts) = 0, 'deactivated user locked out';
end $$;
commit;

\echo 'All access rule tests passed'

-- Any active rep can report a bounce on a contact owned by someone else.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ begin
  assert (select count(*) from mark_email_bounced('FRANCO.VENORD@rossi.it')) = 1, 'bounce marked';
  assert (select email_status from contacts where email = 'franco.venord@rossi.it') = 'bounced', 'status bounced';
end $$;
commit;
\echo 'Bounce test passed'

-- Trade shows: any rep plans a show; the lead captured there links to it; another rep cannot edit it.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c1';
insert into trade_shows (id, name, city, state, starts_on, booth_cost, hotel_nights, hotel_cost, owner_id)
  values ('30000000-0000-0000-0000-000000000001', 'Winter Fancy Food', 'San Francisco', 'CA', '2027-01-18', 1000, 3, 500, auth.uid());
insert into contacts (first_name, last_name, status, channel, province, trade_show_id, lead_source, owner_id)
  values ('Booth', 'Visitor', 'lead', 'food_service', 'WA', '30000000-0000-0000-0000-000000000001', 'trade_fair', auth.uid());
insert into activities (type, contact_id, owner_id) select 'ride_along', id, auth.uid() from contacts where last_name = 'Visitor';
do $$ begin
  assert (select count(*) from contacts where trade_show_id = '30000000-0000-0000-0000-000000000001') = 1, 'lead linked to show';
  assert (select status from contacts where last_name = 'Visitor') = 'lead', 'new status values accepted';
end $$;
commit;
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
do $$ declare n int; begin
  assert (select count(*) from trade_shows) = 1, 'viewer sees shows';
  update trade_shows set booth_cost = 0;
  get diagnostics n = row_count;
  assert n = 0, 'viewer cannot edit a show';
end $$;
commit;
\echo 'Trade show test passed'
