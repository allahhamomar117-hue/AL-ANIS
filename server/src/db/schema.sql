-- =====================================================================
-- الأنيس | هيكلية قاعدة البيانات (SQLite)
-- =====================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS mosques (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  slug       TEXT    NOT NULL UNIQUE,
  logo_url   TEXT,
  is_active  INTEGER NOT NULL DEFAULT 1,
  points_attendance INTEGER NOT NULL DEFAULT 10,
  points_recitation_excellent INTEGER NOT NULL DEFAULT 30,
  points_recitation_good INTEGER NOT NULL DEFAULT 25,
  points_recitation_needs INTEGER NOT NULL DEFAULT 20,
  points_recitation_min INTEGER NOT NULL DEFAULT 1,
  points_fajr_prayer INTEGER NOT NULL DEFAULT 20,
  points_awqaf_juz INTEGER NOT NULL DEFAULT 100,
  points_assignment INTEGER NOT NULL DEFAULT 25,
  student_board_enabled INTEGER NOT NULL DEFAULT 1,
  student_board_paused_message TEXT DEFAULT 'جاري تحديث لوحة الأوائل وتدقيق النقاط... ترقّبوا النتائج قريباً بإذن الله ✨',
  quick_add_reasons TEXT,
  quick_deduct_reasons TEXT,
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO mosques (id, name, slug, is_active)
VALUES (1, 'الأنيس', 'al-anis', 1);

-- المستخدمون: المدير والمشرفون والمدرّسون (الدخول باسم المستخدم وكلمة المرور)
--   ADMIN      : يرى كل شيء ويدير حسابات الكادر (إنشاء/تعديل/تعطيل).
--   SUPERVISOR : يرى كل الحلقات والطلاب والتقارير، بلا إدارة حسابات.
--   TEACHER    : يرى حلقاته المسندة إليه وطلابها فقط.
--   VIEWER     : شاشة العرض — لوحة الصدارة وحدها، للقراءة فقط. راجع الترقية 019.
-- ويقيّد العمود department نطاق الإداريين (ADMIN/SUPERVISOR) بقسم واحد:
-- NULL = المعهد كامل، وقيمة = ذلك القسم وحده. راجع الترقية 012.
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  mosque_id     INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  name          TEXT    NOT NULL,
  username      TEXT,                       -- اسم الدخول (فريد عند وجوده)
  password_hash TEXT,                       -- تجزئة كلمة المرور (scrypt)
  phone_number  TEXT,                       -- اختياري: الدخول باسم المستخدم
  country_code  TEXT    NOT NULL DEFAULT '963',
  role          TEXT    NOT NULL DEFAULT 'TEACHER'
                        CHECK (role IN ('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR', 'TEACHER', 'VIEWER')),
  admin_scope   TEXT    NOT NULL DEFAULT 'MOSQUE'
                        CHECK (admin_scope IN ('MOSQUE', 'SECTION')),
  fcm_token     TEXT,
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (country_code, phone_number)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username);

-- أقسام الحساب — علاقة متعدّد إلى متعدّد (الترقية 017).
-- القائمة الفارغة = المعهد كلّه (المدير العام)، وليست «بلا صلاحية».
-- لا يعني المدرّس: نطاقه حلقاته المسندة إليه.
CREATE TABLE IF NOT EXISTS user_departments (
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  mosque_id  INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  -- PRIMARY | MIDDLE_HIGH | INTENSIVE — يتحقق من القيمة الـ API
  department TEXT    NOT NULL,
  PRIMARY KEY (user_id, department)
);
CREATE INDEX IF NOT EXISTS idx_user_departments_user
  ON user_departments (user_id);

-- رموز التحقق المؤقتة (OTP)
CREATE TABLE IF NOT EXISTS otp_codes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  country_code  TEXT    NOT NULL,
  phone_number  TEXT    NOT NULL,
  code          TEXT    NOT NULL,
  expires_at    TEXT    NOT NULL,
  consumed_at   TEXT,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_codes (country_code, phone_number);

-- الحلقات
CREATE TABLE IF NOT EXISTS halaqat (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  mosque_id     INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  name          TEXT    NOT NULL UNIQUE,
  teacher_id    INTEGER REFERENCES users (id) ON DELETE SET NULL,
  schedule_time TEXT,
  location      TEXT,
  -- المرحلة الدراسية: primary | middle_high | intensive (يتحقق منها الـ API)
  stage         TEXT,
  -- قسم المعهد: PRIMARY | MIDDLE_HIGH | INTENSIVE (يتحقق منه الـ API).
  -- يقبل NULL للحلقات السابقة للترقية 012 وحدها — ولا يراها إلا المدير
  -- العام. الإنشاء الجديد يوجبه في POST /api/halaqat.
  department    TEXT,
  is_active     INTEGER NOT NULL DEFAULT 1,
  -- ترتيب العرض اليدوي (الترقية 018). 0 = لم يُرتَّب بعد، فيسقط إلى
  -- الترتيب الطبيعي بالاسم — راجع sortHalaqat في routes/halaqat.ts.
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_halaqat_teacher ON halaqat (teacher_id);
CREATE INDEX IF NOT EXISTS idx_halaqat_department ON halaqat (department);
CREATE INDEX IF NOT EXISTS idx_halaqat_sort_order ON halaqat (sort_order);

-- إسناد المدرّسين إلى الحلقات (مدرّس واحد يمكن أن يُسند إلى أكثر من حلقة).
-- نطاق رؤية المدرّس = حلقاته هنا + الحلقة التي هو أستاذها الأساسي (halaqat.teacher_id).
CREATE TABLE IF NOT EXISTS teacher_halaqat (
  user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  mosque_id   INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  halaqa_id   INTEGER NOT NULL REFERENCES halaqat (id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, halaqa_id)
);
CREATE INDEX IF NOT EXISTS idx_teacher_halaqat_user ON teacher_halaqat (user_id);

-- الطلاب
CREATE TABLE IF NOT EXISTS students (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  mosque_id     INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  code          TEXT    NOT NULL UNIQUE,          -- الرقم الأكاديمي مثل 2024001
  name          TEXT    NOT NULL,
  -- إلزامية: جدول students بلا عمود قسم، فانتماء الطالب إلى قسمٍ يمرّ
  -- بحلقته وحدها. وطالبٌ بلا حلقة لا يقع في نطاق أحد فلا يُرى في النظام.
  -- RESTRICT لا SET NULL: محو حلقةٍ تحمل طلاباً يُرَدّ ولا يُفرّغ حقولهم.
  halaqa_id     INTEGER NOT NULL REFERENCES halaqat (id) ON DELETE RESTRICT,
  birth_date    TEXT,
  student_phone TEXT,
  parent_phone  TEXT,
  avatar_url    TEXT,
  points        INTEGER NOT NULL DEFAULT 0,       -- الرصيد المحسوب من point_transactions
  -- طور الطالب: active جارٍ في الدورة، archived انتهت دورته.
  -- مستقلّ عن is_active عمداً: ذاك سجلّ أُلغي لخطأ إدخال، وهذا طالب
  -- أنهى دورته وتبقى سجلاته التاريخية كاملة.
  status        TEXT    NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active', 'archived')),
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_students_halaqa ON students (halaqa_id);

-- جلسة حضور واحدة لكل حلقة في اليوم (تشمل حالة الأستاذ)
CREATE TABLE IF NOT EXISTS attendance_sessions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  mosque_id      INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  halaqa_id      INTEGER NOT NULL REFERENCES halaqat (id) ON DELETE CASCADE,
  date           TEXT    NOT NULL,                -- YYYY-MM-DD
  teacher_status TEXT    NOT NULL DEFAULT 'present'
                         CHECK (teacher_status IN ('present', 'absent')),
  notes          TEXT,
  recorded_by    INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (halaqa_id, date)
);
CREATE INDEX IF NOT EXISTS idx_sessions_date ON attendance_sessions (date);

-- حضور الطلاب داخل الجلسة
CREATE TABLE IF NOT EXISTS attendance_entries (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  mosque_id  INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  session_id INTEGER NOT NULL REFERENCES attendance_sessions (id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  status     TEXT    NOT NULL CHECK (status IN ('present', 'absent', 'late', 'excused')),
  UNIQUE (session_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_entries_student ON attendance_entries (student_id);

-- حضور صلاة الفجر: سجل واحد للطالب في اليوم.
CREATE TABLE IF NOT EXISTS fajr_attendance (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  mosque_id   INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  student_id  INTEGER NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  date        TEXT    NOT NULL,
  recorded_by INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (student_id, date)
);
CREATE INDEX IF NOT EXISTS idx_fajr_date_student ON fajr_attendance (date, student_id);

-- التلاوة والتسميع
CREATE TABLE IF NOT EXISTS recitations (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  mosque_id      INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  student_id     INTEGER NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  halaqa_id      INTEGER REFERENCES halaqat (id) ON DELETE SET NULL,
  type           TEXT    NOT NULL CHECK (type IN ('full', 'half', 'more', 'surah')),
  page_number    INTEGER NOT NULL,                -- صفحة البداية
  to_page        INTEGER,                         -- لنوع "more"
  verse          INTEGER,                         -- لنوع "half"
  page_completed INTEGER NOT NULL DEFAULT 0,      -- لنوع "half"
  surah_number   INTEGER,                         -- 78..114 للتسميع بالسور، NULL للصفحات
  rating         TEXT    NOT NULL CHECK (rating IN ('excellent', 'good', 'needs')),
  notes          TEXT,
  recited_at     TEXT    NOT NULL,                -- YYYY-MM-DD
  recorded_by    INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_recitations_student ON recitations (student_id, recited_at);
CREATE INDEX IF NOT EXISTS idx_recitations_halaqa ON recitations (halaqa_id, recited_at);
CREATE INDEX IF NOT EXISTS idx_recitations_surah ON recitations (surah_number);

-- سجل النقاط: كل إضافة أو خصم تُقيَّد هنا، و students.points هو مجموعها
CREATE TABLE IF NOT EXISTS point_transactions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  mosque_id     INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  student_id    INTEGER NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  delta         INTEGER NOT NULL,                 -- موجب للإضافة وسالب للخصم
  reason        TEXT,
  kind          TEXT    NOT NULL DEFAULT 'manual'
                        CHECK (kind IN ('manual', 'attendance', 'recitation',
                                        'adjustment', 'awqaf', 'assignment', 'fajr')),
  reference_id  INTEGER,                          -- معرّف التلاوة أو الجلسة أو السبر أو الإنجاز
  created_by    INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_points_student ON point_transactions (student_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_points_fajr_reference
  ON point_transactions (kind, reference_id) WHERE kind = 'fajr';

-- سجلّات شهادات وسبر الأوقاف: ترشيح الطالب لدورة سبر (شهر) ونتيجته فيها.
-- سجلّ واحد لكل طالب في كل شهر — الترشيح المكرّر يُنتج حالتين متضاربتين.
CREATE TABLE IF NOT EXISTS awqaf_records (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  mosque_id     INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  student_id    INTEGER NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  exam_month    TEXT    NOT NULL,                -- شهر السبر بصيغة YYYY-MM
  status        TEXT    NOT NULL DEFAULT 'nominated'
                        CHECK (status IN ('nominated', 'passed', 'failed')),
  -- الجزء المُختبَر 1..30. يقبل NULL من أجل الصفوف السابقة للترقية 011
  -- وحدها؛ الإنشاء الجديد يوجبه في POST /api/awqaf.
  juz           INTEGER CHECK (juz IS NULL OR juz BETWEEN 1 AND 30),
  -- كل الأجزاء المرشَّح لها مفصولة بفواصل ("1,2"); juz يحمل أصغرها.
  juz_list      TEXT,
  -- حقل حرّ قديم: ارتفع عن الواجهة وبقي في الجدول لبيانات كُتبت سلفاً.
  notes         TEXT,
  created_by    INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT    NOT NULL DEFAULT (datetime('now')),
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
CREATE TABLE IF NOT EXISTS assignments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  mosque_id     INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  halaqa_id     INTEGER NOT NULL REFERENCES halaqat (id) ON DELETE CASCADE,
  title         TEXT    NOT NULL,                -- عنوان المقرَّر كما يكتبه الأستاذ
  date          TEXT    NOT NULL,                -- YYYY-MM-DD
  created_by    INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (halaqa_id, date)
);
CREATE INDEX IF NOT EXISTS idx_assignments_halaqa ON assignments (halaqa_id, date);

-- إنجاز طالب لمقرَّر: وجود الصفّ = أنجز، وحذفه = تراجع. لا عمود منطقي —
-- صفٌّ بـ false لا معنى له، ولا نقاطَ في الصفّ: قيمتها ثابتة في الإعدادات.
--
-- المعرّف الخاص (id) هو reference_id لحركة النقاط، فيصير سحبُ نقاط طالب
-- واحد revertPointsFor('assignment', id) بلا فلترة يدوية على student_id.
CREATE TABLE IF NOT EXISTS student_assignments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  mosque_id     INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  assignment_id INTEGER NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  student_id    INTEGER NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  completed_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  recorded_by   INTEGER REFERENCES users (id) ON DELETE SET NULL,
  UNIQUE (assignment_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_student_assignments_student
  ON student_assignments (student_id);

CREATE INDEX IF NOT EXISTS idx_users_mosque ON users (mosque_id);
CREATE INDEX IF NOT EXISTS idx_user_departments_mosque ON user_departments (mosque_id);
CREATE INDEX IF NOT EXISTS idx_halaqat_mosque ON halaqat (mosque_id);
CREATE INDEX IF NOT EXISTS idx_teacher_halaqat_mosque ON teacher_halaqat (mosque_id);
CREATE INDEX IF NOT EXISTS idx_students_mosque ON students (mosque_id);
CREATE INDEX IF NOT EXISTS idx_attendance_sessions_mosque ON attendance_sessions (mosque_id);
CREATE INDEX IF NOT EXISTS idx_attendance_entries_mosque ON attendance_entries (mosque_id);
CREATE INDEX IF NOT EXISTS idx_fajr_attendance_mosque ON fajr_attendance (mosque_id);
CREATE INDEX IF NOT EXISTS idx_recitations_mosque ON recitations (mosque_id);
CREATE INDEX IF NOT EXISTS idx_point_transactions_mosque ON point_transactions (mosque_id);
CREATE INDEX IF NOT EXISTS idx_awqaf_records_mosque ON awqaf_records (mosque_id);
CREATE INDEX IF NOT EXISTS idx_assignments_mosque ON assignments (mosque_id);
CREATE INDEX IF NOT EXISTS idx_student_assignments_mosque ON student_assignments (mosque_id);
