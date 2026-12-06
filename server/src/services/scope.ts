/**
 * نطاق الرؤية — المكافئ لسياسات RLS، مطبَّقاً في طبقة الـ API.
 *
 * النطاق بعدان مستقلّان، لا عمود واحد:
 *
 *   الدور (role)      — ماذا يستطيع أن يفعل؟
 *     SUPER_ADMIN: يقرأ ويكتب ويدير كل الجوامع.
 *     ADMIN      : مدير MOSQUE يرى الجامع كله؛ مدير SECTION يرى أقسامه
 *                  وحلقاته التي يدرّسها.
 *     SUPERVISOR : نطاقه اتحاد أقسام إشرافه وحلقاته التي يدرّسها، بلا
 *                  إدارة حسابات.
 *     TEACHER    : حلقاته المسندة إليه وطلابها فقط. رجال الفجر وحده يوسّع
 *                  النطاق إلى الجامع (withTeacherMosqueScope).
 *     VIEWER     : شاشة العرض — يقرأ لوحة الصدارة وحدها (قائمة السماح في
 *                  middleware/auth)، ونطاقها أقسامها كالإداريين.
 *
 *   الأقسام (departments) — على مَن يفعله؟ (للإداريين وحدهم)
 *     []      ⇒ كل الأقسام لمدير MOSQUE؛ لا أقسام للمشرف تعني حلقاته فقط.
 *     [A]     ⇒ حلقات قسمٍ واحد وطلابها وتقاريرها.
 *     [A, B]  ⇒ قسمان معاً، إضافة إلى حلقات التدريس الفردية.
 *
 *   والقائمة الفارغة تعني كل أقسام الجامع للحساب الإداري، لا كل الجوامع.
 *   صلاحية النظام الكاملة مستقلة في دور SUPER_ADMIN.
 *
 * ── نقطة الطيّ ───────────────────────────────────────────────────────
 * قيد الرؤية التشغيلية مطويّ داخل accessibleHalaqaIds. التقارير
 * الإدارية تستعمل managementHalaqaIds/managementStudentFilter عمداً
 * كي لا تضمّ حلقات التدريس الإضافية. كل ما يستهلك accessibleHalaqaIds —
 * halaqaFilter و applyScope و assertHalaqaAccess و assertStudentAccess —
 * يصير مقسوماً تلقائياً. فلا يُضاف شرط department يدوياً في المسارات:
 * شرطٌ منسيّ في مسار واحد ثغرةُ تسريب، والطيّ يمنع نسيانه أصلاً.
 *
 * القاعدة: أي مسار يقرأ أو يكتب بيانات حلقة/طالب يجب أن يمرّ من هنا.
 */
import { db } from "../db/index.js";
import { ApiError } from "../lib/http.js";
import type { AuthUser, Department } from "../middleware/auth.js";

export function isAdmin(user: AuthUser): boolean {
  return user.role === "SUPER_ADMIN" || user.role === "ADMIN" || user.role === "SUPERVISOR";
}

export function mosqueIdFor(user: AuthUser): number {
  return user.scopeMosqueId ?? user.mosqueId;
}

/** السوبر أدمن في وضع «جميع الجوامع» (قراءة فقط — راجع requireAuth). */
export function isAllMosques(user: AuthUser): boolean {
  return user.role === "SUPER_ADMIN" && user.allMosques === true;
}

/**
 * شرط الجامع على عمود mosque_id: جامعٌ واحد عادةً، أو كل الجوامع النشطة
 * في وضع «جميع الجوامع».
 */
export function mosqueCondition(user: AuthUser, column: string): { sql: string; params: number[] } {
  if (isAllMosques(user)) {
    return { sql: `${column} IN (SELECT id FROM mosques WHERE is_active = TRUE)`, params: [] };
  }
  return { sql: `${column} = ?`, params: [mosqueIdFor(user)] };
}

/** إدارة حسابات الكادر — المدير وحده، لا المشرف. */
export function canManageUsers(user: AuthUser): boolean {
  return user.role === "SUPER_ADMIN" || user.role === "ADMIN";
}

/** مدير النظام: صلاحيات على جميع الجوامع. */
export function isSuperAdmin(user: AuthUser): boolean {
  return user.role === "SUPER_ADMIN";
}

/**
 * أقسام المستخدم إن كان نطاقه محصوراً بها، وإلا `null` (بلا قيد).
 *
 * تُعيد null للمدير الأعلى، أو للحساب الإداري بلا قيد أقسام، أو للمدرّس
 * — نطاقه حلقاته المسندة لا أقسامه، وإضافة قيد القسم فوق ذلك
 * تحجب عنه حلقة أُسندت إليه من قسم آخر (المدرّس المشترك بين قسمين حالة
 * واقعية، لا شذوذ بيانات).
 *
 * فالقيمة المُعادة غير فارغة أبداً: إمّا null أو قائمة فيها قسم فأكثر.
 */
export function departmentScope(user: AuthUser): Department[] | null {
  if (user.role === "ADMIN" && user.adminScope === "MOSQUE") return null;
  if (user.role === "ADMIN" && user.adminScope === "SECTION") return user.departments;
  if (user.role === "SUPERVISOR") return user.departments;
  if (!scopedByDepartments(user)) return null;
  return user.departments.length ? user.departments : null;
}

/**
 * من يُقاس نطاقه بأقسامه لا بحلقاته المسندة: الإداريون، وحساب شاشة
 * العرض (VIEWER) — شاشة المسجد تعرض أقساماً كاملة لا حلقات بعينها.
 *
 * حساب العرض لا يصير بهذا إدارياً: isAdmin و isSuperAdmin لا تشملانه،
 * وقائمة السماح في requireAuth تقصره على لوحة الصدارة أصلاً.
 */
function scopedByDepartments(user: AuthUser): boolean {
  return isAdmin(user) || user.role === "VIEWER";
}

/**
 * هل يقع القسم المطلوب داخل نطاق المستخدم؟
 *
 * حلقة بلا قسم (`null`، أي سابقة للترقية 012 ولم تُسنَد بعد) لا يراها إلا
 * مدير الجامع أو مدير النظام. البديل — أن تظهر لكل الأقسام — تسريبٌ
 * صامت، وإخفاؤها عن مدير قسمٍ محدود عَرَضٌ ظاهر يُصحَّح بإسناد الحلقة.
 */
export function canAccessDepartment(user: AuthUser, dept: Department | null): boolean {
  const scope = departmentScope(user);
  if (scope === null) return true;
  return dept !== null && scope.includes(dept);
}

/** يرمي 403 إذا كان القسم خارج نطاق المستخدم. */
export function assertDepartmentAccess(user: AuthUser, dept: Department | null): void {
  if (!canAccessDepartment(user, dept)) {
    throw ApiError.forbidden("هذا القسم خارج نطاق صلاحياتك");
  }
}

/**
 * معرّفات حلقات جامع المستخدم (أو جامع SUPER_ADMIN المحدد)، أو `null`
 * للحالة غير المقيّدة إن أضيفت لاحقاً.
 *
 * ثلاث حالات:
 *   مدير نظام ⇒ حلقات الجامع الحالي، ويمكن اختيار جامع آخر بـ mosqueId
 *   إداري     ⇒ حلقات جامعِه وأقسامه إن حُدّدت
 *   مدرّس     ⇒ حلقاته المسندة إليه
 */
export async function accessibleHalaqaIds(user: AuthUser): Promise<number[] | null> {
  // السوبر أدمن في وضع «جميع الجوامع»: حلقات كل الجوامع النشطة، مع
  // فلتر القسم إن اختاره (viewAsDepartment في الإحصاءات)
  if (isAllMosques(user)) {
    const scope = departmentScope(user);
    const rows = await db().all<{ id: number }>(
      `SELECT id FROM halaqat
       WHERE mosque_id IN (SELECT id FROM mosques WHERE is_active = TRUE)${
         scope?.length ? ` AND department IN (${scope.map(() => "?").join(", ")})` : ""
       }`,
      scope ?? []
    );
    return rows.map((row) => row.id);
  }

  if (scopedByDepartments(user)) {
    const scope = departmentScope(user);
    const ownIds = scope !== null ? await ownHalaqaIds(user) : [];
    const departmentPredicate = scope === null
      ? "1 = 1"
      : scope.length
        ? `department IN (${scope.map(() => "?").join(", ")})`
        : "1 = 0";
    const teachingFilter = ownIds.length
      ? ` OR id IN (${ownIds.map(() => "?").join(", ")})`
      : "";
    const params: (number | string)[] = [
      mosqueIdFor(user),
      ...(scope?.length ? scope : []),
      ...ownIds,
    ];
    const rows = await db().all<{ id: number }>(
      `SELECT id FROM halaqat WHERE mosque_id = ? AND (${departmentPredicate}${teachingFilter})`,
      params,
    );
    return rows.map((r) => r.id);
  }

  // المدرّس: حلقاته وحدها، إلا حيث وسّع المسار نطاقه صراحةً إلى الجامع
  if (user.role === "TEACHER" && user.teacherScope === "mosque") {
    const rows = await db().all<{ id: number }>(
      "SELECT id FROM halaqat WHERE mosque_id = ?",
      [mosqueIdFor(user)]
    );
    return rows.map((row) => row.id);
  }

  return ownHalaqaIds(user);
}

/** حلقات التقارير الإدارية: أقسام الإدارة فقط، بلا حلقات التدريس الإضافية. */
export async function managementHalaqaIds(user: AuthUser): Promise<number[] | null> {
  if (user.role !== "ADMIN" && user.role !== "SUPERVISOR") {
    return accessibleHalaqaIds(user);
  }

  const scope = departmentScope(user);
  if (scope === null) {
    const rows = await db().all<{ id: number }>(
      "SELECT id FROM halaqat WHERE mosque_id = ?",
      [mosqueIdFor(user)],
    );
    return rows.map((row) => row.id);
  }
  if (scope.length === 0) return [];

  const rows = await db().all<{ id: number }>(
    `SELECT id FROM halaqat
     WHERE mosque_id = ? AND department IN (${scope.map(() => "?").join(", ")})`,
    [mosqueIdFor(user), ...scope],
  );
  return rows.map((row) => row.id);
}

/** شرط SQL لنطاق الإدارة/الإشراف، مع إبقاء سلوك المعلم المنفرد كما هو. */
export async function managementHalaqaFilter(
  user: AuthUser,
  column: string,
): Promise<{ sql: string; params: number[] } | null> {
  const ids = await managementHalaqaIds(user);
  if (ids === null) return null;
  if (ids.length === 0) return { sql: "1 = 0", params: [] };
  return {
    sql: `${column} IN (${ids.map(() => "?").join(", ")})`,
    params: ids,
  };
}

/** شرط SQL لنطاق الإدارة/الإشراف على الجداول التي لا تحمل halaqa_id. */
export async function managementStudentFilter(
  user: AuthUser,
  column: string,
): Promise<{ sql: string; params: number[] } | null> {
  const ids = await managementHalaqaIds(user);
  if (ids === null) return null;
  if (ids.length === 0) return { sql: "1 = 0", params: [] };
  return {
    sql: `${column} IN (SELECT id FROM students
                        WHERE halaqa_id IN (${ids.map(() => "?").join(", ")}))`,
    params: ids,
  };
}

/** نظير applyScope لنطاق الإدارة/الإشراف. */
export async function applyManagementScope(
  user: AuthUser,
  column: string,
  where: string[],
  params: unknown[],
): Promise<void> {
  const filter = await managementHalaqaFilter(user, column);
  if (!filter) return;
  where.push(filter.sql);
  params.push(...filter.params);
}

/** نظير applyStudentScope لنطاق الإدارة/الإشراف. */
export async function applyManagementStudentScope(
  user: AuthUser,
  column: string,
  where: string[],
  params: unknown[],
): Promise<void> {
  const filter = await managementStudentFilter(user, column);
  if (!filter) return;
  where.push(filter.sql);
  params.push(...filter.params);
}

/** يرفض تقرير الحلقة إن كانت الحلقة خارج نطاق الإدارة/الإشراف. */
export async function assertManagementHalaqaAccess(
  user: AuthUser,
  halaqaId: number,
): Promise<void> {
  const ids = await managementHalaqaIds(user);
  if (ids !== null && !ids.includes(halaqaId)) {
    throw ApiError.forbidden("هذه الحلقة خارج نطاق الإدارة أو الإشراف");
  }
}

/** يرفض تقرير الطالب إن كان طالبُه خارج نطاق الإدارة/الإشراف. */
export async function assertManagementStudentAccess(
  user: AuthUser,
  studentId: number,
): Promise<void> {
  const student = await db().get<{ halaqaId: number | null }>(
    `SELECT halaqa_id AS "halaqaId" FROM students
     WHERE id = ? AND mosque_id = ?`,
    [studentId, mosqueIdFor(user)],
  );
  if (!student) throw ApiError.notFound("الطالب غير موجود");
  if (student.halaqaId === null) {
    throw ApiError.forbidden("هذا الطالب غير مسند إلى حلقة ضمن نطاقك");
  }
  await assertManagementHalaqaAccess(user, student.halaqaId);
}

/**
 * الحلقات المسندة إلى المستخدم نفسه (أستاذها الأساسي أو عبر teacher_halaqat)
 * داخل جامعه — لا كل ما يحقّ له رؤيته.
 *
 * الفرق مقصود: المدرّس يرى طلاب جامعه كلهم (accessibleHalaqaIds)، لكن
 * الواجهة تفتح على حلقته هو افتراضياً حتى لا يختلط أمامه طلاب الصفوف
 * الأخرى. فهذه الدالة للعرض الافتراضي و?mine=true، لا للصلاحية.
 */
export async function ownHalaqaIds(user: AuthUser): Promise<number[]> {
  // المعرّف يُمرَّر مرّتين لأن pg لا يدعم المعاملات المسمّاة
  const rows = await db().all<{ id: number }>(
    `SELECT id FROM halaqat WHERE teacher_id = ? AND mosque_id = ?
     UNION
     SELECT halaqa_id AS id FROM teacher_halaqat WHERE user_id = ? AND mosque_id = ?`,
    [user.id, mosqueIdFor(user), user.id, mosqueIdFor(user)]
  );

  return rows.map((r) => r.id);
}

export async function canAccessHalaqa(
  user: AuthUser,
  halaqaId: number | null
): Promise<boolean> {
  // الحلقة الفارغة مرفوضة؛ كل الأدوار تُفحص بقائمة حلقات جامعها
  const ids = await accessibleHalaqaIds(user);
  if (ids === null) return true;
  if (halaqaId === null) return false;
  return ids.includes(halaqaId);
}

/** يرمي 403 إذا كانت الحلقة خارج نطاق المستخدم. */
export async function assertHalaqaAccess(
  user: AuthUser,
  halaqaId: number | null
): Promise<void> {
  if (!(await canAccessHalaqa(user, halaqaId))) {
    throw ApiError.forbidden("هذه الحلقة خارج نطاق صلاحياتك");
  }
}

/**
 * يرمي 403 إذا لم تكن الحلقة من قسم المكثفة.
 *
 * قيد ميزةٍ لا قيد نطاق: المقرَّرات (الواجبات) مبنيّة على إيقاع الدورة
 * المكثفة وحدها، فلا تُعرض ولا تُسجَّل لغيرها. ولذلك هو مستقلّ عن
 * assertHalaqaAccess ويُستدعى بعده لا بدلاً منه — ذاك يقول «هل الحلقة
 * لك؟» وهذا يقول «هل تقبل هذه الميزة؟»، والخلط بينهما يجعل أحدهما
 * يسقط بصمت متى تغيّر الآخر.
 *
 * والحصر هنا في الخادم لا في الواجهة وحدها: إخفاء الزر ترتيبُ شاشةٍ لا
 * صلاحية، والمسار يُنادى بمعرّف حلقةٍ من قسم آخر مباشرةً.
 */
export async function assertIntensiveHalaqa(halaqaId: number, mosqueId: number): Promise<void> {
  const row = await db().get<{ department: Department | null }>(
    "SELECT department FROM halaqat WHERE id = ? AND mosque_id = ?",
    [halaqaId, mosqueId]
  );

  if (!row) throw ApiError.notFound("الحلقة غير موجودة");

  if (row.department !== "INTENSIVE") {
    throw ApiError.forbidden("المقرَّرات متاحة لحلقات الدورة المكثفة وحدها");
  }
}

/** يرمي 403 إذا كان الطالب خارج نطاق المستخدم (أو 404 إن لم يوجد). */
export async function assertStudentAccess(
  user: AuthUser,
  studentId: number
): Promise<void> {
  const student = await db().get<{ halaqaId: number | null; mosqueId: number }>(
    `SELECT halaqa_id AS "halaqaId", mosque_id AS "mosqueId"
     FROM students WHERE id = ? AND mosque_id = ?`,
    [studentId, mosqueIdFor(user)]
  );

  if (!student) throw ApiError.notFound("الطالب غير موجود");
  if (isSuperAdmin(user)) return;

  /*
   * طالب بلا حلقة (حُذفت حلقته أو نُقل ولم يُسنَد بعد) لا يقع في نطاق أي
   * مدرّس. الرسالة العامة كانت تقول "هذه الحلقة خارج نطاق صلاحياتك" فتُوهم
   * بوجود حلقة محجوبة، والحقيقة أنه غير مسنَد إلى واحدة — ففرّقناهما حتى
   * يعرف المدرّس أن العلاج إسناد الطالب لا طلب صلاحية.
   */
  if (student.halaqaId === null) {
    throw ApiError.forbidden("هذا الطالب غير مسنَد إلى أي حلقة — راجع إدارة المركز");
  }

  await assertHalaqaAccess(user, student.halaqaId);
}

/**
 * شرط SQL يقصر النتائج على نطاق المستخدم عبر عمود halaqa_id.
 * يعيد `null` إن لم يلزم قيد حلقات، وإلا جملة جاهزة مع معاملاتها.
 *
 * قيد القسم مشمول ضمناً — راجع "نقطة الطيّ" في رأس الملف.
 *
 * مثال: `const f = await halaqaFilter(user, "s.halaqa_id");`
 *       `where.push(f.sql); params.push(...f.params);`
 */
export async function halaqaFilter(
  user: AuthUser,
  column: string
): Promise<{ sql: string; params: number[] } | null> {
  const ids = await accessibleHalaqaIds(user);
  if (ids === null) return null;

  // لا حلقات في النطاق (مدرّس بلا إسناد، أو قسم لم تُسنَد إليه حلقة بعد):
  // لا نتائج، بدل كشف كل شيء
  if (ids.length === 0) return { sql: "1 = 0", params: [] };

  return {
    sql: `${column} IN (${ids.map(() => "?").join(", ")})`,
    params: ids,
  };
}

/**
 * شرط SQL يقصر النتائج على نطاق المستخدم عبر عمود يشير إلى `students.id`.
 *
 * لجداول لا تحمل halaqa_id بنفسها — أبرزها awqaf_records: انتماء السجلّ
 * إلى قسمٍ يمرّ بالطالب، فالحلقة صفةُ الطالب لا صفةُ السبر.
 *
 * الشرط استعلام فرعي لا JOIN: الوصل يغيّر شكل `FROM` في كل استعلام
 * ويكسر `COUNT(*)` إن تكرّرت الصفوف، والاستعلام الفرعي يُلحق بـ WHERE
 * وحده — فيبقى الاستعلام الأصلي كما هو حين لا قيد.
 */
export async function studentFilter(
  user: AuthUser,
  column: string
): Promise<{ sql: string; params: number[] } | null> {
  const ids = await accessibleHalaqaIds(user);
  if (ids === null) return null;
  if (ids.length === 0) return { sql: "1 = 0", params: [] };

  return {
    sql: `${column} IN (SELECT id FROM students
                        WHERE halaqa_id IN (${ids.map(() => "?").join(", ")}))`,
    params: ids,
  };
}

/** نظير applyScope لعمود student_id. */
export async function applyStudentScope(
  user: AuthUser,
  column: string,
  where: string[],
  params: unknown[]
): Promise<void> {
  const filter = await studentFilter(user, column);
  if (!filter) return;
  where.push(filter.sql);
  params.push(...filter.params);
}

/** يضيف قيد النطاق إلى مصفوفتَي الشروط والمعاملات إن لزم. */
export async function applyScope(
  user: AuthUser,
  column: string,
  where: string[],
  params: unknown[]
): Promise<void> {
  const filter = await halaqaFilter(user, column);
  if (!filter) return;
  where.push(filter.sql);
  params.push(...filter.params);
}

/**
 * نسخة من المستخدم بنطاق قسمٍ مطلوب — لعرض مدير النظام أرقامَ قسم واحد.
 *
 * فلترة اختيارية للعرض لا توسيعٌ للصلاحية: مدير القسم يُعاد كما هو، فلا
 * يستطيع تمريرُ ?department=OTHER في الطلب أن ينقله إلى قسم غيره — قيده
 * المحفوظ في حسابه يبقى هو الحاكم. ومدير النظام وحده من له نطاق أوسع
 * يضيّقه، فالتضييق لا يكشف شيئاً لم يكن يراه أصلاً.
 *
 * الطيّ في المستخدم لا في الاستعلام مقصود: كل ما يمرّ من applyScope
 * و applyStudentScope يصير مفلتراً بلا سطر إضافي في كل تجميعة (راجع
 * «نقطة الطيّ» في رأس الملف).
 */
/**
 * نسخة من المدرّس بنطاق جامعه كله (لا حلقاته وحدها) — في رجال الفجر.
 * تُستدعى في هذا المسار وحده؛
 * والجامع يبقى mosqueIdFor(user)، فلا عبور إلى جامع آخر. لغير المدرّس
 * يُعاد المستخدم كما هو.
 */
export function withTeacherMosqueScope(user: AuthUser, scope: string | undefined): AuthUser {
  if (user.role !== "TEACHER" || scope !== "mosque") return user;
  return { ...user, teacherScope: "mosque" };
}

export function viewAsDepartment(
  user: AuthUser,
  department: Department | null | undefined
): AuthUser {
  if (!department || !isSuperAdmin(user)) return user;
  return { ...user, departments: [department] };
}
