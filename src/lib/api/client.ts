const LEGACY_API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");

const MOSQUE_SCOPE_KEY = "anis.mosqueId";

/** اختيار السوبر أدمن: جامع محدد، أو "all" لجميع الجوامع، أو null لجامع حسابه. */
export type MosqueSelection = number | "all" | null;

export function getSelectedMosqueId(): MosqueSelection {
  try {
    const raw = localStorage.getItem(MOSQUE_SCOPE_KEY);
    if (raw === "all") return "all";
    const value = Number(raw);
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  } catch {
    // The in-memory demo also works when browser storage is blocked.
    return null;
  }
}

export function setSelectedMosqueId(id: MosqueSelection): void {
  if (id) localStorage.setItem(MOSQUE_SCOPE_KEY, String(id));
  else localStorage.removeItem(MOSQUE_SCOPE_KEY);
}

/** Preserve links to images uploaded by the legacy Express deployment. */
export function assetUrl(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  if (/^(https?:|data:|blob:)/i.test(path)) return path;
  if (path.startsWith("/api/uploads/") && LEGACY_API_BASE_URL) {
    return `${LEGACY_API_BASE_URL}${path}`;
  }
  return path;
}

export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
