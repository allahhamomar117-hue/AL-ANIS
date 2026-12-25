BEGIN;

-- The added output column changes the return type.
DROP FUNCTION IF EXISTS public.rpc_fajr_attendance(integer,date,integer);
CREATE OR REPLACE FUNCTION public.rpc_fajr_attendance(
  p_mosque_id integer, p_date date, p_halaqa_id integer DEFAULT NULL
) RETURNS TABLE (
  id integer, name text, code text, avatar_url text, halaqa_id integer,
  halaqa text, prayed boolean, can_edit boolean, sort_order integer
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor_role text := public.rls_current_role();
  target_day public.fajr_attendance.date%TYPE := p_date;
BEGIN
  IF NOT public.rls_can_access_mosque(p_mosque_id) OR NOT EXISTS (
    SELECT 1 FROM public.mosques m WHERE m.id = p_mosque_id AND m.is_active
  ) THEN
    RAISE EXCEPTION 'Mosque access denied' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT s.id, s.name::text, CASE WHEN actor_role = 'VIEWER' THEN '' ELSE s.code::text END,
      s.avatar_url::text, h.id, h.name::text,
      EXISTS (SELECT 1 FROM public.fajr_attendance f
              WHERE f.mosque_id = s.mosque_id AND f.student_id = s.id AND f.date = target_day),
      actor_role IN ('ADMIN','SUPER_ADMIN','TEACHER') AND public.rls_can_operate_halaqa(h.id),
      h.sort_order
    FROM public.students s
    JOIN public.halaqat h ON h.id = s.halaqa_id AND h.mosque_id = s.mosque_id
    WHERE s.mosque_id = p_mosque_id AND s.is_active AND s.status = 'active'
      AND (p_halaqa_id IS NULL OR h.id = p_halaqa_id);
END;
$$;
REVOKE ALL ON FUNCTION public.rpc_fajr_attendance(integer,date,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_fajr_attendance(integer,date,integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
