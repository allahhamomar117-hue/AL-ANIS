import type { FajrLeaderboardRow } from "../../lib/api";
import { compareAttendance } from "../../lib/studentOrder";

export type BoardTab = "points" | "fajr" | "recitation" | "attendance";
export type FajrSort = "prayers" | "streak";
export type Student = FajrLeaderboardRow;

export function rankStudents(rows: Student[], tab: BoardTab, sort: FajrSort) {
  return [...rows]
    .sort((a, b) => {
      switch (tab) {
        case "fajr":
          return sort === "prayers"
            ? b.totalFajr - a.totalFajr || b.currentStreak - a.currentStreak
            : b.currentStreak - a.currentStreak || b.totalFajr - a.totalFajr;
        case "recitation":
          return b.recitationPages - a.recitationPages || b.awqaf_count - a.awqaf_count;
        case "attendance":
          return compareAttendance(a, b);
        case "points":
          return b.points - a.points;
      }
    })
    .map((student, index) => ({ ...student, rank: index + 1 }));
}

export function searchKey(text: string) {
  return text
    .trim()
    .toLowerCase()
    .replace(/\u0640|[\u064b-\u065f]|\u0670/g, "")
    .replace(/[أآإٱ]/g, "ا")
    .replace(/ى/g, "ي");
}

export const formatNumber = new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format;
