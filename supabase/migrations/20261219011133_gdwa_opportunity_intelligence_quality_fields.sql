-- GDWA opportunity intelligence quality fields
-- Safe to apply more than once; production fields were introduced with this migration.
alter table public.gdwa_discovered_candidates
  add column if not exists location_text text,
  add column if not exists quality_flags text[] not null default '{}',
  add column if not exists quality_score smallint;

alter table public.gdwa_discovered_candidates
  drop constraint if exists gdwa_discovered_candidates_quality_score_check;
alter table public.gdwa_discovered_candidates
  add constraint gdwa_discovered_candidates_quality_score_check
  check (quality_score is null or quality_score between 0 and 100);

create index if not exists gdwa_discovered_candidates_grouping_key_idx
  on public.gdwa_discovered_candidates (grouping_key)
  where grouping_key is not null;

create index if not exists gdwa_discovered_candidates_quality_idx
  on public.gdwa_discovered_candidates (quality_score desc, last_seen_at desc);
