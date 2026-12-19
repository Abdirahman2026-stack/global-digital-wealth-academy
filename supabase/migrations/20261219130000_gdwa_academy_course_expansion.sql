-- Register three new GDWA Academy course assessments.
-- Existing course identifiers and learner progress are preserved.
insert into public.academy_course_quiz_keys(course_id,course_title,answer_index) values
 ('affiliate-marketing-essentials','Affiliate Marketing Essentials',1),
 ('investment-literacy','Investment Literacy & Risk Basics',1),
 ('global-career-readiness','Global Career Readiness',1)
on conflict (course_id) do update set course_title=excluded.course_title,answer_index=excluded.answer_index;
