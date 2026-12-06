import { db } from "../db/index.js";

export interface MosqueSettings {
  attendancePresent: number;
  recitationExcellent: number;
  recitationGood: number;
  recitationNeeds: number;
  recitationMin: number;
  fajrPerPrayer: number;
  awqafPerJuz: number;
  assignmentDone: number;
  studentBoardEnabled: boolean;
  studentBoardPausedMessage: string;
  quickAddReasons: string[];
  quickDeductReasons: string[];
}

interface MosqueSettingsRow extends Omit<
  MosqueSettings,
  "studentBoardEnabled" | "quickAddReasons" | "quickDeductReasons"
> {
  studentBoardEnabled: boolean | number;
  quickAddReasons: string | null;
  quickDeductReasons: string | null;
}

const DEFAULT_QUICK_ADD_REASONS = [
  "مكافأة بالدرس",
  "مكافأة بالدرس الجماعي",
  "حسن الخلق",
  "حضور مبكر",
];

const DEFAULT_QUICK_DEDUCT_REASONS = [
  "خروج من الدرس",
  "مشاغبة",
  "كثرة الكلام",
  "إساءة إلى أستاذ",
  "إساءة إلى مشرف",
];

function parseReasons(value: string | null, fallback: string[]): string[] {
  if (!value?.trim()) return [...fallback];
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      Array.isArray(parsed) &&
      parsed.every((reason): reason is string => typeof reason === "string" && reason.trim() !== "")
    ) {
      return parsed;
    }
  } catch {
    return [...fallback];
  }
  return [...fallback];
}

export async function getMosqueSettings(mosqueId: number): Promise<MosqueSettings> {
  const settings = await db().get<MosqueSettingsRow>(
    `SELECT points_attendance AS "attendancePresent",
            points_recitation_excellent AS "recitationExcellent",
            points_recitation_good AS "recitationGood",
            points_recitation_needs AS "recitationNeeds",
            points_recitation_min AS "recitationMin",
            points_fajr_prayer AS "fajrPerPrayer",
            points_awqaf_juz AS "awqafPerJuz",
            points_assignment AS "assignmentDone",
            student_board_enabled AS "studentBoardEnabled",
            student_board_paused_message AS "studentBoardPausedMessage",
            quick_add_reasons AS "quickAddReasons",
            quick_deduct_reasons AS "quickDeductReasons"
     FROM mosques WHERE id = ?`,
    [mosqueId],
  );

  if (!settings) throw new Error("الجامع غير موجود");
  return {
    ...settings,
    studentBoardEnabled: Boolean(settings.studentBoardEnabled),
    quickAddReasons: parseReasons(settings.quickAddReasons, DEFAULT_QUICK_ADD_REASONS),
    quickDeductReasons: parseReasons(settings.quickDeductReasons, DEFAULT_QUICK_DEDUCT_REASONS),
  };
}