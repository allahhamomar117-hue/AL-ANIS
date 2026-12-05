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
}

interface MosqueSettingsRow extends Omit<MosqueSettings, "studentBoardEnabled"> {
  studentBoardEnabled: boolean | number;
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
            student_board_paused_message AS "studentBoardPausedMessage"
     FROM mosques WHERE id = ?`,
    [mosqueId],
  );

  if (!settings) throw new Error("الجامع غير موجود");
  return { ...settings, studentBoardEnabled: Boolean(settings.studentBoardEnabled) };
}