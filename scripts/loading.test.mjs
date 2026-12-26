// Run with node --test scripts/loading.test.mjs. No live sessions or network.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createServer } from "vite";

const vite = await createServer({
  configFile: false,
  envFile: false,
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  define: {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify("https://test.invalid"),
    "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify("test-only"),
  },
});
after(() => vite.close());

const { LOAD_TIMEOUT_MS, LoadTimeoutError, withLoadTimeout } =
  await vite.ssrLoadModule("/src/lib/loadTimeout.ts");
const { authApi, fajrApi } = await vite.ssrLoadModule("/src/lib/api/index.ts");
const { getSupabase } = await vite.ssrLoadModule("/src/lib/supabase.ts");
const { auth } = getSupabase();
await auth.initialize();

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("a stalled session lookup times out and a retry can detect a signed-out user", { timeout: 3000 }, async (ctx) => {
  ctx.mock.timers.enable({ apis: ["setTimeout"] });
  const session = ctx.mock.method(auth, "getSession", () => new Promise(() => {}));
  const first = authApi.me();
  ctx.mock.timers.tick(10_000);
  await assert.rejects(first, LoadTimeoutError);
  session.mock.mockImplementation(async () => ({ data: { session: null }, error: null }));
  await assert.rejects(authApi.me(), { status: 401 });
});

test("a slow board read can be retried without waiting for the old response", { timeout: 3000 }, async (ctx) => {
  ctx.mock.timers.enable({ apis: ["setTimeout"] });
  const started = deferred();
  const oldResponse = deferred();
  const network = ctx.mock.method(globalThis, "fetch", () => {
    started.resolve();
    return oldResponse.promise;
  });
  const read = () => fajrApi.leaderboard(undefined, { slug: "al-anis" });
  const first = read();
  await started.promise;
  ctx.mock.timers.tick(LOAD_TIMEOUT_MS);
  await assert.rejects(first, LoadTimeoutError);
  const board = { paused: true, message: "ready" };
  network.mock.mockImplementation(async () => Response.json(board));
  assert.deepEqual(await read(), board);
  oldResponse.resolve(Response.json({ paused: true, message: "old" }));
});

test("a timed-out profile read is evicted before the same session tries again", { timeout: 3000 }, async (ctx) => {
  ctx.mock.timers.enable({ apis: ["setTimeout"] });
  ctx.mock.method(auth, "getSession", async () => ({
    data: { session: { user: { id: "test" }, access_token: "profile-test" } },
    error: null,
  }));
  const started = deferred();
  const network = ctx.mock.method(globalThis, "fetch", () => {
    started.resolve();
    return new Promise(() => {});
  });
  const first = authApi.me();
  await started.promise;
  ctx.mock.timers.tick(LOAD_TIMEOUT_MS);
  await assert.rejects(first, LoadTimeoutError);
  network.mock.mockImplementation(async () => Response.json([]));
  // A fresh profile lookup with no linked account must finish with a 403.
  await assert.rejects(authApi.me(), { status: 403 });
  assert.equal(network.mock.callCount(), 2);
});

test("a successful load or immediate failure clears its deadline", async (ctx) => {
  const clear = ctx.mock.method(globalThis, "clearTimeout");
  assert.equal(await withLoadTimeout(Promise.resolve("ok")), "ok");
  const failure = new Error("Failed to fetch dynamically imported module");
  await assert.rejects(withLoadTimeout(Promise.reject(failure)), failure);
  assert.equal(clear.mock.callCount(), 2);
});
