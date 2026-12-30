import type { MosqueSettings, PointKind, Recitation, Student } from "../lib/api/types";
import { JUZ_AMMA_SURAH_DATA } from "../lib/surahData";
import type { DemoData } from "./mockData";

export const defaultSettings: MosqueSettings = {
  attendancePresent: 10,
  recitationExcellent: 30,
  recitationGood: 25,
  recitationNeeds: 20,
  recitationMin: 1,
  fajrPerPrayer: 20,
  awqafPerJuz: 100,
  assignmentDone: 25,
  studentBoardEnabled: true,
  studentBoardPausedMessage: "جارٍ تحديث النتائج.",
  quickAddReasons: ["مشاركة متميزة في الدرس","مشاركة في الدرس الجماعي","مساعدة الزملاء / المعلم","حسن الأدب والالتزام","إتقان الحفظ والمراجعة","مبادرة إيجابية","حضور مبكر ومواظبة"],
  quickDeductReasons: ["مشاغبة أثناء الدرس","عدم الالتزام بالهدوء","تأخر متكرر","تقصير في الحفظ / المراجعة","عدم احترام التعليمات"],
};

export function recitationPages(record: Recitation): number {
  if (record.type === "half") return 0.5;
  if (record.type === "more") return Math.max(1, (record.toPage ?? record.pageNumber) - record.pageNumber + 1);
  if (record.type === "surah" && record.surahNumber) return JUZ_AMMA_SURAH_DATA[record.surahNumber]?.pages ?? 1;
  return 1;
}

export function recitationReward(record: Recitation, settings: MosqueSettings) {
  const perPage =
    record.rating === "excellent"
      ? settings.recitationExcellent
      : record.rating === "good"
        ? settings.recitationGood
        : settings.recitationNeeds;
  return Math.max(settings.recitationMin, Math.round(perPage * recitationPages(record)));
}

export function addPoints(
  data: DemoData,
  student: Student,
  kind: PointKind,
  referenceId: number | null,
  delta: number,
  reason: string | null,
  createdBy: string,
  createdAt = new Date().toISOString(),
) {
  if (!delta) return;
  const id = ++data.lastPointId;
  data.pointTransactions.unshift({ id, studentId: student.id, kind, referenceId, delta, reason, createdBy, createdAt });
  student.points += delta;
  return id;
}

// Undo the recorded amount even when the administrator has changed the reward since then.
export function revertPoints(data: DemoData, kind: PointKind, referenceId: number, studentId?: number) {
  data.pointTransactions = data.pointTransactions.filter((transaction) => {
    if (
      transaction.kind !== kind ||
      transaction.referenceId !== referenceId ||
      (studentId !== undefined && transaction.studentId !== studentId)
    )
      return true;
    const student = data.students.find((item) => item.id === transaction.studentId);
    if (student) student.points -= transaction.delta;
    return false;
  });
}
