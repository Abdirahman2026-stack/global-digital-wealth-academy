-- Queue provider-facing notifications for administrator review decisions.
create table if not exists public.gdwa_provider_email_delivery_queue (
 id uuid primary key default gen_random_uuid(),
 submission_id uuid not null references public.gdwa_provider_submissions(id) on delete cascade,
 recipient_user_id uuid not null references auth.users(id) on delete cascade,
 recipient_email text not null,
 event_type text not null check (event_type in ('status_changed','review_note')),
 idempotency_key text not null unique,
 status text not null default 'pending' check (status in ('pending','sent','failed')),
 attempts integer not null default 0,
 last_error text,
 provider_message_id text,
 created_at timestamptz not null default now(),
 sent_at timestamptz
);
create index if not exists gdwa_provider_email_queue_pending_idx
 on public.gdwa_provider_email_delivery_queue(status,created_at) where status='pending';
alter table public.gdwa_provider_email_delivery_queue enable row level security;
revoke all on public.gdwa_provider_email_delivery_queue from anon, authenticated;
grant all on public.gdwa_provider_email_delivery_queue to service_role;

create or replace function private.enqueue_gdwa_provider_submission_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare recipient text; kind text;
begin
  if tg_op <> 'UPDATE' then return new; end if;
  if old.status is not distinct from new.status and old.admin_notes is not distinct from new.admin_notes then return new; end if;
  select u.email into recipient from auth.users u
  where u.id = new.provider_user_id and u.email_confirmed_at is not null and u.email is not null;
  if recipient is null then return new; end if;
  kind := case when old.status is distinct from new.status then 'status_changed' else 'review_note' end;
  insert into public.gdwa_provider_email_delivery_queue
    (submission_id,recipient_user_id,recipient_email,event_type,idempotency_key)
  values (new.id,new.provider_user_id,recipient,kind,
    'provider:' || new.id::text || ':' || kind || ':' || coalesce(new.updated_at::text,clock_timestamp()::text))
  on conflict (idempotency_key) do nothing;
  return new;
end;
$function$;
revoke all on function private.enqueue_gdwa_provider_submission_email() from public, anon, authenticated;
drop trigger if exists gdwa_provider_submission_email_enqueue on public.gdwa_provider_submissions;
create trigger gdwa_provider_submission_email_enqueue
after update of status, admin_notes on public.gdwa_provider_submissions
for each row execute function private.enqueue_gdwa_provider_submission_email();
