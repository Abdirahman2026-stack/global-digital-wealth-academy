-- GDWA Phase 3: public verification and administrator certificate controls
alter table public.academy_certificates
  add column if not exists status text not null default 'valid',
  add column if not exists revoked_at timestamptz,
  add column if not exists revoked_by uuid references auth.users(id),
  add column if not exists verification_note text;

alter table public.academy_certificates
  drop constraint if exists academy_certificates_status_check;
alter table public.academy_certificates
  add constraint academy_certificates_status_check check (status in ('valid','revoked'));

create or replace function public.gdwa_verify_academy_certificate(p_certificate_code text)
returns table(certificate_code text, course_title text, learner_name text, issued_at timestamptz, status text)
language sql
security definer
set search_path = public
stable
as $$
  select c.certificate_code, c.course_title, c.learner_name, c.issued_at, c.status
  from public.academy_certificates c
  where upper(c.certificate_code) = upper(trim(p_certificate_code))
  limit 1;
$$;
revoke all on function public.gdwa_verify_academy_certificate(text) from public;
grant execute on function public.gdwa_verify_academy_certificate(text) to anon, authenticated;

create or replace function public.gdwa_admin_list_academy_certificates()
returns table(id uuid, certificate_code text, course_title text, learner_name text, issued_at timestamptz, status text, member_email text)
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'Administrator access required.';
  end if;
  return query
    select c.id, c.certificate_code, c.course_title, c.learner_name, c.issued_at, c.status, u.email::text
    from public.academy_certificates c
    left join auth.users u on u.id = c.user_id
    order by c.issued_at desc;
end;
$$;
revoke all on function public.gdwa_admin_list_academy_certificates() from public, anon;
grant execute on function public.gdwa_admin_list_academy_certificates() to authenticated;

create or replace function public.gdwa_admin_set_academy_certificate_status(p_certificate_id uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'Administrator access required.';
  end if;
  if p_status not in ('valid','revoked') then raise exception 'Invalid certificate status.'; end if;
  update public.academy_certificates
    set status = p_status,
        revoked_at = case when p_status = 'revoked' then now() else null end,
        revoked_by = case when p_status = 'revoked' then auth.uid() else null end,
        verification_note = nullif(trim(p_note), '')
    where id = p_certificate_id;
  if not found then raise exception 'Certificate not found.'; end if;
end;
$$;
revoke all on function public.gdwa_admin_set_academy_certificate_status(uuid,text,text) from public, anon;
grant execute on function public.gdwa_admin_set_academy_certificate_status(uuid,text,text) to authenticated;
