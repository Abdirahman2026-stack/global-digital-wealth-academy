create table if not exists public.gdwa_admin_email_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  enabled boolean not null default true,
  notify_new_alert boolean not null default true,
  notify_assignment boolean not null default true,
  notify_due_reminders boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint gdwa_admin_email_preferences_email_check check (email ~* '^[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}$')
);
create table if not exists public.gdwa_email_delivery_queue (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid references auth.users(id) on delete set null,
  recipient_email text not null,
  alert_id uuid references public.opportunity_monitoring_alerts(id) on delete cascade,
  event_type text not null check (event_type in ('new_alert','assigned','due_reminder')),
  idempotency_key text not null unique,
  status text not null default 'pending' check (status in ('pending','sent','failed')),
  attempts integer not null default 0,
  last_error text,
  provider_message_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists gdwa_email_queue_pending_idx on public.gdwa_email_delivery_queue(status,created_at) where status='pending';
create index if not exists gdwa_email_queue_alert_idx on public.gdwa_email_delivery_queue(alert_id,created_at desc);
alter table public.gdwa_admin_email_preferences enable row level security;
alter table public.gdwa_email_delivery_queue enable row level security;
grant select,insert,update on public.gdwa_admin_email_preferences to authenticated;
grant select on public.gdwa_email_delivery_queue to authenticated;
drop policy if exists "GDWA admins manage email preferences" on public.gdwa_admin_email_preferences;
create policy "GDWA admins manage email preferences" on public.gdwa_admin_email_preferences for all to authenticated using ((select public.is_gdwa_admin())) with check ((select public.is_gdwa_admin()));
drop policy if exists "GDWA admins read email delivery log" on public.gdwa_email_delivery_queue;
create policy "GDWA admins read email delivery log" on public.gdwa_email_delivery_queue for select to authenticated using ((select public.is_gdwa_admin()));
revoke all on public.gdwa_email_delivery_queue from anon;
revoke all on public.gdwa_admin_email_preferences from anon;
insert into public.gdwa_admin_email_preferences(user_id,email,enabled,notify_new_alert,notify_assignment,notify_due_reminders)
select u.id,u.email,true,true,true,true from auth.users u join public.profiles p on p.id=u.id where p.role='admin' and u.email is not null
on conflict(user_id) do update set email=excluded.email,updated_at=now();
create or replace function private.enqueue_gdwa_alert_email()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if tg_op='INSERT' then
    insert into public.gdwa_email_delivery_queue(recipient_user_id,recipient_email,alert_id,event_type,idempotency_key)
    select pref.user_id,pref.email,new.id,'new_alert','new-alert:'||new.id::text||':'||pref.user_id::text
    from public.gdwa_admin_email_preferences pref join public.profiles p on p.id=pref.user_id and p.role='admin'
    where pref.enabled and pref.notify_new_alert and (new.assigned_to is null or pref.user_id=new.assigned_to)
    on conflict(idempotency_key) do nothing;
    return new;
  end if;
  if tg_op='UPDATE' and new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null then
    insert into public.gdwa_email_delivery_queue(recipient_user_id,recipient_email,alert_id,event_type,idempotency_key)
    select pref.user_id,pref.email,new.id,'assigned','assigned:'||new.id::text||':'||new.assigned_to::text||':'||coalesce(new.updated_at::text,'')
    from public.gdwa_admin_email_preferences pref join public.profiles p on p.id=pref.user_id and p.role='admin'
    where pref.user_id=new.assigned_to and pref.enabled and pref.notify_assignment
    on conflict(idempotency_key) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function private.enqueue_gdwa_alert_email() from public,anon,authenticated;
drop trigger if exists gdwa_queue_new_alert_email on public.opportunity_monitoring_alerts;
create trigger gdwa_queue_new_alert_email after insert on public.opportunity_monitoring_alerts for each row execute function private.enqueue_gdwa_alert_email();
drop trigger if exists gdwa_queue_assigned_alert_email on public.opportunity_monitoring_alerts;
create trigger gdwa_queue_assigned_alert_email after update of assigned_to on public.opportunity_monitoring_alerts for each row execute function private.enqueue_gdwa_alert_email();
create or replace function private.set_gdwa_email_preference_updated_at()
returns trigger language plpgsql set search_path=pg_catalog as $$ begin new.updated_at=now(); return new; end; $$;
drop trigger if exists gdwa_email_preferences_updated_at on public.gdwa_admin_email_preferences;
create trigger gdwa_email_preferences_updated_at before update on public.gdwa_admin_email_preferences for each row execute function private.set_gdwa_email_preference_updated_at();
revoke all on function private.set_gdwa_email_preference_updated_at() from public,anon,authenticated;

select cron.schedule(
  'gdwa-admin-email-dispatch-every-15-min',
  '*/15 * * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name='gdwa_monitor_project_url') || '/functions/v1/gdwa-email-dispatch',
      headers := jsonb_build_object('Content-Type','application/json','apikey',(select decrypted_secret from vault.decrypted_secrets where name='gdwa_monitor_publishable_key'),'x-gdwa-monitor-key',(select decrypted_secret from vault.decrypted_secrets where name='gdwa_monitor_cron_secret')),
      body := jsonb_build_object('trigger','gdwa_email_cron','requested_at',now()),
      timeout_milliseconds := 20000
    );
  $job$
);
