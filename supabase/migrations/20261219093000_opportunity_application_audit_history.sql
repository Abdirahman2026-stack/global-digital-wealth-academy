create table if not exists public.opportunity_application_events (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.opportunity_applications(id) on delete cascade,
  event_type text not null,
  previous_status text,
  new_status text,
  note text,
  changed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists opportunity_application_events_application_created_idx
  on public.opportunity_application_events (application_id, created_at desc);

alter table public.opportunity_application_events enable row level security;
revoke all on public.opportunity_application_events from anon;
grant select on public.opportunity_application_events to authenticated;

drop policy if exists "Applicants and admins can read application event history" on public.opportunity_application_events;
create policy "Applicants and admins can read application event history"
on public.opportunity_application_events
for select to authenticated
using (
  exists (
    select 1
    from public.opportunity_applications a
    where a.id = opportunity_application_events.application_id
      and (
        a.user_id = (select auth.uid())
        or exists (
          select 1 from public.profiles p
          where p.id = (select auth.uid()) and p.role = 'admin'
        )
      )
  )
);

create or replace function public.gdwa_log_opportunity_application_event()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event_type text;
  v_note text;
begin
  if tg_op = 'INSERT' then
    insert into public.opportunity_application_events
      (application_id, event_type, new_status, note, changed_by)
    values
      (new.id, 'submitted', coalesce(new.status, 'submitted'), null, new.user_id);
    return new;
  end if;

  if old.status is distinct from new.status then
    v_event_type := 'status_changed';
    v_note := case
      when new.decision_notes is distinct from old.decision_notes then new.decision_notes
      else null
    end;
  elsif old.decision_notes is distinct from new.decision_notes then
    v_event_type := 'review_message_updated';
    v_note := new.decision_notes;
  else
    return new;
  end if;

  insert into public.opportunity_application_events
    (application_id, event_type, previous_status, new_status, note, changed_by)
  values
    (new.id, v_event_type, old.status, new.status, v_note, auth.uid());

  return new;
end;
$$;

drop trigger if exists gdwa_opportunity_application_event_log on public.opportunity_applications;
create trigger gdwa_opportunity_application_event_log
after insert or update of status, decision_notes
on public.opportunity_applications
for each row execute function public.gdwa_log_opportunity_application_event();

insert into public.opportunity_application_events
  (application_id, event_type, new_status, note, changed_by, created_at)
select a.id, 'history_tracking_enabled', a.status,
       'Application history tracking enabled. Earlier status changes may not be available.',
       null, now()
from public.opportunity_applications a
where not exists (
  select 1 from public.opportunity_application_events e
  where e.application_id = a.id
);
