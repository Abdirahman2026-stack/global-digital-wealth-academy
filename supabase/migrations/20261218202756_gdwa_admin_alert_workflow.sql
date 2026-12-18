alter table public.opportunity_monitoring_alerts
  add column if not exists status text not null default 'open',
  add column if not exists assigned_to uuid references public.profiles(id) on delete set null,
  add column if not exists acknowledged_at timestamptz,
  add column if not exists acknowledged_by uuid references public.profiles(id) on delete set null,
  add column if not exists resolution_note text,
  add column if not exists updated_at timestamptz not null default now();

alter table public.opportunity_monitoring_alerts
  drop constraint if exists opportunity_monitoring_alerts_status_check;
alter table public.opportunity_monitoring_alerts
  add constraint opportunity_monitoring_alerts_status_check
  check (status in ('open','acknowledged','in_review','resolved'));

update public.opportunity_monitoring_alerts
set status = case when resolved_at is not null then 'resolved' else 'open' end
where status is null or (resolved_at is not null and status <> 'resolved');

create index if not exists opportunity_monitoring_alerts_status_detected_idx
  on public.opportunity_monitoring_alerts(status, detected_at desc);
create index if not exists opportunity_monitoring_alerts_assigned_idx
  on public.opportunity_monitoring_alerts(assigned_to) where assigned_to is not null;

create table if not exists public.opportunity_monitoring_alert_events (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references public.opportunity_monitoring_alerts(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null check (action in ('acknowledged','assigned','status_changed','resolved','note_added')),
  note text,
  previous_status text,
  new_status text,
  previous_assignee uuid references public.profiles(id) on delete set null,
  new_assignee uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.opportunity_monitoring_alerts enable row level security;
alter table public.opportunity_monitoring_alert_events enable row level security;

grant select, update on public.opportunity_monitoring_alerts to authenticated;
grant select, insert on public.opportunity_monitoring_alert_events to authenticated;

drop policy if exists "GDWA admins can update opportunity monitoring alerts" on public.opportunity_monitoring_alerts;
create policy "GDWA admins can update opportunity monitoring alerts"
on public.opportunity_monitoring_alerts for update to authenticated
using ((select public.is_gdwa_admin()))
with check ((select public.is_gdwa_admin()));

drop policy if exists "GDWA admins can read alert workflow events" on public.opportunity_monitoring_alert_events;
create policy "GDWA admins can read alert workflow events"
on public.opportunity_monitoring_alert_events for select to authenticated
using ((select public.is_gdwa_admin()));

drop policy if exists "GDWA admins can record alert workflow events" on public.opportunity_monitoring_alert_events;
create policy "GDWA admins can record alert workflow events"
on public.opportunity_monitoring_alert_events for insert to authenticated
with check ((select public.is_gdwa_admin()) and actor_id = (select auth.uid()));

create or replace function public.gdwa_set_alert_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at = now();
  if new.status = 'resolved' then
    new.resolved_at = coalesce(new.resolved_at, now());
  else
    new.resolved_at = null;
  end if;
  if new.status in ('acknowledged','in_review','resolved') then
    new.acknowledged_at = coalesce(new.acknowledged_at, now());
  end if;
  return new;
end;
$$;

drop trigger if exists gdwa_alert_updated_at on public.opportunity_monitoring_alerts;
create trigger gdwa_alert_updated_at
before update on public.opportunity_monitoring_alerts
for each row execute function public.gdwa_set_alert_updated_at();

revoke all on public.opportunity_monitoring_alert_events from anon;
revoke all on public.opportunity_monitoring_alerts from anon;
