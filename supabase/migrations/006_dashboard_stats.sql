BEGIN;

-- Keep RLS in force for all reads. Only the authenticated role calls these functions.
CREATE INDEX IF NOT EXISTS idx_recitations_mosque_day ON public.recitations (mosque_id, recited_at);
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
      SELECT r.recited_at::date AS day, count(*) AS n,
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
      SELECT s.date::date AS day, count(DISTINCT s.id) AS sessions,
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
  actor text := public.rls_current_role();
  result jsonb;
BEGIN
  IF actor IS NULL OR actor = 'VIEWER' THEN
    RAISE EXCEPTION 'Dashboard unavailable for this role' USING ERRCODE = '42501';
  END IF;
  WITH recent AS (
    (SELECT 'recitation' AS kind, s.name AS student, r.created_at AS at,
            '???? ' || r.page_number AS detail
     FROM public.recitations r JOIN public.students s ON s.id=r.student_id
     WHERE r.mosque_id=p_mosque_id ORDER BY r.created_at DESC LIMIT 10)
    UNION ALL
    (SELECT 'attendance', h.name, a.created_at, '????? ???? ' || a.date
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
      WHERE a.mosque_id=p_mosque_id AND a.date::date=p_date
    )
    SELECT jsonb_build_object(
      'halaqat',(SELECT count(*) FROM public.halaqat WHERE mosque_id=p_mosque_id AND is_active),
      'students',(SELECT count(*) FROM public.students WHERE mosque_id=p_mosque_id AND is_active AND status='active'),
      'halaqatRecordedToday', recorded, 'presentToday', present,
      'attendanceRate',coalesce(round(100.0*present/nullif(total,0)),0),
      'recitationPagesToday',(SELECT coalesce(sum(public.anis_pages(type,page_number,to_page,surah_number)),0)
        FROM public.recitations WHERE mosque_id=p_mosque_id AND recited_at::date=p_date)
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
NOTIFY pgrst, 'reload schema';
COMMIT;
