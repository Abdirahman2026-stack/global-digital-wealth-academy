drop policy if exists "GDWA source monitor service access" on public.gdwa_monitor_config;
create policy "GDWA source monitor service access"
  on public.gdwa_monitor_config
  for select
  to service_role
  using (true);
