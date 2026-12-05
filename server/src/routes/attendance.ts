import { Router } from "express";
import { z } from "zod";
import { db, tx, type SqlParam } from "../db/index.js";
import { nowExpr } from "../db/sqlfn.js";
import { ApiError, asyncHandler, parse } from "../lib/http.js";
import { attendanceStatus, idParam, isoDate, pagination, today } from "../lib/schemas.js";
import { addPoints, revertPointsFor } from "../services/points.js";
import { getMosqueSettings } from "../services/mosqueSettings.js";
import { countedSession } from "../services/attendanceSql.js";
import { applyScope, assertHalaqaAccess, mosqueIdFor } from "../services/scope.js";
import { visibleStudent } from "../services/studentSql.js";
import type { AuthUser } from "../middleware/auth.js";

export const attendanceRouter = Router();

interface SessionRow {
  id: number;
  halaqaId: number;
  halaqa: string;
  date: string;
  teacherStatus: "present" | "absent";
  notes: string | null;
}

const SELECT_SESSION = `
  SELECT a.id,
         a.halaqa_id            AS "halaqaId",
         COALESCE(h.name, '')   AS halaqa,
         a.date,
         a.teacher_status       AS "teacherStatus",
         a.notes
  FROM attendance_sessions a
  LEFT JOIN halaqat h ON h.id = a.halaqa_id AND h.mosque_id = a.mosque_id
`;

/** يتحقق أن الجلسة ضمن نطاق المستخدم (تُستخدم قبل تعديل أو حذف جلسة). */
async function assertSessionAccess(user: AuthUser, sessionId: number): Promise<void> {
  const row = await db().get<{ halaqaId: number; mosqueId: number }>(
    `SELECT halaqa_id AS "halaqaId", mosque_id AS "mosqueId"
     FROM attendance_sessions WHERE id = ? AND mosque_id = ?`,
    [sessionId, mosqueIdFor(user)]
  );
  if (!row) throw ApiError.notFound("الجلسة غير موجودة");
  await assertHalaqaAccess(user, row.halaqaId);
}

function entriesOf(sessionId: number, mosqueId: number) {
  return db().all(
    `SELECT e.id, e.student_id AS "studentId", s.name, s.code,
            s.avatar_url AS "avatarUrl", e.status
     FROM attendance_entries e
     JOIN students s ON s.id = e.student_id
    WHERE e.session_id = ? AND e.mosque_id = ? AND s.mosque_id = ?
     ORDER BY s.name`,
    [sessionId, mosqueId, mosqueId]
  );
}

/**
 * GET /api/attendance/sessions?halaqaId=&from=&to=
 * سجل الحضور مجمّعاً بالجلسات (يغذّي صفحة "سجل الحضور").
 */
attendanceRouter.get(
  "/sessions",
  asyncHandler(async (req, res) => {
    const q = parse(
      pagination.extend({
        halaqaId: z.coerce.number().int().positive().optional(),
        from: isoDate.optional(),
        to: isoDate.optional(),
      }),
      req.query
    );

    const where: string[] = [];
    const params: SqlParam[] = [];
    where.push("a.mosque_id = ?");
    params.push(mosqueIdFor(req.user!));
    if (q.halaqaId) {
      where.push("a.halaqa_id = ?");
      params.push(q.halaqaId);
    }
    if (q.from) {
      where.push("a.date >= ?");
      params.push(q.from);
    }
    if (q.to) {
      where.push("a.date <= ?");
      params.push(q.to);
    }

    // المدرّس لا يرى إلا جلسات حلقاته
    await applyScope(req.user!, "a.halaqa_id", where, params);

    /*
     * الجلسة الفارغة لا تُعرض: هي هيكلٌ بقي بعد حذف قيوده (راجع
     * services/attendanceSql.ts). عرضُها بطاقةً مكتوباً فيها «لا يوجد
     * طلاب» يجعل المستخدم يظنّ اليوم مسجَّلاً وناقصاً، وهو غير مسجَّل.
     */
    where.push(countedSession("a"));

    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";

    const sessions = await db().all<SessionRow>(
      `${SELECT_SESSION} ${clause} ORDER BY a.date DESC, a.id DESC LIMIT ? OFFSET ?`,
      [...params, q.limit, q.offset]
    );

    // الجلسات قليلة في الصفحة الواحدة، فالتسلسل هنا أوضح من التوازي
    const data = [];
    for (const session of sessions) {
      data.push({ ...session, students: await entriesOf(session.id, mosqueIdFor(req.user!)) });
    }

    res.json({ data });
  })
);

/**
 * GET /api/attendance/halaqat/:halaqaId?date=
 * يجهّز شاشة تسجيل الحضور: كل طلاب الحلقة مع حالتهم المسجّلة (أو "absent" افتراضياً).
 */
attendanceRouter.get(
  "/halaqat/:halaqaId",
  asyncHandler(async (req, res) => {
    const halaqaId = parse(idParam, req.params.halaqaId);
    await assertHalaqaAccess(req.user!, halaqaId);

    const { date } = parse(z.object({ date: isoDate.default(() => today()) }), req.query);

    const halaqa = await db().get(
      `SELECT h.id, h.name, COALESCE(u.name, '') AS teacher
       FROM halaqat h LEFT JOIN users u ON u.id = h.teacher_id
      WHERE h.id = ? AND h.mosque_id = ?`,
          [halaqaId, mosqueIdFor(req.user!)]
    );
    if (!halaqa) throw ApiError.notFound("الحلقة غير موجودة");

    const session = await db().get<SessionRow>(
      `${SELECT_SESSION} WHERE a.halaqa_id = ? AND a.date = ? AND a.mosque_id = ?`,
      [halaqaId, date, mosqueIdFor(req.user!)]
    );

    const students = await db().all(
      `SELECT s.id, s.code, s.name, s.avatar_url AS "avatarUrl",
              COALESCE(e.status, 'absent') AS status
       FROM students s
       LEFT JOIN attendance_entries e
         ON e.student_id = s.id AND e.session_id = ?
      WHERE s.halaqa_id = ? AND s.mosque_id = ? AND ${visibleStudent("s")}
       ORDER BY s.name`,
      [session?.id ?? -1, halaqaId, mosqueIdFor(req.user!)]
    );

    /*
     * «مسجَّل» = فيه قيد حضور واحد على الأقل، لا مجرّد وجود صفّ الجلسة:
     * الهيكل الفارغ يومٌ لم يُسجَّل، وقولُ الشاشة إنه مسجَّل يخفي عن
     * المستخدم أن عليه الحفظ.
     *
     * و sessionId يُعاد على أي حال: الحفظ اللاحق يجب أن يُحدّث الصفّ
     * القائم لا أن ينشئ ثانياً فيسقط على القيد UNIQUE (halaqa_id, date).
     */
    const recorded = session
      ? Boolean(
          await db().get<{ id: number }>(
            "SELECT id FROM attendance_entries WHERE session_id = ? AND mosque_id = ? LIMIT 1",
            [session.id, mosqueIdFor(req.user!)]
          )
        )
      : false;

    res.json({
      data: {
        halaqa,
        date,
        sessionId: session?.id ?? null,
        teacherStatus: session?.teacherStatus ?? "present",
        notes: session?.notes ?? null,
        recorded,
        students,
      },
    });
  })
);

/**
 * POST /api/attendance
 * حفظ (أو تحديث) حضور حلقة في تاريخ معيّن — نفس حِمل صفحة AttendancePage.
 * يُمنح الحاضرون نقاطاً تلقائياً، وتُعاد النقاط عند إعادة الحفظ لنفس اليوم.
 */
attendanceRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = parse(
      z.object({
        halaqaId: z.number().int().positive(),
        date: isoDate.default(() => today()),
        teacherStatus: z.enum(["present", "absent"]).default("present"),
        notes: z.string().max(500).nullable().optional(),
        students: z
          .array(
            z.object({
              id: z.number().int().positive(),
              status: attendanceStatus,
            })
          )
          .min(1, "يجب إرسال حالة طالب واحد على الأقل"),
      }),
      req.body
    );

    await assertHalaqaAccess(req.user!, body.halaqaId);

    const halaqa = await db().get(
      "SELECT id FROM halaqat WHERE id = ? AND mosque_id = ?",
      [body.halaqaId, mosqueIdFor(req.user!)]
    );
    if (!halaqa) throw ApiError.notFound("الحلقة غير موجودة");

    const rows = await db().all<{ id: number }>(
      `SELECT id FROM students WHERE halaqa_id = ? AND mosque_id = ? AND ${visibleStudent("")}`,
      [body.halaqaId, mosqueIdFor(req.user!)]
    );
    const validIds = new Set(rows.map((s) => s.id));

    const stranger = body.students.find((s) => !validIds.has(s.id));
    if (stranger) {
      throw ApiError.badRequest(`الطالب ${stranger.id} لا ينتمي إلى هذه الحلقة`);
    }

    const pointSettings = await getMosqueSettings(mosqueIdFor(req.user!));
    const sessionId = await tx(async () => {
      await db().run(
        `INSERT INTO attendance_sessions (mosque_id, halaqa_id, date, teacher_status, notes, recorded_by)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (halaqa_id, date) DO UPDATE SET
           teacher_status = excluded.teacher_status,
           notes          = excluded.notes,
           recorded_by    = excluded.recorded_by,
           updated_at     = ${nowExpr()}`,
        [mosqueIdFor(req.user!), body.halaqaId, body.date, body.teacherStatus, body.notes ?? null, req.user!.id]
      );

      const session = await db().get<{ id: number }>(
        "SELECT id FROM attendance_sessions WHERE halaqa_id = ? AND date = ? AND mosque_id = ?",
        [body.halaqaId, body.date, mosqueIdFor(req.user!)]
      );
      const id = session!.id;

      // إعادة النقاط الممنوحة سابقاً لهذه الجلسة قبل إعادة الاحتساب
      await revertPointsFor("attendance", id);
      await db().run("DELETE FROM attendance_entries WHERE session_id = ? AND mosque_id = ?", [
        id,
        mosqueIdFor(req.user!),
      ]);

      for (const student of body.students) {
        await db().run(
          "INSERT INTO attendance_entries (mosque_id, session_id, student_id, status) VALUES (?, ?, ?, ?)",
          [mosqueIdFor(req.user!), id, student.id, student.status]
        );
        if (student.status === "present" || student.status === "late") {
          await addPoints({
            studentId: student.id,
            delta: pointSettings.attendancePresent,
            reason: `حضور ${body.date}`,
            kind: "attendance",
            referenceId: id,
            createdBy: req.user!.id,
          });
        }
      }

      return id;
    });

    const session = await db().get<SessionRow>(
      `${SELECT_SESSION} WHERE a.id = ? AND a.mosque_id = ?`,
      [sessionId, mosqueIdFor(req.user!)]
    );
    res.status(201).json({ data: { ...session, students: await entriesOf(sessionId, mosqueIdFor(req.user!)) } });
  })
);

/** GET /api/attendance/sessions/:id */
attendanceRouter.get(
  "/sessions/:id",
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);
    const session = await db().get<SessionRow>(
      `${SELECT_SESSION} WHERE a.id = ? AND a.mosque_id = ?`,
      [id, mosqueIdFor(req.user!)]
    );
    if (!session) throw ApiError.notFound("الجلسة غير موجودة");
    await assertHalaqaAccess(req.user!, session.halaqaId);
    res.json({ data: { ...session, students: await entriesOf(id, mosqueIdFor(req.user!)) } });
  })
);

/** PATCH /api/attendance/sessions/:sessionId/students/:studentId — تعديل حالة طالب واحد. */
attendanceRouter.patch(
  "/sessions/:sessionId/students/:studentId",
  asyncHandler(async (req, res) => {
    const sessionId = parse(idParam, req.params.sessionId);
    const studentId = parse(idParam, req.params.studentId);
    const { status } = parse(z.object({ status: attendanceStatus }), req.body);

    const session = await db().get<{ id: number; date: string; halaqaId: number }>(
      `SELECT id, date, halaqa_id AS "halaqaId" FROM attendance_sessions
       WHERE id = ? AND mosque_id = ?`,
      [sessionId, mosqueIdFor(req.user!)]
    );
    if (!session) throw ApiError.notFound("الجلسة غير موجودة");
    await assertHalaqaAccess(req.user!, session.halaqaId);
    const student = await db().get<{ id: number }>(
      "SELECT id FROM students WHERE id = ? AND halaqa_id = ? AND mosque_id = ?",
      [studentId, session.halaqaId, mosqueIdFor(req.user!)]
    );
    if (!student) throw ApiError.notFound("الطالب غير موجود في هذه الحلقة");

    const pointSettings = await getMosqueSettings(mosqueIdFor(req.user!));
    await tx(async () => {
      const previous = await db().get<{ status: string }>(
        "SELECT status FROM attendance_entries WHERE session_id = ? AND student_id = ? AND mosque_id = ?",
        [sessionId, studentId, mosqueIdFor(req.user!)]
      );

      await db().run(
        `INSERT INTO attendance_entries (mosque_id, session_id, student_id, status) VALUES (?, ?, ?, ?)
         ON CONFLICT (session_id, student_id) DO UPDATE SET status = excluded.status`,
        [mosqueIdFor(req.user!), sessionId, studentId, status]
      );

      const wasPresent = previous ? ["present", "late"].includes(previous.status) : false;
      const isPresent = ["present", "late"].includes(status);

      if (wasPresent !== isPresent) {
        const previousTransactions = await db().all<{ id: number; delta: number }>(
          `SELECT id, delta FROM point_transactions
           WHERE kind = 'attendance' AND reference_id = ? AND student_id = ? AND mosque_id = ?`,
          [sessionId, studentId, mosqueIdFor(req.user!)],
        );
        const previousDelta = previousTransactions.reduce((total, row) => total + Number(row.delta), 0);
        if (previousDelta !== 0) {
          await db().run("UPDATE students SET points = points - ? WHERE id = ? AND mosque_id = ?", [
            previousDelta,
            studentId,
            mosqueIdFor(req.user!),
          ]);
        }
        for (const transaction of previousTransactions) {
          await db().run("DELETE FROM point_transactions WHERE id = ? AND mosque_id = ?", [
            transaction.id,
            mosqueIdFor(req.user!),
          ]);
        }
        if (isPresent) {
          await addPoints({
            studentId,
            delta: pointSettings.attendancePresent,
            reason: `تعديل حضور ${session.date}`,
            kind: "attendance",
            referenceId: sessionId,
            createdBy: req.user!.id,
          });
        }
      }
    });

    res.json({ data: await entriesOf(sessionId, mosqueIdFor(req.user!)) });
  })
);

/** DELETE /api/attendance/sessions/:sessionId/students/:studentId */
attendanceRouter.delete(
  "/sessions/:sessionId/students/:studentId",
  asyncHandler(async (req, res) => {
    const sessionId = parse(idParam, req.params.sessionId);
    const studentId = parse(idParam, req.params.studentId);
    await assertSessionAccess(req.user!, sessionId);
    const session = await db().get<{ halaqaId: number }>(
      "SELECT halaqa_id AS \"halaqaId\" FROM attendance_sessions WHERE id = ? AND mosque_id = ?",
      [sessionId, mosqueIdFor(req.user!)]
    );
    const student = session
      ? await db().get<{ id: number }>(
          "SELECT id FROM students WHERE id = ? AND halaqa_id = ? AND mosque_id = ?",
          [studentId, session.halaqaId, mosqueIdFor(req.user!)]
        )
      : null;
    if (!student) throw ApiError.notFound("الطالب غير موجود في هذه الحلقة");

    const info = await tx(async () => {
      const result = await db().run(
        "DELETE FROM attendance_entries WHERE session_id = ? AND student_id = ? AND mosque_id = ?",
        [sessionId, studentId, mosqueIdFor(req.user!)]
      );

      if (result.changes > 0) {
        const rows = await db().all<{ id: number; delta: number }>(
          `SELECT id, delta FROM point_transactions
           WHERE kind = 'attendance' AND reference_id = ? AND student_id = ? AND mosque_id = ?`,
          [sessionId, studentId, mosqueIdFor(req.user!)]
        );
        for (const row of rows) {
          await db().run("UPDATE students SET points = points - ? WHERE id = ? AND mosque_id = ?", [
            row.delta,
            studentId,
            mosqueIdFor(req.user!),
          ]);
          await db().run("DELETE FROM point_transactions WHERE id = ? AND mosque_id = ?", [
            row.id,
            mosqueIdFor(req.user!),
          ]);
        }
      }
      return result;
    });

    if (info.changes === 0) throw ApiError.notFound("السجل غير موجود");
    res.status(204).end();
  })
);

/** DELETE /api/attendance/sessions/:id — حذف الجلسة كاملة وإعادة نقاطها. */
attendanceRouter.delete(
  "/sessions/:id",
  asyncHandler(async (req, res) => {
    const id = parse(idParam, req.params.id);
    await assertSessionAccess(req.user!, id);

    const info = await tx(async () => {
      await revertPointsFor("attendance", id);
      return db().run("DELETE FROM attendance_sessions WHERE id = ? AND mosque_id = ?", [
        id,
        mosqueIdFor(req.user!),
      ]);
    });

    if (info.changes === 0) throw ApiError.notFound("الجلسة غير موجودة");
    res.status(204).end();
  })
);
