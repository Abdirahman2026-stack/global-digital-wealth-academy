-- GDWA Opportunity Verification Desk
-- Additive migration: preserves all existing opportunity records and workflows.

alter table public.opportunities
  add column if not exists provider_status text not null default 'unknown',
  add column if not exists provider_checked_at timestamptz,
  add column if not exists next_review_at timestamptz,
  add column if not exists deadline_timezone text,
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references auth.users(id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.opportunities'::regclass
      and conname = 'opportunities_provider_status_check'
  ) then
    alter table public.opportunities
      add constraint opportunities_provider_status_check
      check (provider_status in (
        'accepting', 'closed', 'withdrawn', 'inaccessible', 'conflicting', 'unknown'
      ));
  end if;
end
$$;

create index if not exists opportunities_next_review_at_idx
  on public.opportunities (next_review_at)
  where is_published = true and archived_at is null;

create index if not exists opportunities_archived_at_idx
  on public.opportunities (archived_at)
  where archived_at is not null;

create table if not exists public.opportunity_verification_events (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.opportunities(id) on delete cascade,
  reviewer_id uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz not null default now(),
  previous_verification_status text,
  new_verification_status text not null,
  provider_status text not null default 'unknown'
    check (provider_status in (
      'accepting', 'closed', 'withdrawn', 'inaccessible', 'conflicting', 'unknown'
    )),
  source_url text,
  application_url text,
  deadline_snapshot timestamptz,
  deadline_timezone text,
  evidence_url text,
  evidence_note text not null,
  action text not null default 'reviewed'
    check (action in (
      'reviewed', 'verified', 'unverified', 'suspended', 'archived',
      'restored', 'deadline_corrected', 'link_corrected', 'provider_contacted'
    )),
  created_at timestamptz not null default now()
);

create index if not exists opportunity_verification_events_opportunity_idx
  on public.opportunity_verification_events (opportunity_id, reviewed_at desc);

create index if not exists opportunity_verification_events_reviewer_idx
  on public.opportunity_verification_events (reviewer_id, reviewed_at desc);

alter table public.opportunity_verification_events enable row level security;

revoke all on public.opportunity_verification_events from anon;
revoke all on public.opportunity_verification_events from authenticated;
grant select, insert on public.opportunity_verification_events to authenticated;

drop policy if exists "GDWA admins can read opportunity verification history"
  on public.opportunity_verification_events;
create policy "GDWA admins can read opportunity verification history"
  on public.opportunity_verification_events
  for select to authenticated
  using ((select public.is_gdwa_admin()));

drop policy if exists "GDWA admins can record opportunity verification history"
  on public.opportunity_verification_events;
create policy "GDWA admins can record opportunity verification history"
  on public.opportunity_verification_events
  for insert to authenticated
  with check (
    (select public.is_gdwa_admin())
    and reviewer_id = (select auth.uid())
  );

comment on table public.opportunity_verification_events is
  'Append-only administrator audit history for GDWA opportunity provider verification checks.';
comment on column public.opportunities.provider_status is
  'Last provider-reported status; does not independently prove live availability.';
comment on column public.opportunities.deadline_timezone is
  'IANA timezone or explicit provider timezone label used to interpret the deadline.';
comment on column public.opportunities.next_review_at is
  'Scheduled time for the next administrator verification review.';
comment on column public.opportunities.archived_at is
  'When set, the opportunity is archived and must not be publicly displayed.';
