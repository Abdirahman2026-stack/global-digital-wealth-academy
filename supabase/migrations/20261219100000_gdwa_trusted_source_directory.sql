create table if not exists public.gdwa_trusted_source_directory (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 180),
  category text not null check (category in ('Remote work & employment','Scholarships & fellowships','Grants & funding','Affiliate opportunities','Free learning','Internships & volunteering')),
  website_url text not null check (website_url ~ '^https://'),
  feed_url text check (feed_url is null or feed_url ~ '^https://'),
  access_method text not null default 'manual' check (access_method in ('manual','rss','api')),
  geographic_scope text not null default 'Worldwide',
  description text not null,
  trust_basis text not null,
  review_interval_days integer not null default 30 check (review_interval_days between 1 and 365),
  enabled boolean not null default true,
  last_reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (website_url)
);
alter table public.gdwa_trusted_source_directory enable row level security;
revoke all on public.gdwa_trusted_source_directory from anon;
grant select on public.gdwa_trusted_source_directory to authenticated;
drop policy if exists "GDWA administrators can view trusted source directory" on public.gdwa_trusted_source_directory;
create policy "GDWA administrators can view trusted source directory"
on public.gdwa_trusted_source_directory for select to authenticated
using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));

insert into public.gdwa_trusted_source_directory
(name,category,website_url,feed_url,access_method,geographic_scope,description,trust_basis,review_interval_days,review_notes)
values
('We Work Remotely','Remote work & employment','https://weworkremotely.com/','https://weworkremotely.com/remote-jobs.rss','rss','Global; check each employer''s country restrictions','Established remote-job board. Public RSS is available for reuse with attribution and original job links.','Publisher-documented public RSS feed; link and attribution required.',7,'Feed addition is enabled separately in the automated discovery feed table. Check job-level location and employer identity.'),
('Remote OK','Remote work & employment','https://remoteok.com/','https://remoteok.com/remote-jobs.rss','rss','Global; role-specific country restrictions apply','Remote-job board with a public RSS/JSON feed. Preserve original listing links and attribution.','Official FAQ documents public RSS/JSON feeds and reuse attribution.',7,'Feed addition is enabled separately in the automated discovery feed table. Verify employer and eligibility for every listing.'),
('DAAD Scholarship Database','Scholarships & fellowships','https://www.daad.de/en/studying-in-germany/scholarships/','https://www2.daad.de/deutschland/stipendium/datenbank/en/21148-scholarship-database/','manual','International; filter by country of residence and applicant profile','Official DAAD scholarship database for international students and researchers, including selected external funding offers.','Official German Academic Exchange Service scholarship database.',30,'Check individual award eligibility, host country, deadlines and funding coverage.'),
('Chevening Scholarships','Scholarships & fellowships','https://www.chevening.org/scholarships/','https://www.chevening.org/scholarship/kenya/','manual','Eligible countries; Kenya has a country-specific page','UK Government-funded international scholarship programme for eligible future leaders.','Official Chevening programme and country page.',30,'Check country cycle status; eligibility includes work experience and post-award return requirements.'),
('Erasmus Mundus Joint Masters','Scholarships & fellowships','https://erasmus-plus.ec.europa.eu/opportunities/individuals/students/erasmus-mundus-joint-masters',null,'manual','Worldwide applicants; programme-specific requirements','European Commission programme catalogue. Selected joint masters offer full scholarships to highly ranked applicants worldwide.','Official European Commission Erasmus+ programme page.',30,'Applications go to the institution running each programme; verify each course deadline and scholarship terms.'),
('GCERF Grant Opportunities','Grants & funding','https://www.gcerf.org/apply-for-grants',null,'manual','Country and call specific','Official calls for expressions of interest for local organisations working on community resilience and prevention of violent extremism.','Official GCERF grant application page.',14,'No open funding opportunities were displayed at the time of source review; subscribe to alerts and check future calls.'),
('EU Funding & Tenders Portal','Grants & funding','https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/home',null,'manual','Programme and call specific; international eligibility varies','European Commission portal for calls for proposals, tenders, prizes and partner searches.','Official European Commission funding portal.',14,'Check eligible countries, lead-applicant rules, co-applicant requirements and registration rules per call.'),
('Global Innovation Fund','Grants & funding','https://www.globalinnovation.fund/',null,'manual','Developing countries; programme-specific','Funding and support for innovations addressing poverty and improving lives in developing countries.','Official fund website.',30,'Confirm current application route, instrument, stage and geographic eligibility before creating any listing.'),
('Awin Publisher Network','Affiliate opportunities','https://www.awin.com/','https://www.awin.com/us/publishers/content-creator-influencer','manual','International; payment and advertiser availability vary by country','Affiliate publisher network. Applicants need a promotional space and approval; individual advertiser programmes require separate acceptance.','Official Awin publisher requirements and programme pages.',30,'Check current local payment options, any signup deposit shown in the relevant regional flow, tax requirements and advertiser programme terms.'),
('PartnerStack Affiliate Partner Programme','Affiliate opportunities','https://partnerstack.com/our-partner-program/partners-affiliate',null,'manual','International; payout methods and programme availability vary','Affiliate programme for publishers, content creators and marketers promoting PartnerStack.','Official PartnerStack affiliate programme page.',30,'Verify country eligibility, payment method availability, commission terms and any programme-specific approval.'),
('OpenLearn – The Open University','Free learning','https://www.open.edu/openlearn/free-courses','https://www.open.edu/openlearn/rss/try-content','rss','Worldwide','Free Open University courses and learning resources. Some courses provide a free statement of participation or digital badge.','Official Open University learning platform; official page documents RSS feeds.',30,'Course feed endpoint should be tested by the discovery worker before relying on automatic collection.'),
('MIT OpenCourseWare','Free learning','https://ocw.mit.edu/','https://ocw.mit.edu/rss/course', 'manual','Worldwide','Free, openly published MIT course materials. Most resources do not provide academic credit or a certificate.','Official MIT OpenCourseWare platform.',60,'Learning materials are not equivalent to enrolled degree courses or accredited certificates. Confirm the feed endpoint before automation.'),
('Google Skillshop','Free learning','https://skillshop.withgoogle.com/',null,'manual','Worldwide; product and certification availability may vary','Self-paced Google product training covering advertising, analytics and related digital tools.','Official Google training platform.',60,'Distinguish free learning content from any optional paid exams or third-party offers.'),
('Microsoft Learn','Free learning','https://learn.microsoft.com/training/',null,'manual','Worldwide','Free self-paced Microsoft technical learning paths and modules.','Official Microsoft Learn platform.',60,'Check whether any associated certification exam is paid; course learning and certification exam are separate.'),
('UN Volunteers – Online Volunteering','Internships & volunteering','https://www.unv.org/become-online-volunteer','https://explore.unv.org/ov-about','manual','Worldwide; applicants must meet assignment criteria','UNV platform connects online volunteers with UN entities, governments and civil society organisations. Assignments are unpaid and time-limited.','Official United Nations Volunteers programme pages.',14,'Volunteer assignments are not paid employment; UNV states online volunteering is unpaid.'),
('ReliefWeb Jobs','Internships & volunteering','https://reliefweb.int/jobs','https://api.reliefweb.int/v2/jobs?appname=gdwa-source-directory','api','Global humanitarian sector; role-specific','Humanitarian job listings curated by the UN Office for the Coordination of Humanitarian Affairs. API access requires an approved appname and terms compliance.','Official ReliefWeb API documentation and OCHA service.',14,'Do not enable API polling until ReliefWeb approves a GDWA appname; respect API terms and original content rights.')
on conflict (website_url) do update set
  name=excluded.name,category=excluded.category,feed_url=excluded.feed_url,access_method=excluded.access_method,
  geographic_scope=excluded.geographic_scope,description=excluded.description,trust_basis=excluded.trust_basis,
  review_interval_days=excluded.review_interval_days,review_notes=excluded.review_notes,updated_at=now();

insert into public.gdwa_discovery_sources
(name,feed_url,source_type,pillars,country_scope,enabled,cadence_hours)
values
('We Work Remotely – Public Remote Jobs RSS','https://weworkremotely.com/remote-jobs.rss','rss',array['Freelancing & Remote Work','Digital Marketing'],'Worldwide',true,24),
('Remote OK – Public Remote Jobs RSS','https://remoteok.com/remote-jobs.rss','rss',array['Freelancing & Remote Work','AI Business Centre','Digital Marketing'],'Worldwide',true,24)
on conflict do nothing;
