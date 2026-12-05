/**
 * شهادات وسبر الأوقاف — إدارة الطلاب المرشّحين لاختبارات وزارة الأوقاف
 * ونتائجهم فيها.
 *
 * الراوتر كلّه محصور بمدير الجامع والسوبر أدمن (requireStudentManager)
 * على مستوى الراوتر لا على كل مسار، حتى لا يُنسى مع أي مسار يُضاف لاحقاً.
 *
 * كل سجلّ معزول بـ mosque_id (mosqueIdFor)، فلا يرى مدير جامعٍ سجلّات
 * جامع آخر؛ ومدير القسم يرى طلاب قسمه وحده عبر قيد النطاق أدناه.
 *
 * وسجلّ السبر لا يحمل halaqa_id، فانتماؤه إلى قسمٍ يمرّ بالطالب — الحلقة
 * صفةُ الطالب لا صفةُ السبر. ولذلك القراءة مقيَّدة بـ applyStudentScope،
 * والكتابة محروسة بـ assertStudentAccess على الطالب المعنيّ.
 *
 * والحراسة على الطالب لا على السجلّ عمداً في PATCH و DELETE: القراءة
 * وحدها لا تكفي حارساً للكتابة — سجلٌّ يُقرأ بمعرّفه المباشر يتخطّى فلتر
 * القائمة، فلولا الفحص الصريح لعدّل مديرُ قسمٍ سجلَّ طالبٍ من قسم آخر
 * بمجرّد معرفة رقمه.
 */
import { Router } from "express";
import { z } from "zod";
import { db, tx, type SqlParam } from "../db/index.js";
import { nowExpr } from "../db/sqlfn.js";
import { ApiError, asyncHandler, parse } from "../lib/http.js";
import { idParam } from "../lib/schemas.js";
import { requireStudentManager } from "../middleware/auth.js";
import { addPoints, revertPointsFor } from "../services/points.js";
import { getMosqueSettings } from "../services/mosqueSettings.js";
import {
  applyStudentScope,
  assertStudentAccess,
  mosqueCondition,
  mosqueIdFor,
} from "../services/scope.js";
import { visibleStudent } from "../services/studentSql.js";

export const awqafRouter = Router();

// مدير الجامع ومدير النظام (requireStudentManager = ADMIN + SUPER_ADMIN).
// السجلّات محصورة بـ mosque_id، ومدير القسم بقسمه عبر applyStudentScope.
awqafRouter.use(requireStudentManager);

/** حالة الطالب في دورة السبر — مفاتيح ثابتة تُترجَم في الواجهة. */
const awqafStatus = z.enum(["nominated", "passed", "failed"]);

/** شهر السبر: YYYY-MM. لا يوم فيه — الدورة تُعرَّف بشهرها لا بتاريخ محدّد. */
/**
 * الجزء المُختبَر: عدد صحيح من 1 إلى 30.
 *
 * حلّ محلّ الحقل الحرّ notes الذي كان يحمل الجزء نصّاً غير منضبط.
 */
const juz = z
  .number()
  .int()
  .min(1, "الجزء يجب أن يكون بين 1 و 30")
  .max(30, "الجزء يجب أن يكون بين 1 و 30");

/**
 * أجزاء الترشيح: جزء واحد على الأقل، بلا تكرار، مرتّبة تصاعدياً. السجلّ
 * الواحد قد يضمّ عدّة أجزاء ينجح فيها الطالب معاً أو يرسب فيها معاً.
 */
const juzList = z
  .array(juz)
  .min(1, "اختر جزءاً واحداً على الأقل")
  .max(30)
  .transform((list) => [...new Set(list)].sort((a, b) => a - b));

/** تخزين القائمة نصّاً مرتّباً: "1,2,30". */
const serializeJuz = (list: number[]) => list.join(",");

/**
 * قراءة أجزاء سجلّ. السجلّات السابقة للترقية 023 لا juz_list لها فتُقرأ
 * من juz (جزء واحد)، وأقدم منها لا جزء لها إطلاقاً.
 */
function parseJuzList(
  raw: string | null | undefined,
  single: number | null | undefined
): number[] {
  const list = (raw ?? "")
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 30);
  if (list.length) return list;
  return single != null ? [single] : [];
}

/**
 * نقاط النجاح = نقاط الجزء × عدد الأجزاء. السجلّ القديم بلا جزء يُعدّ
 * جزءاً واحداً — وتُقرأ قيمة الجزء من إعداد الجامع.
 */
const passPoints = (list: number[], pointsPerJuz: number) =>
  pointsPerJuz * Math.max(1, list.length);

/** سبب حركة النقاط — يذكر أرقام الأجزاء والشهر. */
const passReason = (month: string, list: number[]) =>
  list.length
    ? `سبر الأوقاف — الأجزاء: ${list.join("، ")} (${month})`
    : `نجاح في سبر الأوقاف ${month}`;

interface AwqafRow {
  juz: number | null;
  juzList: string | null;
  pointsPerJuz: number;
}

/** يحوّل juz_list النصّي إلى مصفوفة ويضيف عدد الأجزاء ونقاط نجاحها. */
function present<T extends AwqafRow>(row: T) {
  const list = parseJuzList(row.juzList, row.juz);
  return { ...row, juzList: list, juzCount: list.length, points: passPoints(list, row.pointsPerJuz) };
}

const examMonth = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "شهر السبر يجب أن يكون بصيغة YYYY-MM");

const SELECT_RECORD = `
  SELECT a.id,
         a.student_id                AS "studentId",
         s.name                      AS "studentName",
         s.code                      AS "studentCode",
         s.avatar_url                AS "studentAvatarUrl",
         s.halaqa_id                 AS "halaqaId",
         COALESCE(h.name, '')        AS halaqa,
         a.exam_month                AS "examMonth",
         a.status,
         a.juz,
         a.juz_list                  AS "juzList",
         m.points_awqaf_juz          AS "pointsPerJuz",
         COALESCE(u.name, '')        AS "createdBy",
         a.created_at                AS "createdAt",
         a.updated_at                AS "updatedAt",
         a.mosque_id                 AS "mosqueId",
         (SELECT m.name FROM mosques m WHERE m.id = a.mosque_id) AS "mosqueName"
  FROM awqaf_records a
  JOIN mosques m ON m.id = a.mosque_id
  JOIN students s ON s.id = a.student_id AND s.mosque_id = a.mosque_id
  LEFT JOIN halaqat h ON h.id = s.halaqa_id AND h.mosque_id = s.mosque_id
  LEFT JOIN users u ON u.id = a.created_by AND u.mosque_id = a.mosque_id
`;

/**
 * GET /api/awqaf — السجلّات مع فلترة اختيارية بالشهر أو الحالة أو الحلقة.
 * الترتيب: الأحدث شهراً أولاً، ثم اسم الطالب داخل الشهر الواحد.
 */
awqafRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const query = parse(
      z.object({
        month: examMonth.optional(),
        status: awqafStatus.optional(),
        halaqaId: idParam.optional(),
      }),
      req.query
    );

    // جامعٌ واحد، أو كل الجوامع النشطة للسوبر أدمن في وضع «جميع الجوامع»
    const mosque = mosqueCondition(req.user!, "a.mosque_id");
    const where: string[] = [mosque.sql];
    const params: SqlParam[] = [...mosque.params];

    if (query.month) {
      where.push("a.exam_month = ?");
      params.push(query.month);
    }
    if (query.status) {
      where.push("a.status = ?");
      params.push(query.status);
    }
    if (query.halaqaId !== undefined) {
      where.push("s.halaqa_id = ?");
      params.push(query.halaqaId);
    }

    // قيد النطاق: لا حاجة لفحص halaqaId المطلوبة على حدة — الحلقة خارج
    // النطاق تتقاطع مع القيد فتعطي قائمة فارغة، لا تسريباً
    await applyStudentScope(req.user!, "a.student_id", where, params);

    const sql = `${SELECT_RECORD}
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY a.exam_month DESC, s.name`;

    const data = (await db().all<AwqafRow>(sql, params)).map(present);

    /*
     * الأشهر المسجَّلة كلها (لا أشهر الصفحة الحالية) — تغذّي قائمة الفلترة
     * فلا تختفي خيارات الأشهر الأخرى بمجرّد اختيار أحدها.
     *
     * مقيَّدة بالنطاق هي أيضاً: قائمةُ أشهرٍ غير مقيَّدة تُظهر لمدير القسم
     * شهراً لا سبر فيه لقسمه، فيختاره ويقع على جدول فارغ — وقد أفشى ضمناً
     * أن قسماً آخر سبر فيه.
     */
    const monthWhere: string[] = [mosque.sql];
    const monthParams: SqlParam[] = [...mosque.params];
    await applyStudentScope(req.user!, "a.student_id", monthWhere, monthParams);

    const months = await db().all<{ month: string }>(
      `SELECT DISTINCT a.exam_month AS month FROM awqaf_records a
       ${monthWhere.length ? `WHERE ${monthWhere.join(" AND ")}` : ""}
       ORDER BY month DESC`,
      monthParams
    );
    const pointSettings = await getMosqueSettings(mosqueIdFor(req.user!));

    res.json({
      data,
      meta: { months: months.map((m) => m.month), pointsPerJuz: pointSettings.awqafPerJuz },
    });
  })
);

/** GET /api/awqaf/:id */
awqafRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);

    const record = await db().get<AwqafRow & { studentId: number }>(
      `${SELECT_RECORD} WHERE a.id = ? AND a.mosque_id = ?`,
      [id, mosqueIdFor(req.user!)]
    );
    if (!record) throw ApiError.notFound("السجل غير موجود");

    await assertStudentAccess(req.user!, record.studentId);

    res.json({ data: present(record) });
  })
);

/** POST /api/awqaf — ترشيح طالب لدورة سبر. */
awqafRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = parse(
      z.object({
        studentId: z.number().int().positive(),
        examMonth,
        status: awqafStatus.default("nominated"),
        // juzList هو الحقل الجديد؛ juz وحده ما زال مقبولاً من العملاء القدامى
        juzList: juzList.optional(),
        juz: juz.optional(),
      }),
      req.body
    );
    const juzs = body.juzList ?? (body.juz !== undefined ? [body.juz] : []);
    if (!juzs.length) throw ApiError.badRequest("اختر جزءاً واحداً على الأقل");
    const pointSettings = await getMosqueSettings(mosqueIdFor(req.user!));

    // القسم أولاً: مدير القسم لا يرشّح طالباً من قسم آخر
    await assertStudentAccess(req.user!, body.studentId);

    // المؤرشف لا يُرشَّح لسبر جديد؛ سجلّاته السابقة تبقى كما هي
    const student = await db().get<{ id: number }>(
      `SELECT id FROM students WHERE id = ? AND mosque_id = ? AND ${visibleStudent("")}`,
      [body.studentId, mosqueIdFor(req.user!)]
    );
    if (!student) throw ApiError.badRequest("الطالب غير موجود أو مؤرشف");

    // القاعدة تمنع التكرار بقيد UNIQUE، لكن رسالتها العامة ("السجل موجود
    // مسبقاً") لا تدلّ على السبب — نفحص أولاً لنردّ رسالة تشرح الحالة.
    const clash = await db().get<{ id: number }>(
      "SELECT id FROM awqaf_records WHERE student_id = ? AND exam_month = ? AND mosque_id = ?",
      [body.studentId, body.examMonth, mosqueIdFor(req.user!)]
    );
    if (clash) throw ApiError.conflict("الطالب مرشّح في هذا الشهر مسبقاً");

    const recordId = await tx(async () => {
      const info = await db().run(
        `INSERT INTO awqaf_records (mosque_id, student_id, exam_month, status, juz, juz_list, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          mosqueIdFor(req.user!),
          body.studentId,
          body.examMonth,
          body.status,
          juzs[0],
          serializeJuz(juzs),
          req.user!.id,
        ]
      );

      // الترشيح يبدأ عادةً بـ nominated، لكن المسار يقبل status صراحةً —
      // فالسجلّ المُنشأ ناجحاً يمنح مكافأته هنا لا في تعديل لاحق.
      if (body.status === "passed") {
        await addPoints({
          studentId: body.studentId,
          delta: passPoints(juzs, pointSettings.awqafPerJuz),
          reason: passReason(body.examMonth, juzs),
          kind: "awqaf",
          referenceId: Number(info.lastInsertRowid),
          createdBy: req.user!.id,
        });
      }

      return info.lastInsertRowid;
    });

    const created = await db().get<AwqafRow>(
      `${SELECT_RECORD} WHERE a.id = ? AND a.mosque_id = ?`,
      [recordId, mosqueIdFor(req.user!)]
    );
    res.status(201).json({ data: created ? present(created) : null });
  })
);

/**
 * PATCH /api/awqaf/:id — تغيير الحالة (مرشّح ← ناجح/لم ينجح) أو الشهر
 * أو الجزء. الحقول المتروكة تبقى كما هي.
 */
awqafRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);
    const body = parse(
      z.object({
        status: awqafStatus.optional(),
        examMonth: examMonth.optional(),
        juzList: juzList.optional(),
        juz: juz.optional(),
      }),
      req.body
    );

    const current = await db().get<{
      studentId: number;
      examMonth: string;
      status: string;
      juz: number | null;
      juzList: string | null;
    }>(
      `SELECT student_id AS "studentId", exam_month AS "examMonth", status, juz,
              juz_list AS "juzList"
      FROM awqaf_records WHERE id = ? AND mosque_id = ?`,
          [id, mosqueIdFor(req.user!)]
    );
    if (!current) throw ApiError.notFound("السجل غير موجود");

    await assertStudentAccess(req.user!, current.studentId);
    const pointSettings = await getMosqueSettings(mosqueIdFor(req.user!));

    const nextMonth = body.examMonth ?? current.examMonth;

    if (nextMonth !== current.examMonth) {
      const clash = await db().get<{ id: number }>(
        "SELECT id FROM awqaf_records WHERE student_id = ? AND exam_month = ? AND id <> ? AND mosque_id = ?",
        [current.studentId, nextMonth, id, mosqueIdFor(req.user!)]
      );
      if (clash) throw ApiError.conflict("الطالب مرشّح في هذا الشهر مسبقاً");
    }

    const nextStatus = body.status ?? current.status;
    const currentJuzs = parseJuzList(current.juzList, current.juz);
    const nextJuzs =
      body.juzList ?? (body.juz !== undefined ? [body.juz] : currentJuzs);
    const juzsChanged = serializeJuz(nextJuzs) !== serializeJuz(currentJuzs);

    await tx(async () => {
      await db().run(
        `UPDATE awqaf_records
         SET status = ?, exam_month = ?, juz = ?, juz_list = ?, updated_at = ${nowExpr()}
         WHERE id = ? AND mosque_id = ?`,
        [
          nextStatus,
          nextMonth,
          nextJuzs[0] ?? null,
          nextJuzs.length ? serializeJuz(nextJuzs) : null,
          id,
          mosqueIdFor(req.user!),
        ]
      );

      /*
       * الرجوع عن النجاح يسحب المكافأة كاملةً: revertPointsFor يجمع حركات
      * السجلّ فيخصم ما مُنح فعلاً في حركاته يومها بدقّة، لا رقماً
       * يُعاد حسابه. وتعديل أجزاء سجلّ ناجح يسحب ثم يمنح على العدد الجديد،
      * فيبقى الرصيد مطابقاً لقيمة الجامع وعدد الأجزاء الحالية. وبدون السحب كان ناجح ← لم
       * ينجح ← ناجح سيمنح المكافأة مرّتين.
       */
      const wasPassed = current.status === "passed";
      const isPassed = nextStatus === "passed";
      if (wasPassed && (!isPassed || juzsChanged)) {
        await revertPointsFor("awqaf", id);
      }

      // المنح على الانتقال إلى «ناجح» (أو إعادة المنح بعد تعديل الأجزاء)،
      // فتغيير الشهر وحده على سجلّ ناجح لا يمنح النقاط ثانيةً.
      if (isPassed && (!wasPassed || juzsChanged)) {
        await addPoints({
          studentId: current.studentId,
          delta: passPoints(nextJuzs, pointSettings.awqafPerJuz),
          reason: passReason(nextMonth, nextJuzs),
          kind: "awqaf",
          referenceId: id,
          createdBy: req.user!.id,
        });
      }
    });

    const updated = await db().get<AwqafRow>(
      `${SELECT_RECORD} WHERE a.id = ? AND a.mosque_id = ?`,
      [id, mosqueIdFor(req.user!)]
    );
    res.json({ data: updated ? present(updated) : null });
  })
);

/**
 * DELETE /api/awqaf/:id — حذف فعلي.
 *
 * خلافاً للطلاب والحلقات، سجلّ السبر ليس مرجعاً لبيانات أخرى (لا حضور
 * ولا تلاوات تشير إليه)، فلا معنى لتعطيله: الترشيح الخاطئ يُزال تماماً.
 *
 * تُسحب معه مكافأة النجاح إن كان ناجحاً: حركة النقاط تشير إلى السجلّ
 * بـ reference_id، فحذفه وحده يترك نقاط المكافأة بلا مصدر.
 */
awqafRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);

    // الوجود يُفحص قبل الحذف لا بعده: بدونه لا سبيل لمعرفة صاحب السجلّ
    // فيُحرَس، و changes === 0 وحدها لا تفرّق بين «غير موجود» و«ممنوع»
    const record = await db().get<{ studentId: number }>(
      `SELECT student_id AS "studentId" FROM awqaf_records WHERE id = ? AND mosque_id = ?`,
      [id, mosqueIdFor(req.user!)]
    );
    if (!record) throw ApiError.notFound("السجل غير موجود");

    await assertStudentAccess(req.user!, record.studentId);

    await tx(async () => {
      await revertPointsFor("awqaf", id);
      return db().run("DELETE FROM awqaf_records WHERE id = ? AND mosque_id = ?", [id, mosqueIdFor(req.user!)]);
    });

    res.status(204).end();
  })
);
