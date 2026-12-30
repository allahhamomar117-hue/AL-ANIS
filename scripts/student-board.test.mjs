// Run with node --test scripts/student-board.test.mjs. No live Supabase connection.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createServer } from "vite";

const vite = await createServer({
  configFile: false,
  envFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  define: {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify("https://test.invalid"),
    "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify("test-only"),
  },
});
after(() => vite.close());

test("ranking preserves the original rows, handles ties and supports Arabic search", async () => {
  const { rankStudents, searchKey } = await vite.ssrLoadModule("/src/pages/Fajr/boardRanking.ts");
  const rows = [
    {
      id: 1,
      name: "أحمد",
      points: 70,
      totalFajr: 9,
      currentStreak: 1,
      attendance: 90,
      attendedDays: 9,
      totalDays: 10,
      recitationPages: 11.5,
      awqaf_count: 1,
    },
    {
      id: 2,
      name: "عمر",
      points: 60,
      totalFajr: 4,
      currentStreak: 4,
      attendance: 90,
      attendedDays: 18,
      totalDays: 20,
      recitationPages: 11.5,
      awqaf_count: 2,
    },
  ];
  for (const [tab, sort, winner] of [
    ["points", "prayers", 1],
    ["fajr", "prayers", 1],
    ["fajr", "streak", 2],
    ["recitation", "prayers", 2],
    ["attendance", "prayers", 2],
  ]) {
    const result = rankStudents(rows, tab, sort);
    assert.equal(result[0].id, winner);
    assert.deepEqual(
      result.map((s) => s.rank),
      [1, 2],
    );
  }
  assert.equal(rows[0].id, 1);
  assert.equal(rows[0].rank, undefined);
  assert.equal(searchKey("  أحْـمَد  "), "احمد");
});

test("student roster falls back only on missing relations and keeps the scope and page", async (ctx) => {
  const local = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  ctx.after(() => {
    if (local) Object.defineProperty(globalThis, "localStorage", local);
    else delete globalThis.localStorage;
  });
  const requests = [];
  let code = "PGRST205";
  const warning = ctx.mock.method(console, "warn", () => {});
  ctx.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    const table = url.pathname.split("/").at(-1);
    if (table === "users") return Response.json([{ id: 1, mosque_id: 5, role: "ADMIN" }]);
    assert.ok(["students", "student_roster"].includes(table));
    requests.push({ table, params: Object.fromEntries(url.searchParams) });
    if (table === "student_roster" && code) {
      return Response.json(
        { code, message: code === "42501" ? "permission denied" : "missing view" },
        { status: code === "42501" ? 403 : 404 },
      );
    }
    const group = table === "students"
      ? { halaqat: { name: "النور" }, birth_date: "2012-02-29" }
      : { halaqa_name: "النور", birth_year: 2014 };
    return Response.json([{ ...group, id: 11, name: "ياسر", halaqa_id: 7, mosque_id: 5 }], {
      headers: { "content-range": "20-20/21" },
    });
  });
  const { getSupabase } = await vite.ssrLoadModule("/src/lib/supabase.ts");
  const { studentsApi } = await vite.ssrLoadModule("/src/lib/api/index.ts");
  const client = getSupabase();
  // Do not keep the Node process alive for the 30s profile cache expiry.
  const schedule = globalThis.setTimeout;
  ctx.mock.method(globalThis, "setTimeout", (...args) => schedule(...args).unref());
  ctx.mock.method(client.auth, "getSession", async () => ({
    data: { session: { user: { id: "test" }, access_token: "test-only" } },
  }));
  const list = () =>
    studentsApi.list({ halaqaId: 7, status: "archived", search: "ياسر", offset: 20, limit: 10 });
  for (code of ["PGRST205", "42P01"]) {
    const result = await list();
    assert.equal(result.data[0].halaqa, "النور");
    assert.equal(result.data[0].birthYear, 2012);
    assert.deepEqual(result.meta, { total: 21, offset: 20, limit: 10 });
    const [view, fallback] = requests.slice(-2);
    assert.equal(view.table, "student_roster");
    assert.equal(fallback.table, "students");
    for (const { params } of [view, fallback]) {
      assert.equal(params.mosque_id, "eq.5");
      assert.equal(params.halaqa_id, "eq.7");
      assert.equal(params.is_active, "eq.true");
      assert.equal(params.status, "eq.archived");
      assert.equal(params.limit, "10");
      assert.equal(params.offset, "20");
      assert.match(params.or, /ياسر/);
    }
  }
  code = "42501";
  await assert.rejects(list(), { status: 403 });
  code = null;
  const roster = await list();
  assert.equal(roster.data[0].halaqa, "النور");
  assert.equal(roster.data[0].birthYear, 2014);
  assert.equal(requests.length, 6);
  assert.equal(
    warning.mock.calls.filter((call) => String(call.arguments[0]).includes("student_roster")).length,
    2,
  );
});
