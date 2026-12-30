import { compareStudentNames } from "../studentOrder";
import { isValidBirthYear } from "../birthYear";
/**
 * دوال جاهزة لكل نقاط API، مرتّبة حسب الميزة.
 * مثال: const { data } = await halaqatApi.list();
 */
import { ApiError, getSelectedMosqueId } from "./client";
import { isDemoMode } from "../../demo/demoStore";
import { getSupabase, signInWithIdentifier } from "../supabase";
import { withLoadTimeout } from "../loadTimeout";
import { uploadImageToCloudinary } from "../cloudinary";
import { JUZ_AMMA_SURAH_DATA } from "../surahData";
import { todayLocal as today } from "../format/date";
import { DEPARTMENTS } from "./types";
import type {
  AssignmentRecord,
  AssignmentSheet,
  AttendanceSession,
  AwqafRecord,
  AwqafStatus,
  AttendanceSheet,
  AttendanceStatus,
  AdminScope,
  AuthUser,
  DailyReport,
  Department,
  DashboardStats,
  Halaqa,
  HalaqaStage,
  HalaqaStudent,
  FajrAttendanceStudent,
  FajrLeaderboardData,
  FajrLeaderboardPaused,
  LeaderboardRow,
  Paged,
  PointTransaction,
  PublicMosque,
  MosqueSummary,
  MosqueSettings,
  Rating,
  Recitation,
  RecitationType,
  ClosePreview,
  Role,
  StaffUser,
  StatisticsDashboard,
  Student,
  StudentProfile,
  StudentStatus,
  StudentStats,
} from "./types";

export * from "./types";
export { ApiError };

type DbRow = Record<string, unknown>;
type Query = Record<string, string | number | boolean | undefined | null>;
type DbError = { message: string; status?: number; code?: string; details?: string };
type DbResult<T> = { data: T; error: DbError | null; count?: number | null };

function fail(message: string): never {
  throw new Error(message);
}

async function checked<T>(query: PromiseLike<DbResult<T>> | DbResult<T>): Promise<T> {
  const { data, error } = await query;
  if (error) {
    const status = error.code === "42501" ? 403
      : error.code === "PGRST116" || error.code === "P0002" ? 404 : 500;
    throw new ApiError(status, error.message, error.details);
  }
  return data;
}

async function readPages(build: (from: number, to: number) => PromiseLike<{
  data: unknown; error: DbError | null;
}>): Promise<DbRow[]> {
  const rows: DbRow[] = [];
  for (;;) {
    const page = asRows(await checked(build(rows.length, rows.length + 499)));
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}

function asRow(value: unknown): DbRow {
  return value as DbRow;
}

function asRows(value: unknown): DbRow[] {
  return (value ?? []) as DbRow[];
}
const number = (value: unknown, fallback = 0) =>
  typeof value === "number" ? value : fallback;
const text = (value: unknown, fallback = "") =>
  typeof value === "string" ? value : fallback;
const nullableText = (value: unknown) =>
  typeof value === "string" ? value : null;
const bool = (value: unknown) => value === true || value === 1;


function unsupported(message: string): never {
  return fail(`This operation is not supported by the supplied Supabase schema/RLS: ${message}`);
}

// Share profile reads only within the same short-lived session cache.
const profileReads = new Map<string, Promise<DbRow>>();
async function currentProfile(): Promise<DbRow> {
  const { data, error } = await getSupabase().auth.getSession();
  if (error) throw new ApiError(503, error.message);
  if (!data.session) throw new ApiError(401, "يجب تسجيل الدخول");
  const key = data.session.access_token;
  const pending = profileReads.get(key);
  if (pending) return pending;
  // Expire the shared promise too, so a retry cannot join a stalled read.
  const request = withLoadTimeout(loadProfile(data.session.user.id)).then((row) => {
    // Short-lived routing hint only. PostgreSQL rechecks permissions on each request.
    setTimeout(() => profileReads.delete(key), 30_000);
    return row;
  }, (error) => {
    profileReads.delete(key);
    throw error;
  });
  profileReads.set(key, request);
  return request;
}

export async function currentMosqueId(): Promise<number> {
  const profile = await currentProfile();
  const selected = getSelectedMosqueId();
  return profile.role === "SUPER_ADMIN" && typeof selected === "number"
    ? selected : number(profile.mosque_id);
}

async function loadProfile(authId: string): Promise<DbRow> {
  const profile = await checked(
    getSupabase().from("users").select(
      "id,mosque_id,name,username,phone_number,country_code,role,admin_scope,is_active",
    ).eq("auth_user_id", authId).maybeSingle(),
  );
  if (!profile) throw new ApiError(403, "لا يوجد حساب تطبيق مرتبط بمستخدم المصادقة");
  return asRow(profile);
}

const pendingAuth = new WeakMap<DbRow, Promise<AuthUser>>();

async function currentAuthUser(): Promise<AuthUser> {
  const profile = await currentProfile();
  const pending = pendingAuth.get(profile);
  if (pending) return pending;
  const request = withLoadTimeout(buildAuthUser(profile)).finally(() => pendingAuth.delete(profile));
  pendingAuth.set(profile, request);
  return request;
}

async function buildAuthUser(profile: DbRow): Promise<AuthUser> {
  const id = number(profile.id);
  const mosqueId = number(profile.mosque_id, 1);
  const teacher = profile.role === "TEACHER";
  const [mosque, departments, assignments, primaryHalaqat] = await Promise.all([
    checked(getSupabase().from("mosques").select("id,name,slug,logo_url,is_active").eq("id", mosqueId).maybeSingle()),
    checked(getSupabase().from("user_departments").select("department").eq("user_id", id)),
    teacher ? checked(getSupabase().from("teacher_halaqat").select("halaqat(id,name)").eq("user_id", id)) : [],
    teacher ? checked(getSupabase().from("halaqat").select("id,name").eq("teacher_id", id).order("sort_order").order("name")) : [],
  ]);
  const primaryRows = asRows(primaryHalaqat);
  const halaqat = asRows(assignments).map(row => asRow(row.halaqat)).filter(Boolean);
  const mergedHalaqat = primaryRows.length
    ? [...primaryRows, ...halaqat.filter((row) => !primaryRows.some((primaryRow) => primaryRow.id === row.id))]
    : halaqat;
  const isTeacher = profile.role === "TEACHER";
  const primary = isTeacher ? primaryRows[0] ?? halaqat[0] ?? null : null;
  if (!mosque) throw new ApiError(403, "تعذر الوصول إلى جامع الحساب");
  const mosqueRow = asRow(mosque);
  return {
    id,
    name: text(profile.name),
    phone_number: nullableText(profile.phone_number),
    country_code: text(profile.country_code, "963"),
    role: text(profile.role, "TEACHER") as Role,
    adminScope: text(profile.admin_scope, "MOSQUE") as AdminScope,
    mosqueId,
    mosque: {
      id: number(mosqueRow.id, mosqueId),
      name: text(mosqueRow.name),
      slug: text(mosqueRow.slug),
      logoUrl: nullableText(mosqueRow.logo_url),
      isActive: bool(mosqueRow.is_active),
    },
    departments: asRows(departments).map((row) => text(row.department) as Department),
    halaqa_id: primary ? number(primary.id) : null,
    halaqa_name: primary ? text(primary.name) : null,
    halaqat: isTeacher ? mergedHalaqat.map((row) => ({ id: number(row.id), name: text(row.name) })) : [],
  };
}

function camelMosque(row: DbRow): PublicMosque {
  return {
    id: number(row.id),
    name: text(row.name),
    slug: text(row.slug),
    logoUrl: nullableText(row.logo_url),
    isActive: bool(row.is_active),
  };
}

function camelHalaqa(row: DbRow): Halaqa {
  return {
    id: number(row.id),
    name: text(row.name),
    teacherId: typeof row.teacher_id === "number" ? row.teacher_id : null,
    teacher: text(row.teacher_name),
    stage: nullableText(row.stage) as HalaqaStage | null,
    department: nullableText(row.department) as Department | null,
    scheduleTime: nullableText(row.schedule_time),
    location: nullableText(row.location),
    isActive: bool(row.is_active) ? 1 : 0,
    sortOrder: number(row.sort_order),
    students: number(row.student_count),
  };
}

function camelStudent(row: DbRow): Student {
  const halaqa = asRow(row.halaqat);
  const year = row.birth_year ?? text(row.birth_date).slice(0, 4);
  return {
    id: number(row.id),
    code: text(row.code),
    name: text(row.name),
    halaqaId: typeof row.halaqa_id === "number" ? row.halaqa_id : null,
    halaqa: text(row.halaqa_name ?? halaqa?.name),
    birthYear: year && isValidBirthYear(String(year)) ? Number(year) : null,
    studentPhone: nullableText(row.student_phone),
    parentPhone: nullableText(row.parent_phone),
    avatarUrl: nullableText(row.avatar_url),
    points: number(row.points),
    status: text(row.status, "active") as StudentStatus,
    isActive: bool(row.is_active) ? 1 : 0,
    createdAt: text(row.created_at),
    mosqueId: number(row.mosque_id),
  };
}

async function handleDemoApiRequest(...args: Parameters<typeof import("../../demo/demoApi").handleDemoApiRequest>) {
  const demo = await import("../../demo/demoApi");
  return demo.handleDemoApiRequest(...args);
}

async function request<T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  query: Query = {},
): Promise<T> {
  if (isDemoMode()) {
    return await handleDemoApiRequest(method, path, body, query) as T;
  }
  return await supabaseRequest(method, path, body, query) as T;
}

const get = <T>(path: string, query?: Query) =>
  withLoadTimeout(request<T>("GET", path, undefined, query));
const post = <T>(path: string, body?: unknown, query?: Query) => request<T>("POST", path, body, query);
const patch = <T>(path: string, body?: unknown, query?: Query) => request<T>("PATCH", path, body, query);
const put = <T>(path: string, body?: unknown, query?: Query) => request<T>("PUT", path, body, query);
const del = <T>(path: string, query?: Query) => request<T>("DELETE", path, undefined, query);

async function supabaseRequest(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  rawBody?: unknown,
  query: Query = {},
): Promise<unknown> {
  const db = getSupabase();
  const body = (rawBody ?? {}) as DbRow;
  const parts = path.split("?")[0].split("/").filter(Boolean);
  const id = Number(parts[1]);

  if (parts[0] === "auth") {
    if (parts[1] === "request-otp" || parts[1] === "verify-otp") {
      return unsupported("the OTP table has RLS enabled, no client policies, and no SMS provider");
    }
    if (parts[1] === "login" || parts[1] === "me") {
      return { user: await currentAuthUser() };
    }
  }

  const publicFajrBoard = parts[0] === "fajr" && parts[1] === "leaderboard" && typeof query.slug === "string";
  if (parts[0] !== "mosques" && !publicFajrBoard) {
    const saved = getSelectedMosqueId();
    const selection = saved !== null && (await currentProfile()).role === "SUPER_ADMIN" ? saved : null;
    const allRead = method === "GET" && (
      (parts[0] === "students" && parts.length === 1) ||
      (parts[0] === "awqaf" && parts.length === 1) ||
      parts[0] === "statistics" ||
      (parts[0] === "reports" && parts[1] === "leaderboard")
    );
    if (typeof query.mosqueId !== "number") {
      if (typeof selection === "number") query = { ...query, mosqueId: selection };
      else if (selection !== "all" || !allRead) {
        const profile = await currentProfile();
        query = { ...query, mosqueId: number(profile.mosque_id, 1) };
      }
    }
    if (typeof query.mosqueId === "number") {
      const targetId = parts[0] === "attendance" && parts[1] === "sessions"
        ? Number(parts[2])
        : Number(parts[1]);
      if (Number.isSafeInteger(targetId) && targetId > 0 && method !== "POST" && method !== "GET") {
        const table = ({
          halaqat: "halaqat",
          students: "students",
          attendance: "attendance_sessions",
          assignments: "assignments",
          recitations: "recitations",
          awqaf: "awqaf_records",
          users: "users",
        } as Record<string, string>)[parts[0]];
        if (table) {
          const scoped = await checked(db.from(table).select("id")
            .eq("id", targetId).eq("mosque_id", number(query.mosqueId)).maybeSingle());
          if (!scoped) throw new ApiError(404, "السجل غير موجود في الجامع المحدد");
        }
      }
    }
  }

  if (parts[0] === "mosques") {
    if (parts[1] === "public" && method === "GET") {
      const row = await checked(db.from("mosques").select("id,name,slug,logo_url,is_active")
        .eq("slug", decodeURIComponent(parts[2] ?? "")).eq("is_active", true).maybeSingle());
      if (!row) throw new ApiError(404, "الجامع غير موجود");
      return { mosque: camelMosque(asRow(row)) };
    }
    if (parts.length === 1 && method === "GET") {
      const rows = asRows(await checked(db.from("mosques")
        .select("id,name,slug,logo_url,is_active,students(count)")
        .eq("students.is_active", true).eq("students.status", "active")
        .order("id")));
      const activeUsers = asRows(await checked(db.from("users")
        .select("id,mosque_id,is_active").eq("is_active", true)));
      const userCounts = new Map<number, number>();
      for (const row of activeUsers) {
        const mosqueId = number(row.mosque_id);
        if (mosqueId > 0) userCounts.set(mosqueId, (userCounts.get(mosqueId) ?? 0) + 1);
      }
      const data: MosqueSummary[] = rows.map((row) => ({
        ...camelMosque(row),
        studentCount: number(asRows(row.students)[0]?.count),
        userCount: userCounts.get(number(row.id)) ?? 0,
      }));
      return { data };
    }
    if (parts.length === 1 && method === "POST") {
      if ((await currentProfile()).role !== "SUPER_ADMIN") throw new ApiError(403, "لا تملك صلاحية إنشاء جامع");
      const logo = text(body.logoUrl);
      const mosque = asRow(await checked(db.from("mosques").insert({
        name: body.name, slug: body.slug, is_active: true,
        logo_url: logo.startsWith("data:image/") ? await uploadImageToCloudinary(logo) : logo || null,
      }).select("id,name,slug,logo_url,is_active").single()));
      const mosqueId = number(mosque.id);
      try {
        await checked(db.from("tribe_flag_settings").insert({ mosque_id: mosqueId }));
        await adminUsers("create", undefined, {
          name: body.adminName, password: body.adminPassword, role: "ADMIN", adminScope: "MOSQUE",
        }, mosqueId);
      } catch (error) {
        // A linked profile prevents deletion via FK if the function succeeded but its response was lost.
        const rollback = await db.from("mosques").delete().eq("id", mosqueId);
        if (rollback.error) throw new ApiError(500, "تحقق من الجامع وحساب المدير قبل إعادة المحاولة");
        throw error;
      }
      return { data: camelMosque(mosque) };
    }
    if (parts.length === 3 && parts[2] === "settings") {
      return mosqueSettings(Number(parts[1]), method, body);
    }
    if (parts.length === 2 && parts[1] !== "public") {
      const mosqueId = Number(parts[1]);
      if (method === "PATCH") {
        const changes: DbRow = {};
        if ("name" in body) changes.name = body.name;
        if ("slug" in body) changes.slug = body.slug;
        if ("logoUrl" in body) {
          const logo = text(body.logoUrl);
          changes.logo_url = logo.startsWith("data:image/")
            ? await uploadImageToCloudinary(logo)
            : body.logoUrl;
        }
        if ("isActive" in body) changes.is_active = body.isActive;
        const row = await checked(db.from("mosques").update(changes).eq("id", mosqueId).select("*").single());
        return { data: camelMosque(asRow(row)) };
      }
    }
  }
  return routeTables(method, parts, id, body, query);
}

async function mosqueSettings(id: number, method: string, body: DbRow): Promise<unknown> {
  const db = getSupabase();
  const fields = {
    attendancePresent: "points_attendance",
    recitationExcellent: "points_recitation_excellent",
    recitationGood: "points_recitation_good",
    recitationNeeds: "points_recitation_needs",
    recitationMin: "points_recitation_min",
    fajrPerPrayer: "points_fajr_prayer",
    awqafPerJuz: "points_awqaf_juz",
    assignmentDone: "points_assignment",
    studentBoardEnabled: "student_board_enabled",
    studentBoardPausedMessage: "student_board_paused_message",
    quickAddReasons: "quick_add_reasons",
    quickDeductReasons: "quick_deduct_reasons",
  } as const;
  if (method === "PATCH") {
    const update: DbRow = {};
    for (const [key, column] of Object.entries(fields)) {
      if (key in body) {
        update[column] = key === "quickAddReasons" || key === "quickDeductReasons"
          ? JSON.stringify(body[key])
          : body[key];
      }
    }
    const row = asRow(await checked(db.from("mosques").update(update).eq("id", id).select("*").single()));
    return { data: mapSettings(row) };
  }
  const row = asRow(await checked(db.from("mosques").select("*").eq("id", id).single()));
  return { data: mapSettings(row) };
}

function mapSettings(row: DbRow): MosqueSettings {
  const parseReasons = (value: unknown) => {
    if (Array.isArray(value)) return value as string[];
    if (typeof value !== "string" || !value.trim()) return [];
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed as string[] : value.split("\n").filter(Boolean);
    } catch {
      return value.split("\n").filter(Boolean);
    }
  };
  return {
    attendancePresent: number(row.points_attendance),
    recitationExcellent: number(row.points_recitation_excellent),
    recitationGood: number(row.points_recitation_good),
    recitationNeeds: number(row.points_recitation_needs),
    recitationMin: number(row.points_recitation_min),
    fajrPerPrayer: number(row.points_fajr_prayer),
    awqafPerJuz: number(row.points_awqaf_juz),
    assignmentDone: number(row.points_assignment),
    studentBoardEnabled: bool(row.student_board_enabled),
    studentBoardPausedMessage: text(row.student_board_paused_message),
    quickAddReasons: parseReasons(row.quick_add_reasons),
    quickDeductReasons: parseReasons(row.quick_deduct_reasons),
  };
}

function missingStudentRoster(error: DbError) {
  return error.code === "PGRST205" || error.code === "42P01" ||
    (/\bstudent_roster\b/i.test(error.message) &&
      /could not find|does not exist|schema cache/i.test(error.message));
}

// During rollout a pre-012 database still requires a DATE. Only retry a missing
// column error, which PostgREST returns before executing the write.
async function writeStudent(
  fields: DbRow,
  write: (values: DbRow) => PromiseLike<DbResult<unknown>>,
) {
  const result = await write(fields);
  const { error } = result;
  if (error?.code === "PGRST204" && error.message.includes("'birth_year'") && "birth_year" in fields) {
    const { birth_year, ...rest } = fields;
    return asRow(await checked(write({ ...rest, birth_date: birth_year == null ? null : `${birth_year}-01-01` })));
  }
  return asRow(await checked(result));
}

// Prevent an archived day from being presented as a new attendance sheet.
// The database independently enforces the date restriction on writes.
async function checkSeason(mosqueId: number | null, date: string) {
  if (!mosqueId || !date) return;
  const closed = await checked(getSupabase().rpc("rpc_is_season_closed", {
    p_mosque_id: mosqueId, p_date: date.length === 7 ? date + "-01" : date,
  }));
  if (closed) throw new ApiError(409, "السنة الدراسية مغلقة", "season_closed");
}

async function routeTables(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  parts: string[],
  id: number,
  body: DbRow,
  query: Query,
): Promise<unknown> {
  const db = getSupabase();
  const route = parts[0];
  const date = text(query.date) || today();
  const mosqueId = typeof query.mosqueId === "number" ? query.mosqueId : null;
  if (method === "GET" && (
    (route === "fajr" && parts.length === 1) ||
    ((route === "attendance" || route === "assignments") && parts[1] === "halaqat") ||
    (route === "reports" && parts[1] === "halaqat" && parts[3] === "daily")
  )) await checkSeason(mosqueId, date);
  const limit = Math.max(1, Math.min(500, number(query.limit, 50)));
  const offset = Math.max(0, number(query.offset));
  const page = (rows: unknown, total: number) => ({
    data: asRows(rows).map(camelStudent),
    meta: { total, limit, offset },
  });

  if (route === "halaqat") {
    if (parts.length === 1 && method === "GET") {
      let builder = db.from("halaqat").select("id,name,teacher_id,stage,department,schedule_time,location,is_active,sort_order,students(count),teacher:users!halaqat_teacher_id_fkey(name)").order("sort_order").order("name");
      if (query.active !== undefined) builder = builder.eq("is_active", query.active === true || query.active === "true");
      if (mosqueId !== null) builder = builder.eq("mosque_id", mosqueId);
      if (query.mine === true || query.mine === "true") {
        const user = await currentProfile();
        const [assigned, primary] = await Promise.all([
          checked(db.from("teacher_halaqat").select("halaqa_id").eq("user_id", number(user.id))),
          checked(db.from("halaqat").select("id").eq("teacher_id", number(user.id))),
        ]);
        const ids = Array.from(new Set([
          ...asRows(assigned).map((item) => number(item.halaqa_id)),
          ...asRows(primary).map((item) => number(item.id)),
        ]));
        if (!ids.length) return { data: [] };
        builder = builder.in("id", ids);
      }
      const rows = await readPages((from, to) => builder.range(from, to));
      return { data: rows.map((row) => camelHalaqa({
        ...row,
        student_count: asRows(row.students)[0]?.count ?? 0,
        teacher_name: asRow(row.teacher)?.name,
      })) };
    }
    if (parts[1] === "order" && method === "PATCH") {
      const ids = Array.isArray(body.ids) ? body.ids as number[] : [];
      const ordered = await checked(db.rpc("rpc_order_halaqat", { p_mosque_id: mosqueId, p_ids: ids }));
      return { data: { ordered } };
    }
    if (parts.length === 1 && method === "POST") {
      const user = await currentProfile();
      const insert: DbRow = {
        mosque_id: mosqueId ?? number(user.mosque_id, 1),
        name: body.name,
        teacher_id: body.teacher_id ?? null,
        stage: body.stage ?? null,
        department: body.department ?? null,
        schedule_time: body.schedule_time ?? null,
        location: body.location ?? null,
      };
      const row = asRow(await checked(db.from("halaqat").insert(insert).select("*").single()));
      return { data: camelHalaqa(row) };
    }
    if (parts.length === 2 && method === "GET") {
      let getQuery = db.from("halaqat").select("*,teacher:users!halaqat_teacher_id_fkey(name)").eq("id", id);
      if (mosqueId !== null) getQuery = getQuery.eq("mosque_id", mosqueId);
      const row = asRow(await checked(getQuery.single()));
      return { data: camelHalaqa({ ...row, teacher_name: asRow(row.teacher)?.name }) };
    }
    if (parts.length === 3 && parts[2] === "students" && method === "GET") {
      let studentsQuery = db.from("students")
        .select("id,code,name,points,avatar_url,recitations(recited_at,page_number)")
        .eq("halaqa_id", id).eq("is_active", true).eq("status", "active")
        .order("name").order("id")
        .order("recited_at", { referencedTable: "recitations", ascending: false })
        .order("id", { referencedTable: "recitations", ascending: false })
        .limit(1, { referencedTable: "recitations" });
      if (mosqueId !== null) studentsQuery = studentsQuery.eq("mosque_id", mosqueId);
      const rows = await readPages((from, to) => studentsQuery.range(from, to));
      return { data: rows.map((row) => {
        const last = asRows(row.recitations)[0];
        return {
          id: number(row.id), code: text(row.code), name: text(row.name),
          points: number(row.points), avatarUrl: nullableText(row.avatar_url),
          lastRecitation: nullableText(last?.recited_at), lastPage: typeof last?.page_number === "number" ? last.page_number : null,
        } satisfies HalaqaStudent;
      }).sort(compareStudentNames) };
    }
    if (parts.length === 2 && method === "PATCH") {
      const update: DbRow = {};
      for (const field of ["name", "teacher_id", "stage", "department", "schedule_time", "location", "is_active"]) {
        if (field in body) update[field] = body[field];
      }
      let updateQuery = db.from("halaqat").update(update).eq("id", id);
      if (mosqueId !== null) updateQuery = updateQuery.eq("mosque_id", mosqueId);
      const row = asRow(await checked(updateQuery.select("*").single()));
      return { data: camelHalaqa(row) };
    }
    if (parts.length === 2 && method === "DELETE") {
      if (typeof query.reassignTo === "number") {
        let reassign = db.from("students").update({ halaqa_id: query.reassignTo }).eq("halaqa_id", id);
        if (mosqueId !== null) reassign = reassign.eq("mosque_id", mosqueId);
        await checked(reassign);
      }
      let deleteQuery = db.from("halaqat").delete().eq("id", id);
      if (mosqueId !== null) deleteQuery = deleteQuery.eq("mosque_id", mosqueId);
      await checked(deleteQuery);
      return undefined;
    }
  }

  if (route === "students") {
    if (parts.length === 1 && method === "GET") {
      const readRoster = (useView: boolean) => {
        // Both queries run as the caller. Order the parent rows before pagination.
        const builder = useView
          ? db.from("student_roster").select("*", { count: "exact" })
              .order("halaqa_sort_order").order("halaqa_name")
          : db.from("students").select("*,halaqat(name,sort_order)", { count: "exact" })
              .order("halaqat(sort_order)").order("halaqat(name)");
        builder.order("halaqa_id").order("name").order("id").eq("is_active", true);
        if (mosqueId !== null) builder.eq("mosque_id", mosqueId);
        if (typeof query.halaqaId === "number") builder.eq("halaqa_id", query.halaqaId);
        if (query.status !== "all") builder.eq("status", query.status ?? "active");
        if (typeof query.search === "string" && query.search.trim()) {
          const term = query.search.trim().replace(/[,%()]/g, "");
          builder.or(`name.ilike.%${term}%,code.ilike.%${term}%`);
        }
        return builder.range(offset, offset + limit - 1);
      };
      let result = await readRoster(true);
      if (result.error && missingStudentRoster(result.error)) {
        console.warn("public.student_roster unavailable. Reading students and halaqat directly.", result.error.code);
        result = await readRoster(false);
      }
      const { data, error, count } = result;
      if (error) throw new ApiError(error.code === "42501" ? 403 : 500, error.message, error.details);
      return page(data, count ?? 0);
    }
    if (parts.length === 1 && method === "POST") {
      const user = await currentProfile();
      if (typeof body.halaqa_id !== "number") throw new Error("A student must belong to a halaqa.");
      const row = await writeStudent({
        mosque_id: typeof query.mosqueId === "number"
          ? query.mosqueId
          : typeof getSelectedMosqueId() === "number"
            ? getSelectedMosqueId()
            : number(user.mosque_id, 1),
        code: body.code ?? `STU-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        name: body.name,
        halaqa_id: body.halaqa_id,
        birth_year: body.birth_year ?? null,
        student_phone: body.student_phone ?? null,
        parent_phone: body.parent_phone ?? null,
      }, values => db.from("students").insert(values).select("*,halaqat(name)").single());
      return { data: camelStudent(row) };
    }
    if (parts.length === 2 && method === "GET") return studentProfile(id, mosqueId);
    if (parts.length === 2 && method === "PATCH") {
      const update: DbRow = {};
      for (const field of ["name", "halaqa_id", "birth_year", "student_phone", "parent_phone", "is_active", "status"]) {
        if (field in body) update[field] = body[field];
      }
      const row = await writeStudent(update, values => {
        let updateQuery = db.from("students").update(values).eq("id", id);
        if (mosqueId !== null) updateQuery = updateQuery.eq("mosque_id", mosqueId);
        return updateQuery.select("*,halaqat(name)").single();
      });
      return { data: camelStudent(row) };
    }
    if (parts.length === 2 && method === "DELETE") {
      if (query.hard === true) {
        let deleteQuery = db.from("students").delete().eq("id", id);
        if (mosqueId !== null) deleteQuery = deleteQuery.eq("mosque_id", mosqueId);
        await checked(deleteQuery);
      } else {
        let updateQuery = db.from("students").update({ is_active: false }).eq("id", id);
        if (mosqueId !== null) updateQuery = updateQuery.eq("mosque_id", mosqueId);
        await checked(updateQuery);
      }
      return undefined;
    }
    if (parts[2] === "status" && method === "PATCH") {
      let updateQuery = db.from("students").update({ status: body.status }).eq("id", id);
      if (mosqueId !== null) updateQuery = updateQuery.eq("mosque_id", mosqueId);
      const row = asRow(await checked(updateQuery.select("*,halaqat(name)").single()));
      return { data: camelStudent(row) };
    }
    if (parts[2] === "avatar" && method === "POST") {
      const avatarUrl = await uploadImageToCloudinary(text(body.data));
      let updateQuery = db.from("students").update({ avatar_url: avatarUrl }).eq("id", id);
      if (mosqueId !== null) updateQuery = updateQuery.eq("mosque_id", mosqueId);
      const row = asRow(await checked(updateQuery.select("*,halaqat(name)").single()));
      return { data: camelStudent(row) };
    }
    if (parts[2] === "avatar" && method === "DELETE") {
      let updateQuery = db.from("students").update({ avatar_url: null }).eq("id", id);
      if (mosqueId !== null) updateQuery = updateQuery.eq("mosque_id", mosqueId);
      const row = asRow(await checked(updateQuery.select("*,halaqat(name)").single()));
      return { data: camelStudent(row) };
    }
    if (parts[2] === "transfer" && method === "POST") {
      let updateQuery = db.from("students").update({ halaqa_id: body.halaqa_id }).eq("id", id);
      if (mosqueId !== null) updateQuery = updateQuery.eq("mosque_id", mosqueId);
      const row = asRow(await checked(updateQuery.select("*,halaqat(name)").single()));
      return { data: camelStudent(row) };
    }
    if (parts[1] === "bulk-transfer" && method === "POST") {
      const studentIds = Array.isArray(body.studentIds) ? body.studentIds as number[] : [];
      const halaqaId = number(body.newHalaqaId);
      let updateQuery = db.from("students").update({ halaqa_id: halaqaId }).in("id", studentIds);
      if (mosqueId !== null) updateQuery = updateQuery.eq("mosque_id", mosqueId);
      const rows = asRows(await checked(updateQuery.select("*,halaqat(name)")));
      return { data: rows.map(camelStudent), meta: { moved: rows.length, halaqaId } };
    }
    if (parts[2] === "points" && method === "GET") return studentPoints(id, limit, offset, mosqueId);
    if (parts[2] === "points" && method === "POST") return adjustPoints(id, body, mosqueId);
  }

  if (route === "attendance") {
    if (parts[1] === "halaqat" && method === "GET") return attendanceSheet(Number(parts[2]), date, mosqueId);
    if (parts[1] === "sessions" && parts.length === 2 && method === "GET") return attendanceSessions(query, limit, offset);
    if (parts[1] === "sessions" && parts.length === 3 && method === "GET") return attendanceSession(Number(parts[2]), mosqueId);
    if (parts[1] === "sessions" && parts.length === 5 && method === "PATCH") return setAttendanceStatus(Number(parts[2]), Number(parts[4]), text(body.status) as AttendanceStatus, mosqueId);
    if (parts[1] === "sessions" && parts.length === 5 && method === "DELETE") {
      await revertPoints("attendance", Number(parts[2]), mosqueId, Number(parts[4]));
      let removeEntry = db.from("attendance_entries").delete().eq("session_id", Number(parts[2])).eq("student_id", Number(parts[4]));
      if (mosqueId !== null) removeEntry = removeEntry.eq("mosque_id", mosqueId);
      await checked(removeEntry);
      return undefined;
    }
    if (parts[1] === "sessions" && parts.length === 3 && method === "DELETE") {
      await revertPoints("attendance", Number(parts[2]), mosqueId);
      let removeSession = db.from("attendance_sessions").delete().eq("id", Number(parts[2]));
      if (mosqueId !== null) removeSession = removeSession.eq("mosque_id", mosqueId);
      await checked(removeSession);
      return undefined;
    }
    if (parts.length === 1 && method === "POST") return saveAttendance(body, mosqueId);
  }

  if (route === "fajr") {
    if (parts.length === 1 && method === "GET") return fajrAttendance(date, query, mosqueId);
    if (parts[1] === "toggle" && method === "POST") return toggleFajr(body, mosqueId);
    if (parts[1] === "leaderboard" && method === "GET") return fajrLeaderboard(date, query, mosqueId);
  }

  if (route === "assignments") {
    if (parts[1] === "halaqat" && method === "GET") return assignmentSheet(Number(parts[2]), date, mosqueId);
    if (parts.length === 1 && method === "POST") return saveAssignment(body, mosqueId);
    if (parts.length === 1 && method === "GET") return listAssignments(query, limit, offset);
    if (parts.length === 2 && method === "GET") return assignmentRecord(id, mosqueId);
    if (parts.length === 2 && method === "DELETE") {
      await checked(db.rpc("rpc_remove_assignment", { p_mosque_id: mosqueId, p_id: id }));
      return undefined;
    }
  }

  if (route === "recitations") {
    if (parts.length === 1 && method === "GET") return listRecitations(query, limit, offset);
    if (parts.length === 2 && method === "GET") return recitation(id, mosqueId);
    if (parts.length === 1 && method === "POST") return saveRecitation(body, mosqueId);
    if (parts.length === 2 && method === "PATCH") return updateRecitation(id, body, mosqueId);
    if (parts.length === 2 && method === "DELETE") {
      await revertPoints("recitation", id, mosqueId);
      let removeRecitation = db.from("recitations").delete().eq("id", id);
      if (mosqueId !== null) removeRecitation = removeRecitation.eq("mosque_id", mosqueId);
      await checked(removeRecitation);
      return undefined;
    }
  }

  if (route === "awqaf") {
    if (parts.length === 1 && method === "GET") return listAwqaf(query);
    if (parts.length === 2 && method === "GET") return getAwqaf(id, mosqueId);
    if (parts.length === 1 && method === "POST") return saveAwqaf(body, mosqueId);
    if (parts.length === 2 && method === "PATCH") return updateAwqaf(id, body, mosqueId);
    if (parts.length === 2 && method === "DELETE") {
      await requireAwqafAdmin();
      await revertPoints("awqaf", id, mosqueId);
      let removeRecord = db.from("awqaf_records").delete().eq("id", id);
      if (mosqueId !== null) removeRecord = removeRecord.eq("mosque_id", mosqueId);
      await checked(removeRecord);
      return undefined;
    }
  }

  if (route === "users") {
    if (parts.length === 1 && method === "GET") return listUsers(query, mosqueId);
    if (parts.length === 3 && parts[2] === "halaqat" && method === "GET") return userHalaqat(id, mosqueId);
    if (parts.length === 3 && parts[2] === "halaqat" && method === "PUT") {
      return assignUserHalaqat(id, body.halaqaIds, mosqueId);
    }
    if (parts.length >= 2 && ["POST", "PATCH", "PUT", "DELETE"].includes(method)) {
      return unsupported("the policies grant no INSERT/UPDATE/DELETE access to users, and auth.admin is not available to browser clients");
    }
  }

  if (route === "reports" || route === "statistics") {
    if (route === "reports") {
      if (parts[1] === "leaderboard" && method === "GET") return reportLeaderboard(query);
      if (parts[1] === "dashboard" && method === "GET") return reportDashboard(date, mosqueId);
      if (parts[1] === "halaqat" && parts[3] === "daily" && method === "GET") {
        return reportDailyHalaqa(Number(parts[2]), date, mosqueId);
      }
      if (parts[1] === "halaqat" && parts.length === 3 && method === "GET") return reportHalaqa(Number(parts[2]), query, mosqueId);
      if (parts[1] === "students" && parts.length === 3 && method === "GET") return reportStudent(Number(parts[2]), query, mosqueId);
    }
    if (route === "statistics" && parts[1] === "dashboard" && method === "GET") {
      return statisticsDashboard(query, mosqueId);
    }
    return unsupported(`${method} ${pathFromParts(parts)} is not a supported report operation`);
  }
  return unsupported(`${method} ${pathFromParts(parts)} has no matching table operation`);
}

async function reportLeaderboard(query: Query): Promise<unknown> {
  return checked(getSupabase().rpc("rpc_reports_leaderboard", {
    p_mosque_id: typeof query.mosqueId === "number" ? query.mosqueId : null,
    p_type: text(query.type, "points"),
    p_halaqa_id: typeof query.halaqaId === "number" ? query.halaqaId : null,
    p_department: typeof query.department === "string" ? query.department : null,
    p_from: text(query.from) || null,
    p_to: text(query.to) || null,
    p_limit: typeof query.limit === "number" ? query.limit : null,
  }));
}

async function reportDashboard(date: string, mosqueId: number | null): Promise<{ data: DashboardStats }> {
  const data = await checked(getSupabase().rpc("rpc_home_dashboard", {
    p_mosque_id: mosqueId, p_date: date,
  }));
  return { data: data as DashboardStats };
}

async function reportDailyHalaqa(id: number, date: string, mosqueId: number | null): Promise<unknown> {
  const db = getSupabase();
  let halaqaQuery = db.from("halaqat").select("id,name,department,teacher_id,teacher:users!halaqat_teacher_id_fkey(name)").eq("id", id);
  if (mosqueId !== null) halaqaQuery = halaqaQuery.eq("mosque_id", mosqueId);
  const halaqa = asRow(await checked(halaqaQuery.maybeSingle()));
  if (!halaqa?.id) throw new ApiError(404, "الحلقة غير موجودة");
  const teacher = halaqa.teacher;
  let studentsQuery = db.from("students").select("id,name").eq("halaqa_id", id).eq("status", "active").eq("is_active", true).order("name");
  let sessionQuery = db.from("attendance_sessions").select("id").eq("halaqa_id", id).eq("date", date);
  let recitationsQuery = db.from("recitations").select("student_id,type,page_number,to_page,surah_number,rating").eq("halaqa_id", id).eq("recited_at", date);
  if (mosqueId !== null) {
    studentsQuery = studentsQuery.eq("mosque_id", mosqueId);
    sessionQuery = sessionQuery.eq("mosque_id", mosqueId);
    recitationsQuery = recitationsQuery.eq("mosque_id", mosqueId);
  }
  const nextDay = new Date(Date.parse(date + "T00:00:00Z") + 86_400_000).toISOString();
  let pointsQuery = db.from("point_transactions")
    .select("student_id,delta,reason,kind,students!inner(halaqa_id)")
    .eq("students.halaqa_id", id).gte("created_at", date + "T00:00:00Z").lt("created_at", nextDay);
  let completionsQuery = db.from("student_assignments")
    .select("student_id,assignments!inner(title,date,halaqa_id)")
    .eq("assignments.date", date).eq("assignments.halaqa_id", id);
  if (mosqueId !== null) {
    pointsQuery = pointsQuery.eq("mosque_id", mosqueId);
    completionsQuery = completionsQuery.eq("mosque_id", mosqueId).eq("assignments.mosque_id", mosqueId);
  }
  const [students, session, recitations, transactions, completions] = await Promise.all([
    checked(studentsQuery), checked(sessionQuery.maybeSingle()),
    checked(recitationsQuery), checked(pointsQuery), checked(completionsQuery),
  ]);
  const points = asRows(transactions);
  const titles = new Map(asRows(completions).map((row) => [row.student_id, asRow(row.assignments)?.title]));
  const sessionId = session ? number(asRow(session).id) : null;
  const entries = sessionId !== null
    ? asRows(await checked(db.from("attendance_entries").select("student_id,status").eq("session_id", sessionId)))
    : [];
  const manualPoints = points.filter((row) => row.kind === "manual");
  const recitationRows = asRows(recitations);
  return {
    data: {
      halaqa: { id, name: text(halaqa.name), teacher: text(asRow(teacher)?.name), department: nullableText(halaqa.department) as Department | null },
      date, recorded: sessionId !== null,
      students: asRows(students).map((student) => {
        const studentId = number(student.id);
        const studentManual = manualPoints.filter((row) => row.student_id === studentId);
        return {
          id: studentId, name: text(student.name),
          status: nullableText(entries.find((row) => row.student_id === studentId)?.status) as AttendanceStatus | null,
          points: points.filter((row) => row.student_id === studentId).reduce((sum, row) => sum + number(row.delta), 0),
          participation: studentManual.reduce((sum, row) => sum + number(row.delta), 0),
          participationEntries: studentManual.map((row) => ({ studentId, delta: number(row.delta), reason: nullableText(row.reason) })),
          recitations: recitationRows.filter((row) => row.student_id === studentId).map((row) => ({
            studentId, type: text(row.type) as RecitationType, pageNumber: number(row.page_number),
            toPage: typeof row.to_page === "number" ? row.to_page : null,
            surahNumber: typeof row.surah_number === "number" ? row.surah_number : null,
            rating: text(row.rating) as Rating,
          })),
          assignment: nullableText(titles.get(studentId)),
        };
      }).sort(compareStudentNames),
    } satisfies DailyReport,
  };
}

async function reportHalaqa(id: number, query: Query, mosqueId: number | null): Promise<unknown> {
  const daily = await reportDailyHalaqa(id, text(query.to, today()), mosqueId);
  const attendance = await attendanceSessions({ ...query, halaqaId: id, mosqueId: mosqueId ?? undefined }, 500, 0);
  return { data: { ...asRow(asRow(daily).data), sessions: asRow(attendance).data } };
}

async function reportStudent(id: number, query: Query, mosqueId: number | null): Promise<unknown> {
  const student = await studentProfile(id, mosqueId);
  const recitations = await listRecitations({ studentId: id, ...query, mosqueId: mosqueId ?? undefined }, 500, 0);
  const points = await studentPoints(id, 500, 0, mosqueId);
  return { data: { ...asRow(asRow(student).data), stats: asRow(student).stats, recitations: asRow(recitations).data, points: asRow(points).data } };
}

async function statisticsDashboard(query: Query, mosqueId: number | null): Promise<{ data: StatisticsDashboard }> {
  const data = await checked(getSupabase().rpc("rpc_statistics_seasons", {
    p_mosque_id: mosqueId,
    p_department: query.department || null,
  }));
  return { data: data as StatisticsDashboard };
}

function pathFromParts(parts: string[]): string {
  return `/${parts.join("/")}`;
}

async function studentProfile(id: number, mosqueId: number | null): Promise<unknown> {
  const db = getSupabase();
  let studentQuery = db.from("students").select("*,halaqat(name)").eq("id", id);
  if (mosqueId !== null) studentQuery = studentQuery.eq("mosque_id", mosqueId);
  const [row, result] = await Promise.all([
    checked(studentQuery.single()), checked(db.rpc("rpc_student_summary", { p_student_id: id })),
  ]);
  if (!result) throw new ApiError(404, "الطالب غير موجود");
  const stats = asRow(result);
  const attended = number(stats.attended);
  const entries = number(stats.entries);
  const student = camelStudent(asRow(row)) as StudentProfile;
  student.passed_awqaf_count = number(stats.passed);
  return {
    data: student,
    stats: {
      attendance: {
        sessions: number(stats.sessions),
        attended,
        rate: entries ? Math.round((attended / entries) * 100) : 0,
      },
      recitations: {
        total: number(stats.total),
        excellent: number(stats.excellent),
        lastDate: nullableText(stats.lastDate),
      },
    } satisfies StudentStats,
  };
}

async function studentPoints(id: number, limit: number, offset: number, mosqueId: number | null): Promise<unknown> {
  const db = getSupabase();
  let transactionsQuery = db.from("point_transactions")
    .select("id,delta,reason,kind,reference_id,created_at,users(name)", { count: "exact" })
    .eq("student_id", id).order("created_at", { ascending: false });
  if (mosqueId !== null) transactionsQuery = transactionsQuery.eq("mosque_id", mosqueId);
  const { data, error } = await transactionsQuery.range(offset, offset + limit - 1);
  if (error) throw new ApiError(500, error.message);
  const transactions: PointTransaction[] = asRows(data).map((row) => ({
    id: number(row.id), delta: number(row.delta), reason: nullableText(row.reason),
    kind: text(row.kind) as PointTransaction["kind"],
    referenceId: typeof row.reference_id === "number" ? row.reference_id : null,
    createdAt: text(row.created_at), createdBy: text(asRow(row.users)?.name),
  }));
  let studentQuery = db.from("students").select("points").eq("id", id);
  if (mosqueId !== null) studentQuery = studentQuery.eq("mosque_id", mosqueId);
  const student = asRow(await checked(studentQuery.single()));
  return { data: transactions, meta: { balance: number(student.points) } };
}

async function adjustPoints(id: number, body: DbRow, mosqueId: number | null): Promise<unknown> {
  const amount = Number(body.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new ApiError(400, "The points amount must be a positive integer.");
  }
  const operation = body.operation === "deduct" ? -1 : 1;
  const delta = amount * operation;
  const user = await currentProfile();
  const result = asRow(await checked(getSupabase().rpc("rpc_adjust_student_points", {
    p_student_id: id,
    p_mosque_id: mosqueId ?? number(user.mosque_id),
    p_delta: delta,
    p_reason: nullableText(body.reason),
    p_kind: "manual",
    p_reference_id: null,
  })));
  return { data: { id: number(result.id), delta, balance: number(result.balance) } };
}

async function requirePointWriteRole(): Promise<DbRow> {
  const profile = await currentProfile();
  if (!["ADMIN", "SUPER_ADMIN"].includes(text(profile.role))) {
    return unsupported("RLS allows teachers/supervisors to write activity rows but does not allow them to update students.points");
  }
  return profile;
}

async function recordPoints(input: {
  studentId: number;
  mosqueId: number | null;
  createdBy: number;
  delta: number;
  reason: string | null;
  kind: string;
  referenceId?: number;
}): Promise<number> {
  if (!input.delta) return 0;
  const result = asRow(await checked(getSupabase().rpc("rpc_adjust_student_points", {
    p_student_id: input.studentId,
    p_mosque_id: input.mosqueId ?? number((await currentProfile()).mosque_id),
    p_delta: input.delta,
    p_reason: input.reason,
    p_kind: input.kind,
    p_reference_id: input.referenceId ?? null,
  })));
  return number(result.id);
}

async function revertPoints(kind: string, referenceId: number, mosqueId: number | null, studentId?: number): Promise<void> {
  await checked(getSupabase().rpc("rpc_revert_student_points", {
    p_kind: kind,
    p_reference_id: referenceId,
    p_mosque_id: mosqueId,
    p_student_id: studentId ?? null,
  }));
}

async function attendanceSheet(halaqaId: number, date: string, mosqueId: number | null): Promise<unknown> {
  const db = getSupabase();
  let halaqaQuery = db.from("halaqat").select("id,name,teacher_id,department,teacher:users!halaqat_teacher_id_fkey(name)").eq("id", halaqaId);
  let studentQuery = db.from("students").select("id,code,name,avatar_url").eq("halaqa_id", halaqaId).eq("is_active", true).eq("status", "active").order("name");
  let sessionQuery = db.from("attendance_sessions").select("id,teacher_status,notes,attendance_entries(student_id,status)").eq("halaqa_id", halaqaId).eq("date", date);
  if (mosqueId !== null) {
    halaqaQuery = halaqaQuery.eq("mosque_id", mosqueId);
    studentQuery = studentQuery.eq("mosque_id", mosqueId);
    sessionQuery = sessionQuery.eq("mosque_id", mosqueId);
  }
  const [group, roster, session] = await Promise.all([
    checked(halaqaQuery.single()), readPages((from, to) => studentQuery.range(from, to)), checked(sessionQuery.maybeSingle()),
  ]);
  const halaqa = asRow(group);
  const students = asRows(roster);
  const sessionRow = session ? asRow(session) : null;
  const entries = new Map(asRows(sessionRow?.attendance_entries).map(item => [item.student_id, item]));
  const teacher = halaqa.teacher;
  return {
    data: {
      halaqa: { id: halaqaId, name: text(halaqa.name), teacher: text(asRow(teacher)?.name) },
      date,
      sessionId: sessionRow ? number(sessionRow.id) : null,
      teacherStatus: sessionRow?.teacher_status === "absent" ? "absent" : "present",
      notes: nullableText(sessionRow?.notes),
      recorded: Boolean(sessionRow),
      students: students.map((student) => {
        const entry = entries.get(student.id);
        return {
          id: number(student.id), code: text(student.code), name: text(student.name),
          avatarUrl: nullableText(student.avatar_url),
          status: text(entry?.status, sessionRow ? "present" : "absent") as AttendanceStatus,
        };
      }).sort(compareStudentNames),
    } satisfies AttendanceSheet,
  };
}

async function attendanceSession(id: number, mosqueId: number | null = null): Promise<unknown> {
  const db = getSupabase();
  let query = db.from("attendance_sessions").select(sessionFields).eq("id", id);
  if (mosqueId !== null) query = query.eq("mosque_id", mosqueId);
  return { data: mapSession(asRow(await checked(query.single()))) };
}

const sessionFields = "id,halaqa_id,date,teacher_status,notes,halaqat(name),attendance_entries(id,student_id,status,students(name,code,avatar_url))";

function mapSession(session: DbRow) {
  const id = number(session.id);
  const entries = asRows(session.attendance_entries);
  return {
    id, halaqaId: number(session.halaqa_id), halaqa: text(asRow(session.halaqat)?.name),
    date: text(session.date), teacherStatus: text(session.teacher_status, "present") as "present" | "absent",
    notes: nullableText(session.notes),
    students: entries.map((entry) => {
      const student = asRow(entry.students);
      return { id: number(entry.id), studentId: number(entry.student_id), name: text(student.name),
        code: text(student.code), avatarUrl: nullableText(student.avatar_url),
        status: text(entry.status) as AttendanceStatus };
    }).sort(compareStudentNames),
  } satisfies AttendanceSession;
}

async function attendanceSessions(query: Query, limit: number, offset: number): Promise<unknown> {
  const db = getSupabase();
  let builder = db.from("attendance_sessions").select(sessionFields, { count: "exact" }).order("date", { ascending: false }).order("id", { ascending: false });
  if (typeof query.mosqueId === "number") builder = builder.eq("mosque_id", query.mosqueId);
  if (typeof query.halaqaId === "number") builder = builder.eq("halaqa_id", query.halaqaId);
  if (typeof query.from === "string") builder = builder.gte("date", query.from);
  if (typeof query.to === "string") builder = builder.lte("date", query.to);
  const { data, error, count } = await builder.range(offset, offset + limit - 1);
  if (error) throw new ApiError(500, error.message);
  return { data: asRows(data).map(mapSession), meta: { total: count ?? 0, limit, offset } };
}

async function saveAttendance(body: DbRow, mosqueId: number | null): Promise<unknown> {
  const effectiveMosqueId = mosqueId ?? number((await currentProfile()).mosque_id);
  const sessionId = number(await checked(getSupabase().rpc("rpc_save_attendance", {
    p_mosque_id: effectiveMosqueId, p_halaqa_id: body.halaqaId, p_date: body.date ?? today(),
    p_teacher_status: body.teacherStatus ?? "present", p_notes: body.notes ?? null,
    p_students: body.students,
  })));
  return attendanceSession(sessionId, effectiveMosqueId);
}

async function setAttendanceStatus(sessionId: number, studentId: number, status: AttendanceStatus, mosqueId: number | null): Promise<unknown> {
  const db = getSupabase();
  await checked(db.rpc("rpc_set_attendance_status", {
    p_mosque_id: mosqueId, p_session_id: sessionId, p_student_id: studentId, p_status: status,
  }));
  const session = asRow(await attendanceSession(sessionId, mosqueId));
  return { data: asRow(session.data).students };
}

async function fajrAttendance(date: string, query: Query, mosqueId: number | null): Promise<unknown> {
  const db = getSupabase();
  const builder = db.rpc("rpc_fajr_attendance", {
    p_mosque_id: mosqueId, p_date: date, p_halaqa_id: query.halaqaId ?? null,
  }).order("id");
  const students = await readPages((from, to) => builder.range(from, to));
  const data: FajrAttendanceStudent[] = students.map((student) => ({
    id: number(student.id), name: text(student.name), code: text(student.code),
    avatarUrl: nullableText(student.avatar_url), halaqaId: number(student.halaqa_id),
    halaqa: text(student.halaqa), halaqaSortOrder: number(student.sort_order),
    prayed: student.prayed === true, canEdit: student.can_edit === true,
  }));
  return { data, meta: { date, total: data.length, prayedCount: data.filter((item) => item.prayed).length } };
}

async function toggleFajr(body: DbRow, mosqueId: number | null): Promise<unknown> {
  const data = await checked(getSupabase().rpc("rpc_set_fajr", {
    p_mosque_id: mosqueId,
    p_student_id: body.studentId,
    p_date: body.date,
    p_prayed: body.prayed,
  }));
  return { data };
}

async function fajrLeaderboard(date: string, query: Query, mosqueId: number | null): Promise<unknown> {
  if (typeof query.slug === "string") {
    return checked(getSupabase().rpc("rpc_public_fajr_leaderboard", {
      p_slug: query.slug,
      p_date: date,
    }));
  }
  const db = getSupabase();
  const profile = await currentProfile();
  const mosque = asRow(await checked(db.from("mosques").select("slug")
    .eq("id", mosqueId ?? number(profile.mosque_id)).single()));
  return checked(db.rpc("rpc_staff_fajr_leaderboard", {
    p_slug: text(mosque.slug), p_date: date,
  }));
}

async function assignmentSheet(halaqaId: number, date: string, mosqueId: number | null): Promise<unknown> {
  const db = getSupabase();
  let halaqaQuery = db.from("halaqat").select("id,name,teacher_id,department,teacher:users!halaqat_teacher_id_fkey(name)").eq("id", halaqaId);
  if (mosqueId !== null) halaqaQuery = halaqaQuery.eq("mosque_id", mosqueId);
  const halaqa = asRow(await checked(halaqaQuery.single()));
  if (text(halaqa.department) !== "INTENSIVE") {
    throw new ApiError(403, "المقررات متاحة لحلقات المكثفة فقط");
  }
  const teacher = halaqa.teacher;
  let assignmentQuery = db.from("assignments").select("id,title,student_assignments(id,student_id)").eq("halaqa_id", halaqaId).eq("date", date);
  if (mosqueId !== null) assignmentQuery = assignmentQuery.eq("mosque_id", mosqueId);

  let studentsQuery = db.from("students").select("id,code,name,avatar_url").eq("halaqa_id", halaqaId).eq("is_active", true).eq("status", "active").order("name").order("id");
  if (mosqueId !== null) studentsQuery = studentsQuery.eq("mosque_id", mosqueId);
  const [assignment, students, settings] = await Promise.all([
    checked(assignmentQuery.maybeSingle()),
    readPages((from, to) => studentsQuery.range(from, to)),
    checked(db.from("mosques").select("points_assignment").eq("id", mosqueId ?? await currentMosqueId()).single()),
  ]);
  const record = assignment ? asRow(assignment) : null;
  const completions = new Map(asRows(record?.student_assignments).map(item => [item.student_id, item.id]));
  const mosque = asRow(settings);
  const sheet: AssignmentSheet = {
    halaqa: { id: halaqaId, name: text(halaqa.name), teacher: text(asRow(teacher)?.name) },
    date, assignmentId: record ? number(record.id) : null, title: record ? text(record.title) : "",
    recorded: Boolean(record), pointsPerCompletion: number(mosque.points_assignment),
    students: students.map((student) => ({
      id: number(student.id), code: text(student.code), name: text(student.name),
      avatarUrl: nullableText(student.avatar_url),
      completedId: number(completions.get(student.id)) || null,
    })).sort(compareStudentNames),
  };
  return { data: sheet };
}

async function saveAssignment(body: DbRow, mosqueId: number | null): Promise<unknown> {
  const effectiveMosqueId = mosqueId ?? number((await currentProfile()).mosque_id);
  const assignmentId = number(await checked(getSupabase().rpc("rpc_save_assignment", {
    p_mosque_id: effectiveMosqueId, p_halaqa_id: body.halaqaId, p_date: body.date ?? today(),
    p_title: body.title,
    p_students: body.students,
  })));
  return assignmentRecord(assignmentId, effectiveMosqueId);
}

async function assignmentRecord(id: number, mosqueId: number | null = null): Promise<unknown> {
  const db = getSupabase();
  let query = db.from("assignments").select(assignmentFields).eq("id", id);
  if (mosqueId !== null) query = query.eq("mosque_id", mosqueId);
  return { data: mapAssignment(asRow(await checked(query.single()))) };
}

const assignmentFields = "id,halaqa_id,date,title,halaqat(name),student_assignments(id,student_id,students(name,code,avatar_url))";

function mapAssignment(assignment: DbRow) {
  const id = number(assignment.id);
  const completions = asRows(assignment.student_assignments);
  return {
    id, halaqaId: number(assignment.halaqa_id), halaqa: text(asRow(assignment.halaqat)?.name),
    title: text(assignment.title), date: text(assignment.date),
    students: completions.map((completion) => {
      const student = asRow(completion.students);
      return { id: number(completion.id), studentId: number(completion.student_id), name: text(student.name),
        code: text(student.code), avatarUrl: nullableText(student.avatar_url) };
    }).sort(compareStudentNames),
  } satisfies AssignmentRecord;
}

async function listAssignments(query: Query, limit: number, offset: number): Promise<unknown> {
  const db = getSupabase();
  let builder = db.from("assignments").select(assignmentFields, { count: "exact" }).order("date", { ascending: false }).order("id", { ascending: false });
  if (typeof query.mosqueId === "number") builder = builder.eq("mosque_id", query.mosqueId);
  if (typeof query.halaqaId === "number") builder = builder.eq("halaqa_id", query.halaqaId);
  if (typeof query.from === "string") builder = builder.gte("date", query.from);
  if (typeof query.to === "string") builder = builder.lte("date", query.to);
  const { data, error, count } = await builder.range(offset, offset + limit - 1);
  if (error) throw new ApiError(500, error.message);
  return { data: asRows(data).map(mapAssignment), meta: { total: count ?? 0, limit, offset } };
}

async function listRecitations(query: Query, limit: number, offset: number): Promise<unknown> {
  const db = getSupabase();
  let builder = db.from("recitations").select("id,student_id,halaqa_id,type,page_number,to_page,verse,page_completed,surah_number,rating,notes,recited_at,created_at,students(name,avatar_url),halaqat(name),users(name)", { count: "exact" }).order("recited_at", { ascending: false }).order("id", { ascending: false });
  if (typeof query.mosqueId === "number") builder = builder.eq("mosque_id", query.mosqueId);
  if (typeof query.studentId === "number") builder = builder.eq("student_id", query.studentId);
  if (typeof query.halaqaId === "number") builder = builder.eq("halaqa_id", query.halaqaId);
  if (typeof query.from === "string") builder = builder.gte("recited_at", query.from);
  if (typeof query.to === "string") builder = builder.lte("recited_at", query.to);
  if (typeof query.rating === "string") builder = builder.eq("rating", query.rating);
  const { data, error, count } = await builder.range(offset, offset + limit - 1);
  if (error) throw new ApiError(500, error.message);
  return { data: asRows(data).map(mapRecitation), meta: { total: count ?? 0, limit, offset } } satisfies Paged<Recitation>;
}

function mapRecitation(value: unknown): Recitation {
  const row = asRow(value);
  return {
    id: number(row.id), studentId: number(row.student_id), studentName: text(asRow(row.students)?.name),
    studentAvatarUrl: nullableText(asRow(row.students)?.avatar_url),
    halaqaId: typeof row.halaqa_id === "number" ? row.halaqa_id : null,
    halaqa: text(asRow(row.halaqat)?.name), type: text(row.type) as RecitationType,
    pageNumber: number(row.page_number), toPage: typeof row.to_page === "number" ? row.to_page : null,
    verse: typeof row.verse === "number" ? row.verse : null, pageCompleted: bool(row.page_completed) ? 1 : 0,
    surahNumber: typeof row.surah_number === "number" ? row.surah_number : null,
    rating: text(row.rating) as Rating, notes: nullableText(row.notes), recitedAt: text(row.recited_at),
    recordedBy: text(asRow(row.users)?.name), createdAt: text(row.created_at),
  };
}

async function recitation(id: number, mosqueId: number | null): Promise<unknown> {
  const db = getSupabase();
  let rowQuery = db.from("recitations").select("id,student_id,halaqa_id,type,page_number,to_page,verse,page_completed,surah_number,rating,notes,recited_at,created_at,students(name,avatar_url),halaqat(name),users(name)").eq("id", id);
  if (mosqueId !== null) rowQuery = rowQuery.eq("mosque_id", mosqueId);
  const row = asRow(await checked(rowQuery.single()));
  return { data: mapRecitation(row) };
}

async function ensureRecitationIsUnique(input: {
  studentId: number;
  fromPage: number;
  toPage: number;
  surahNumber: number | null;
  mosqueId: number | null;
  excludeId?: number;
}): Promise<void> {
  let query = getSupabase().from("recitations")
    .select("id,page_number,to_page,surah_number")
    .eq("student_id", input.studentId);
  if (input.mosqueId !== null) query = query.eq("mosque_id", input.mosqueId);
  if (input.excludeId !== undefined) query = query.neq("id", input.excludeId);
  query = query.order("id");
  const rows = await readPages((from, to) => query.range(from, to));

  for (const row of rows) {
    const existingSurah = typeof row.surah_number === "number" ? row.surah_number : null;
    if (input.surahNumber !== null && existingSurah !== null) {
      if (input.surahNumber === existingSurah) {
        throw new ApiError(400, "هذه الصفحة / السورة مسمّعة مسبقاً لهذا الطالب");
      }
      continue;
    }
    const existingFrom = number(row.page_number);
    const existingTo = typeof row.to_page === "number" ? row.to_page : existingFrom;
    if (existingFrom <= input.toPage && existingTo >= input.fromPage) {
      throw new ApiError(400, "هذه الصفحة / السورة مسمّعة مسبقاً لهذا الطالب");
    }
  }
}

async function saveRecitation(body: DbRow, mosqueId: number | null): Promise<unknown> {
  const db = getSupabase();
  const user = await currentProfile();
  const surahNumber = typeof body.surahNumber === "number" ? body.surahNumber : null;
  const surah = surahNumber === null ? null : JUZ_AMMA_SURAH_DATA[surahNumber];
  if (surahNumber !== null && (!surah || body.type !== "surah")) {
    throw new ApiError(400, "السورة خارج جزء عمّ أو نوع التسميع غير صالح");
  }
  if (body.type === "surah" && !surah) {
    throw new ApiError(400, "رقم السورة مطلوب لتسجيل التسميع بالسورة");
  }
  const studentId = number(body.studentId);
  let studentQuery = db.from("students").select("mosque_id,halaqa_id").eq("id", studentId);
  if (mosqueId !== null) studentQuery = studentQuery.eq("mosque_id", mosqueId);
  const student = asRow(await checked(studentQuery.single()));
  const pageNumber = surah?.startPage ?? number(body.pageNumber, 1);
  const toPage = surah
    ? (surah.endPage > surah.startPage ? surah.endPage : null)
    : body.type === "more" ? number(body.toPage) : null;
  if (body.type === "more" && (toPage === null || toPage < pageNumber)) {
    throw new ApiError(400, "صفحة النهاية يجب أن تكون بعد صفحة البداية");
  }
  await ensureRecitationIsUnique({
    studentId, fromPage: pageNumber, toPage: toPage ?? pageNumber,
    surahNumber, mosqueId,
  });
  const insert = {
    mosque_id: number(student.mosque_id), student_id: studentId,
    halaqa_id: body.halaqaId ?? student.halaqa_id,
    type: body.type, page_number: pageNumber, to_page: toPage,
    verse: surah ? null : body.verse ?? null,
    page_completed: surah ? true : body.type === "half" ? body.pageCompleted ?? false : true,
    surah_number: surahNumber, rating: body.rating, notes: body.notes ?? null,
    recited_at: body.recitedAt ?? today(), recorded_by: number(user.id),
  };
  const row = asRow(await checked(db.from("recitations").insert({ ...insert, mosque_id: mosqueId ?? number(student.mosque_id) }).select("id").single()));
  const recitationId = number(row.id);
  try {
    await scoreRecitation(recitationId, studentId, mosqueId, number(user.id), {
      type: body.type, pageNumber: insert.page_number, toPage: insert.to_page,
      surahNumber, rating: body.rating,
    });
  } catch (error) {
    await db.from("recitations").delete().eq("id", recitationId);
    throw error;
  }
  return recitation(recitationId, mosqueId);
}

async function updateRecitation(id: number, body: DbRow, mosqueId: number | null): Promise<unknown> {
  const fields: Record<string, string> = {
    type: "type", pageNumber: "page_number", toPage: "to_page", verse: "verse",
    pageCompleted: "page_completed", surahNumber: "surah_number",
    rating: "rating", notes: "notes", recitedAt: "recited_at",
  };
  const update: DbRow = {};
  for (const [key, column] of Object.entries(fields)) if (key in body) update[column] = body[key];
  const user = await currentProfile();
  update.recorded_by = user.id;
  let currentQuery = getSupabase().from("recitations").select("student_id,type,page_number,to_page,surah_number,rating,recited_at,mosque_id").eq("id", id);
  if (mosqueId !== null) currentQuery = currentQuery.eq("mosque_id", mosqueId);
  const current = asRow(await checked(currentQuery.single()));
  const next = { ...current, ...update };
  const surahNumber = typeof next.surah_number === "number" ? next.surah_number : null;
  const surah = surahNumber === null ? null : JUZ_AMMA_SURAH_DATA[surahNumber];
  if (next.type === "surah" && !surah) throw new ApiError(400, "رقم السورة غير صالح");
  if (surahNumber !== null && (!surah || next.type !== "surah")) {
    throw new ApiError(400, "السورة خارج جزء عمّ أو نوع التسميع غير صالح");
  }
  if (surah) {
    update.page_number = surah.startPage;
    update.to_page = surah.endPage > surah.startPage ? surah.endPage : null;
    update.verse = null;
    update.page_completed = true;
  }
  const nextPageNumber = number(update.page_number, number(current.page_number));
  const nextToPage = typeof update.to_page === "number"
    ? update.to_page
    : update.to_page === null
      ? null
      : typeof current.to_page === "number" ? current.to_page : null;
  if (next.type === "more" && (nextToPage === null || nextToPage < nextPageNumber)) {
    throw new ApiError(400, "صفحة النهاية يجب أن تكون بعد صفحة البداية");
  }
  await ensureRecitationIsUnique({
    studentId: number(current.student_id),
    fromPage: nextPageNumber,
    toPage: nextToPage ?? nextPageNumber,
    surahNumber,
    mosqueId,
    excludeId: id,
  });
  if (update.recited_at && update.recited_at !== current.recited_at) {
    await checkSeason(number(current.mosque_id), text(current.recited_at));
    await checkSeason(number(current.mosque_id), text(update.recited_at));
  }
  await revertPoints("recitation", id, mosqueId);
  let updateQuery = getSupabase().from("recitations").update(update).eq("id", id);
  if (mosqueId !== null) updateQuery = updateQuery.eq("mosque_id", mosqueId);
  await checked(updateQuery);
  await scoreRecitation(id, number(current.student_id), mosqueId, number(user.id), {
    type: next.type, pageNumber: nextPageNumber, toPage: nextToPage,
    surahNumber, rating: next.rating,
  });
  return recitation(id, mosqueId);
}

async function scoreRecitation(
  recitationId: number,
  studentId: number,
  mosqueId: number | null,
  userId: number,
  input: {
    type: unknown;
    pageNumber: unknown;
    toPage: unknown;
    surahNumber: number | null;
    rating: unknown;
  },
): Promise<void> {
  const db = getSupabase();
  const effectiveMosqueId = mosqueId ?? number((await currentProfile()).mosque_id);
  const settings = asRow(await checked(db.from("mosques").select(
    "points_recitation_excellent,points_recitation_good,points_recitation_needs,points_recitation_min",
  ).eq("id", effectiveMosqueId).single()));
  const pageNumber = number(input.pageNumber, 1);
  const pages = input.surahNumber !== null
    ? JUZ_AMMA_SURAH_DATA[input.surahNumber]?.pages
    : input.type === "half" ? 0.5
      : input.type === "more" && typeof input.toPage === "number"
        ? Math.max(1, number(input.toPage) - pageNumber + 1)
        : 1;
  if (pages === undefined) throw new ApiError(400, "رقم السورة غير صالح");
  const perPage = input.rating === "excellent" ? number(settings.points_recitation_excellent)
    : input.rating === "good" ? number(settings.points_recitation_good)
      : number(settings.points_recitation_needs);
  const delta = Math.max(number(settings.points_recitation_min, 1), Math.round(perPage * pages));
  await recordPoints({
    studentId, mosqueId: effectiveMosqueId, createdBy: userId, delta,
    reason: "تسميع", kind: "recitation", referenceId: recitationId,
  });
}

function awqafMap(row: DbRow, student: DbRow, mosque: DbRow): AwqafRecord {
  const list = text(row.juz_list).split(",").map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0);
  const count = list.length || (typeof row.juz === "number" ? 1 : 0);
  const pointsPerJuz = number(mosque.points_awqaf_juz, 100);
  const halaqa = asRow(student.halaqat);
  return {
    id: number(row.id), studentId: number(row.student_id), studentName: text(student.name),
    studentCode: text(student.code), studentAvatarUrl: nullableText(student.avatar_url),
    halaqaId: typeof student.halaqa_id === "number" ? student.halaqa_id : null,
    halaqa: text(halaqa?.name), examMonth: text(row.exam_month),
    status: text(row.status, "nominated") as AwqafStatus,
    juz: typeof row.juz === "number" ? row.juz : null,
    juzList: list.length ? list : (typeof row.juz === "number" ? [number(row.juz)] : []),
    juzCount: count, pointsPerJuz,
    points: row.status === "passed" ? count * pointsPerJuz : 0,
    createdBy: text(asRow(row.users)?.name), createdAt: text(row.created_at), updatedAt: text(row.updated_at),
    mosqueId: number(row.mosque_id),
  };
}

async function listAwqaf(query: Query): Promise<unknown> {
  await requireAwqafAdmin();
  const db = getSupabase();
  let builder = db.from("awqaf_records")
    .select("id,mosque_id,student_id,exam_month,status,juz,juz_list,notes,created_at,updated_at,students!inner(id,name,code,avatar_url,halaqa_id,halaqat(name)),users(name)")
    .order("exam_month", { ascending: false }).order("id");
  if (typeof query.mosqueId === "number") builder = builder.eq("mosque_id", query.mosqueId);
  if (typeof query.month === "string") builder = builder.eq("exam_month", query.month);
  if (typeof query.status === "string") builder = builder.eq("status", query.status);
  if (typeof query.halaqaId === "number") {
    builder = builder.eq("students.halaqa_id", query.halaqaId);
  }
  const rows = await readPages((from, to) => builder.range(from, to));
  const mosqueIds = Array.from(new Set(rows.map((row) => number(row.mosque_id))));
  const mosques = mosqueIds.length
    ? asRows(await checked(db.from("mosques").select("id,points_awqaf_juz").in("id", mosqueIds)))
    : [];
  const months = await checked(db.rpc("rpc_awqaf_months", {
    p_mosque_id: query.mosqueId ?? null,
  }));
  const data = rows.map((row) => awqafMap(row, asRow(row.students), mosques.find((item) => item.id === row.mosque_id) ?? {}));
  const pointsPerJuz = number(mosques[0]?.points_awqaf_juz, 100);
  return { data, meta: { months, pointsPerJuz } };
}

async function getAwqaf(id: number, mosqueId: number | null): Promise<unknown> {
  await requireAwqafAdmin();
  const db = getSupabase();
  let rowQuery = db.from("awqaf_records").select("*,students(id,name,code,avatar_url,halaqa_id,halaqat(name)),users(name)").eq("id", id);
  if (mosqueId !== null) rowQuery = rowQuery.eq("mosque_id", mosqueId);
  const row = asRow(await checked(rowQuery.single()));
  const mosque = asRow(await checked(db.from("mosques").select("id,points_awqaf_juz").eq("id", number(row.mosque_id)).single()));
  return { data: awqafMap(row, asRow(row.students), mosque) };
}

async function saveAwqaf(body: DbRow, mosqueId: number | null): Promise<unknown> {
  await requireAwqafAdmin();
  const db = getSupabase();
  const user = await currentProfile();
  const studentId = number(body.studentId);
  const juzList = Array.isArray(body.juzList) ? (body.juzList as number[]).filter((juz) => Number.isInteger(juz) && juz >= 1 && juz <= 30) : [];
  if (!juzList.length) throw new Error("At least one valid juz is required.");
  if (body.status === "passed") await requirePointWriteRole();
  let studentQuery = db.from("students").select("mosque_id,points").eq("id", studentId);
  if (mosqueId !== null) studentQuery = studentQuery.eq("mosque_id", mosqueId);
  const student = asRow(await checked(studentQuery.single()));
  const record = asRow(await checked(db.from("awqaf_records").insert({
    mosque_id: mosqueId ?? number(student.mosque_id), student_id: studentId,
    exam_month: body.examMonth, status: body.status ?? "nominated",
    juz: Math.min(...juzList), juz_list: [...new Set(juzList)].sort((a, b) => a - b).join(","),
    created_by: number(user.id),
  }).select("id").single()));
  if (body.status === "passed") {
    const mosque = asRow(await checked(db.from("mosques").select("points_awqaf_juz").eq("id", mosqueId ?? number(student.mosque_id)).single()));
    try {
      await recordPoints({
        studentId, mosqueId: mosqueId ?? number(student.mosque_id), createdBy: number(user.id),
        delta: number(mosque.points_awqaf_juz, 100) * new Set(juzList).size,
        reason: `نجاح سبر الأوقاف ${text(body.examMonth)}`, kind: "awqaf",
        referenceId: number(record.id),
      });
    } catch (error) {
      await db.from("awqaf_records").delete().eq("id", number(record.id));
      throw error;
    }
  }
  return getAwqaf(number(record.id), mosqueId);
}

async function updateAwqaf(id: number, body: DbRow, mosqueId: number | null): Promise<unknown> {
  await requireAwqafAdmin();
  const update: DbRow = {};
  if ("status" in body) update.status = body.status;
  if ("examMonth" in body) update.exam_month = body.examMonth;
  if ("juzList" in body) {
    if (!Array.isArray(body.juzList) || body.juzList.length === 0) throw new Error("At least one juz is required.");
    const list = (body.juzList as number[]).filter((juz) => Number.isInteger(juz) && juz >= 1 && juz <= 30);
    update.juz = Math.min(...list);
    update.juz_list = [...new Set(list)].sort((a, b) => a - b).join(",");
  }
  update.updated_at = new Date().toISOString();
  const db = getSupabase();
  update.created_by = (await currentProfile()).id;
  let currentQuery = db.from("awqaf_records").select("student_id,status,juz_list,juz,exam_month,mosque_id").eq("id", id);
  if (mosqueId !== null) currentQuery = currentQuery.eq("mosque_id", mosqueId);
  const current = asRow(await checked(currentQuery.single()));
  const oldJuz = text(current.juz_list).split(",").map(Number).filter((juz) => juz > 0);
  const nextStatus = text(update.status, text(current.status));
  const nextJuz = "juz_list" in update
    ? text(update.juz_list).split(",").map(Number).filter((juz) => juz > 0)
    : oldJuz.length ? oldJuz : (typeof current.juz === "number" ? [number(current.juz)] : []);
  const changedPoints = current.status === "passed" && (nextStatus !== "passed" || "juz_list" in update)
    || current.status !== "passed" && nextStatus === "passed";
  let user: DbRow | null = null;
  if (changedPoints) user = await requirePointWriteRole();
  if (update.exam_month && update.exam_month !== current.exam_month) {
    await checkSeason(number(current.mosque_id), text(current.exam_month));
    await checkSeason(number(current.mosque_id), text(update.exam_month));
  }
  if (current.status === "passed" && changedPoints) await revertPoints("awqaf", id, mosqueId);
  let updateQuery = getSupabase().from("awqaf_records").update(update).eq("id", id);
  if (mosqueId !== null) updateQuery = updateQuery.eq("mosque_id", mosqueId);
  await checked(updateQuery);
  if (nextStatus === "passed" && changedPoints) {
    const effectiveMosqueId = mosqueId ?? number(current.mosque_id);
    const mosque = asRow(await checked(db.from("mosques").select("points_awqaf_juz").eq("id", effectiveMosqueId).single()));
    await recordPoints({
      studentId: number(current.student_id), mosqueId: effectiveMosqueId,
      createdBy: number(user?.id), delta: number(mosque.points_awqaf_juz, 100) * Math.max(1, new Set(nextJuz).size),
      reason: `نجاح سبر الأوقاف ${text(update.exam_month, text(current.exam_month))}`,
      kind: "awqaf", referenceId: id,
    });
  }
  return getAwqaf(id, mosqueId);
}

async function requireAwqafAdmin(): Promise<void> {
  const profile = await currentProfile();
  if (!["ADMIN", "SUPER_ADMIN"].includes(text(profile.role))) {
    throw new ApiError(403, "صلاحية سجلّ الأوقاف محصورة بالمدير");
  }
}

async function listUsers(query: Query, mosqueId: number | null): Promise<unknown> {
  const db = getSupabase();
  let usersQuery = db.from("users")
    .select("id,mosque_id,name,role,admin_scope,is_active,created_at,auth_user_id")
    .order("name");
  if (mosqueId !== null) usersQuery = usersQuery.eq("mosque_id", mosqueId);
  if (query.includeInactive !== true && query.includeInactive !== "true" && query.includeInactive !== 1) {
    usersQuery = usersQuery.eq("is_active", true);
  }
  if (typeof query.role === "string") usersQuery = usersQuery.eq("role", query.role);
  const rows = asRows(await checked(usersQuery));
  if (rows.length === 0) return { data: [] };

  const ids = rows.map((row) => number(row.id));
  const [departmentRows, assignmentRows] = await Promise.all([
    checked(db.from("user_departments").select("user_id,department").in("user_id", ids)),
    checked(db.from("teacher_halaqat").select("user_id,halaqa_id").in("user_id", ids)),
  ]);
  const departmentsByUser = new Map<number, Set<string>>();
  for (const row of asRows(departmentRows)) {
    const userId = number(row.user_id);
    const owned = departmentsByUser.get(userId) ?? new Set<string>();
    owned.add(text(row.department));
    departmentsByUser.set(userId, owned);
  }

  const activeAssignments = asRows(assignmentRows);
  let primaryQuery = db.from("halaqat")
    .select("id,name,teacher_id")
    .eq("is_active", true)
    .in("teacher_id", ids);
  if (mosqueId !== null) primaryQuery = primaryQuery.eq("mosque_id", mosqueId);
  const primaryRows = asRows(await checked(primaryQuery));
  const halaqatByUser = new Map<number, Set<number>>();
  for (const row of activeAssignments) {
    const userId = number(row.user_id);
    const owned = halaqatByUser.get(userId) ?? new Set<number>();
    owned.add(number(row.halaqa_id));
    halaqatByUser.set(userId, owned);
  }
  for (const row of primaryRows) {
    const userId = number(row.teacher_id);
    const owned = halaqatByUser.get(userId) ?? new Set<number>();
    owned.add(number(row.id));
    halaqatByUser.set(userId, owned);
  }

  const actor = await currentAuthUser();
  const visibleRows = actor.role === "ADMIN" && actor.adminScope === "SECTION"
    ? rows.filter((row) => {
      if (row.role === "ADMIN" && row.admin_scope === "MOSQUE") return false;
      const targetDepartments = departmentsByUser.get(number(row.id)) ?? new Set<string>();
      return actor.departments.some((department) => targetDepartments.has(department));
    })
    : rows;
  const halaqaIds = Array.from(new Set(
    visibleRows.flatMap((row) => [...(halaqatByUser.get(number(row.id)) ?? [])]),
  ));
  const visibleHalaqat = halaqaIds.length
    ? asRows(await checked(db.from("halaqat").select("id,name").in("id", halaqaIds)))
    : [];
  const halaqaNames = new Map(visibleHalaqat.map((row) => [number(row.id), text(row.name)]));

  const data: StaffUser[] = visibleRows.map((row) => {
    const userId = number(row.id);
    const departments = departmentsByUser.get(userId) ?? new Set<string>();
    const assignedHalaqat = Array.from(halaqatByUser.get(userId) ?? [])
      .map((halaqaId) => halaqaNames.get(halaqaId))
      .filter((name): name is string => name !== undefined);
    return {
      id: userId,
      name: text(row.name),
      role: text(row.role) as Role,
      adminScope: text(row.admin_scope, "MOSQUE") as AdminScope,
      departments: DEPARTMENTS.filter((department) => departments.has(department)),
      isActive: bool(row.is_active) ? 1 : 0,
      createdAt: text(row.created_at),
      hasPassword: row.auth_user_id ? 1 : 0,
      halaqatCount: assignedHalaqat.length,
      halaqatNames: assignedHalaqat.length ? assignedHalaqat.join("، ") : null,
    };
  });
  return { data };
}

async function userHalaqat(id: number, mosqueId: number | null): Promise<unknown> {
  const db = getSupabase();
  let assignmentQuery = db.from("teacher_halaqat").select("halaqa_id").eq("user_id", id);
  if (mosqueId !== null) assignmentQuery = assignmentQuery.eq("mosque_id", mosqueId);
  const assignments = asRows(await checked(assignmentQuery));
  let primaryQuery = db.from("halaqat").select("id").eq("teacher_id", id);
  if (mosqueId !== null) primaryQuery = primaryQuery.eq("mosque_id", mosqueId);
  const primary = asRows(await checked(primaryQuery));
  const ids = Array.from(new Set([
    ...assignments.map((row) => number(row.halaqa_id)),
    ...primary.map((row) => number(row.id)),
  ]));
  let rowsQuery = db.from("halaqat").select("id,name,department,teacher_id").in("id", ids).order("sort_order").order("name");
  if (mosqueId !== null) rowsQuery = rowsQuery.eq("mosque_id", mosqueId);
  const rows = ids.length ? asRows(await checked(rowsQuery)) : [];
  return { data: rows.map((row) => ({
    id: number(row.id), name: text(row.name),
    department: nullableText(row.department) as Department | null,
    isPrimary: row.teacher_id === id ? 1 : 0,
  })) };
}

async function assignUserHalaqat(id: number, input: unknown, mosqueId: number | null): Promise<unknown> {
  const db = getSupabase();
  const ids = Array.isArray(input) ? input as number[] : [];
  let existingQuery = db.from("teacher_halaqat").select("halaqa_id").eq("user_id", id);
  if (mosqueId !== null) existingQuery = existingQuery.eq("mosque_id", mosqueId);
  const existing = asRows(await checked(existingQuery));
  const existingIds = existing.map((row) => number(row.halaqa_id));
  const remove = existingIds.filter((halaqaId) => !ids.includes(halaqaId));
  if (remove.length) {
    let removeQuery = db.from("teacher_halaqat").delete().eq("user_id", id).in("halaqa_id", remove);
    if (mosqueId !== null) removeQuery = removeQuery.eq("mosque_id", mosqueId);
    await checked(removeQuery);
  }
  const add = ids.filter((halaqaId) => !existingIds.includes(halaqaId));
  if (add.length) {
    const profile = await currentProfile();
    await checked(db.from("teacher_halaqat").insert(add.map((halaqaId) => ({
      user_id: id, halaqa_id: halaqaId, mosque_id: mosqueId ?? number(profile.mosque_id),
    }))));
  }
  return userHalaqat(id, mosqueId).then((value) => ({
    data: asRows(asRow(value).data).map((row) => ({ id: number(row.id), name: text(row.name) })),
  }));
}

/* ==================== الدخول ==================== */

export const authApi = {
  /** تسجيل الدخول بالاسم أو البريد وكلمة المرور. */
  login: async (name: string, password: string) => {
    if (isDemoMode()) {
      return await handleDemoApiRequest("POST", "/auth/login", { name, password }) as {
        token: string; user: AuthUser;
      };
    }
    const { data, error } = await signInWithIdentifier(name, password);
    if (error) throw new ApiError(401, error.message);
    if (!data.session) throw new ApiError(401, "تعذر إنشاء جلسة");
    return { token: data.session.access_token, user: await currentAuthUser() };
  },

  requestOtp: async (phone_number: string, country_code = "963") => {
    if (isDemoMode()) {
      return await handleDemoApiRequest("POST", "/auth/request-otp", { phone_number, country_code }) as {
        message: string; expires_in_minutes: number; dev_code?: string;
      };
    }
    const phone = `${country_code.replace(/\D/g, "")}${phone_number.replace(/\D/g, "").replace(/^0/, "")}`;
    const { error } = await getSupabase().auth.signInWithOtp({
      phone: `+${phone}`,
      options: { shouldCreateUser: false },
    });
    if (error) throw new ApiError(400, error.message);
    return { message: "تم إرسال رمز التحقق" };
  },

  verifyOtp: async (params: {
    phone_number: string;
    otp: string;
    country_code?: string;
    fcm_token?: string;
  }) => {
    if (isDemoMode()) {
      return await handleDemoApiRequest("POST", "/auth/verify-otp", {
        country_code: "963", ...params,
      }) as { token: string; user: AuthUser };
    }
    const countryCode = (params.country_code ?? "963").replace(/\D/g, "");
    const phoneNumber = params.phone_number.replace(/\D/g, "").replace(/^0/, "");
    const { data, error } = await getSupabase().auth.verifyOtp({
      phone: `+${countryCode}${phoneNumber}`,
      token: params.otp,
      type: "sms",
    });
    if (error) throw new ApiError(401, error.message);
    if (!data.session) throw new ApiError(401, "تعذر إنشاء جلسة");
    return { token: data.session.access_token, user: await currentAuthUser() };
  },

  me: () => get<{ user: AuthUser }>("/auth/me"),

  logout: async () => {
    if (isDemoMode()) return;
    const { error } = await getSupabase().auth.signOut();
    if (error) throw error;
  },
};

export const mosquesApi = {
  publicBySlug: (slug: string) =>
    get<{ mosque: PublicMosque }>(`/mosques/public/${encodeURIComponent(slug)}`),
  list: () => get<{ data: MosqueSummary[] }>("/mosques"),
  create: (body: {
    name: string;
    slug: string;
    logoUrl?: string | null;
    adminName: string;
    adminPassword: string;
  }) => post<{ data: PublicMosque }>("/mosques", body),
  update: (id: number, body: Partial<Pick<PublicMosque, "name" | "slug" | "logoUrl" | "isActive">>) =>
    patch<{ data: PublicMosque }>(`/mosques/${id}`, body),
  settings: (id: number) => get<{ data: MosqueSettings }>(`/mosques/${id}/settings`),
  updateSettings: (id: number, body: Partial<MosqueSettings>) =>
    patch<{ data: MosqueSettings }>(`/mosques/${id}/settings`, body),
};

/* ==================== الحلقات ==================== */

export const halaqatApi = {
  /** mosqueId: حلقات جامعٍ بعينه (للسوبر أدمن في نافذة الإضافة). */
  list: (params?: { mine?: boolean; active?: boolean; mosqueId?: number }) =>
    get<{ data: Halaqa[] }>("/halaqat", params),
  get: (id: number) => get<{ data: Halaqa }>(`/halaqat/${id}`),
  students: (id: number) => get<{ data: HalaqaStudent[] }>(`/halaqat/${id}/students`),
  /**
   * department مُغفَل (undefined) لا null حين يُنشئ مديرُ قسمٍ حلقة:
   * الخادم يملؤه من قسم المُنشئ. أمّا null فقيمة صريحة تعني «بلا قسم»،
   * ويرفضها الخادم من مدير القسم لأنها خارج نطاقه.
   */
  create: (body: {
    name: string;
    teacher_id?: number | null;
    stage?: HalaqaStage | null;
    department?: Department | null;
    schedule_time?: string | null;
    location?: string | null;
  }) => post<{ data: Halaqa }>("/halaqat", body),
  update: (
    id: number,
    body: Partial<{
      name: string;
      teacher_id: number | null;
      stage: HalaqaStage | null;
      department: Department | null;
      schedule_time: string | null;
      location: string | null;
      is_active: boolean;
    }>
  ) =>
    patch<{ data: Halaqa }>(`/halaqat/${id}`, body),
  /** تعطيل الحلقة. reassignTo تنقل طلابها إلى حلقة أخرى (يطلبها الخادم إن كان فيها طلاب). */
  remove: (id: number, params?: { reassignTo?: number }) =>
    del<void>(`/halaqat/${id}`, params),

  /**
   * حفظ ترتيب العرض اليدوي. `ids` القائمةُ كاملةً بالترتيب المطلوب —
   * الخادم يُنزل عليها 1..n (راجع halaqatApi.reorder).
   */
  reorder: (ids: number[]) =>
    patch<{ data: { ordered: number } }>("/halaqat/order", { ids }),
};

/* ==================== الطلاب والنقاط ==================== */

function validateStudentYear(year: number | null | undefined) {
  if (year != null && (typeof year !== "number" || !isValidBirthYear(String(year)))) {
    throw new ApiError(400, "Invalid birth year");
  }
}

export const studentsApi = {
  /** status: 'active' (الافتراضي في الخادم) | 'archived' | 'all'. */
  list: (params?: {
    halaqaId?: number;
    search?: string;
    status?: StudentStatus | "all";
    limit?: number;
    offset?: number;
  }) => get<Paged<Student>>("/students", params),

  get: (id: number) => get<{ data: StudentProfile; stats: StudentStats }>(`/students/${id}`),

  create: async (body: {
    name: string;
    code?: string;
    halaqa_id?: number | null;
    birth_year?: number | null;
    student_phone?: string | null;
    parent_phone?: string | null;
  }, mosqueId?: number) => {
    validateStudentYear(body.birth_year);
    // mosqueId: الجامع المستهدف حين يضيف السوبر أدمن من وضع «جميع الجوامع»
    return post<{ data: Student }>("/students", body, mosqueId ? { mosqueId } : undefined);
  },

  update: async (id: number, body: Partial<{ name: string; halaqa_id: number | null; birth_year: number | null; student_phone: string | null; parent_phone: string | null; is_active: boolean }>) => {
    validateStudentYear(body.birth_year);
    return patch<{ data: Student }>(`/students/${id}`, body);
  },

  remove: (id: number, hard = false) =>
    del<void>(`/students/${id}`, hard ? { hard: true } : undefined),

  /**
   * أرشفة الطالب أو إعادته إلى الدورة الجارية — للمدير وحده.
   * لا تمسّ أي سجل: الحضور والتسميع والنقاط والأوقاف تبقى كما هي.
   */
  setStatus: (id: number, status: StudentStatus) =>
    patch<{ data: Student }>(`/students/${id}/status`, { status }),

  /** رفع صورة الطالب (data URL بعد تصغيرها في المتصفح). */
  uploadAvatar: (id: number, data: string) =>
    post<{ data: Student }>(`/students/${id}/avatar`, { data }),

  /** إزالة الصورة والعودة إلى الحرفين الأولين. */
  removeAvatar: (id: number) => del<{ data: Student }>(`/students/${id}/avatar`),

  transfer: (id: number, halaqa_id: number) =>
    post<{ data: Student }>(`/students/${id}/transfer`, { halaqa_id }),

  /** نقل جماعي: مصفوفة طلاب إلى حلقة واحدة (المدير وحده). */
  bulkTransfer: (studentIds: number[], newHalaqaId: number) =>
    post<{ data: Student[]; meta: { moved: number; halaqaId: number } }>(
      '/students/bulk-transfer',
      { studentIds, newHalaqaId }
    ),

  points: (id: number, params?: { limit?: number; offset?: number }) =>
    get<{ data: PointTransaction[]; meta: { balance: number } }>(
      `/students/${id}/points`,
      params
    ),

  addPoints: (id: number, amount: number, reason?: string) =>
    post<{ data: { id: number; delta: number; balance: number } }>(`/students/${id}/points`, {
      amount,
      operation: "add",
      reason,
    }),

  deductPoints: (id: number, amount: number, reason?: string) =>
    post<{ data: { id: number; delta: number; balance: number } }>(`/students/${id}/points`, {
      amount,
      operation: "deduct",
      reason,
    }),
};
/* ==================== الحضور ==================== */

export const attendanceApi = {
  /** يجهّز شاشة التسجيل: طلاب الحلقة مع حالتهم في التاريخ المحدد. */
  sheet: (halaqaId: number, date?: string) =>
    get<{ data: AttendanceSheet }>(`/attendance/halaqat/${halaqaId}`, { date }),

  /** حفظ حضور حلقة في يوم — آمن للتكرار (يحدّث نفس الجلسة). */
  save: (body: {
    halaqaId: number;
    date?: string;
    teacherStatus?: "present" | "absent";
    notes?: string | null;
    students: { id: number; status: AttendanceStatus }[];
  }) => post<{ data: AttendanceSession }>("/attendance", body),

  sessions: (params?: {
    halaqaId?: number;
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
  }) => get<{ data: AttendanceSession[] }>("/attendance/sessions", params),

  session: (id: number) => get<{ data: AttendanceSession }>(`/attendance/sessions/${id}`),

  setStatus: (sessionId: number, studentId: number, status: AttendanceStatus) =>
    patch<{ data: AttendanceSession["students"] }>(
      `/attendance/sessions/${sessionId}/students/${studentId}`,
      { status }
    ),

  removeStudent: (sessionId: number, studentId: number) =>
    del<void>(`/attendance/sessions/${sessionId}/students/${studentId}`),

  removeSession: (sessionId: number) => del<void>(`/attendance/sessions/${sessionId}`),
};

/* ==================== صلاة الفجر ==================== */

/** نطاق عرض الأستاذ في رجال الفجر والإحصاءات. */
export type TeacherScope = "own" | "mosque";

export const fajrApi = {
  /** scope: للأستاذ — "mosque" = جميع طلاب الجامع بدل حلقته. */
  attendance: (date: string, halaqaId?: number, scope?: TeacherScope) =>
    get<{
      data: FajrAttendanceStudent[];
      meta: { date: string; total: number; prayedCount: number };
    }>("/fajr", { date, halaqaId, scope }),

  toggle: (studentId: number, date: string, prayed: boolean, scope?: TeacherScope) =>
    post<{ data: { studentId: number; date: string; prayed: boolean } }>(
      "/fajr/toggle",
      { studentId, date, prayed, scope },
    ),

  leaderboard: (date?: string, tenant?: { slug?: string; mosqueId?: number }) =>
    get<FajrLeaderboardData | FajrLeaderboardPaused>("/fajr/leaderboard", { date, ...tenant }),
};

/* ==================== المقرَّرات (الواجبات) ==================== */

/**
 * مسارات المقرَّرات — لحلقات المكثفة وحدها (الخادم يردّ 403 لغيرها).
 *
 * `save` هو طريق الكتابة الوحيد، ويحمل الورقة كاملة: العنوان وقائمة
 * المنجِزين النهائية. من غاب عن القائمة يُسحب إنجازه ونقاطه في الخادم،
 * فهي حالةٌ مطلوبة لا إضافةٌ على القائم — تماماً كحفظ الحضور.
 */
export const assignmentsApi = {
  /** ورقة مقرَّر اليوم: عنوانه وطلاب الحلقة بحالة إنجاز كلٍّ منهم. */
  sheet: (halaqaId: number, date?: string) =>
    get<{ data: AssignmentSheet }>(`/assignments/halaqat/${halaqaId}`, { date }),

  /** حفظ الورقة كاملة — آمن للتكرار (مقرَّر واحد لكل حلقة في اليوم). */
  save: (body: { halaqaId: number; title: string; date?: string; students: number[] }) =>
    post<{ data: AssignmentRecord }>("/assignments", body),

  /** سجلّ المقرَّرات السابقة مع منجِزي كلٍّ منها. */
  list: (params?: {
    halaqaId?: number;
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
  }) => get<{ data: AssignmentRecord[] }>("/assignments", params),

  record: (id: number) => get<{ data: AssignmentRecord }>(`/assignments/${id}`),

  /** حذف سجلّ يوم كامل وإعادة نقاط كل من أنجزه. */
  remove: (assignmentId: number) => del<void>(`/assignments/${assignmentId}`),
};

/* ==================== التلاوة والتسميع ==================== */

export const recitationsApi = {
  list: (params?: {
    studentId?: number;
    halaqaId?: number;
    from?: string;
    to?: string;
    rating?: Rating;
    limit?: number;
    offset?: number;
  }) => get<Paged<Recitation>>("/recitations", params),

  get: (id: number) => get<{ data: Recitation }>(`/recitations/${id}`),

  create: (body: {
    studentId: number;
    halaqaId?: number;
    type: RecitationType;
    /** بديل عن pageNumber: الخادم يشتقّ الصفحات ووزن النقاط من السورة. */
    surahNumber?: number | null;
    pageNumber?: number;
    toPage?: number | null;
    verse?: number | null;
    pageCompleted?: boolean;
    rating: Rating;
    notes?: string | null;
    recitedAt?: string;
  }) => post<{ data: Recitation }>("/recitations", body),

  update: (id: number, body: Partial<{ type: RecitationType; surahNumber: number | null; pageNumber: number; toPage: number | null; verse: number | null; pageCompleted: boolean; rating: Rating; notes: string | null; recitedAt: string }>) =>
    patch<{ data: Recitation }>(`/recitations/${id}`, body),

  remove: (id: number) => del<void>(`/recitations/${id}`),
};

/* ==================== التقارير ==================== */

export const reportsApi = {
  leaderboard: (params?: {
    type?: "points" | "attendance" | "recitation";
    halaqaId?: number;
    /** الدورة (القسم) — الغياب = كل الدورات ضمن نطاق المستخدم. */
    department?: Department;
    from?: string;
    to?: string;
    limit?: number;
  }) =>
    get<{ data: LeaderboardRow[]; meta: { type: string; from: string | null; to: string | null } }>(
      "/reports/leaderboard",
      params
    ),

  dashboard: (date?: string) => get<{ data: DashboardStats }>("/reports/dashboard", { date }),

  /** تقرير اليوم لحلقة: حضور وتسميع ونقاط كل طالب — مصدر ملخّص الأهالي. */
  dailyHalaqa: (id: number, date?: string) =>
    get<{ data: DailyReport }>(`/reports/halaqat/${id}/daily`, { date }),

  halaqa: (id: number, params?: { from?: string; to?: string }) =>
    get<{ data: unknown }>(`/reports/halaqat/${id}`, params),

  student: (id: number, params?: { from?: string; to?: string }) =>
    get<{ data: unknown }>(`/reports/students/${id}`, params),
};

/* ==================== المستخدمون ==================== */

async function adminUsers<T>(
  action: "create" | "update" | "set-password" | "deactivate" | "delete",
  userId?: number,
  data?: unknown,
  targetMosqueId?: number,
): Promise<T> {
  if (isDemoMode()) {
    if (action === "create") return await post<T>("/users", data);
    if (action === "update") return await patch<T>(`/users/${userId}`, data);
    if (action === "set-password") return await put<T>(`/users/${userId}/password`, data);
    if (action === "deactivate") return await del<T>(`/users/${userId}`);
    return await del<T>(`/users/${userId}/permanent`);
  }

  const selection = getSelectedMosqueId();
  const { data: result, error } = await getSupabase().functions.invoke<T>("admin-users", {
    body: {
      action,
      userId,
      data,
      mosqueId: targetMosqueId ?? (typeof selection === "number" ? selection : undefined),
    },
  });
  if (error) {
    let status = 500;
    let message = error.message;
    const context = "context" in error ? error.context : null;
    if (context instanceof Response) {
      status = context.status;
      const responseBody: unknown = await context.clone().json().catch(() => null);
      if (
        typeof responseBody === "object" && responseBody !== null &&
        "error" in responseBody && typeof responseBody.error === "string"
      ) {
        message = responseBody.error;
      }
    }
    throw new ApiError(status, message, error);
  }
  if (result === null) throw new ApiError(500, "User-management function returned no result");
  return result;
}

export const usersApi = {
  /** دليل الكادر — للمدير وحده (الخادم يرد 403 لغيره). */
  list: (params?: { role?: Role; includeInactive?: boolean }) =>
    get<{ data: StaffUser[] }>("/users", params),

  /**
   * departments مُغفَلة تعني «اتركها للخادم» — راجع الملاحظة في
   * halaqatApi.create. والقائمة الفارغة ليست إغفالاً: هي طلبُ نطاق
   * المعهد كاملاً، ولا يقبلها الخادم إلا من المدير العام.
   */
  create: (body: {
    name: string;
    password: string;
    role?: Role;
    adminScope?: AdminScope;
    sectionIds?: Department[];
    departments?: Department[];
    teachingCircleIds?: number[];
    halaqaIds?: number[];
  }) => adminUsers<{ data: StaffUser }>("create", undefined, body),

  update: (
    id: number,
    body: Partial<{
      name: string;
      password: string;
      role: Role;
      adminScope: AdminScope;
      sectionIds: Department[];
      departments: Department[];
      is_active: boolean;
      teachingCircleIds: number[];
      halaqaIds: number[];
    }>
  ) => adminUsers<{ data: StaffUser }>("update", id, body),

  /**
   * تعيين كلمة مرور جديدة — مسار مستقل محصور بالمدير، حدّه الأدنى ثمانية أحرف.
   */
  setPassword: (id: number, password: string) =>
    adminUsers<{ data: StaffUser }>("set-password", id, { password }),

  /** تعطيل الحساب — لا حذف فعلي حفاظاً على السجلات المرتبطة. */
  deactivate: (id: number) => adminUsers<{ data: StaffUser }>("deactivate", id),

  /**
   * حذف نهائي للحساب — لا رجعة فيه. السجلات المرتبطة تبقى بلا صاحب
   * (الحضور والتسميع والنقاط) والحلقة تصبح بلا أستاذ.
   */
  remove: (id: number) =>
    adminUsers<{ data: { id: number; name: string } }>("delete", id),

  /** الحلقات المسندة إلى مستخدم. */
  halaqat: (id: number) =>
    get<{ data: { id: number; name: string; department: Department | null; isPrimary: number }[] }>(`/users/${id}/halaqat`),

  /** استبدال كامل لقائمة الحلقات المسندة. */
  assignHalaqat: (id: number, halaqaIds: number[]) =>
    put<{ data: { id: number; name: string }[] }>(`/users/${id}/halaqat`, { halaqaIds }),
};

/* ==================== شهادات وسبر الأوقاف ==================== */

/** سجلّات سبر الأوقاف — كلها محصورة بالمدير (الخادم يرد 403 لغيره). */
export const awqafApi = {
  /** meta.months يحمل كل الأشهر المسجَّلة، لا أشهر النتيجة المفلترة. */
  list: (params?: { month?: string; status?: AwqafStatus; halaqaId?: number }) =>
    get<{ data: AwqafRecord[]; meta: { months: string[]; pointsPerJuz: number } }>("/awqaf", params),

  get: (id: number) => get<{ data: AwqafRecord }>(`/awqaf/${id}`),

  create: (body: {
    studentId: number;
    examMonth: string;
    status?: AwqafStatus;
    /** جزء واحد على الأقل؛ النقاط عند النجاح 100 × عددها. */
    juzList: number[];
  }) => post<{ data: AwqafRecord }>("/awqaf", body),

  update: (
    id: number,
    body: Partial<{ status: AwqafStatus; examMonth: string; juzList: number[] }>
  ) => patch<{ data: AwqafRecord }>(`/awqaf/${id}`, body),

  /** حذف فعلي — السجل ليس مرجعاً لبيانات أخرى. */
  remove: (id: number) => del<void>(`/awqaf/${id}`),
};

/* ==================== لوحة الإحصاءات ==================== */

export const statisticsApi = {
  dashboard: (department: Department | null) =>
    get<{ data: StatisticsDashboard }>("/statistics/dashboard", {
      department: department ?? undefined,
    }),
  async preview(mosqueId: number, seasonLabel: string, startedAt: string): Promise<ClosePreview> {
    if (isDemoMode()) throw new ApiError(403, "Demo mode");
    return checked(getSupabase().rpc("rpc_preview_season_close", {
      p_mosque_id: mosqueId, p_season_label: seasonLabel, p_started_at: startedAt,
    }));
  },
  async close(preview: ClosePreview, confirmation: string, acknowledged: boolean) {
    if (isDemoMode()) throw new ApiError(403, "Demo mode");
    return checked(getSupabase().rpc("rpc_close_season", {
      p_mosque_id: preview.mosqueId, p_season_label: preview.seasonLabel, p_started_at: preview.startedAt,
      p_confirmation: confirmation, p_acknowledged: acknowledged, p_preview: preview,
    }));
  },
};
