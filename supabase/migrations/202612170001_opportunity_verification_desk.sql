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


-- Atomically update the opportunity review fields and append an immutable audit event.
create or replace function public.record_opportunity_verification_review(
  p_opportunity_id uuid,
  p_verification_status text,
  p_provider_status text,
  p_deadline_timezone text,
  p_next_review_at timestamptz,
  p_evidence_url text,
  p_evidence_note text,
  p_action text,
  p_unpublish boolean default false
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_previous_status text;
  v_source_url text;
  v_application_url text;
  v_deadline timestamptz;
  v_event_id uuid;
begin
  if auth.uid() is null or not public.is_gdwa_admin() then
    raise exception 'Administrator access is required'
      using errcode = '42501';
  end if;

  if p_verification_status not in ('verified', 'unverified', 'expired', 'rejected') then
    raise exception 'Invalid verification status';
  end if;

  if p_provider_status not in ('accepting', 'closed', 'withdrawn', 'inaccessible', 'conflicting', 'unknown') then
    raise exception 'Invalid provider status';
  end if;

  if p_action not in (
    'reviewed', 'verified', 'unverified', 'suspended', 'archived',
    'restored', 'deadline_corrected', 'link_corrected', 'provider_contacted'
  ) then
    raise exception 'Invalid review action';
  end if;

  if length(trim(coalesce(p_evidence_note, ''))) < 8 then
    raise exception 'Add a meaningful verification note before saving';
  end if;

  select verification_status, source_url, application_url, deadline
    into v_previous_status, v_source_url, v_application_url, v_deadline
    from public.opportunities
    where id = p_opportunity_id
    for update;

  if not found then
    raise exception 'Opportunity not found';
  end if;

  update public.opportunities
    set verification_status = p_verification_status,
        provider_status = p_provider_status,
        provider_checked_at = now(),
        next_review_at = p_next_review_at,
        deadline_timezone = nullif(trim(coalesce(p_deadline_timezone, '')), ''),
        verified_at = case when p_verification_status = 'verified' then now() else null end,
        verification_notes = trim(p_evidence_note),
        is_published = case when p_unpublish then false else is_published end,
        updated_at = now()
    where id = p_opportunity_id;

  insert into public.opportunity_verification_events (
    opportunity_id, reviewer_id, previous_verification_status,
    new_verification_status, provider_status, source_url, application_url,
    deadline_snapshot, deadline_timezone, evidence_url, evidence_note, action
  ) values (
    p_opportunity_id, auth.uid(), v_previous_status,
    p_verification_status, p_provider_status, v_source_url, v_application_url,
    v_deadline, nullif(trim(coalesce(p_deadline_timezone, '')), ''),
    nullif(trim(coalesce(p_evidence_url, '')), ''), trim(p_evidence_note), p_action
  )
  returning id into v_event_id;

  return v_event_id;
end;
$$;

revoke all on function public.record_opportunity_verification_review(
  uuid, text, text, text, timestamptz, text, text, text, boolean
) from public, anon;
grant execute on function public.record_opportunity_verification_review(
  uuid, text, text, text, timestamptz, text, text, text, boolean
) to authenticated;
