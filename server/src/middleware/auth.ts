import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config.js";
import { db } from "../db/index.js";
import { ApiError, asyncHandler } from "../lib/http.js";

/**
 * VIEWER: حساب شاشة العرض في المسجد — يقرأ لوحة الصدارة ولا شيء غيرها.
 * راجع VIEWER_ALLOWED أدناه.
 */
export const ROLES = ["SUPER_ADMIN", "ADMIN", "SUPERVISOR", "TEACHER", "VIEWER"] as const;
export type Role = (typeof ROLES)[number];

/**
 * المسارات الوحيدة المفتوحة لحساب العرض (VIEWER)، وبطريقة GET وحدها.
 *
 * قائمة سماح لا قائمة منع: الشاشة معروضة أمام الطلاب، فأي مسار يُضاف
 * إلى المشروع لاحقاً يبقى مغلقاً أمامها حتى يُفتح هنا صراحةً. ومنعُ
 * POST/PUT/PATCH/DELETE وحده كان سيترك قراءة بيانات الطلاب (الهواتف،
 * ملفّاتهم) مكشوفة لمن يعبث بالشاشة.
 *
 * المطابقة على المسار الحرفيّ: أي صيغة أخرى (حروف كبيرة، شرطة زائدة)
 * تُرفض — والرفض هنا هو الجهة الآمنة للخطأ.
 */
const VIEWER_ALLOWED = new Set(["/api/auth/me", "/api/reports/leaderboard"]);

/**
 * مسارات القراءة التي تقبل ?mosqueId=all من السوبر أدمن. قائمة سماح:
 * أي مسار آخر (وكل كتابة) يتطلّب جامعاً محدداً، فلا تُكتب بيانات في
 * جامعٍ لم يختره المستخدم صراحةً.
 */
const ALL_MOSQUES_READS = [/^\/api\/statistics(\/|$)/, /^\/api\/students\/?$/, /^\/api\/awqaf\/?$/];

function allMosquesAllowed(req: Request): boolean {
  if (req.method !== "GET") return false;
  const path = req.originalUrl.split("?")[0];
  return ALL_MOSQUES_READS.some((pattern) => pattern.test(path));
}

function viewerMayAccess(req: Request): boolean {
  if (req.method !== "GET") return false;
  const path = req.originalUrl.split("?")[0];
  return VIEWER_ALLOWED.has(path);
}

export const DEPARTMENTS = ["PRIMARY", "MIDDLE_HIGH", "INTENSIVE"] as const;
export type Department = (typeof DEPARTMENTS)[number];
export type AdminScope = "MOSQUE" | "SECTION";

export interface AuthUser {
  id: number;
  name: string;
  role: Role;
  adminScope: AdminScope;
  mosqueId: number;
  scopeMosqueId?: number;
  /**
   * نطاق المدرّس: حلقاته المسندة وحدها افتراضياً. "mosque" لا يُضبط إلا
  * عبر withTeacherMosqueScope في مسار رجال الفجر وحده.
   */
  teacherScope?: "own" | "mosque";
  /**
   * وضع «جميع الجوامع» للسوبر أدمن (?mosqueId=all): قراءة مجمّعة من كل
   * الجوامع النشطة. لا يُضبط إلا في مسارات ALL_MOSQUES_READS وبطريقة GET.
   */
  allMosques?: boolean;
  /**
   * أقسام الإداري (الجدول الوسيط user_departments).
   *
  * القائمة الفارغة = كل أقسام الجامع لمدير MOSQUE وحساب VIEWER؛ أما
  * مدير SECTION والمشرف فنطاقهما أقسامهما المسندة، وتُضمّ إليها حلقات
  * التدريس في accessibleHalaqaIds. SUPER_ADMIN وحده يعبر حدود الجوامع.
   *
   * مرتّبة دائماً بترتيب DEPARTMENTS: القائمة تُعرض للمستخدم وتدخل في
   * مقارنات، وترتيبٌ يتبع ما تصادف في القاعدة يجعل الشاشة تتبدّل بلا سبب.
   */
  departments: Department[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signToken(user: { id: number; mosqueId: number }): string {
  return jwt.sign({ sub: String(user.id), mosqueId: user.mosqueId }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  } as jwt.SignOptions);
}

/** يتطلب رمز Bearer صالحاً ويحمّل المستخدم في req.user. */
export const requireAuth = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return next(ApiError.unauthorized("رمز الدخول مفقود"));

  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
  } catch {
    return next(ApiError.unauthorized("رمز الدخول غير صالح أو منتهي"));
  }

  const row = await db().get<{
    id: number;
    name: string;
    role: Role;
    admin_scope: string;
    mosque_id: number | null;
    mosque_is_active: boolean | number | null;
  }>(
    `SELECT u.id, u.name, u.role, u.admin_scope, u.mosque_id, m.is_active AS mosque_is_active
     FROM users u LEFT JOIN mosques m ON m.id = u.mosque_id
     WHERE u.id = ? AND u.is_active = TRUE`,
    [Number(payload.sub)]
  );

  if (!row) return next(ApiError.unauthorized("المستخدم غير موجود"));

  const user: AuthUser = {
    id: row.id,
    name: row.name,
    role: row.role,
    adminScope: row.admin_scope === "SECTION" ? "SECTION" : "MOSQUE",
    mosqueId: row.mosque_id ?? 1,
    departments: await loadDepartments(row.id),
  };

  // دور غير معروف (بيانات قديمة أو معدّلة يدوياً) يُعامل كأقلّ صلاحية
  // بدل أن ينهار أول فحص صلاحيات يعتمد عليه
  if (!ROLES.includes(user.role)) {
    console.warn(`[auth] دور غير معروف "${user.role}" للمستخدم ${user.id} — يُعامل كمدرّس`);
    user.role = "TEACHER";
  }
  if (
    user.role === "ADMIN" &&
    row.admin_scope !== "MOSQUE" &&
    row.admin_scope !== "SECTION"
  ) {
    return next(ApiError.forbidden("نوع إدارة الحساب غير صالح — راجع إدارة الكادر"));
  }
  user.adminScope = row.admin_scope === "SECTION" ? "SECTION" : "MOSQUE";

  /*
   * mosqueId الخارجي للسوبر أدمن وحده. لغيره يُتجاهل تماماً، فيبقى نطاقه
   * جامع حسابه (scopeMosqueId = mosqueId) مهما أُرسل في الطلب.
   */
  user.scopeMosqueId = user.mosqueId;
  if (user.role === "SUPER_ADMIN" && req.query.mosqueId === "all") {
    if (!allMosquesAllowed(req)) {
      return next(ApiError.badRequest("اختر جامعاً محدداً لهذه العملية"));
    }
    user.allMosques = true;
  } else if (user.role === "SUPER_ADMIN" && req.query.mosqueId !== undefined) {
    const requestedMosqueId = Number(req.query.mosqueId);
    if (!Number.isSafeInteger(requestedMosqueId) || requestedMosqueId < 1) {
      return next(ApiError.badRequest("معرّف الجامع غير صالح"));
    }
    const mosque = await db().get<{ id: number }>(
      "SELECT id FROM mosques WHERE id = ?",
      [requestedMosqueId]
    );
    if (!mosque) return next(ApiError.notFound("الجامع غير موجود"));
    user.scopeMosqueId = requestedMosqueId;
  }

  if (!row.mosque_is_active && user.role !== "SUPER_ADMIN") {
    return next(ApiError.forbidden("هذا الجامع غير مفعّل حالياً. يرجى التواصل مع إدارة النظام."));
  }

  /*
   * قسم غير معروف (بيانات قديمة أو معدّلة يدوياً) يُرفض الطلب لأجله.
   *
   * لا يُسقَط صامتاً، لأن إسقاطه قد يُفرغ القائمة — والفارغة هنا ليست
   * «بلا قسم» بل نطاق المعهد كامل: أي انحرافٍ في نصّ القسم (حرفٌ زائد،
   * أو اسم عربي كُتب مكان المفتاح) كان يرقّي مدير القسم إلى مدير عام
   * صامتاً. وهذا فشلٌ مفتوح في صلاحية، وهو أسوأ ما يكون الفشل.
   *
   * والرفض يخصّ الإداريين وحدهم: نطاق المدرّس حلقاته المسندة لا أقسامه
   * (departmentScope تُعيد له null على أي حال)، فقيمةٌ فاسدة عنده لا
   * تمنحه شيئاً — وحجب الدخول عنه عقوبةٌ على انحراف لا أثر له.
   */
  const unknown = user.departments.filter((d) => !DEPARTMENTS.includes(d));
  if (unknown.length) {
    console.warn(`[auth] أقسام غير معروفة ${unknown.join("، ")} للمستخدم ${user.id}`);

    // حساب العرض نطاقه أقسامه كالإداري، فالانحراف عنده توسيعٌ صامت أيضاً
    if (user.role === "ADMIN" || user.role === "SUPERVISOR" || user.role === "VIEWER") {
      return next(
        ApiError.forbidden(
          "قسم الحساب غير صالح — راجع إدارة الكادر لتصحيحه قبل المتابعة"
        )
      );
    }
    user.departments = [];
  }

  /*
   * حساب العرض: للقراءة فقط وعلى قائمة السماح وحدها.
   *
   * الفحص هنا لا في كل راوتر: كل مسار محميّ يمرّ من requireAuth، فلا
   * يُنسى الحارس في مسار جديد. وإخفاء الأزرار في الواجهة ترتيبُ شاشة لا
   * صلاحية — هذا هو الحاجز الفعلي.
   */
  if (user.role === "VIEWER" && !viewerMayAccess(req)) {
    return next(ApiError.forbidden("حساب شاشة العرض للاطّلاع على لوحة الصدارة فقط"));
  }

  req.user = user;
  next();
});

/**
 * أقسام المستخدم من الجدول الوسيط، مرتَّبةً بترتيب DEPARTMENTS.
 *
 * الترتيب هنا لا في SQL: ترتيب القاعدة أبجديّ على النصّ فيعطي
 * INTENSIVE قبل PRIMARY، وترتيب DEPARTMENTS هو ترتيب المعهد المقصود —
 * وعليه تُعرض الرقاقات في الجدول، فلا تتبدّل مواضعها بين حسابٍ وآخر.
 */
export async function loadDepartments(userId: number): Promise<Department[]> {
  const rows = await db().all<{ department: Department }>(
    "SELECT department FROM user_departments WHERE user_id = ?",
    [userId]
  );

  const owned = new Set(rows.map((r) => r.department));
  const known = DEPARTMENTS.filter((d) => owned.has(d));

  // ما لا يعرفه DEPARTMENTS يُلحَق كما هو ليراه فحص الانحراف أعلاه
  const strange = [...owned].filter((d) => !DEPARTMENTS.includes(d));
  return [...known, ...strange];
}

/** يقصر الوصول على أدوار معيّنة. يُستخدم بعد requireAuth. */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(ApiError.unauthorized());
    if (req.user.role !== "SUPER_ADMIN" && !roles.includes(req.user.role)) {
      return next(ApiError.forbidden("هذه العملية تتطلب صلاحية أعلى"));
    }
    next();
  };
}

/**
 * إدارة حسابات الكادر محصورة بمدير الجامع (ADMIN) أو مدير النظام.
 * المشرف يرى كل البيانات لكنه لا ينشئ حسابات ولا يغيّر الأدوار،
 * منعاً للتضارب في الصلاحيات.
 */
export const requireUserManager = requireRole("ADMIN");

/**
 * مدير النظام وحده، مستقلّ عن مدير الجامع ADMIN.
 */
export function requireSuperAdmin(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (!req.user) return next(ApiError.unauthorized());
  if (req.user.role !== "SUPER_ADMIN") {
    return next(ApiError.forbidden("هذه العملية للمدير العام وحده"));
  }
  next();
}

/** كل صلاحيات البيانات الموسّعة: المدير والمشرف سواء. */
export const requireStaff = requireRole("ADMIN", "SUPERVISOR");

/**
 * إدارة سجلّات الطلاب (إنشاء/تعديل/حذف/نقل/صورة) محصورة بالمدير وحده.
 * المشرف دوره تشغيلي يومي: يسمّع، ويأخذ الحضور، ويمنح النقاط ويخصمها،
 * ويعرض التقارير — ويقرأ قوائم الطلاب اللازمة لذلك، لكنه لا يمسّ
 * بيانات الطالب الأساسية.
 */
export const requireStudentManager = requireRole("ADMIN");

/**
 * الإحصاءات العامة ولوحة الصدارة: للمدير وللمدرّس (ضمن نطاق حلقاته)،
 * ولحساب شاشة العرض (ضمن أقسامه).
 * المشرف محجوب عنها — دوره المتابعة اليومية لا الإحصاء العام.
 * لا تُكتب requireRole("ADMIN") هنا: المدرّس يحتاج لوحة صدارة حلقاته.
 */
export const denySupervisor = requireRole("ADMIN", "TEACHER", "VIEWER");
