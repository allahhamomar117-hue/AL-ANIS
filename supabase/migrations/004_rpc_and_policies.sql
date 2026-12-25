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
    WHERE (p_from IS NULL OR attendance_session.date >= p_from)
      AND (p_to IS NULL OR attendance_session.date <= p_to)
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
    WHERE (p_from IS NULL OR r.recited_at >= p_from)
      AND (p_to IS NULL OR r.recited_at <= p_to)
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

CREATE OR REPLACE FUNCTION public.rpc_public_fajr_leaderboard(
  p_slug TEXT,
  p_date DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target_mosque public.mosques%ROWTYPE;
  result_data JSONB;
  target_date DATE := COALESCE(p_date, CURRENT_DATE);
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
      WHEN total_fajr >= 40 THEN 'وسام رجال الفجر 👑'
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
          AND NULLIF(btrim(f.date::text), '')::date = target_date
      ),
      'totalStudentsCount', JSONB_ARRAY_LENGTH(result_data)
    )
  );
END;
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

  IF p_kind IN ('manual', 'adjustment') THEN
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
