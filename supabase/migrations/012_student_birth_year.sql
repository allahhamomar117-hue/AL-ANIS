-- Keep the year only. Recreate the dependent view in the same transaction.
BEGIN;
DROP VIEW IF EXISTS public.student_roster;

ALTER TABLE public.students
  ALTER COLUMN birth_date TYPE smallint USING EXTRACT(YEAR FROM birth_date)::smallint;
ALTER TABLE public.students RENAME COLUMN birth_date TO birth_year;
ALTER TABLE public.students ADD CONSTRAINT students_birth_year_valid
  CHECK (birth_year BETWEEN 1000 AND EXTRACT(YEAR FROM CURRENT_DATE));

CREATE OR REPLACE VIEW public.student_roster WITH (security_invoker = true) AS
SELECT s.id, s.mosque_id, s.code, s.name COLLATE pg_catalog."ar-x-icu" AS name,
       s.halaqa_id, s.birth_year, s.student_phone, s.parent_phone, s.avatar_url,
       s.points, s.status, s.is_active, s.created_at,
       h.sort_order AS halaqa_sort_order, h.name COLLATE pg_catalog."ar-x-icu" AS halaqa_name
FROM public.students s
LEFT JOIN public.halaqat h ON h.id = s.halaqa_id AND h.mosque_id = s.mosque_id;

REVOKE ALL ON public.student_roster FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.student_roster TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
