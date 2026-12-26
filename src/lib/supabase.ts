import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isDemoMode } from "../demo/demoStore";

let client: SupabaseClient | undefined;

export function getSupabase(): SupabaseClient {
  const url = import.meta.env.VITE_SUPABASE_URL?.trim();
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
  if (!url || !key) {
    throw new Error(
      "Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.",
    );
  }

  client ??= createClient(url, key, {
    global: {
      fetch: (input, init) => {
        // A client initialized on the login screen may still schedule background refreshes.
        if (isDemoMode()) return Promise.reject(new DOMException("Demo mode", "AbortError"));
        const deadline = AbortSignal.timeout(20_000);
        const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
        return fetch(input, { ...init, signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
      },
    },
    auth: {
      autoRefreshToken: true,
      detectSessionInUrl: true,
      persistSession: true,
    },
  });
  return client;
}

export async function signInWithIdentifier(identifier: string, password: string) {
  const auth = getSupabase().auth;
  const email = identifier.replace(/[\u061c\u200e\u200f\u2066-\u2069]/g, "").trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const result = await auth.signInWithPassword({ email, password });
    // admin-users also hashes usernames that happen to look like email addresses.
    if (result.error?.code !== "invalid_credentials" || /@auth\.anis\.invalid$/i.test(email)) {
      return result;
    }
  }
  const derived = await authEmailForUsername(identifier);
  const result = await auth.signInWithPassword({ email: derived, password });
  if (result.error?.code !== "invalid_credentials") return result;

  // Only the server can resolve a legacy name without disclosing the linked email.
  const { data, error } = await getSupabase().functions.invoke("login-linked", {
    body: { identifier, password },
  });
  if (error || !data?.access_token || !data?.refresh_token) return result;
  return auth.setSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
  });
}

async function authEmailForUsername(name: string): Promise<string> {
  const normalized = name.replace(/[\s\u00a0\u200e\u200f\u2066-\u2069]+/g, " ").trim().toLowerCase();
  if (!normalized) throw new Error("A username is required.");

  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(normalized),
  );
  const localPart = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `user-${localPart}@auth.anis.invalid`;
}
