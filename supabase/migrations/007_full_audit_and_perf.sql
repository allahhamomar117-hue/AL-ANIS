-- AL-ANIS. Run after the core schema and linked-account policies (001-003).
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL DateStyle = 'ISO, YMD';
GRANT SELECT (auth_user_id) ON public.users TO authenticated;

CREATE INDEX IF NOT EXISTS idx_007_users_mosque_id_is_active ON public.users (mosque_id, is_active, name);
CREATE INDEX IF NOT EXISTS idx_007_halaqat_mosque_id_sort_order ON public.halaqat (mosque_id, sort_order, name);
CREATE INDEX IF NOT EXISTS idx_007_halaqat_mosque_id_department ON public.halaqat (mosque_id, department);
CREATE INDEX IF NOT EXISTS idx_007_teacher_halaqat_halaqa_id_mosque_id ON public.teacher_halaqat (halaqa_id, mosque_id);
CREATE INDEX IF NOT EXISTS idx_007_students_mosque_id_is_active ON public.students (mosque_id, is_active, status, name, id);
CREATE INDEX IF NOT EXISTS idx_007_students_halaqa_id_is_active ON public.students (halaqa_id, is_active, status, name, id);
CREATE INDEX IF NOT EXISTS idx_007_attendance_sessions_mosque_id_date ON public.attendance_sessions (mosque_id, date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_007_attendance_entries_mosque_id_session_id ON public.attendance_entries (mosque_id, session_id);
CREATE INDEX IF NOT EXISTS idx_007_recitations_mosque_id_recited_at ON public.recitations (mosque_id, recited_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_007_recitations_student_id_recited_at ON public.recitations (student_id, recited_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_007_fajr_attendance_mosque_id_date ON public.fajr_attendance (mosque_id, date, student_id);
CREATE INDEX IF NOT EXISTS idx_007_awqaf_records_mosque_id_exam_month ON public.awqaf_records (mosque_id, exam_month DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_007_assignments_mosque_id_date ON public.assignments (mosque_id, date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_007_student_assignments_mosque_id_assignment_id ON public.student_assignments (mosque_id, assignment_id);
CREATE INDEX IF NOT EXISTS idx_007_point_transactions_mosque_id_kind ON public.point_transactions (mosque_id, kind, reference_id, student_id);
CREATE INDEX IF NOT EXISTS idx_007_point_transactions_mosque_id_created_at ON public.point_transactions (mosque_id, created_at);

-- Only the login-linked function may resolve an identifier before authentication.

CREATE OR REPLACE FUNCTION public.resolve_linked_login(identifier text)
RETURNS TABLE (auth_id uuid, login_email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH input AS (
    SELECT lower(btrim(regexp_replace(identifier, U&'[[:space:]\00A0\200E\200F\2066-\2069\FEFF]+', ' ', 'g'))) AS normalized
  ), candidates AS (
    SELECT u.auth_user_id,
      CASE WHEN btrim(u.name) = btrim(identifier) THEN 1
           WHEN btrim(u.username) = btrim(identifier) THEN 2
           ELSE 3 END AS priority
    FROM public.users u CROSS JOIN input
    WHERE normalized <> '' AND u.is_active AND EXISTS (
      SELECT FROM unnest(ARRAY[u.name, u.username]) AS n(value)
      WHERE lower(btrim(regexp_replace(n.value, U&'[[:space:]\00A0\200E\200F\2066-\2069\FEFF]+', ' ', 'g')))
          = normalized
    )
  ), best AS (
    SELECT auth_user_id FROM candidates WHERE priority = (SELECT min(priority) FROM candidates)
  )
  SELECT a.id, a.email::text FROM best JOIN auth.users a ON a.id = best.auth_user_id
  WHERE (SELECT count(*) FROM best) = 1 AND a.email IS NOT NULL
    -- Skip addresses already attempted by the browser.
    AND lower(a.email) <> (SELECT 'user-' || encode(sha256(convert_to(normalized, 'UTF8')), 'hex') || '@auth.anis.invalid' FROM input)
    AND lower(a.email) <> lower(btrim(identifier))
$$;
REVOKE ALL ON FUNCTION public.resolve_linked_login(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_linked_login(text) TO service_role;


-- Uncorrelated membership tests let the planner hash the allowed pairs once.
-- Keep the existing halaqat policy as the single source of department/teacher scope.
ALTER POLICY students_read_halaqa_scope ON public.students
  USING ((halaqa_id, mosque_id) IN (SELECT id, mosque_id FROM public.halaqat));

ALTER POLICY attendance_sessions_read_halaqa_scope ON public.attendance_sessions
  USING ((halaqa_id, mosque_id) IN (SELECT id, mosque_id FROM public.halaqat));

ALTER POLICY assignments_read_halaqa_scope ON public.assignments
  USING ((halaqa_id, mosque_id) IN (SELECT id, mosque_id FROM public.halaqat));

ALTER POLICY fajr_attendance_read_student_scope ON public.fajr_attendance
  USING ((student_id, mosque_id) IN (SELECT id, mosque_id FROM public.students));

ALTER POLICY point_transactions_read_student_scope ON public.point_transactions
  USING ((student_id, mosque_id) IN (SELECT id, mosque_id FROM public.students));

ALTER POLICY awqaf_records_read_student_scope ON public.awqaf_records
  USING ((student_id, mosque_id) IN (SELECT id, mosque_id FROM public.students));

ALTER POLICY recitations_read_student_scope ON public.recitations
  USING (CASE WHEN halaqa_id IS NULL THEN
    (student_id, mosque_id) IN (SELECT id, mosque_id FROM public.students)
  ELSE (student_id, mosque_id, halaqa_id) IN (SELECT id, mosque_id, halaqa_id FROM public.students) END);

ALTER POLICY attendance_entries_read_halaqa_scope ON public.attendance_entries
  USING (EXISTS (
    SELECT 1 FROM public.attendance_sessions a JOIN public.students s USING (halaqa_id, mosque_id)
    WHERE a.id = attendance_entries.session_id AND s.id = attendance_entries.student_id
      AND a.mosque_id = attendance_entries.mosque_id
  ));

ALTER POLICY student_assignments_read_scope ON public.student_assignments
  USING (EXISTS (
    SELECT 1 FROM public.assignments a JOIN public.students s USING (halaqa_id, mosque_id)
    JOIN public.halaqat h ON h.id = a.halaqa_id AND h.mosque_id = a.mosque_id
    WHERE a.id = student_assignments.assignment_id AND s.id = student_assignments.student_id
      AND a.mosque_id = student_assignments.mosque_id AND h.department = 'INTENSIVE'
  ));

ALTER POLICY users_read_self_or_mosque_admin ON public.users USING (
  id = (SELECT public.rls_current_user_id())
  OR ((SELECT public.rls_current_role()) IN ('ADMIN','SUPER_ADMIN') AND public.rls_can_access_mosque(mosque_id))
);

-- Return summary counts without transferring or truncating student histories.
CREATE OR REPLACE FUNCTION public.rpc_student_summary(p_student_id integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'sessions', (SELECT count(*) FROM public.attendance_sessions WHERE halaqa_id = s.halaqa_id),
    'entries', (SELECT count(*) FROM public.attendance_entries WHERE student_id = s.id),
    'attended', (SELECT count(*) FROM public.attendance_entries WHERE student_id = s.id AND status IN ('present','late')),
    'passed', (SELECT count(*) FROM public.awqaf_records WHERE student_id = s.id AND status = 'passed'),
    'total', (SELECT count(*) FROM public.recitations WHERE student_id = s.id),
    'excellent', (SELECT count(*) FROM public.recitations WHERE student_id = s.id AND rating = 'excellent'),
    'lastDate', (SELECT max(recited_at) FROM public.recitations WHERE student_id = s.id)
  ) FROM public.students s WHERE s.id = p_student_id
$$;

CREATE OR REPLACE FUNCTION public.rpc_awqaf_months(p_mosque_id integer)
RETURNS SETOF text LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT DISTINCT exam_month::text FROM public.awqaf_records
  WHERE p_mosque_id IS NULL OR mosque_id = p_mosque_id ORDER BY 1
$$;
REVOKE ALL ON FUNCTION public.rpc_student_summary(integer), public.rpc_awqaf_months(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_student_summary(integer), public.rpc_awqaf_months(integer) TO authenticated;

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
        OR public.rls_can_access_halaqa(h.id)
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
          CASE WHEN report_type = 'recitation' THEN "recitationPages" END DESC NULLS LAST,
          CASE WHEN report_type = 'points' THEN points END DESC NULLS LAST,
          name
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

CREATE OR REPLACE FUNCTION public.rpc_staff_fajr_leaderboard(
  p_slug TEXT,
  p_date DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  target_mosque public.mosques%ROWTYPE;
  result_data JSONB;
  target_date DATE := COALESCE(p_date, CURRENT_DATE);
  fajr_day public.fajr_attendance.date%TYPE := target_date;
BEGIN
  SELECT m.* INTO target_mosque
  FROM public.mosques AS m
  WHERE m.slug = p_slug AND m.is_active = TRUE
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mosque not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT target_mosque.student_board_enabled THEN
    RETURN JSONB_BUILD_OBJECT(
      'paused', TRUE,
      'message', target_mosque.student_board_paused_message
    );
  END IF;

  WITH active_students AS (
    SELECT s.id, s.name, s.avatar_url, s.points, s.mosque_id, h.name AS halaqa
    FROM public.students AS s
    JOIN public.halaqat AS h
      ON h.id = s.halaqa_id AND h.mosque_id = s.mosque_id
    WHERE s.mosque_id = target_mosque.id
      AND s.is_active = TRUE
      AND s.status = 'active'
  ),
  fajr_days AS (
    SELECT f.student_id, NULLIF(btrim(f.date::text), '')::date AS day
    FROM public.fajr_attendance AS f
    WHERE f.mosque_id = target_mosque.id
  ),
  fajr_totals AS (
    SELECT f.student_id,
      COUNT(*)::INTEGER AS total_fajr,
      BOOL_OR(f.day = target_date) AS prayed_today
    FROM fajr_days AS f
    JOIN active_students AS s ON s.id = f.student_id
    GROUP BY f.student_id
  ),
  fajr_dates AS (
    SELECT DISTINCT f.student_id, f.day AS date
    FROM fajr_days AS f
    JOIN active_students AS s ON s.id = f.student_id
    WHERE f.day <= target_date
  ),
  streak_ranked AS (
    SELECT d.student_id, d.date,
      ROW_NUMBER() OVER (PARTITION BY d.student_id ORDER BY d.date DESC) AS sequence_no
    FROM fajr_dates AS d
  ),
  streak_totals AS (
    SELECT r.student_id,
      COUNT(*) FILTER (
        WHERE r.date = (
          CASE WHEN COALESCE(ft.prayed_today, FALSE) THEN target_date ELSE target_date - 1 END
          - (r.sequence_no - 1)::INTEGER
        )
      )::INTEGER AS current_streak
    FROM streak_ranked AS r
    LEFT JOIN fajr_totals AS ft ON ft.student_id = r.student_id
    GROUP BY r.student_id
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
    GROUP BY r.student_id
  ),
  attendance_totals AS (
    SELECT ae.student_id,
      COUNT(*)::INTEGER AS total_days,
      COUNT(*) FILTER (WHERE ae.status IN ('present', 'late'))::INTEGER AS attended_days
    FROM public.attendance_entries AS ae
    JOIN public.attendance_sessions AS attendance_session
      ON attendance_session.id = ae.session_id
     AND attendance_session.mosque_id = ae.mosque_id
    JOIN active_students AS s ON s.id = ae.student_id AND s.mosque_id = ae.mosque_id
    GROUP BY ae.student_id
  ),
  assignment_totals AS (
    SELECT sa.student_id, COUNT(*)::INTEGER AS assignment_count
    FROM public.student_assignments AS sa
    JOIN active_students AS s ON s.id = sa.student_id AND s.mosque_id = sa.mosque_id
    GROUP BY sa.student_id
  ),
  awqaf_totals AS (
    SELECT ar.student_id,
      COUNT(*) FILTER (WHERE ar.status = 'passed')::INTEGER AS passed_count
    FROM public.awqaf_records AS ar
    JOIN active_students AS s ON s.id = ar.student_id AND s.mosque_id = ar.mosque_id
    GROUP BY ar.student_id
  ),
  board_rows AS (
    SELECT s.id, s.name, s.avatar_url, s.halaqa, s.points,
      COALESCE(ft.total_fajr, 0) AS total_fajr,
      COALESCE(st.current_streak, 0) AS current_streak,
      COALESCE(ft.prayed_today, FALSE) AS prayed_today,
      COALESCE(rt.pages, 0) AS recitation_pages,
      COALESCE(rt.recitation_count, 0) AS recitation_count,
      COALESCE(at.attended_days, 0) AS attended_days,
      COALESCE(at.total_days, 0) AS total_days,
      COALESCE(ass.assignment_count, 0) AS assignment_count,
      COALESCE(aw.passed_count, 0) AS awqaf_count
    FROM active_students AS s
    LEFT JOIN fajr_totals AS ft ON ft.student_id = s.id
    LEFT JOIN streak_totals AS st ON st.student_id = s.id
    LEFT JOIN recitation_totals AS rt ON rt.student_id = s.id
    LEFT JOIN attendance_totals AS at ON at.student_id = s.id
    LEFT JOIN assignment_totals AS ass ON ass.student_id = s.id
    LEFT JOIN awqaf_totals AS aw ON aw.student_id = s.id
  ),
  ranked AS (
    SELECT board_rows.*,
      ROW_NUMBER() OVER (
        ORDER BY total_fajr DESC, current_streak DESC, name
      )::INTEGER AS rank
    FROM board_rows
  )
  SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT(
    'id', id,
    'name', name,
    'avatarUrl', avatar_url,
    'halaqa', halaqa,
    'points', points,
    'totalFajr', total_fajr,
    'currentStreak', current_streak,
    'prayedToday', prayed_today,
    'rankTitle', CASE
      WHEN total_fajr >= 40 THEN 'وسام رجال الفجر'
      WHEN total_fajr >= 20 THEN 'بطل الفجر'
      WHEN total_fajr >= 7 THEN 'فارس الفجر'
      WHEN total_fajr >= 3 THEN 'مبادر الفجر'
      ELSE ''
    END,
    'recitationPages', recitation_pages,
    'recitationCount', recitation_count,
    'assignmentCount', assignment_count,
    'awqaf_count', awqaf_count,
    'attendance', CASE WHEN total_days = 0 THEN 0
      ELSE ROUND(attended_days::NUMERIC / total_days * 100)::INTEGER END,
    'attendedDays', attended_days,
    'totalDays', total_days,
    'rank', rank
  ) ORDER BY rank), '[]'::JSONB)
  INTO result_data
  FROM ranked;

  RETURN JSONB_BUILD_OBJECT(
    'paused', FALSE,
    'mosque', JSONB_BUILD_OBJECT(
      'id', target_mosque.id,
      'name', target_mosque.name,
      'slug', target_mosque.slug,
      'logoUrl', target_mosque.logo_url,
      'isActive', target_mosque.is_active
    ),
    'data', result_data,
    'meta', JSONB_BUILD_OBJECT(
      'date', target_date,
      'totalFajr', COALESCE((
        SELECT SUM((row_data->>'totalFajr')::INTEGER)
        FROM JSONB_ARRAY_ELEMENTS(result_data) AS board_items(row_data)
      ), 0),
      'fajrTodayCount', (
        SELECT COUNT(*) FROM public.fajr_attendance AS f
        WHERE f.mosque_id = target_mosque.id
          AND f.date = fajr_day
      ),
      'totalStudentsCount', JSONB_ARRAY_LENGTH(result_data)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_staff_fajr_leaderboard(text,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_staff_fajr_leaderboard(text,date) TO authenticated;

-- Only the public board runs under the owner, with active/paused checks in the shared query.
CREATE OR REPLACE FUNCTION public.rpc_public_fajr_leaderboard(p_slug text, p_date date DEFAULT CURRENT_DATE)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.rpc_staff_fajr_leaderboard(p_slug, p_date)
$$;

CREATE OR REPLACE FUNCTION public.rpc_adjust_student_points(
  p_student_id INTEGER,
  p_mosque_id INTEGER,
  p_delta INTEGER,
  p_reason TEXT,
  p_kind TEXT,
  p_reference_id INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor_id INTEGER;
  target_student public.students%ROWTYPE;
  transaction_id INTEGER;
  new_balance INTEGER;
BEGIN
  actor_id := public.rls_current_user_id();
  IF actor_id IS NULL OR p_delta = 0 OR p_mosque_id IS NULL THEN
    RAISE EXCEPTION 'Invalid point adjustment' USING ERRCODE = '22023';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('manual', 'attendance', 'recitation', 'adjustment', 'awqaf', 'assignment', 'fajr') THEN
    RAISE EXCEPTION 'Invalid point transaction kind' USING ERRCODE = '22023';
  END IF;

  SELECT s.* INTO target_student
  FROM public.students AS s
  WHERE s.id = p_student_id AND s.mosque_id = p_mosque_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student not found in the requested mosque' USING ERRCODE = 'P0002';
  END IF;

  IF p_kind = 'manual' AND target_student.points + p_delta < 0 THEN
    RAISE EXCEPTION 'Insufficient balance' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'adjustment' THEN
    IF public.rls_current_role() NOT IN ('ADMIN', 'SUPER_ADMIN')
      OR NOT public.rls_can_manage_halaqa_row(target_student.halaqa_id, target_student.mosque_id) THEN
      RAISE EXCEPTION 'Point adjustment denied' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT public.rls_can_operate_student(p_student_id) THEN
    RAISE EXCEPTION 'Point adjustment denied' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.point_transactions (
    mosque_id, student_id, delta, reason, kind, reference_id, created_by
  ) VALUES (
    p_mosque_id, p_student_id, p_delta, p_reason, p_kind, p_reference_id, actor_id
  )
  RETURNING id INTO transaction_id;

  UPDATE public.students
  SET points = points + p_delta
  WHERE id = p_student_id AND mosque_id = p_mosque_id
  RETURNING points INTO new_balance;

  RETURN JSONB_BUILD_OBJECT('id', transaction_id, 'balance', new_balance);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_revert_student_points(
  p_kind TEXT,
  p_reference_id INTEGER,
  p_mosque_id INTEGER DEFAULT NULL,
  p_student_id INTEGER DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  transaction_row public.point_transactions%ROWTYPE;
  target_student public.students%ROWTYPE;
  removed_count INTEGER := 0;
BEGIN
  IF public.rls_current_user_id() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_reference_id IS NULL THEN
    RAISE EXCEPTION 'Invalid point transaction reference' USING ERRCODE = '22023';
  END IF;

  FOR transaction_row IN
    SELECT pt.*
    FROM public.point_transactions AS pt
    WHERE pt.kind = p_kind
      AND pt.reference_id = p_reference_id
      AND (p_mosque_id IS NULL OR pt.mosque_id = p_mosque_id)
      AND (p_student_id IS NULL OR pt.student_id = p_student_id)
    FOR UPDATE
  LOOP
    SELECT s.* INTO target_student
    FROM public.students AS s
    WHERE s.id = transaction_row.student_id
      AND s.mosque_id = transaction_row.mosque_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Student not found for point transaction' USING ERRCODE = 'P0002';
    END IF;

    IF transaction_row.kind IN ('manual', 'adjustment') THEN
      IF public.rls_current_role() NOT IN ('ADMIN', 'SUPER_ADMIN')
        OR NOT public.rls_can_manage_halaqa_row(target_student.halaqa_id, target_student.mosque_id) THEN
        RAISE EXCEPTION 'Point adjustment denied' USING ERRCODE = '42501';
      END IF;
    ELSIF NOT public.rls_can_operate_student(transaction_row.student_id) THEN
      RAISE EXCEPTION 'Point adjustment denied' USING ERRCODE = '42501';
    END IF;

    UPDATE public.students
    SET points = points - transaction_row.delta
    WHERE id = target_student.id AND mosque_id = target_student.mosque_id;
    DELETE FROM public.point_transactions WHERE id = transaction_row.id;
    removed_count := removed_count + 1;
  END LOOP;

  RETURN removed_count;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_reports_leaderboard(INTEGER, TEXT, INTEGER, TEXT, DATE, DATE, INTEGER)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_public_fajr_leaderboard(TEXT, DATE)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_adjust_student_points(INTEGER, INTEGER, INTEGER, TEXT, TEXT, INTEGER)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpc_revert_student_points(TEXT, INTEGER, INTEGER, INTEGER)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.rpc_reports_leaderboard(INTEGER, TEXT, INTEGER, TEXT, DATE, DATE, INTEGER)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_public_fajr_leaderboard(TEXT, DATE)
  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_adjust_student_points(INTEGER, INTEGER, INTEGER, TEXT, TEXT, INTEGER)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_revert_student_points(TEXT, INTEGER, INTEGER, INTEGER)
  TO authenticated;



-- Keep RLS in force for all reads. Only the authenticated role calls these functions.

CREATE INDEX IF NOT EXISTS idx_recitations_mosque_recent ON public.recitations (mosque_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_mosque_recent ON public.attendance_sessions (mosque_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.anis_pages(kind text, first_page integer, last_page integer, surah integer)
RETURNS numeric LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT CASE kind
    WHEN 'half' THEN 0.5
    WHEN 'more' THEN greatest(1, last_page - first_page + 1)
    WHEN 'surah' THEN CASE surah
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
    ELSE 1
  END
$$;

CREATE OR REPLACE FUNCTION public.rpc_statistics_dashboard(p_mosque_id integer, p_department text, p_period text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  today date := (now() AT TIME ZONE 'UTC')::date;
  daily boolean := p_period = 'daily';
  fmt text := CASE WHEN daily THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END;
  department_filter text;
BEGIN
  IF coalesce(public.rls_current_role(), '') NOT IN ('ADMIN','SUPER_ADMIN','TEACHER') THEN
    RAISE EXCEPTION 'Statistics unavailable for this role' USING ERRCODE = '42501';
  END IF;
  SELECT p_department INTO department_filter FROM public.users u
    WHERE u.id = public.rls_current_user_id()
      AND (u.role = 'SUPER_ADMIN' OR (u.role = 'ADMIN' AND u.admin_scope = 'MOSQUE'));

  RETURN (
    WITH h AS (
      SELECT id, mosque_id, is_active FROM public.halaqat
      WHERE (p_mosque_id IS NULL OR mosque_id = p_mosque_id)
        AND (department_filter IS NULL OR department = department_filter)
    ), st AS (
      SELECT s.id, s.mosque_id, s.status, s.is_active FROM public.students s
      JOIN h ON h.id = s.halaqa_id AND h.mosque_id = s.mosque_id
    ), rec AS (
      SELECT NULLIF(btrim(r.recited_at::text), '')::date AS day, count(*) AS n,
        sum(public.anis_pages(r.type,r.page_number,r.to_page,r.surah_number)) AS pages
      FROM public.recitations r JOIN h ON h.id = r.halaqa_id AND h.mosque_id = r.mosque_id
      GROUP BY 1
    ), buckets AS (
      SELECT to_char(day,fmt) AS bucket, sum(pages) AS pages, sum(n) AS count FROM rec
      WHERE NOT daily OR day BETWEEN today-29 AND today GROUP BY 1
    ), calendar AS (
      SELECT to_char(d,fmt) AS bucket FROM generate_series(
        CASE WHEN daily THEN (today-29)::timestamp ELSE date_trunc('month',(SELECT min(day) FROM rec)::timestamp) END,
        today::timestamp, CASE WHEN daily THEN interval '1 day' ELSE interval '1 month' END
      ) d
    ), att AS (
      SELECT NULLIF(btrim(s.date::text), '')::date AS day, count(DISTINCT s.id) AS sessions,
        count(*) FILTER (WHERE e.status IN ('present','late')) AS attended,
        count(*) FILTER (WHERE e.status = 'absent') AS absent,
        count(*) FILTER (WHERE e.status = 'excused') AS excused, count(*) AS total
      FROM public.attendance_sessions s JOIN h ON h.id = s.halaqa_id AND h.mosque_id = s.mosque_id
      JOIN public.attendance_entries e ON e.session_id = s.id AND e.mosque_id = s.mosque_id
      GROUP BY 1
    ), attendance AS (
      SELECT to_char(day,fmt) AS bucket, sum(attended) AS attended, sum(absent) AS absent,
        sum(excused) AS excused, sum(total) AS total, round(100 * sum(attended)/sum(total)) AS rate
      FROM att WHERE NOT daily OR day BETWEEN today-29 AND today GROUP BY 1
    ), months AS (
      SELECT left(a.exam_month::text,7) AS month, count(*) AS total,
        count(*) FILTER (WHERE a.status='passed') AS passed,
        count(*) FILTER (WHERE a.status='failed') AS failed,
        count(*) FILTER (WHERE a.status='nominated') AS nominated
      FROM public.awqaf_records a JOIN st ON st.id = a.student_id AND st.mosque_id = a.mosque_id GROUP BY 1
    ), years AS (
      SELECT left(month,4) AS year, sum(total) AS total, sum(passed) AS passed,
        sum(failed) AS failed, sum(nominated) AS nominated FROM months GROUP BY 1
    )
    SELECT jsonb_build_object(
      'totals', jsonb_build_object(
        'recitationPages', (SELECT coalesce(sum(pages),0) FROM rec),
        'recitationCount', (SELECT coalesce(sum(n),0) FROM rec),
        'attendanceDays', (SELECT count(*) FROM att),
        'attendanceSessions', (SELECT coalesce(sum(sessions),0) FROM att),
        'awqafPassed', (SELECT coalesce(sum(passed),0) FROM months),
        'awqafTotal', (SELECT coalesce(sum(total),0) FROM months),
        'students', (SELECT count(*) FROM st WHERE is_active AND status='active'),
        'halaqat', (SELECT count(*) FROM h WHERE is_active)
      ),
      'recitationSeries', jsonb_build_object('period',p_period,'points',coalesce((
        SELECT jsonb_agg(jsonb_build_object('bucket',bucket,'pages',coalesce(pages,0),'count',coalesce(count,0)) ORDER BY bucket)
        FROM calendar FULL JOIN buckets USING(bucket)
      ),'[]')),
      'attendanceSeries', jsonb_build_object('period',p_period,'points',coalesce((
        SELECT jsonb_agg(a ORDER BY bucket) FROM attendance a
      ),'[]')),
      'awqafStats', jsonb_build_object(
        'byMonth',coalesce((SELECT jsonb_agg(m ORDER BY month) FROM months m),'[]'),
        'byYear',coalesce((SELECT jsonb_agg(y ORDER BY year) FROM years y),'[]')
      )
    )
  );
END
$$;

CREATE OR REPLACE FUNCTION public.rpc_home_dashboard(p_mosque_id integer, p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  att_day public.attendance_sessions.date%TYPE := p_date;
  rec_day public.recitations.recited_at%TYPE := p_date;
  actor text := public.rls_current_role();
  result jsonb;
BEGIN
  IF actor IS NULL OR actor = 'VIEWER' THEN
    RAISE EXCEPTION 'Dashboard unavailable for this role' USING ERRCODE = '42501';
  END IF;
  WITH recent AS (
    (SELECT 'recitation' AS kind, s.name AS student, r.created_at AS at,
            'صفحة ' || r.page_number AS detail
     FROM public.recitations r JOIN public.students s ON s.id=r.student_id
     WHERE r.mosque_id=p_mosque_id ORDER BY r.created_at DESC LIMIT 10)
    UNION ALL
    (SELECT 'attendance', h.name, a.created_at, 'تسجيل حضور ' || a.date
     FROM public.attendance_sessions a JOIN public.halaqat h ON h.id=a.halaqa_id
     WHERE a.mosque_id=p_mosque_id ORDER BY a.created_at DESC LIMIT 10)
    ORDER BY 3 DESC LIMIT 10
  )
  SELECT jsonb_build_object('date',p_date,'recentActivity',coalesce(jsonb_agg(r ORDER BY r.at DESC),'[]'))
    INTO result FROM recent r;
  IF actor = 'SUPERVISOR' THEN RETURN result; END IF;

  RETURN result || (
    WITH counts AS (
      SELECT count(DISTINCT a.halaqa_id) AS recorded, count(*) AS total,
        count(*) FILTER (WHERE e.status IN ('present','late')) AS present
      FROM public.attendance_sessions a JOIN public.attendance_entries e
        ON e.session_id=a.id AND e.mosque_id=a.mosque_id
      WHERE a.mosque_id=p_mosque_id AND a.date=att_day
    )
    SELECT jsonb_build_object(
      'halaqat',(SELECT count(*) FROM public.halaqat WHERE mosque_id=p_mosque_id AND is_active),
      'students',(SELECT count(*) FROM public.students WHERE mosque_id=p_mosque_id AND is_active AND status='active'),
      'halaqatRecordedToday', recorded, 'presentToday', present,
      'attendanceRate',coalesce(round(100.0*present/nullif(total,0)),0),
      'recitationPagesToday',(SELECT coalesce(sum(public.anis_pages(type,page_number,to_page,surah_number)),0)
        FROM public.recitations WHERE mosque_id=p_mosque_id AND recited_at=rec_day)
    ) FROM counts
  );
END
$$;

REVOKE ALL ON FUNCTION public.rpc_home_dashboard(integer,date),
  public.rpc_statistics_dashboard(integer,text,text), public.anis_pages(text,integer,integer,integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_home_dashboard(integer,date),
  public.rpc_statistics_dashboard(integer,text,text), public.anis_pages(text,integer,integer,integer)
  TO authenticated;

-- One transaction per sheet, including the point ledger. Keep all table RLS checks.
CREATE OR REPLACE FUNCTION public.rpc_save_attendance(
  p_mosque_id integer, p_halaqa_id integer, p_date date, p_teacher_status text,
  p_notes text, p_students jsonb
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  actor integer := public.rls_current_user_id();
  sheet_id integer;
  sheet_day public.attendance_sessions.date%TYPE := p_date;
  reward integer;
  student integer;
BEGIN
  IF jsonb_typeof(p_students) IS DISTINCT FROM 'array' OR p_students = '[]'::jsonb THEN
    RAISE EXCEPTION 'Missing attendance roster' USING ERRCODE = '22023';
  END IF;
  SELECT points_attendance INTO STRICT reward FROM public.mosques WHERE id = p_mosque_id;
  INSERT INTO public.attendance_sessions (mosque_id,halaqa_id,date,teacher_status,notes,recorded_by)
    VALUES (p_mosque_id,p_halaqa_id,sheet_day,p_teacher_status,p_notes,actor)
    ON CONFLICT (halaqa_id,date) DO UPDATE SET teacher_status = excluded.teacher_status,
      notes = excluded.notes, recorded_by = actor, updated_at = now()
    RETURNING id INTO sheet_id;

  PERFORM public.rpc_revert_student_points('attendance',sheet_id,p_mosque_id,NULL);
  DELETE FROM public.attendance_entries e WHERE session_id = sheet_id AND mosque_id = p_mosque_id
    AND NOT EXISTS (SELECT FROM jsonb_to_recordset(p_students) x(id integer) WHERE x.id = e.student_id);
  INSERT INTO public.attendance_entries (mosque_id,session_id,student_id,status)
    SELECT p_mosque_id,sheet_id,x.id,x.status FROM jsonb_to_recordset(p_students) x(id integer,status text)
    ON CONFLICT (session_id,student_id) DO UPDATE SET status = excluded.status;

  IF reward <> 0 THEN
    FOR student IN SELECT student_id FROM public.attendance_entries
      WHERE session_id = sheet_id AND status IN ('present','late') ORDER BY student_id
    LOOP
      PERFORM public.rpc_adjust_student_points(student,p_mosque_id,reward,'حضور ' || p_date,'attendance',sheet_id);
    END LOOP;
  END IF;
  RETURN sheet_id;
END $$;

CREATE OR REPLACE FUNCTION public.rpc_save_assignment(
  p_mosque_id integer, p_halaqa_id integer, p_date date, p_title text, p_students integer[]
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  actor integer := public.rls_current_user_id();
  sheet_id integer;
  sheet_day public.assignments.date%TYPE := p_date;
  reward integer;
  item record;
BEGIN
  IF p_students IS NULL OR array_position(p_students,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid roster' USING ERRCODE = '22023';
  END IF;
  SELECT points_assignment INTO STRICT reward FROM public.mosques WHERE id = p_mosque_id;
  INSERT INTO public.assignments (mosque_id,halaqa_id,date,title,created_by)
    VALUES (p_mosque_id,p_halaqa_id,sheet_day,p_title,actor)
    ON CONFLICT (halaqa_id,date) DO UPDATE SET title = excluded.title, created_by = actor, updated_at = now()
    RETURNING id INTO sheet_id;
  FOR item IN DELETE FROM public.student_assignments WHERE assignment_id = sheet_id
      AND mosque_id = p_mosque_id AND NOT (student_id = ANY(p_students)) RETURNING id,student_id
  LOOP
    PERFORM public.rpc_revert_student_points('assignment',item.id,p_mosque_id,item.student_id);
  END LOOP;
  FOR item IN INSERT INTO public.student_assignments(mosque_id,assignment_id,student_id,recorded_by)
    SELECT DISTINCT p_mosque_id,sheet_id,s,actor FROM unnest(p_students) s
    ON CONFLICT (assignment_id,student_id) DO NOTHING RETURNING id,student_id
  LOOP
    IF reward <> 0 THEN
      PERFORM public.rpc_adjust_student_points(item.student_id,p_mosque_id,reward,
        'إنجاز مقرر «' || p_title || '» - ' || p_date,'assignment',item.id);
    END IF;
  END LOOP;
  RETURN sheet_id;
END $$;
REVOKE ALL ON FUNCTION public.rpc_save_attendance(integer,integer,date,text,text,jsonb),
  public.rpc_save_assignment(integer,integer,date,text,integer[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_save_attendance(integer,integer,date,text,text,jsonb),
  public.rpc_save_assignment(integer,integer,date,text,integer[]) TO authenticated;


-- Tribe tables used by the TV and staff screens. No sample student data.
CREATE TABLE IF NOT EXISTS public.tribes (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id integer NOT NULL REFERENCES public.mosques,
  name text NOT NULL, score integer NOT NULL DEFAULT 0, theme_color text, bg_image_url text
);
CREATE TABLE IF NOT EXISTS public.badges (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id integer NOT NULL REFERENCES public.mosques,
  title text NOT NULL, required_flags integer NOT NULL CHECK (required_flags >= 0),
  icon_url text, description text
);
CREATE TABLE IF NOT EXISTS public.tribe_flag_settings (
  mosque_id integer PRIMARY KEY REFERENCES public.mosques ON DELETE CASCADE,
  id integer NOT NULL DEFAULT 1,
  student_attendance integer NOT NULL DEFAULT 1, excellent_page integer NOT NULL DEFAULT 3,
  good_page integer NOT NULL DEFAULT 2, medium_page integer NOT NULL DEFAULT 1,
  assignment_completion integer NOT NULL DEFAULT 2, awqaf_certificate integer NOT NULL DEFAULT 10
);
CREATE TABLE IF NOT EXISTS public.tribe_students (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id integer NOT NULL REFERENCES public.mosques,
  tribe_id integer NOT NULL REFERENCES public.tribes ON DELETE CASCADE,
  student_id integer UNIQUE NOT NULL REFERENCES public.students ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.tribe_badges (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id integer NOT NULL REFERENCES public.mosques,
  tribe_id integer NOT NULL REFERENCES public.tribes ON DELETE CASCADE,
  badge_id integer NOT NULL REFERENCES public.badges ON DELETE CASCADE,
  earned_at timestamptz NOT NULL DEFAULT now(), UNIQUE (tribe_id, badge_id)
);
CREATE TABLE IF NOT EXISTS public.tribe_logs (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id integer NOT NULL REFERENCES public.mosques,
  tribe_id integer NOT NULL REFERENCES public.tribes ON DELETE CASCADE,
  student_id integer REFERENCES public.students ON DELETE SET NULL,
  student_name text NOT NULL, flags_added integer NOT NULL, reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- CREATE TABLE IF NOT EXISTS leaves the legacy single-mosque tables unchanged.
-- Backfill only when ownership is unambiguous. Require explicit scope on new writes.
DO $upgrade$
DECLARE
  tbl text;
  sole_mosque integer;
  has_rows boolean;
  old_pk name;
  setting record;
BEGIN
  SELECT min(id) INTO sole_mosque FROM public.mosques HAVING count(*) = 1;
  FOREACH tbl IN ARRAY ARRAY['tribes','badges','tribe_flag_settings','tribe_students','tribe_badges','tribe_logs']
  LOOP
    IF EXISTS (SELECT FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'mosque_id') THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN mosque_id integer REFERENCES public.mosques(id)%s',
                   tbl, CASE WHEN tbl = 'tribe_flag_settings' THEN ' ON DELETE CASCADE' ELSE '' END);
    IF sole_mosque IS NULL THEN
      EXECUTE format('SELECT EXISTS (SELECT FROM public.%I)', tbl) INTO has_rows;
      IF has_rows THEN
        RAISE EXCEPTION 'Cannot infer mosque_id for public.%. Map legacy rows to their mosques before running 007.', tbl;
      END IF;
    ELSE
      EXECUTE format('UPDATE public.%I SET mosque_id = $1 WHERE mosque_id IS NULL', tbl) USING sole_mosque;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN mosque_id SET NOT NULL', tbl);

    IF tbl = 'tribe_flag_settings' THEN
      -- The client requests id=1 within each mosque. Allow one such row per mosque.
      SELECT c.conname INTO old_pk FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = 'id'
      WHERE c.conrelid = 'public.tribe_flag_settings'::regclass
        AND c.contype = 'p' AND c.conkey = ARRAY[a.attnum];
      IF old_pk IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.tribe_flag_settings DROP CONSTRAINT %I', old_pk);
        ALTER TABLE public.tribe_flag_settings ADD PRIMARY KEY (mosque_id);
      ELSE
        ALTER TABLE public.tribe_flag_settings ADD UNIQUE (mosque_id);
      END IF;
    END IF;
  END LOOP;

  -- Legacy tribe tables used UUIDs for students from a different schema.
  -- There is no UUID-to-student mapping in public.students. Keep the old
  -- columns and their constraints, and never guess an existing student's ID.
  FOREACH tbl IN ARRAY ARRAY['tribe_students','tribe_logs']
  LOOP
    IF EXISTS (SELECT FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = tbl
                 AND column_name = 'student_id' AND data_type = 'uuid') THEN
      EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE', tbl);
      EXECUTE format('SELECT EXISTS (SELECT FROM public.%I WHERE student_id IS NOT NULL)', tbl)
        INTO has_rows;
      IF has_rows THEN
        RAISE EXCEPTION 'public.%.student_id contains UUIDs. Map them to public.students.id before running 007.', tbl;
      END IF;
      EXECUTE format('ALTER TABLE public.%I RENAME COLUMN student_id TO legacy_student_uuid', tbl);
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN legacy_student_uuid DROP NOT NULL,
                                             ALTER COLUMN legacy_student_uuid DROP DEFAULT', tbl);
      IF tbl = 'tribe_students' THEN
        ALTER TABLE public.tribe_students ADD COLUMN student_id integer UNIQUE NOT NULL
          REFERENCES public.students(id) ON DELETE CASCADE;
      ELSE
        ALTER TABLE public.tribe_logs ADD COLUMN student_id integer
          REFERENCES public.students(id) ON DELETE SET NULL;
      END IF;
    END IF;
  END LOOP;

  -- Copy existing rewards once, keeping the legacy columns and subsequent edits.
  FOR setting IN SELECT * FROM (VALUES
    ('attendance_present','student_attendance',1),
    ('recitation_excellent','excellent_page',3),
    ('recitation_good','good_page',2),
    ('recitation_average','medium_page',1),
    ('curriculum_completed','assignment_completion',2)
  ) AS mapping(old_col,new_col,initial_value)
  LOOP
    IF NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema = 'public'
                   AND table_name = 'tribe_flag_settings' AND column_name = setting.new_col) THEN
      EXECUTE format('ALTER TABLE public.tribe_flag_settings ADD COLUMN %I integer NOT NULL DEFAULT %s',
                     setting.new_col, setting.initial_value);
      IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema = 'public'
                 AND table_name = 'tribe_flag_settings' AND column_name = setting.old_col) THEN
        EXECUTE format('UPDATE public.tribe_flag_settings SET %I = %I WHERE %I IS NOT NULL',
                       setting.new_col, setting.old_col, setting.old_col);
        -- New mosques also need to satisfy required legacy fields.
        IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema = 'public'
                   AND table_name = 'tribe_flag_settings' AND column_name = setting.old_col
                   AND is_nullable = 'NO' AND column_default IS NULL
                   AND is_identity = 'NO' AND is_generated = 'NEVER') THEN
          EXECUTE format('ALTER TABLE public.tribe_flag_settings ALTER COLUMN %I SET DEFAULT %s',
                         setting.old_col, setting.initial_value);
        END IF;
      END IF;
    END IF;
  END LOOP;
END $upgrade$;

ALTER TABLE public.tribe_logs
  ADD COLUMN IF NOT EXISTS student_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS reason text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_007_tribe_logs ON public.tribe_logs(mosque_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_007_tribe_students ON public.tribe_students(mosque_id,tribe_id);
INSERT INTO public.tribe_flag_settings(mosque_id,id) OVERRIDING SYSTEM VALUE
  SELECT m.id,1 FROM public.mosques m
  WHERE NOT EXISTS (SELECT FROM public.tribe_flag_settings f WHERE f.mosque_id = m.id)
  ON CONFLICT (mosque_id) DO NOTHING;

ALTER TABLE public.tribes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tribes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tribes TO authenticated;
DROP POLICY IF EXISTS anis_manage ON public.tribes;
CREATE POLICY anis_manage ON public.tribes FOR ALL TO authenticated
  USING ((SELECT public.rls_current_role()) = 'SUPER_ADMIN');
GRANT SELECT ON public.tribes TO anon;
DROP POLICY IF EXISTS anis_tv ON public.tribes;
CREATE POLICY anis_tv ON public.tribes FOR SELECT TO anon, authenticated
  USING (mosque_id IN (SELECT id FROM public.mosques WHERE is_active));

ALTER TABLE public.badges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.badges FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.badges TO authenticated;
DROP POLICY IF EXISTS anis_manage ON public.badges;
CREATE POLICY anis_manage ON public.badges FOR ALL TO authenticated
  USING ((SELECT public.rls_current_role()) = 'SUPER_ADMIN');
GRANT SELECT ON public.badges TO anon;
DROP POLICY IF EXISTS anis_tv ON public.badges;
CREATE POLICY anis_tv ON public.badges FOR SELECT TO anon, authenticated
  USING (mosque_id IN (SELECT id FROM public.mosques WHERE is_active));

ALTER TABLE public.tribe_flag_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tribe_flag_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tribe_flag_settings TO authenticated;
DROP POLICY IF EXISTS anis_manage ON public.tribe_flag_settings;
CREATE POLICY anis_manage ON public.tribe_flag_settings FOR ALL TO authenticated
  USING ((SELECT public.rls_current_role()) = 'SUPER_ADMIN');

ALTER TABLE public.tribe_students ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tribe_students FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tribe_students TO authenticated;
DROP POLICY IF EXISTS anis_manage ON public.tribe_students;
CREATE POLICY anis_manage ON public.tribe_students FOR ALL TO authenticated
  USING ((SELECT public.rls_current_role()) = 'SUPER_ADMIN')
  WITH CHECK ((SELECT public.rls_current_role()) = 'SUPER_ADMIN'
    AND (student_id,mosque_id) IN (SELECT id,mosque_id FROM public.students)
    AND (tribe_id,mosque_id) IN (SELECT id,mosque_id FROM public.tribes));

ALTER TABLE public.tribe_badges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tribe_badges FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tribe_badges TO authenticated;
DROP POLICY IF EXISTS anis_manage ON public.tribe_badges;
CREATE POLICY anis_manage ON public.tribe_badges FOR ALL TO authenticated
  USING ((SELECT public.rls_current_role()) = 'SUPER_ADMIN');

ALTER TABLE public.tribe_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tribe_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tribe_logs TO authenticated;
DROP POLICY IF EXISTS anis_manage ON public.tribe_logs;
CREATE POLICY anis_manage ON public.tribe_logs FOR ALL TO authenticated
  USING ((SELECT public.rls_current_role()) = 'SUPER_ADMIN');

-- Award a badge and its score together. Avoid granting direct score updates to teachers.
-- Existing tribes and badges use UUIDs, while fresh installs use integers.
CREATE OR REPLACE FUNCTION public.rpc_award_badge(
  p_mosque_id integer, p_tribe_id public.tribes.id%TYPE, p_badge_id public.badges.id%TYPE, p_note text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor public.users%ROWTYPE;
  badge public.badges%ROWTYPE;
  tribe_name text;
  result public.tribe_logs%ROWTYPE;
BEGIN
  SELECT * INTO STRICT actor FROM public.users WHERE id = public.rls_current_user_id();
  IF actor.role <> 'SUPER_ADMIN' AND NOT (actor.role = 'TEACHER' AND actor.mosque_id = p_mosque_id
    AND EXISTS (SELECT FROM public.halaqat WHERE mosque_id = p_mosque_id
      AND stage IN ('middle_high','intensive') AND public.rls_can_access_halaqa(id))) THEN
    RAISE EXCEPTION 'Badge award denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO STRICT badge FROM public.badges WHERE id = p_badge_id AND mosque_id = p_mosque_id;
  UPDATE public.tribes SET score = score + badge.required_flags WHERE id = p_tribe_id AND mosque_id = p_mosque_id
    RETURNING name INTO STRICT tribe_name;
  INSERT INTO public.tribe_badges(mosque_id,tribe_id,badge_id) VALUES(p_mosque_id,p_tribe_id,p_badge_id);
  INSERT INTO public.tribe_logs(mosque_id,tribe_id,student_name,flags_added,reason)
    VALUES(p_mosque_id,p_tribe_id,actor.name,badge.required_flags,
      'منح درع «' || badge.title || '» لقبيلة «' || tribe_name || '» ' || coalesce(p_note,''))
    RETURNING * INTO result;
  RETURN to_jsonb(result);
END $$;

CREATE OR REPLACE FUNCTION public.rpc_award_flags(
  p_mosque_id integer, p_students integer[], p_rule text, p_multiplier integer, p_reason text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  reward integer;
BEGIN
  IF NOT public.rls_can_access_mosque(p_mosque_id) OR public.rls_current_role() = 'VIEWER' THEN
    RAISE EXCEPTION 'Flag award denied' USING ERRCODE = '42501';
  END IF;
  SELECT CASE p_rule
    WHEN 'student_attendance' THEN student_attendance WHEN 'excellent_page' THEN excellent_page
    WHEN 'good_page' THEN good_page WHEN 'medium_page' THEN medium_page
    WHEN 'assignment_completion' THEN assignment_completion WHEN 'awqaf_certificate' THEN awqaf_certificate
  END * p_multiplier INTO STRICT reward FROM public.tribe_flag_settings WHERE mosque_id = p_mosque_id;
  IF reward IS NULL OR reward < 0 OR p_multiplier <= 0 THEN
    RAISE EXCEPTION 'Invalid flag rule' USING ERRCODE = '22023';
  END IF;
  IF reward = 0 THEN RETURN; END IF;
  WITH awarded AS (
    INSERT INTO public.tribe_logs(mosque_id,tribe_id,student_id,student_name,flags_added,reason)
      SELECT ts.mosque_id,ts.tribe_id,s.id,s.name,reward,p_reason
      FROM public.tribe_students ts JOIN public.students s ON s.id=ts.student_id AND s.mosque_id=ts.mosque_id
      JOIN public.tribes t ON t.id=ts.tribe_id AND t.mosque_id=ts.mosque_id
      WHERE ts.mosque_id=p_mosque_id AND s.id=ANY(p_students) AND public.rls_can_operate_student(s.id)
    RETURNING tribe_id
  )
  UPDATE public.tribes t SET score = score + totals.n * reward
    FROM (SELECT tribe_id,count(*) AS n FROM awarded GROUP BY tribe_id) totals
    WHERE t.id = totals.tribe_id AND t.mosque_id=p_mosque_id;
END $$;
REVOKE ALL ON FUNCTION public.rpc_award_badge(integer,public.tribes.id%TYPE,public.badges.id%TYPE,text),
  public.rpc_award_flags(integer,integer[],text,integer,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_award_badge(integer,public.tribes.id%TYPE,public.badges.id%TYPE,text),
  public.rpc_award_flags(integer,integer[],text,integer,text) TO authenticated;


CREATE OR REPLACE FUNCTION public.rpc_order_halaqat(p_mosque_id integer,p_ids integer[])
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE n integer;
BEGIN
  UPDATE public.halaqat h SET sort_order = pos
    FROM unnest(p_ids) WITH ORDINALITY AS requested(id,pos)
    WHERE h.id=requested.id AND h.mosque_id=p_mosque_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> cardinality(p_ids) THEN RAISE EXCEPTION 'Invalid circle list' USING ERRCODE='42501'; END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.rpc_remove_assignment(p_mosque_id integer,p_id integer)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE item record;
BEGIN
  PERFORM id FROM public.assignments WHERE id=p_id AND mosque_id=p_mosque_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Assignment unavailable' USING ERRCODE='42501'; END IF;
  FOR item IN SELECT id,student_id FROM public.student_assignments
    WHERE assignment_id=p_id AND mosque_id=p_mosque_id ORDER BY student_id
  LOOP
    PERFORM public.rpc_revert_student_points('assignment',item.id,p_mosque_id,item.student_id);
  END LOOP;
  DELETE FROM public.assignments WHERE id=p_id AND mosque_id=p_mosque_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Assignment removal denied' USING ERRCODE='42501'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.rpc_set_attendance_status(
  p_mosque_id integer,p_session_id integer,p_student_id integer,p_status text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  day_text text;
  previous text;
  reward integer;
BEGIN
  SELECT date::text INTO STRICT day_text FROM public.attendance_sessions
    WHERE id=p_session_id AND mosque_id=p_mosque_id FOR UPDATE;
  SELECT status INTO previous FROM public.attendance_entries
    WHERE session_id=p_session_id AND student_id=p_student_id AND mosque_id=p_mosque_id;
  INSERT INTO public.attendance_entries(mosque_id,session_id,student_id,status)
    VALUES(p_mosque_id,p_session_id,p_student_id,p_status)
    ON CONFLICT (session_id,student_id) DO UPDATE SET status=excluded.status;
  IF coalesce(previous IN ('present','late'),false) <> (p_status IN ('present','late')) THEN
    PERFORM public.rpc_revert_student_points('attendance',p_session_id,p_mosque_id,p_student_id);
    SELECT points_attendance INTO STRICT reward FROM public.mosques WHERE id=p_mosque_id;
    IF reward <> 0 AND p_status IN ('present','late') THEN
      PERFORM public.rpc_adjust_student_points(p_student_id,p_mosque_id,reward,
        'تعديل حضور ' || day_text,'attendance',p_session_id);
    END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.rpc_assign_tribes(p_mosque_id integer,p_changes jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF public.rls_current_role() IS DISTINCT FROM 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'Assignment denied' USING ERRCODE='42501';
  END IF;
  DELETE FROM public.tribe_students WHERE mosque_id=p_mosque_id AND student_id IN (
    SELECT x.student_id FROM jsonb_populate_recordset(NULL::public.tribe_students,p_changes) x
    WHERE x.tribe_id IS NULL
  );
  INSERT INTO public.tribe_students(mosque_id,student_id,tribe_id)
    SELECT p_mosque_id,x.student_id,x.tribe_id
    FROM jsonb_populate_recordset(NULL::public.tribe_students,p_changes) x WHERE x.tribe_id IS NOT NULL
    ON CONFLICT(student_id) DO UPDATE SET tribe_id=excluded.tribe_id,assigned_at=now();
END $$;

REVOKE ALL ON FUNCTION public.rpc_order_halaqat(integer,integer[]),public.rpc_remove_assignment(integer,integer),
  public.rpc_set_attendance_status(integer,integer,integer,text),public.rpc_assign_tribes(integer,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_order_halaqat(integer,integer[]),public.rpc_remove_assignment(integer,integer),
  public.rpc_set_attendance_status(integer,integer,integer,text),public.rpc_assign_tribes(integer,jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
