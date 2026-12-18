-- Provider review timeline and safe conversion to an unpublished opportunity draft.
alter table public.gdwa_provider_submissions
  add column if not exists published_opportunity_id uuid references public.opportunities(id) on delete set null;

create unique index if not exists gdwa_provider_submissions_published_opportunity_uidx
  on public.gdwa_provider_submissions(published_opportunity_id)
  where published_opportunity_id is not null;

create or replace function private.log_gdwa_provider_submission_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'INSERT' then
    insert into public.gdwa_provider_submission_events(submission_id, actor_user_id, event_type, to_status, note)
    values (new.id, new.provider_user_id, 'submitted', new.status, 'Provider submitted an opportunity for administrator review.');
    return new;
  end if;
  if old.status is distinct from new.status then
    insert into public.gdwa_provider_submission_events(submission_id, actor_user_id, event_type, from_status, to_status, note)
    values (new.id, auth.uid(), 'status_changed', old.status, new.status, nullif(new.admin_notes,''));
  elsif old.admin_notes is distinct from new.admin_notes then
    insert into public.gdwa_provider_submission_events(submission_id, actor_user_id, event_type, from_status, to_status, note)
    values (new.id, auth.uid(), 'admin_note', old.status, new.status, nullif(new.admin_notes,''));
  end if;
  return new;
end;
$function$;

revoke all on function private.log_gdwa_provider_submission_event() from public, anon, authenticated;
