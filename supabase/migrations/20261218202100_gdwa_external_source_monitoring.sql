-- External source checks are advisory only. They never change opportunity status.
create table if not exists public.opportunity_source_checks (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.opportunities(id) on delete cascade,
  source_kind text not null check (source_kind in ('provider_source', 'application_page')),
  checked_url text not null,
  checked_at timestamptz not null default now(),
  http_status integer,
  final_url text,
  response_etag text,
  response_last_modified text,
  content_fingerprint text,
  source_signal text not null check (source_signal in ('reachable', 'possible_closed', 'possible_open', 'http_error', 'redirect_review', 'fetch_failed')),
  signal_detail text not null,
  changed_since_last_check boolean not null default false,
  duration_ms integer
);

create index if not exists opportunity_source_checks_recent
  on public.opportunity_source_checks(opportunity_id, checked_at desc);

alter table public.opportunity_source_checks enable row level security;
revoke all on public.opportunity_source_checks from anon, authenticated;
grant select on public.opportunity_source_checks to authenticated;

drop policy if exists "GDWA admins can read source checks" on public.opportunity_source_checks;
create policy "GDWA admins can read source checks"
  on public.opportunity_source_checks for select to authenticated
  using ((select public.is_gdwa_admin()));

alter table public.opportunity_monitoring_alerts
  drop constraint if exists opportunity_monitoring_alerts_alert_type_check;
alter table public.opportunity_monitoring_alerts
  add constraint opportunity_monitoring_alerts_alert_type_check
  check (alert_type = any (array[
    'deadline_passed', 'provider_recheck_due', 'provider_unconfirmed', 'verification_stale',
    'source_http_error', 'source_content_changed', 'source_review_candidate', 'source_fetch_failed'
  ]));

create table if not exists public.gdwa_monitor_config (
  id boolean primary key default true check (id = true),
  secret_hash text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.gdwa_monitor_config enable row level security;
revoke all on public.gdwa_monitor_config from public, anon, authenticated;
grant select on public.gdwa_monitor_config to service_role;

-- Provision the cron-only shared secret in Vault. Only its hash is stored in the table.
do $$
declare
  monitor_secret text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into public.gdwa_monitor_config(id, secret_hash, active)
  values (true, encode(extensions.digest(convert_to(monitor_secret, 'UTF8'), 'sha256'), 'hex'), true)
  on conflict (id) do update set secret_hash = excluded.secret_hash, active = true;
  perform vault.create_secret(monitor_secret, 'gdwa_monitor_cron_secret', 'Dedicated header secret for the GDWA external opportunity source monitor.');
  perform vault.create_secret('https://efjfiaabhpqkqxvwpvqz.supabase.co', 'gdwa_monitor_project_url', 'GDWA Supabase project URL for scheduled source monitoring.');
  perform vault.create_secret('sb_publishable_9ll060qVwLJEz81gFTdfKw_-8YesyLF', 'gdwa_monitor_publishable_key', 'GDWA publishable key used only to route the scheduled Edge Function request.');
end $$;

select cron.schedule(
  'gdwa-external-source-check-daily',
  '0 6 * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'gdwa_monitor_project_url')
        || '/functions/v1/gdwa-source-monitor',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'gdwa_monitor_publishable_key'),
        'x-gdwa-monitor-key', (select decrypted_secret from vault.decrypted_secrets where name = 'gdwa_monitor_cron_secret')
      ),
      body := jsonb_build_object('trigger', 'daily_cron', 'requested_at', now()),
      timeout_milliseconds := 20000
    );
  $job$
);
