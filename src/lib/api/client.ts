/**
 * عميل API الأنيس.
 *
 * في التطوير يُترك VITE_API_BASE_URL فارغاً فتذهب الطلبات إلى `/api` نسبياً
 * ويلتقطها وسيط Vite ويمرّرها إلى http://localhost:4000.
 *
 * في الاستضافة (Render / Railway) تُنشر الواجهة كملفات ثابتة على نطاق،
 * والخادم على نطاق آخر، فلا وجود لوسيط. عندها يُضبط المتغيّر على أصل
 * الخادم — مثل https://anis-api-demo.onrender.com — فتُبنى الطلبات مطلقة.
 * (لا تضع `/api` في نهايته؛ العميل يضيفه بنفسه.)
 */
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");

import { handleDemoApiRequest } from "../../demo/demoApi";
import { isDemoMode } from "../../demo/demoStore";

/**
 * رابط ملف يقدّمه الخادم (صور الطلاب) بعد ضمّ أصل الـ API إليه.
 *
 * الخادم يعيد مسارات نسبية مثل `/api/uploads/avatars/<اسم>.jpg`، وهي تصلح
 * في التطوير فقط؛ على الاستضافة المنفصلة يجب أن تشير إلى نطاق الخادم.
 * الروابط المطلقة (http://…) وروابط data: تُترك كما هي.
 */
export function assetUrl(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  if (/^(https?:|data:|blob:)/i.test(path)) return path;
  return `${API_BASE_URL}${path}`;
}

const TOKEN_KEY = "anis.token";
const MOSQUE_SCOPE_KEY = "anis.mosqueId";

/** اختيار السوبر أدمن: جامع محدد، أو "all" لجميع الجوامع، أو null لجامع حسابه. */
export type MosqueSelection = number | "all" | null;

export function getSelectedMosqueId(): MosqueSelection {
  const raw = localStorage.getItem(MOSQUE_SCOPE_KEY);
  if (raw === "all") return "all";
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function setSelectedMosqueId(id: MosqueSelection): void {
  if (id) localStorage.setItem(MOSQUE_SCOPE_KEY, String(id));
  else localStorage.removeItem(MOSQUE_SCOPE_KEY);
}

/**
 * القراءات التي يدعم فيها الخادم وضع «جميع الجوامع» (مطابقة لـ
 * ALL_MOSQUES_READS في server/src/middleware/auth.ts).
 */
const ALL_MOSQUES_READS = [/^\/statistics(\/|$)/, /^\/students\/?$/, /^\/awqaf\/?$/];

export function supportsAllMosques(method: string, path: string): boolean {
  return method === "GET" && ALL_MOSQUES_READS.some((pattern) => pattern.test(path));
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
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

type Query = Record<string, string | number | boolean | undefined | null>;

function withQuery(path: string, query?: Query): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      params.append(key, String(value));
    }
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

async function request<T>(
  method: string,
  path: string,
  options: { body?: unknown; query?: Query } = {}
): Promise<T> {
  if (isDemoMode()) {
    return await handleDemoApiRequest(method as "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path, options.body, options.query) as T;
  }

  const token = getToken();
  const query = { ...options.query };
  const selectedMosqueId = getSelectedMosqueId();
  /*
   * mosqueId صريح في الطلب (مثل إضافة طالب إلى جامع اختير في النافذة) يغلب
   * الاختيار العام. و"all" لا يُرسل إلا للقراءات التي تدعمه؛ ما عداها في
   * هذا الوضع يذهب بلا mosqueId (جامع الحساب) — والواجهة لا تفتح صفحاتها
   * أصلاً في وضع «جميع الجوامع» (راجع MainLayout).
   */
  if (
    token &&
    query.mosqueId === undefined &&
    selectedMosqueId &&
    !path.includes("/public/") &&
    !path.startsWith("/auth/") &&
    // مسارات الجوامع تأخذ الجامع من المسار نفسه (/mosques/:id) لا من النطاق
    !path.startsWith("/mosques") &&
    (selectedMosqueId !== "all" || supportsAllMosques(method, path))
  ) {
    query.mosqueId = selectedMosqueId;
  }

  const res = await fetch(`${API_BASE_URL}/api${withQuery(path, query)}`, {
    method,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 204) return undefined as T;

  const payload = await res.json().catch(() => null);

  if (!res.ok) {
    if (res.status === 401) setToken(null);
    throw new ApiError(
      res.status,
      (payload as { error?: string })?.error ?? "تعذّر الاتصال بالخادم",
      (payload as { details?: unknown })?.details
    );
  }

  return payload as T;
}

export const api = {
  get: <T>(path: string, query?: Query) => request<T>("GET", path, { query }),
  post: <T>(path: string, body?: unknown, query?: Query) => request<T>("POST", path, { body, query }),
  put: <T>(path: string, body?: unknown, query?: Query) => request<T>("PUT", path, { body, query }),
  patch: <T>(path: string, body?: unknown, query?: Query) => request<T>("PATCH", path, { body, query }),
  delete: <T>(path: string, query?: Query) => request<T>("DELETE", path, { query }),
};
