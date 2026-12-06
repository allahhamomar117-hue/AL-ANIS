import { Router } from "express";
import { z } from "zod";
import { db, tx, type SqlParam } from "../db/index.js";
import { ApiError, asyncHandler, parse } from "../lib/http.js";
import { idParam, isoDate, today } from "../lib/schemas.js";
import { requireRole } from "../middleware/auth.js";
import {
  applyScope,
  assertHalaqaAccess,
  assertStudentAccess,
  mosqueIdFor,
  withTeacherMosqueScope,
} from "../services/scope.js";
import { addPoints, revertPointsFor } from "../services/points.js";
import { findPublicMosque } from "../services/publicMosque.js";
import { getMosqueSettings } from "../services/mosqueSettings.js";
import { recitationPagesExpr } from "../services/recitationSql.js";

export const fajrRouter = Router();
export const fajrLeaderboardRouter = Router();

const fajrStaff = requireRole("ADMIN", "TEACHER");

interface FajrAttendanceRow {
  id: number;
  name: string;
  code: string;
  avatarUrl: string | null;
  halaqaId: number;
  halaqa: string;
  prayed: boolean | number;
}

interface FajrAggregateRow {
  id: number;
  name: string;
  avatarUrl: string | null;
  halaqa: string;
  points: number;
  totalFajr: number;
  recitationPages: number;
  recitationCount: number;
  assignmentCount: number;
  awqaf_count: number;
  attendedDays: number;
  totalDays: number;
}

interface FajrDateRow {
  studentId: number;
  date: string;
}

function rankTitle(totalFajr: number): string {
  if (totalFajr >= 40) return "وسام رجال الفجر 👑";
  if (totalFajr >= 20) return "بطل الفجر";
  if (totalFajr >= 7) return "فارس الفجر";
  if (totalFajr >= 3) return "مبادر الفجر";
  return "";
}

function currentStreak(dates: Set<string>, date: string): number {
  let day = new Date(`${date}T00:00:00.000Z`);
  if (!dates.has(date)) day = new Date(day.getTime() - 86_400_000);

  let streak = 0;
  while (dates.has(day.toISOString().slice(0, 10))) {
    streak += 1;
    day = new Date(day.getTime() - 86_400_000);
  }
  return streak;
}

/** GET /api/fajr?date=YYYY-MM-DD&halaqaId= */
fajrRouter.get(
  "/",
  fajrStaff,
  asyncHandler(async (req, res) => {
    const query = parse(
      z.object({
        date: isoDate.default(() => today()),
        halaqaId: z.coerce.number().int().positive().optional(),
        /** للأستاذ: جميع طلاب الجامع افتراضياً؛ "own" يضيّق النطاق اختيارياً. */
        scope: z.enum(["own", "mosque"]).optional(),
      }),
      req.query,
    );
    const user = withTeacherMosqueScope(req.user!, query.scope ?? "mosque");
    const where = ["s.is_active = TRUE", "s.status = 'active'", "s.mosque_id = ?"];
    const params: SqlParam[] = [query.date, mosqueIdFor(user)];
    if (query.halaqaId) {
      await assertHalaqaAccess(user, query.halaqaId);
      where.push("s.halaqa_id = ?");
      params.push(query.halaqaId);
    }
    await applyScope(user, "s.halaqa_id", where, params);

    const rows = await db().all<FajrAttendanceRow>(
      `SELECT s.id, s.name, s.code, s.avatar_url AS "avatarUrl",
              s.halaqa_id AS "halaqaId", h.name AS halaqa,
              CASE WHEN f.id IS NULL THEN FALSE ELSE TRUE END AS prayed
       FROM students s
       JOIN halaqat h ON h.id = s.halaqa_id AND h.mosque_id = s.mosque_id
       LEFT JOIN fajr_attendance f
         ON f.student_id = s.id AND f.date = ? AND f.mosque_id = s.mosque_id
       WHERE ${where.join(" AND ")}
       ORDER BY h.sort_order, h.name, s.name`,
      params,
    );
    const data = rows.map((row) => ({ ...row, prayed: Boolean(row.prayed) }));

    const prayedCount = data.filter((student) => student.prayed).length;
    res.json({ data, meta: { date: query.date, total: data.length, prayedCount } });
  }),
);

/** POST /api/fajr/toggle — set prayed=true/false; repeating either value is safe. */
fajrRouter.post(
  "/toggle",
  fajrStaff,
  asyncHandler(async (req, res) => {
    const body = parse(
      z.object({
        studentId: idParam,
        date: isoDate.default(() => today()),
        prayed: z.boolean(),
        scope: z.enum(["own", "mosque"]).optional(),
      }),
      req.body,
    );
    // التسجيل يتبع نطاق العرض نفسه؛ الجامع هو الافتراضي للأستاذ في رجال الفجر.
    await assertStudentAccess(
      withTeacherMosqueScope(req.user!, body.scope ?? "mosque"),
      body.studentId,
    );
    const mosqueId = mosqueIdFor(req.user!);
    const pointSettings = await getMosqueSettings(mosqueId);

    if (body.prayed) {
      await tx(async () => {
        await db().run(
          `INSERT INTO fajr_attendance (mosque_id, student_id, date, recorded_by)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (student_id, date) DO NOTHING`,
          [mosqueId, body.studentId, body.date, req.user!.id],
        );
        const attendance = await db().get<{ id: number }>(
          "SELECT id FROM fajr_attendance WHERE student_id = ? AND date = ? AND mosque_id = ?",
          [body.studentId, body.date, mosqueId],
        );
        if (!attendance) throw new Error("تعذّر تثبيت حضور الفجر");

        const bonus = await db().get<{ id: number }>(
          "SELECT id FROM point_transactions WHERE kind = 'fajr' AND reference_id = ? AND mosque_id = ?",
          [attendance.id, mosqueId],
        );
        if (!bonus) {
          await addPoints({
            studentId: body.studentId,
            delta: pointSettings.fajrPerPrayer,
            reason: `حضور صلاة الفجر ${body.date}`,
            kind: "fajr",
            referenceId: attendance.id,
            createdBy: req.user!.id,
          });
        }
      });
    } else {
      await tx(async () => {
        const attendance = await db().get<{ id: number }>(
          "SELECT id FROM fajr_attendance WHERE student_id = ? AND date = ? AND mosque_id = ?",
          [body.studentId, body.date, mosqueId],
        );
        if (!attendance) return;
        await revertPointsFor("fajr", attendance.id);
        await db().run("DELETE FROM fajr_attendance WHERE id = ? AND mosque_id = ?", [attendance.id, mosqueId]);
      });
    }

    res.json({ data: { studentId: body.studentId, date: body.date, prayed: body.prayed } });
  }),
);

/** GET /api/fajr/leaderboard?slug=&date= — public, read-only and tenant-bound. */
fajrLeaderboardRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const query = parse(
      z.object({
        date: isoDate.default(() => today()),
        slug: z.string().trim().min(1).optional(),
        mosqueId: z.coerce.number().int().positive().optional(),
      }).refine((value) => !(value.slug && value.mosqueId), {
        message: "أرسل slug أو mosqueId وليس كليهما",
      }),
      req.query,
    );
    const mosque = await findPublicMosque({ slug: query.slug, mosqueId: query.mosqueId });
    if (!mosque) throw ApiError.notFound("الجامع غير موجود أو غير مفعّل");
    const boardSettings = await db().get<{
      enabled: boolean | number;
      message: string | null;
    }>(
      `SELECT student_board_enabled AS enabled,
              student_board_paused_message AS message
       FROM mosques WHERE id = ?`,
      [mosque.id],
    );
    if (!boardSettings || !boardSettings.enabled) {
      res.json({
        paused: true,
        message: boardSettings?.message?.trim() || "جاري تحديث لوحة الأوائل وتدقيق النقاط... ترقّبوا النتائج قريباً بإذن الله ✨",
      });
      return;
    }
    const [students, fajrDates] = await Promise.all([
      db().all<FajrAggregateRow>(
        `SELECT s.id, s.name, s.avatar_url AS "avatarUrl",
                COALESCE(h.name, '') AS halaqa, s.points,
                COALESCE(f.total, 0) AS "totalFajr",
                COALESCE(r.pages, 0) AS "recitationPages",
                COALESCE(r.count, 0) AS "recitationCount",
                COALESCE(a.count, 0) AS "assignmentCount",
                COALESCE(w.count, 0) AS awqaf_count,
                COALESCE(att.attended, 0) AS "attendedDays",
                COALESCE(att.total, 0) AS "totalDays"
         FROM students s
         LEFT JOIN halaqat h ON h.id = s.halaqa_id
         LEFT JOIN (
           SELECT student_id, COUNT(*) AS total
           FROM fajr_attendance WHERE mosque_id = ? GROUP BY student_id
         ) f ON f.student_id = s.id
         LEFT JOIN (
           SELECT student_id,
                  ROUND(CAST(COALESCE(SUM(${recitationPagesExpr()}), 0) AS numeric), 2) AS pages,
                  COUNT(*) AS count
           FROM recitations r WHERE r.mosque_id = ? GROUP BY student_id
         ) r ON r.student_id = s.id
         LEFT JOIN (
           SELECT student_id, COUNT(*) AS count
           FROM student_assignments WHERE mosque_id = ? GROUP BY student_id
         ) a ON a.student_id = s.id
         LEFT JOIN (
           SELECT student_id, COUNT(*) AS count
           FROM awqaf_records
           WHERE mosque_id = ? AND LOWER(status) = 'passed'
           GROUP BY student_id
         ) w ON w.student_id = s.id
         LEFT JOIN (
           SELECT e.student_id,
                  COUNT(DISTINCT CASE WHEN e.status IN ('present', 'late') THEN s.date END) AS attended,
                  COUNT(DISTINCT s.date) AS total
           FROM attendance_entries e
           JOIN attendance_sessions s ON s.id = e.session_id
           WHERE e.mosque_id = ? AND s.mosque_id = ?
           GROUP BY e.student_id
         ) att ON att.student_id = s.id
         WHERE s.is_active = TRUE AND s.status = 'active' AND s.mosque_id = ?`,
        [mosque.id, mosque.id, mosque.id, mosque.id, mosque.id, mosque.id, mosque.id],
      ),
      db().all<FajrDateRow>(
        `SELECT student_id AS "studentId", CAST(date AS TEXT) AS date
         FROM fajr_attendance WHERE mosque_id = ?
         ORDER BY student_id, date DESC`,
        [mosque.id],
      ),
    ]);

    const byStudent = new Map<number, Set<string>>();
    for (const row of fajrDates) {
      const dates = byStudent.get(row.studentId) ?? new Set<string>();
      dates.add(String(row.date).slice(0, 10));
      byStudent.set(row.studentId, dates);
    }

    const data = students
      .map((student) => {
        const dates = byStudent.get(student.id) ?? new Set<string>();
        const attendedDays = Number(student.attendedDays);
        const totalDays = Number(student.totalDays);
        return {
          ...student,
          points: Number(student.points),
          totalFajr: Number(student.totalFajr),
          recitationPages: Number(student.recitationPages),
          recitationCount: Number(student.recitationCount),
          assignmentCount: Number(student.assignmentCount),
          awqaf_count: Number(student.awqaf_count),
          attendedDays,
          totalDays,
          attendance: totalDays ? Math.round((attendedDays / totalDays) * 100) : 0,
          currentStreak: currentStreak(dates, query.date),
          prayedToday: dates.has(query.date),
          rankTitle: rankTitle(Number(student.totalFajr)),
        };
      })
      .sort((first, second) =>
        second.totalFajr - first.totalFajr ||
        second.currentStreak - first.currentStreak ||
        first.name.localeCompare(second.name, "ar"),
      )
      .map((student, index) => ({ ...student, rank: index + 1 }));

    res.json({
      paused: false,
      mosque,
      data,
      meta: {
        date: query.date,
        totalFajr: data.reduce((total, student) => total + student.totalFajr, 0),
        /*
         * العدّاد والمقام من المجموعة نفسها: طلاب هذا الجامع الفعّالون
         * (غير المؤرشفين). فسجلّ فجرٍ لطالب أُرشف لاحقاً لا يرفع البسط فوق
         * المقام، والنسبة لا تتجاوز 100%.
         */
        fajrTodayCount: data.filter((student) => student.prayedToday).length,
        totalStudentsCount: data.length,
      },
    });
  }),
);