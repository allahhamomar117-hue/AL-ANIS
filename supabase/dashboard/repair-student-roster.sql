-- Supabase SQL Editor: restore just the view after migration 012.
BEGIN;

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
