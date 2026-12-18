-- GDWA member onboarding, work assignments, submissions and payment tracking
-- Apply in the gdwa-platform Supabase SQL Editor before using the new Work Centre.

create table if not exists public.gdwa_application_onboarding (
  application_id uuid primary key references public.opportunity_applications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  instructions text,
  completed_steps integer[] not null default '{}',
  onboarding_status text not null default 'not_started'
    check (onboarding_status in ('not_started','in_progress','completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.gdwa_work_assignments (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.opportunity_applications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  opportunity_id uuid references public.opportunities(id) on delete set null,
  title text not null,
  description text not null,
  requirements text,
  deadline date,
  currency text not null default 'USD',
  agreed_amount numeric(12,2),
  status text not null default 'assigned'
    check (status in ('assigned','in_progress','submitted','under_review','revision_requested','accepted','completed','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.gdwa_assignment_submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.gdwa_work_assignments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  submission_text text not null,
  attachment_url text,
  status text not null default 'submitted'
    check (status in ('submitted','under_review','accepted','revision_requested','rejected')),
  review_notes text,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create table if not exists public.gdwa_assignment_payments (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null unique references public.gdwa_work_assignments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  amount numeric(12,2) not null check (amount >= 0),
  currency text not null default 'USD',
  status text not null default 'pending'
    check (status in ('pending','processing','paid','failed','cancelled')),
  payment_reference text,
  payment_note text,
  paid_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists gdwa_onboarding_user_idx on public.gdwa_application_onboarding(user_id);
create index if not exists gdwa_assignments_user_idx on public.gdwa_work_assignments(user_id, created_at desc);
create index if not exists gdwa_submissions_assignment_idx on public.gdwa_assignment_submissions(assignment_id, submitted_at desc);
create index if not exists gdwa_payments_user_idx on public.gdwa_assignment_payments(user_id, updated_at desc);

create or replace function public.gdwa_work_is_admin()
returns boolean language sql stable security definer set search_path = public
as $$
  select exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin');
$$;

create or replace function public.gdwa_create_onboarding_for_approved_application()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    insert into public.gdwa_application_onboarding(application_id,user_id,instructions)
    values (
      new.id,
      new.user_id,
      'Your application has been approved. Sign in to GDWA, review the opportunity provider and its terms, complete the onboarding checklist, and wait for any specific assignment or further instructions. Approval alone is not a job offer or a guarantee of payment.'
    )
    on conflict (application_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists gdwa_application_approved_onboarding on public.opportunity_applications;
create trigger gdwa_application_approved_onboarding
after insert or update of status on public.opportunity_applications
for each row execute function public.gdwa_create_onboarding_for_approved_application();

alter table public.gdwa_application_onboarding enable row level security;
alter table public.gdwa_work_assignments enable row level security;
alter table public.gdwa_assignment_submissions enable row level security;
alter table public.gdwa_assignment_payments enable row level security;

drop policy if exists "Members and admins read onboarding" on public.gdwa_application_onboarding;
create policy "Members and admins read onboarding" on public.gdwa_application_onboarding
for select to authenticated using (user_id = auth.uid() or public.gdwa_work_is_admin());
drop policy if exists "Members update own onboarding checklist" on public.gdwa_application_onboarding;
create policy "Members update own onboarding checklist" on public.gdwa_application_onboarding
for update to authenticated using (user_id = auth.uid() or public.gdwa_work_is_admin())
with check (user_id = auth.uid() or public.gdwa_work_is_admin());

drop policy if exists "Members and admins read assignments" on public.gdwa_work_assignments;
create policy "Members and admins read assignments" on public.gdwa_work_assignments
for select to authenticated using (user_id = auth.uid() or public.gdwa_work_is_admin());
drop policy if exists "Admins manage assignments" on public.gdwa_work_assignments;
create policy "Admins manage assignments" on public.gdwa_work_assignments
for all to authenticated using (public.gdwa_work_is_admin()) with check (public.gdwa_work_is_admin());

drop policy if exists "Members and admins read submissions" on public.gdwa_assignment_submissions;
create policy "Members and admins read submissions" on public.gdwa_assignment_submissions
for select to authenticated using (user_id = auth.uid() or public.gdwa_work_is_admin());
drop policy if exists "Members submit own work" on public.gdwa_assignment_submissions;
create policy "Members submit own work" on public.gdwa_assignment_submissions
for insert to authenticated with check (
  user_id = auth.uid()
  and exists(select 1 from public.gdwa_work_assignments a where a.id = assignment_id and a.user_id = auth.uid())
);
drop policy if exists "Members update own submission and admins review" on public.gdwa_assignment_submissions;
drop policy if exists "Admins review submissions" on public.gdwa_assignment_submissions;
create policy "Admins review submissions" on public.gdwa_assignment_submissions
for update to authenticated using (public.gdwa_work_is_admin())
with check (public.gdwa_work_is_admin());

drop policy if exists "Members and admins read payments" on public.gdwa_assignment_payments;
create policy "Members and admins read payments" on public.gdwa_assignment_payments
for select to authenticated using (user_id = auth.uid() or public.gdwa_work_is_admin());
drop policy if exists "Admins manage payments" on public.gdwa_assignment_payments;
create policy "Admins manage payments" on public.gdwa_assignment_payments
for all to authenticated using (public.gdwa_work_is_admin()) with check (public.gdwa_work_is_admin());

-- Backfill onboarding rows for applications already approved before this migration.
insert into public.gdwa_application_onboarding(application_id,user_id,instructions)
select a.id,a.user_id,
  'Your application has been approved. Sign in to GDWA, review the opportunity provider and its terms, complete the onboarding checklist, and wait for any specific assignment or further instructions. Approval alone is not a job offer or a guarantee of payment.'
from public.opportunity_applications a
where a.status = 'approved'
on conflict (application_id) do nothing;

notify pgrst, 'reload schema';
