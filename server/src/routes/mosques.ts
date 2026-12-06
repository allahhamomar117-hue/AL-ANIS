import { Router } from "express";
import { z } from "zod";
import { db } from "../db/index.js";
import { ApiError, asyncHandler, parse } from "../lib/http.js";
import { requireAuth, requireSuperAdmin } from "../middleware/auth.js";
import { hashPassword } from "../lib/password.js";
import { saveAvatar } from "../lib/avatars.js";
import { findPublicMosque } from "../services/publicMosque.js";
import { getMosqueSettings } from "../services/mosqueSettings.js";

export const mosquesRouter = Router();

const logoSchema = z.union([
  z.string().url().refine((value) => /^https?:\/\//i.test(value)),
  z.string().startsWith("/api/uploads/"),
  z.string().startsWith("data:image/"),
]);

function normalizedName(value: string): string {
  return value.replace(/[\s\u00a0\u200e\u200f\u2066-\u2069]+/g, " ").trim().toLowerCase();
}

/** SQLite يُعيد is_active رقماً (0/1)؛ الواجهة تنتظر قيمة منطقية. */
function withBooleanActive<T>(mosque: T): T {
  if (mosque && typeof mosque === "object" && "isActive" in mosque) {
    return { ...mosque, isActive: Boolean((mosque as { isActive: unknown }).isActive) };
  }
  return mosque;
}

async function resolveLogo(logoUrl: string | null | undefined): Promise<string | null | undefined> {
  if (logoUrl?.startsWith("data:image/")) return saveAvatar(logoUrl);
  return logoUrl;
}

mosquesRouter.get(
  "/",
  requireAuth,
  requireSuperAdmin,
  asyncHandler(async (_req, res) => {
    const data = await db().all<{
      id: number;
      name: string;
      slug: string;
      logoUrl: string | null;
      isActive: number | boolean;
      studentCount: number;
      userCount: number;
    }>(
      `SELECT m.id, m.name, m.slug, m.logo_url AS "logoUrl", m.is_active AS "isActive",
              (SELECT COUNT(*) FROM students s WHERE s.mosque_id = m.id) AS "studentCount",
              (SELECT COUNT(*) FROM users u WHERE u.mosque_id = m.id) AS "userCount"
       FROM mosques m ORDER BY m.name`
    );
    res.json({ data: data.map((mosque) => ({ ...mosque, isActive: Boolean(mosque.isActive) })) });
  })
);

mosquesRouter.post(
  "/",
  requireAuth,
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(160),
        slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
        logoUrl: logoSchema.nullable().optional(),
        adminName: z.string().trim().min(3).max(80),
        adminPassword: z.string().min(8).max(200),
      }),
      req.body
    );
    const logoUrl = await resolveLogo(body.logoUrl);
    const mosque = await db().tx(async (tx) => {
      if (await tx.get("SELECT id FROM mosques WHERE slug = ?", [body.slug])) {
        throw ApiError.conflict("معرّف الجامع مستخدم مسبقاً");
      }
      const users = await tx.all<{ name: string; username: string | null }>(
        "SELECT name, username FROM users"
      );
      const adminName = normalizedName(body.adminName);
      if (
        users.some(
          (user) =>
            normalizedName(user.name) === adminName ||
            (user.username !== null && normalizedName(user.username) === adminName)
        )
      ) {
        throw ApiError.conflict("الاسم مستخدم مسبقاً");
      }

      const inserted = await tx.run(
        "INSERT INTO mosques (name, slug, logo_url) VALUES (?, ?, ?)",
        [body.name, body.slug, logoUrl ?? null]
      );
      await tx.run(
        "INSERT INTO users (mosque_id, name, username, password_hash, role) VALUES (?, ?, ?, ?, 'ADMIN')",
        [inserted.lastInsertRowid, body.adminName, body.adminName, hashPassword(body.adminPassword)]
      );
      return tx.get(
        `SELECT id, name, slug, logo_url AS "logoUrl", is_active AS "isActive"
         FROM mosques WHERE id = ?`,
        [inserted.lastInsertRowid]
      );
    });
    res.status(201).json({ data: withBooleanActive(mosque) });
  })
);

mosquesRouter.patch(
  "/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) throw ApiError.badRequest("معرّف الجامع غير صالح");
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    if (!isSuperAdmin && (req.user!.role !== "ADMIN" || req.user!.adminScope !== "MOSQUE" || req.user!.mosqueId !== id)) {
      throw ApiError.forbidden("لا يمكنك تعديل بيانات هذا الجامع");
    }

    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(160).optional(),
        slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
        logoUrl: logoSchema.nullable().optional(),
        isActive: z.boolean().optional(),
      }).refine((value) => Object.keys(value).length > 0, "أرسل حقلاً واحداً على الأقل"),
      req.body
    );
    if (!isSuperAdmin && (body.slug !== undefined || body.isActive !== undefined)) {
      throw ApiError.forbidden("مدير الجامع يستطيع تعديل الاسم والشعار فقط");
    }

    const fields: string[] = [];
    const values: (string | number | boolean | null)[] = [];
    if (body.name !== undefined) { fields.push("name = ?"); values.push(body.name); }
    if (body.slug !== undefined) { fields.push("slug = ?"); values.push(body.slug); }
    if (body.logoUrl !== undefined) { fields.push("logo_url = ?"); values.push((await resolveLogo(body.logoUrl)) ?? null); }
    if (body.isActive !== undefined) { fields.push("is_active = ?"); values.push(body.isActive); }
    values.push(id);

    const result = await db().run(`UPDATE mosques SET ${fields.join(", ")} WHERE id = ?`, values);
    if (!result.changes) throw ApiError.notFound("الجامع غير موجود");
    const mosque = await db().get(
      `SELECT id, name, slug, logo_url AS "logoUrl", is_active AS "isActive"
       FROM mosques WHERE id = ?`,
      [id]
    );
    res.json({ data: withBooleanActive(mosque) });
  })
);

mosquesRouter.get(
  "/:id/settings",
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) throw ApiError.badRequest("معرّف الجامع غير صالح");
    if (
      req.user!.role !== "SUPER_ADMIN" &&
      (req.user!.role !== "ADMIN" || req.user!.adminScope !== "MOSQUE" || req.user!.mosqueId !== id)
    ) {
      throw ApiError.forbidden("لا يمكنك عرض إعدادات هذا الجامع");
    }
    const settings = await getMosqueSettings(id);
    res.json({ data: settings });
  })
);

mosquesRouter.patch(
  "/:id/settings",
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) throw ApiError.badRequest("معرّف الجامع غير صالح");
    const isSuperAdmin = req.user!.role === "SUPER_ADMIN";
    if (!isSuperAdmin && (req.user!.role !== "ADMIN" || req.user!.adminScope !== "MOSQUE" || req.user!.mosqueId !== id)) {
      throw ApiError.forbidden("لا يمكنك تعديل إعدادات هذا الجامع");
    }
    const body = parse(
      z.object({
        attendancePresent: z.number().int().min(0).max(1_000_000).optional(),
        recitationExcellent: z.number().int().min(0).max(1_000_000).optional(),
        recitationGood: z.number().int().min(0).max(1_000_000).optional(),
        recitationNeeds: z.number().int().min(0).max(1_000_000).optional(),
        recitationMin: z.number().int().min(0).max(1_000_000).optional(),
        fajrPerPrayer: z.number().int().min(0).max(1_000_000).optional(),
        awqafPerJuz: z.number().int().min(0).max(1_000_000).optional(),
        assignmentDone: z.number().int().min(0).max(1_000_000).optional(),
        studentBoardEnabled: z.boolean().optional(),
        studentBoardPausedMessage: z.string().trim().min(1).max(500).optional(),
        quickAddReasons: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
        quickDeductReasons: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
      }).refine((value) => Object.keys(value).length > 0, "أرسل إعداداً واحداً على الأقل"),
      req.body,
    );
    const columns: Record<keyof typeof body, string> = {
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
    };
    const fields: string[] = [];
    const values: (string | number | boolean)[] = [];
    for (const [key, value] of Object.entries(body)) {
      if (value === undefined) continue;
      fields.push(`${columns[key as keyof typeof body]} = ?`);
      values.push(Array.isArray(value) ? JSON.stringify(value) ?? "[]" : value);
    }
    values.push(id);
    const result = await db().run(`UPDATE mosques SET ${fields.join(", ")} WHERE id = ?`, values);
    if (!result.changes) throw ApiError.notFound("الجامع غير موجود");
    res.json({ data: await getMosqueSettings(id) });
  })
);

mosquesRouter.get(
  "/public/:slug",
  asyncHandler(async (req, res) => {
    const mosque = await findPublicMosque({ slug: req.params.slug });
    if (!mosque) throw ApiError.notFound("الجامع غير موجود أو غير مفعّل");
    res.json({ mosque });
  })
);

