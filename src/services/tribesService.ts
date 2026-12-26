import type {
  Badge,
  Tribe,
  TribeBadge,
  TribeRecordId,
  TribeFlagSettings,
  TribeFlagRule,
  TribeLog,
  TribeStudent,
} from "@/types/tribes";
import { currentMosqueId } from "@/lib/api";

import { isDemoMode } from "@/demo/demoStore";
import { getSupabase } from "@/lib/supabase";
import { withLoadTimeout } from "@/lib/loadTimeout";

type NewRecord<T extends { id: TribeRecordId }> = Omit<T, "id">;
type RecordChanges<T extends { id: TribeRecordId }> = Partial<NewRecord<T>>;

function recordBody(body: unknown): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new Error("A record object is required for this database operation.");
  }
  return body as Record<string, unknown>;
}

async function request<T>(
  table: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  params: Record<string, string> = {},
  body?: unknown,
  mosqueId?: number,
): Promise<T> {
  if (isDemoMode()) {
    const { handleDemoTableRequest } = await import("@/demo/demoApi");
    return handleDemoTableRequest<T>(table, method, params, body);
  }

  const supabase = getSupabase();
  const scopedMosqueId = mosqueId ?? await currentMosqueId();
  const tenantBody =
    method === "POST"
      ? { ...recordBody(body), mosque_id: scopedMosqueId }
      : body;

  if (method === "GET") {
    let query = supabase.from(table).select("*").eq("mosque_id", scopedMosqueId);
    for (const [key, filter] of Object.entries(params)) {
      if (["select", "order", "limit", "on_conflict"].includes(key)) continue;
      if (filter.startsWith("eq.")) query = query.eq(key, filter.slice(3));
    }
    if (params.order) {
      const [column, direction] = params.order.split(".");
      query = query.order(column, { ascending: direction !== "desc" });
    }
    if (!params.order) query = query.order("id");
    const rows: unknown[] = [];
    const size = params.limit ? Number(params.limit) : 500;
    for (;;) {
      const { data, error } = await query.range(rows.length, rows.length + size - 1);
      if (error) throw error;
      rows.push(...data);
      if (params.limit || data.length < size) return rows as T;
    }
  }

  if (method === "POST" && params.on_conflict) {
    const { data, error } = await supabase
      .from(table)
      .upsert(recordBody(tenantBody), { onConflict: params.on_conflict })
      .select("*");
    if (error) throw error;
    return data as T;
  }
  if (method === "POST") {
    const { data, error } = await supabase
      .from(table)
      .insert(recordBody(tenantBody))
      .select("*");
    if (error) throw error;
    return data as T;
  }
  if (method === "PATCH") {
    let query = supabase
      .from(table)
      .update(recordBody(body))
      .eq("mosque_id", scopedMosqueId);
    for (const [key, filter] of Object.entries(params)) {
      if (["select", "order", "limit", "on_conflict"].includes(key)) continue;
      if (filter.startsWith("eq.")) query = query.eq(key, filter.slice(3));
    }
    const { data, error } = await query.select("*");
    if (error) throw error;
    return data as T;
  }
  let query = supabase
    .from(table)
    .delete()
    .eq("mosque_id", scopedMosqueId);
  for (const [key, filter] of Object.entries(params)) {
    if (["select", "order", "limit", "on_conflict"].includes(key)) continue;
    if (filter.startsWith("eq.")) query = query.eq(key, filter.slice(3));
  }
  const { data, error } = await query.select("*");
  if (error) throw error;
  return data as T;
}

function getRows<T>(table: string, params: Record<string, string> = {}, mosqueId?: number) {
  return withLoadTimeout(request<T[]>(table, "GET", params, undefined, mosqueId));
}

function createTableService<T extends { id: TribeRecordId }>(table: string) {
  return {
    list: (mosqueId?: number) => getRows<T>(table, {}, mosqueId),
    get: async (id: TribeRecordId) => {
      const rows = await getRows<T>(table, { id: `eq.${id}` });
      return rows[0] ?? null;
    },
    create: async (record: NewRecord<T>) => {
      const rows = await request<T[]>(table, "POST", {}, record);
      if (!rows[0]) throw new Error(`Supabase did not return the created ${table} record.`);
      return rows[0];
    },
    update: async (id: TribeRecordId, changes: RecordChanges<T>) => {
      const rows = await request<T[]>(table, "PATCH", { id: `eq.${id}` }, changes);
      if (!rows[0]) throw new Error(`No ${table} record found with id ${id}.`);
      return rows[0];
    },
  };
}

export const tribesService = createTableService<Tribe>("tribes");
export const badgesService = createTableService<Badge>("badges");
const tribeBadgesService = createTableService<TribeBadge>("tribe_badges");
export const tribeFlagSettingsService = {
  get: async () => {
    const rows = await getRows<TribeFlagSettings>("tribe_flag_settings", {
      id: "eq.1",
    });
    if (!rows[0]) throw new Error("Tribe flag settings (id=1) were not found.");
    return rows[0];
  },
  update: async (changes: Partial<Omit<TribeFlagSettings, "id">>) => {
    const rows = await request<TribeFlagSettings[]>(
      "tribe_flag_settings",
      "PATCH",
      { id: "eq.1" },
      changes,
    );
    if (!rows[0]) throw new Error("Tribe flag settings (id=1) were not updated.");
    return rows[0];
  },
};

export const deleteTribe = (id: TribeRecordId) =>
  request<void>("tribes", "DELETE", { id: `eq.${id}` });

export const deleteBadge = (id: TribeRecordId) =>
  request<void>("badges", "DELETE", { id: `eq.${id}` });

export const tribeStudentsService = {
  async save(changes: { studentId: number; tribeId: TribeRecordId }[]) {
    if (isDemoMode()) {
      for (const { studentId, tribeId } of changes) {
        if (tribeId === "") await this.unassign(studentId);
        else await this.assign(studentId, tribeId);
      }
      return;
    }
    const { error } = await getSupabase().rpc("rpc_assign_tribes", {
      p_mosque_id: await currentMosqueId(),
      p_changes: changes.map(item => ({ student_id: item.studentId, tribe_id: item.tribeId || null })),
    });
    if (error) throw error;
  },
  list: () => getRows<TribeStudent>("tribe_students"),
  assign: async (studentId: number, tribeId: TribeRecordId) => {
    const rows = await request<TribeStudent[]>(
      "tribe_students",
      "POST",
      { on_conflict: "student_id" },
      { student_id: studentId, tribe_id: tribeId },
    );
    if (!rows[0]) throw new Error("Supabase did not return the saved tribe assignment.");
    return rows[0];
  },
  unassign: (studentId: number) =>
    request<void>("tribe_students", "DELETE", { student_id: `eq.${studentId}` }),
};

const tribeLogsService = {
  create: async (record: Omit<TribeLog, "id" | "created_at"> & { created_at?: string }) => {
    const rows = await request<TribeLog[]>("tribe_logs", "POST", {}, record);
    if (!rows[0]) throw new Error("Supabase did not return the created tribe log.");
    return rows[0];
  },
};

async function changeTribeScore(tribeId: TribeRecordId, delta: number): Promise<Tribe> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const tribe = await tribesService.get(tribeId);
    if (!tribe) throw new Error(`No tribe found with id ${tribeId}.`);

    const rows = await request<Tribe[]>(
      "tribes",
      "PATCH",
      { id: `eq.${tribeId}`, score: `eq.${tribe.score}` },
      { score: tribe.score + delta },
    );
    if (rows[0]) return rows[0];
  }

  throw new Error("Could not update the tribe score after repeated concurrent changes.");
}

export async function awardBadgeToTribe(
  tribeId: TribeRecordId,
  badgeId: TribeRecordId,
  note: string,
  actorName: string,
): Promise<TribeLog> {
  if (!isDemoMode()) {
    const { data, error } = await getSupabase().rpc("rpc_award_badge", {
      p_mosque_id: await currentMosqueId(), p_tribe_id: tribeId, p_badge_id: badgeId, p_note: note,
    });
    if (error) throw error;
    return data as TribeLog;
  }
  const [tribe, badge, existingAwards] = await Promise.all([
    tribesService.get(tribeId),
    badgesService.get(badgeId),
    getRows<TribeBadge>("tribe_badges", {
      tribe_id: `eq.${tribeId}`,
      badge_id: `eq.${badgeId}`,
      limit: "1",
    }),
  ]);
  if (!tribe) throw new Error("The selected tribe was not found.");
  if (!badge) throw new Error("The selected badge was not found.");
  if (existingAwards.length > 0) {
    throw new Error("This tribe has already earned that badge.");
  }

  const tribeBadge = await tribeBadgesService.create({
    tribe_id: tribeId,
    badge_id: badgeId,
    earned_at: new Date().toISOString(),
  });
  let scoreChanged = false;

  try {
    await changeTribeScore(tribeId, badge.required_flags);
    scoreChanged = true;
    const trimmedNote = note.trim();
    return await tribeLogsService.create({
      tribe_id: tribeId,
      student_id: null,
      student_name: actorName,
      flags_added: badge.required_flags,
      reason: `منح درع «${badge.title}» لقبيلة «${tribe.name}»${trimmedNote ? `: ${trimmedNote}` : ""}`,
    });
  } catch (error) {
    const rollbackErrors: unknown[] = [];
    if (scoreChanged) {
      try {
        await changeTribeScore(tribeId, -badge.required_flags);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    try {
      await request<void>("tribe_badges", "DELETE", {
        id: `eq.${tribeBadge.id}`,
      });
    } catch (rollbackError) {
      rollbackErrors.push(rollbackError);
    }
    if (rollbackErrors.length > 0) {
      throw new Error(
        "Badge award failed and could not be fully rolled back; manual reconciliation is required.",
      );
    }
    throw error;
  }
}

export async function awardTribeFlagsForEvent(
  studentIds: number[],
  rule: TribeFlagRule,
  multiplier: number,
  actionText: string,
): Promise<void> {
  if (studentIds.length === 0 || multiplier === 0) return;
  if (!Number.isSafeInteger(multiplier) || multiplier < 0) {
    throw new Error("The flag multiplier must be a non-negative integer.");
  }

  if (!isDemoMode()) {
    const { error } = await getSupabase().rpc("rpc_award_flags", {
      p_mosque_id: await currentMosqueId(), p_students: studentIds, p_rule: rule,
      p_multiplier: multiplier, p_reason: actionText,
    });
    if (error) throw error;
    return;
  }
  const { awardDemoFlags } = await import("@/demo/demoApi");
  awardDemoFlags(studentIds, rule, multiplier, actionText);
}
