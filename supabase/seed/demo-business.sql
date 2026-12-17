-- Demo B2B accounts, deals, service projects, fairs and brand links (fake people and phones).
-- Run after demo-consumers.sql. Loaded on the demo database on 2026-12-17.
-- Remove later: delete rows tagged 'demo' in contacts and the companies / projects / fairs named below.
do $$
declare o uuid := (select id from public.profiles where role='admin' order by created_at limit 1);
  c1 uuid; c2 uuid; c3 uuid; c4 uuid; c5 uuid; c6 uuid; c7 uuid; c8 uuid; b1 uuid; b2 uuid; b3 uuid;
  p1 uuid; p2 uuid; p3 uuid; p4 uuid; p5 uuid; p6 uuid; p7 uuid; p8 uuid;
  s1 uuid; s2 uuid; s3 uuid;
begin
  insert into companies (name, channel, account_type, city, province, owner_id) values ('La Ola Surf Shop', 'surf_shop', 'customer', 'Punta Hermosa', 'LI', o) returning id into c1;
  insert into companies (name, channel, account_type, city, province, owner_id) values ('Tabla Norte Surf Store', 'surf_shop', 'prospect', 'Máncora', 'PI', o) returning id into c2;
  insert into companies (name, channel, account_type, city, province, owner_id) values ('Hotel Arena Blanca', 'hotel', 'customer', 'Máncora', 'PI', o) returning id into c3;
  insert into companies (name, channel, account_type, city, province, owner_id) values ('Café Malecón', 'other', 'prospect', 'Barranco', 'LI', o) returning id into c4;
  insert into companies (name, channel, account_type, city, province, owner_id) values ('Agencia Brava Creativos', 'corporate', 'customer', 'San Isidro', 'LI', o) returning id into c5;
  insert into companies (name, channel, account_type, city, province, owner_id) values ('Escuela de Surf Huanchaco Waves', 'surf_school', 'prospect', 'Huanchaco', 'LL', o) returning id into c6;
  insert into companies (name, channel, account_type, city, province, owner_id) values ('Hostal Paracas Viento', 'hotel', 'prospect', 'Paracas', 'IC', o) returning id into c7;
  insert into companies (name, channel, account_type, city, province, owner_id) values ('Cevichería Punta Sal', 'other', 'customer', 'Miraflores', 'LI', o) returning id into c8;
  insert into companies (name, channel, account_type, city, province, owner_id, website) values ('Billabong Perú', 'brand', 'partner', 'Lima', 'LI', o, 'billabong.com') returning id into b1;
  insert into companies (name, channel, account_type, city, province, owner_id, website) values ('Volcom Perú', 'brand', 'prospect', 'Lima', 'LI', o, 'volcom.com') returning id into b2;
  insert into companies (name, channel, account_type, city, province, owner_id) values ('Mis Olas', 'brand', 'prospect', 'Lima', 'LI', o) returning id into b3;

  insert into contacts (first_name,last_name,job_title,mobile,email,company_id,company_name,city,province,audience,status,channel,owner_id,tags,language) values ('Diego','Arrieta','Dueño','+51 981 220 145','diego@laolasurf.pe',c1,'La Ola Surf Shop','Punta Hermosa','LI','business','client','surf_shop',o,array['demo'],'it') returning id into p1;
  insert into contacts (first_name,last_name,job_title,mobile,company_id,company_name,city,province,audience,status,channel,owner_id,tags,language) values ('Milagros','Zapata','Administradora','+51 973 410 228',c2,'Tabla Norte Surf Store','Máncora','PI','business','lead','surf_shop',o,array['demo'],'it') returning id into p2;
  insert into contacts (first_name,last_name,job_title,mobile,email,company_id,company_name,city,province,audience,status,channel,owner_id,tags,language) values ('Ricardo','Montes','Gerente general','+51 994 510 336','rmontes@arenablanca.pe',c3,'Hotel Arena Blanca','Máncora','PI','business','client','hotel',o,array['demo'],'it') returning id into p3;
  insert into contacts (first_name,last_name,job_title,mobile,company_id,company_name,city,province,audience,status,channel,owner_id,tags,language) values ('Fabiola','Ríos','Socia','+51 962 118 904',c4,'Café Malecón','Barranco','LI','business','lead','other',o,array['demo'],'it') returning id into p4;
  insert into contacts (first_name,last_name,job_title,mobile,email,company_id,company_name,city,province,audience,status,channel,owner_id,tags,language) values ('Martina','Cáceres','Directora de cuentas','+51 987 330 512','martina@bravacreativos.pe',c5,'Agencia Brava Creativos','San Isidro','LI','business','client','corporate',o,array['demo'],'it') returning id into p5;
  insert into contacts (first_name,last_name,job_title,mobile,company_id,company_name,city,province,audience,status,channel,owner_id,tags,language) values ('Joel','Asmat','Instructor jefe','+51 948 772 019',c6,'Escuela de Surf Huanchaco Waves','Huanchaco','LL','business','prospect','surf_school',o,array['demo'],'it') returning id into p6;
  insert into contacts (first_name,last_name,job_title,mobile,company_id,company_name,city,province,audience,status,channel,owner_id,tags,language) values ('Carolina','Wong','Dueña','+51 956 801 233',c7,'Hostal Paracas Viento','Paracas','IC','business','prospect','hotel',o,array['demo'],'it') returning id into p7;
  insert into contacts (first_name,last_name,job_title,mobile,company_id,company_name,city,province,audience,status,channel,owner_id,tags,language) values ('Jorge','Sialer','Chef y dueño','+51 991 402 377',c8,'Cevichería Punta Sal','Miraflores','LI','business','client','other',o,array['demo'],'it') returning id into p8;

  insert into deals (name, kind, stage, value, expected_close, company_id, contact_id, owner_id, next_step, next_step_at, temperature, deal_type) values
   ('Reposición toallas verano 2027', 'wholesale', 'proposal', 2400, '2026-12-28', c1, p1, o, 'Confirmar mix de diseños', '2026-12-19', 'hot', 'maestri_brand'),
   ('Toallas y gorras en consignación', 'wholesale', 'new', 1800, '2027-01-15', c2, p2, o, 'Enviar catálogo mayorista', '2026-12-18', 'mild', 'maestri_brand'),
   ('Toallas para huéspedes con arte Tudela', 'corporate_gift', 'sampling', 5200, '2027-01-10', c3, p3, o, 'Llevar muestra de felpa', '2026-12-20', 'hot', 'mixed'),
   ('Regalos de fin de año para clientes de la agencia', 'corporate_gift', 'won', 3900, '2026-12-05', c5, p5, o, null, null, null, 'maestri_brand'),
   ('Polos para alumnos de la escuela', 'corporate_gift', 'new', 2100, '2027-02-01', c6, p6, o, 'Llamar a Joel', '2026-12-22', 'cold', 'private_label');
  update deals set closed_at = '2026-12-05' where name = 'Regalos de fin de año para clientes de la agencia';

  insert into service_projects (name, kind, stage, value, deposit, due_date, location, company_id, contact_id, owner_id, notes) values
   ('Mural fachada Café Malecón', 'mural', 'brief', 6500, null, '2027-02-15', 'Barranco, Lima', c4, p4, o, 'Pared de 6 x 3 m. Quieren olas y atardecer.'),
   ('Mural lobby Hotel Arena Blanca', 'mural', 'proposal', 9800, null, '2027-01-30', 'Máncora, Piura', c3, p3, o, 'Boceto enviado el 12 de diciembre.'),
   ('Mural terraza Cevichería Punta Sal', 'mural', 'production', 7200, 3600, '2026-12-23', 'Miraflores, Lima', c8, p8, o, 'Pintando esta semana.'),
   ('Licencia de arte para campaña de verano', 'licensing', 'deposit', 8000, 4000, '2027-01-08', null, c5, p5, o, 'Uso de "Golden Panic" en redes por 6 meses.'),
   ('Colección cápsula invierno', 'brand_collab', 'brief', 15000, null, '2027-05-01', null, b2, null, o, 'Idea para proponer a Volcom.'),
   ('Tabla pintada a mano para sorteo', 'custom_art', 'delivered', 1500, 750, '2026-11-20', null, c1, p1, o, 'Entregada y cobrada.'),
   ('Toallas con logo para hostal', 'corporate_gift', 'proposal', 3200, null, '2027-01-20', 'Paracas, Ica', c7, p7, o, null),
   ('Colección Chasing Moments', 'brand_collab', 'delivered', 18000, 9000, '2024-12-10', null, b1, null, o, 'Colaboración lanzada en diciembre de 2024.');

  update collaborations set company_id = b1 where brand = 'Billabong';
  update collaborations set company_id = b2 where brand = 'Volcom';
  update collaborations set company_id = b3 where brand = 'Mis Olas';

  insert into trade_shows (name, kind, city, state, starts_on, ends_on, booth_cost, owner_id, attendees, notes) values ('Lima Design Week', 'national', 'Lima', 'LI', '2026-11-18', '2026-11-29', 600, o, array[o], 'Stand compartido.') returning id into s1;
  insert into trade_shows (name, kind, city, state, starts_on, ends_on, booth_cost, owner_id, attendees) values ('Feria del Patio MALI (Navidad)', 'regional', 'Cercado de Lima', 'LI', '2026-12-04', '2026-12-06', 450, o, array[o]) returning id into s2;
  insert into trade_shows (name, kind, city, state, starts_on, ends_on, booth_cost, owner_id, attendees) values ('Feria Navideña Jockey', 'regional', 'Santiago de Surco, Lima', 'LI', '2026-12-15', '2026-12-26', 900, o, array[o]) returning id into s3;
  update contacts set trade_show_id = s1 where id in (p4, p5);
  update contacts set trade_show_id = s2 where 'demo' = any(tags) and audience='consumer' and lead_source='popup' and city in ('Chiclayo','San Isidro');
  update contacts set trade_show_id = s3 where full_name in ('Andrea León','Santiago Chávez','Emilio Paredes');
end $$;
