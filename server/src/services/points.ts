import { config } from "../config.js";
import { db } from "../db/index.js";
import { surahByNumber } from "../lib/surahs.js";
import type { RecitationType, Rating } from "../lib/schemas.js";

export type PointKind =
  | "manual"
  | "attendance"
  | "recitation"
  | "adjustment"
  /** نجاح في سبر الأوقاف — reference_id هو معرّف سجلّ السبر. */
  | "awqaf"
  /**
   * إنجاز مقرَّر (قسم المكثفة) — reference_id هو معرّف صفّ
   * student_assignments لا معرّف المقرَّر.
   *
   * الفرق جوهري: المرجع هو صفّ الطالب الواحد، فالتراجع عن إنجازه
   * revertPointsFor('assignment', id) بلا فلترة يدوية على student_id —
   * خلافاً للحضور الذي مرجعه الجلسةُ المشتركة بين كل طلابها.
   */
  | "assignment"
  /** مكافأة صلاة الفجر — reference_id هو معرّف سجل fajr_attendance. */
  | "fajr";

export interface PointEntry {
  studentId: number;
  delta: number;
  reason?: string | null;
  kind?: PointKind;
  referenceId?: number | null;
  createdBy?: number | null;
}

/**
 * يقيّد حركة نقاط ويحدّث رصيد الطالب.
 * يجب استدعاؤها داخل معاملة عند ربطها بعملية أخرى (حضور/تسميع).
 */
/**
 * يقيّد حركة نقاط ويحدّث رصيد الطالب.
 * يجب استدعاؤها داخل معاملة عند ربطها بعملية أخرى (حضور/تسميع).
 */
export async function addPoints(entry: PointEntry): Promise<number> {
  const student = await db().get<{ mosque_id: number }>(
    "SELECT mosque_id FROM students WHERE id = ?",
    [entry.studentId]
  );
  if (!student) throw new Error("لا يمكن تسجيل نقاط لطالب غير موجود");

  const info = await db().run(
    `INSERT INTO point_transactions (mosque_id, student_id, delta, reason, kind, reference_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      student.mosque_id,
      entry.studentId,
      entry.delta,
      entry.reason ?? null,
      entry.kind ?? "manual",
      entry.referenceId ?? null,
      entry.createdBy ?? null,
    ]
  );

  await db().run("UPDATE students SET points = points + ? WHERE id = ? AND mosque_id = ?", [
    entry.delta,
    entry.studentId,
    student.mosque_id,
  ]);

  return info.lastInsertRowid;
}

/**
 * يحذف حركات مرتبطة بسجل معيّن ويعيد النقاط (يُستخدم عند تعديل حضور أو تلاوة).
 */
export async function revertPointsFor(
  kind: PointKind,
  referenceId: number
): Promise<void> {
  const rows = await db().all<{ studentId: number; delta: number; mosqueId: number }>(
    `SELECT student_id AS "studentId", SUM(delta) AS delta, mosque_id AS "mosqueId"
     FROM point_transactions WHERE kind = ? AND reference_id = ?
     GROUP BY student_id, mosque_id`,
    [kind, referenceId]
  );

  for (const row of rows) {
    await db().run("UPDATE students SET points = points - ? WHERE id = ? AND mosque_id = ?", [
      row.delta,
      row.studentId,
      row.mosqueId,
    ]);
    await db().run(
      "DELETE FROM point_transactions WHERE kind = ? AND reference_id = ? AND mosque_id = ?",
      [kind, referenceId, row.mosqueId]
    );
  }
}

/** يعيد حساب رصيد كل الطلاب من سجل الحركات (أداة صيانة). */
export async function recalculateAllBalances(): Promise<void> {
  await db().exec(`
    UPDATE students
    SET points = COALESCE(
      (SELECT SUM(delta) FROM point_transactions WHERE student_id = students.id), 0
    )
  `);
}

/**
 * عدد الصفحات التي يعادلها تسميع واحد — وهو معامل النسبة في حساب النقاط.
 *
 * - السورة  : وزنها في `surahs.ts`، وهو كسر للسور القصيرة (الناس ≈ 0.18)
 *             حتى لا تساوي صفحةً كاملة، وعدد صفحات للسور الطويلة.
 * - full    : صفحة كاملة → ×1 بالضبط.
 * - half    : نصف صفحة (نوع لم يعد في الواجهة، ويبقى للسجلات القديمة).
 * - more    : عدد الصفحات من البداية إلى النهاية شاملاً الطرفين.
 */
export function recitationPages(input: {
  type: RecitationType;
  pageNumber: number;
  toPage?: number | null;
  surahNumber?: number | null;
}): number {
  if (input.surahNumber != null) {
    return surahByNumber(input.surahNumber)?.pages ?? 1;
  }

  if (input.type === "half") return 0.5;

  if (input.type === "more" && input.toPage != null) {
    return Math.max(1, input.toPage - input.pageNumber + 1);
  }

  return 1;
}

/**
 * نقاط التسميع = (نقاط التقييم لكل صفحة) × (حجم المُسمَّع بالصفحات).
 *
 * نقاط التقييم لكل صفحة كاملة: ممتاز 30، جيد 25، وسط 20 (قابلة للضبط
 * بمتغيّرات البيئة). فالصفحة الكاملة تُضرب بـ1، وسورة تعادل ربع صفحة
 * بتقييم ممتاز = 0.25 × 30 ≈ 8 نقاط.
 *
 * الحدّ الأدنى `recitationMin` يمنع أن يخرج تسميع بصفر نقطة بعد التقريب،
 * ولا يكسر التناسب إلا في السور الأصغر من ذلك الحدّ.
 */
export function recitationPoints(input: {
  rating: Rating;
  type: RecitationType;
  pageNumber: number;
  toPage?: number | null;
  surahNumber?: number | null;
}, rules: {
  recitation: Record<Rating, number>;
  recitationMin: number;
} = config.pointRules): number {
  const perPage = rules.recitation[input.rating];
  const total = Math.round(perPage * recitationPages(input));
  return Math.max(rules.recitationMin, total);
}

/* ==================== الحدود اليومية للنقاط اليدوية ==================== */

/**
 * أقصى ما يملكه غير المدير من نقاط يدوية للطالب الواحد في اليوم الواحد.
 * المدير خارج هذا القيد كلّياً (انظر assertDailyPointLimit).
 */
export const DAILY_MANUAL_LIMITS = { add: 25, deduct: 10 } as const;

/**
 * مجموع ما سجّله مستخدم لطالب اليوم من نقاط يدوية، الإضافة والخصم منفصلين.
 *
 * "اليوم" يُحسب بتاريخ قاعدة البيانات لا بتاريخ الخادم، وSQLite يخزّن
 * created_at بتوقيت UTC عبر datetime('now') فيُقارَن بـ date('now') وهو UTC
 * كذلك — فلا انزياح بين الطرفين.
 */
export async function dailyManualTotals(
  userId: number,
  studentId: number
): Promise<{ added: number; deducted: number }> {
  const student = await db().get<{ mosque_id: number }>(
    "SELECT mosque_id FROM students WHERE id = ?",
    [studentId]
  );
  if (!student) return { added: 0, deducted: 0 };
  const today =
    db().dialect === "postgres"
      ? "p.created_at::date = CURRENT_DATE"
      : "date(p.created_at) = date('now')";

  const row = await db().get<{ added: number | null; deducted: number | null }>(
    `SELECT COALESCE(SUM(CASE WHEN p.delta > 0 THEN p.delta ELSE 0 END), 0) AS added,
            COALESCE(SUM(CASE WHEN p.delta < 0 THEN -p.delta ELSE 0 END), 0) AS deducted
     FROM point_transactions p
     WHERE p.kind = 'manual' AND p.created_by = ? AND p.student_id = ?
       AND p.mosque_id = ? AND ${today}`,
    [userId, studentId, student.mosque_id]
  );

  return { added: Number(row?.added ?? 0), deducted: Number(row?.deducted ?? 0) };
}
