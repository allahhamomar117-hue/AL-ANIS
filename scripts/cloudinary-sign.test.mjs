// Run with node --test scripts/cloudinary-sign.test.mjs. No live credentials or uploads.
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
    "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify("test-key"),
  },
});
after(() => vite.close());

const env = {
  SUPABASE_URL: "https://test.invalid",
  SUPABASE_ANON_KEY: "test-key",
  CLOUDINARY_CLOUD_NAME: "test-cloud",
  CLOUDINARY_API_KEY: "test-public",
  CLOUDINARY_API_SECRET: "test-secret",
};
let sign;
globalThis.Deno = {
  env: { get: key => env[key] },
  serve: handler => { sign = handler; },
};
after(() => { delete globalThis.Deno; });
await vite.ssrLoadModule("/supabase/functions/cloudinary-sign/index.ts");

function requestSignature() {
  return sign(new Request("https://test.invalid/functions/v1/cloudinary-sign", {
    method: "POST",
    headers: { Authorization: "Bearer caller" },
    body: JSON.stringify({ role: "SUPER_ADMIN" }),
  }));
}

test("signing checks the active caller even when an admin can see multiple profiles", async ctx => {
  let role;
  const network = ctx.mock.method(globalThis, "fetch", async (input, init) => {
    const req = new Request(input, init);
    assert.equal(req.headers.get("authorization"), "Bearer caller");
    assert.equal(req.headers.get("apikey"), env.SUPABASE_ANON_KEY);
    const path = new URL(req.url).pathname;
    if (path === "/auth/v1/user") return Response.json({ id: "caller" });
    if (path === "/rest/v1/users") return Response.json([{ role: "TEACHER" }, { role: "ADMIN" }]);
    assert.equal(path, "/rest/v1/rpc/rls_current_role");
    assert.equal(req.method, "POST");
    assert.deepEqual(await req.json(), {});
    return Response.json(role);
  });
  for (role of ["ADMIN", "SUPER_ADMIN"]) {
    const result = await requestSignature();
    assert.equal(result.status, 200);
    const body = await result.json();
    assert.match(body.signature, /^[a-f0-9]{40}$/);
    assert.equal(body.cloudName, env.CLOUDINARY_CLOUD_NAME);
    assert.ok(!JSON.stringify(body).includes(env.CLOUDINARY_API_SECRET));
  }
  for (role of ["TEACHER", "SUPERVISOR", "VIEWER", null]) {
    const result = await requestSignature();
    assert.equal(result.status, 403);
    assert.equal((await result.json()).signature, undefined);
  }
  assert.equal(network.mock.callCount(), 12);
});

test("an invalid session cannot request a signature", async ctx => {
  const network = ctx.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
  assert.equal((await requestSignature()).status, 401);
  assert.equal(network.mock.callCount(), 1);
});

test("the image client preserves the signing error status and skips Cloudinary on failure", async ctx => {
  const { uploadImageToCloudinary } = await vite.ssrLoadModule("/src/lib/cloudinary.ts");
  const network = ctx.mock.method(globalThis, "fetch", async () => Response.json(
    { error: "Image uploads are not permitted for this account" }, { status: 403 },
  ));
  await assert.rejects(uploadImageToCloudinary("data:image/jpeg;base64,AA=="), { status: 403 });
  assert.equal(network.mock.callCount(), 1);
});
