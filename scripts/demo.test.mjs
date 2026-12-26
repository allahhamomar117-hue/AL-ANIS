// Exercise the same API adapters used by the browser with no production credentials.
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { createServer } from "vite";

const vite = await createServer({
  configFile: false,
  envFile: false,
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const storage = new Map();
const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  },
});
after(async () => {
  if (original) Object.defineProperty(globalThis, "localStorage", original);
  else delete globalThis.localStorage;
  await vite.close();
});

const store = await vite.ssrLoadModule("/src/demo/demoStore.ts");
const { todayLocal } = await vite.ssrLoadModule("/src/lib/format/date.ts");
const { rankStudents } = await vite.ssrLoadModule("/src/pages/Fajr/boardRanking.ts");
const {
  attendanceApi,
  assignmentsApi,
  awqafApi,
  fajrApi,
  halaqatApi,
  mosquesApi,
  recitationsApi,
  reportsApi,
  statisticsApi,
  studentsApi,
} = await vite.ssrLoadModule("/src/lib/api/index.ts");
const balance = async (id) => (await studentsApi.get(id)).data.points;
const board = async () => (await fajrApi.leaderboard(undefined, { slug: "al-anis" })).data;
beforeEach((ctx) => {
  const network = ctx.mock.method(globalThis, "fetch", () => assert.fail("Unexpected network request"));
  ctx.after(() => assert.equal(network.mock.callCount(), 0));
  store.exitDemoMode();
  store.activateDemoMode();
});

test("student board, reports and transaction history describe the same active course", async () => {
  const today = todayLocal();
  const { data: students, meta } = await fajrApi.leaderboard(today, { slug: "al-anis" });
  const { data: ranking } = await reportsApi.leaderboard();
  const points = rankStudents(students, "points", "prayers");
  assert.equal(students.length, 24);
  assert.equal(new Set(students.map((s) => s.name)).size, 24);
  assert.deepEqual(
    (await halaqatApi.list()).data.map((h) => h.students),
    [6, 6, 6, 6],
  );
  assert.deepEqual(
    points.map((s) => s.points),
    ranking.map((s) => s.points),
  );
  assert.ok(points[0].points - points[1].points >= 100 && points[1].points > points[2].points);
  assert.ok(new Set(points.slice(3).map((s) => s.points)).size < points.length - 3);
  assert.equal(meta.fajrTodayCount, 16);
  assert.equal(students.filter((s) => s.prayedToday).length, meta.fajrTodayCount);
  assert.equal((await fajrApi.attendance(today)).meta.prayedCount, meta.fajrTodayCount);
  assert.equal(students[0].totalFajr, 28);
  assert.equal(students[0].currentStreak, 28);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  assert.equal((await fajrApi.leaderboard(todayLocal(yesterday))).data[0].currentStreak, 27);
  for (const row of students) {
    const profile = await studentsApi.get(row.id);
    assert.equal(row.totalDays, 21);
    assert.equal(row.attendance, profile.stats.attendance.rate);
    assert.equal(row.recitationCount, profile.stats.recitations.total);
    assert.equal(row.awqaf_count, profile.data.passed_awqaf_count);
    assert.equal(row.recitationPages, ranking.find((s) => s.id === row.id).recitationPages);
    assert.ok(!("rankTitle" in row));
    const { data: transactions } = await studentsApi.points(row.id, { limit: 500 });
    assert.equal(
      row.points,
      transactions.reduce((total, t) => total + t.delta, 0),
    );
  }
  const totals = (await statisticsApi.dashboard()).data.totals;
  assert.equal(
    totals.recitationPages,
    students.reduce((n, s) => n + s.recitationPages, 0),
  );
  assert.equal(totals.awqafTotal, (await awqafApi.list()).data.length);
  await mosquesApi.updateSettings(1, { studentBoardEnabled: false, studentBoardPausedMessage: "استراحة" });
  assert.deepEqual(await fajrApi.leaderboard(), { paused: true, message: "استراحة" });
  await assert.rejects(fajrApi.leaderboard(today, { slug: "unknown" }), { status: 404 });
});

test("Fajr sets state once, including other teachers' students, and reverses the original award", async () => {
  const date = todayLocal();
  store.setDemoRole("TEACHER");
  const roster = (await studentsApi.list()).data;
  const outsider = (await fajrApi.attendance(date)).data.find((s) => !s.prayed && !roster.some((r) => r.id === s.id));
  assert.ok(outsider.canEdit);
  const id = outsider.id;
  const initial = await balance(id);
  await Promise.all([fajrApi.toggle(id, date, true), fajrApi.toggle(id, date, true)]);
  assert.equal(await balance(id), initial + 20);
  assert.ok((await board()).find((s) => s.id === id).prayedToday);
  store.setDemoRole("ADMIN");
  await mosquesApi.updateSettings(1, { fajrPerPrayer: 0 });
  await fajrApi.toggle(id, date, false);
  await fajrApi.toggle(id, date, false);
  assert.equal(await balance(id), initial);
  await fajrApi.toggle(id, date, true);
  assert.equal(await balance(id), initial);
  store.setDemoRole("SUPERVISOR");
  assert.ok((await fajrApi.attendance(date)).data.every((s) => !s.canEdit));
  await assert.rejects(fajrApi.toggle(id, date, false), { status: 403 });
  store.setDemoRole("ADMIN");
  await studentsApi.setStatus(id, "archived");
  await assert.rejects(fajrApi.toggle(id, date, false), { status: 404 });
  assert.ok(!(await board()).some((s) => s.id === id));
});

test("attendance, quick points, daily reports and reset share local state", async () => {
  const date = todayLocal();
  const { data: sheet } = await attendanceApi.sheet(1, date);
  const student = sheet.students.find((s) => s.status === "present");
  const initial = await balance(student.id);
  student.status = "absent";
  const body = { halaqaId: 1, date, students: sheet.students };
  await attendanceApi.save(body);
  await attendanceApi.save(body);
  assert.equal(await balance(student.id), initial - 10);
  await attendanceApi.setStatus(sheet.sessionId, student.id, "late");
  assert.equal(await balance(student.id), initial);
  await studentsApi.addPoints(student.id, 15, "مشاركة");
  await studentsApi.deductPoints(student.id, 5);
  assert.equal((await board()).find((s) => s.id === student.id).points, initial + 10);
  const report = (await reportsApi.dailyHalaqa(1, date)).data.students.find((s) => s.id === student.id);
  assert.equal(report.status, "late");
  assert.equal(report.participation, 10);
  const saved = JSON.parse(storage.get("anis.demo"));
  assert.equal(saved.data.students.find((s) => s.id === student.id).points, initial + 10);
  store.resetDemoData();
  assert.equal(await balance(student.id), initial);
  store.exitDemoMode();
  assert.ok(!storage.has("anis.demo"));
});

test("recitation, assignments and exams update student records, page weights and balances", async () => {
  const studentId = 13;
  const initial = await balance(studentId);
  const pages = async () => (await board()).find((s) => s.id === studentId).recitationPages;
  const before = await pages();
  const { data: recitation } = await recitationsApi.create({
    studentId,
    type: "surah",
    surahNumber: 78,
    rating: "excellent",
  });
  assert.equal(await pages(), before + 1.5);
  assert.equal(await balance(studentId), initial + 45);
  await recitationsApi.update(recitation.id, { type: "half", surahNumber: null, pageNumber: 2 });
  assert.equal(await pages(), before + 0.5);
  assert.equal(await balance(studentId), initial + 15);
  assert.equal((await recitationsApi.list({ studentId, limit: 1 })).data[0].id, recitation.id);
  await recitationsApi.remove(recitation.id);
  assert.equal(await balance(studentId), initial);
  const sheet = (await assignmentsApi.sheet(3)).data;
  const completed = sheet.students.filter((s) => s.completedId).map((s) => s.id);
  assert.ok(completed.includes(studentId));
  await assignmentsApi.save({ halaqaId: 3, students: completed.filter((id) => id !== studentId), title: sheet.title });
  assert.equal(await balance(studentId), initial - sheet.pointsPerCompletion);
  await assignmentsApi.save({ halaqaId: 3, students: completed, title: sheet.title });
  assert.equal(await balance(studentId), initial);
  const { data: exam } = await awqafApi.create({
    studentId,
    examMonth: todayLocal().slice(0, 7),
    juzList: [5],
    status: "passed",
  });
  assert.equal(await balance(studentId), initial + 100);
  await awqafApi.remove(exam.id);
  assert.equal(await balance(studentId), initial);
});

test("new students start at zero, move with the roster and can take first place locally", async () => {
  const { data: student } = await studentsApi.create({ name: "تمام أمين", halaqa_id: 2 });
  const { id } = student;
  assert.equal((await board()).find((s) => s.id === id).recitationPages, 0);
  assert.equal((await studentsApi.get(id)).stats.attendance.sessions, 0);
  await studentsApi.bulkTransfer([id], 3);
  await halaqatApi.reorder([3, 1, 2, 4]);
  const match = (await fajrApi.attendance(todayLocal(), 3)).data.find((s) => s.id === id);
  assert.equal(match.halaqaSortOrder, 1);
  const amount = Math.max(...(await board()).map((s) => s.points)) + 5;
  await studentsApi.addPoints(id, amount);
  assert.equal(rankStudents(await board(), "points", "prayers")[0].id, id);
  assert.equal((await reportsApi.leaderboard({ department: "INTENSIVE", limit: 1 })).data[0].id, id);
  await studentsApi.remove(id);
  assert.ok(!(await board()).some((s) => s.id === id));
});

test("the seed follows the local calendar and an expired session reopens with today's data", async () => {
  const { createInitialDemoData } = await vite.ssrLoadModule("/src/demo/mockData.ts");
  const seed = createInitialDemoData(new Date(2026, 0, 1, 0, 5));
  assert.equal(seed.attendanceSessions[0].date, "2026-01-01");
  assert.equal(seed.fajrAttendance.filter((r) => r.date === "2026-01-01").length, 16);
  assert.equal(seed.fajrAttendance.filter((r) => r.date === "2025-12-31").length > 0, true);
  const snapshot = JSON.parse(storage.get("anis.demo"));
  snapshot.seedDate = "2000-01-01";
  snapshot.data.fajrAttendance = [];
  storage.set("anis.demo", JSON.stringify(snapshot));
  const restored = await vite.ssrLoadModule("/src/demo/demoStore.ts?next-day");
  assert.equal(restored.getDemoSnapshot().seedDate, todayLocal());
  assert.equal(restored.getDemoData().fajrAttendance.filter((r) => r.date === todayLocal()).length, 16);
});
