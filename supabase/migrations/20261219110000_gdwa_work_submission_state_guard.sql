drop policy if exists "Members submit own work" on public.gdwa_assignment_submissions;
create policy "Members submit own work"
on public.gdwa_assignment_submissions
for insert to authenticated
with check (
  user_id = auth.uid()
  and status = 'submitted'
  and reviewed_at is null
  and exists (
    select 1
    from public.gdwa_work_assignments a
    where a.id = gdwa_assignment_submissions.assignment_id
      and a.user_id = auth.uid()
      and a.status in ('assigned', 'in_progress', 'revision_requested')
  )
);
