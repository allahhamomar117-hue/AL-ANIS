import { Router } from "express";
import { z } from "zod";
import { config } from "../config.js";
import { db } from "../db/index.js";
import { nowExpr, nowPlusMinutes } from "../db/sqlfn.js";
import { ApiError, asyncHandler, parse } from "../lib/http.js";
import { loadDepartments, requireAuth, signToken, type AdminScope, type Role } from "../middleware/auth.js";
import { verifyPassword } from "../lib/password.js";
import { accessibleHalaqaIds, ownHalaqaIds } from "../services/scope.js";

export const authRouter = Router();

const phoneSchema = z.object({
  phone_number: z.string().min(6).max(20),
  country_code: z.string().min(1).max(5).default("963"),
});

const OTP_TTL_MINUTES = 10;

/**
 * توحيد اسم المستخدم قبل المقارنة: تُقصّ الأطراف، وتُجمع كل المسافات
 * (بما فيها المسافة العربية والتاب) في مسافة واحدة، ويُوحَّد حرف اللاتيني.
 * هكذا يدخل "عمار  شهوري" و" عمار شهوري " كما يدخل "عمار شهوري".
 */
function normalizeUsername(value: string): string {
  return value.replace(/[\s\u00a0\u200e\u200f\u2066-\u2069]+/g, " ").trim().toLowerCase();
}

/** يبحث بالاسم الأساسي أولاً، ثم يدعم عمود username القديم أثناء الترحيل. */
async function findUserByName(name: string) {
  type Row = {
    id: number;
    name: string;
    username: string | null;
    password_hash: string | null;
  };

  const byName = await db().get<Row>(
    `SELECT id, name, username, password_hash FROM users
     WHERE TRIM(name) = TRIM(?) AND is_active = TRUE ORDER BY id LIMIT 1`,
    [name]
  );
  if (byName) return byName;

  const byLegacyUsername = await db().get<Row>(
    `SELECT id, name, username, password_hash FROM users
     WHERE TRIM(username) = TRIM(?) AND is_active = TRUE ORDER BY id LIMIT 1`,
    [name]
  );
  if (byLegacyUsername) return byLegacyUsername;

  // الجدول صغير (حسابات كادر)، فالمسح هنا أرخص من دوال SQL نصية معقّدة
  const target = normalizeUsername(name);
  const rows = await db().all<Row>(
    "SELECT id, name, username, password_hash FROM users WHERE is_active = TRUE"
  );

  return rows.find(
    (row) =>
      normalizeUsername(row.name) === target ||
      (row.username !== null && normalizeUsername(row.username) === target)
  );
}

/** يبني كائن المستخدم المُعاد للواجهة: الدور والحلقة المرتبطة به. */
async function publicUser(id: number) {
  const user = await db().get<{
    id: number;
    name: string;
    phone_number: string | null;
    country_code: string;
    role: Role;
    admin_scope: string;
    mosque_id: number | null;
  }>(
    `SELECT u.id, u.name, u.phone_number, u.country_code, u.role, u.admin_scope, u.mosque_id
     FROM users u WHERE u.id = ?`,
    [id]
  );

  if (!user) throw ApiError.notFound("المستخدم غير موجود");
  if (user.role === "ADMIN" && user.admin_scope !== "MOSQUE" && user.admin_scope !== "SECTION") {
    throw ApiError.forbidden("نوع إدارة الحساب غير صالح — راجع إدارة الكادر");
  }
  const adminScope: AdminScope = user.admin_scope === "SECTION" ? "SECTION" : "MOSQUE";

  const mosqueId = user.mosque_id ?? 1;
  const mosqueRow = await db().get<{
    id: number;
    name: string;
    slug: string;
    logo_url: string | null;
    is_active: boolean | number;
  }>("SELECT id, name, slug, logo_url, is_active FROM mosques WHERE id = ?", [mosqueId]);
  if (!mosqueRow) throw ApiError.unauthorized("جامع الحساب غير موجود");

  const departments = await loadDepartments(user.id);

  /*
   * حلقات المدرّس، أو حلقات القسم لمدير القسم؛ وتبقى فارغة للمدير العام
   * لأنه يرى الكل. القسم يُمرَّر هنا لا يُهمَل: بدونه تحسبه الدالة مديراً
   * عاماً فتُعيد null، فتظهر الواجهة لمدير القسم بلا حلقة افتراضية.
   */
  /*
   * المدرّس يرى حلقات جامعه كلها، لكن «حلقته» هي المسندة إليه وحدها —
   * عليها تُفتح صفحاته افتراضياً. لو أُخذت من accessibleHalaqaIds لصارت
   * الحلقة الافتراضية أولَ حلقة في الجامع أبجدياً لا حلقتَه.
   */
  const scopeUser = {
    id: user.id,
    name: user.name,
    role: user.role,
    adminScope,
    mosqueId,
    departments,
  };
  const halaqaIds =
    user.role === "TEACHER"
      ? await ownHalaqaIds(scopeUser)
      : ((await accessibleHalaqaIds(scopeUser)) ?? []);

  const halaqat = halaqaIds.length
    ? await db().all<{ id: number; name: string }>(
        `SELECT id, name FROM halaqat WHERE id IN (${halaqaIds.map(() => "?").join(", ")})
         ORDER BY name`,
        halaqaIds
      )
    : [];

  return {
    ...user,
    mosqueId,
    mosque: {
      id: mosqueRow.id,
      name: mosqueRow.name,
      slug: mosqueRow.slug,
      logoUrl: mosqueRow.logo_url,
      isActive: Boolean(mosqueRow.is_active),
    },
    departments,
    adminScope,
    /** الحلقة الافتراضية للمدرّس — عليها تُفتح الصفحات مباشرة. */
    halaqa_id: halaqat[0]?.id ?? null,
    halaqa_name: halaqat[0]?.name ?? null,
    halaqat,
  };
}

/**
 * POST /api/auth/login
 * تسجيل الدخول بالاسم وكلمة المرور.
 */
authRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const body = parse(
      z.object({
        name: z.string().trim().min(1, "الاسم مطلوب"),
        password: z.string().min(1, "كلمة المرور مطلوبة"),
        fcm_token: z.string().optional(),
      }),
      req.body
    );

    try {
      const row = await findUserByName(body.name);

      if (!row) {
        // نسجّل السبب الحقيقي في الطرفية، ونُعيد للمستخدم رسالة عامة
        console.warn(`[auth/login] لا يوجد مستخدم فعّال باسم "${body.name}"`);
        throw ApiError.unauthorized("الاسم أو كلمة المرور غير صحيحة");
      }

      if (!row.password_hash) {
        console.warn(
          `[auth/login] المستخدم "${body.name}" (id=${row.id}) بلا كلمة مرور — ` +
            "شغّل npm run db:seed أو عيّن كلمة مرور له"
        );
        throw ApiError.unauthorized("هذا الحساب بلا كلمة مرور. راجع المشرف.");
      }

      if (!verifyPassword(body.password, row.password_hash)) {
        console.warn(`[auth/login] كلمة مرور خاطئة للمستخدم "${body.name}"`);
        throw ApiError.unauthorized("الاسم أو كلمة المرور غير صحيحة");
      }

      if (body.fcm_token) {
        await db().run("UPDATE users SET fcm_token = ? WHERE id = ?", [
          body.fcm_token,
          row.id,
        ]);
      }

      const user = await publicUser(row.id);
      if (!user.mosque.isActive && user.role !== "SUPER_ADMIN") {
        throw ApiError.forbidden("هذا الجامع غير مفعّل حالياً. يرجى التواصل مع إدارة النظام.");
      }
      console.log(`[auth/login] دخول ناجح: "${user.name}" (${user.role})`);

      res.json({ token: signToken({ id: row.id, mosqueId: user.mosqueId }), user });
    } catch (error) {
      // أخطاء المصادقة تمرّ كما هي؛ ما عداها يُسجَّل بتفاصيله
      if (error instanceof ApiError) throw error;

      const message = error instanceof Error ? error.message : String(error);
      console.error("[auth/login] فشل غير متوقع:", {
        name: body.name,
        error: message,
        code: (error as { code?: string }).code,
      });
      if (error instanceof Error && error.stack) console.error(error.stack);

      // السبب الأشيع: قاعدة بيانات لم تُطبَّق عليها ترقية أسماء المستخدمين.
      // الرسالة تختلف بين اللهجتين، فنلتقط الصيغتين.
      if (
        /no such column: (username|password_hash)/i.test(message) ||
        /column .*(username|password_hash).* does not exist/i.test(message)
      ) {
        throw new ApiError(
          500,
          "قاعدة البيانات تحتاج ترقية: أوقف الخادم ثم شغّل npm run db:migrate",
          message
        );
      }
      if (/no such table/i.test(message) || /relation .* does not exist/i.test(message)) {
        throw new ApiError(
          500,
          "جداول قاعدة البيانات ناقصة: شغّل npm run db:migrate ثم npm run db:seed",
          message
        );
      }

      throw new ApiError(500, "تعذّر تسجيل الدخول", message);
    }
  })
);

/**
 * POST /api/auth/request-otp
 * يُنشئ رمز تحقق للرقم. في التطوير يُرجع الرمز في الاستجابة.
 */
authRouter.post(
  "/request-otp",
  asyncHandler(async (req, res) => {
    const { phone_number, country_code } = parse(phoneSchema, req.body);

    const user = await db().get<{ id: number }>(
      "SELECT id FROM users WHERE country_code = ? AND phone_number = ? AND is_active = TRUE",
      [country_code, phone_number]
    );

    if (!user) throw ApiError.notFound("هذا الرقم غير مسجّل");

    const code = config.isProd
      ? String(Math.floor(100000 + Math.random() * 900000))
      : config.devOtp;

    await db().run(
      `INSERT INTO otp_codes (country_code, phone_number, code, expires_at)
       VALUES (?, ?, ?, ${nowPlusMinutes(OTP_TTL_MINUTES)})`,
      [country_code, phone_number, code]
    );

    // TODO: إرسال الرمز عبر مزوّد SMS في بيئة الإنتاج.
    res.json({
      message: "تم إرسال رمز التحقق",
      expires_in_minutes: OTP_TTL_MINUTES,
      ...(config.isProd ? {} : { dev_code: code }),
    });
  })
);

/**
 * POST /api/auth/verify-otp
 * يتحقق من الرمز ويُصدر رمز دخول (JWT).
 */
authRouter.post(
  "/verify-otp",
  asyncHandler(async (req, res) => {
    const body = parse(
      phoneSchema.extend({
        otp: z.string().min(4).max(8),
        fcm_token: z.string().optional(),
      }),
      req.body
    );

    const record = await db().get<{ id: number }>(
      `SELECT id FROM otp_codes
       WHERE country_code = ? AND phone_number = ? AND code = ?
         AND consumed_at IS NULL AND expires_at > ${nowExpr()}
       ORDER BY id DESC LIMIT 1`,
      [body.country_code, body.phone_number, body.otp]
    );

    if (!record) throw ApiError.badRequest("رمز التحقق غير صحيح أو منتهي الصلاحية");

    await db().run(`UPDATE otp_codes SET consumed_at = ${nowExpr()} WHERE id = ?`, [
      record.id,
    ]);

    const user = await db().get<{
      id: number;
      name: string;
      phone_number: string;
      country_code: string;
      role: Role;
      mosque_id: number | null;
    }>(
      `SELECT id, name, phone_number, country_code, role, mosque_id
       FROM users WHERE country_code = ? AND phone_number = ? AND is_active = TRUE`,
      [body.country_code, body.phone_number]
    );

    if (!user) throw ApiError.notFound("المستخدم غير موجود");

    const publicProfile = await publicUser(user.id);
    if (!publicProfile.mosque.isActive && user.role !== "SUPER_ADMIN") {
      throw ApiError.forbidden("هذا الجامع غير مفعّل حالياً. يرجى التواصل مع إدارة النظام.");
    }

    if (body.fcm_token) {
      await db().run("UPDATE users SET fcm_token = ? WHERE id = ?", [
        body.fcm_token,
        user.id,
      ]);
    }

    res.json({
      token: signToken({ id: user.id, mosqueId: user.mosque_id ?? 1 }),
      user: publicProfile,
    });
  })
);

/** GET /api/auth/me — بيانات المستخدم الحالي. */
authRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ user: await publicUser(req.user!.id) });
  })
);
