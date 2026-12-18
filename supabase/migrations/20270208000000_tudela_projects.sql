-- Tudela, 18 Dec: one "Proyectos" pipeline for everything that is not a product sale
-- (brand collabs, murals, licensing, commissions, service requests), each linked to a company.
-- Stages: Solicitud -> Cotización -> Confirmado -> Entregado -> Cobrado (or Perdido).
-- The old Colaboraciones list is moved into it.

alter table public.service_projects drop constraint if exists service_projects_stage_check;
update public.service_projects set stage = case stage
  when 'brief' then 'request' when 'proposal' then 'quote' when 'deposit' then 'confirmed' when 'production' then 'confirmed' else stage end;
alter table public.service_projects add constraint service_projects_stage_check
  check (stage in ('request', 'quote', 'confirmed', 'delivered', 'paid', 'lost'));
alter table public.service_projects alter column stage set default 'request';

alter table public.service_projects drop constraint if exists service_projects_kind_check;
alter table public.service_projects add constraint service_projects_kind_check
  check (kind in ('mural', 'brand_collab', 'licensing', 'custom_art', 'corporate_gift', 'service', 'other'));

insert into public.service_projects (name, kind, stage, company_id, contact_id, notes, due_date, owner_id)
select c.brand || coalesce(' · ' || c.collection, ''), 'brand_collab',
  case c.status when 'done' then 'paid' when 'active' then 'confirmed' when 'talking' then 'quote' when 'paused' then 'lost' else 'request' end,
  c.company_id, c.contact_id,
  nullif(concat_ws(E'\n', c.notes, 'Productos: ' || c.products, 'Instagram: ' || c.instagram, c.link), ''),
  case when c.year is not null then make_date(c.year, 12, 31) end,
  coalesce(c.created_by, (select p.id from public.profiles p where p.role = 'admin' order by p.created_at limit 1))
from public.collaborations c
where c.deleted_at is null
  and not exists (select 1 from public.service_projects s where s.kind = 'brand_collab' and lower(s.name) = lower(c.brand || coalesce(' · ' || c.collection, '')));
