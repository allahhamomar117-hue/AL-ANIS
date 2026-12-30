-- Run the whole file once in Supabase SQL Editor as postgres.
-- Keep the Results private. Passwords are returned only for new accounts.
-- Part 1: the same public RPC as migration 004, including legacy text dates.
BEGIN;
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
REVOKE ALL ON FUNCTION public.rpc_public_fajr_leaderboard(text,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_public_fajr_leaderboard(text,date) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;

-- Part 2: one atomic invocation. No permanent helper or plaintext password table.
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE OR REPLACE FUNCTION pg_temp.anis_link_users()
RETURNS TABLE (
  profile_id integer, login text, account_role text, active boolean,
  internal_email text, auth_id uuid, status text, temporary_password text
)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, extensions
AS $link$
DECLARE
  r record;
  existing auth.users%ROWTYPE;
  spaces constant text := U&'[\0009-\000D\0020\00A0\1680\2000-\200A\200E\200F\2028\2029\202F\205F\2066-\2069\3000\FEFF]+';
BEGIN
  LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE;
  FOR r IN
    WITH cleaned AS (
      SELECT u.*, COALESCE(
        NULLIF(btrim(regexp_replace(u.username, spaces, ' ', 'g')), ''),
        btrim(regexp_replace(u.name, spaces, ' ', 'g'))
      ) AS identifier
      FROM public.users u
    ), candidates AS (
      SELECT c.*, count(*) OVER (PARTITION BY lower(c.identifier)) AS matches
      FROM cleaned c
    )
    SELECT * FROM candidates WHERE auth_user_id IS NULL ORDER BY id
  LOOP
    profile_id := r.id;
    login := r.identifier;
    account_role := r.role;
    active := r.is_active;
    temporary_password := NULL;
    auth_id := NULL;
    internal_email := 'user-' || encode(sha256(convert_to(lower(login), 'UTF8')), 'hex')
                      || '@auth.anis.invalid';
    IF coalesce(login, '') = '' OR r.matches > 1 THEN
      status := 'skipped_missing_or_duplicate_login';
      RETURN NEXT;
      CONTINUE;
    END IF;

    SELECT a.* INTO existing FROM auth.users a
    WHERE lower(a.email) = internal_email AND a.deleted_at IS NULL
      AND a.is_sso_user IS NOT TRUE;
    IF FOUND THEN
      IF existing.email_confirmed_at IS NULL OR coalesce(existing.encrypted_password, '') = ''
        OR EXISTS (SELECT FROM public.users u WHERE u.auth_user_id = existing.id)
        OR NOT EXISTS (SELECT FROM auth.identities i WHERE i.user_id = existing.id
                       AND i.provider = 'email' AND lower(i.identity_data->>'email') = internal_email)
      THEN
        status := 'skipped_review_existing_auth';
        RETURN NEXT;
        CONTINUE;
      END IF;
      auth_id := existing.id;
      status := 'linked_existing';
    ELSE
      auth_id := gen_random_uuid();
      temporary_password := encode(gen_random_bytes(15), 'hex') || 'Zq7!';
      INSERT INTO auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, recovery_token, email_change_token_new, email_change,
        email_change_token_current, email_change_confirm_status, reauthentication_token,
        phone_change, phone_change_token, is_super_admin, is_sso_user, is_anonymous
      ) VALUES (
        '00000000-0000-0000-0000-000000000000', auth_id, 'authenticated', 'authenticated',
        internal_email, crypt(temporary_password, gen_salt('bf', 10)), now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('sub',auth_id,'name',r.name,'email',internal_email,'email_verified',true),
        now(), now(), '', '', '', '', '', 0, '', '', '', false, false, false
      );
      INSERT INTO auth.identities (
        id, user_id, provider_id, provider, identity_data, created_at, updated_at
      ) VALUES (
        gen_random_uuid(), auth_id, auth_id::text, 'email',
        jsonb_build_object('sub',auth_id,'email',internal_email,'email_verified',true,'phone_verified',false),
        now(), now()
      );
      status := 'created_and_linked';
    END IF;

    UPDATE public.users u SET auth_user_id = auth_id
    WHERE u.id = r.id AND u.auth_user_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Profile % changed during linking', r.id; END IF;
    RETURN NEXT;
  END LOOP;
END;
$link$;

SELECT l.*, count(*) FILTER (WHERE status IN ('created_and_linked','linked_existing')) OVER () AS linked_total,
       count(*) FILTER (WHERE status LIKE 'skipped%') OVER () AS skipped_total
FROM pg_temp.anis_link_users() l
ORDER BY profile_id;
