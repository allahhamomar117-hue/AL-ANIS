import { Router } from "express";
import { z } from "zod";
import { db, tx, type SqlParam } from "../db/index.js";
import { groupConcat } from "../db/sqlfn.js";
import { ApiError, asyncHandler, parse } from "../lib/http.js";
import { department, departmentsInput, idParam, userRole } from "../lib/schemas.js";
import { DEPARTMENTS, type AdminScope, type AuthUser, type Department } from "../middleware/auth.js";
import { loadDepartments, requireUserManager } from "../middleware/auth.js";
import {
  assertDepartmentAccess,
  canAccessDepartment,
  departmentScope,
  mosqueIdFor,
} from "../services/scope.js";
import { hashPassword } from "../lib/password.js";

export const usersRouter = Router();

/**
 * إدارة حسابات الكادر (أساتذة ومشرفون).
 *
 * كل مسارات هذا الملف محصورة بدور المدير (ADMIN) عبر requireUserManager —
 * هذا هو المكافئ لسياسة RLS على جدول users: المشرف يرى كل بيانات الحلقات
 * والطلاب، لكنه لا ينشئ حساباً ولا يبدّل دوراً ولا يعيد ضبط كلمة مرور.
 *
 * ── الأقسام ──────────────────────────────────────────────────────────
 * هذا الجدول لا يمرّ بطبقة الحلقات: انتماء الحساب إلى أقسامه منصوصٌ في
 * الجدول الوسيط user_departments، فالقيد هنا مباشر (استعلام فرعي على
 * الوسيط) لا مطويّ في accessibleHalaqaIds كبقية الجداول.
 *
 * ولذلك وجب الحرس صراحةً على كل مسار كتابة. القاعدتان:
 *   1. الهدف يقاطع أقسام المُنفِّذ — وإلا 403.
 *   2. كل قسم يُسنَد داخل أقسام المُنفِّذ — وإلا 403.
 *
 * والثانية ليست تكراراً للأولى، بل هي ما يمنع تصعيد الصلاحية: بدونها
 * يُفرّغ مديرُ قسمٍ قائمةَ أقسامه فيصير مديراً عاماً بطلب PATCH واحد —
 * فالقائمة الفارغة تعني «المعهد كلّه» (راجع رأس services/scope.ts).
 * القاعدة نفسها تمنع نقل موظّف إلى قسم آخر، وتمنع إنشاء مدير عام جديد.
 *
 * ⚠ ومن هنا جاء رفضُ القائمة الفارغة صراحةً في resolveDepartments:
 *   الفارغة ليست «بلا قسم» بل أوسعُ نطاق في النظام، فلا تمرّ على
 *   assertDepartmentAccess لأن الحلقة لا تدور على شيء فلا تفحص شيئاً.
 */
usersRouter.use(requireUserManager);

/**
 * دالة لا ثابت: دمج أسماء الحلقات يختلف بين اللهجتين
 * (‏GROUP_CONCAT مقابل string_agg) واللهجة لا تُعرف إلا بعد فتح الاتصال.
 */
const selectUser = (): string => `
  SELECT u.id, u.name, u.role, u.admin_scope AS "adminScope",
         (SELECT ${groupConcat("ud.department", ",")} FROM user_departments ud
            WHERE ud.user_id = u.id AND ud.mosque_id = u.mosque_id) AS "departmentsRaw",
         u.is_active AS "isActive",
         u.created_at AS "createdAt",
         (u.password_hash IS NOT NULL) AS "hasPassword",
         (SELECT COUNT(*) FROM halaqat h
           WHERE h.is_active = TRUE
             AND (h.teacher_id = u.id
                  OR EXISTS (SELECT 1 FROM teacher_halaqat th
                              WHERE th.user_id = u.id AND th.halaqa_id = h.id
                                AND th.mosque_id = u.mosque_id))
             AND h.mosque_id = u.mosque_id
         ) AS "halaqatCount",
         (SELECT ${groupConcat("h.name", "، ")} FROM halaqat h
           WHERE h.is_active = TRUE
             AND (h.teacher_id = u.id
                  OR EXISTS (SELECT 1 FROM teacher_halaqat th
                              WHERE th.user_id = u.id AND th.halaqa_id = h.id
                                AND th.mosque_id = u.mosque_id))
             AND h.mosque_id = u.mosque_id
         ) AS "halaqatNames"
  FROM users u
`;

/**
 * يحوّل النصّ المدموج من الاستعلام إلى مصفوفة مرتَّبة، ويحذف الحقل الخام.
 *
 * الدمج في SQL لا استعلامٌ ثانٍ لكل صفّ: قائمة الكادر تُقرأ دفعةً واحدة،
 * واستعلامٌ لكل مستخدم يجعلها N+1. والترتيب على department.options لا
 * على ما تصادف في القاعدة، فلا تتبدّل مواضع الرقاقات بين صفٍّ وآخر.
 */
function withDepartments<T extends Record<string, unknown>>(row: T) {
  const { departmentsRaw, ...rest } = row as T & { departmentsRaw?: string | null };
  const owned = new Set((departmentsRaw ?? "").split(",").filter(Boolean));

  return { ...rest, departments: department.options.filter((d) => owned.has(d)) };
}

const byId = async (id: number, mosqueId: number) => {
  const row = await db().get<Record<string, unknown>>(
    `${selectUser()} WHERE u.id = ? AND u.mosque_id = ?`,
    [id, mosqueId]
  );
  return row ? withDepartments(row) : row;
};

/**
 * يرمي 403 إذا كان الحساب الهدف خارج قسم المُنفِّذ (و404 إن لم يوجد).
 *
 * تُستدعى في كل مسار يعدّل حساباً بمعرّفه المباشر: فلتر القائمة لا يحرس
 * PATCH ولا DELETE — المعرّف يصل من المسار لا من قائمة مفلترة.
 */
async function assertUserInScope(actor: AuthUser, id: number): Promise<void> {
  const exists = await db().get<{
    id: number;
    mosque_id: number;
    role: string;
    admin_scope: AdminScope;
  }>(
    "SELECT id, mosque_id, role, admin_scope FROM users WHERE id = ? AND mosque_id = ?",
    [id, mosqueIdFor(actor)]
  );
  if (!exists) throw ApiError.notFound("المستخدم غير موجود");
  if (actor.role === "SUPER_ADMIN") return;
  if (departmentScope(actor) === null) return;
  if (exists.role === "ADMIN" && exists.admin_scope === "MOSQUE") {
    throw ApiError.forbidden("حساب المدير العام خارج نطاق صلاحياتك");
  }

  /*
   * التقاطع لا التطابق: الهدف قد يخدم قسمين والمُنفِّذ واحداً منهما، وهو
   * من كادره في ذلك القسم. واشتراطُ التطابق كان سيُخرج كلّ حسابٍ مشترك
   * من يد مديرَي قسميه معاً.
   *
   * والهدف بلا أقسام (مدير عام) لا يقاطع شيئاً فيُردّ — وهو المقصود.
   */
  const target = await loadDepartments(id);
  if (!target.some((d) => canAccessDepartment(actor, d))) {
    throw ApiError.forbidden("هذا الحساب خارج نطاق صلاحياتك");
  }
}

/**
 * يمنع منح دور المدير أو نطاق إداري أوسع من نطاق المُنفِّذ.
 * مدير الجامع يستطيع إنشاء مدير عام أو مدير قسم؛ مدير القسم يستطيع
 * إنشاء مدير قسم ضمن أقسامه فقط، ولا يستطيع إنشاء مدير عام.
 * الفحص على الترقية لا على القيمة، كي يبقى تعديل بيانات مديرٍ قائم ممكناً.
 */
function assertMayGrantAdmin(
  actor: AuthUser,
  nextRole: string,
  currentRole: string | null,
  nextAdminScope: AdminScope,
): void {
  if (nextRole === "SUPER_ADMIN" && actor.role !== "SUPER_ADMIN") {
    throw ApiError.forbidden("ترقية مدير النظام متاحة لمدير النظام وحده");
  }
  if (nextRole !== "ADMIN" || actor.role === "SUPER_ADMIN") return;
  if (actor.role !== "ADMIN") throw ApiError.forbidden("إدارة حسابات المديرين تتطلب صلاحية مدير");
  if (actor.adminScope === "SECTION" && nextAdminScope === "MOSQUE") {
    throw ApiError.forbidden("لا يمكنك إنشاء أو ترقية مدير عام للجامع");
  }
  if (currentRole !== "ADMIN" && actor.adminScope === "SECTION" && nextAdminScope !== "SECTION") {
    throw ApiError.forbidden("يمكنك إنشاء مدير قسم ضمن نطاقك فقط");
  }
}

function resolveAdminScope(
  actor: AuthUser,
  nextRole: string,
  requested: AdminScope | undefined,
  requestedDepartments: Department[] | undefined,
  current: AdminScope | undefined,
): AdminScope {
  if (nextRole !== "ADMIN") return "MOSQUE";
  const inferred = requestedDepartments?.length ? "SECTION" : "MOSQUE";
  const scope = requested ?? current ?? inferred;
  if (actor.role === "ADMIN" && actor.adminScope === "SECTION" && scope === "MOSQUE") {
    throw ApiError.forbidden("لا يمكنك إنشاء أو ترقية مدير عام للجامع");
  }
  return scope;
}

async function assertTeachingCircleAssignments(
  actor: AuthUser,
  userId: number | undefined,
  requestedIds: number[],
): Promise<void> {
  const existing = userId === undefined
    ? []
    : await db().all<{ id: number; department: Department | null }>(
        `SELECT id, department FROM halaqat
         WHERE teacher_id = ? AND mosque_id = ?
         UNION
         SELECT h.id, h.department FROM halaqat h
         JOIN teacher_halaqat th ON th.halaqa_id = h.id
         WHERE th.user_id = ? AND th.mosque_id = ? AND h.mosque_id = ?`,
        [userId, mosqueIdFor(actor), userId, mosqueIdFor(actor), mosqueIdFor(actor)],
      );
  const existingById = new Map(existing.map((halaqa) => [halaqa.id, halaqa]));
  const requested = new Set(requestedIds);

  for (const halaqa of existing) {
    if (!requested.has(halaqa.id) && !canAccessDepartment(actor, halaqa.department)) {
      throw ApiError.forbidden("لا يمكنك تغيير إسناد حلقة خارج أقسام صلاحياتك");
    }
  }

  for (const halaqaId of requested) {
    if (existingById.has(halaqaId)) continue;
    const halaqa = await db().get<{ department: Department | null }>(
      "SELECT department FROM halaqat WHERE id = ? AND mosque_id = ?",
      [halaqaId, mosqueIdFor(actor)],
    );
    if (!halaqa) throw ApiError.notFound("الحلقة غير موجودة");
    assertDepartmentAccess(actor, halaqa.department);
  }
}

/**
 * الأقسام التي ستُكتب للحساب، بعد التحقق من أن كلاً منها داخل نطاق المُنفِّذ.
 *
 * `fallback` أقسامُ الحساب الحالية في التعديل، وأقسامُ المُنفِّذ في
 * الإنشاء عند السماح بذلك. إنشاء حساب بواسطة ADMIN يتطلب اختياراً صريحاً.
 */
function resolveDepartments(
  actor: AuthUser,
  requested: Department[] | undefined,
  fallback: Department[]
): Department[] {
  if (requested === undefined) return fallback;

  /*
   * القائمة الفارغة = المعهد كلّه، وهي أوسع نطاق في النظام — فلا يمنحها
   * إلا من يملكها. لولا هذا السطر لصار مدير القسم مديراً عاماً بإرسال
   * departments: [] وحدها، لأن الحلقة أدناه لا تدور على شيء فلا تفحص
   * شيئاً. هذه هي ثغرة التصعيد التي حلّت محلّ department = NULL.
   */
  if (requested.length === 0 && departmentScope(actor) !== null) {
    throw ApiError.forbidden("لا يمكنك منح حسابٍ نطاق المعهد كاملاً");
  }

  const scope = departmentScope(actor);
  if (scope !== null) {
    for (const dept of fallback) {
      if (!canAccessDepartment(actor, dept) && !requested.includes(dept)) {
        throw ApiError.forbidden("لا يمكنك إزالة حساب من قسم خارج نطاق صلاحياتك");
      }
    }
    for (const dept of requested) {
      if (!fallback.includes(dept)) assertDepartmentAccess(actor, dept);
    }
  } else {
    for (const dept of requested) assertDepartmentAccess(actor, dept);
  }
  return requested;
}

/** مزامنة كاملة لأقسام الحساب. يجب أن تُستدعى داخل معاملة. */
async function syncUserDepartments(
  userId: number,
  mosqueId: number,
  departments: Department[]
): Promise<void> {
  await db().run("DELETE FROM user_departments WHERE user_id = ? AND mosque_id = ?", [userId, mosqueId]);

  for (const dept of departments) {
    await db().run(
      `INSERT INTO user_departments (user_id, mosque_id, department) VALUES (?, ?, ?)
       ON CONFLICT (user_id, department) DO NOTHING`,
      [userId, mosqueId, dept]
    );
  }
}

/**
 * مزامنة كاملة لحلقات المستخدم: بعدها يكون نطاقه = القائمة المُرسلة تماماً.
 *
 * النطاق يأتي من مصدرين: جدول الإسناد teacher_halaqat، وكون المستخدم
 * الأستاذ الأساسي للحلقة (halaqat.teacher_id). المزامنة على الأول وحده
 * كانت تُبقي الحلقة الأساسية في نطاقه مهما أُلغي تحديدها، فنعالج الاثنين:
 * ما خرج من القائمة يُنزع منه الإسناد وتُفرَّغ أستاذيته الأساسية،
 * وما بقي يُثبَّت له صفّ إسناد.
 *
 * يجب أن تُستدعى داخل معاملة.
 */
async function syncUserHalaqat(
  userId: number,
  mosqueId: number,
  halaqaIds: number[]
): Promise<void> {
  const wanted = [...new Set(halaqaIds)];

  await db().run("DELETE FROM teacher_halaqat WHERE user_id = ? AND mosque_id = ?", [userId, mosqueId]);

  for (const halaqaId of wanted) {
    await db().run(
      `INSERT INTO teacher_halaqat (user_id, mosque_id, halaqa_id) VALUES (?, ?, ?)
       ON CONFLICT (user_id, halaqa_id) DO NOTHING`,
      [userId, mosqueId, halaqaId]
    );
  }

  const keep = wanted.length ? `AND id NOT IN (${wanted.map(() => "?").join(", ")})` : "";
  await db().run(
    `UPDATE halaqat SET teacher_id = NULL
      WHERE teacher_id = ? AND mosque_id = ? ${keep}`,
    [userId, mosqueId, ...wanted]
  );
}

/** عدد المديرين الفاعلين — لمنع فقدان آخر حساب قادر على إدارة الحسابات. */
async function activeAdminCount(mosqueId: number): Promise<number> {
  const row = await db().get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM users WHERE role = 'ADMIN' AND is_active = TRUE AND mosque_id = ?",
    [mosqueId]
  );
  return row?.n ?? 0;
}

/** الاسم هو معرّف الدخول؛ يُفحص عمودا الاسم والاسم القديم أثناء التوافق. */
async function assertNameFree(name: string, exceptId?: number): Promise<void> {
  const row = await db().get<{ id: number }>(
    "SELECT id FROM users WHERE TRIM(name) = ? OR TRIM(username) = ? LIMIT 1",
    [name, name]
  );
  if (row && row.id !== exceptId) throw ApiError.conflict("الاسم مستخدم مسبقاً");
}

/** GET /api/users?role=TEACHER&includeInactive=1 — دليل الكادر. */
usersRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const q = parse(
      z.object({
        role: userRole.optional(),
        includeInactive: z.coerce.boolean().default(false),
      }),
      req.query
    );

    const where: string[] = [];
    const params: SqlParam[] = [];
    where.push("u.mosque_id = ?");
    params.push(mosqueIdFor(req.user!));
    if (!q.includeInactive) where.push("u.is_active = TRUE");
    if (q.role) {
      where.push("u.role = ?");
      params.push(q.role);
    }

    /*
     * مدير القسم يرى كادر أقسامه — بالتقاطع: من يخدم قسمه وقسماً آخر
     * يظهر له، فهو من كادره في قسمه.
     *
     * استعلام فرعي لا JOIN: الوصل يكرّر صفّ الحساب بعدد أقسامه المطابقة
     * فيظهر مرّتين في القائمة.
     *
     * والمدير العام لا يظهر لمدير القسم: لا صفّ له في الوسيط أصلاً فلا
     * يطابقه EXISTS — وهو المقصود، إذ حسابٌ نطاقه المعهد كلّه ليس من
     * كادر قسمٍ بعينه.
     */
    const scope = departmentScope(req.user!);
    if (scope !== null) {
      where.push(
        `EXISTS (SELECT 1 FROM user_departments ud
                  WHERE ud.user_id = u.id
                    AND ud.department IN (${scope.map(() => "?").join(", ")}))`
      );
      where.push("NOT (u.role = 'ADMIN' AND u.admin_scope = 'MOSQUE')");
      params.push(...scope);
    }

    const sql = `${selectUser()}
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY CASE u.role WHEN 'ADMIN' THEN 0 WHEN 'SUPERVISOR' THEN 1
                          WHEN 'TEACHER' THEN 2 ELSE 3 END, u.name`;

    const rows = await db().all<Record<string, unknown>>(sql, params);
    res.json({ data: rows.map(withDepartments) });
  })
);

/**
 * POST /api/users — إنشاء حساب أستاذ أو مشرف.
 * الاسم وكلمة المرور مطلوبان: الاسم نفسه هو معرّف الدخول.
 */
usersRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = parse(
      z.object({
        name: z.string().trim().min(3).max(80),
        password: z.string().min(4),
        role: userRole.default("TEACHER"),
        adminScope: z.enum(["MOSQUE", "SECTION"]).optional(),
        sectionIds: departmentsInput.optional(),
        departments: departmentsInput.optional(),
        teachingCircleIds: z.array(z.number().int().positive()).optional(),
        halaqaIds: z.array(z.number().int().positive()).default([]),
      }),
      req.body
    );

    await assertNameFree(body.name);
    const requestedDepartments = body.sectionIds ?? body.departments;
    const teachingCircleIds = body.teachingCircleIds ?? body.halaqaIds;
    const adminScope = resolveAdminScope(
      req.user!, body.role, body.adminScope, requestedDepartments, undefined,
    );
    assertMayGrantAdmin(req.user!, body.role, null, adminScope);

    if (body.role === "ADMIN" && adminScope === "SECTION" && !requestedDepartments?.length &&
      !(departmentScope(req.user!)?.length)) {
      throw ApiError.badRequest("اختر قسماً واحداً على الأقل للحساب");
    }
    const departments = body.role === "ADMIN" && adminScope === "MOSQUE"
      ? [...DEPARTMENTS]
      : resolveDepartments(req.user!, requestedDepartments, departmentScope(req.user!) ?? []);
    if (body.role === "ADMIN" && adminScope === "SECTION" && departments.length === 0) {
      throw ApiError.badRequest("اختر قسماً واحداً على الأقل للحساب");
    }

    await assertTeachingCircleAssignments(req.user!, undefined, teachingCircleIds);

    const created = await tx(async () => {
      const info = await db().run(
        // بلا هاتف: العمود يقبل NULL منذ ترقية 006، وكل NULL مميّز في
        // القاعدتين فلا يتضارب مع القيد الفريد (country_code, phone_number).
        `INSERT INTO users (mosque_id, name, username, password_hash, role, admin_scope)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [mosqueIdFor(req.user!), body.name, body.name, hashPassword(body.password), body.role, adminScope]
      );

      await syncUserDepartments(Number(info.lastInsertRowid), mosqueIdFor(req.user!), departments);

      for (const halaqaId of teachingCircleIds) {
        await db().run(
          `INSERT INTO teacher_halaqat (user_id, mosque_id, halaqa_id) VALUES (?, ?, ?)
           ON CONFLICT (user_id, halaqa_id) DO NOTHING`,
          [info.lastInsertRowid, mosqueIdFor(req.user!), halaqaId]
        );
      }

      return byId(info.lastInsertRowid, mosqueIdFor(req.user!));
    });

    res.status(201).json({ data: created });
  })
);

/** GET /api/users/:id/halaqat — الحلقات المسندة إلى مستخدم. */
usersRouter.get(
  "/:id/halaqat",
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);
    await assertUserInScope(req.user!, id);

    const data = await db().all(
      `SELECT h.id, h.name, h.department, (h.teacher_id = ?) AS "isPrimary"
       FROM halaqat h
       WHERE h.mosque_id = ? AND (h.teacher_id = ?
          OR EXISTS (SELECT 1 FROM teacher_halaqat th
                 WHERE th.user_id = ? AND th.halaqa_id = h.id AND th.mosque_id = h.mosque_id))
       ORDER BY h.sort_order, h.name`,
      [id, mosqueIdFor(req.user!), id, id]
    );

    res.json({ data });
  })
);

/**
 * PUT /api/users/:id/halaqat — ضبط الحلقات المسندة (استبدال كامل).
 * الحلقة التي هو أستاذها الأساسي تبقى ضمن نطاقه دائماً.
 */
usersRouter.put(
  "/:id/halaqat",
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);
    const { halaqaIds } = parse(
      z.object({ halaqaIds: z.array(z.number().int().positive()) }),
      req.body
    );

    const user = await db().get<{ id: number }>(
      "SELECT id FROM users WHERE id = ? AND mosque_id = ?",
      [id, mosqueIdFor(req.user!)]
    );
    if (!user) throw ApiError.notFound("المستخدم غير موجود");

    await assertUserInScope(req.user!, id);
    await assertTeachingCircleAssignments(req.user!, id, halaqaIds);

    const target = await db().get<{ mosque_id: number }>(
      "SELECT mosque_id FROM users WHERE id = ? AND mosque_id = ?",
      [id, mosqueIdFor(req.user!)]
    );
    await tx(() => syncUserHalaqat(id, target?.mosque_id ?? mosqueIdFor(req.user!), halaqaIds));

    res.json({
      data: await db().all(
        `SELECT h.id, h.name FROM halaqat h
         JOIN teacher_halaqat th ON th.halaqa_id = h.id
         WHERE th.user_id = ? AND th.mosque_id = ? AND h.mosque_id = ?
         ORDER BY h.sort_order, h.name`,
        [id, mosqueIdFor(req.user!), mosqueIdFor(req.user!)]
      ),
    });
  })
);

/**
 * PATCH /api/users/:id — تعديل حساب: الاسم، كلمة المرور،
 * الدور، التفعيل، والحلقات المسندة.
 */
usersRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);
    const body = parse(
      z.object({
        name: z.string().trim().min(3).max(80).optional(),
        password: z.string().min(4).optional(),
        role: userRole.optional(),
        adminScope: z.enum(["MOSQUE", "SECTION"]).optional(),
        sectionIds: departmentsInput.optional(),
        departments: departmentsInput.optional(),
        is_active: z.boolean().optional(),
        teachingCircleIds: z.array(z.number().int().positive()).optional(),
        halaqaIds: z.array(z.number().int().positive()).optional(),
      }),
      req.body
    );

    const current = await db().get<{
      id: number;
      mosque_id: number;
      name: string;
      password_hash: string | null;
      phone_number: string | null;
      role: string;
      admin_scope: AdminScope;
      is_active: number;
    }>("SELECT * FROM users WHERE id = ? AND mosque_id = ?", [id, mosqueIdFor(req.user!)]);
    if (!current) throw ApiError.notFound("المستخدم غير موجود");

    await assertUserInScope(req.user!, id);

    const nextName = body.name ?? current.name;
    if (body.name !== undefined) await assertNameFree(nextName, id);

    const nextRole = body.role ?? current.role;
    const requestedDepartments = body.sectionIds ?? body.departments;
    const adminScope = resolveAdminScope(
      req.user!, nextRole, body.adminScope, requestedDepartments, current.admin_scope,
    );
    assertMayGrantAdmin(req.user!, nextRole, current.role, adminScope);
    const nextDepartments = nextRole === "ADMIN" && adminScope === "MOSQUE"
      ? [...DEPARTMENTS]
      : resolveDepartments(req.user!, requestedDepartments, await loadDepartments(id));
    if (nextRole === "ADMIN" && adminScope === "SECTION" && nextDepartments.length === 0) {
      throw ApiError.badRequest("اختر قسماً واحداً على الأقل للحساب");
    }
    // منطقيّ صريح: عمود Postgres من نوع boolean لا يقبل 0/1
    const nextActive =
      body.is_active !== undefined ? body.is_active : Boolean(current.is_active);

    // لا يجوز إفراغ المنظومة من المديرين: آخر مدير فاعل لا يُخفَّض ولا يُعطَّل.
    const losesAdmin = current.role === "ADMIN" && (nextRole !== "ADMIN" || !nextActive);
    if (losesAdmin && (await activeAdminCount(current.mosque_id)) <= 1) {
      throw ApiError.badRequest("لا يمكن إزالة آخر حساب مدير");
    }

    // المدير لا يسحب صلاحيته من نفسه بالخطأ فيفقد الوصول إلى هذه الصفحة
    if (req.user!.id === id && (nextRole !== current.role || !nextActive)) {
      throw ApiError.badRequest("لا يمكنك تعديل دور حسابك أو تعطيله");
    }

    const teachingCircleIds = body.teachingCircleIds ?? body.halaqaIds;
    if (teachingCircleIds) {
      await assertTeachingCircleAssignments(req.user!, id, teachingCircleIds);
    }

    await tx(async () => {
      await db().run(
        `UPDATE users
            SET name = ?, username = ?, password_hash = ?,
                role = ?, admin_scope = ?, is_active = ?
          WHERE id = ? AND mosque_id = ?`,
        [
          nextName,
          nextName,
          body.password ? hashPassword(body.password) : current.password_hash,
          nextRole,
          adminScope,
          nextActive,
          id,
          mosqueIdFor(req.user!),
        ]
      );

      // القائمة المرسلة هي الحالة النهائية للأقسام، لا إضافة عليها
      await syncUserDepartments(id, current.mosque_id, nextDepartments);

      // القائمة المرسلة هي الحالة النهائية للنطاق، لا إضافة عليه
      if (teachingCircleIds) await syncUserHalaqat(id, current.mosque_id, teachingCircleIds);
    });

    res.json({ data: await byId(id, mosqueIdFor(req.user!)) });
  })
);

/**
 * PUT /api/users/:id/password — تعيين كلمة مرور جديدة للحساب.
 *
 * مسار مستقل عن PATCH: تغيير كلمة المرور عملية حسّاسة بذاتها، وفصلها
 * يمنع تمريرها ضمناً مع تعديل الاسم أو الدور، ويسمح بحدّ أدنى أشدّ
 * (ثمانية أحرف) دون كسر الحسابات القديمة المُنشأة بأربعة.
 *
 * لا يُعاد أي أثر لكلمة المرور في الاستجابة — الخادم لا يعيد التجزئة أبداً.
 */
usersRouter.put(
  "/:id/password",
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);
    const { password } = parse(
      z.object({ password: z.string().min(8, "كلمة المرور ثمانية أحرف على الأقل") }),
      req.body
    );

    const current = await db().get<{ id: number }>(
      "SELECT id FROM users WHERE id = ? AND mosque_id = ?",
      [id, mosqueIdFor(req.user!)]
    );
    if (!current) throw ApiError.notFound("المستخدم غير موجود");

    await assertUserInScope(req.user!, id);

    await db().run("UPDATE users SET password_hash = ? WHERE id = ? AND mosque_id = ?", [
      hashPassword(password),
      id,
      mosqueIdFor(req.user!),
    ]);

    res.json({ data: await byId(id, mosqueIdFor(req.user!)) });
  })
);

/** DELETE /api/users/:id — تعطيل الحساب (لا حذف فعلي، حفاظاً على السجلات). */
usersRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);

    const current = await db().get<{ id: number; role: string; mosque_id: number }>(
      "SELECT id, role, mosque_id FROM users WHERE id = ? AND mosque_id = ?",
      [id, mosqueIdFor(req.user!)]
    );
    if (!current) throw ApiError.notFound("المستخدم غير موجود");

    await assertUserInScope(req.user!, id);

    if (req.user!.id === id) throw ApiError.badRequest("لا يمكنك تعطيل حسابك");
    if (current.role === "ADMIN" && (await activeAdminCount(current.mosque_id)) <= 1) {
      throw ApiError.badRequest("لا يمكن إزالة آخر حساب مدير");
    }

    await db().run("UPDATE users SET is_active = FALSE WHERE id = ? AND mosque_id = ?", [id, mosqueIdFor(req.user!)]);
    res.json({ data: await byId(id, mosqueIdFor(req.user!)) });
  })
);

/**
 * DELETE /api/users/:id/permanent — حذف نهائي للحساب.
 *
 * الحذف الناعم (DELETE /:id) يبقى الخيار المعتاد؛ هذا المسار للمدير حين
 * يريد إزالة الحساب من الجدول فعلاً. السجلات المرتبطة لا تضيع: المفاتيح
 * الأجنبية إمّا ON DELETE SET NULL (أستاذ الحلقة، ومَن سجّل الحضور
 * والتسميع والنقاط) أو CASCADE (صفوف إسناد الحلقات وحدها).
 */
usersRouter.delete(
  "/:id/permanent",
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);

    const current = await db().get<{ id: number; role: string; name: string; mosque_id: number }>(
      "SELECT id, role, name, mosque_id FROM users WHERE id = ? AND mosque_id = ?",
      [id, mosqueIdFor(req.user!)]
    );
    if (!current) throw ApiError.notFound("المستخدم غير موجود");

    await assertUserInScope(req.user!, id);

    if (req.user!.id === id) throw ApiError.badRequest("لا يمكنك حذف حسابك");
    if (current.role === "ADMIN" && (await activeAdminCount(current.mosque_id)) <= 1) {
      throw ApiError.badRequest("لا يمكن إزالة آخر حساب مدير");
    }

    // فكّ الارتباطات صراحةً لا اتكالاً على المفتاح الأجنبي: PRAGMA foreign_keys
    // معطّل داخل معاملات SQLite، فلن يُطبَّق SET NULL/CASCADE من تلقائه.
    await tx(async () => {
      await db().run("UPDATE halaqat SET teacher_id = NULL WHERE teacher_id = ? AND mosque_id = ?", [id, current.mosque_id]);
      await db().run("DELETE FROM teacher_halaqat WHERE user_id = ? AND mosque_id = ?", [id, current.mosque_id]);
      await db().run("DELETE FROM user_departments WHERE user_id = ? AND mosque_id = ?", [id, current.mosque_id]);
      await db().run(
        "UPDATE attendance_sessions SET recorded_by = NULL WHERE recorded_by = ? AND mosque_id = ?",
        [id, current.mosque_id]
      );
      await db().run("UPDATE recitations SET recorded_by = NULL WHERE recorded_by = ? AND mosque_id = ?", [id, current.mosque_id]);
      await db().run("UPDATE point_transactions SET created_by = NULL WHERE created_by = ? AND mosque_id = ?", [
        id,
        current.mosque_id,
      ]);
      await db().run("DELETE FROM users WHERE id = ? AND mosque_id = ?", [id, mosqueIdFor(req.user!)]);
    });

    res.json({ data: { id, name: current.name } });
  })
);
