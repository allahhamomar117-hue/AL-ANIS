const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

function denied() {
  return Response.json({ error: "Invalid login credentials" }, { status: 401, headers });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST") return denied();
  try {
    const { identifier, password } = await request.json();
    if (typeof identifier !== "string" || !identifier.trim() || identifier.length > 512 ||
        typeof password !== "string" || !password) return denied();

    const url = Deno.env.get("SUPABASE_URL");
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const lookup = await fetch(`${url}/rest/v1/rpc/resolve_linked_login`, {
      method: "POST",
      headers: { apikey: service, Authorization: `Bearer ${service}`, "Content-Type": "application/json" },
      body: JSON.stringify({ identifier }),
    });
    if (!lookup.ok) throw new Error();
    const [account] = await lookup.json();
    if (!account?.login_email) return denied();

    // Supabase Auth alone verifies the password and issues a normal user session.
    const login = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: anon, "Content-Type": "application/json" },
      body: JSON.stringify({ email: account.login_email, password }),
    });
    if (!login.ok) return denied();
    const { user, access_token, refresh_token } = await login.json();
    if (user?.id !== account.auth_id || !access_token || !refresh_token) return denied();
    return Response.json({ access_token, refresh_token }, { headers });
  } catch {
    console.error("Linked login unavailable");
    return Response.json({ error: "Login unavailable" }, { status: 503, headers });
  }
});
