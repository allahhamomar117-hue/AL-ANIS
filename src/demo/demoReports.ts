import type {
  DailyReport,
  DashboardStats,
  FajrLeaderboardRow,
  LeaderboardRow,
  Recitation,
  Student,
  StudentStats,
} from "../lib/api/types";
import { todayLocal } from "../lib/format/date";
import { compareAttendance, compareStudentNames } from "../lib/studentOrder";
import type { DemoData } from "./mockData";
import { recitationPages } from "./demoPoints";
import type { DemoQuery } from "./demoApi";

export function inRange(date: string, query: DemoQuery) {
  return (!query.from || date >= query.from) && (!query.to || date <= query.to);
}

export function isActive(student: Student) {
  return student.status === "active" && student.isActive === 1;
}

export function totalPages(records: Recitation[]) {
  const total = records.reduce((sum, record) => sum + recitationPages(record), 0);
  return Math.round(total * 100) / 100;
}

function attendanceStats(data: DemoData, studentId: number, query: DemoQuery) {
  const entries = data.attendanceSessions
    .filter((session) => inRange(session.date, query))
    .flatMap((session) => session.students.filter((entry) => entry.studentId === studentId));
  const attended = entries.filter((entry) => entry.status === "present" || entry.status === "late").length;
  return {
    sessions: entries.length,
    attended,
    rate: entries.length ? Math.round((attended / entries.length) * 100) : 0,
  };
}

export function studentStats(data: DemoData, studentId: number): StudentStats {
  const records = data.recitations.filter((r) => r.studentId === studentId);
  return {
    attendance: attendanceStats(data, studentId, {}),
    recitations: {
      total: records.length,
      excellent: records.filter((r) => r.rating === "excellent").length,
      lastDate: records[0]?.recitedAt ?? null,
    },
  };
}

function studentTotals(data: DemoData, query: DemoQuery) {
  return data.students.filter(isActive).map((student) => {
    const attendance = attendanceStats(data, student.id, query);
    const records = data.recitations.filter((r) => r.studentId === student.id && inRange(r.recitedAt, query));
    const points =
      query.from || query.to
        ? data.pointTransactions
            .filter((t) => t.studentId === student.id && inRange(todayLocal(new Date(t.createdAt)), query))
            .reduce((sum, t) => sum + t.delta, 0)
        : student.points;
    return {
      id: student.id,
      name: student.name,
      avatarUrl: student.avatarUrl,
      group: student.halaqa,
      points,
      attendance: attendance.rate,
      attendedDays: attendance.attended,
      totalDays: attendance.sessions,
      recitationPages: totalPages(records),
      recitationCount: records.length,
    };
  });
}

export function createDemoLeaderboard(data: DemoData, query: DemoQuery): LeaderboardRow[] {
  return studentTotals(data, query)
    .sort((a, b) => {
      if (query.type === "attendance") return compareAttendance(a, b);
      const delta = query.type === "recitation" ? b.recitationPages - a.recitationPages : b.points - a.points;
      return delta || compareStudentNames(a, b);
    })
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

export function createDemoFajrLeaderboard(data: DemoData, date: string): FajrLeaderboardRow[] {
  return studentTotals(data, {})
    .map(({ group, ...student }) => {
      const dates = new Set(
        data.fajrAttendance.filter((entry) => entry.studentId === student.id).map((entry) => entry.date),
      );
      const prayedToday = dates.has(date);
      const cursor = new Date(date + "T12:00:00");
      if (!prayedToday) cursor.setDate(cursor.getDate() - 1);
      let currentStreak = 0;
      while (dates.has(todayLocal(cursor))) {
        currentStreak++;
        cursor.setDate(cursor.getDate() - 1);
      }
      return {
        ...student,
        halaqa: group,
        totalFajr: dates.size,
        currentStreak,
        prayedToday,
        assignmentCount: data.assignments.filter((a) => a.students.some((s) => s.studentId === student.id)).length,
        awqaf_count: data.awqaf.filter((r) => r.studentId === student.id && r.status === "passed").length,
      };
    })
    .sort((a, b) => b.totalFajr - a.totalFajr || b.currentStreak - a.currentStreak || compareStudentNames(a, b))
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

export function dailyReport(data: DemoData, halaqaId: number, date: string): DailyReport {
  const halaqa = data.halaqat.find((h) => h.id === halaqaId);
  if (!halaqa) throw new Error("الحلقة غير موجودة");
  const session = data.attendanceSessions.find((s) => s.halaqaId === halaqaId && s.date === date);
  const assignment = data.assignments.find((a) => a.halaqaId === halaqaId && a.date === date);
  const transactions = data.pointTransactions.filter((t) => todayLocal(new Date(t.createdAt)) === date);
  const records = data.recitations.filter((r) => r.halaqaId === halaqaId && r.recitedAt === date);
  return {
    halaqa,
    date,
    recorded: Boolean(session),
    students: data.students
      .filter((s) => isActive(s) && s.halaqaId === halaqaId)
      .sort(compareStudentNames)
      .map(({ id, name }) => {
        const points = transactions.filter((t) => t.studentId === id);
        const participationEntries = points.filter((t) => t.kind === "manual");
        return {
          id,
          name,
          status: session?.students.find((s) => s.studentId === id)?.status ?? null,
          points: points.reduce((sum, t) => sum + t.delta, 0),
          participation: participationEntries.reduce((sum, t) => sum + t.delta, 0),
          participationEntries,
          recitations: records.filter((r) => r.studentId === id),
          assignment: assignment?.students.some((s) => s.studentId === id) ? assignment.title : null,
        };
      }),
  };
}

export function dashboard(data: DemoData, date: string): DashboardStats {
  const sessions = data.attendanceSessions.filter((s) => s.date === date);
  const entries = sessions.flatMap((s) => s.students);
  const presentToday = entries.filter((s) => s.status === "present" || s.status === "late").length;
  const names = new Map(data.students.map((s) => [s.id, s.name]));
  const recentActivity = data.pointTransactions
    .filter((t) => t.kind === "attendance" || t.kind === "recitation")
    .slice(0, 12)
    .map((t) => ({
      kind: t.kind,
      student: names.get(t.studentId) ?? "",
      at: t.createdAt,
      detail: t.kind === "attendance" ? "حضر الحلقة" : "أتمّ تسميعاً جديداً",
    }));
  return {
    date,
    halaqat: data.halaqat.length,
    students: data.students.filter(isActive).length,
    halaqatRecordedToday: sessions.length,
    attendanceRate: entries.length ? Math.round((presentToday / entries.length) * 100) : 0,
    presentToday,
    recitationPagesToday: totalPages(data.recitations.filter((r) => r.recitedAt === date)),
    recentActivity,
  };
}

export function examStats(records: DemoData["awqaf"]) {
  const periods = (length: number) =>
    [...new Set(records.map((r) => r.examMonth.slice(0, length)))].sort().map((bucket) => {
      const rows = records.filter((r) => r.examMonth.startsWith(bucket));
      return {
        bucket,
        total: rows.length,
        passed: rows.filter((r) => r.status === "passed").length,
        nominated: rows.filter((r) => r.status === "nominated").length,
        failed: rows.filter((r) => r.status === "failed").length,
      };
    });
  return {
    byMonth: periods(7).map(({ bucket, ...counts }) => ({ month: bucket, ...counts })),
    byYear: periods(4).map(({ bucket, ...counts }) => ({ year: bucket, ...counts })),
  };
}
