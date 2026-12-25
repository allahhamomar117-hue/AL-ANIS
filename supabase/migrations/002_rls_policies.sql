-- Link each legacy application user to the corresponding Supabase Auth user.
-- Populate this column from a trusted provisioning flow; never accept it from
-- an unauthenticated client.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS auth_user_id UUID REFERENCES auth.users (id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_auth_user_id
  ON public.users (auth_user_id)
  WHERE auth_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.rls_current_user_id()
RETURNS INTEGER
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id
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
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.rls_current_role()
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.role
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
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.rls_can_access_mosque(p_mosque_id INTEGER)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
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
      AND (
        u.role = 'SUPER_ADMIN'
        OR u.mosque_id = p_mosque_id
      )
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_manage_mosque(p_mosque_id INTEGER)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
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
      AND (
        u.role = 'SUPER_ADMIN'
        OR (
          u.role = 'ADMIN'
          AND u.admin_scope = 'MOSQUE'
          AND u.mosque_id = p_mosque_id
        )
      )
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_manage_user(
  p_user_id INTEGER,
  p_mosque_id INTEGER
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.rls_can_manage_mosque(p_mosque_id)
    AND EXISTS (
      SELECT 1
      FROM public.users AS target_user
      WHERE target_user.id = p_user_id
        AND target_user.mosque_id = p_mosque_id
    )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_access_halaqa(p_halaqa_id INTEGER)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users AS u
    JOIN public.halaqat AS h
      ON h.id = p_halaqa_id
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND u.is_active = TRUE
      AND (
        u.role = 'SUPER_ADMIN'
        OR EXISTS (
          SELECT 1 FROM public.mosques AS m
          WHERE m.id = u.mosque_id AND m.is_active = TRUE
        )
      )
      AND (
        u.role = 'SUPER_ADMIN'
        OR (
          u.mosque_id = h.mosque_id
          AND CASE
            WHEN u.role = 'ADMIN' AND u.admin_scope = 'MOSQUE' THEN TRUE
            WHEN u.role = 'ADMIN' AND u.admin_scope = 'SECTION' THEN
              EXISTS (
                SELECT 1
                FROM public.user_departments AS ud
                WHERE ud.user_id = u.id
                  AND ud.mosque_id = u.mosque_id
                  AND ud.department = h.department
              )
              OR h.teacher_id = u.id
              OR EXISTS (
                SELECT 1 FROM public.teacher_halaqat AS th
                WHERE th.user_id = u.id AND th.halaqa_id = h.id
              )
            WHEN u.role = 'SUPERVISOR' THEN
              EXISTS (
                SELECT 1
                FROM public.user_departments AS ud
                WHERE ud.user_id = u.id
                  AND ud.mosque_id = u.mosque_id
                  AND ud.department = h.department
              )
              OR h.teacher_id = u.id
              OR EXISTS (
                SELECT 1 FROM public.teacher_halaqat AS th
                WHERE th.user_id = u.id AND th.halaqa_id = h.id
              )
            -- VIEWER is limited to the leaderboard by the existing API;
            -- raw table access would expose student contact and profile data.
            WHEN u.role = 'VIEWER' THEN FALSE
            WHEN u.role = 'TEACHER' THEN
              h.teacher_id = u.id
              OR EXISTS (
                SELECT 1 FROM public.teacher_halaqat AS th
                WHERE th.user_id = u.id AND th.halaqa_id = h.id
              )
            ELSE FALSE
          END
        )
      )
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_manage_halaqa(
  p_mosque_id INTEGER,
  p_department TEXT
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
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
      AND (
        u.role = 'SUPER_ADMIN'
        OR (
          u.role = 'ADMIN'
          AND u.mosque_id = p_mosque_id
          AND (
            u.admin_scope = 'MOSQUE'
            OR (
              u.admin_scope = 'SECTION'
              AND EXISTS (
                SELECT 1
                FROM public.user_departments AS ud
                WHERE ud.user_id = u.id
                  AND ud.mosque_id = u.mosque_id
                  AND ud.department = p_department
              )
            )
          )
        )
      )
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_manage_halaqa_row(
  p_halaqa_id INTEGER,
  p_mosque_id INTEGER
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.halaqat AS h
    WHERE h.id = p_halaqa_id
      AND h.mosque_id = p_mosque_id
      AND public.rls_can_manage_halaqa(h.mosque_id, h.department)
      AND public.rls_can_access_halaqa(h.id)
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_operate_halaqa(p_halaqa_id INTEGER)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.rls_current_role() IN ('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR', 'TEACHER')
    AND public.rls_can_access_halaqa(p_halaqa_id)
$$;

CREATE OR REPLACE FUNCTION public.rls_halaqa_matches_mosque(
  p_halaqa_id INTEGER,
  p_mosque_id INTEGER
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.halaqat AS h
    WHERE h.id = p_halaqa_id
      AND h.mosque_id = p_mosque_id
      AND public.rls_can_access_halaqa(h.id)
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_student_matches_mosque(
  p_student_id INTEGER,
  p_mosque_id INTEGER
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.students AS s
    JOIN public.halaqat AS h
      ON h.id = s.halaqa_id
     AND h.mosque_id = s.mosque_id
    WHERE s.id = p_student_id
      AND s.mosque_id = p_mosque_id
      AND public.rls_can_access_halaqa(h.id)
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_manage_teacher_assignment(
  p_user_id INTEGER,
  p_halaqa_id INTEGER,
  p_mosque_id INTEGER
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users AS target_user
    JOIN public.halaqat AS h
      ON h.id = p_halaqa_id
     AND h.mosque_id = p_mosque_id
    WHERE target_user.id = p_user_id
      AND target_user.mosque_id = p_mosque_id
      AND public.rls_can_manage_halaqa(h.mosque_id, h.department)
      AND public.rls_can_access_halaqa(h.id)
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_access_recitation(
  p_student_id INTEGER,
  p_halaqa_id INTEGER,
  p_mosque_id INTEGER,
  p_for_write BOOLEAN
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.students AS s
    JOIN public.halaqat AS h
      ON h.id = s.halaqa_id
     AND h.mosque_id = s.mosque_id
    WHERE s.id = p_student_id
      AND s.mosque_id = p_mosque_id
      AND (p_halaqa_id IS NULL OR h.id = p_halaqa_id)
      AND CASE
        WHEN p_for_write THEN public.rls_can_operate_halaqa(h.id)
        ELSE public.rls_can_access_halaqa(h.id)
      END
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_access_student(p_student_id INTEGER)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.students AS s
    JOIN public.halaqat AS h
      ON h.id = s.halaqa_id
     AND h.mosque_id = s.mosque_id
    WHERE s.id = p_student_id
      AND public.rls_can_access_halaqa(h.id)
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_operate_student(p_student_id INTEGER)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.students AS s
    JOIN public.halaqat AS h
      ON h.id = s.halaqa_id
     AND h.mosque_id = s.mosque_id
    WHERE s.id = p_student_id
      AND public.rls_can_operate_halaqa(h.id)
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_access_attendance_entry(
  p_session_id INTEGER,
  p_student_id INTEGER,
  p_mosque_id INTEGER
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.attendance_sessions AS attendance_session
    JOIN public.students AS student
      ON student.id = p_student_id
     AND student.halaqa_id = attendance_session.halaqa_id
     AND student.mosque_id = attendance_session.mosque_id
    JOIN public.halaqat AS halaqa
      ON halaqa.id = attendance_session.halaqa_id
     AND halaqa.mosque_id = attendance_session.mosque_id
    WHERE attendance_session.id = p_session_id
      AND attendance_session.mosque_id = p_mosque_id
      AND public.rls_can_access_halaqa(attendance_session.halaqa_id)
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_operate_attendance_entry(
  p_session_id INTEGER,
  p_student_id INTEGER,
  p_mosque_id INTEGER
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.attendance_sessions AS attendance_session
    JOIN public.students AS student
      ON student.id = p_student_id
     AND student.halaqa_id = attendance_session.halaqa_id
     AND student.mosque_id = attendance_session.mosque_id
    JOIN public.halaqat AS halaqa
      ON halaqa.id = attendance_session.halaqa_id
     AND halaqa.mosque_id = attendance_session.mosque_id
    WHERE attendance_session.id = p_session_id
      AND attendance_session.mosque_id = p_mosque_id
      AND public.rls_can_operate_halaqa(attendance_session.halaqa_id)
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_access_student_assignment(
  p_assignment_id INTEGER,
  p_student_id INTEGER,
  p_mosque_id INTEGER
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.assignments AS assignment
    JOIN public.students AS student
      ON student.id = p_student_id
     AND student.halaqa_id = assignment.halaqa_id
     AND student.mosque_id = assignment.mosque_id
    JOIN public.halaqat AS h
      ON h.id = assignment.halaqa_id
     AND h.mosque_id = assignment.mosque_id
     AND h.department = 'INTENSIVE'
    WHERE assignment.id = p_assignment_id
      AND assignment.mosque_id = p_mosque_id
      AND public.rls_can_access_halaqa(assignment.halaqa_id)
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_operate_student_assignment(
  p_assignment_id INTEGER,
  p_student_id INTEGER,
  p_mosque_id INTEGER
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.assignments AS assignment
    JOIN public.students AS student
      ON student.id = p_student_id
     AND student.halaqa_id = assignment.halaqa_id
     AND student.mosque_id = assignment.mosque_id
    JOIN public.halaqat AS h
      ON h.id = assignment.halaqa_id
     AND h.mosque_id = assignment.mosque_id
     AND h.department = 'INTENSIVE'
    WHERE assignment.id = p_assignment_id
      AND assignment.mosque_id = p_mosque_id
      AND public.rls_can_operate_halaqa(assignment.halaqa_id)
  )
$$;

CREATE OR REPLACE FUNCTION public.rls_can_manage_assignment(
  p_halaqa_id INTEGER,
  p_mosque_id INTEGER
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.halaqat AS h
    WHERE h.id = p_halaqa_id
      AND h.mosque_id = p_mosque_id
      AND h.department = 'INTENSIVE'
      AND public.rls_can_operate_halaqa(h.id)
  )
$$;

REVOKE ALL ON FUNCTION public.rls_current_user_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_current_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_access_mosque(INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_manage_mosque(INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_manage_user(INTEGER, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_access_halaqa(INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_manage_halaqa(INTEGER, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_manage_halaqa_row(INTEGER, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_operate_halaqa(INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_halaqa_matches_mosque(INTEGER, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_student_matches_mosque(INTEGER, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_manage_teacher_assignment(INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_access_recitation(INTEGER, INTEGER, INTEGER, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_access_student(INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_operate_student(INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_access_attendance_entry(INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_operate_attendance_entry(INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_access_student_assignment(INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_operate_student_assignment(INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rls_can_manage_assignment(INTEGER, INTEGER) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.rls_current_user_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_current_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_access_mosque(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_manage_mosque(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_manage_user(INTEGER, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_access_halaqa(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_manage_halaqa(INTEGER, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_manage_halaqa_row(INTEGER, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_operate_halaqa(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_halaqa_matches_mosque(INTEGER, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_student_matches_mosque(INTEGER, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_manage_teacher_assignment(INTEGER, INTEGER, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_access_recitation(INTEGER, INTEGER, INTEGER, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_access_student(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_operate_student(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_access_attendance_entry(INTEGER, INTEGER, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_operate_attendance_entry(INTEGER, INTEGER, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_access_student_assignment(INTEGER, INTEGER, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_operate_student_assignment(INTEGER, INTEGER, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_can_manage_assignment(INTEGER, INTEGER) TO authenticated;

ALTER TABLE public.mosques ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.halaqat ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teacher_halaqat ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fajr_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.point_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.awqaf_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_assignments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.mosques, public.users, public.user_departments,
  public.otp_codes, public.halaqat, public.teacher_halaqat, public.students,
  public.attendance_sessions, public.attendance_entries, public.fajr_attendance,
  public.recitations, public.point_transactions, public.awqaf_records,
  public.assignments, public.student_assignments
FROM anon, authenticated;

GRANT SELECT ON public.mosques TO anon, authenticated;
GRANT UPDATE ON public.mosques TO authenticated;
GRANT INSERT, DELETE ON public.mosques TO authenticated;

GRANT SELECT (
  id, mosque_id, name, username, phone_number, country_code, role,
  admin_scope, fcm_token, is_active, created_at
) ON public.users TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_departments TO authenticated;
GRANT SELECT ON public.halaqat, public.teacher_halaqat TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.halaqat, public.teacher_halaqat TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.students, public.attendance_sessions,
  public.attendance_entries, public.fajr_attendance, public.recitations,
  public.point_transactions, public.awqaf_records, public.assignments,
  public.student_assignments TO authenticated;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO authenticated;

CREATE POLICY mosques_public_read_active ON public.mosques
  FOR SELECT TO anon USING (is_active = TRUE);
CREATE POLICY mosques_authenticated_read ON public.mosques
  FOR SELECT TO authenticated
  USING (is_active = TRUE OR public.rls_can_access_mosque(id));
CREATE POLICY mosques_authenticated_update ON public.mosques
  FOR UPDATE TO authenticated
  USING (public.rls_can_manage_mosque(id))
  WITH CHECK (public.rls_can_manage_mosque(id));
CREATE POLICY mosques_authenticated_insert ON public.mosques
  FOR INSERT TO authenticated
  WITH CHECK (public.rls_current_role() = 'SUPER_ADMIN');
CREATE POLICY mosques_authenticated_delete ON public.mosques
  FOR DELETE TO authenticated
  USING (public.rls_current_role() = 'SUPER_ADMIN');

CREATE POLICY users_read_self_or_mosque_admin ON public.users
  FOR SELECT TO authenticated
  USING (
    id = public.rls_current_user_id()
    OR (
      public.rls_current_role() IN ('ADMIN', 'SUPER_ADMIN')
      AND public.rls_can_access_mosque(mosque_id)
    )
  );

CREATE POLICY user_departments_read_scope ON public.user_departments
  FOR SELECT TO authenticated
  USING (
    user_id = public.rls_current_user_id()
    OR (
      public.rls_current_role() IN ('ADMIN', 'SUPER_ADMIN')
      AND public.rls_can_access_mosque(mosque_id)
    )
  );
CREATE POLICY user_departments_insert_managed_user ON public.user_departments
  FOR INSERT TO authenticated
  WITH CHECK (public.rls_can_manage_user(user_id, mosque_id));
CREATE POLICY user_departments_update_managed_user ON public.user_departments
  FOR UPDATE TO authenticated
  USING (public.rls_can_manage_user(user_id, mosque_id))
  WITH CHECK (public.rls_can_manage_user(user_id, mosque_id));
CREATE POLICY user_departments_delete_managed_user ON public.user_departments
  FOR DELETE TO authenticated
  USING (public.rls_can_manage_user(user_id, mosque_id));

CREATE POLICY halaqat_read_in_scope ON public.halaqat
  FOR SELECT TO authenticated
  USING (public.rls_can_access_halaqa(id));
CREATE POLICY halaqat_insert_managed_scope ON public.halaqat
  FOR INSERT TO authenticated
  WITH CHECK (public.rls_can_manage_halaqa(mosque_id, department));
CREATE POLICY halaqat_update_managed_scope ON public.halaqat
  FOR UPDATE TO authenticated
  USING (public.rls_can_manage_halaqa(mosque_id, department))
  WITH CHECK (public.rls_can_manage_halaqa(mosque_id, department));
CREATE POLICY halaqat_delete_managed_scope ON public.halaqat
  FOR DELETE TO authenticated
  USING (public.rls_can_manage_halaqa(mosque_id, department));

CREATE POLICY teacher_halaqat_read_scope ON public.teacher_halaqat
  FOR SELECT TO authenticated
  USING (
    (
      user_id = public.rls_current_user_id()
      AND public.rls_halaqa_matches_mosque(halaqa_id, mosque_id)
      AND public.rls_can_access_halaqa(halaqa_id)
    )
    OR public.rls_can_manage_teacher_assignment(user_id, halaqa_id, mosque_id)
  );
CREATE POLICY teacher_halaqat_insert_managed_scope ON public.teacher_halaqat
  FOR INSERT TO authenticated
  WITH CHECK (public.rls_can_manage_teacher_assignment(user_id, halaqa_id, mosque_id));
CREATE POLICY teacher_halaqat_update_managed_scope ON public.teacher_halaqat
  FOR UPDATE TO authenticated
  USING (public.rls_can_manage_teacher_assignment(user_id, halaqa_id, mosque_id))
  WITH CHECK (public.rls_can_manage_teacher_assignment(user_id, halaqa_id, mosque_id));
CREATE POLICY teacher_halaqat_delete_managed_scope ON public.teacher_halaqat
  FOR DELETE TO authenticated
  USING (public.rls_can_manage_teacher_assignment(user_id, halaqa_id, mosque_id));

CREATE POLICY students_read_halaqa_scope ON public.students
  FOR SELECT TO authenticated
  USING (public.rls_can_access_student(id));
CREATE POLICY students_insert_managed_scope ON public.students
  FOR INSERT TO authenticated
  WITH CHECK (public.rls_can_manage_halaqa_row(halaqa_id, mosque_id));
CREATE POLICY students_update_managed_scope ON public.students
  FOR UPDATE TO authenticated
  USING (public.rls_can_manage_halaqa_row(halaqa_id, mosque_id))
  WITH CHECK (public.rls_can_manage_halaqa_row(halaqa_id, mosque_id));
CREATE POLICY students_delete_managed_scope ON public.students
  FOR DELETE TO authenticated
  USING (public.rls_can_manage_halaqa_row(halaqa_id, mosque_id));

CREATE POLICY attendance_sessions_read_halaqa_scope ON public.attendance_sessions
  FOR SELECT TO authenticated
  USING (public.rls_halaqa_matches_mosque(halaqa_id, mosque_id)
    AND public.rls_can_access_halaqa(halaqa_id));
CREATE POLICY attendance_sessions_insert_halaqa_scope ON public.attendance_sessions
  FOR INSERT TO authenticated
  WITH CHECK (public.rls_halaqa_matches_mosque(halaqa_id, mosque_id)
    AND public.rls_can_operate_halaqa(halaqa_id)
    AND (recorded_by IS NULL OR recorded_by = public.rls_current_user_id()));
CREATE POLICY attendance_sessions_update_halaqa_scope ON public.attendance_sessions
  FOR UPDATE TO authenticated
  USING (public.rls_halaqa_matches_mosque(halaqa_id, mosque_id)
    AND public.rls_can_operate_halaqa(halaqa_id))
  WITH CHECK (public.rls_halaqa_matches_mosque(halaqa_id, mosque_id)
    AND public.rls_can_operate_halaqa(halaqa_id)
    AND (recorded_by IS NULL OR recorded_by = public.rls_current_user_id()));
CREATE POLICY attendance_sessions_delete_halaqa_scope ON public.attendance_sessions
  FOR DELETE TO authenticated
  USING (public.rls_halaqa_matches_mosque(halaqa_id, mosque_id)
    AND public.rls_can_operate_halaqa(halaqa_id));

CREATE POLICY attendance_entries_read_halaqa_scope ON public.attendance_entries
  FOR SELECT TO authenticated
  USING (public.rls_can_access_attendance_entry(session_id, student_id, mosque_id));
CREATE POLICY attendance_entries_insert_halaqa_scope ON public.attendance_entries
  FOR INSERT TO authenticated
  WITH CHECK (public.rls_can_operate_attendance_entry(session_id, student_id, mosque_id));
CREATE POLICY attendance_entries_update_halaqa_scope ON public.attendance_entries
  FOR UPDATE TO authenticated
  USING (public.rls_can_operate_attendance_entry(session_id, student_id, mosque_id))
  WITH CHECK (public.rls_can_operate_attendance_entry(session_id, student_id, mosque_id));
CREATE POLICY attendance_entries_delete_halaqa_scope ON public.attendance_entries
  FOR DELETE TO authenticated
  USING (public.rls_can_operate_attendance_entry(session_id, student_id, mosque_id));

CREATE POLICY fajr_attendance_read_student_scope ON public.fajr_attendance
  FOR SELECT TO authenticated
  USING (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_access_student(student_id));
CREATE POLICY fajr_attendance_insert_student_scope ON public.fajr_attendance
  FOR INSERT TO authenticated
  WITH CHECK (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_operate_student(student_id)
    AND (recorded_by IS NULL OR recorded_by = public.rls_current_user_id()));
CREATE POLICY fajr_attendance_update_student_scope ON public.fajr_attendance
  FOR UPDATE TO authenticated
  USING (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_operate_student(student_id))
  WITH CHECK (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_operate_student(student_id)
    AND (recorded_by IS NULL OR recorded_by = public.rls_current_user_id()));
CREATE POLICY fajr_attendance_delete_student_scope ON public.fajr_attendance
  FOR DELETE TO authenticated
  USING (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_operate_student(student_id));

CREATE POLICY recitations_read_student_scope ON public.recitations
  FOR SELECT TO authenticated
  USING (public.rls_can_access_recitation(student_id, halaqa_id, mosque_id, FALSE));
CREATE POLICY recitations_insert_student_scope ON public.recitations
  FOR INSERT TO authenticated
  WITH CHECK (
    public.rls_can_access_recitation(student_id, halaqa_id, mosque_id, TRUE)
    AND (recorded_by IS NULL OR recorded_by = public.rls_current_user_id())
  );
CREATE POLICY recitations_update_student_scope ON public.recitations
  FOR UPDATE TO authenticated
  USING (public.rls_can_access_recitation(student_id, halaqa_id, mosque_id, TRUE))
  WITH CHECK (
    public.rls_can_access_recitation(student_id, halaqa_id, mosque_id, TRUE)
    AND (recorded_by IS NULL OR recorded_by = public.rls_current_user_id())
  );
CREATE POLICY recitations_delete_student_scope ON public.recitations
  FOR DELETE TO authenticated
  USING (public.rls_can_access_recitation(student_id, halaqa_id, mosque_id, TRUE));

CREATE POLICY point_transactions_read_student_scope ON public.point_transactions
  FOR SELECT TO authenticated
  USING (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_access_student(student_id));
CREATE POLICY point_transactions_insert_student_scope ON public.point_transactions
  FOR INSERT TO authenticated
  WITH CHECK (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_operate_student(student_id)
    AND (created_by IS NULL OR created_by = public.rls_current_user_id()));
CREATE POLICY point_transactions_update_student_scope ON public.point_transactions
  FOR UPDATE TO authenticated
  USING (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_operate_student(student_id))
  WITH CHECK (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_operate_student(student_id)
    AND (created_by IS NULL OR created_by = public.rls_current_user_id()));
CREATE POLICY point_transactions_delete_student_scope ON public.point_transactions
  FOR DELETE TO authenticated
  USING (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_operate_student(student_id));

CREATE POLICY awqaf_records_read_student_scope ON public.awqaf_records
  FOR SELECT TO authenticated
  USING (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_access_student(student_id));
CREATE POLICY awqaf_records_insert_staff_scope ON public.awqaf_records
  FOR INSERT TO authenticated
  WITH CHECK (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_operate_student(student_id)
    AND public.rls_current_role() IN ('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR')
    AND (created_by IS NULL OR created_by = public.rls_current_user_id()));
CREATE POLICY awqaf_records_update_staff_scope ON public.awqaf_records
  FOR UPDATE TO authenticated
  USING (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_operate_student(student_id)
    AND public.rls_current_role() IN ('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'))
  WITH CHECK (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_operate_student(student_id)
    AND public.rls_current_role() IN ('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR')
    AND (created_by IS NULL OR created_by = public.rls_current_user_id()));
CREATE POLICY awqaf_records_delete_staff_scope ON public.awqaf_records
  FOR DELETE TO authenticated
  USING (public.rls_student_matches_mosque(student_id, mosque_id)
    AND public.rls_can_operate_student(student_id)
    AND public.rls_current_role() IN ('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR'));

CREATE POLICY assignments_read_halaqa_scope ON public.assignments
  FOR SELECT TO authenticated
  USING (public.rls_halaqa_matches_mosque(halaqa_id, mosque_id)
    AND public.rls_can_access_halaqa(halaqa_id));
CREATE POLICY assignments_insert_halaqa_scope ON public.assignments
  FOR INSERT TO authenticated
  WITH CHECK (public.rls_can_manage_assignment(halaqa_id, mosque_id)
    AND (created_by IS NULL OR created_by = public.rls_current_user_id()));
CREATE POLICY assignments_update_halaqa_scope ON public.assignments
  FOR UPDATE TO authenticated
  USING (public.rls_can_manage_assignment(halaqa_id, mosque_id))
  WITH CHECK (public.rls_can_manage_assignment(halaqa_id, mosque_id)
    AND (created_by IS NULL OR created_by = public.rls_current_user_id()));
CREATE POLICY assignments_delete_halaqa_scope ON public.assignments
  FOR DELETE TO authenticated
  USING (public.rls_can_manage_assignment(halaqa_id, mosque_id));

CREATE POLICY student_assignments_read_scope ON public.student_assignments
  FOR SELECT TO authenticated
  USING (public.rls_can_access_student_assignment(assignment_id, student_id, mosque_id));
CREATE POLICY student_assignments_insert_scope ON public.student_assignments
  FOR INSERT TO authenticated
  WITH CHECK (
    public.rls_can_operate_student_assignment(assignment_id, student_id, mosque_id)
    AND (recorded_by IS NULL OR recorded_by = public.rls_current_user_id())
  );
CREATE POLICY student_assignments_update_scope ON public.student_assignments
  FOR UPDATE TO authenticated
  USING (public.rls_can_operate_student_assignment(assignment_id, student_id, mosque_id))
  WITH CHECK (
    public.rls_can_operate_student_assignment(assignment_id, student_id, mosque_id)
    AND (recorded_by IS NULL OR recorded_by = public.rls_current_user_id())
  );
CREATE POLICY student_assignments_delete_scope ON public.student_assignments
  FOR DELETE TO authenticated
  USING (public.rls_can_operate_student_assignment(assignment_id, student_id, mosque_id));
