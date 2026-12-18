-- GDWA provider onboarding and opportunity submission workflow
create table if not exists public.gdwa_provider_submissions (
 id uuid primary key default gen_random_uuid(),
 provider_user_id uuid not null references auth.users(id) on delete cascade,
 organisation_name text not null check (char_length(organisation_name) between 2 and 180),
 contact_name text not null check (char_length(contact_name) between 2 and 140),
 contact_email text not null check (char_length(contact_email) between 5 and 254),
 contact_phone text,
 organisation_website text,
 organisation_type text not null default 'other' check (organisation_type in ('employer','nonprofit','government','educational','recruitment_agency','platform','other')),
 opportunity_title text not null check (char_length(opportunity_title) between 4 and 220),
 opportunity_type text not null default 'job' check (opportunity_type in ('job','internship','scholarship','training','funding','project','volunteering','other')),
 category text,
 country text not null default 'Worldwide',
 description text not null check (char_length(description) between 40 and 12000),
 eligibility_notes text,
 application_url text not null,
 official_source_url text not null,
 deadline timestamptz,
 fee_disclosure text not null default 'No fee stated; provider must confirm all costs and disclose them clearly.',
 provider_evidence text,
 status text not null default 'submitted' check (status in ('submitted','screening','needs_information','approved','rejected','withdrawn')),
 admin_notes text,
 reviewed_by uuid references auth.users(id),
 reviewed_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table if not exists public.gdwa_provider_submission_events (
 id uuid primary key default gen_random_uuid(),
 submission_id uuid not null references public.gdwa_provider_submissions(id) on delete cascade,
 actor_user_id uuid references auth.users(id),
 event_type text not null check (event_type in ('submitted','status_changed','admin_note','provider_updated')),
 from_status text,
 to_status text,
 note text,
 created_at timestamptz not null default now()
);
create index if not exists gdwa_provider_submissions_provider_created_idx on public.gdwa_provider_submissions(provider_user_id,created_at desc);
create index if not exists gdwa_provider_submissions_status_created_idx on public.gdwa_provider_submissions(status,created_at desc);
create index if not exists gdwa_provider_submission_events_submission_created_idx on public.gdwa_provider_submission_events(submission_id,created_at desc);
alter table public.gdwa_provider_submissions enable row level security;
alter table public.gdwa_provider_submission_events enable row level security;
revoke all on public.gdwa_provider_submissions,public.gdwa_provider_submission_events from anon;
grant select,insert,update on public.gdwa_provider_submissions to authenticated;
grant select on public.gdwa_provider_submission_events to authenticated;
drop policy if exists gdwa_provider_submissions_provider_insert on public.gdwa_provider_submissions;
create policy gdwa_provider_submissions_provider_insert on public.gdwa_provider_submissions for insert to authenticated with check (provider_user_id=auth.uid() and status='submitted' and reviewed_by is null and reviewed_at is null);
drop policy if exists gdwa_provider_submissions_provider_select on public.gdwa_provider_submissions;
create policy gdwa_provider_submissions_provider_select on public.gdwa_provider_submissions for select to authenticated using (provider_user_id=auth.uid() or public.is_gdwa_admin());
drop policy if exists gdwa_provider_submissions_admin_manage on public.gdwa_provider_submissions;
create policy gdwa_provider_submissions_admin_manage on public.gdwa_provider_submissions for all to authenticated using (public.is_gdwa_admin()) with check (public.is_gdwa_admin());
drop policy if exists gdwa_provider_submission_events_select on public.gdwa_provider_submission_events;
create policy gdwa_provider_submission_events_select on public.gdwa_provider_submission_events for select to authenticated using (public.is_gdwa_admin() or exists(select 1 from public.gdwa_provider_submissions s where s.id=submission_id and s.provider_user_id=auth.uid()));
drop policy if exists gdwa_provider_submission_events_admin_insert on public.gdwa_provider_submission_events;
create policy gdwa_provider_submission_events_admin_insert on public.gdwa_provider_submission_events for insert to authenticated with check (public.is_gdwa_admin());
create or replace function private.log_gdwa_provider_submission_event() returns trigger language plpgsql security definer set search_path=public,private as $$
begin
 if tg_op='INSERT' then
  insert into public.gdwa_provider_submission_events(submission_id,actor_user_id,event_type,to_status,note) values(new.id,new.provider_user_id,'submitted',new.status,'Provider submitted an opportunity for review.');
 elsif old.status is distinct from new.status then
  insert into public.gdwa_provider_submission_events(submission_id,actor_user_id,event_type,from_status,to_status,note) values(new.id,auth.uid(),'status_changed',old.status,new.status,new.admin_notes);
 end if;
 return new;
end; $$;
revoke all on function private.log_gdwa_provider_submission_event() from public,anon,authenticated;
drop trigger if exists gdwa_provider_submission_event_log on public.gdwa_provider_submissions;
create trigger gdwa_provider_submission_event_log after insert or update of status on public.gdwa_provider_submissions for each row execute function private.log_gdwa_provider_submission_event();
