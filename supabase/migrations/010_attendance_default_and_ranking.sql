BEGIN;

-- The unsaved attendance default lives in the client. No attendance rows are updated.
-- Keep the caller's RLS policies and apply Arabic ordering before LIMIT/OFFSET.
CREATE OR REPLACE VIEW public.student_roster WITH (security_invoker = true) AS
SELECT s.id, s.mosque_id, s.code, s.name COLLATE pg_catalog."ar-x-icu" AS name,
       s.halaqa_id, s.birth_date, s.student_phone, s.parent_phone, s.avatar_url,
       s.points, s.status, s.is_active, s.created_at,
       h.sort_order AS halaqa_sort_order, h.name COLLATE pg_catalog."ar-x-icu" AS halaqa_name
FROM public.students s
LEFT JOIN public.halaqat h ON h.id = s.halaqa_id AND h.mosque_id = s.mosque_id;

REVOKE ALL ON public.student_roster FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.student_roster TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_reports_leaderboard(
  p_mosque_id INTEGER DEFAULT NULL,
  p_type TEXT DEFAULT 'points',
  p_halaqa_id INTEGER DEFAULT NULL,
  p_department TEXT DEFAULT NULL,
  p_from DATE DEFAULT NULL,
  p_to DATE DEFAULT NULL,
  p_limit INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- Bind parameters to each column's actual type, keeping indexed columns bare.
  att_from public.attendance_sessions.date%TYPE := p_from;
  att_to public.attendance_sessions.date%TYPE := p_to;
  rec_from public.recitations.recited_at%TYPE := p_from;
  rec_to public.recitations.recited_at%TYPE := p_to;
  actor public.users%ROWTYPE;
  target_mosque_id INTEGER;
  result_data JSONB;
  report_type TEXT := CASE WHEN p_type IN ('attendance', 'recitation') THEN p_type ELSE 'points' END;
BEGIN
  SELECT u.* INTO actor
  FROM public.users AS u
  WHERE u.auth_user_id = (SELECT auth.uid())
    AND u.is_active = TRUE
    AND (
      u.role = 'SUPER_ADMIN'
      OR EXISTS (
        SELECT 1 FROM public.mosques AS m
        WHERE m.id = u.mosque_id AND m.is_active = TRUE
      )
    )
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF actor.role NOT IN ('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR', 'TEACHER', 'VIEWER') THEN
    RAISE EXCEPTION 'Report access denied' USING ERRCODE = '42501';
  END IF;

  target_mosque_id := p_mosque_id;
  IF actor.role <> 'SUPER_ADMIN' THEN
    IF target_mosque_id IS NOT NULL AND target_mosque_id <> actor.mosque_id THEN
      RAISE EXCEPTION 'Mosque access denied' USING ERRCODE = '42501';
    END IF;
    target_mosque_id := actor.mosque_id;
  END IF;
  IF target_mosque_id IS NOT NULL
    AND NOT public.rls_can_access_mosque(target_mosque_id) THEN
    RAISE EXCEPTION 'Mosque access denied' USING ERRCODE = '42501';
  END IF;

  WITH visible_halaqat AS (
    SELECT h.id, h.mosque_id, h.name, h.department
    FROM public.halaqat AS h
    WHERE (target_mosque_id IS NULL OR h.mosque_id = target_mosque_id)
      AND (
        actor.role = 'VIEWER'
        OR public.rls_can_read_halaqa(h.id)
      )
      AND (p_halaqa_id IS NULL OR h.id = p_halaqa_id)
      AND (p_department IS NULL OR h.department = p_department)
      AND (
        actor.role <> 'VIEWER'
        OR NOT EXISTS (
          SELECT 1 FROM public.user_departments AS ud
          WHERE ud.user_id = actor.id AND ud.mosque_id = actor.mosque_id
        )
        OR EXISTS (
          SELECT 1 FROM public.user_departments AS ud
          WHERE ud.user_id = actor.id
            AND ud.mosque_id = h.mosque_id
            AND ud.department = h.department
        )
      )
  ),
  active_students AS (
    SELECT s.id, s.name, s.avatar_url, s.points, h.name AS group_name, s.mosque_id
    FROM public.students AS s
    JOIN visible_halaqat AS h
      ON h.id = s.halaqa_id AND h.mosque_id = s.mosque_id
    WHERE s.status = 'active' AND s.is_active = TRUE
  ),
  point_totals AS (
    SELECT pt.student_id, SUM(pt.delta)::INTEGER AS points
    FROM public.point_transactions AS pt
    JOIN active_students AS s ON s.id = pt.student_id AND s.mosque_id = pt.mosque_id
    WHERE (p_from IS NULL OR pt.created_at::DATE >= p_from)
      AND (p_to IS NULL OR pt.created_at::DATE <= p_to)
    GROUP BY pt.student_id
  ),
  attendance_totals AS (
    SELECT ae.student_id,
      COUNT(*)::INTEGER AS total_days,
      COUNT(*) FILTER (WHERE ae.status IN ('present', 'late'))::INTEGER AS attended_days
    FROM public.attendance_entries AS ae
    JOIN public.attendance_sessions AS attendance_session
      ON attendance_session.id = ae.session_id
     AND attendance_session.mosque_id = ae.mosque_id
    JOIN active_students AS s
      ON s.id = ae.student_id AND s.mosque_id = ae.mosque_id
    WHERE (p_from IS NULL OR attendance_session.date >= att_from)
      AND (p_to IS NULL OR attendance_session.date <= att_to)
    GROUP BY ae.student_id
  ),
  recitation_totals AS (
    SELECT r.student_id,
      COUNT(*)::INTEGER AS recitation_count,
      COALESCE(SUM(CASE
        WHEN r.type = 'half' THEN 0.5
        WHEN r.type = 'more' THEN GREATEST(1, COALESCE(r.to_page, r.page_number) - r.page_number + 1)
        WHEN r.type = 'surah' THEN CASE r.surah_number
          WHEN 78 THEN 1.5 WHEN 79 THEN 1.5 WHEN 80 THEN 1 WHEN 81 THEN 1
          WHEN 82 THEN 0.5 WHEN 83 THEN 2 WHEN 84 THEN 0.7 WHEN 85 THEN 1
          WHEN 86 THEN 0.5 WHEN 87 THEN 0.7 WHEN 88 THEN 0.8 WHEN 89 THEN 1.3
          WHEN 90 THEN 0.6 WHEN 91 THEN 0.5 WHEN 92 THEN 0.6 WHEN 93 THEN 0.4
          WHEN 94 THEN 0.25 WHEN 95 THEN 0.3 WHEN 96 THEN 0.8 WHEN 97 THEN 0.25
          WHEN 98 THEN 0.7 WHEN 99 THEN 0.3 WHEN 100 THEN 0.4 WHEN 101 THEN 0.3
          WHEN 102 THEN 0.25 WHEN 103 THEN 0.15 WHEN 104 THEN 0.3 WHEN 105 THEN 0.2
          WHEN 106 THEN 0.2 WHEN 107 THEN 0.25 WHEN 108 THEN 0.12 WHEN 109 THEN 0.2
          WHEN 110 THEN 0.15 WHEN 111 THEN 0.18 WHEN 112 THEN 0.15 WHEN 113 THEN 0.15
          WHEN 114 THEN 0.18 ELSE 1
        END
        WHEN r.type = 'more' AND r.to_page IS NOT NULL THEN GREATEST(1, r.to_page - r.page_number + 1)
        ELSE 1
      END), 0)::NUMERIC AS pages
    FROM public.recitations AS r
    JOIN active_students AS s ON s.id = r.student_id AND s.mosque_id = r.mosque_id
    WHERE (p_from IS NULL OR r.recited_at >= rec_from)
      AND (p_to IS NULL OR r.recited_at <= rec_to)
    GROUP BY r.student_id
  ),
  report_rows AS (
    SELECT s.id, s.name, s.avatar_url AS "avatarUrl", s.group_name AS "group",
      CASE WHEN p_from IS NOT NULL OR p_to IS NOT NULL
        THEN COALESCE(pt.points, 0) ELSE s.points END AS points,
      CASE WHEN COALESCE(at.total_days, 0) = 0 THEN 0
        ELSE ROUND(at.attended_days::NUMERIC / at.total_days * 100)::INTEGER
      END AS attendance,
      COALESCE(at.attended_days, 0) AS "attendedDays",
      COALESCE(at.total_days, 0) AS "totalDays",
      COALESCE(rt.pages, 0) AS "recitationPages",
      COALESCE(rt.recitation_count, 0) AS "recitationCount"
    FROM active_students AS s
    LEFT JOIN point_totals AS pt ON pt.student_id = s.id
    LEFT JOIN attendance_totals AS at ON at.student_id = s.id
    LEFT JOIN recitation_totals AS rt ON rt.student_id = s.id
  ),
  ranked AS (
    SELECT report_rows.*,
      ROW_NUMBER() OVER (
        ORDER BY
          CASE WHEN report_type = 'attendance' THEN attendance END DESC NULLS LAST,
          CASE WHEN report_type = 'attendance' THEN "attendedDays" END DESC NULLS LAST,
          CASE WHEN report_type = 'attendance' THEN "totalDays" END DESC NULLS LAST,
          CASE WHEN report_type = 'attendance' THEN name END COLLATE pg_catalog."ar-x-icu" ASC,
          CASE WHEN report_type = 'recitation' THEN "recitationPages" END DESC NULLS LAST,
          CASE WHEN report_type = 'points' THEN points END DESC NULLS LAST,
          name, id
      )::INTEGER AS rank
    FROM report_rows
  )
  SELECT COALESCE(
    JSONB_AGG(JSONB_BUILD_OBJECT(
      'id', id, 'name', name, 'avatarUrl', "avatarUrl", 'group', "group",
      'points', points, 'attendance', attendance, 'attendedDays', "attendedDays",
      'totalDays', "totalDays", 'recitationPages', "recitationPages",
      'recitationCount', "recitationCount", 'rank', rank
    ) ORDER BY rank),
    '[]'::JSONB
  )
  INTO result_data
  FROM ranked
  WHERE p_limit IS NULL OR rank <= GREATEST(1, LEAST(p_limit, 10000));

  RETURN JSONB_BUILD_OBJECT(
    'data', result_data,
    'meta', JSONB_BUILD_OBJECT(
      'type', report_type,
      'department', p_department,
      'from', p_from,
      'to', p_to
    )
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
