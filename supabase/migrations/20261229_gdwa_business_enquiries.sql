-- GDWA client services and corporate partnership enquiry workflows
-- Created: 2026-12-29
-- These tables store new submissions only; existing opportunities, member applications,
-- assignments, submissions, certificates and payment records are not modified.

create table if not exists public.gdwa_partner_enquiries (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  contact_name text not null check (char_length(btrim(contact_name)) between 2 and 120),
  organisation_name text not null check (char_length(btrim(organisation_name)) between 2 and 180),
  email text not null check (char_length(btrim(email)) <= 254),
  website_url text,
  country text not null default 'Not specified',
  collaboration_areas text[] not null default '{}',
  message text not null check (char_length(btrim(message)) between 20 and 4000),
  status text not null default 'submitted' check (status in ('submitted','reviewing','contacted','approved','declined','closed')),
  admin_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.gdwa_client_requests (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  contact_name text not null check (char_length(btrim(contact_name)) between 2 and 120),
  organisation_name text,
  email text not null check (char_length(btrim(email)) <= 254),
  country text not null default 'Not specified',
  service_category text not null check (service_category in ('Graphic design & branding','Content & documents','Social media management','Virtual assistance','Data & AI services','Website & digital support','Research & information management','Other')),
  project_title text not null check (char_length(btrim(project_title)) between 3 and 180),
  project_description text not null check (char_length(btrim(project_description)) between 20 and 5000),
  budget_range text not null default 'To be discussed' check (budget_range in ('Under USD 50','USD 50–200','USD 201–500','USD 501–1,000','Above USD 1,000','To be discussed')),
  currency text not null default 'USD' check (currency in ('USD','KES','EUR','GBP')),
  preferred_timeline text not null default 'Flexible' check (preferred_timeline in ('Urgent (within 7 days)','2–4 weeks','1–2 months','Flexible')),
  status text not null default 'submitted' check (status in ('submitted','reviewing','quotation_preparing','quoted','accepted','declined','in_progress','completed','cancelled')),
  admin_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists gdwa_partner_enquiries_created_by_idx on public.gdwa_partner_enquiries(created_by, created_at desc);
create index if not exists gdwa_partner_enquiries_status_idx on public.gdwa_partner_enquiries(status, created_at desc);
create index if not exists gdwa_client_requests_created_by_idx on public.gdwa_client_requests(created_by, created_at desc);
create index if not exists gdwa_client_requests_status_idx on public.gdwa_client_requests(status, created_at desc);

alter table public.gdwa_partner_enquiries enable row level security;
alter table public.gdwa_client_requests enable row level security;

-- Supabase projects may grant broad default privileges on new public tables.
-- Remove them explicitly, then grant only the operations used by the application.
revoke all on table public.gdwa_partner_enquiries from anon, authenticated;
revoke all on table public.gdwa_client_requests from anon, authenticated;
grant select, insert, update on table public.gdwa_partner_enquiries to authenticated;
grant select, insert, update on table public.gdwa_client_requests to authenticated;

drop policy if exists "Members view own partner enquiries or GDWA admins view all" on public.gdwa_partner_enquiries;
create policy "Members view own partner enquiries or GDWA admins view all"
on public.gdwa_partner_enquiries for select to authenticated
using ((select auth.uid()) = created_by or (select public.is_gdwa_admin()));

drop policy if exists "Members submit own partner enquiries" on public.gdwa_partner_enquiries;
create policy "Members submit own partner enquiries"
on public.gdwa_partner_enquiries for insert to authenticated
with check ((select auth.uid()) = created_by);

drop policy if exists "GDWA admins update partner enquiries" on public.gdwa_partner_enquiries;
create policy "GDWA admins update partner enquiries"
on public.gdwa_partner_enquiries for update to authenticated
using ((select public.is_gdwa_admin()))
with check ((select public.is_gdwa_admin()));

drop policy if exists "Members view own client requests or GDWA admins view all" on public.gdwa_client_requests;
create policy "Members view own client requests or GDWA admins view all"
on public.gdwa_client_requests for select to authenticated
using ((select auth.uid()) = created_by or (select public.is_gdwa_admin()));

drop policy if exists "Members submit own client requests" on public.gdwa_client_requests;
create policy "Members submit own client requests"
on public.gdwa_client_requests for insert to authenticated
with check ((select auth.uid()) = created_by);

drop policy if exists "GDWA admins update client requests" on public.gdwa_client_requests;
create policy "GDWA admins update client requests"
on public.gdwa_client_requests for update to authenticated
using ((select public.is_gdwa_admin()))
with check ((select public.is_gdwa_admin()));
