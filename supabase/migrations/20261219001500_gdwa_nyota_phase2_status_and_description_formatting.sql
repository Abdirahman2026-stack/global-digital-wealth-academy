update public.opportunities
set
  provider_status = 'accepting',
  provider_checked_at = '2026-12-19 00:15:00+00',
  next_review_at = '2026-12-19 12:15:00+00',
  verification_notes = concat(
    'Official State Department for MSME Development Phase II rollout announcement dated 7 December 2026 confirms applications close at midnight on 8 January 2027, the age criteria, nationwide coverage, free application channel *254#, and KES 50,000 start-up capital grant for successful applicants. Kenya News Agency reaffirmed on 18 December 2026 that Phase II applications remain open until 8 January 2027. The MSEA general FAQ page has a conflicting generic closed notice that does not identify Phase II; the specific Phase II rollout announcement and dated 18 December government update are treated as the more specific current notices. Applicants should confirm the live USSD route by dialling *254#. The linked web page is an official programme announcement, not an online application form. GDWA does not guarantee eligibility, selection or grant award.',
    E'\n\nGDWA recheck: 19 December 2026. Provider availability recorded as accepting on the basis of the specific Phase II government rollout notice and the 18 December Kenya News Agency update. Recheck before the next review deadline.'
  ),
  description = regexp_replace(description, E'\\\\+n', E'\n', 'g'),
  updated_at = now()
where id = '1958a94c-fbf4-4c8c-876e-0365147ff797'
  and title = 'NYOTA Phase II – Business Support and Start-up Capital';
