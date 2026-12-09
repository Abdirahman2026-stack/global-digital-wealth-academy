-- Align the database status constraint with the GDWA application review workflow.
ALTER TABLE public.opportunity_applications
  DROP CONSTRAINT IF EXISTS opportunity_applications_status_check;

ALTER TABLE public.opportunity_applications
  ADD CONSTRAINT opportunity_applications_status_check
  CHECK (status IN ('submitted', 'reviewing', 'approved', 'rejected'));
