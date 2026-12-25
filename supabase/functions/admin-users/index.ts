  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };

  type JsonRecord = Record<string, unknown>;
  type Role = "SUPER_ADMIN" | "ADMIN" | "SUPERVISOR" | "TEACHER" | "VIEWER";
  type Department = "PRIMARY" | "MIDDLE_HIGH" | "INTENSIVE";
  type Profile = {
    id: number;
    auth_user_id: string | null;
    mosque_id: number;
    name: string;
    role: Role;
    admin_scope: "MOSQUE" | "SECTION";
    is_active: boolean;
  };
  type Actor = Profile & { departments: Department[] };

  class HttpError extends Error {
    constructor(readonly status: number, message: string) {
      super(message);
    }
  }

  function jsonResponse(body: JsonRecord, status: number): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  function isRecord(value: unknown): value is JsonRecord {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  function requiredEnv(name: string): string {
    const value = Deno.env.get(name)?.trim();
    if (!value) throw new Error(`Missing required environment variable: ${name}`);
    return value;
  }

  function validRole(value: unknown): value is Role {
    return value === "ADMIN" || value === "SUPERVISOR" || value === "TEACHER"
      || value === "VIEWER" || value === "SUPER_ADMIN";
  }

  function departments(value: unknown): Department[] {
    if (!Array.isArray(value)) return [];
    const allowed = new Set<Department>(["PRIMARY", "MIDDLE_HIGH", "INTENSIVE"]);
    if (value.some((item) => typeof item !== "string" || !allowed.has(item as Department))) {
      throw new HttpError(400, "Invalid department selection");
    }
    return [...new Set(value as Department[])];
  }

  function normalizedUsername(value: string): string {
    return value.replace(/[\s\u00a0\u200e\u200f\u2066-\u2069]+/g, " ").trim().toLowerCase();
  }

  async function authEmailForUsername(value: string): Promise<string> {
    const normalized = normalizedUsername(value);
    if (!normalized) throw new HttpError(400, "A username is required");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
    const localPart = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    return `user-${localPart}@auth.anis.invalid`;
  }

  function errorMessage(value: unknown): string {
    if (isRecord(value) && typeof value.message === "string") return value.message;
    if (isRecord(value) && typeof value.msg === "string") return value.msg;
    return "Supabase request failed";
  }

  async function readJson(response: Response): Promise<unknown> {
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  }

  function createAdminUsers(supabaseUrl: string, serviceKey: string) {
    const serviceHeaders = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    };

    async function adminFetch(path: string, method: string, body?: JsonRecord): Promise<unknown> {
      const response = await fetch(`${supabaseUrl}${path}`, {
        method,
        headers: serviceHeaders,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const result = await readJson(response);
      if (!response.ok) throw new HttpError(response.status, errorMessage(result));
      return result;
    }

    async function database(path: string, method: string, body?: unknown): Promise<unknown> {
      const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
        method,
        headers: {
          ...serviceHeaders,
          ...(method === "POST" || method === "PATCH" || method === "DELETE"
            ? { Prefer: "return=representation" }
            : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const result = await readJson(response);
      if (!response.ok) throw new HttpError(response.status, errorMessage(result));
      return result;
    }

    async function authUser(token: string, publicKey: string): Promise<string> {
      const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: {
          apikey: publicKey,
          Authorization: `Bearer ${token}`,
        },
      });
      const user = await readJson(response);
      if (response.status === 401 || response.status === 403) {
        throw new HttpError(401, "Invalid or expired access token");
      }
      if (!response.ok || !isRecord(user) || typeof user.id !== "string") {
        throw new HttpError(503, "Authentication service unavailable");
      }
      return user.id;
    }

    async function actorProfile(authUserId: string): Promise<Actor> {
      const rows = await database(
        `users?select=id,auth_user_id,mosque_id,name,role,admin_scope,is_active&auth_user_id=eq.${encodeURIComponent(authUserId)}&limit=1`,
        "GET",
      );
      if (!Array.isArray(rows) || rows.length !== 1 || !isRecord(rows[0])) {
        throw new HttpError(403, "No active application account is linked to this user");
      }
      const row = rows[0];
      if (
        !validRole(row.role) || typeof row.id !== "number" || typeof row.mosque_id !== "number"
        || typeof row.name !== "string" || row.is_active !== true
      ) {
        throw new HttpError(403, "This account is not permitted to manage users");
      }
      if (row.role !== "SUPER_ADMIN") {
        const mosques = await database(
          `mosques?select=id&id=eq.${row.mosque_id}&is_active=eq.true&limit=1`,
          "GET",
        );
        if (!Array.isArray(mosques) || mosques.length !== 1) {
          throw new HttpError(403, "This account is not permitted to manage users");
        }
      }
      const departmentRows = await database(
        `user_departments?select=department&user_id=eq.${row.id}&mosque_id=eq.${row.mosque_id}`,
        "GET",
      );
      return {
        id: row.id,
        name: row.name,
        mosque_id: row.mosque_id,
        auth_user_id: typeof row.auth_user_id === "string" ? row.auth_user_id : null,
        role: row.role,
        admin_scope: row.admin_scope === "SECTION" ? "SECTION" : "MOSQUE",
        is_active: true,
        departments: departments(
          Array.isArray(departmentRows)
            ? departmentRows.filter(isRecord).map((item) => item.department)
            : [],
        ),
      };
    }

    async function targetProfile(id: number): Promise<Profile> {
      const rows = await database(
        `users?select=id,auth_user_id,mosque_id,name,role,admin_scope,is_active&id=eq.${id}&limit=1`,
        "GET",
      );
      if (!Array.isArray(rows) || rows.length !== 1 || !isRecord(rows[0])) {
        throw new HttpError(404, "User not found");
      }
      const row = rows[0];
      if (
        !validRole(row.role) || typeof row.id !== "number"
        || typeof row.mosque_id !== "number" || typeof row.name !== "string"
      ) {
        throw new HttpError(500, "Invalid user profile");
      }
      return {
        id: row.id,
        name: row.name,
        mosque_id: row.mosque_id,
        auth_user_id: typeof row.auth_user_id === "string" ? row.auth_user_id : null,
        role: row.role,
        admin_scope: row.admin_scope === "SECTION" ? "SECTION" : "MOSQUE",
        is_active: row.is_active === true,
      };
    }

    async function authorizeTarget(actor: Actor, target: Profile): Promise<void> {
      if (!["ADMIN", "SUPER_ADMIN"].includes(actor.role)) {
        throw new HttpError(403, "User management is not permitted for this account");
      }
      if (target.role === "SUPER_ADMIN" && actor.role !== "SUPER_ADMIN") {
        throw new HttpError(403, "User management is not permitted for this account");
      }
      if (actor.role === "SUPER_ADMIN") return;
      if (target.mosque_id !== actor.mosque_id) {
        throw new HttpError(403, "User is outside your mosque");
      }
      if (actor.admin_scope === "SECTION") {
        if (target.role === "ADMIN" && target.admin_scope === "MOSQUE") {
          throw new HttpError(403, "User is outside your department scope");
        }
        const targetDepartments = await database(
          `user_departments?select=department&user_id=eq.${target.id}&mosque_id=eq.${target.mosque_id}`,
          "GET",
        );
        if (!Array.isArray(targetDepartments)) {
          throw new HttpError(500, "Could not verify the user's department scope");
        }
        const selected = departments(
          targetDepartments.filter(isRecord).map((item) => item.department),
        );
        if (selected.length && selected.some((department) => !actor.departments.includes(department))) {
          throw new HttpError(403, "User is outside your department scope");
        }
        if (selected.length === 0 && target.role !== "ADMIN") {
          throw new HttpError(403, "User is outside your department scope");
        }
      }
    }

    function validateDepartments(actor: Actor, role: Role, scope: string, selected: Department[]): void {
      if (role === "SUPER_ADMIN") {
        if (actor.role !== "SUPER_ADMIN") throw new HttpError(403, "Cannot assign the SUPER_ADMIN role");
        return;
      }
      if (role === "ADMIN" && scope === "SECTION" && selected.length === 0) {
        throw new HttpError(400, "A section administrator must have at least one department");
      }
      if (actor.role === "ADMIN" && actor.admin_scope === "SECTION") {
        if (selected.length === 0 || selected.some((department) => !actor.departments.includes(department))) {
          throw new HttpError(403, "Department assignment is outside your scope");
        }
        if (role === "ADMIN" && scope === "MOSQUE") {
          throw new HttpError(403, "Cannot create a mosque administrator from a section scope");
        }
      }
      if (role === "ADMIN" && scope === "MOSQUE" && actor.role !== "SUPER_ADMIN") {
        throw new HttpError(403, "Only a super administrator can assign mosque-wide administration");
      }
    }

    async function validateHalaqat(
      actor: Actor,
      mosqueId: number,
      input: unknown,
    ): Promise<number[]> {
      if (!Array.isArray(input) || input.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
        throw new HttpError(400, "Invalid teaching-circle selection");
      }
      const ids = [...new Set(input as number[])];
      if (!ids.length) return ids;
      const rows = await database(
        `halaqat?select=id,department,mosque_id&id=in.(${ids.join(",")})&mosque_id=eq.${mosqueId}`,
        "GET",
      );
      if (!Array.isArray(rows) || rows.length !== ids.length) {
        throw new HttpError(400, "A selected teaching circle is outside the target mosque");
      }
      if (actor.role === "ADMIN" && actor.admin_scope === "SECTION") {
        const outside = rows.filter((row) =>
          !isRecord(row) || typeof row.department !== "string"
          || !actor.departments.includes(row.department as Department)
        );
        if (outside.length) throw new HttpError(403, "Teaching-circle assignment is outside your scope");
      }
      return ids;
    }

    async function replaceDepartments(userId: number, mosqueId: number, selected: Department[]): Promise<void> {
      await database(`user_departments?user_id=eq.${userId}&mosque_id=eq.${mosqueId}`, "DELETE");
      if (selected.length) {
        await database("user_departments", "POST", selected.map((department) => ({
          user_id: userId,
          mosque_id: mosqueId,
          department,
        })));
      }
    }

    async function replaceTeachingCircles(userId: number, mosqueId: number, selected: number[]): Promise<void> {
      await database(`teacher_halaqat?user_id=eq.${userId}&mosque_id=eq.${mosqueId}`, "DELETE");
      if (selected.length) {
        await database("teacher_halaqat", "POST", selected.map((halaqaId) => ({
          user_id: userId,
          mosque_id: mosqueId,
          halaqa_id: halaqaId,
        })));
      }
    }

    async function createAuthUser(name: string, password: string): Promise<string> {
      const result = await adminFetch("/auth/v1/admin/users", "POST", {
        email: await authEmailForUsername(name),
        password,
        email_confirm: true,
        user_metadata: { name },
      });
      if (!isRecord(result) || typeof result.id !== "string") {
        throw new HttpError(502, "Could not create the authentication account");
      }
      return result.id;
    }

    async function updateAuthUser(target: Profile, updates: JsonRecord): Promise<void> {
      if (!target.auth_user_id) throw new HttpError(409, "This account has no linked authentication user");
      await adminFetch(`/auth/v1/admin/users/${encodeURIComponent(target.auth_user_id)}`, "PUT", updates);
    }

    async function execute(actor: Actor, action: string, payload: JsonRecord): Promise<JsonRecord> {
      const data = isRecord(payload.data) ? payload.data : {};
      const id = typeof payload.userId === "number" && Number.isSafeInteger(payload.userId)
        && payload.userId > 0
        ? payload.userId
        : null;

      if (action === "create") {
        if (!["ADMIN", "SUPER_ADMIN"].includes(actor.role)) {
          throw new HttpError(403, "User management is not permitted for this account");
        }
        const name = typeof data.name === "string" ? data.name.trim() : "";
        const password = typeof data.password === "string" ? data.password : "";
        if (name.length < 3 || password.length < 4) {
          throw new HttpError(400, "Name or password does not meet the minimum length");
        }
        if ("role" in data && !validRole(data.role)) {
          throw new HttpError(400, "Invalid user role");
        }
        const role = validRole(data.role) ? data.role : "TEACHER";
        if (role === "SUPER_ADMIN" && actor.role !== "SUPER_ADMIN") {
          throw new HttpError(403, "Cannot assign the SUPER_ADMIN role");
        }
        if ("adminScope" in data && data.adminScope !== "MOSQUE" && data.adminScope !== "SECTION") {
          throw new HttpError(400, "Invalid administrator scope");
        }
        const adminScope = role === "ADMIN"
          ? data.adminScope === "MOSQUE" ? "MOSQUE" : "SECTION"
          : "MOSQUE";
        const selectedDepartments = departments(data.sectionIds ?? data.departments);
        validateDepartments(actor, role, adminScope, selectedDepartments);
        const requestedMosqueId = typeof payload.mosqueId === "number" ? payload.mosqueId : actor.mosque_id;
        if (actor.role !== "SUPER_ADMIN" && requestedMosqueId !== actor.mosque_id) {
          throw new HttpError(403, "Cannot create a user outside your mosque");
        }
        if (actor.role === "SUPER_ADMIN") {
          const mosques = await database(
            `mosques?select=id&id=eq.${requestedMosqueId}&is_active=eq.true&limit=1`,
            "GET",
          );
          if (!Array.isArray(mosques) || mosques.length !== 1) {
            throw new HttpError(400, "Select an active mosque for the new account");
          }
        }
        const teachingIds = await validateHalaqat(
          actor,
          requestedMosqueId,
          data.teachingCircleIds ?? data.halaqaIds ?? [],
        );
        const authUserId = await createAuthUser(name, password);
        let inserted: unknown;
        try {
          inserted = await database("users", "POST", {
            auth_user_id: authUserId,
            mosque_id: requestedMosqueId,
            name,
            username: name,
            role,
            admin_scope: adminScope,
            is_active: true,
          });
          if (!Array.isArray(inserted) || !isRecord(inserted[0]) || typeof inserted[0].id !== "number") {
            throw new HttpError(502, "Could not create the application profile");
          }
          const profileId = inserted[0].id;
          await replaceDepartments(profileId, requestedMosqueId, selectedDepartments);
          await replaceTeachingCircles(profileId, requestedMosqueId, teachingIds);
          return {
            data: {
              id: profileId,
              name,
              role,
              adminScope,
              departments: selectedDepartments,
              isActive: 1,
              createdAt: new Date().toISOString(),
              hasPassword: 1,
              halaqatCount: teachingIds.length,
              halaqatNames: null,
            },
          };
        } catch (error) {
          const cleanupErrors: unknown[] = [];
          if (Array.isArray(inserted) && isRecord(inserted[0]) && typeof inserted[0].id === "number") {
            try {
              await database(`users?id=eq.${inserted[0].id}`, "DELETE");
            } catch (cleanupError) {
              cleanupErrors.push(cleanupError);
            }
          }
          try {
            await adminFetch(`/auth/v1/admin/users/${encodeURIComponent(authUserId)}`, "DELETE");
          } catch (cleanupError) {
            cleanupErrors.push(cleanupError);
          }
          if (cleanupErrors.length) {
            throw new AggregateError([error, ...cleanupErrors], "User creation failed and cleanup was incomplete");
          }
          throw error;
        }
      }

      if (id === null) throw new HttpError(400, "A valid user id is required");
      const target = await targetProfile(id);
      await authorizeTarget(actor, target);

      if (action === "set-password") {
        const password = typeof data.password === "string" ? data.password : "";
        if (password.length < 8) throw new HttpError(400, "Password must contain at least 8 characters");
        await updateAuthUser(target, { password });
        return { data: { id, name: target.name } };
      }

      if (action === "deactivate") {
        if (id === actor.id) throw new HttpError(400, "You cannot deactivate your own account");
        if (target.auth_user_id) {
          await updateAuthUser(target, { ban_duration: "876000h" });
        }
        await database(`users?id=eq.${id}`, "PATCH", { is_active: false });
        return { data: { id, name: target.name } };
      }

      if (action === "delete") {
        if (id === actor.id) throw new HttpError(400, "You cannot delete your own account");
        if (target.auth_user_id) {
          await adminFetch(`/auth/v1/admin/users/${encodeURIComponent(target.auth_user_id)}`, "DELETE");
        }
        await database(`users?id=eq.${id}`, "DELETE");
        return { data: { id, name: target.name } };
      }

      if (action === "update") {
        const name = typeof data.name === "string" ? data.name.trim() : target.name;
        if (name.length < 3) throw new HttpError(400, "Name must contain at least 3 characters");
        if ("role" in data && !validRole(data.role)) throw new HttpError(400, "Invalid user role");
        const role = validRole(data.role) ? data.role : target.role;
        if ("adminScope" in data && data.adminScope !== "MOSQUE" && data.adminScope !== "SECTION") {
          throw new HttpError(400, "Invalid administrator scope");
        }
        const adminScope = data.adminScope === "MOSQUE" ? "MOSQUE"
          : data.adminScope === "SECTION" ? "SECTION" : target.admin_scope;
        const hasDepartmentUpdate = "sectionIds" in data || "departments" in data;
        const selectedDepartments = hasDepartmentUpdate
          ? departments(data.sectionIds ?? data.departments)
          : await currentDepartments(id, target.mosque_id);
        if (hasDepartmentUpdate || role !== target.role || adminScope !== target.admin_scope) {
          validateDepartments(actor, role, adminScope, selectedDepartments);
        }
        const hasTeachingUpdate = "teachingCircleIds" in data || "halaqaIds" in data;
        const teachingIds = hasTeachingUpdate
          ? await validateHalaqat(actor, target.mosque_id, data.teachingCircleIds ?? data.halaqaIds)
          : null;

        const updates: JsonRecord = {};
        if (name !== target.name) {
          updates.email = await authEmailForUsername(name);
          updates.email_confirm = true;
          updates.user_metadata = { name };
        }
        if (typeof data.password === "string" && data.password.length) {
          if (data.password.length < 8) throw new HttpError(400, "Password must contain at least 8 characters");
          updates.password = data.password;
        }
        if (typeof data.is_active === "boolean" && data.is_active !== target.is_active) {
          if (id === actor.id && !data.is_active) {
            throw new HttpError(400, "You cannot deactivate your own account");
          }
          updates.ban_duration = data.is_active ? "none" : "876000h";
        }
        if (Object.keys(updates).length) await updateAuthUser(target, updates);

        const profileUpdate: JsonRecord = { name, username: name, role, admin_scope: adminScope };
        if (typeof data.is_active === "boolean") profileUpdate.is_active = data.is_active;
        await database(`users?id=eq.${id}`, "PATCH", profileUpdate);
        if (hasDepartmentUpdate) {
          await replaceDepartments(id, target.mosque_id, selectedDepartments);
        }
        if (teachingIds !== null) await replaceTeachingCircles(id, target.mosque_id, teachingIds);
        return {
          data: {
            id,
            name,
            role,
            adminScope,
            departments: selectedDepartments,
            isActive: typeof data.is_active === "boolean" ? Number(data.is_active) : Number(target.is_active),
            createdAt: new Date().toISOString(),
            hasPassword: Number(Boolean(target.auth_user_id)),
            halaqatCount: teachingIds?.length ?? 0,
            halaqatNames: null,
          },
        };
      }

      throw new HttpError(400, "Unsupported user operation");
    }

    async function currentDepartments(userId: number, mosqueId: number): Promise<Department[]> {
      const rows = await database(
        `user_departments?select=department&user_id=eq.${userId}&mosque_id=eq.${mosqueId}`,
        "GET",
      );
      if (!Array.isArray(rows)) throw new HttpError(500, "Could not verify department assignments");
      return departments(rows.filter(isRecord).map((row) => row.department));
    }

    return { authUser, actorProfile, execute };
  }

  Deno.serve(async (request: Request): Promise<Response> => {
    if (request.method === "OPTIONS") {
      return new Response("ok", { headers: corsHeaders });
    }
    if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

    const authorization = request.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return jsonResponse({ error: "Authentication required" }, 401);
    }

    try {
      const payload: unknown = await request.json();
      if (!isRecord(payload) || typeof payload.action !== "string") {
        throw new HttpError(400, "Invalid user-management request");
      }
      const supabaseUrl = requiredEnv("SUPABASE_URL").replace(/\/$/, "");
      const serviceKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
      const publicKey = Deno.env.get("SUPABASE_ANON_KEY")?.trim()
        || Deno.env.get("SUPABASE_PUBLISHABLE_KEY")?.trim()
        || serviceKey;
      const service = createAdminUsers(supabaseUrl, serviceKey);
      const authUserId = await service.authUser(authorization.slice("Bearer ".length), publicKey);
      const actor = await service.actorProfile(authUserId);
      return jsonResponse(await service.execute(actor, payload.action, payload), 200);
    } catch (error) {
      if (error instanceof HttpError) return jsonResponse({ error: error.message }, error.status);
      console.error("User management failed", error);
      return jsonResponse({ error: "Could not manage the user account" }, 500);
    }
  });
