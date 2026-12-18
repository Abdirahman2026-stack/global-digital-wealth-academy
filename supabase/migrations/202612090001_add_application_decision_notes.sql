-- GDWA: store optional review-team messages on member applications.
-- Safe to run more than once.
alter table public.opportunity_applications
  add column if not exists decision_notes text;

comment on column public.opportunity_applications.decision_notes is
  'Optional message from the GDWA review team to the applicant, including decision explanations or requested next steps.';
