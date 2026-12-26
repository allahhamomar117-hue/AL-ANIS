import type {
  AttendanceSession,
  AssignmentRecord,
  AuthUser,
  AwqafRecord,
  Halaqa,
  MosqueSettings,
  PointTransaction,
  Recitation,
  StaffUser,
  Student,
} from "../lib/api/types";
import { todayLocal } from "../lib/format/date";
import { JUZ_AMMA_SURAH_DATA } from "../lib/surahData";
import type { Badge, Tribe, TribeBadge, TribeFlagSettings, TribeLog, TribeStudent } from "../types/tribes";
import { addPoints, defaultSettings, recitationReward } from "./demoPoints";

export type DemoRole = Extract<AuthUser["role"], "ADMIN" | "TEACHER" | "SUPERVISOR">;

export interface DemoData {
  mosque: AuthUser["mosque"];
  mosqueSettings: MosqueSettings;
  students: Student[];
  halaqat: Halaqa[];
  attendanceSessions: AttendanceSession[];
  lastPointId: number;
  pointTransactions: (PointTransaction & { studentId: number })[];
  assignments: AssignmentRecord[];
  recitations: Recitation[];
  awqaf: AwqafRecord[];
  staff: StaffUser[];
  tribes: Tribe[];
  badges: Badge[];
  tribeBadges: TribeBadge[];
  tribeFlagSettings: TribeFlagSettings;
  tribeStudents: TribeStudent[];
  tribeLogs: TribeLog[];
  fajrAttendance: { id: number; studentId: number; date: string; recordedBy: number }[];
}

const groups: Halaqa[] = [
  {
    id: 1,
    name: "حلقة النور",
    teacherId: 3,
    teacher: "أحمد الرفاعي",
    stage: "primary",
    department: "PRIMARY",
    scheduleTime: "08:00",
    location: "المصلى الرئيسي",
    isActive: 1,
    sortOrder: 1,
    students: 6,
  },
  {
    id: 2,
    name: "حلقة الإتقان",
    teacherId: 4,
    teacher: "يوسف الحمصي",
    stage: "middle_high",
    department: "MIDDLE_HIGH",
    scheduleTime: "09:30",
    location: "قاعة البيان",
    isActive: 1,
    sortOrder: 2,
    students: 6,
  },
  {
    id: 3,
    name: "حلقة الهمة",
    teacherId: 3,
    teacher: "أحمد الرفاعي",
    stage: "intensive",
    department: "INTENSIVE",
    scheduleTime: "10:00",
    location: "قاعة التحفيظ",
    isActive: 1,
    sortOrder: 3,
    students: 6,
  },
  {
    id: 4,
    name: "حلقة الفرقان",
    teacherId: 5,
    teacher: "خالد المصري",
    stage: "primary",
    department: "PRIMARY",
    scheduleTime: "08:30",
    location: "المكتبة",
    isActive: 1,
    sortOrder: 4,
    students: 6,
  },
];

// Each group has its own starting pages and pace. Fajr participation is independent of recitation.
const roster: [name: string, startPage: number, pace: number, fajrDays: number, prayedToday: boolean][] = [
  ["آدم حسان العلي", 542, 4, 19, true],
  ["سليم مراد", 562, 3, 12, false],
  ["إياس فادي الخطيب", 520, 5, 26, true],
  ["عبد الله ماهر", 581, 3, 15, true],
  ["مصعب الزين", 552, 2, 9, false],
  ["يحيى عدنان شهاب", 532, 4, 17, true],

  ["حمزة أسامة درويش", 82, 6, 22, true],
  ["أنس البكري", 142, 5, 17, false],
  ["معاذ ناصر العبد", 202, 8, 27, true],
  ["زيد هشام نجم", 42, 4, 14, true],
  ["بلال نوري", 102, 5, 20, false],
  ["رامي عادل الحسن", 302, 6, 18, true],

  ["عمر سامر الكيلاني", 222, 10, 25, true],
  ["عبد الرحمن شريف", 362, 7, 21, true],
  ["سعد ياسر حمود", 262, 6, 14, false],
  ["يوسف عمار الحلبي", 322, 8, 23, true],
  ["حذيفة طارق", 422, 5, 16, false],
  ["سفيان وليد منصور", 162, 6, 19, true],

  ["براء أمجد سلامة", 522, 5, 28, true],
  ["محمد قصي الدروبي", 562, 3, 11, false],
  ["كريم حازم", 502, 4, 16, true],
  ["يزن أيمن الصالح", 572, 3, 13, false],
  ["إبراهيم علاء الدين", 542, 5, 24, true],
  ["مالك رائد عثمان", 552, 4, 18, true],
];

const staffNames = ["محمود السعدي", "عادل العطار", groups[0].teacher, groups[1].teacher, groups[3].teacher];
const assignments = [
  "مراجعة سورة الملك",
  "تثبيت أول عشر آيات من سورة الكهف",
  "مراجعة سورة القلم",
  "حفظ خواتيم سورة البقرة",
];

export function createInitialDemoData(now = new Date()): DemoData {
  function daysAgo(days: number) {
    const date = new Date(now);
    date.setDate(date.getDate() - days);
    return todayLocal(date);
  }
  function timestamp(date: string, hour: number, minute = 0) {
    const time = new Date(date + "T00:00:00");
    time.setHours(hour, minute);
    return new Date(Math.min(time.getTime(), now.getTime())).toISOString();
  }

  const halaqat = structuredClone(groups);
  const staff: StaffUser[] = staffNames.map((name, index) => {
    const assigned = halaqat.filter((h) => h.teacherId === index + 1);
    return {
      id: index + 1,
      name,
      role: index === 0 ? "ADMIN" : index === 1 ? "SUPERVISOR" : "TEACHER",
      adminScope: "MOSQUE",
      departments: [],
      isActive: 1,
      hasPassword: 1,
      createdAt: timestamp(daysAgo(90 - index), 9),
      halaqatCount: assigned.length,
      halaqatNames: assigned.map((h) => h.name).join("، ") || null,
    };
  });
  const students: Student[] = roster.map(([name], index) => {
    const group = halaqat[Math.floor(index / 6)];
    const age = (group.department === "PRIMARY" ? 9 : 13) + (index % 4);
    return {
      id: index + 1,
      code: `AN-${String(index + 1).padStart(3, "0")}`,
      name,
      mosqueId: 1,
      halaqaId: group.id,
      halaqa: group.name,
      birthDate: todayLocal(new Date(now.getFullYear() - age, (index * 5) % 12, 2 + ((index * 7) % 26))),
      studentPhone: null,
      parentPhone: `090000${1200 + index}`,
      avatarUrl: null,
      points: 0,
      status: "active",
      isActive: 1,
      createdAt: timestamp(daysAgo(42 - (index % 10)), 8),
    };
  });

  const data: DemoData = {
    mosque: { id: 1, name: "جامع الأنيس", slug: "al-anis", logoUrl: null, isActive: true },
    mosqueSettings: structuredClone(defaultSettings),
    students,
    halaqat,
    staff,
    attendanceSessions: [],
    lastPointId: 0,
    pointTransactions: [],
    assignments: [],
    recitations: [],
    awqaf: [],
    fajrAttendance: [],
    tribes: [
      { id: 1, name: "قبيلة النور", score: 126, theme_color: "#22c55e", bg_image_url: null },
      { id: 2, name: "قبيلة الهمة", score: 108, theme_color: "#38bdf8", bg_image_url: null },
      { id: 3, name: "قبيلة الإحسان", score: 94, theme_color: "#f59e0b", bg_image_url: null },
      { id: 4, name: "قبيلة الفلاح", score: 81, theme_color: "#f472b6", bg_image_url: null },
    ],
    badges: [
      { id: 1, title: "راية الإتقان", required_flags: 25, icon_url: null, description: "إنجاز جماعي متميز" },
      { id: 2, title: "راية المواظبة", required_flags: 40, icon_url: null, description: "الالتزام بالحضور" },
      { id: 3, title: "راية التلاوة", required_flags: 60, icon_url: null, description: "تقدم في الحفظ" },
      { id: 4, title: "راية السباق", required_flags: 80, icon_url: null, description: "روح المبادرة" },
    ],
    tribeBadges: [1, 2].map((id) => ({ id, tribe_id: id, badge_id: id, earned_at: timestamp(daysAgo(id), 10) })),
    tribeFlagSettings: {
      id: 1,
      student_attendance: 1,
      excellent_page: 3,
      good_page: 2,
      medium_page: 1,
      assignment_completion: 2,
      awqaf_certificate: 10,
    },
    tribeStudents: students.map(({ id }) => ({
      id,
      tribe_id: ((id - 1) % 4) + 1,
      student_id: id,
      assigned_at: timestamp(daysAgo(30), 8),
    })),
    tribeLogs: students.slice(0, 8).map(({ id, name }) => ({
      id,
      tribe_id: ((id - 1) % 4) + 1,
      student_id: id,
      student_name: name,
      flags_added: id,
      reason: "إنجاز في الحفظ والتلاوة",
      created_at: timestamp(daysAgo(id), 10),
    })),
  };

  const pages = roster.map(([, page]) => page);
  const surahsByPage = new Map([80, 81, 82].map((number) => [JUZ_AMMA_SURAH_DATA[number].startPage, number]));
  let completionId = 0;
  for (let day = 27; day >= 0; day--) {
    const date = daysAgo(day);
    for (const group of halaqat) {
      const members = students.filter((student) => student.halaqaId === group.id);
      const hour = Number(group.scheduleTime!.slice(0, 2));
      const session: AttendanceSession = {
        id: data.attendanceSessions.length + 1,
        halaqaId: group.id,
        halaqa: group.name,
        date,
        teacherStatus: "present",
        notes: day % 7 === 6 ? "مراجعة أسبوعية" : null,
        students: [],
      };
      const assignment: AssignmentRecord = {
        id: data.assignments.length + 1,
        halaqaId: group.id,
        halaqa: group.name,
        title: assignments[day / 5],
        date,
        students: [],
      };
      for (const student of members) {
        const { id, name, code, avatarUrl } = student;
        const [, , pace, fajrDays, prayedToday] = roster[id - 1];
        // A permutation of the preceding 27 days gives each student exactly the intended total.
        if (day === 0 ? prayedToday : (day * 7 + id * 5) % 27 < fajrDays - Number(prayedToday)) {
          const entry = { id: data.fajrAttendance.length + 1, studentId: id, date, recordedBy: group.teacherId! };
          data.fajrAttendance.push(entry);
          addPoints(
            data,
            student,
            "fajr",
            entry.id,
            defaultSettings.fajrPerPrayer,
            `حضور صلاة الفجر ${date}`,
            group.teacher,
            timestamp(date, 5, id),
          );
        }
        if (day >= 21) continue;

        const roll = (day * 9 + id * 7) % 23;
        const status =
          roll < 5 - Math.floor(pace / 2) ? (roll === 1 ? "excused" : "absent") : roll === 6 ? "late" : "present";
        session.students.push({ id: session.id * 100 + id, studentId: id, name, code, avatarUrl, status });
        if (status === "absent" || status === "excused") continue;
        addPoints(
          data,
          student,
          "attendance",
          session.id,
          defaultSettings.attendancePresent,
          `حضور ${date}`,
          group.teacher,
          timestamp(date, hour, id),
        );

        if (group.department === "INTENSIVE" && day % 5 === 0 && (id + day) % 7 !== 0) {
          assignment.students.push({ id: ++completionId, studentId: id, name, code, avatarUrl });
          addPoints(
            data,
            student,
            "assignment",
            completionId,
            defaultSettings.assignmentDone,
            `إنجاز مقرر «${assignment.title}»`,
            group.teacher,
            timestamp(date, hour, 50),
          );
        }
        if ((day * 3 + id) % 10 >= pace + 1) continue;
        const pageNumber = pages[id - 1];
        const length = pace >= 6 && roll < pace + 2 ? (pace === 10 ? 3 : 2) : 1;
        const surahNumber = surahsByPage.get(pageNumber) ?? null;
        const half = !surahNumber && pace < 5 && roll % 3 === 0;
        const recitation: Recitation = {
          id: data.recitations.length + 1,
          studentId: id,
          studentName: name,
          studentAvatarUrl: avatarUrl,
          halaqaId: group.id,
          halaqa: group.name,
          type: surahNumber ? "surah" : length > 1 ? "more" : half ? "half" : "full",
          pageNumber,
          toPage: length > 1 ? pageNumber + length - 1 : null,
          verse: half ? 3 + ((day + id) % 16) : null,
          pageCompleted: half && day === 0 ? 0 : 1,
          surahNumber,
          rating: roll < pace + 5 ? "excellent" : roll === 20 ? "needs" : "good",
          notes: roll === 20 ? "مراجعة أحكام المدود" : null,
          recitedAt: date,
          recordedBy: group.teacher,
          createdAt: timestamp(date, hour, 25 + id),
        };
        pages[id - 1] += length;
        data.recitations.push(recitation);
        addPoints(
          data,
          student,
          "recitation",
          recitation.id,
          recitationReward(recitation, defaultSettings),
          "تسميع",
          group.teacher,
          recitation.createdAt,
        );
      }
      if (day < 21) data.attendanceSessions.push(session);
      if (assignment.students.length) data.assignments.push(assignment);
    }
  }

  const exams: [number, number, AwqafRecord["status"], number[]][] = [
    [3, 19, "passed", [30]],
    [7, 19, "passed", [29]],
    [9, 19, "passed", [28, 29]],
    [13, 19, "passed", [11, 12]],
    [15, 19, "failed", [14]],
    [19, 19, "passed", [30]],
    [16, 5, "passed", [17]],
    [14, 0, "nominated", [19]],
    [23, 0, "nominated", [30]],
  ];
  for (const [studentId, day, status, juzList] of exams) {
    const student = students[studentId - 1];
    const createdAt = timestamp(daysAgo(day), 9);
    const pointsPerJuz = defaultSettings.awqafPerJuz;
    const record: AwqafRecord = {
      id: data.awqaf.length + 1,
      studentId,
      studentName: student.name,
      studentCode: student.code,
      studentAvatarUrl: student.avatarUrl,
      halaqaId: student.halaqaId,
      halaqa: student.halaqa,
      examMonth: daysAgo(day).slice(0, 7),
      status,
      juz: juzList[0],
      juzList,
      juzCount: juzList.length,
      pointsPerJuz,
      points: status === "passed" ? pointsPerJuz * juzList.length : 0,
      createdBy: staff[0].name,
      createdAt,
      updatedAt: createdAt,
      mosqueId: 1,
    };
    data.awqaf.unshift(record);
    addPoints(data, student, "awqaf", record.id, record.points, "نجاح في سبر الأوقاف", record.createdBy, createdAt);
  }
  const participation: [number, number, number, string][] = [
    [14, 0, 10, "حسن الخلق"],
    [21, 1, 10, "حضور مبكر"],
    [13, 2, 25, "إتقان مراجعة الجزء"],
    [8, 3, 15, "مساعدة زملائه في المراجعة"],
    [23, 4, 20, "تميز في أحكام التجويد"],
  ];
  for (const [studentId, day, amount, reason] of participation) {
    addPoints(
      data,
      students[studentId - 1],
      "manual",
      null,
      amount,
      reason,
      staff[0].name,
      timestamp(daysAgo(day), 11),
    );
  }
  data.attendanceSessions.reverse();
  data.assignments.reverse();
  data.recitations.reverse();
  data.pointTransactions.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  return data;
}

export function toDemoUser(role: DemoRole, data: DemoData): AuthUser {
  const staff = data.staff.find((user) => user.role === role && user.isActive);
  const halaqat =
    role === "TEACHER"
      ? data.halaqat.filter((h) => h.isActive && h.teacherId === staff?.id).map(({ id, name }) => ({ id, name }))
      : [];
  return {
    id: staff?.id ?? 1,
    name: staff?.name ?? "زائر تجريبي",
    phone_number: null,
    country_code: "963",
    role,
    adminScope: staff?.adminScope ?? "MOSQUE",
    mosqueId: data.mosque.id,
    mosque: data.mosque,
    departments: staff?.departments ?? [],
    halaqa_id: halaqat[0]?.id ?? null,
    halaqa_name: halaqat[0]?.name ?? null,
    halaqat,
  };
}
