import { db } from "../db/index.js";

export interface PublicMosque {
  id: number;
  name: string;
  slug: string;
  logoUrl: string | null;
  isActive: boolean;
}

interface MosqueRow {
  id: number;
  name: string;
  slug: string;
  logo_url: string | null;
  is_active: boolean | number;
}

export async function findPublicMosque(selector: {
  slug?: string;
  mosqueId?: number;
}): Promise<PublicMosque | null> {
  const row = selector.slug
    ? await db().get<MosqueRow>(
        "SELECT id, name, slug, logo_url, is_active FROM mosques WHERE slug = ?",
        [selector.slug]
      )
    : selector.mosqueId
      ? await db().get<MosqueRow>(
          "SELECT id, name, slug, logo_url, is_active FROM mosques WHERE id = ?",
          [selector.mosqueId]
        )
      : await db().get<MosqueRow>(
          "SELECT id, name, slug, logo_url, is_active FROM mosques WHERE slug = ?",
          ["al-anis"]
        );

  if (!row || !Boolean(row.is_active)) return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    logoUrl: row.logo_url,
    isActive: Boolean(row.is_active),
  };
}