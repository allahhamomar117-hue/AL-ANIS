import { compareStudentNames, compareStudents } from "../lib/studentOrder";
import { todayLocal } from "../lib/format/date";
import { JUZ_AMMA_SURAH_DATA } from "../lib/surahData";
import { ApiError } from "../lib/api/client";
import type {
  AttendanceEntry,
  AttendanceSession,
  AttendanceStatus,
  AwqafRecord,
  Halaqa,
  Recitation,
  StaffUser,
  Student,
} from "../lib/api/types";
import type { Tribe, TribeFlagRule, TribeLog } from "../types/tribes";
import { getDemoData, getDemoUser, isDemoMode, updateDemoData } from "./demoStore";
import { addPoints, recitationReward, revertPoints } from "./demoPoints";
import {
  createDemoFajrLeaderboard,
  createDemoLeaderboard,
  dailyReport,
  dashboard,
  examStats,
  inRange,
  isActive,
  studentStats,
  totalPages,
} from "./demoReports";
import type { DemoData } from "./mockData";

export type DemoHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type DemoQuery = Record<string, string | number | boolean | undefined | null>;

function paginate<T>(rows: T[], query: DemoQuery) {
  const offset = Math.max(0, numberOf(query.offset));
  const limit = Math.max(1, Math.min(500, numberOf(query.limit, 50)));
  return { data: rows.slice(offset, offset + limit), meta: { total: rows.length, limit, offset } };
}

function scopedData(data: DemoData, query: DemoQuery, teacherId?: number): DemoData {
  const halaqat = data.halaqat.filter(
    (h) =>
      (!teacherId || h.teacherId === teacherId) &&
      (!query.halaqaId || h.id === query.halaqaId) &&
      (!query.department || h.department === query.department),
  );
  const ids = new Set(halaqat.map((h) => h.id));
  const students = data.students.filter((s) => s.isActive && s.halaqaId && ids.has(s.halaqaId));
  const studentIds = new Set(students.map((s) => s.id));
  return {
    ...data,
    halaqat,
    students,
    attendanceSessions: data.attendanceSessions.filter((s) => ids.has(s.halaqaId)),
    assignments: data.assignments.filter((a) => ids.has(a.halaqaId)),
    recitations: data.recitations.filter((r) => studentIds.has(r.studentId)),
    pointTransactions: data.pointTransactions.filter((t) => studentIds.has(t.studentId)),
    awqaf: data.awqaf.filter((r) => studentIds.has(r.studentId)),
  };
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function stringOf(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function numberOf(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function queryString(query: DemoQuery, key: string, fallback = ""): string {
  const value = query[key];
  return value === undefined || value === null ? fallback : String(value);
}

function findStudent(data: { students: Student[] }, id: number): Student | undefined {
  return data.students.find((student) => student.id === id);
}

function nextId(ids: (number | string)[]): number {
  return Math.max(0, ...ids.filter((id) => typeof id === "number")) + 1;
}

function syncAttendancePoints(data: DemoData, session: AttendanceSession, actor: string, studentId?: number) {
  revertPoints(data, "attendance", session.id, studentId);
  for (const entry of session.students) {
    if (studentId && entry.studentId !== studentId) continue;
    if (entry.status !== "present" && entry.status !== "late") continue;
    const student = findStudent(data, entry.studentId);
    if (student)
      addPoints(
        data,
        student,
        "attendance",
        session.id,
        data.mosqueSettings.attendancePresent,
        `حضور ${session.date}`,
        actor,
      );
  }
}

function attendanceEntry(
  data: { students: Student[] },
  studentId: number,
  status: AttendanceStatus,
): AttendanceEntry | null {
  const student = findStudent(data, studentId);
  return student
    ? {
        id: student.id,
        studentId: student.id,
        name: student.name,
        code: student.code,
        avatarUrl: student.avatarUrl,
        status,
      }
    : null;
}

function demoChartSeries(data: DemoData, period: string) {
  const bucketCount = period === "daily" ? 14 : 6;
  const points = Array.from({ length: bucketCount }, (_, index) => {
    const date = new Date();
    if (period === "daily") date.setDate(date.getDate() - (bucketCount - index - 1));
    else date.setMonth(date.getMonth() - (bucketCount - index - 1), 1);
    const bucket = period === "daily" ? todayLocal(date) : todayLocal(date).slice(0, 7);
    const recitations = data.recitations.filter((item) => item.recitedAt.startsWith(bucket));
    const sessions = data.attendanceSessions.filter((item) => item.date.startsWith(bucket));
    const attended = sessions.reduce(
      (total, session) =>
        total + session.students.filter((entry) => entry.status === "present" || entry.status === "late").length,
      0,
    );
    const registered = sessions.reduce((total, session) => total + session.students.length, 0);
    return {
      bucket,
      pages: totalPages(recitations),
      count: recitations.length,
      attended,
      absent: sessions.reduce(
        (total, session) => total + session.students.filter((entry) => entry.status === "absent").length,
        0,
      ),
      excused: sessions.reduce(
        (total, session) => total + session.students.filter((entry) => entry.status === "excused").length,
        0,
      ),
      total: registered,
      rate: registered ? Math.round((attended / registered) * 100) : 0,
    };
  });
  return {
    recitation: points.map(({ bucket, pages, count }) => ({ bucket, pages, count })),
    attendance: points
      .filter((point) => point.total)
      .map(({ bucket, attended, absent, excused, total, rate }) => ({
        bucket,
        attended,
        absent,
        excused,
        total,
        rate,
      })),
  };
}

export async function handleDemoApiRequest(
  method: DemoHttpMethod,
  path: string,
  body: unknown,
  query: DemoQuery = {},
): Promise<unknown> {
  const cleanPath = path.split("?")[0].replace(/\/+$/, "") || "/";
  const bodyRecord = recordOf(body);
  const user = getDemoUser();

  if (!user) throw new Error("Demo mode is not active.");
  const teacherId = user.role === "TEACHER" ? user.id : undefined;
  const canEditFajr = user.role === "ADMIN" || user.role === "TEACHER";
  const db = getDemoData();
  const today = todayLocal();
  const date = queryString(query, "date", today);

  if (cleanPath === "/auth/me" && method === "GET") return { user };
  if ((cleanPath === "/auth/login" || cleanPath === "/auth/verify-otp") && method === "POST") {
    return { token: "local-demo-session", user };
  }
  if (cleanPath.startsWith("/auth/") && method === "POST")
    return { message: "تم تنفيذ العملية في وضع التجربة", expires_in_minutes: 5 };

  if (cleanPath === "/mosques/1/settings") {
    if (method === "GET") return { data: db.mosqueSettings };
    if (method === "PATCH")
      return updateDemoData((data) => {
        Object.assign(data.mosqueSettings, bodyRecord);
        return { data: data.mosqueSettings };
      });
  }
  if (cleanPath === "/mosques/1" && method === "PATCH") {
    return updateDemoData((data) => {
      Object.assign(data.mosque, bodyRecord);
      return { data: data.mosque };
    });
  }
  if (cleanPath === "/mosques" && method === "GET") {
    return { data: [{ ...db.mosque, studentCount: db.students.length, userCount: db.staff.length }] };
  }
  const publicMosqueMatch = cleanPath.match(/^\/mosques\/public\/([^/]+)$/);
  const slug = publicMosqueMatch ? decodeURIComponent(publicMosqueMatch[1]) : query.slug;
  if (slug !== undefined && slug !== db.mosque.slug) throw new ApiError(404, "الجامع غير موجود أو غير مفعّل");
  if (publicMosqueMatch && method === "GET") return { mosque: db.mosque };

  const isFajrStudent = (student: Student) =>
    isActive(student) && (student.mosqueId ?? 1) === user.mosqueId && db.halaqat.some((h) => h.id === student.halaqaId);
  if (cleanPath === "/fajr" && method === "GET") {
    const halaqaId = numberOf(query.halaqaId);
    const orders = new Map(db.halaqat.map((h) => [h.id, h.sortOrder]));
    const data = db.students
      .filter(isFajrStudent)
      .filter((student) => !halaqaId || student.halaqaId === halaqaId)
      .map((student) => ({
        id: student.id,
        name: student.name,
        code: student.code,
        avatarUrl: student.avatarUrl,
        halaqaId: student.halaqaId ?? 0,
        halaqa: student.halaqa,
        halaqaSortOrder: orders.get(student.halaqaId ?? 0) ?? 0,
        canEdit: canEditFajr,
        prayed: db.fajrAttendance.some((entry) => entry.studentId === student.id && entry.date === date),
      }));
    return { data, meta: { date, total: data.length, prayedCount: data.filter((student) => student.prayed).length } };
  }
  if (cleanPath === "/fajr/toggle" && method === "POST") {
    // Mirror rpc_set_fajr: set the requested state once, including for another teacher's group.
    if (!canEditFajr) throw new ApiError(403, "هذه العملية متاحة للمدير والأستاذ فقط");
    const studentId = numberOf(bodyRecord.studentId);
    const { prayed, date } = bodyRecord;
    if (typeof prayed !== "boolean" || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new ApiError(400, "حدّد تاريخ الصلاة وحالة الحضور");
    }
    const student = findStudent(db, studentId);
    if (!student || !isFajrStudent(student)) throw new ApiError(404, "الطالب غير متاح في هذا الجامع");
    const existing = db.fajrAttendance.find((entry) => entry.studentId === studentId && entry.date === date);
    if (prayed !== Boolean(existing))
      updateDemoData((data) => {
        if (existing) {
          revertPoints(data, "fajr", existing.id, studentId);
          data.fajrAttendance = data.fajrAttendance.filter((entry) => entry.id !== existing.id);
        } else {
          const id = nextId(data.fajrAttendance.map((entry) => entry.id));
          data.fajrAttendance.push({ id, studentId, date, recordedBy: user.id });
          addPoints(
            data,
            findStudent(data, studentId)!,
            "fajr",
            id,
            data.mosqueSettings.fajrPerPrayer,
            `حضور صلاة الفجر ${date}`,
            user.name,
          );
        }
      });
    return { data: { studentId, date, prayed } };
  }
  if (cleanPath === "/fajr/leaderboard" && method === "GET") {
    if (!db.mosqueSettings.studentBoardEnabled) {
      return { paused: true, message: db.mosqueSettings.studentBoardPausedMessage };
    }
    const leaderboard = createDemoFajrLeaderboard({ ...db, students: db.students.filter(isFajrStudent) }, date);
    return {
      paused: false,
      mosque: db.mosque,
      data: leaderboard,
      meta: {
        date,
        totalFajr: leaderboard.reduce((total, student) => total + student.totalFajr, 0),
        fajrTodayCount: leaderboard.filter((student) => student.prayedToday).length,
        totalStudentsCount: leaderboard.length,
      },
    };
  }

  if (cleanPath === "/halaqat" && method === "GET") {
    const groups = db.halaqat.filter(
      (h) =>
        (!teacherId || h.teacherId === teacherId) &&
        (!query.mine || h.teacherId === user.id) &&
        (query.active === undefined || Boolean(h.isActive) === query.active),
    );
    return {
      data: groups.map((h) => ({
        ...h,
        students: db.students.filter((s) => isActive(s) && s.halaqaId === h.id).length,
      })),
    };
  }
  const halaqaStudentsMatch = cleanPath.match(/^\/halaqat\/(\d+)\/students$/);
  if (halaqaStudentsMatch && method === "GET") {
    const id = Number(halaqaStudentsMatch[1]);
    const students = db.students.filter((s) => s.halaqaId === id && isActive(s)).sort(compareStudentNames);
    return {
      data: students.map(({ id, code, name, points, avatarUrl }) => {
        const last = db.recitations.find((r) => r.studentId === id);
        return {
          id,
          code,
          name,
          points,
          avatarUrl,
          lastRecitation: last?.recitedAt ?? null,
          lastPage: last?.pageNumber ?? null,
        };
      }),
    };
  }
  if (cleanPath === "/halaqat/order" && method === "PATCH") {
    const ids = Array.isArray(bodyRecord.ids) ? bodyRecord.ids : [];
    return updateDemoData((data) => {
      for (const h of data.halaqat) if (ids.includes(h.id)) h.sortOrder = ids.indexOf(h.id) + 1;
      data.halaqat.sort((a, b) => a.sortOrder - b.sortOrder);
      return { data: { ordered: ids.length } };
    });
  }
  const halaqaMatch = cleanPath.match(/^\/halaqat\/(\d+)$/);
  if (halaqaMatch || (cleanPath === "/halaqat" && method === "POST")) {
    const id = halaqaMatch ? Number(halaqaMatch[1]) : nextId(db.halaqat.map((h) => h.id));
    if (method === "GET") return { data: db.halaqat.find((h) => h.id === id) };
    return updateDemoData((data) => {
      const existing = data.halaqat.find((h) => h.id === id);
      if (method === "DELETE") {
        const target = data.halaqat.find((h) => h.id === query.reassignTo);
        if (existing) existing.isActive = 0;
        if (target)
          for (const s of data.students.filter((s) => s.halaqaId === id)) {
            s.halaqaId = target.id;
            s.halaqa = target.name;
          }
        return;
      }
      const group: Halaqa = existing ?? {
        id,
        name: "",
        teacherId: null,
        teacher: "",
        stage: null,
        department: null,
        scheduleTime: null,
        location: null,
        isActive: 1,
        sortOrder: id,
        students: 0,
      };
      const fields = bodyRecord as Partial<Pick<Halaqa, "name" | "department" | "stage" | "location">>;
      if (fields.name) group.name = fields.name;
      if (fields.department !== undefined) group.department = fields.department;
      if (fields.stage !== undefined) group.stage = fields.stage;
      if (fields.location !== undefined) group.location = fields.location;
      if ("schedule_time" in bodyRecord) group.scheduleTime = stringOf(bodyRecord.schedule_time) || null;
      if ("teacher_id" in bodyRecord) group.teacherId = numberOf(bodyRecord.teacher_id) || null;
      if ("is_active" in bodyRecord) group.isActive = Number(bodyRecord.is_active);
      group.teacher = data.staff.find((s) => s.id === group.teacherId)?.name ?? "";
      if (!existing) data.halaqat.push(group);
      for (const student of data.students) if (student.halaqaId === id) student.halaqa = group.name;
      return { data: group };
    });
  }

  if (cleanPath === "/students" && method === "GET") {
    const search = queryString(query, "search").trim().toLocaleLowerCase();
    const halaqaId = numberOf(query.halaqaId);
    const status = queryString(query, "status", "active");
    const orders = new Map(db.halaqat.map((h) => [h.id, h.sortOrder]));
    const rosterStudent = (student: Student) => ({
      ...student,
      halaqaId: student.halaqaId ?? Number.MAX_SAFE_INTEGER,
      halaqaSortOrder: orders.get(student.halaqaId ?? -1) ?? Infinity,
    });
    const filtered = db.students
      .filter(
        (student) =>
          student.isActive &&
          (!teacherId || user.halaqat.some((h) => h.id === student.halaqaId)) &&
          (!search ||
            student.name.toLocaleLowerCase().includes(search) ||
            student.code.toLocaleLowerCase().includes(search)) &&
          (!halaqaId || student.halaqaId === halaqaId) &&
          (status === "all" || student.status === status),
      )
      .sort((a, b) => compareStudents(rosterStudent(a), rosterStudent(b)));
    return paginate(filtered, query);
  }
  if (cleanPath === "/students" && method === "POST") {
    return updateDemoData((data) => {
      const id = nextId(data.students.map((student) => student.id));
      const halaqaId = numberOf(bodyRecord.halaqa_id) || null;
      const halaqa = data.halaqat.find((item) => item.id === halaqaId);
      const created: Student = {
        id,
        mosqueId: user.mosqueId,
        code: stringOf(bodyRecord.code, `AN-${String(id).padStart(3, "0")}`),
        name: stringOf(bodyRecord.name, "طالب جديد"),
        halaqaId,
        halaqa: halaqa?.name ?? "بدون حلقة",
        birthYear: typeof bodyRecord.birth_year === "number" ? bodyRecord.birth_year : null,
        studentPhone: stringOf(bodyRecord.student_phone) || null,
        parentPhone: stringOf(bodyRecord.parent_phone) || null,
        avatarUrl: null,
        points: 0,
        status: "active",
        isActive: 1,
        createdAt: new Date().toISOString(),
      };
      data.students.unshift(created);
      return { data: created };
    });
  }
  const studentPointsMatch = cleanPath.match(/^\/students\/(\d+)\/points$/);
  if (studentPointsMatch) {
    const id = Number(studentPointsMatch[1]);
    const student = findStudent(db, id);
    if (method === "GET") {
      const rows = db.pointTransactions.filter((transaction) => transaction.studentId === id);
      return { data: paginate(rows, query).data, meta: { balance: student?.points ?? 0 } };
    }
    if (method === "POST" && student) {
      const amount = numberOf(bodyRecord.amount);
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new ApiError(400, "أدخل عدداً صحيحاً موجباً");
      const delta = bodyRecord.operation === "deduct" ? -amount : amount;
      return updateDemoData((data) => {
        const target = findStudent(data, id)!;
        const transactionId = addPoints(
          data,
          target,
          "manual",
          null,
          delta,
          stringOf(bodyRecord.reason) || null,
          user.name,
        );
        return { data: { id: transactionId, delta, balance: target.points } };
      });
    }
  }
  const studentAvatarMatch = cleanPath.match(/^\/students\/(\d+)\/avatar$/);
  const studentStatusMatch = cleanPath.match(/^\/students\/(\d+)\/status$/);
  const studentTransferMatch = cleanPath.match(/^\/students\/(\d+)\/transfer$/);
  const studentBulkMatch = cleanPath === "/students/bulk-transfer";
  const studentMatch = cleanPath.match(/^\/students\/(\d+)$/);
  if (studentAvatarMatch || studentStatusMatch || studentTransferMatch || studentMatch) {
    const match = studentAvatarMatch ?? studentStatusMatch ?? studentTransferMatch ?? studentMatch;
    const id = Number(match?.[1]);
    const current = findStudent(db, id);
    if (method === "GET" && studentMatch) {
      if (!current) throw new ApiError(404, "الطالب غير موجود");
      const passed_awqaf_count = db.awqaf.filter((r) => r.studentId === id && r.status === "passed").length;
      return { data: { ...current, passed_awqaf_count }, stats: studentStats(db, id) };
    }
    if (method === "DELETE") {
      if (studentAvatarMatch) {
        return updateDemoData((data) => {
          const target = findStudent(data, id);
          if (target) target.avatarUrl = null;
          return { data: target };
        });
      }
      updateDemoData((data) => {
        const student = findStudent(data, id);
        if (student) student.isActive = 0;
        if (!query.hard) return;
        data.students = data.students.filter((s) => s.id !== id);
        data.fajrAttendance = data.fajrAttendance.filter((r) => r.studentId !== id);
        data.pointTransactions = data.pointTransactions.filter((r) => r.studentId !== id);
        data.recitations = data.recitations.filter((r) => r.studentId !== id);
        data.awqaf = data.awqaf.filter((r) => r.studentId !== id);
        data.tribeStudents = data.tribeStudents.filter((r) => r.student_id !== id);
        for (const sheet of [...data.attendanceSessions, ...data.assignments]) {
          sheet.students = sheet.students.filter((s) => s.studentId !== id);
        }
      });
      return undefined;
    }
    if ((method === "PATCH" || method === "POST") && current) {
      return updateDemoData((data) => {
        const target = findStudent(data, id);
        if (!target) return;
        if (studentStatusMatch && typeof bodyRecord.status === "string")
          target.status = bodyRecord.status as Student["status"];
        else if (studentTransferMatch) target.halaqaId = numberOf(bodyRecord.halaqa_id) || null;
        else if (studentAvatarMatch) target.avatarUrl = stringOf(bodyRecord.data) || null;
        else {
          if (typeof bodyRecord.name === "string") target.name = bodyRecord.name;
          if (typeof bodyRecord.halaqa_id === "number" || bodyRecord.halaqa_id === null)
            target.halaqaId = bodyRecord.halaqa_id;
          if (typeof bodyRecord.is_active === "boolean") target.isActive = bodyRecord.is_active ? 1 : 0;
          if (typeof bodyRecord.birth_year === "number" || bodyRecord.birth_year === null)
            target.birthYear = bodyRecord.birth_year;
          if (typeof bodyRecord.student_phone === "string" || bodyRecord.student_phone === null)
            target.studentPhone = bodyRecord.student_phone;
          if (typeof bodyRecord.parent_phone === "string" || bodyRecord.parent_phone === null)
            target.parentPhone = bodyRecord.parent_phone;
        }
        const halaqa = data.halaqat.find((item) => item.id === target.halaqaId);
        target.halaqa = halaqa?.name ?? "بدون حلقة";
        return { data: target };
      });
    }
  }
  if (studentBulkMatch && method === "POST") {
    const moved: Student[] = [];
    updateDemoData((data) => {
      const ids = Array.isArray(bodyRecord.studentIds)
        ? bodyRecord.studentIds.filter((value): value is number => typeof value === "number")
        : [];
      const halaqaId = numberOf(bodyRecord.newHalaqaId);
      const halaqa = data.halaqat.find((item) => item.id === halaqaId);
      data.students.forEach((student) => {
        if (!ids.includes(student.id)) return;
        student.halaqaId = halaqaId;
        student.halaqa = halaqa?.name ?? "بدون حلقة";
        moved.push(student);
      });
    });
    return { data: moved, meta: { moved: moved.length, halaqaId: numberOf(bodyRecord.newHalaqaId) } };
  }

  const attendanceSheetMatch = cleanPath.match(/^\/attendance\/halaqat\/(\d+)$/);
  if (attendanceSheetMatch && method === "GET") {
    const halaqaId = Number(attendanceSheetMatch[1]);
    const session = db.attendanceSessions.find((item) => item.halaqaId === halaqaId && item.date === date);
    const halaqa = db.halaqat.find((item) => item.id === halaqaId);
    const students = db.students
      .filter((student) => student.halaqaId === halaqaId && isActive(student))
      .sort(compareStudentNames);
    return {
      data: {
        halaqa: { id: halaqaId, name: halaqa?.name ?? "حلقة", teacher: halaqa?.teacher ?? "الأستاذ" },
        date,
        sessionId: session?.id ?? null,
        teacherStatus: session?.teacherStatus ?? "present",
        notes: session?.notes ?? null,
        recorded: Boolean(session),
        students: students.map((student) => ({
          id: student.id,
          code: student.code,
          name: student.name,
          avatarUrl: student.avatarUrl,
          status:
            session?.students.find((entry) => entry.studentId === student.id)?.status ??
            (session ? "present" : "absent"),
        })),
      },
    };
  }
  if (cleanPath === "/attendance" && method === "POST") {
    return updateDemoData((data) => {
      const halaqaId = numberOf(bodyRecord.halaqaId);
      const date = stringOf(bodyRecord.date, today);
      const halaqa = data.halaqat.find((item) => item.id === halaqaId);
      const studentsRaw = Array.isArray(bodyRecord.students) ? bodyRecord.students : [];
      const students = studentsRaw.flatMap((entry) => {
        const item = recordOf(entry);
        const status = item.status as AttendanceStatus;
        const mapped = attendanceEntry(data, numberOf(item.id), status);
        return mapped ? [mapped] : [];
      });
      const prior = data.attendanceSessions.find((session) => session.halaqaId === halaqaId && session.date === date);
      const id = prior?.id ?? nextId(data.attendanceSessions.map((session) => session.id));
      const saved: AttendanceSession = {
        id,
        halaqaId,
        halaqa: halaqa?.name ?? "حلقة",
        date,
        teacherStatus: bodyRecord.teacherStatus === "absent" ? "absent" : "present",
        notes: stringOf(bodyRecord.notes) || null,
        students,
      };
      if (!students.length) throw new ApiError(400, "اختر طلاب الحلقة");
      data.attendanceSessions = [saved, ...data.attendanceSessions.filter((session) => session.id !== id)];
      syncAttendancePoints(data, saved, user.name);
      return { data: saved };
    });
  }
  if (cleanPath === "/attendance/sessions" && method === "GET") {
    const sessions = scopedData(db, query, teacherId).attendanceSessions.filter((s) => inRange(s.date, query));
    return paginate(
      sessions.sort((a, b) => b.date.localeCompare(a.date)),
      query,
    );
  }
  const attendanceStudentMatch = cleanPath.match(/^\/attendance\/sessions\/(\d+)\/students\/(\d+)$/);
  const attendanceSessionMatch = cleanPath.match(/^\/attendance\/sessions\/(\d+)$/);
  if (attendanceStudentMatch) {
    const sessionId = Number(attendanceStudentMatch[1]);
    const studentId = Number(attendanceStudentMatch[2]);
    return updateDemoData((data) => {
      const session = data.attendanceSessions.find((item) => item.id === sessionId);
      if (!session) throw new ApiError(404, "سجل الحضور غير موجود");
      const previous = session.students.find((entry) => entry.studentId === studentId);
      const wasPresent = previous?.status === "present" || previous?.status === "late";
      if (method === "DELETE") {
        session.students = session.students.filter((entry) => entry.studentId !== studentId);
        revertPoints(data, "attendance", sessionId, studentId);
        return;
      }
      const status = bodyRecord.status as AttendanceStatus;
      const entry = attendanceEntry(data, studentId, status);
      if (!entry) throw new ApiError(404, "الطالب غير موجود");
      if (previous) previous.status = status;
      else session.students.push(entry);
      if (wasPresent !== (status === "present" || status === "late"))
        syncAttendancePoints(data, session, user.name, studentId);
      return { data: session.students };
    });
  }
  if (attendanceSessionMatch) {
    const id = Number(attendanceSessionMatch[1]);
    const session = db.attendanceSessions.find((item) => item.id === id);
    if (method === "GET") return { data: session ?? null };
    if (method === "DELETE") {
      updateDemoData((data) => {
        revertPoints(data, "attendance", id);
        data.attendanceSessions = data.attendanceSessions.filter((item) => item.id !== id);
      });
      return undefined;
    }
  }

  const assignmentSheetMatch = cleanPath.match(/^\/assignments\/halaqat\/(\d+)$/);
  if (assignmentSheetMatch && method === "GET") {
    const halaqaId = Number(assignmentSheetMatch[1]);
    const halaqa = db.halaqat.find((item) => item.id === halaqaId);
    if (halaqa?.department !== "INTENSIVE") throw new ApiError(403, "المقررات للحلقات المكثفة فقط");
    const assignment = db.assignments.find((item) => item.halaqaId === halaqaId && item.date === date);
    return {
      data: {
        halaqa: { id: halaqaId, name: halaqa?.name ?? "حلقة", teacher: halaqa?.teacher ?? "الأستاذ" },
        date,
        assignmentId: assignment?.id ?? null,
        title: assignment?.title ?? "",
        recorded: Boolean(assignment),
        pointsPerCompletion: db.mosqueSettings.assignmentDone,
        students: db.students
          .filter((student) => student.halaqaId === halaqaId && isActive(student))
          .sort(compareStudentNames)
          .map((student) => ({
            id: student.id,
            code: student.code,
            name: student.name,
            avatarUrl: student.avatarUrl,
            completedId: assignment?.students.find((entry) => entry.studentId === student.id)?.id ?? null,
          })),
      },
    };
  }
  if (cleanPath === "/assignments" && method === "GET") {
    const records = scopedData(db, query, teacherId).assignments.filter((a) => inRange(a.date, query));
    return paginate(
      records.sort((a, b) => b.date.localeCompare(a.date)),
      query,
    );
  }
  if (cleanPath === "/assignments" && method === "POST") {
    return updateDemoData((data) => {
      const halaqaId = numberOf(bodyRecord.halaqaId);
      const group = data.halaqat.find((h) => h.id === halaqaId);
      if (group?.department !== "INTENSIVE") throw new ApiError(403, "المقررات للحلقات المكثفة فقط");
      const ids = new Set(Array.isArray(bodyRecord.students) ? bodyRecord.students : []);
      const date = stringOf(bodyRecord.date, today);
      const title = stringOf(bodyRecord.title);
      const previous = data.assignments.find((a) => a.halaqaId === halaqaId && a.date === date);
      let completionId = nextId(data.assignments.flatMap((a) => a.students.map((s) => s.id)));
      for (const entry of previous?.students ?? []) {
        if (!ids.has(entry.studentId)) revertPoints(data, "assignment", entry.id);
      }
      const students = data.students
        .filter((s) => s.halaqaId === halaqaId && ids.has(s.id))
        .map((student) => {
          const existing = previous?.students.find((s) => s.studentId === student.id);
          if (existing) return existing;
          const id = completionId++;
          addPoints(
            data,
            student,
            "assignment",
            id,
            data.mosqueSettings.assignmentDone,
            `إنجاز مقرر «${title}»`,
            user.name,
          );
          return { id, studentId: student.id, name: student.name, code: student.code, avatarUrl: student.avatarUrl };
        });
      const id = previous?.id ?? nextId(data.assignments.map((a) => a.id));
      const saved = { id, halaqaId, halaqa: group.name, title, date, students };
      data.assignments = [saved, ...data.assignments.filter((a) => a.id !== id)];
      return { data: saved };
    });
  }
  const assignmentMatch = cleanPath.match(/^\/assignments\/(\d+)$/);
  if (assignmentMatch) {
    const id = Number(assignmentMatch[1]);
    const assignment = db.assignments.find((item) => item.id === id);
    if (method === "GET") return { data: assignment };
    if (method === "DELETE")
      return updateDemoData((data) => {
        for (const entry of assignment?.students ?? []) revertPoints(data, "assignment", entry.id);
        data.assignments = data.assignments.filter((a) => a.id !== id);
      });
  }

  if (cleanPath.startsWith("/reports/") && method === "GET") {
    const data = scopedData(db, query, teacherId);
    if (cleanPath === "/reports/leaderboard") {
      const rows = createDemoLeaderboard(data, query);
      return {
        data: rows.slice(0, Math.max(1, numberOf(query.limit, rows.length))),
        meta: { type: query.type ?? "points", from: query.from ?? null, to: query.to ?? null },
      };
    }
    if (cleanPath === "/reports/dashboard") return { data: dashboard(data, date) };
    const group = cleanPath.match(/^\/reports\/halaqat\/(\d+)(\/daily)?$/);
    if (group) {
      const id = Number(group[1]);
      const report = dailyReport(data, id, group[2] ? date : queryString(query, "to", today));
      if (group[2]) return { data: report };
      const sessions = data.attendanceSessions.filter((s) => s.halaqaId === id && inRange(s.date, query));
      return { data: { ...report, sessions } };
    }
    const profile = cleanPath.match(/^\/reports\/students\/(\d+)$/);
    if (profile) {
      const id = Number(profile[1]);
      return {
        data: {
          ...findStudent(data, id),
          stats: studentStats(data, id),
          recitations: data.recitations.filter((r) => r.studentId === id && inRange(r.recitedAt, query)),
          points: data.pointTransactions.filter((t) => t.studentId === id),
        },
      };
    }
  }

  if (cleanPath === "/recitations" && method === "GET") {
    const records = scopedData(db, query, teacherId).recitations.filter(
      (r) =>
        (!query.studentId || r.studentId === query.studentId) &&
        (!query.rating || r.rating === query.rating) &&
        inRange(r.recitedAt, query),
    );
    return paginate(records, query);
  }
  const recitationMatch = cleanPath.match(/^\/recitations\/(\d+)$/);
  if (recitationMatch || (cleanPath === "/recitations" && method === "POST")) {
    const id = recitationMatch ? Number(recitationMatch[1]) : nextId(db.recitations.map((r) => r.id));
    const current = db.recitations.find((r) => r.id === id);
    if (method === "GET") return { data: current };
    return updateDemoData((data) => {
      if (current) {
        revertPoints(data, "recitation", id);
        data.recitations = data.recitations.filter((r) => r.id !== id);
      }
      if (method === "DELETE") return;
      const studentId = current?.studentId ?? numberOf(bodyRecord.studentId);
      const student = findStudent(data, studentId);
      if (!student) throw new ApiError(404, "الطالب غير موجود");
      const fields = { ...current, ...bodyRecord };
      const type = fields.type as Recitation["type"];
      const surahNumber = type === "surah" ? numberOf(fields.surahNumber) : null;
      const surah = surahNumber === null ? null : JUZ_AMMA_SURAH_DATA[surahNumber];
      if (type === "surah" && !surah) throw new ApiError(400, "رقم السورة غير صالح");
      const pageNumber = surah?.startPage ?? numberOf(fields.pageNumber, 1);
      const toPage =
        surah && surah.endPage > pageNumber ? surah.endPage : type === "more" ? numberOf(fields.toPage) : null;
      if (toPage !== null && toPage < pageNumber) throw new ApiError(400, "صفحة النهاية يجب أن تكون بعد صفحة البداية");
      const duplicate = data.recitations.some(
        (r) =>
          r.studentId === studentId &&
          (surahNumber && r.surahNumber
            ? surahNumber === r.surahNumber
            : r.pageNumber <= (toPage ?? pageNumber) && (r.toPage ?? r.pageNumber) >= pageNumber),
      );
      if (duplicate) throw new ApiError(400, "هذه الصفحة / السورة مسمّعة مسبقاً لهذا الطالب");
      const record: Recitation = {
        id,
        studentId,
        studentName: student.name,
        studentAvatarUrl: student.avatarUrl,
        halaqaId: student.halaqaId,
        halaqa: student.halaqa,
        type,
        pageNumber,
        toPage,
        surahNumber,
        verse: surah ? null : numberOf(fields.verse) || null,
        pageCompleted: Number(type !== "half" || Boolean(fields.pageCompleted)),
        rating: fields.rating as Recitation["rating"],
        notes: stringOf(fields.notes) || null,
        recitedAt: stringOf(fields.recitedAt, today),
        recordedBy: current?.recordedBy ?? user.name,
        createdAt: current?.createdAt ?? new Date().toISOString(),
      };
      data.recitations.push(record);
      data.recitations.sort((a, b) => b.recitedAt.localeCompare(a.recitedAt) || b.id - a.id);
      addPoints(data, student, "recitation", id, recitationReward(record, data.mosqueSettings), "تسميع", user.name);
      return { data: record };
    });
  }

  if (cleanPath === "/users" && method === "GET") {
    const staff = db.staff.filter(
      (s) => (!query.role || s.role === query.role) && (query.includeInactive || s.isActive),
    );
    return {
      data: staff.map((member) => {
        const assigned = db.halaqat.filter((h) => h.isActive && h.teacherId === member.id);
        return {
          ...member,
          halaqatCount: assigned.length,
          halaqatNames: assigned.map((h) => h.name).join("، ") || null,
        };
      }),
    };
  }
  const userMatch = cleanPath.match(/^\/users\/(\d+)(?:\/(password|halaqat|permanent))?$/);
  if (userMatch || (cleanPath === "/users" && method === "POST")) {
    const id = userMatch ? Number(userMatch[1]) : nextId(db.staff.map((s) => s.id));
    const suffix = userMatch?.[2];
    const assigned = (data: DemoData) =>
      data.halaqat
        .filter((h) => h.teacherId === id && h.isActive)
        .map(({ id, name, department }) => ({ id, name, department, isPrimary: 1 }));
    if (method === "GET" && suffix === "halaqat") return { data: assigned(db) };
    if (suffix === "password") return { data: db.staff.find((s) => s.id === id) };
    return updateDemoData((data) => {
      const current = data.staff.find((s) => s.id === id);
      const member: StaffUser = current ?? {
        id,
        name: "",
        role: "TEACHER",
        adminScope: "MOSQUE",
        departments: [],
        isActive: 1,
        createdAt: new Date().toISOString(),
        hasPassword: 1,
        halaqatCount: 0,
        halaqatNames: null,
      };
      if (!current) data.staff.push(member);
      // Only copy public profile fields. Never persist a password typed into the demo.
      if (typeof bodyRecord.name === "string") member.name = bodyRecord.name;
      if (bodyRecord.role) member.role = bodyRecord.role as StaffUser["role"];
      if (bodyRecord.adminScope) member.adminScope = bodyRecord.adminScope as StaffUser["adminScope"];
      const departments = bodyRecord.departments ?? bodyRecord.sectionIds;
      if (Array.isArray(departments)) member.departments = departments;
      if ("is_active" in bodyRecord) member.isActive = Number(bodyRecord.is_active);
      if (method === "DELETE") member.isActive = 0;
      const ids = bodyRecord.halaqaIds ?? bodyRecord.teachingCircleIds;
      for (const h of data.halaqat) {
        if (Array.isArray(ids) && ids.includes(h.id)) h.teacherId = id;
        if (h.teacherId !== id) continue;
        if (!member.isActive || (Array.isArray(ids) && !ids.includes(h.id))) h.teacherId = null;
        h.teacher = h.teacherId ? member.name : "";
      }
      if (suffix === "permanent") data.staff = data.staff.filter((s) => s.id !== id);
      return { data: suffix === "halaqat" ? assigned(data) : member };
    });
  }

  if (cleanPath === "/statistics/dashboard" && method === "GET") {
    const data = scopedData(db, query, teacherId);
    const period = queryString(query, "period", "monthly");
    const series = demoChartSeries(data, period);
    return {
      data: {
        totals: {
          recitationPages: totalPages(data.recitations),
          recitationCount: data.recitations.length,
          attendanceDays: new Set(data.attendanceSessions.map((session) => session.date)).size,
          attendanceSessions: data.attendanceSessions.length,
          awqafPassed: data.awqaf.filter((r) => r.status === "passed").length,
          awqafTotal: data.awqaf.length,
          students: data.students.filter(isActive).length,
          halaqat: data.halaqat.length,
        },
        recitationSeries: { period, points: series.recitation },
        attendanceSeries: { period, points: series.attendance },
        awqafStats: examStats(data.awqaf),
      },
    };
  }
  if (cleanPath === "/awqaf" && method === "GET") {
    const months = [...new Set(db.awqaf.map((r) => r.examMonth))].sort().reverse();
    const rows = db.awqaf.filter(
      (r) =>
        (!query.month || query.month === r.examMonth) &&
        (!query.status || query.status === r.status) &&
        (!query.halaqaId || query.halaqaId === r.halaqaId),
    );
    return { data: rows, meta: { months, pointsPerJuz: db.mosqueSettings.awqafPerJuz } };
  }
  const examMatch = cleanPath.match(/^\/awqaf\/(\d+)$/);
  if (examMatch || (cleanPath === "/awqaf" && method === "POST")) {
    const id = examMatch ? Number(examMatch[1]) : nextId(db.awqaf.map((r) => r.id));
    const current = db.awqaf.find((r) => r.id === id);
    if (method === "GET") return { data: current };
    return updateDemoData((data) => {
      const studentId = current?.studentId ?? numberOf(bodyRecord.studentId);
      const student = findStudent(data, studentId);
      if (!student) throw new ApiError(404, "الطالب غير موجود");
      data.awqaf = data.awqaf.filter((r) => r.id !== id);
      const status = (bodyRecord.status ?? current?.status ?? "nominated") as AwqafRecord["status"];
      const juzList: number[] = Array.isArray(bodyRecord.juzList) ? bodyRecord.juzList : (current?.juzList ?? []);
      const changed = status !== current?.status || juzList.length !== current?.juzCount;
      if (changed || method === "DELETE") revertPoints(data, "awqaf", id);
      if (method === "DELETE") return;
      if (!juzList.length) throw new ApiError(400, "اختر جزءاً على الأقل");
      const pointsPerJuz = data.mosqueSettings.awqafPerJuz;
      const now = new Date().toISOString();
      const exam: AwqafRecord = {
        id,
        studentId,
        studentName: student.name,
        studentCode: student.code,
        studentAvatarUrl: student.avatarUrl,
        halaqaId: student.halaqaId,
        halaqa: student.halaqa,
        status,
        juzList,
        juz: Math.min(...juzList),
        examMonth: stringOf(bodyRecord.examMonth, current?.examMonth),
        juzCount: juzList.length,
        pointsPerJuz,
        points: status === "passed" ? juzList.length * pointsPerJuz : 0,
        mosqueId: user.mosqueId,
        createdBy: current?.createdBy ?? user.name,
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
      };
      data.awqaf.unshift(exam);
      if (changed) addPoints(data, student, "awqaf", id, exam.points, "نجاح في سبر الأوقاف", user.name);
      return { data: exam };
    });
  }

  throw new ApiError(404, "هذا المسار غير متاح في وضع التجربة");
}

// One local save for the whole roster, even when several students share a tribe.
export function awardDemoFlags(studentIds: number[], rule: TribeFlagRule, multiplier: number, reason: string) {
  const flags = getDemoData().tribeFlagSettings[rule] * multiplier;
  if (!flags) return;
  updateDemoData((data) => {
    let id = nextId(data.tribeLogs.map((log) => log.id));
    for (const studentId of new Set(studentIds)) {
      const student = findStudent(data, studentId);
      const assignment = data.tribeStudents.find((row) => row.student_id === studentId);
      const tribe = data.tribes.find((row) => row.id === assignment?.tribe_id);
      if (!student || !tribe) continue;
      tribe.score += flags;
      data.tribeLogs.unshift({
        id: id++,
        tribe_id: tribe.id,
        student_id: studentId,
        student_name: student.name,
        flags_added: flags,
        reason,
        created_at: new Date().toISOString(),
      });
    }
  });
}

function supabaseMatch(row: Record<string, unknown>, key: string, filter: string): boolean {
  const separator = filter.indexOf(".");
  if (separator < 0) return true;
  const operator = filter.slice(0, separator);
  const expected = filter.slice(separator + 1);
  if (operator !== "eq") return true;
  return String(row[key] ?? "") === expected;
}

export async function handleDemoTableRequest<T>(
  table: string,
  method: DemoHttpMethod,
  params: Record<string, string>,
  body?: unknown,
): Promise<T> {
  if (!isDemoMode()) throw new Error("Demo mode is not active.");
  const bodyRecord = recordOf(body);
  let result: unknown = [];

  const execute = (data: DemoData) => {
    switch (table) {
      case "tribes":
        result = tableMutation(data.tribes, method, params, bodyRecord, (row) => (data.tribes = row as Tribe[]));
        break;
      case "badges":
        result = tableMutation(
          data.badges,
          method,
          params,
          bodyRecord,
          (row) => (data.badges = row as typeof data.badges),
        );
        break;
      case "tribe_badges":
        result = tableMutation(
          data.tribeBadges,
          method,
          params,
          bodyRecord,
          (row) => (data.tribeBadges = row as typeof data.tribeBadges),
        );
        break;
      case "tribe_flag_settings":
        if (method === "GET") result = [data.tribeFlagSettings];
        if (method === "PATCH") {
          data.tribeFlagSettings = { ...data.tribeFlagSettings, ...bodyRecord };
          result = [data.tribeFlagSettings];
        }
        break;
      case "tribe_students":
        if (method === "POST") {
          const studentId = numberOf(bodyRecord.student_id);
          const tribeId = numberOf(bodyRecord.tribe_id);
          const existing = data.tribeStudents.find((item) => item.student_id === studentId);
          if (existing) {
            existing.tribe_id = tribeId;
            result = [existing];
          } else {
            const created = {
              id: nextId(data.tribeStudents.map((item) => item.id)),
              student_id: studentId,
              tribe_id: tribeId,
              assigned_at: new Date().toISOString(),
            };
            data.tribeStudents.push(created);
            result = [created];
          }
        } else if (method === "DELETE") {
          data.tribeStudents = data.tribeStudents.filter(
            (row) =>
              !params.student_id ||
              !supabaseMatch(row as unknown as Record<string, unknown>, "student_id", params.student_id),
          );
          result = undefined;
        } else result = filterTable(data.tribeStudents, params);
        break;
      case "tribe_logs":
        if (method === "POST") {
          const created: TribeLog = {
            id: nextId(data.tribeLogs.map((item) => item.id)),
            tribe_id: numberOf(bodyRecord.tribe_id),
            student_id: numberOf(bodyRecord.student_id) || null,
            student_name: stringOf(bodyRecord.student_name),
            flags_added: numberOf(bodyRecord.flags_added),
            reason: stringOf(bodyRecord.reason),
            created_at: stringOf(bodyRecord.created_at, new Date().toISOString()),
          };
          data.tribeLogs.unshift(created);
          result = [created];
        } else result = filterTable(data.tribeLogs, params);
        break;
      default:
        result = [];
    }
  };
  if (method === "GET") execute(getDemoData());
  else updateDemoData(execute);
  return result as T;
}

function filterTable<T extends { id: number | string }>(rows: T[], params: Record<string, string>): T[] {
  return rows.filter((row) =>
    Object.entries(params).every(
      ([key, filter]) =>
        key === "select" ||
        key === "order" ||
        key === "limit" ||
        supabaseMatch(row as Record<string, unknown>, key, filter),
    ),
  );
}

function tableMutation<T extends { id: number | string }>(
  rows: T[],
  method: DemoHttpMethod,
  params: Record<string, string>,
  body: Record<string, unknown>,
  setRows: (rows: T[]) => void,
): unknown {
  const selected = filterTable(rows, params);
  if (method === "GET") return selected;
  if (method === "POST") {
    const created = { ...body, id: nextId(rows.map((row) => row.id)) } as T;
    setRows([...rows, created]);
    return [created];
  }
  if (method === "PATCH") {
    const updated = rows.map((row) => (selected.some((item) => item.id === row.id) ? { ...row, ...body } : row));
    setRows(updated);
    return updated.filter((row) => selected.some((item) => item.id === row.id));
  }
  if (method === "DELETE") {
    setRows(rows.filter((row) => !selected.some((item) => item.id === row.id)));
    return undefined;
  }
  return selected;
}
