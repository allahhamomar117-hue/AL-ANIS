const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function requiredEnv(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hasUploadRole(value: unknown): boolean {
  if (typeof value !== "object" || value === null || !("role" in value)) return false;
  return value.role === "ADMIN" || value.role === "SUPER_ADMIN";
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return jsonResponse({ error: "Authentication required" }, 401);
  }

  try {
    const supabaseUrl = requiredEnv("SUPABASE_URL").replace(/\/$/, "");
    const supabaseKey =
      Deno.env.get("SUPABASE_ANON_KEY")?.trim()
      || Deno.env.get("SUPABASE_PUBLISHABLE_KEY")?.trim();
    if (!supabaseKey) throw new Error("Missing Supabase anon or publishable key");

    const authResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: supabaseKey,
        Authorization: authorization,
      },
    });
    if (authResponse.status === 401 || authResponse.status === 403) {
      return jsonResponse({ error: "Invalid or expired access token" }, 401);
    }
    if (!authResponse.ok) {
      console.error("Supabase user validation failed", authResponse.status);
      return jsonResponse({ error: "Authentication service unavailable" }, 503);
    }

    const profileResponse = await fetch(
      `${supabaseUrl}/rest/v1/users?select=id,role`,
      {
        headers: {
          apikey: supabaseKey,
          Authorization: authorization,
        },
      },
    );
    if (!profileResponse.ok) {
      console.error("Application profile lookup failed", profileResponse.status);
      return jsonResponse({ error: "Authorization service unavailable" }, 503);
    }
    const profiles: unknown = await profileResponse.json();
    if (
      !Array.isArray(profiles)
      || profiles.length !== 1
      || !hasUploadRole(profiles[0])
    ) {
      return jsonResponse({ error: "Image uploads are not permitted for this account" }, 403);
    }

    const cloudName = requiredEnv("CLOUDINARY_CLOUD_NAME");
    const apiKey = requiredEnv("CLOUDINARY_API_KEY");
    const apiSecret = requiredEnv("CLOUDINARY_API_SECRET");
    const folder = Deno.env.get("CLOUDINARY_UPLOAD_FOLDER")?.trim() || "anis";
    if (!/^[A-Za-z0-9/_-]+$/.test(folder)) {
      throw new Error("CLOUDINARY_UPLOAD_FOLDER contains unsupported characters");
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const signatureInput = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
    const digest = await crypto.subtle.digest(
      "SHA-1",
      new TextEncoder().encode(signatureInput),
    );

    return jsonResponse({
      cloudName,
      apiKey,
      folder,
      timestamp,
      signature: toHex(new Uint8Array(digest)),
    }, 200);
  } catch (error) {
    console.error("Cloudinary signing failed", error);
    return jsonResponse({ error: "Could not create upload signature" }, 500);
  }
});
