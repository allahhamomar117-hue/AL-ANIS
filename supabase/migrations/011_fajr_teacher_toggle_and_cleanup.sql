-- Run after 010 in the Supabase SQL Editor. Only Fajr uses mosque-wide editing.
BEGIN;

-- Preserve the roster, viewer redaction and sort order from 009.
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
      actor_role IN ('ADMIN','SUPER_ADMIN','TEACHER'),
      h.sort_order
    FROM public.students s
    JOIN public.halaqat h ON h.id = s.halaqa_id AND h.mosque_id = s.mosque_id
    WHERE s.mosque_id = p_mosque_id AND s.is_active AND s.status = 'active'
      AND (p_halaqa_id IS NULL OR h.id = p_halaqa_id);
END;
$$;

-- Set an explicit state so retries cannot toggle a student twice. Keep both
-- generic points RPCs halaqa-scoped and derive the reward entirely on the server.
CREATE OR REPLACE FUNCTION public.rpc_set_fajr(
  p_mosque_id integer, p_student_id integer, p_date date, p_prayed boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor_id integer := public.rls_current_user_id();
  target_day public.fajr_attendance.date%TYPE := p_date;
  attendance_id integer;
  reward integer;
  balance_delta integer := 0;
BEGIN
  IF actor_id IS NULL OR public.rls_current_role() NOT IN ('ADMIN','SUPER_ADMIN','TEACHER')
     OR NOT public.rls_can_access_mosque(p_mosque_id) THEN
    RAISE EXCEPTION 'Fajr access denied' USING ERRCODE = '42501';
  END IF;
  IF p_date IS NULL OR p_prayed IS NULL THEN
    RAISE EXCEPTION 'Fajr date and attendance state are required' USING ERRCODE = '22023';
  END IF;

  -- Serialize concurrent requests before reading attendance or changing points.
  SELECT m.points_fajr_prayer INTO reward
  FROM public.students s
  JOIN public.mosques m ON m.id = s.mosque_id AND m.is_active
  JOIN public.halaqat h ON h.id = s.halaqa_id AND h.mosque_id = s.mosque_id
  WHERE s.id = p_student_id AND s.mosque_id = p_mosque_id
    AND s.is_active AND s.status = 'active'
  FOR UPDATE OF s;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active student not found in this mosque' USING ERRCODE = 'P0002';
  END IF;

  SELECT f.id INTO attendance_id
  FROM public.fajr_attendance f
  WHERE f.mosque_id = p_mosque_id AND f.student_id = p_student_id AND f.date = target_day;

  IF p_prayed AND attendance_id IS NULL THEN
    INSERT INTO public.fajr_attendance (mosque_id, student_id, date, recorded_by)
    VALUES (p_mosque_id, p_student_id, target_day, actor_id)
    RETURNING id INTO attendance_id;

    IF reward <> 0 THEN
      INSERT INTO public.point_transactions
        (mosque_id, student_id, delta, reason, kind, reference_id, created_by)
      VALUES
        (p_mosque_id, p_student_id, reward, 'حضور صلاة الفجر ' || p_date,
         'fajr', attendance_id, actor_id);
      balance_delta := reward;
    END IF;
  ELSIF NOT p_prayed AND attendance_id IS NOT NULL THEN
    -- Reverse the original award even if the mosque has since changed its rate.
    DELETE FROM public.point_transactions
    WHERE mosque_id = p_mosque_id AND student_id = p_student_id
      AND kind = 'fajr' AND reference_id = attendance_id
    RETURNING -delta INTO balance_delta;

    DELETE FROM public.fajr_attendance
    WHERE id = attendance_id AND mosque_id = p_mosque_id AND student_id = p_student_id;
  END IF;

  IF balance_delta <> 0 THEN
    UPDATE public.students SET points = points + balance_delta
    WHERE id = p_student_id AND mosque_id = p_mosque_id;
  END IF;
  RETURN jsonb_build_object('studentId', p_student_id, 'date', p_date, 'prayed', p_prayed);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_fajr_attendance(integer,date,integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_set_fajr(integer,integer,date,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_fajr_attendance(integer,date,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_set_fajr(integer,integer,date,boolean) TO authenticated;

-- No direct client writes that could bypass the attendance/points transaction.
-- Keep RLS and the existing scoped SELECT policy for ordinary table reads.
ALTER TABLE public.fajr_attendance ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON public.fajr_attendance FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS fajr_attendance_insert_student_scope ON public.fajr_attendance;
DROP POLICY IF EXISTS fajr_attendance_update_student_scope ON public.fajr_attendance;
DROP POLICY IF EXISTS fajr_attendance_delete_student_scope ON public.fajr_attendance;

NOTIFY pgrst, 'reload schema';
COMMIT;
