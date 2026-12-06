import { Router } from "express";
import { z } from "zod";
import { db, tx, type SqlParam } from "../db/index.js";
import { ApiError, asyncHandler, parse } from "../lib/http.js";
import { departmentInput, idParam } from "../lib/schemas.js";
import { compareNatural } from "../lib/sort.js";
import { requireRole, type Department } from "../middleware/auth.js";
import {
  applyScope,
  assertDepartmentAccess,
  assertHalaqaAccess,
  departmentScope,
  mosqueIdFor,
  ownHalaqaIds,
} from "../services/scope.js";
import { visibleStudent } from "../services/studentSql.js";

export const halaqatRouter = Router();

/**
 * z.coerce.boolean يعتبر "false" نصاً غير فارغ فيصيّره true — وهو ما كان
 * يمنع `active=false` من إظهار الحلقات المعطّلة. نفسّر النص صراحةً.
 */
const boolParam = z.union([z.boolean(), z.enum(["true", "false", "1", "0"])]).transform(
  (value) => (typeof value === "boolean" ? value : value === "true" || value === "1")
);

/*
 * اسم الأستاذ من مصدرَين لا مصدر واحد.
 *
 * الأستاذية تُسجَّل بطريقتين: halaqat.teacher_id (يُضبط من نموذج الحلقة)،
 * و teacher_halaqat (يُضبط من «الكادر» حين تُسنَد الحلقات إلى المدرّس —
 * راجع syncUserHalaqat في users.ts). وهما مصدرا النطاق نفسهما في
 * accessibleHalaqaIds، فالمدرّس المسنَد يرى حلقته ويسجّل فيها فعلاً.
 *
 * وكان العرض يقرأ الأول وحده، فحلقةٌ أُسندت من «الكادر» تظهر «بلا أستاذ»
 * وإن كان أستاذها يدرّسها — تناقضٌ بين ما تعرضه الصفحة وما يسمح به
 * النظام. فالاحتياط على الإسناد يرفعه دون أن يغيّر بيانات أحد.
 *
 * ترتيب الأسبقية مقصود: teacher_id هو الاختيار الصريح للمدير، فيتقدّم.
 * والاحتياطي يرتّب بالاسم لا بالمعرّف ليبقى ثابتاً بين التشغيلات؛ ولو
 * أُسند للحلقة أكثر من مدرّس ظهر أوّلهم اسماً وحده (البطاقة سطر واحد،
 * وقائمة المدرّسين كاملةً مكانها صفحة الحلقة لا بطاقتها).
 */
const SELECT_HALAQA = `
  SELECT h.id,
         h.name,
         h.teacher_id                       AS "teacherId",
         COALESCE(u.name,
                  (SELECT tu.name
                     FROM teacher_halaqat th
                     JOIN users tu ON tu.id = th.user_id
                     WHERE th.halaqa_id = h.id AND th.mosque_id = h.mosque_id
                    ORDER BY tu.name
                    LIMIT 1),
                  '')                       AS teacher,
         h.schedule_time                    AS "scheduleTime",
         h.location,
         h.stage,
         h.department,
         h.is_active                        AS "isActive",
         h.sort_order                       AS "sortOrder",
         (SELECT COUNT(*) FROM students s
           WHERE s.halaqa_id = h.id AND s.mosque_id = h.mosque_id AND ${visibleStudent("s")}) AS students
  FROM halaqat h
  LEFT JOIN users u ON u.id = h.teacher_id
`;

/**
 * ترتيب العرض — الترتيب اليدوي أولاً، ثم الطبيعي بالاسم.
 *
 * sort_order = 0 تعني «لم يُرتَّب بعد» (الترقية 018)، فصفوفٌ لم يمسّها
 * المدير تتساوى عنده جميعاً فيفصل بينها الاسم — أي الترتيب نفسه الذي كان
 * قبل الترقية حرفياً. وأوّل سحبٍ يُنزل أرقاماً من 1 فتتقدّم المرتَّبة.
 *
 * والفرز هنا لا في SQL لأن مقارنة الأسماء يجب أن تكون طبيعية (numeric)
 * وموحَّدة بين SQLite و Postgres — راجع lib/sort.ts. والقائمة عشرات
 * الصفوف لا آلافها.
 */
function sortHalaqat<T extends { name?: string | null; sortOrder?: number | null }>(
  rows: T[]
): T[] {
  return [...rows].sort(
    (a, b) =>
      (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || compareNatural(a.name ?? "", b.name ?? "")
  );
}

/** توحيد الاسم للمقارنة والتخزين: تُقصّ الأطراف وتُجمع المسافات المتكررة. */
function cleanName(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

/** اسم مكرّر (بعد التوحيد) يربك كل قوائم اختيار الحلقات، فيُرفض. */
async function assertNameFree(name: string, mosqueId: number, exceptId?: number): Promise<void> {
  const target = cleanName(name).toLowerCase();
  const rows = await db().all<{ id: number; name: string }>(
    "SELECT id, name FROM halaqat WHERE mosque_id = ?",
    [mosqueId]
  );

  const clash = rows.some(
    (row) => row.id !== exceptId && cleanName(row.name).toLowerCase() === target
  );
  if (clash) throw ApiError.conflict("يوجد حلقة بهذا الاسم");
}

/** المرحلة الدراسية للحلقة — القيم مفاتيح ثابتة تُترجَم في الواجهة. */
const halaqaStage = z.enum(["primary", "middle_high", "intensive"]);

/**
 * قسم الحلقة. مطلوب عند الإنشاء لا اختياري: الحلقة بلا قسم لا يراها إلا
 * المدير العام (راجع scope.ts) — فحلقة تُنشأ اليوم بلا قسم تختفي عن مدير
 * قسمها فوراً. القبول بـ null محصور بصفوف ما قبل الترقية 012.
 */
const halaqaBody = z.object({
  name: z.string().min(2),
  teacher_id: z.number().int().positive().nullable().optional(),
  stage: halaqaStage.nullable().optional(),
  department: departmentInput.optional(),
  schedule_time: z.string().max(50).nullable().optional(),
  location: z.string().max(120).nullable().optional(),
});

/** GET /api/halaqat — قائمة الحلقات مع عدد الطلاب (شكل HalaqaCard). */
halaqatRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { mine, active } = parse(
      z.object({ mine: boolParam.optional(), active: boolParam.default(true) }),
      req.query
    );

    const where: string[] = [];
    const params: SqlParam[] = [];
    where.push("h.mosque_id = ?");
    params.push(mosqueIdFor(req.user!));
    if (active) where.push("h.is_active = TRUE");
    if (mine) {
      // حلقات المستخدم المسندة إليه (أساسياً أو عبر teacher_halaqat)
      const own = await ownHalaqaIds(req.user!);
      if (own.length === 0) where.push("1 = 0");
      else {
        where.push(`h.id IN (${own.map(() => "?").join(", ")})`);
        params.push(...own);
      }
    }

    // المدرّس لا يرى إلا حلقاته
    await applyScope(req.user!, "h.id", where, params);

    /*
     * بلا ORDER BY: الترتيب يجريه sortHalaqat بعد الجلب — اليدويّ
     * (sort_order) ثم الطبيعيّ بالاسم، ولا يُفرَض أيّهما في SQL (راجع
     * lib/sort.ts لسبب خروج المقارنة الطبيعية منه).
     */
    const sql = `${SELECT_HALAQA} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`;
    const rows = await db().all<{ name: string; sortOrder: number }>(sql, params);

    res.json({ data: sortHalaqat(rows) });
  })
);

/**
 * PATCH /api/halaqat/order — حفظ ترتيب العرض اليدوي.
 *
 * الحمل `{ ids: [...] }`: قائمة معرّفات بالترتيب المطلوب، تُنزَّل عليها
 * الأرقام 1..n. والقائمة كاملةٌ لا فارقاً — إرسال الحركة وحدها يوجب على
 * الخادم إعادة حساب ما بينها، والواجهة تعرف الترتيب النهائي أصلاً.
 *
 * ── لماذا قبل "/:id"؟ ───────────────────────────────────────────────
 * Express يطابق بالترتيب، و"order" نصٌّ يبتلعه "/:id" لو سبقه — فيصل
 * الطلب إلى معالج الحلقة المفردة ويسقط في idParam. الموضع هنا شرطُ عمل
 * لا ترتيبَ قراءة.
 *
 * ── النطاق ──────────────────────────────────────────────────────────
 * كل معرّف يمرّ بـ assertHalaqaAccess: مدير قسمٍ يرتّب حلقاته وحدها، ولا
 * يزحزح حلقةً لا يراها بتمرير معرّفها في القائمة.
 *
 * وترقيم المرسَل وحده يعني أن حلقات قسمٍ آخر تبقى على 0 فتتقدّم قائمةَ
 * المدير العام حتى يرتّبها هو مرّة — وهو ما يصحّحه سحبٌ واحد، أهون من
 * إعادة ترقيم صفوفٍ خارج نطاق الطالب.
 *
 * الترقيم يبدأ من 1 لا 0: الصفر محجوز لمعنى «لم يُرتَّب بعد».
 */
halaqatRouter.patch(
  "/order",
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const { ids } = parse(
      z.object({
        ids: z.array(z.number().int().positive()).min(1, "أرسل قائمة الحلقات بالترتيب المطلوب"),
      }),
      req.body
    );

    // معرّف مكرّر يعطي الحلقة رقمين، فالأخير يغلب والترتيب يخرج غير الذي
    // رآه المستخدم على شاشته. الردّ أوضح من قبولٍ يُنتج ترتيباً آخر.
    if (new Set(ids).size !== ids.length) {
      throw ApiError.badRequest("قائمة الترتيب فيها معرّف مكرّر");
    }

    for (const id of ids) {
      const exists = await db().get<{ department: Department | null }>(
        "SELECT department FROM halaqat WHERE id = ? AND mosque_id = ?",
        [id, mosqueIdFor(req.user!)],
      );
      if (!exists) throw ApiError.notFound(`الحلقة ${id} غير موجودة`);
      await assertHalaqaAccess(req.user!, id);
      assertDepartmentAccess(req.user!, exists.department);
    }

    // معاملة واحدة: ترتيبٌ نصفُه قديم ونصفُه جديد أسوأ من ترتيبٍ لم يُحفظ
    await tx(async () => {
      for (const [index, id] of ids.entries()) {
        await db().run("UPDATE halaqat SET sort_order = ? WHERE id = ? AND mosque_id = ?", [index + 1, id, mosqueIdFor(req.user!)]);
      }
    });

    res.json({ data: { ordered: ids.length } });
  })
);

/** GET /api/halaqat/:id */
halaqatRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);
    await assertHalaqaAccess(req.user!, id);

    const halaqa = await db().get(`${SELECT_HALAQA} WHERE h.id = ? AND h.mosque_id = ?`, [id, mosqueIdFor(req.user!)]);
    if (!halaqa) throw ApiError.notFound("الحلقة غير موجودة");
    res.json({ data: halaqa });
  })
);

/** GET /api/halaqat/:id/students — طلاب الحلقة مع آخر تسميع (شكل StudentCard). */
halaqatRouter.get(
  "/:id/students",
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);
    await assertHalaqaAccess(req.user!, id);

    const exists = await db().get("SELECT 1 FROM halaqat WHERE id = ? AND mosque_id = ?", [id, mosqueIdFor(req.user!)]);
    if (!exists) throw ApiError.notFound("الحلقة غير موجودة");

    const data = await db().all(
      `SELECT s.id,
              s.code,
              s.name,
              s.points,
              s.avatar_url AS "avatarUrl",
              (SELECT r.recited_at FROM recitations r
                WHERE r.student_id = s.id AND r.mosque_id = s.mosque_id
                ORDER BY r.recited_at DESC, r.id DESC LIMIT 1) AS "lastRecitation",
              (SELECT r.page_number FROM recitations r
                WHERE r.student_id = s.id AND r.mosque_id = s.mosque_id
                ORDER BY r.recited_at DESC, r.id DESC LIMIT 1) AS "lastPage"
       FROM students s
      WHERE s.halaqa_id = ? AND s.mosque_id = ? AND ${visibleStudent("s")}
       ORDER BY s.name`,
      [id, mosqueIdFor(req.user!)]
    );

    res.json({ data });
  })
);

/** POST /api/halaqat */
halaqatRouter.post(
  "/",
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const body = parse(halaqaBody, req.body);
    await assertNameFree(body.name, mosqueIdFor(req.user!));
    if (body.teacher_id != null) {
      const teacher = await db().get(
        "SELECT id FROM users WHERE id = ? AND mosque_id = ?",
        [body.teacher_id, mosqueIdFor(req.user!)]
      );
      if (!teacher) throw ApiError.badRequest("الأستاذ لا يتبع هذا الجامع");
    }

    /*
     * الحلقة تتبع قسماً واحداً، والمُنشئ قد يخدم أكثر من قسم (الترقية
     * 017). فالاستنتاج التلقائي لا يصحّ إلا حين لا لَبس فيه:
     *
     *   المدير العام (بلا قيد) ⇒ null — نطاقه المعهد كلّه.
     *   قسم واحد                ⇒ هو، فيُملأ بلا حقل يُملأ كما كان.
     *   قسمان فأكثر             ⇒ 400: أيّهما؟ اختيارُ الأول عنه تخمينٌ
     *                              يضع الحلقة في قسم لم يقصده، ولا شيء
     *                              في الشاشة يكشف الخطأ بعدها.
     */
    const scope = departmentScope(req.user!);
    if (body.department !== undefined) {
      assertDepartmentAccess(req.user!, body.department);
    } else if (scope !== null && scope.length > 1) {
      throw ApiError.badRequest("اختر قسم الحلقة — حسابك يخدم أكثر من قسم");
    }

    const department =
      body.department !== undefined ? body.department : scope === null ? null : scope[0];

    const info = await db().run(
      `INSERT INTO halaqat (mosque_id, name, teacher_id, stage, department, schedule_time, location)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        mosqueIdFor(req.user!),
        cleanName(body.name),
        body.teacher_id ?? null,
        body.stage ?? null,
        department,
        body.schedule_time ?? null,
        body.location ?? null,
      ]
    );

    res.status(201).json({
      data: await db().get(`${SELECT_HALAQA} WHERE h.id = ? AND h.mosque_id = ?`, [info.lastInsertRowid, mosqueIdFor(req.user!)]),
    });
  })
);

/** PATCH /api/halaqat/:id */
halaqatRouter.patch(
  "/:id",
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);
    const body = parse(
      halaqaBody.partial().extend({ is_active: z.boolean().optional() }),
      req.body
    );

    const current = await db().get<Record<string, SqlParam>>(
      "SELECT * FROM halaqat WHERE id = ? AND mosque_id = ?",
      [id, mosqueIdFor(req.user!)]
    );
    if (!current) throw ApiError.notFound("الحلقة غير موجودة");

    /*
     * الحلقة الهدف داخل النطاق، والقسم الجديد داخله أيضاً.
     *
     * الثاني ليس تكراراً للأول: بدونه ينقل مديرُ قسمٍ حلقةً إلى قسم آخر
     * فيفقدها — أو أسوأ، يُخرجها إلى NULL فلا يراها بعدها إلا المدير
     * العام. الحركة بين الأقسام من صلاحية المدير العام وحده.
     */
    await assertHalaqaAccess(req.user!, id);
    assertDepartmentAccess(req.user!, current.department as Department | null);
    if (body.department !== undefined) {
      assertDepartmentAccess(req.user!, body.department);
    }

    if (body.name !== undefined) await assertNameFree(body.name, mosqueIdFor(req.user!), id);
    if (body.teacher_id != null) {
      const teacher = await db().get(
        "SELECT id FROM users WHERE id = ? AND mosque_id = ?",
        [body.teacher_id, mosqueIdFor(req.user!)]
      );
      if (!teacher) throw ApiError.badRequest("الأستاذ لا يتبع هذا الجامع");
    }

    await db().run(
      `UPDATE halaqat
       SET name = ?, teacher_id = ?, stage = ?, department = ?,
           schedule_time = ?, location = ?, is_active = ?
      WHERE id = ? AND mosque_id = ?`,
      [
        body.name !== undefined ? cleanName(body.name) : current.name,
        body.teacher_id !== undefined ? body.teacher_id : current.teacher_id,
        body.stage !== undefined ? body.stage : current.stage,
        body.department !== undefined ? body.department : current.department,
        body.schedule_time !== undefined ? body.schedule_time : current.schedule_time,
        body.location !== undefined ? body.location : current.location,
        // منطقيّ صريح: عمود Postgres من نوع boolean لا يقبل 0/1
        body.is_active !== undefined ? body.is_active : Boolean(current.is_active),
        id,
        mosqueIdFor(req.user!),
      ]
    );

    res.json({ data: await db().get(`${SELECT_HALAQA} WHERE h.id = ? AND h.mosque_id = ?`, [id, mosqueIdFor(req.user!)]) });
  })
);

/**
 * DELETE /api/halaqat/:id — تعطيل لا حذف فعلي (السجلات التاريخية تبقى مرتبطة).
 *
 * الحلقة التي فيها طلاب فعّالون لا تُعطَّل صامتة: إمّا أن يمرّر المدير
 * `?reassignTo=<id>` فيُنقل الطلاب إليها، وإمّا يُرَدّ 409 بعددهم.
 * روابط الأساتذة تُفكّ دائماً حتى لا يبقى نطاق مفتوح على حلقة معطّلة.
 */
halaqatRouter.delete(
  "/:id",
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);
    const { reassignTo } = parse(
      z.object({ reassignTo: z.coerce.number().int().positive().optional() }),
      req.query
    );

    const halaqa = await db().get<{ id: number; department: Department | null }>(
      "SELECT id, department FROM halaqat WHERE id = ? AND mosque_id = ?",
      [id, mosqueIdFor(req.user!)],
    );
    if (!halaqa) throw ApiError.notFound("الحلقة غير موجودة");

    await assertHalaqaAccess(req.user!, id);
    assertDepartmentAccess(req.user!, halaqa.department);

    // المؤرشفون لا يُحسبون: تعطيل الحلقة لا يستدعي نقل من أنهى دورته
    const counted = await db().get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM students WHERE halaqa_id = ? AND mosque_id = ? AND ${visibleStudent("")}`,
      [id, mosqueIdFor(req.user!)]
    );
    const students = counted?.n ?? 0;

    if (students > 0 && reassignTo === undefined) {
      throw new ApiError(
        409,
        `الحلقة فيها ${students} طالباً — اختر حلقة تُنقل إليها قبل التعطيل`,
        { students }
      );
    }

    if (reassignTo !== undefined) {
      if (reassignTo === id) throw ApiError.badRequest("لا يمكن نقل الطلاب إلى الحلقة نفسها");

      const target = await db().get<{ id: number; department: Department | null }>(
        "SELECT id, department FROM halaqat WHERE id = ? AND is_active = TRUE AND mosque_id = ?",
        [reassignTo, mosqueIdFor(req.user!)]
      );
      if (!target) throw ApiError.badRequest("حلقة الوجهة غير موجودة أو معطّلة");

      // النقل بابُ تسريبٍ لو تُرك: طلاب القسم يُدفعون إلى حلقة قسم آخر
      // فيخرجون من نطاق مديرهم ويدخلون نطاق غيره بطلب واحد
      await assertHalaqaAccess(req.user!, reassignTo);
      assertDepartmentAccess(req.user!, target.department);
    }

    await tx(async () => {
      if (reassignTo !== undefined) {
        await db().run("UPDATE students SET halaqa_id = ? WHERE halaqa_id = ? AND mosque_id = ?", [
          reassignTo,
          id,
          mosqueIdFor(req.user!),
        ]);
      }
      await db().run("DELETE FROM teacher_halaqat WHERE halaqa_id = ? AND mosque_id = ?", [id, mosqueIdFor(req.user!)]);
      await db().run("UPDATE halaqat SET is_active = FALSE, teacher_id = NULL WHERE id = ? AND mosque_id = ?", [
        id,
        mosqueIdFor(req.user!),
      ]);
    });

    res.status(204).end();
  })
);
