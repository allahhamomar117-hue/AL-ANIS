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
after(() => vite.close());

const store = await vite.ssrLoadModule("/src/demo/demoStore.ts");
const { todayLocal } = await vite.ssrLoadModule("/src/lib/format/date.ts");
const { rankStudents } = await vite.ssrLoadModule("/src/pages/Fajr/boardRanking.ts");
const { buildSeasons } = await vite.ssrLoadModule("/src/pages/Statistics/series.ts");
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

test("demo state is memory-only and isolated between tabs and refreshes", async () => {
  let storageAccesses = 0;
  const storageNames = ["localStorage", "sessionStorage"];
  const originals = storageNames.map((name) =>
    Object.getOwnPropertyDescriptor(globalThis, name),
  );
  for (const name of storageNames) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: Object.fromEntries(
        ["getItem", "setItem", "removeItem"].map((method) => [
          method,
          () => {
            storageAccesses += 1;
          },
        ]),
      ),
    });
  }

  try {
    const seededPoints = await balance(1);
    await studentsApi.addPoints(1, 10, "Demo");
    const changedPoints = await balance(1);
    store.setDemoRole("TEACHER");

    const other = await vite.ssrLoadModule("/src/demo/demoStore.ts?other-tab");
    assert.equal(other.isDemoMode(), false);
    assert.equal(other.getDemoUser(), null);
    other.activateDemoMode();
    assert.equal(other.getDemoUser().role, "ADMIN");
    assert.equal(other.getDemoData().students.find((s) => s.id === 1).points, seededPoints);
    other.updateDemoData((data) => {
      data.students[0].name = "Private tab student";
    });
    assert.notEqual(other.getDemoData().students[0].name, store.getDemoData().students[0].name);
    other.exitDemoMode();

    const reload = await vite.ssrLoadModule("/src/demo/demoStore.ts?reload");
    assert.equal(reload.isDemoMode(), false);
    reload.activateDemoMode();
    assert.equal(reload.getDemoUser().role, "ADMIN");
    assert.equal(reload.getDemoData().students.find((s) => s.id === 1).points, seededPoints);
    assert.notEqual(changedPoints, reload.getDemoData().students.find((s) => s.id === 1).points);

    store.resetDemoData();
    assert.equal(await balance(1), seededPoints);
    assert.equal(storageAccesses, 0);
  } finally {
    storageNames.forEach((name, index) => {
      if (originals[index]) Object.defineProperty(globalThis, name, originals[index]);
      else delete globalThis[name];
    });
  }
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
  const years = buildSeasons((await statisticsApi.dashboard(null)).data);
  assert.ok(years.length > 0 && years.every(s => s.monthly[0].label === s.seasonLabel.slice(0,4) + "/09"));
  const totals = {
    recitationPages: years.reduce((n, year) => n + year.totals.pages, 0),
    awqafTotal: years.reduce((n, year) => n + year.totals.candidates, 0),
  };
  assert.equal(
    totals.recitationPages,
    students.reduce((n, s) => n + s.recitationPages, 0),
  );
  assert.equal(totals.awqafTotal, (await awqafApi.list()).data.length);
  await mosquesApi.updateSettings(1, { studentBoardEnabled: false, studentBoardPausedMessage: "استراحة" });
  assert.deepEqual(await fajrApi.leaderboard(), { paused: true, message: "استراحة" });
  await assert.rejects(fajrApi.leaderboard(today, { slug: "unknown" }), { status: 404 });
});

test("academic seasons combine live and archived mosques without averaging attendance rates", async () => {
  const base = {
    students: 3, halaqat: 1, fajrTotal: 2, fajrParticipants: 1,
    monthly: [{ year: 2025, month: 9, pages: 0.25, readings: 1, days: 1, sessions: 1, attended: 1,
      absent: 0, excused: 0, passed: 1, nominated: 0, failed: 0 }],
  };
  const seasons = buildSeasons({ seasons: [
    { ...base, seasonLabel: "2026-2027", startedAt: "2026-09-01", archived: false,
      monthly: [{ ...base.monthly[0], year: 2026 }] },
    { ...base, seasonLabel: "2025-2026", startedAt: "2025-09-01", archived: true },
    { ...base, seasonLabel: "2025-2026", startedAt: "2025-08-31", archived: false, monthly: [
      { ...base.monthly[0], year: 2026, month: 1, absent: 7, excused: 1 },
      { ...base.monthly[0], month: 8, attended: 0, pages: 0 },
    ] },
  ] });
  assert.deepEqual(seasons.map(s => s.totals.label),["2025-2026","2026-2027"]);
  assert.equal(seasons[0].totals.rate,20);
  assert.equal(seasons[0].totals.pages,0.5);
  assert.deepEqual(seasons[0].monthly.map(m => m.label),["2025/08","2025/09","2026/01"]);
  assert.equal(seasons[0].monthly[0].rate,null);
  assert.equal(seasons[0].fajrTotal,4);
  assert.equal(seasons[0].archived,false);
  await assert.rejects(statisticsApi.preview(1,"2025-2026","2025-09-01"),{status:403});
  await assert.rejects(statisticsApi.close({}, "تصفير موسم 2025-2026", true),{status:403});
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
  store.resetDemoData();
  assert.equal(await balance(student.id), initial);
  store.exitDemoMode();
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

test("birth year supports Arabic digits, edits and clearing without a month or day", async () => {
  const { normalizeYearDigits, isValidBirthYear } = await vite.ssrLoadModule("/src/lib/birthYear.ts");
  assert.equal(normalizeYearDigits("٢٠١٤"), "2014");
  assert.equal(normalizeYearDigits("۲۰۱۴"), "2014");
  for (const value of ["", "2014", String(new Date().getFullYear())]) {
    assert.equal(isValidBirthYear(value), true);
  }
  for (const value of ["201", "0000", "2e03", "2014-03-11", String(new Date().getFullYear() + 1)]) {
    assert.equal(isValidBirthYear(value), false);
  }
  const { data } = await studentsApi.create({ name: "سليم", halaqa_id: 1, birth_year: 2014 });
  assert.equal(data.birthYear, 2014);
  await studentsApi.update(data.id, { birth_year: 2015 });
  assert.equal((await studentsApi.get(data.id)).data.birthYear, 2015);
  await assert.rejects(studentsApi.update(data.id, { birth_year: 9999 }), { status: 400 });
  await studentsApi.update(data.id, { birth_year: null });
  assert.equal((await studentsApi.get(data.id)).data.birthYear, null);
});

test("new students start at zero, move with the roster and can take first place locally", async () => {
  const { data: student } = await studentsApi.create({ name: "تمام أمين", halaqa_id: 2 });
  const { id } = student;
  await studentsApi.update(id, { name: "تمام أمين المحدّث" });
  assert.equal((await studentsApi.get(id)).data.name, "تمام أمين المحدّث");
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
  store.exitDemoMode();
  const restored = await vite.ssrLoadModule("/src/demo/demoStore.ts?next-day");
  restored.activateDemoMode();
  assert.equal(restored.getDemoSnapshot().seedDate, todayLocal());
  assert.equal(restored.getDemoData().fajrAttendance.filter((r) => r.date === todayLocal()).length, 16);
});
