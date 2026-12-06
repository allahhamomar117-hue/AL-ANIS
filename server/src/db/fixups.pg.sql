-- =====================================================================
-- تصحيحات مخطط PostgreSQL | معالجة انحراف القواعد القائمة
--
-- لماذا ملفّ مستقلّ لا ترقية في migrations/؟
--   مسار Postgres في migrate() لا يمرّ بمجلّد migrations/ إطلاقاً: يطبّق
--   schema.pg.sql ثم يعود. وملفّ المخطّط مبنيّ كلّه على
--   `CREATE TABLE IF NOT EXISTS` فلا يلمس جدولاً قائماً — ومن هنا جاء
--   الانحراف أصلاً: قاعدة أُنشئت من إصدار أقدم بقيت على أنواعه القديمة،
--   وملفُّ المخطّط لا يصحّحها أبداً مهما أُعيد تطبيقه.
--
-- هذا الملف يُطبَّق بعد المخطّط في كل إقلاع، وكل تصحيح فيه محروس بفحص
-- information_schema فيصير لا-عمليّة (no-op) بمجرّد أن يصحّ الوضع. لا
-- جدول إصدارات هنا: مسار Postgres كلّه مبنيّ على إعادة التطبيق الآمنة،
-- فالحراسة بالحالة الفعلية أصدق من رقم إصدار قد يكذب على قاعدة عُدّلت
-- يدوياً.
--
-- ⚠ الملف يُطبَّق على قاعدة الإنتاج عند كل إقلاع: لا تضع فيه إلا ما هو
--   آمن للتكرار، ولا تضع فيه حذفاً أو إعادة تسمية تفقد بيانات.
--
-- ── علامات ‎-- @fixup ────────────────────────────────────────────────
-- كل تصحيح يبدأ بسطر ‎`-- @fixup <اسم>`، وعليه يقسم applyPgFixups الملفَّ
-- فينفّذ كل كتلة باستدعاء مستقلّ.
--
-- وهذا ليس تنظيماً: نصٌّ متعدّد العبارات يُرسل في استدعاء واحد يُنفَّذ
-- داخل معاملة ضمنية واحدة، فعبارةٌ تفشل في آخر الملف تُلغي ما قبلها
-- كلَّه. وقد أوقف هذا الإنتاج فعلاً: أُلغيت إضافة عمود department بسبب
-- فشلٍ في كتلة أخرى، فأقلع الخادم على مخطّط ناقص.
--
-- ⚠ أيّ تصحيح جديد يجب أن يبدأ بعلامته، وإلا انضمّ إلى الكتلة التي
--   قبله وشاركها مصيرها. وما قبل أوّل علامة لا يُنفَّذ إطلاقاً.
-- =====================================================================

-- @fixup توحيد اسم الحساب مع الاسم القديم

DO $$
BEGIN
  UPDATE users
     SET name = CASE
           WHEN username IS NOT NULL AND TRIM(username) <> '' THEN TRIM(username)
           ELSE name
         END,
         username = CASE
           WHEN username IS NOT NULL AND TRIM(username) <> '' THEN TRIM(username)
           ELSE name
         END;
END $$;

-- @fixup أعمدة التاريخ: text → date

-- ── أعمدة التاريخ: text → date ───────────────────────────────────────
--
-- schema.pg.sql يعلن هذه الأعمدة DATE، لكنها جاءت text في قاعدة الإنتاج
-- (أُنشئت قبل الملف الحالي). النتيجة كانت سقوط الإحصاءات بـ
-- "function to_char(text, unknown) does not exist" — وهو عَرَضٌ واحد
-- لعلّة تطال كل دالة تاريخ تُستدعى على هذه الأعمدة.
--
-- التحويل يجري لكل عمود على حدة وبحذر:
--   1. يُتخطّى العمود إن كان من نوع date أصلاً (أو غير موجود).
--   2. تُفحص كل القيم أولاً؛ فإن كانت فيها قيمة لا تطابق YYYY-MM-DD
--      تُرفع تنبيهة ويُترك العمود كما هو بدل أن يسقط ALTER.
--
-- الخطوة الثانية مقصودة: لو رُمي الخطأ لفشل الإقلاع كلّه بسبب صفّ واحد
-- معطوب، فيتوقّف الخادم عن العمل بدل أن يعمل ناقصاً — والكود يحتمل
-- النوعين على أي حال بفضل التحويل الصريح في sqlfn.monthOf.
DO $$
DECLARE
  target  record;
  bad     bigint;
  changed boolean := false;
BEGIN
  FOR target IN
    SELECT *
    FROM (VALUES
      ('recitations',         'recited_at'),
      ('attendance_sessions', 'date'),
      ('students',            'birth_date')
    ) AS t(tbl, col)
  LOOP
    /*
     * الشرط محصور بالأنواع النصّية عمداً، لا بـ `data_type <> 'date'`.
     *
     * الانحراف المرصود نصّيّ، والفحص التالي (تطابق YYYY-MM-DD) لا معنى
     * له إلا على نصّ: تطبيق عامل `!~` على عمود timestamp يسقط بخطأ
     * "operator does not exist". فنحن نصحّح ما نعرفه ونترك ما عداه.
     */
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name   = target.tbl
        AND column_name  = target.col
        AND data_type    IN ('text', 'character varying', 'character')
    ) THEN
      CONTINUE;
    END IF;

    EXECUTE format(
      'SELECT count(*) FROM %I WHERE %I IS NOT NULL AND %I !~ ''^\d{4}-\d{2}-\d{2}$''',
      target.tbl, target.col, target.col
    ) INTO bad;

    IF bad > 0 THEN
      RAISE WARNING
        'تخطّي تحويل %.% إلى date: % صفّاً بصيغة غير YYYY-MM-DD. صحّح هذه الصفوف ثم أعد الإقلاع.',
        target.tbl, target.col, bad;
      CONTINUE;
    END IF;

    EXECUTE format(
      'ALTER TABLE %I ALTER COLUMN %I TYPE date USING %I::date',
      target.tbl, target.col, target.col
    );
    changed := true;
    RAISE NOTICE 'حُوّل %.% من نصّ إلى date', target.tbl, target.col;
  END LOOP;

  IF NOT changed THEN
    RAISE NOTICE 'أعمدة التاريخ سليمة — لا تصحيح مطلوب';
  END IF;
END $$;

-- @fixup إعدادات نقاط الجامع ولوحة الطلاب
ALTER TABLE mosques ADD COLUMN IF NOT EXISTS points_attendance INTEGER NOT NULL DEFAULT 10;
ALTER TABLE mosques ADD COLUMN IF NOT EXISTS points_recitation_excellent INTEGER NOT NULL DEFAULT 30;
ALTER TABLE mosques ADD COLUMN IF NOT EXISTS points_recitation_good INTEGER NOT NULL DEFAULT 25;
ALTER TABLE mosques ADD COLUMN IF NOT EXISTS points_recitation_needs INTEGER NOT NULL DEFAULT 20;
ALTER TABLE mosques ADD COLUMN IF NOT EXISTS points_recitation_min INTEGER NOT NULL DEFAULT 1;
ALTER TABLE mosques ADD COLUMN IF NOT EXISTS points_fajr_prayer INTEGER NOT NULL DEFAULT 20;
ALTER TABLE mosques ADD COLUMN IF NOT EXISTS points_awqaf_juz INTEGER NOT NULL DEFAULT 100;
ALTER TABLE mosques ADD COLUMN IF NOT EXISTS points_assignment INTEGER NOT NULL DEFAULT 25;
ALTER TABLE mosques ADD COLUMN IF NOT EXISTS student_board_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE mosques ADD COLUMN IF NOT EXISTS student_board_paused_message TEXT DEFAULT 'جاري تحديث لوحة الأوائل وتدقيق النقاط... ترقّبوا النتائج قريباً بإذن الله ✨';
ALTER TABLE mosques ADD COLUMN IF NOT EXISTS quick_add_reasons TEXT;
ALTER TABLE mosques ADD COLUMN IF NOT EXISTS quick_deduct_reasons TEXT;

-- @fixup عزل جداول القبائل الموجودة
DO $$
DECLARE
  target_table TEXT;
BEGIN
  FOREACH target_table IN ARRAY ARRAY[
    'tribes', 'badges', 'tribe_badges', 'tribe_flag_settings',
    'tribe_students', 'tribe_logs'
  ] LOOP
    IF to_regclass(format('%I.%I', 'public', target_table)) IS NOT NULL THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES public.mosques (id)',
        target_table
      );
      EXECUTE format(
        'CREATE INDEX IF NOT EXISTS %I ON public.%I (mosque_id)',
        'idx_' || target_table || '_mosque', target_table
      );
    END IF;
  END LOOP;
END $$;

-- @fixup جدول حضور الفجر
CREATE TABLE IF NOT EXISTS fajr_attendance (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id  INTEGER     NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  date        DATE        NOT NULL,
  recorded_by INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, date)
);
CREATE INDEX IF NOT EXISTS idx_fajr_date_student ON fajr_attendance (date, student_id);

-- @fixup طور الطالب: عمود status
-- ── طور الطالب: عمود status (الأرشفة) ───────────────────────────────
--
-- نظير الترقية 009 لـ SQLite. تُكتب هنا لأن مسار Postgres لا يقرأ
-- migrations/‎، و`CREATE TABLE IF NOT EXISTS` في المخطّط لا يضيف عموداً
-- إلى جدول قائم — فالقاعدة العاملة لن ترى العمود أبداً بدون هذا.
--
-- ADD COLUMN IF NOT EXISTS يجعلها آمنة للتكرار، والقيد يُضاف باسم صريح
-- يطابق ما تولّده Postgres للقيد المضمّن في المخطّط
-- (students_status_check)، فلا يُضاف مرّتين على قاعدة جديدة.
ALTER TABLE students
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'students_status_check'
  ) THEN
    ALTER TABLE students
      ADD CONSTRAINT students_status_check CHECK (status IN ('active', 'archived'));
    RAISE NOTICE 'أُضيف قيد students_status_check';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_students_status ON students (status);

-- @fixup نوع حركة نقاط: awqaf
-- ── نوع حركة نقاط: awqaf ────────────────────────────────────────────
--
-- نظير الترقية 010 لـ SQLite. تُكتب هنا لأن مسار Postgres لا يقرأ
-- migrations/‎، و`CREATE TABLE IF NOT EXISTS` لا يعدّل قيداً على جدول
-- قائم — فالقاعدة العاملة سترفض kind='awqaf' بدون هذا.
--
-- خلافاً لـ SQLite لا حاجة لإعادة بناء الجدول: يُسقَط القيد ويُضاف
-- موسَّعاً باسمه الصريح الذي تولّده Postgres للقيد المضمّن في المخطّط.
-- التوسيع لا يُبطل أي صفّ قائم (القيم المسموحة تزداد فقط).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'point_transactions_kind_check'
      AND pg_get_constraintdef(oid) NOT LIKE '%awqaf%'
  ) THEN
    ALTER TABLE point_transactions DROP CONSTRAINT point_transactions_kind_check;
    RAISE NOTICE 'أُسقط قيد point_transactions_kind_check القديم';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'point_transactions_kind_check'
  ) THEN
    ALTER TABLE point_transactions
      ADD CONSTRAINT point_transactions_kind_check
      CHECK (kind IN ('manual', 'attendance', 'recitation', 'adjustment', 'awqaf'));
    RAISE NOTICE 'أُضيف قيد point_transactions_kind_check موسَّعاً بـ awqaf';
  END IF;
END $$;

-- @fixup الجزء المُختبَر: عمود juz
-- ── الجزء المُختبَر في سبر الأوقاف: عمود juz ─────────────────────────
--
-- نظير الترقية 011 لـ SQLite. تُكتب هنا لأن مسار Postgres لا يقرأ
-- migrations/‎، و`CREATE TABLE IF NOT EXISTS` لا يضيف عموداً إلى جدول
-- قائم — فالقاعدة العاملة سترفض الإدراج بعمود juz بدون هذا.
--
-- العمود يقبل NULL: الصفوف القديمة لا جزء لها، والإلزام مفروض في المسار
-- عند الإنشاء لا في القاعدة. القيد يُضاف باسمه الصريح الذي تولّده
-- Postgres للقيد المضمّن في المخطّط، فلا يُضاف مرّتين على قاعدة جديدة.
ALTER TABLE awqaf_records
  ADD COLUMN IF NOT EXISTS juz INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'awqaf_records_juz_check'
  ) THEN
    ALTER TABLE awqaf_records
      ADD CONSTRAINT awqaf_records_juz_check
      CHECK (juz IS NULL OR juz BETWEEN 1 AND 30);
    RAISE NOTICE 'أُضيف قيد awqaf_records_juz_check';
  END IF;
END $$;

-- @fixup أقسام المعهد: الأعمدة
-- ── أقسام المعهد: عمود department في users و halaqat ────────────────
--
-- نظير الترقية 012 لـ SQLite. تُكتب هنا لأن مسار Postgres لا يقرأ
-- migrations/‎، و`CREATE TABLE IF NOT EXISTS` لا يضيف عموداً إلى جدول
-- قائم — فقاعدة الإنتاج ستسقط بـ "column department does not exist"
-- عند أول استعلام مقسوم بدون هذا.
--
-- العمودان يقبلان NULL، ودلالته تختلف بين الجدولين:
--   users.department   NULL ⇒ نطاق المعهد كامل (المدير العام).
--   halaqat.department NULL ⇒ حلقة لم تُسنَد بعد، لا يراها إلا المدير العام.
--
-- القيدان يُضافان بالاسمين الصريحين اللذين تولّدهما Postgres للقيدين
-- المضمّنين في المخطّط، فلا يُضافان مرّتين على قاعدة جديدة.
ALTER TABLE users   ADD COLUMN IF NOT EXISTS department TEXT;
ALTER TABLE halaqat ADD COLUMN IF NOT EXISTS department TEXT;

-- @fixup أقسام المعهد: القيود
--
-- كتلة مستقلّة عن الأعمدة عمداً: العمود شرطٌ لعمل الخادم (بدونه يسقط كل
-- استعلام مقسوم)، والقيدُ حارسُ سلامةٍ يعمل الخادم بدونه. فصلُهما يمنع
-- فشلاً في القيد من أن يُلغي العمود معه.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_department_check'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_department_check
      CHECK (department IS NULL OR department IN ('PRIMARY', 'MIDDLE_HIGH', 'INTENSIVE'));
    RAISE NOTICE 'أُضيف قيد users_department_check';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'halaqat_department_check'
  ) THEN
    ALTER TABLE halaqat
      ADD CONSTRAINT halaqat_department_check
      CHECK (department IS NULL OR department IN ('PRIMARY', 'MIDDLE_HIGH', 'INTENSIVE'));
    RAISE NOTICE 'أُضيف قيد halaqat_department_check';
  END IF;
END $$;

-- @fixup أقسام المعهد: الفهرس
--
-- موضعه هنا لا في schema.pg.sql: الفهرس يحتاج العمود موجوداً، والعمود
-- يُضاف في كتلة «الأعمدة» أعلاه. ووضعُه في ملفّ المخطّط كان يعمل على
-- قاعدة جديدة ويسقط على قاعدة قائمة — وهي العلّة التي أوقفت الإنتاج.
CREATE INDEX IF NOT EXISTS idx_halaqat_department ON halaqat (department);

-- @fixup مرحلة الحلقة: دمج الإعدادي والثانوي
-- ── دمج مرحلتَي الإعدادي والثانوي ───────────────────────────────────
--
-- نظير الترقية 013 لـ SQLite. تُكتب هنا لأن مسار Postgres لا يقرأ
-- migrations/‎ — فقاعدة الإنتاج ستبقى على القيم القديمة، وطبقة الـ API
-- لم تعد تعرفها: النموذج سيفتح على مرحلة فارغة، والواجهة ستعرض المفتاح
-- الخام بدل اسمه المترجَم (لا مقابل لـ halaqaStages.preparatory بعد الآن).
--
-- آمنة للتكرار بطبيعتها: بعد أول تطبيق لا يبقى صفّ يطابق الشرط، فتصير
-- لا-عملية دون حاجة إلى حارس information_schema.
--
-- ⚠ تحويل قيمة لا حذف عمود: الحلقة تحتفظ بمرحلتها، ويسقط التفريق بين
--   الإعدادي والثانوي داخل القسم المدمج وحده — وهو تفريق لم يكن
--   يُستعمل في أي استعلام.
UPDATE halaqat
SET    stage = 'middle_high'
WHERE  stage IN ('preparatory', 'secondary');

-- @fixup نوع حركة نقاط: assignment
-- ── نوع حركة نقاط: assignment ───────────────────────────────────────
--
-- نظير الترقية 015 لـ SQLite. تُكتب هنا لأن مسار Postgres لا يقرأ
-- migrations/‎، و`CREATE TABLE IF NOT EXISTS` لا يعدّل قيداً على جدول
-- قائم — فالقاعدة العاملة سترفض kind='assignment' بدون هذا، ويسقط أول
-- تسجيل إنجاز بـ 23514.
--
-- نفس نمط كتلة awqaf أعلاه حرفياً: يُسقَط القيد ويُضاف موسَّعاً باسمه
-- الصريح. والشرط على 'assignment' لا على 'awqaf': القاعدة التي مرّت
-- بالكتلة السابقة تحمل قيداً فيه awqaf ولا assignment فيه، فالفحص على
-- الاسم القديم وحده كان يعدّها مُصحَّحة فيبقى القيد ناقصاً.
--
-- التوسيع لا يُبطل أي صفّ قائم (القيم المسموحة تزداد فقط).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'point_transactions_kind_check'
      AND pg_get_constraintdef(oid) NOT LIKE '%assignment%'
  ) THEN
    ALTER TABLE point_transactions DROP CONSTRAINT point_transactions_kind_check;
    RAISE NOTICE 'أُسقط قيد point_transactions_kind_check القديم';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'point_transactions_kind_check'
  ) THEN
    ALTER TABLE point_transactions
      ADD CONSTRAINT point_transactions_kind_check
      CHECK (kind IN ('manual', 'attendance', 'recitation',
                      'adjustment', 'awqaf', 'assignment'));
    RAISE NOTICE 'أُضيف قيد point_transactions_kind_check موسَّعاً بـ assignment';
  END IF;
END $$;

-- @fixup نقاط رجال الفجر
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'point_transactions_kind_check'
      AND pg_get_constraintdef(oid) NOT LIKE '%fajr%'
  ) THEN
    ALTER TABLE point_transactions DROP CONSTRAINT point_transactions_kind_check;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'point_transactions_kind_check'
  ) THEN
    ALTER TABLE point_transactions
      ADD CONSTRAINT point_transactions_kind_check
      CHECK (kind IN ('manual', 'attendance', 'recitation', 'adjustment',
                      'awqaf', 'assignment', 'fajr'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_points_fajr_reference
  ON point_transactions (kind, reference_id) WHERE kind = 'fajr';

WITH inserted AS (
  INSERT INTO point_transactions
    (student_id, delta, reason, kind, reference_id, created_by, created_at)
  SELECT f.student_id, 20, 'مكافأة صلاة الفجر', 'fajr', f.id, f.recorded_by, f.created_at
  FROM fajr_attendance f
  ON CONFLICT (kind, reference_id) WHERE kind = 'fajr' DO NOTHING
  RETURNING student_id, delta
), totals AS (
  SELECT student_id, SUM(delta) AS delta
  FROM inserted
  GROUP BY student_id
)
UPDATE students s
SET points = s.points + totals.delta
FROM totals
WHERE totals.student_id = s.id;

-- @fixup المقرَّرات: الجدولان
-- ── المقرَّرات (الواجبات): assignments و student_assignments ──────────
--
-- جدولان جديدان كلّياً، فـ`CREATE TABLE IF NOT EXISTS` في schema.pg.sql
-- ينشئهما على القاعدة القائمة فعلاً — الشرط يمنع لمس الجدول الموجود لا
-- إنشاء المفقود. فلماذا يُكرَّران هنا؟
--
-- لأن ملفّ المخطّط يُطبَّق كوحدة واحدة: لو سقطت عبارة سابقة فيه على قاعدة
-- منحرفة، لم تصل العبارات التي بعدها — وهذه الكتلة تُطبَّق مستقلّة بعده،
-- فتضمن وجود الجدولين مهما جرى قبلها. وهي لا-عملية في الحالة السويّة.
--
-- ⚠ القيد UNIQUE (halaqa_id, date) جزءٌ من تعريف الجدول لا فهرسٌ لاحق:
--   عليه يقوم ON CONFLICT في POST /api/assignments، وبدونه يصمت الإدراج
--   المتكرّر بدل أن يُحدّث العنوان.
CREATE TABLE IF NOT EXISTS assignments (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  halaqa_id     INTEGER     NOT NULL REFERENCES halaqat (id) ON DELETE CASCADE,
  title         TEXT        NOT NULL,
  date          DATE        NOT NULL,
  created_by    INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (halaqa_id, date)
);
CREATE INDEX IF NOT EXISTS idx_assignments_halaqa ON assignments (halaqa_id, date);

CREATE TABLE IF NOT EXISTS student_assignments (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id INTEGER     NOT NULL REFERENCES assignments (id) ON DELETE CASCADE,
  student_id    INTEGER     NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  completed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_by   INTEGER     REFERENCES users (id) ON DELETE SET NULL,
  UNIQUE (assignment_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_student_assignments_student
  ON student_assignments (student_id);

-- @fixup students.halaqa_id إلزامية

-- ── الحلقة إلزامية لكل طالب ─────────────────────────────────────────
--
-- نظير الترقية 016 على مسار Postgres. ملف المخطّط أعلن العمود NOT NULL
-- لكنه كلّه `CREATE TABLE IF NOT EXISTS` فلا يلمس جدولاً قائماً — وقاعدة
-- الإنتاج قائمة، فهذا الموضع هو الوحيد الذي يصحّحها.
--
-- المبرّر: students بلا عمود قسم، فانتماء الطالب إلى قسمٍ يمرّ بحلقته
-- وحدها (accessibleHalaqaIds). وطالبٌ بلا حلقة لا يقع في نطاق أحد، ولا
-- تعرضه أي شاشة — يوجد في القاعدة ولا يُرى.
--
-- الكتلة محروسة بـ information_schema فتصير لا-عمليّة بعد أول نجاح،
-- وتُنفَّذ كاملةً أو لا شيء (كتلة DO واحدة = معاملة ضمنية واحدة).
DO $$
DECLARE
  holding_id INTEGER;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'students'
      AND column_name = 'halaqa_id' AND is_nullable = 'YES'
  ) THEN
    RETURN;  -- القيد مطبَّق أصلاً
  END IF;

  /*
   * الصفوف المعلَّقة تُسنَد إلى حلقة معطَّلة ظاهرة بدل إسقاط التصحيح:
   * حلقة الطالب لا تُستنتج من بياناته، وإسقاط التصحيح يترك القاعدة بلا
   * قيد إلى الأبد. المعطَّلة لا تظهر في قوائم الاختيار ولا تُحسب عاملة،
   * فتبقى ظاهرة للمدير وحده ليصحّح الإسناد.
   */
  IF EXISTS (SELECT 1 FROM students WHERE halaqa_id IS NULL) THEN
    SELECT id INTO holding_id FROM halaqat WHERE name = 'حلقة غير مُسندة';

    IF holding_id IS NULL THEN
      INSERT INTO halaqat (name, is_active) VALUES ('حلقة غير مُسندة', FALSE)
      RETURNING id INTO holding_id;
    END IF;

    UPDATE students SET halaqa_id = holding_id WHERE halaqa_id IS NULL;
  END IF;

  ALTER TABLE students ALTER COLUMN halaqa_id SET NOT NULL;

  -- SET NULL ← RESTRICT: محو حلقةٍ تحمل طلاباً يُرَدّ ولا يُفرّغ حقولهم.
  -- اسم القيد يُقرأ من الكتالوج لا يُفترض: تسميته تختلف بين القواعد.
  -- وحلقةٌ صريحة لا string_agg: ذاك يعيد NULL حين لا قيد، و EXECUTE NULL خطأ.
  DECLARE
    fk RECORD;
  BEGIN
    FOR fk IN
      SELECT conname
      FROM   pg_constraint
      WHERE  conrelid  = 'students'::regclass
        AND  contype   = 'f'
        AND  confrelid = 'halaqat'::regclass
    LOOP
      EXECUTE format('ALTER TABLE students DROP CONSTRAINT %I', fk.conname);
    END LOOP;
  END;

  ALTER TABLE students
    ADD CONSTRAINT students_halaqa_id_fkey
    FOREIGN KEY (halaqa_id) REFERENCES halaqat (id) ON DELETE RESTRICT;
END $$;

-- @fixup أقسام الحساب: جدول وسيط

-- ── الحساب يخدم أقساماً متعدّدة ─────────────────────────────────────
--
-- نظير الترقية 017 على مسار Postgres. الجدول نفسه أنشأه ملفّ المخطّط
-- (CREATE TABLE IF NOT EXISTS)، وما يخصّ هذه الكتلة هو نقل العمود
-- القديم وحذفه — وهو ما لا يفعله ملفّ المخطّط أبداً على جدول قائم.
--
-- الحارس وجودُ العمود نفسه: بعد أول نجاح يختفي فتصير الكتلة لا-عمليّة.
--
-- المدير العام (department = NULL) لا يُنقل له صفّ، فتصير قائمته فارغة
-- وهي تعني «المعهد كلّه» — ترجمةٌ حرفية لسلوكه القائم.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users'
      AND column_name = 'department'
  ) THEN
    RETURN;  -- النقل تمّ سابقاً
  END IF;

  INSERT INTO user_departments (user_id, department)
  SELECT id, department FROM users WHERE department IS NOT NULL
  ON CONFLICT (user_id, department) DO NOTHING;

  /*
   * الحذف في المعاملة نفسها: إبقاء العمود يترك مصدرَين للحقيقة الواحدة،
   * وهو ما أوقع هذا المشروع من قبل حين انحرف عمود department عن المخطّط.
   */
  ALTER TABLE users DROP COLUMN department;
END $$;

-- @fixup ترتيب الحلقات اليدوي: عمود sort_order

-- ── نظير الترقية 018 على مسار Postgres ──────────────────────────────
--
-- ملفّ المخطّط لا يضيف عموداً إلى جدول قائم (`CREATE TABLE IF NOT EXISTS`
-- مشروط بالجدول لا بأعمدته)، وقاعدة الإنتاج قائمة. فبلا هذه الكتلة
-- يقلع الخادم ثم يسقط عند أول استعلام حلقات بـ
-- `column "sort_order" does not exist` — وهو ما أوقف الإنتاج من قبل
-- بعمود department حرفياً.
--
-- DEFAULT 0 = «لم يُرتَّب بعد»: الصفوف القائمة تبقى على ترتيبها الطبيعي
-- بالاسم حتى أوّل سحبٍ من المدير. والفهرس مشروط بالعمود ضمناً لأنه بعده
-- في الكتلة نفسها.
ALTER TABLE halaqat ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_halaqat_sort_order ON halaqat (sort_order);

-- @fixup دور حساب شاشة العرض: VIEWER

-- ── نظير الترقية 019 على مسار Postgres ──────────────────────────────
--
-- `CREATE TABLE IF NOT EXISTS` لا يعدّل قيداً على جدول قائم، فقاعدة
-- الإنتاج سترفض إنشاء حساب العرض بـ 23514 بدون هذه الكتلة.
--
-- نفس نمط كتلتَي awqaf و assignment أعلاه: يُسقَط القيد ويُضاف موسَّعاً
-- باسمه الصريح الذي تولّده Postgres للقيد المضمّن في المخطّط
-- (users_role_check). والشرط على 'VIEWER' يجعلها لا-عمليّة بعد أول نجاح.
-- التوسيع لا يُبطل أي صفّ قائم (القيم المسموحة تزداد فقط).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_role_check'
      AND pg_get_constraintdef(oid) NOT LIKE '%VIEWER%'
  ) THEN
    ALTER TABLE users DROP CONSTRAINT users_role_check;
    RAISE NOTICE 'أُسقط قيد users_role_check القديم';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_role_check'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_role_check
      CHECK (role IN ('ADMIN', 'SUPERVISOR', 'TEACHER', 'VIEWER'));
    RAISE NOTICE 'أُضيف قيد users_role_check موسَّعاً بـ VIEWER';
  END IF;
END $$;

-- @fixup تعدد الجوامع والأدوار
CREATE TABLE IF NOT EXISTS mosques (
  id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       TEXT        NOT NULL,
  slug       TEXT        NOT NULL UNIQUE,
  logo_url   TEXT,
  is_active  BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO mosques (id, name, slug, is_active)
OVERRIDING SYSTEM VALUE VALUES (1, 'الأنيس', 'al-anis', TRUE)
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('mosques', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM mosques), 1), 1), TRUE);

ALTER TABLE users ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_scope TEXT NOT NULL DEFAULT 'MOSQUE';
ALTER TABLE user_departments ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE halaqat ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE teacher_halaqat ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE students ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE attendance_sessions ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE attendance_entries ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE fajr_attendance ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE recitations ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE point_transactions ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE awqaf_records ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE student_assignments ADD COLUMN IF NOT EXISTS mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);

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

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_role_check'
      AND pg_get_constraintdef(oid) NOT LIKE '%SUPER_ADMIN%'
  ) THEN
    ALTER TABLE users DROP CONSTRAINT users_role_check;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_role_check'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_role_check
      CHECK (role IN ('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR', 'TEACHER', 'VIEWER'));
  END IF;
END $$;

-- @fixup السبر لعدّة أجزاء: عمود juz_list
-- نظير الترقية 023 لـ SQLite. الصفوف القديمة تُملأ من juz مرّة واحدة.
ALTER TABLE awqaf_records ADD COLUMN IF NOT EXISTS juz_list TEXT;
UPDATE awqaf_records SET juz_list = CAST(juz AS TEXT)
WHERE juz_list IS NULL AND juz IS NOT NULL;

-- @fixup نطاق المديرين القديم
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_admin_scope_check'
  ) THEN
    ALTER TABLE users ADD CONSTRAINT users_admin_scope_check
      CHECK (admin_scope IN ('MOSQUE', 'SECTION'));
  END IF;
END $$;

UPDATE users
SET admin_scope = 'SECTION'
WHERE role = 'ADMIN'
  AND (
    SELECT COUNT(*) FROM user_departments ud WHERE ud.user_id = users.id
  ) > 0
  AND (
    SELECT COUNT(*) FROM user_departments ud WHERE ud.user_id = users.id
  ) < 3;
