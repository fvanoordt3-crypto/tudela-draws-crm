-- Demo data for showing the CRM (fictional people). Run AFTER the first user has signed in.
-- Everything is owned by the first admin. Remove with: delete from contacts where 'demo' = any(tags); delete from companies where name like '% (demo)';
do $$
declare
  me uuid := (select id from public.profiles order by created_at limit 1);
  c uuid; co uuid;
  r record;
begin
  if me is null then raise exception 'Sign in once before loading demo data'; end if;

  for r in select * from (values
    ('Valeria','Rojas','valeria.rojas@example.com','+51 987 111 201','LI','Miraflores','client','hot','@vale.rojas.surf','2 toallas felpa Golden Panic',129,'instagram',20),
    ('Diego','Fernández','diego.f@example.com','+51 987 111 202','LI','Barranco','client','warm','@diegofsurf','Polo Trippy Sun + Gorra Trippy Sun',118,'web',45),
    ('Camila','Quispe','camila.q@example.com','+51 987 111 203','LI','San Isidro','client','champion','@cami.q','3 polos (Golden Panic, Sunset Bowls, Piscinas Vision)',169,'whatsapp',12),
    ('Mateo','Vargas','mateo.v@example.com','+51 987 111 204','PI','Máncora','former_client','cold','@mateo.vargas','Toalla delgada Lobitos',79,'popup',210),
    ('Lucía','Torres','lucia.t@example.com','+51 987 111 205','LI','Punta Hermosa','client','warm','@lu.torres','Mouse pad XL Puerto Viejo',75,'instagram',150),
    ('Sebastián','Castro','seba.c@example.com','+51 987 111 206','LL','Huanchaco','client','hot','@seba.castro','2 mouse pads XL',135,'web',30),
    ('Andrea','Mendoza','andrea.m@example.com','+51 987 111 207','AR','Arequipa','lead','warm','@andreamendoza','',null,'instagram',0),
    ('Nicolás','Paredes','nico.p@example.com','+51 987 111 208','LI','Surco','client','warm','@nicoparedes','Toalla felpa INTI + Gorra Trippy Crab',118,'whatsapp',300),
    ('Fernanda','Silva','fer.silva@example.com','+51 987 111 209','CU','Cusco','lead','cold','@fer.silva','',null,'instagram',0),
    ('Joaquín','Ramos','joaquin.r@example.com','+51 987 111 210','LI','San Bartolo','client','champion','@joaco.ramos','2 toallas delgadas Mal Paso',149,'popup',60)
  ) as t(fn, ln, em, ph, prov, city, st, rel, ig, items, total, ch, days)
  loop
    insert into public.contacts (first_name, last_name, email, mobile, province, city, status, relationship, channel, lead_source, audience, owner_id, language, tags, custom)
    values (r.fn, r.ln, r.em, r.ph, r.prov, r.city, r.st, r.rel, 'consumer', r.ch, 'consumer', me, 'it', array['demo'], jsonb_build_object('instagram', r.ig))
    returning id into c;
    if r.total is not null then
      insert into public.purchases (contact_id, items, total, channel, purchased_on, created_by)
      values (c, r.items, r.total, case when r.ch = 'popup' then 'popup' else r.ch end, current_date - r.days, me);
    end if;
  end loop;

  -- B2B
  insert into public.companies (name, channel, city, province, country, owner_id) values ('Olas Surf School (demo)', 'surf_school', 'Punta Hermosa', 'LI', 'PE', me) returning id into co;
  insert into public.contacts (first_name, last_name, email, mobile, company_id, company_name, province, status, channel, audience, owner_id, language, tags, job_title)
    values ('Renzo', 'Gálvez', 'renzo@example.com', '+51 987 222 301', co, 'Olas Surf School (demo)', 'LI', 'lead', 'surf_school', 'business', me, 'it', array['demo'], 'Dueño') returning id into c;
  insert into public.deals (name, kind, stage, value, company_id, contact_id, owner_id, next_step) values ('Toallas con logo para alumnos', 'corporate_gift', 'proposal', 3450, co, c, me, 'Enviar mockup');

  insert into public.companies (name, channel, city, province, country, owner_id) values ('Hotel Costa Norte (demo)', 'hotel', 'Máncora', 'PI', 'PE', me) returning id into co;
  insert into public.contacts (first_name, last_name, email, company_id, company_name, province, status, channel, audience, owner_id, language, tags, job_title)
    values ('Gabriela', 'Núñez', 'gabriela@example.com', co, 'Hotel Costa Norte (demo)', 'PI', 'prospect', 'hotel', 'business', me, 'it', array['demo'], 'Gerente') returning id into c;
  insert into public.deals (name, kind, stage, value, company_id, contact_id, owner_id, next_step) values ('Mural en el lobby', 'mural', 'new', 8000, co, c, me, 'Visita al hotel');

  insert into public.companies (name, channel, city, province, country, owner_id) values ('Marca Cerveza Playa (demo)', 'brand', 'Lima', 'LI', 'PE', me) returning id into co;
  insert into public.contacts (first_name, last_name, email, company_id, company_name, province, status, channel, audience, owner_id, language, tags, job_title)
    values ('Martín', 'Salas', 'martin@example.com', co, 'Marca Cerveza Playa (demo)', 'LI', 'lead', 'brand', 'business', me, 'it', array['demo'], 'Brand manager') returning id into c;
  insert into public.deals (name, kind, stage, value, company_id, contact_id, owner_id, next_step) values ('Colección cápsula verano', 'brand_collab', 'sampling', 15000, co, c, me, 'Presentar 3 diseños');
end $$;
