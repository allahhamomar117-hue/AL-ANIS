/**
 * ── الأنيس | خادم Express كدالة Netlify ──────────────────────────────
 *
 * نفس تطبيق Express الذي يعمل على Railway، ملفوفاً بـ serverless-http
 * ليُستدعى كدالة. الفائدة: الواجهة والـ API على نطاق واحد، فلا CORS ولا
 * استضافة خارجية.
 *
 * ثلاثة فروق جوهرية عن تشغيل `node dist/index.js`:
 *
 *  1) لا listen ولا إشارات إيقاف — المنصّة تملك دورة الحياة.
 *  2) لا migrate() ولا verifySchema() عند كل استدعاء: كلفتهما تُدفع في كل
 *     بداية باردة، ولا معنى لـ process.exit(1) داخل دالة. الترقية تُجرى
 *     مرّة واحدة من الجهاز المحلي مقابل نفس DATABASE_URL.
 *  3) لا SQLite: قرص الدالة مؤقّت وللقراءة فقط عدا /tmp. DATABASE_URL
 *     إلزامي هنا، ونتوقّف برسالة صريحة إن غاب بدل السقوط لاحقاً بغموض.
 *
 * التطبيق والاتصال يُنشآن مرّة واحدة على مستوى الوحدة ويُعاد استعمالهما
 * في الاستدعاءات الدافئة — وهذا سبب إبقاء مجمّع اتصالات Postgres صغيراً
 * (DATABASE_POOL_MAX=2 مثلاً) لأن كل نسخة دالة تحمل مجمّعها.
 */
import serverless from "serverless-http";
import { createApp } from "../../server/dist/app.js";
import { initDb, db } from "../../server/dist/db/driver.js";

/** البادئة التي تصل بها الطلبات بعد إعادة الكتابة في netlify.toml. */
const FUNCTION_PREFIX = "/.netlify/functions/api";

interface FunctionEvent {
  path?: string;
  [key: string]: unknown;
}

interface FunctionContext {
  callbackWaitsForEmptyEventLoop?: boolean;
}

interface FunctionResponse {
  statusCode: number;
  headers?: Record<string, string>;
  body?: string;
  isBase64Encoded?: boolean;
}

type ServerlessHandler = (event: FunctionEvent, context: FunctionContext) => Promise<FunctionResponse>;

let ready: Promise<ServerlessHandler> | null = null;

async function boot(): Promise<ServerlessHandler> {
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error(
      "DATABASE_URL غير مضبوط. دالة Netlify لا تستطيع استعمال SQLite " +
        "(القرص مؤقّت)؛ اضبط رابط Postgres في Site settings → Environment variables."
    );
  }

  await initDb();
  await db().exec(
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_scope TEXT NOT NULL DEFAULT 'MOSQUE'",
  );
  await db().run(
    `UPDATE users
     SET admin_scope = 'SECTION'
     WHERE role = 'ADMIN'
       AND (SELECT COUNT(*) FROM user_departments ud WHERE ud.user_id = users.id) > 0
       AND (SELECT COUNT(*) FROM user_departments ud WHERE ud.user_id = users.id) < 3`,
  );
  await db().run(
    `UPDATE users
     SET name = CASE
           WHEN username IS NOT NULL AND TRIM(username) <> '' THEN TRIM(username)
           ELSE name
         END,
         username = CASE
           WHEN username IS NOT NULL AND TRIM(username) <> '' THEN TRIM(username)
           ELSE name
         END`,
  );
  const mosqueSettingsColumns = [
    "points_attendance INTEGER NOT NULL DEFAULT 10",
    "points_recitation_excellent INTEGER NOT NULL DEFAULT 30",
    "points_recitation_good INTEGER NOT NULL DEFAULT 25",
    "points_recitation_needs INTEGER NOT NULL DEFAULT 20",
    "points_recitation_min INTEGER NOT NULL DEFAULT 1",
    "points_fajr_prayer INTEGER NOT NULL DEFAULT 20",
    "points_awqaf_juz INTEGER NOT NULL DEFAULT 100",
    "points_assignment INTEGER NOT NULL DEFAULT 25",
    "student_board_enabled BOOLEAN NOT NULL DEFAULT TRUE",
    "student_board_paused_message TEXT DEFAULT 'جاري تحديث لوحة الأوائل وتدقيق النقاط... ترقّبوا النتائج قريباً بإذن الله ✨'",
    "quick_add_reasons TEXT",
    "quick_deduct_reasons TEXT",
  ];
  for (const column of mosqueSettingsColumns) {
    await db().exec(`ALTER TABLE mosques ADD COLUMN IF NOT EXISTS ${column}`);
  }
  await db().exec("ALTER TABLE awqaf_records ADD COLUMN IF NOT EXISTS juz_list TEXT");
  await db().run(
    "UPDATE awqaf_records SET juz_list = CAST(juz AS TEXT) WHERE juz_list IS NULL AND juz IS NOT NULL",
  );

  const awqafColumns = await db().all<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'awqaf_records'
       AND column_name = 'juz_list'`,
  );
  if (awqafColumns.length === 0) {
    throw new Error(
      "ترقية الأوقاف لم تُضف awqaf_records.juz_list؛ نفّذ ALTER TABLE awqaf_records ADD COLUMN IF NOT EXISTS juz_list TEXT ثم أعد تشغيل الدالة.",
    );
  }

  return serverless(createApp(), {
    /**
     * الصور تُقدَّم من /api/uploads كبايتات خام؛ بدون هذا تُعاد نصّاً
     * فتصل تالفة. القائمة تشمل ما قد يمرّ فعلاً من الدالة.
     */
    binary: ["image/*", "application/octet-stream"],
  }) as unknown as ServerlessHandler;
}

/**
 * الدالة تُستدعى على /.netlify/functions/api/<بقية المسار>، بينما مسارات
 * Express كلها مُركَّبة تحت /api. فنعيد بناء المسار قبل تمريره بدل تعديل
 * app.ts — ليبقى نفس الملف صالحاً للتشغيل العادي على خادم كامل.
 */
function toAppPath(rawPath: string | undefined): string {
  let p = rawPath || "/";
  if (p.startsWith(FUNCTION_PREFIX)) p = p.slice(FUNCTION_PREFIX.length);
  if (!p.startsWith("/")) p = `/${p}`;
  return p.startsWith("/api") ? p : `/api${p === "/" ? "" : p}`;
}

export const handler = async (event: FunctionEvent, context: FunctionContext) => {
  // لا ننتظر تفريغ حلقة الأحداث: مجمّع pg يُبقيها مشغولة فتتجمّد الاستجابة.
  if (context) context.callbackWaitsForEmptyEventLoop = false;

  if (!ready) ready = boot().catch((error) => { ready = null; throw error; });

  try {
    const run = await ready;
    return await run({ ...event, path: toAppPath(event?.path) }, context);
  } catch (error) {
    console.error("✖ فشل إقلاع دالة الـ API:", error);
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
      }),
    };
  }
};
