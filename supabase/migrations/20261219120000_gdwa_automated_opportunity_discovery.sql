-- GDWA automated opportunity discovery registry
create table if not exists public.gdwa_discovery_sources (
 id uuid primary key default gen_random_uuid(), name text not null check (char_length(name) between 2 and 160), feed_url text not null, source_type text not null default 'rss' check (source_type in ('rss','atom')), pillars text[] not null default array['Freelancing & Remote Work']::text[], country_scope text not null default 'Worldwide', enabled boolean not null default false, cadence_hours integer not null default 24 check (cadence_hours between 1 and 168), last_checked_at timestamptz, last_status text, last_result_count integer not null default 0, last_error text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), constraint gdwa_discovery_sources_https check (feed_url ~ '^https://')
);
create unique index if not exists gdwa_discovery_sources_feed_url_uidx on public.gdwa_discovery_sources(feed_url);
create table if not exists public.gdwa_discovered_candidates (
 id uuid primary key default gen_random_uuid(), source_id uuid references public.gdwa_discovery_sources(id) on delete set null, title text not null, provider text, summary text, source_url text not null, application_url text, canonical_url text not null, category text, country text, deadline timestamptz, evidence text, content_hash text not null, status text not null default 'needs_review' check (status in ('needs_review','approved','rejected','duplicate','expired','draft_created')), duplicate_opportunity_id uuid references public.opportunities(id) on delete set null, created_opportunity_id uuid references public.opportunities(id) on delete set null, first_seen_at timestamptz not null default now(), last_seen_at timestamptz not null default now(), reviewed_at timestamptz, reviewed_by uuid references auth.users(id), review_note text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index if not exists gdwa_discovered_candidates_canonical_uidx on public.gdwa_discovered_candidates(canonical_url);
create index if not exists gdwa_discovered_candidates_status_created_idx on public.gdwa_discovered_candidates(status,first_seen_at desc);
create index if not exists gdwa_discovered_candidates_source_idx on public.gdwa_discovered_candidates(source_id,last_seen_at desc);
create table if not exists public.gdwa_discovery_events (id uuid primary key default gen_random_uuid(), candidate_id uuid not null references public.gdwa_discovered_candidates(id) on delete cascade, actor_user_id uuid references auth.users(id), event_type text not null, note text, created_at timestamptz not null default now());
alter table public.gdwa_discovery_sources enable row level security;
alter table public.gdwa_discovered_candidates enable row level security;
alter table public.gdwa_discovery_events enable row level security;
revoke all on public.gdwa_discovery_sources,public.gdwa_discovered_candidates,public.gdwa_discovery_events from anon;
grant select,insert,update,delete on public.gdwa_discovery_sources to authenticated;
grant select,insert,update on public.gdwa_discovered_candidates to authenticated;
grant select,insert on public.gdwa_discovery_events to authenticated;
drop policy if exists gdwa_discovery_sources_admin_all on public.gdwa_discovery_sources;
create policy gdwa_discovery_sources_admin_all on public.gdwa_discovery_sources for all to authenticated using (public.is_gdwa_admin()) with check (public.is_gdwa_admin());
drop policy if exists gdwa_discovered_candidates_admin_all on public.gdwa_discovered_candidates;
create policy gdwa_discovered_candidates_admin_all on public.gdwa_discovered_candidates for all to authenticated using (public.is_gdwa_admin()) with check (public.is_gdwa_admin());
drop policy if exists gdwa_discovery_events_admin_all on public.gdwa_discovery_events;
create policy gdwa_discovery_events_admin_all on public.gdwa_discovery_events for all to authenticated using (public.is_gdwa_admin()) with check (public.is_gdwa_admin());
