-- Businesses (what the reps work) and consumers (individual e-commerce customers) live in the same table
-- but never mix in the reps' lists.
alter table public.contacts add column if not exists audience text not null default 'business' check (audience in ('business', 'consumer'));
create index if not exists contacts_audience on public.contacts (audience) where deleted_at is null;
