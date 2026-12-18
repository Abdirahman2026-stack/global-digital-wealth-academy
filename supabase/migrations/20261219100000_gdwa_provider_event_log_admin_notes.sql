-- Include reviewer-note-only changes in provider submission history.
drop trigger if exists gdwa_provider_submission_event_log on public.gdwa_provider_submissions;
create trigger gdwa_provider_submission_event_log
after insert or update of status, admin_notes on public.gdwa_provider_submissions
for each row execute function private.log_gdwa_provider_submission_event();
