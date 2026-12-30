-- Installing this migration never closes a season.
BEGIN;
CREATE TABLE public.stats_archives (
  mosque_id integer NOT NULL REFERENCES public.mosques(id),
  season_label text NOT NULL CHECK (season_label ~ '^[0-9]{4}-[0-9]{4}$'),
  started_at date NOT NULL,
  -- Last included activity day can precede the actual closure of a past season.
  through_date date NOT NULL CHECK (through_date >= started_at),
  ended_at timestamptz NOT NULL DEFAULT now(),
  archived_by integer NOT NULL REFERENCES public.users(id),
  recitation_pages numeric NOT NULL CHECK (recitation_pages >= 0),
  recitation_count bigint NOT NULL CHECK (recitation_count >= 0),
  attendance_days integer NOT NULL CHECK (attendance_days >= 0),
  attendance_sessions bigint NOT NULL CHECK (attendance_sessions >= attendance_days),
  attended bigint NOT NULL CHECK (attended >= 0),
  absent bigint NOT NULL CHECK (absent >= 0),
  excused bigint NOT NULL CHECK (excused >= 0),
  attendance_rate numeric GENERATED ALWAYS AS
    (round(100.0 * attended / nullif(attended + absent + excused, 0), 2)) STORED,
  awqaf_total bigint NOT NULL CHECK (awqaf_total >= 0),
  awqaf_passed bigint NOT NULL CHECK (awqaf_passed BETWEEN 0 AND awqaf_total),
  student_count integer NOT NULL CHECK (student_count >= 0),
  halaqa_count integer NOT NULL CHECK (halaqa_count >= 0),
  fajr_total bigint NOT NULL CHECK (fajr_total >= 0),
  fajr_participants bigint NOT NULL CHECK (fajr_participants BETWEEN 0 AND fajr_total),
  monthly jsonb NOT NULL CHECK (jsonb_typeof(monthly) = 'array'
    AND jsonb_array_length(monthly) > 0),
  by_department jsonb NOT NULL CHECK (jsonb_typeof(by_department) = 'object'),
  PRIMARY KEY (mosque_id, season_label)
);

ALTER TABLE public.stats_archives ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stats_archives FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.stats_archives TO authenticated;
CREATE POLICY archive_full_read ON public.stats_archives
  FOR SELECT TO authenticated
  USING (public.rls_can_manage_mosque(mosque_id));

CREATE SCHEMA anis_seasons;
REVOKE ALL ON SCHEMA anis_seasons FROM PUBLIC, anon, authenticated, service_role;

-- September is a default grouping for unarchived dates, never a scheduled closure.
CREATE FUNCTION anis_seasons.label(start_year integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT start_year::text || '-' || (start_year + 1)::text;
$$;

-- Operational days use the centre's local date. No calendar-year eligibility check.
CREATE FUNCTION anis_seasons.today() RETURNS date
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (now() AT TIME ZONE 'Asia/Baghdad')::date;
$$;

-- A late close of an older season must not consume the following season.
CREATE FUNCTION anis_seasons.last_day(mid integer, base integer) RETURNS date
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT least(anis_seasons.today(), coalesce(
    (SELECT started_at FROM public.stats_archives WHERE mosque_id = mid AND season_label = anis_seasons.label(base+1)),
    make_date(base+1,9,1)) - 1);
$$;

-- Awqaf only records YYYY-MM. Use one consistent activity date in all paths.
CREATE FUNCTION anis_seasons.exam_day(exam text) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT (exam || '-01')::date;
$$;

-- Same numeric month format for the live dashboard and the frozen snapshot.
-- Legacy deployments also store ISO dates in text columns.
CREATE FUNCTION anis_seasons.snapshot(mid integer, span daterange, dept text, restricted boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH h AS (
    SELECT id, is_active FROM public.halaqat
    WHERE mosque_id = mid AND (dept IS NULL OR department = dept)
      AND (NOT restricted OR public.rls_can_access_halaqa(id))
  ), st AS (
    SELECT s.id, s.is_active AND s.status = 'active' AS active
    FROM public.students s JOIN h ON h.id = s.halaqa_id WHERE s.mosque_id = mid
  ), rec AS (
    SELECT date_trunc('month',r.recited_at::date::timestamp) AS m, count(*) AS readings,
      sum(public.anis_pages(r.type,r.page_number,r.to_page,r.surah_number)) AS pages
    FROM public.recitations r
    WHERE r.mosque_id = mid AND r.recited_at::date <@ span
      AND ((dept IS NULL AND NOT restricted) OR r.halaqa_id IN (SELECT id FROM h))
    GROUP BY 1
  ), att AS (
    SELECT date_trunc('month',s.date::date::timestamp) AS m,
      count(DISTINCT s.date) AS days, count(DISTINCT s.id) AS sessions,
      count(*) FILTER (WHERE e.status IN ('present','late')) AS attended,
      count(*) FILTER (WHERE e.status = 'absent') AS absent,
      count(*) FILTER (WHERE e.status = 'excused') AS excused
    FROM public.attendance_sessions s JOIN h ON h.id = s.halaqa_id
    JOIN public.attendance_entries e ON e.session_id = s.id AND e.mosque_id = mid
    WHERE s.mosque_id = mid AND s.date::date <@ span
    GROUP BY 1
  ), exams AS (
    SELECT anis_seasons.exam_day(a.exam_month::text)::timestamp AS m,
      count(*) FILTER (WHERE a.status = 'passed') AS passed,
      count(*) FILTER (WHERE a.status = 'nominated') AS nominated,
      count(*) FILTER (WHERE a.status = 'failed') AS failed
    FROM public.awqaf_records a JOIN st ON st.id = a.student_id
    WHERE a.mosque_id = mid AND anis_seasons.exam_day(a.exam_month::text) <@ span
    GROUP BY 1
  ), fajr AS (
    SELECT count(*) AS total, count(DISTINCT f.student_id) AS participants
    FROM public.fajr_attendance f JOIN st ON st.id = f.student_id
    WHERE f.mosque_id = mid AND f.date::date <@ span
  )
  SELECT jsonb_build_object(
    'students', (SELECT count(*) FROM st WHERE active),
    'halaqat', (SELECT count(*) FROM h WHERE is_active),
    'fajrTotal', (SELECT total FROM fajr),
    'fajrParticipants', (SELECT participants FROM fajr),
    'monthly', jsonb_agg(jsonb_build_object(
      'year', extract(year FROM m)::int, 'month', extract(month FROM m)::int,
      'pages', coalesce(pages,0), 'readings', coalesce(readings,0),
      'days', coalesce(days,0), 'sessions', coalesce(sessions,0),
      'attended', coalesce(attended,0), 'absent', coalesce(absent,0),
      'excused', coalesce(excused,0), 'passed', coalesce(passed,0),
      'nominated', coalesce(nominated,0), 'failed', coalesce(failed,0)
    ) ORDER BY m)
  )
  FROM generate_series(date_trunc('month',lower(span)::timestamp),
    date_trunc('month',(upper(span)-1)::timestamp), interval '1 month') months(m)
  LEFT JOIN rec USING (m) LEFT JOIN att USING (m) LEFT JOIN exams USING (m);
$$;

-- Restrict the JSON projection in the database. Never return the full archive
-- or its list of departments to a section administrator or supervisor.
CREATE OR REPLACE FUNCTION public.rpc_statistics_seasons(p_mosque_id integer, p_department text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor public.users%ROWTYPE;
  restricted boolean;
  today date := anis_seasons.today();
  result jsonb;
BEGIN
  SELECT * INTO actor FROM public.users WHERE id = public.rls_current_user_id();
  IF NOT FOUND OR actor.role NOT IN ('ADMIN','SUPER_ADMIN','TEACHER','SUPERVISOR')
     OR (actor.role <> 'SUPER_ADMIN' AND p_mosque_id IS DISTINCT FROM actor.mosque_id)
     OR (p_department IS NOT NULL AND p_department NOT IN ('PRIMARY','MIDDLE_HIGH','INTENSIVE')) THEN
    RAISE EXCEPTION 'Invalid statistics scope' USING ERRCODE = '42501';
  END IF;
  restricted := actor.role = 'TEACHER' OR
    (actor.role = 'ADMIN' AND actor.admin_scope = 'SECTION' AND p_department IS NULL);
  IF (actor.role = 'SUPERVISOR' OR (actor.role = 'ADMIN' AND actor.admin_scope = 'SECTION' AND NOT restricted))
     AND NOT EXISTS (SELECT FROM public.user_departments d WHERE d.user_id = actor.id
       AND d.mosque_id = p_mosque_id AND d.department = p_department) THEN
    RAISE EXCEPTION 'Invalid department' USING ERRCODE = '42501';
  END IF;

  WITH mos AS (
    SELECT id FROM public.mosques WHERE is_active AND (p_mosque_id IS NULL OR id = p_mosque_id)
  ), h AS (
    SELECT h.id, h.mosque_id FROM public.halaqat h JOIN mos ON mos.id = h.mosque_id
    WHERE (p_department IS NULL OR h.department = p_department)
      AND (NOT restricted OR public.rls_can_access_halaqa(h.id))
  ), st AS (
    SELECT s.id, s.mosque_id FROM public.students s JOIN h ON h.id = s.halaqa_id AND h.mosque_id = s.mosque_id
  ), activity(mid,day) AS (
    SELECT r.mosque_id, r.recited_at::date
      FROM public.recitations r JOIN mos ON mos.id = r.mosque_id
      WHERE (p_department IS NULL AND NOT restricted) OR r.halaqa_id IN (SELECT id FROM h)
    UNION SELECT a.mosque_id, a.date::date
      FROM public.attendance_sessions a JOIN h ON h.id = a.halaqa_id AND h.mosque_id = a.mosque_id
    UNION SELECT a.mosque_id, anis_seasons.exam_day(a.exam_month::text)
      FROM public.awqaf_records a JOIN st ON st.id = a.student_id AND st.mosque_id = a.mosque_id
    UNION SELECT f.mosque_id, f.date::date
      FROM public.fajr_attendance f JOIN st ON st.id = f.student_id AND st.mosque_id = f.mosque_id
    UNION SELECT a.mosque_id, a.date::date
      FROM public.assignments a JOIN h ON h.id = a.halaqa_id AND h.mosque_id = a.mosque_id
  ), dates AS (
    -- Retained recitations and certificates must never recreate a closed season.
    SELECT mid, day FROM activity
    WHERE day <= today AND NOT EXISTS (SELECT FROM public.stats_archives a
      WHERE a.mosque_id = mid AND day BETWEEN a.started_at AND a.through_date)
    UNION SELECT id, today FROM mos WHERE NOT EXISTS (SELECT FROM public.stats_archives a
      WHERE a.mosque_id = mos.id AND a.season_label = anis_seasons.label(extract(year FROM today - interval '8 months')::int))
  ), anchors AS (
    SELECT mid, day, extract(year FROM day - interval '8 months')::int AS y FROM dates
  ), live AS (
    -- Activities outside a shortened archive belong to the adjacent open season.
    SELECT mid, y + CASE WHEN a.season_label IS NULL THEN 0
                         WHEN day < a.started_at THEN -1 ELSE 1 END AS base,
           min(day) AS first_day
    FROM anchors LEFT JOIN public.stats_archives a
      ON a.mosque_id = mid AND a.season_label = anis_seasons.label(y)
    GROUP BY 1,2
  ), periods AS (
    SELECT mid, anis_seasons.label(base) AS label,
      greatest(prev.through_date + 1, least(make_date(base,9,1), first_day)) AS first_day,
      anis_seasons.last_day(mid,base) AS last_day
    FROM live
    LEFT JOIN public.stats_archives prev ON prev.mosque_id = mid AND prev.season_label = anis_seasons.label(base-1)
    -- A gap between two closed seasons must not reopen either archive.
    WHERE NOT EXISTS (SELECT FROM public.stats_archives a
      WHERE a.mosque_id = mid AND a.season_label = anis_seasons.label(base))
  ), seasons AS (
    SELECT mid, label, first_day, NULL::timestamptz AS closed,
      anis_seasons.snapshot(mid, daterange(first_day,last_day,'[]'), p_department, restricted) AS summary
    FROM periods WHERE first_day <= last_day
    UNION ALL
    SELECT a.mosque_id, a.season_label, a.started_at, a.ended_at,
      CASE WHEN p_department IS NOT NULL THEN a.by_department -> p_department
           ELSE jsonb_build_object('monthly',a.monthly,'students',a.student_count,'halaqat',a.halaqa_count,
             'fajrTotal',a.fajr_total,'fajrParticipants',a.fajr_participants) END
    FROM public.stats_archives a JOIN mos ON mos.id = a.mosque_id WHERE NOT restricted
  )
  SELECT jsonb_agg(jsonb_build_object('seasonLabel',label,'startedAt',first_day,
    'endedAt',closed,'archived',closed IS NOT NULL) || summary ORDER BY first_day,mid)
  INTO result FROM seasons;
  RETURN jsonb_build_object('mosqueId',p_mosque_id,'seasons',coalesce(result,'[]'::jsonb));
END;
$$;

-- Staff can distinguish closed dates from missing rosters without reading totals.
CREATE OR REPLACE FUNCTION public.rpc_is_season_closed(p_mosque_id integer, p_date date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.stats_archives a WHERE a.mosque_id = p_mosque_id AND p_date BETWEEN a.started_at AND a.through_date
      AND public.rls_can_access_mosque(p_mosque_id)
      AND public.rls_current_role() IN ('SUPER_ADMIN','ADMIN','TEACHER','SUPERVISOR')
  );
$$;

-- Block writes to closed operational dates, including backdated RPC calls.
-- Retained recitations and certificates remain readable for student history.
CREATE FUNCTION anis_seasons.guard_date() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  activity_day date;
  label text;
  mid integer;
  row_data jsonb;
BEGIN
  FOR row_data IN SELECT to_jsonb(NEW) UNION ALL SELECT to_jsonb(OLD) WHERE TG_OP = 'UPDATE'
  LOOP
    -- Updating the metadata of an existing certificate or recitation does
    -- not create a new activity or move it into a different season.
    IF TG_OP = 'UPDATE' AND TG_ARGV[0] <> 'date'
       AND NEW.mosque_id = OLD.mosque_id
       AND to_jsonb(NEW)->>TG_ARGV[0] = to_jsonb(OLD)->>TG_ARGV[0] THEN RETURN NEW; END IF;
    mid := (row_data->>'mosque_id')::int;
    activity_day := CASE WHEN TG_ARGV[0] = 'exam_month' THEN anis_seasons.exam_day(row_data->>TG_ARGV[0])
      ELSE (row_data->>TG_ARGV[0])::date END;
    SELECT season_label INTO label FROM public.stats_archives
      WHERE mosque_id = mid AND activity_day BETWEEN started_at AND through_date;
    IF FOUND THEN
      RAISE EXCEPTION 'الموسم % مغلق', label USING ERRCODE = '55000';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER season_date BEFORE INSERT OR UPDATE ON public.attendance_sessions
  FOR EACH ROW EXECUTE FUNCTION anis_seasons.guard_date('date');
CREATE TRIGGER season_date BEFORE INSERT OR UPDATE ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION anis_seasons.guard_date('date');
CREATE TRIGGER season_date BEFORE INSERT OR UPDATE ON public.fajr_attendance
  FOR EACH ROW EXECUTE FUNCTION anis_seasons.guard_date('date');
CREATE TRIGGER season_date BEFORE INSERT OR UPDATE OF recited_at, mosque_id ON public.recitations
  FOR EACH ROW EXECUTE FUNCTION anis_seasons.guard_date('recited_at');
CREATE TRIGGER season_date BEFORE INSERT OR UPDATE OF exam_month, mosque_id ON public.awqaf_records
  FOR EACH ROW EXECUTE FUNCTION anis_seasons.guard_date('exam_month');

-- Match the underlying activity, never the text of a reward or its entry time.
CREATE FUNCTION anis_seasons.rewards(mid integer)
RETURNS TABLE(id integer, student_id integer, delta integer, activity_day date, entry_day date, valid boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.id, p.student_id, p.delta,
    coalesce(s.date::date,f.date::date,a.date::date),
    (p.created_at::timestamptz AT TIME ZONE 'Asia/Baghdad')::date,
    coalesce(st.mosque_id = mid AND p.mosque_id = mid AND CASE p.kind
      WHEN 'attendance' THEN s.mosque_id = mid
      WHEN 'fajr' THEN f.mosque_id = mid AND f.student_id = p.student_id
      WHEN 'assignment' THEN a.mosque_id = mid AND sa.mosque_id = mid AND sa.student_id = p.student_id
    END, false)
  FROM public.point_transactions p
  LEFT JOIN public.students st ON st.id = p.student_id
  LEFT JOIN public.attendance_sessions s ON p.kind = 'attendance' AND s.id = p.reference_id
  LEFT JOIN public.fajr_attendance f ON p.kind = 'fajr' AND f.id = p.reference_id
  LEFT JOIN public.student_assignments sa ON p.kind = 'assignment' AND sa.id = p.reference_id
  LEFT JOIN public.assignments a ON a.id = sa.assignment_id
  WHERE p.kind IN ('attendance','fajr','assignment')
    AND mid IN (p.mosque_id,s.mosque_id,f.mosque_id,a.mosque_id);
$$;

-- Identical preconditions for preview and commit, independently of the UI.
CREATE FUNCTION anis_seasons.period(mid integer, label text, first_day date) RETURNS daterange
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  base integer;
  last_day date;
  prev_end date;
BEGIN
  IF public.rls_current_role() IS DISTINCT FROM 'SUPER_ADMIN' OR public.rls_current_user_id() IS NULL THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT FROM public.mosques WHERE id = mid AND is_active)
     OR label IS NULL OR label !~ '^[1-9][0-9]{3}-[0-9]{4}$' OR first_day IS NULL THEN
    RAISE EXCEPTION 'اختر مسجداً واحداً وموسماً دراسياً' USING ERRCODE = '22023';
  END IF;
  base := left(label,4)::int;
  IF label <> anis_seasons.label(base) THEN
    RAISE EXCEPTION 'اسم الموسم غير صحيح' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT FROM public.stats_archives WHERE mosque_id = mid AND season_label = label) THEN
    RAISE EXCEPTION 'تم إغلاق الموسم مسبقاً' USING ERRCODE = '55000';
  END IF;
  SELECT through_date INTO prev_end FROM public.stats_archives
    WHERE mosque_id = mid AND season_label = anis_seasons.label(base-1);
  last_day := anis_seasons.last_day(mid,base);
  IF first_day > last_day OR first_day <= prev_end OR
     first_day < least(make_date(base,1,1), prev_end + 1)
     OR EXISTS (SELECT FROM public.stats_archives a WHERE a.mosque_id = mid
       AND a.started_at <= last_day AND a.through_date >= first_day) THEN
    RAISE EXCEPTION 'تاريخ البداية غير صالح أو يتداخل مع موسم مغلق' USING ERRCODE = '22023';
  END IF;
  RETURN daterange(first_day,last_day,'[]');
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_preview_season_close(p_mosque_id integer, p_season_label text, p_started_at date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  mid integer := p_mosque_id;
  span daterange;
  summary jsonb;
  counts jsonb;
  totals jsonb;
  revision text;
BEGIN
  span := anis_seasons.period(mid,p_season_label,p_started_at);
  IF EXISTS (
    SELECT FROM public.attendance_sessions s
    LEFT JOIN public.halaqat h ON h.id = s.halaqa_id
    LEFT JOIN public.attendance_entries e ON e.session_id = s.id
    LEFT JOIN public.students st ON st.id = e.student_id
    WHERE mid IN (s.mosque_id,e.mosque_id) AND s.date::date <@ span
      AND (h.mosque_id IS DISTINCT FROM mid OR s.mosque_id <> mid OR
        (e.id IS NOT NULL AND (e.mosque_id <> mid OR st.mosque_id IS DISTINCT FROM mid)))
    UNION ALL
    SELECT FROM public.assignments a
    LEFT JOIN public.halaqat h ON h.id = a.halaqa_id
    LEFT JOIN public.student_assignments sa ON sa.assignment_id = a.id
    LEFT JOIN public.students st ON st.id = sa.student_id
    WHERE mid IN (a.mosque_id,sa.mosque_id) AND a.date::date <@ span
      AND (h.mosque_id IS DISTINCT FROM mid OR a.mosque_id <> mid OR
        (sa.id IS NOT NULL AND (sa.mosque_id <> mid OR st.mosque_id IS DISTINCT FROM mid)))
    UNION ALL
    SELECT FROM public.fajr_attendance f LEFT JOIN public.students st ON st.id = f.student_id
    WHERE f.mosque_id = mid AND f.date::date <@ span AND st.mosque_id IS DISTINCT FROM mid
    UNION ALL
    SELECT FROM anis_seasons.rewards(mid) r WHERE NOT r.valid AND (r.activity_day <@ span OR r.entry_day <@ span)
    UNION ALL
    SELECT FROM public.awqaf_records WHERE mosque_id = mid AND exam_month::text !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
  ) THEN
    RAISE EXCEPTION 'تحتاج تواريخ السبر أو روابط المسجد والنقاط إلى مراجعة قبل الإغلاق';
  END IF;
  summary := anis_seasons.snapshot(mid,span,NULL,false);
  SELECT jsonb_build_object(
    'pages', sum(pages), 'readings', sum(readings), 'sessions', sum(sessions), 'days', sum(days),
    'attended', sum(attended), 'absent', sum(absent), 'excused', sum(excused),
    'passed', sum(passed), 'candidates', sum(passed + nominated + failed)
  ) INTO totals FROM jsonb_to_recordset(summary->'monthly') AS m(
    pages numeric, readings bigint, sessions bigint, days bigint, attended bigint, absent bigint,
    excused bigint, passed bigint, nominated bigint, failed bigint
  );
  -- Row versions catch edits with identical aggregate counts. Only the revision
  -- is returned to the administrator. No underlying row IDs are archived.
  WITH sessions AS (
    SELECT id, xmin AS ver FROM public.attendance_sessions WHERE mosque_id = mid AND date::date <@ span
  ), tasks AS (
    SELECT id, xmin AS ver FROM public.assignments WHERE mosque_id = mid AND date::date <@ span
  ), rewards AS (
    SELECT * FROM anis_seasons.rewards(mid) WHERE activity_day <@ span AND valid
  ), source_rows(kind,id,ver) AS (
    SELECT 'sessions', id, ver FROM sessions
    UNION ALL SELECT 'entries', id, xmin FROM public.attendance_entries WHERE session_id IN (SELECT id FROM sessions)
    UNION ALL SELECT 'assignments', id, ver FROM tasks
    UNION ALL SELECT 'completions', id, xmin FROM public.student_assignments WHERE assignment_id IN (SELECT id FROM tasks)
    UNION ALL SELECT 'fajr', id, xmin FROM public.fajr_attendance WHERE mosque_id = mid AND date::date <@ span
    UNION ALL SELECT 'rewards', id, xmin FROM public.point_transactions WHERE id IN (SELECT id FROM rewards)
    UNION ALL SELECT 'exams', id, xmin FROM public.awqaf_records WHERE mosque_id = mid AND anis_seasons.exam_day(exam_month::text) <@ span
    UNION ALL SELECT 'readings', id, xmin FROM public.recitations WHERE mosque_id = mid AND recited_at::date <@ span
    UNION ALL SELECT 'students', id, xmin FROM public.students WHERE mosque_id = mid
    UNION ALL SELECT 'halaqat', id, xmin FROM public.halaqat WHERE mosque_id = mid
  )
  SELECT jsonb_build_object(
    'sessions', count(*) FILTER (WHERE kind = 'sessions'),
    'entries', count(*) FILTER (WHERE kind = 'entries'),
    'assignments', count(*) FILTER (WHERE kind = 'assignments'),
    'completions', count(*) FILTER (WHERE kind = 'completions'),
    'fajr', count(*) FILTER (WHERE kind = 'fajr'),
    'rewards', count(*) FILTER (WHERE kind = 'rewards'),
    'settlements', (SELECT count(DISTINCT student_id) FROM rewards),
    'reallocated', (SELECT count(*) FROM rewards WHERE NOT (entry_day <@ span))
  ), md5(string_agg(kind || id::text || ':' || ver::text, ',' ORDER BY kind,id))
  INTO counts, revision FROM source_rows;
  IF (counts->>'sessions')::bigint + (counts->>'assignments')::bigint + (counts->>'fajr')::bigint
    + (totals->>'readings')::bigint + (totals->>'candidates')::bigint = 0 THEN
    RAISE EXCEPTION 'لا توجد بيانات لهذا الموسم';
  END IF;
  RETURN jsonb_build_object('mosqueId',mid,'seasonLabel',p_season_label,
    'startedAt',lower(span),'throughDate',upper(span)-1,'counts',counts,'totals',totals,
    'revision',revision,'summary',summary,'mosque',(SELECT name FROM public.mosques WHERE id = mid));
END;
$$;

CREATE FUNCTION anis_seasons.balances(mid integer) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_object_agg(s.id,jsonb_build_array(s.points,coalesce(p.balance,0)))
  FROM public.students s LEFT JOIN (
    SELECT student_id, sum(delta) AS balance FROM public.point_transactions
    WHERE mosque_id = mid GROUP BY student_id
  ) p ON p.student_id = s.id WHERE s.mosque_id = mid;
$$;

-- Single PostgREST transaction. The client supplies the preview only for an
-- equality check. All writes use freshly computed server data.
CREATE OR REPLACE FUNCTION public.rpc_close_season(
  p_mosque_id integer, p_season_label text, p_started_at date, p_confirmation text, p_acknowledged boolean, p_preview jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  mid integer := p_mosque_id;
  span daterange;
  actor integer := public.rls_current_user_id();
  preview jsonb;
  snap jsonb;
  totals jsonb;
  counts jsonb;
  departments jsonb;
  archived public.stats_archives%ROWTYPE;
  before_balances jsonb;
  affected bigint;
  merged bigint;
BEGIN
  PERFORM anis_seasons.period(mid,p_season_label,p_started_at);
  IF p_acknowledged IS DISTINCT FROM TRUE OR p_confirmation IS DISTINCT FROM ('تصفير موسم ' || p_season_label)
    OR p_preview IS NULL THEN
    RAISE EXCEPTION 'العبارة أو الإقرار غير مطابق' USING ERRCODE = '22023';
  END IF;
  IF NOT pg_try_advisory_xact_lock(mid,hashtext('season-close')) THEN
    RAISE EXCEPTION 'إغلاق الموسم قيد التنفيذ' USING ERRCODE = '55P03';
  END IF;
  -- Existing clients also issue direct PostgREST writes. NOWAIT fails safely
  -- if a writer is active, and concurrent readers can continue.
  LOCK TABLE public.mosques, public.users, public.halaqat, public.students, public.recitations,
    public.awqaf_records, public.attendance_sessions, public.attendance_entries,
    public.assignments, public.student_assignments, public.fajr_attendance, public.point_transactions
    IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  IF EXISTS (
    SELECT FROM pg_catalog.pg_constraint c WHERE c.contype = 'f'
    AND c.confrelid IN ('public.attendance_sessions'::regclass,'public.attendance_entries'::regclass,
      'public.assignments'::regclass,'public.student_assignments'::regclass,
      'public.fajr_attendance'::regclass,'public.point_transactions'::regclass)
    AND c.confdeltype IN ('c','n','d')
    AND NOT ((c.confrelid = 'public.attendance_sessions'::regclass AND c.conrelid = 'public.attendance_entries'::regclass)
      OR (c.confrelid = 'public.assignments'::regclass AND c.conrelid = 'public.student_assignments'::regclass))
  ) THEN RAISE EXCEPTION 'Unexpected dependent table'; END IF;

  preview := public.rpc_preview_season_close(mid,p_season_label,p_started_at);
  IF preview IS DISTINCT FROM p_preview THEN
    RAISE EXCEPTION 'تغيّرت البيانات. أعد المعاينة قبل الإغلاق' USING ERRCODE = '40001';
  END IF;
  -- Use the exact bounds checked under the lock, even if another season just closed.
  span := daterange(p_started_at,(preview->>'throughDate')::date,'[]');
  snap := preview->'summary';
  totals := preview->'totals';
  counts := preview->'counts';
  SELECT jsonb_object_agg(d,anis_seasons.snapshot(mid,span,d,false)) INTO departments
    FROM unnest(ARRAY['PRIMARY','MIDDLE_HIGH','INTENSIVE']) d;
  INSERT INTO public.stats_archives (
    mosque_id, season_label, started_at, through_date, archived_by, recitation_pages, recitation_count,
    attendance_days, attendance_sessions, attended, absent, excused, awqaf_total, awqaf_passed,
    student_count, halaqa_count, fajr_total, fajr_participants, monthly, by_department
  ) VALUES (
    mid, p_season_label, lower(span), upper(span)-1, actor, (totals->>'pages')::numeric, (totals->>'readings')::bigint,
    (totals->>'days')::int, (totals->>'sessions')::bigint, (totals->>'attended')::bigint,
    (totals->>'absent')::bigint, (totals->>'excused')::bigint, (totals->>'candidates')::bigint,
    (totals->>'passed')::bigint, (snap->>'students')::int, (snap->>'halaqat')::int,
    (snap->>'fajrTotal')::bigint, (snap->>'fajrParticipants')::bigint, snap->'monthly', departments
  ) RETURNING * INTO STRICT archived;

  IF archived.monthly IS DISTINCT FROM snap->'monthly' OR archived.by_department IS DISTINCT FROM departments
    OR archived.mosque_id <> mid OR archived.season_label <> p_season_label
    OR archived.started_at <> lower(span) OR archived.through_date <> upper(span)-1 OR archived.ended_at <> now() OR archived.archived_by <> actor
    OR archived.attended + archived.absent + archived.excused <> (counts->>'entries')::bigint
    OR archived.student_count <> (snap->>'students')::int OR archived.halaqa_count <> (snap->>'halaqat')::int
    OR archived.fajr_total <> (counts->>'fajr')::bigint
    OR archived.fajr_participants <> (SELECT count(DISTINCT student_id) FROM public.fajr_attendance
        WHERE mosque_id = mid AND date::date <@ span)
    OR ARRAY[archived.recitation_count,archived.recitation_pages] IS DISTINCT FROM
       (SELECT ARRAY[count(*),coalesce(sum(public.anis_pages(type,page_number,to_page,surah_number)),0)]
        FROM public.recitations WHERE mosque_id = mid AND recited_at::date <@ span)
    OR ARRAY[archived.awqaf_total,archived.awqaf_passed] IS DISTINCT FROM
       (SELECT ARRAY[count(*),count(*) FILTER (WHERE status='passed')] FROM public.awqaf_records
        WHERE mosque_id = mid AND anis_seasons.exam_day(exam_month::text) <@ span)
    OR ARRAY[archived.attendance_days,archived.attendance_sessions,archived.attended,archived.absent,archived.excused]
       IS DISTINCT FROM (SELECT ARRAY[count(DISTINCT s.date), count(DISTINCT s.id),
         count(*) FILTER (WHERE e.status IN ('present','late')),count(*) FILTER (WHERE e.status='absent'),
         count(*) FILTER (WHERE e.status='excused')] FROM public.attendance_sessions s
         JOIN public.attendance_entries e ON e.session_id = s.id AND e.mosque_id = mid
         WHERE s.mosque_id = mid AND s.date::date <@ span)
  THEN RAISE EXCEPTION 'Archive verification failed'; END IF;

  before_balances := anis_seasons.balances(mid);
  WITH removed AS (
    DELETE FROM public.point_transactions p USING anis_seasons.rewards(mid) r
    WHERE r.valid AND r.activity_day <@ span AND p.mosque_id = mid AND p.id = r.id
    RETURNING p.student_id,p.delta
  ), settlements AS (
    INSERT INTO public.point_transactions(mosque_id,student_id,kind,delta,reason,created_by,created_at)
    SELECT mid,student_id,'adjustment',sum(delta)::integer,'تسوية موسم ' || p_season_label,actor,
      archived.ended_at
    FROM removed GROUP BY student_id RETURNING id
  )
  SELECT (SELECT count(*) FROM removed), count(*) INTO affected, merged FROM settlements;
  IF affected <> (counts->>'rewards')::bigint OR merged <> (counts->>'settlements')::bigint THEN
    RAISE EXCEPTION 'Point settlement mismatch';
  END IF;

  DELETE FROM public.attendance_entries e USING public.attendance_sessions s
    WHERE e.session_id = s.id AND e.mosque_id = mid AND s.mosque_id = mid AND s.date::date <@ span;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> (counts->>'entries')::bigint THEN RAISE EXCEPTION 'Entry mismatch'; END IF;
  DELETE FROM public.attendance_sessions WHERE mosque_id = mid AND date::date <@ span;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> (counts->>'sessions')::bigint THEN RAISE EXCEPTION 'Session mismatch'; END IF;
  DELETE FROM public.student_assignments sa USING public.assignments a
    WHERE sa.assignment_id = a.id AND sa.mosque_id = mid AND a.mosque_id = mid AND a.date::date <@ span;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> (counts->>'completions')::bigint THEN RAISE EXCEPTION 'Completion mismatch'; END IF;
  DELETE FROM public.assignments WHERE mosque_id = mid AND date::date <@ span;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> (counts->>'assignments')::bigint THEN RAISE EXCEPTION 'Assignment mismatch'; END IF;
  DELETE FROM public.fajr_attendance WHERE mosque_id = mid AND date::date <@ span;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> (counts->>'fajr')::bigint OR before_balances IS DISTINCT FROM anis_seasons.balances(mid)
    OR NOT EXISTS (SELECT FROM public.stats_archives a WHERE a.mosque_id = mid AND a.season_label = p_season_label AND a = archived)
  THEN RAISE EXCEPTION 'Season closure verification failed'; END IF;
  RETURN jsonb_build_object('seasonLabel',p_season_label,'mosqueId',mid,'endedAt',archived.ended_at);
END;
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA anis_seasons FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.rpc_statistics_seasons(integer,text),
  public.rpc_is_season_closed(integer,date),
  public.rpc_preview_season_close(integer,text,date),
  public.rpc_close_season(integer,text,date,text,boolean,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_statistics_seasons(integer,text),
  public.rpc_is_season_closed(integer,date),
  public.rpc_preview_season_close(integer,text,date),
  public.rpc_close_season(integer,text,date,text,boolean,jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
