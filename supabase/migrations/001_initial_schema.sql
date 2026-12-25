-- =====================================================================
-- الأنيس | هيكلية قاعدة البيانات (PostgreSQL / Supabase)
--
-- نظير schema.sql بأنواع Postgres. الفروق المقصودة:
--   INTEGER PRIMARY KEY AUTOINCREMENT → GENERATED ALWAYS AS IDENTITY
--   INTEGER (منطقي 0/1)               → BOOLEAN
--   TEXT DEFAULT (datetime('now'))    → TIMESTAMPTZ DEFAULT now()
--   PRAGMA foreign_keys               → مفعّل دائماً في Postgres
-- أبقِ هذا الملف متوافقاً مع schema.sql عند أي تعديل على المخطط.
-- =====================================================================

-- المستخدمون: المدير والمشرفون والمدرّسون
CREATE TABLE IF NOT EXISTS mosques (
  id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       TEXT        NOT NULL,
  slug       TEXT        NOT NULL UNIQUE,
  logo_url   TEXT,
  is_active  BOOLEAN     NOT NULL DEFAULT TRUE,
  points_attendance INTEGER NOT NULL DEFAULT 10,
  points_recitation_excellent INTEGER NOT NULL DEFAULT 30,
  points_recitation_good INTEGER NOT NULL DEFAULT 25,
  points_recitation_needs INTEGER NOT NULL DEFAULT 20,
  points_recitation_min INTEGER NOT NULL DEFAULT 1,
  points_fajr_prayer INTEGER NOT NULL DEFAULT 20,
  points_awqaf_juz INTEGER NOT NULL DEFAULT 100,
  points_assignment INTEGER NOT NULL DEFAULT 25,
  student_board_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  student_board_paused_message TEXT DEFAULT 'جاري تحديث لوحة الأوائل وتدقيق النقاط... ترقّبوا النتائج قريباً بإذن الله ✨',
  quick_add_reasons TEXT,
  quick_deduct_reasons TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO mosques (id, name, slug, is_active)
OVERRIDING SYSTEM VALUE VALUES (1, 'الأنيس', 'al-anis', TRUE)
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('public.mosques', 'id'),
              (SELECT MAX(id) FROM public.mosques), TRUE);

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id     INTEGER     NOT NULL DEFAULT 1 REFERENCES mosques (id),
  name          TEXT        NOT NULL,
  username      TEXT,
  password_hash TEXT,
  phone_number  TEXT,
  country_code  TEXT        NOT NULL DEFAULT '963',
  role          TEXT        NOT NULL DEFAULT 'TEACHER'
                            CHECK (role IN ('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR', 'TEACHER', 'VIEWER')),
  admin_scope   TEXT        NOT NULL DEFAULT 'MOSQUE'
                            CHECK (admin_scope IN ('MOSQUE', 'SECTION')),
  fcm_token     TEXT,
  is_active     BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (country_code, phone_number)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username);

-- أقسام الحساب — علاقة متعدّد إلى متعدّد (الترقية 017).
-- القائمة الفارغة = المعهد كلّه (المدير العام)، وليست «بلا صلاحية».
CREATE TABLE IF NOT EXISTS user_departments (
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  mosque_id  INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  department TEXT    NOT NULL
                     CHECK (department IN ('PRIMARY', 'MIDDLE_HIGH', 'INTENSIVE')),
  PRIMARY KEY (user_id, department)
);
CREATE INDEX IF NOT EXISTS idx_user_departments_user
  ON user_departments (user_id);

-- رموز التحقق المؤقتة (OTP)
CREATE TABLE IF NOT EXISTS otp_codes (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  country_code  TEXT        NOT NULL,
  phone_number  TEXT        NOT NULL,
  code          TEXT        NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  consumed_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_codes (country_code, phone_number);

-- الحلقات
CREATE TABLE IF NOT EXISTS halaqat (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id     INTEGER     NOT NULL DEFAULT 1 REFERENCES mosques (id),
  name          TEXT        NOT NULL UNIQUE,
  teacher_id    INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  schedule_time TEXT,
  location      TEXT,
  -- المرحلة الدراسية: primary | middle_high | intensive (يتحقق منها الـ API)
  stage         TEXT,
  -- قسم المعهد. يقبل NULL للحلقات السابقة للترقية 012 وحدها.
  department    TEXT        CHECK (department IS NULL
                                   OR department IN ('PRIMARY', 'MIDDLE_HIGH', 'INTENSIVE')),
  is_active     BOOLEAN     NOT NULL DEFAULT TRUE,
  -- ترتيب العرض اليدوي (الترقية 018). 0 = لم يُرتَّب بعد، فيسقط إلى
  -- الترتيب الطبيعي بالاسم — راجع sortHalaqat في routes/halaqat.ts.
  sort_order    INTEGER     NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_halaqat_teacher ON halaqat (teacher_id);
-- idx_halaqat_department ليس هنا بل في fixups.pg.sql — وهذا مقصود:
--
-- `CREATE TABLE IF NOT EXISTS` مشروط بوجود الجدول، أمّا `CREATE INDEX`
-- فيُنفَّذ دائماً. فعلى قاعدة قائمة يُتخطّى إنشاء halaqat (فلا يُضاف عمود
-- department) ثم يُحاول فهرسته، فيسقط بـ
-- `column "department" does not exist` — وهو ما أوقف الإنتاج فعلاً.
--
-- ⚠ القاعدة العامة: أيّ فهرس أو قيد على عمود تضيفه fixups.pg.sql يجب أن
--   يُكتب هناك بعد إضافة العمود، لا هنا. راجع أيضاً idx_students_status.

-- إسناد المدرّسين إلى الحلقات
CREATE TABLE IF NOT EXISTS teacher_halaqat (
  user_id    INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  mosque_id  INTEGER     NOT NULL DEFAULT 1 REFERENCES mosques (id),
  halaqa_id  INTEGER     NOT NULL REFERENCES halaqat (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, halaqa_id)
);
CREATE INDEX IF NOT EXISTS idx_teacher_halaqat_user ON teacher_halaqat (user_id);

-- الطلاب
CREATE TABLE IF NOT EXISTS students (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id     INTEGER     NOT NULL DEFAULT 1 REFERENCES mosques (id),
  code          TEXT        NOT NULL UNIQUE,
  name          TEXT        NOT NULL,
  -- إلزامية: جدول students بلا عمود قسم، فانتماء الطالب إلى قسمٍ يمرّ
  -- بحلقته وحدها. وطالبٌ بلا حلقة لا يقع في نطاق أحد فلا يُرى في النظام.
  -- RESTRICT لا SET NULL: محو حلقةٍ تحمل طلاباً يُرَدّ ولا يُفرّغ حقولهم.
  halaqa_id     INTEGER     NOT NULL REFERENCES halaqat (id) ON DELETE RESTRICT,
  birth_date    DATE,
  student_phone TEXT,
  parent_phone  TEXT,
  avatar_url    TEXT,
  points        INTEGER     NOT NULL DEFAULT 0,
  -- طور الطالب: active جارٍ في الدورة، archived انتهت دورته
  status        TEXT        NOT NULL DEFAULT 'active'
                            CHECK (status IN ('active', 'archived')),
  is_active     BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_students_halaqa ON students (halaqa_id);

-- جلسة حضور واحدة لكل حلقة في اليوم
CREATE TABLE IF NOT EXISTS attendance_sessions (
  id             INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id      INTEGER     NOT NULL DEFAULT 1 REFERENCES mosques (id),
  halaqa_id      INTEGER     NOT NULL REFERENCES halaqat (id) ON DELETE CASCADE,
  date           DATE        NOT NULL,
  teacher_status TEXT        NOT NULL DEFAULT 'present'
                             CHECK (teacher_status IN ('present', 'absent')),
  notes          TEXT,
  recorded_by    INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (halaqa_id, date)
);
CREATE INDEX IF NOT EXISTS idx_sessions_date ON attendance_sessions (date);

-- حضور الطلاب داخل الجلسة
CREATE TABLE IF NOT EXISTS attendance_entries (
  id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id  INTEGER     NOT NULL DEFAULT 1 REFERENCES mosques (id),
  session_id INTEGER NOT NULL REFERENCES attendance_sessions (id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  status     TEXT    NOT NULL CHECK (status IN ('present', 'absent', 'late', 'excused')),
  UNIQUE (session_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_entries_student ON attendance_entries (student_id);

-- Fajr prayer attendance: one record per student and date.
CREATE TABLE IF NOT EXISTS fajr_attendance (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id   INTEGER     NOT NULL DEFAULT 1 REFERENCES mosques (id),
  student_id  INTEGER     NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  date        DATE        NOT NULL,
  recorded_by INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, date)
);
CREATE INDEX IF NOT EXISTS idx_fajr_date_student ON fajr_attendance (date, student_id);

-- التلاوة والتسميع
CREATE TABLE IF NOT EXISTS recitations (
  id             INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id      INTEGER     NOT NULL DEFAULT 1 REFERENCES mosques (id),
  student_id     INTEGER     NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  halaqa_id      INTEGER     REFERENCES halaqat (id) ON DELETE SET NULL,
  type           TEXT        NOT NULL CHECK (type IN ('full', 'half', 'more', 'surah')),
  page_number    INTEGER     NOT NULL,
  to_page        INTEGER,
  verse          INTEGER,
  page_completed BOOLEAN     NOT NULL DEFAULT FALSE,
  surah_number   INTEGER,
  rating         TEXT        NOT NULL CHECK (rating IN ('excellent', 'good', 'needs')),
  notes          TEXT,
  recited_at     DATE        NOT NULL,
  recorded_by    INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_recitations_student ON recitations (student_id, recited_at);
CREATE INDEX IF NOT EXISTS idx_recitations_halaqa ON recitations (halaqa_id, recited_at);
CREATE INDEX IF NOT EXISTS idx_recitations_surah ON recitations (surah_number);

-- سجل النقاط
CREATE TABLE IF NOT EXISTS point_transactions (
  id           INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id    INTEGER     NOT NULL DEFAULT 1 REFERENCES mosques (id),
  student_id   INTEGER     NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  delta        INTEGER     NOT NULL,
  reason       TEXT,
  kind         TEXT        NOT NULL DEFAULT 'manual'
                           CHECK (kind IN ('manual', 'attendance', 'recitation',
                                           'adjustment', 'awqaf', 'assignment', 'fajr')),
  reference_id INTEGER,
  created_by   INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_points_student ON point_transactions (student_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_points_fajr_reference
  ON point_transactions (kind, reference_id) WHERE kind = 'fajr';

-- سجلّات شهادات وسبر الأوقاف
CREATE TABLE IF NOT EXISTS awqaf_records (
  id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id  INTEGER     NOT NULL DEFAULT 1 REFERENCES mosques (id),
  student_id INTEGER     NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  exam_month TEXT        NOT NULL,               -- شهر السبر بصيغة YYYY-MM
  status     TEXT        NOT NULL DEFAULT 'nominated'
                         CHECK (status IN ('nominated', 'passed', 'failed')),
  -- الجزء المُختبَر 1..30. يقبل NULL للصفوف السابقة وحدها؛ الإنشاء
  -- الجديد يوجبه في POST /api/awqaf.
  juz        INTEGER     CHECK (juz IS NULL OR juz BETWEEN 1 AND 30),
  -- كل الأجزاء المرشَّح لها مفصولة بفواصل ("1,2"); juz يحمل أصغرها.
  juz_list   TEXT,
  -- حقل حرّ قديم: ارتفع عن الواجهة وبقي في الجدول لبيانات كُتبت سلفاً.
  notes      TEXT,
  created_by INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, exam_month)
);
CREATE INDEX IF NOT EXISTS idx_awqaf_month ON awqaf_records (exam_month);
CREATE INDEX IF NOT EXISTS idx_awqaf_student ON awqaf_records (student_id);

-- ==================== المقرَّرات (الواجبات) ====================
--
-- خاصّة بقسم المكثفة. مقرَّر واحد لكل حلقة في اليوم — والقيد ليس تنظيماً
-- شكلياً: بدونه ينال الطالب مضاعفات نقاط الإنجاز في اليوم الواحد فتختلّ
-- لوحة الصدارة. الحصر على INTENSIVE مفروض في طبقة الـ API
-- (assertIntensiveHalaqa)، إذ القسم صفةُ الحلقة لا صفةُ المقرَّر.
--
-- الفهارس هنا لا في fixups.pg.sql خلافاً لـ idx_halaqat_department: تلك
-- كانت على عمود يُضاف بـ ALTER إلى جدول قائم، وهذه على أعمدة جدولٍ
-- يُنشأ معها في العبارة نفسها — فإن تخطّى المحرّك CREATE TABLE لوجود
-- الجدول، فالأعمدة موجودة قطعاً.
CREATE TABLE IF NOT EXISTS assignments (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id     INTEGER     NOT NULL DEFAULT 1 REFERENCES mosques (id),
  halaqa_id     INTEGER     NOT NULL REFERENCES halaqat (id) ON DELETE CASCADE,
  title         TEXT        NOT NULL,             -- عنوان المقرَّر كما يكتبه الأستاذ
  date          DATE        NOT NULL,
  created_by    INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (halaqa_id, date)
);
CREATE INDEX IF NOT EXISTS idx_assignments_halaqa ON assignments (halaqa_id, date);

-- إنجاز طالب لمقرَّر: وجود الصفّ = أنجز، وحذفه = تراجع. لا عمود منطقي —
-- صفٌّ بـ false لا معنى له، ولا نقاطَ في الصفّ: قيمتها ثابتة في الإعدادات.
--
-- المعرّف الخاص (id) هو reference_id لحركة النقاط، فيصير سحبُ نقاط طالب
-- واحد revertPointsFor('assignment', id) بلا فلترة يدوية على student_id.
CREATE TABLE IF NOT EXISTS student_assignments (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mosque_id     INTEGER     NOT NULL DEFAULT 1 REFERENCES mosques (id),
  assignment_id INTEGER     NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  student_id    INTEGER     NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  completed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_by   INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  UNIQUE (assignment_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_student_assignments_student
  ON student_assignments (student_id);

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
