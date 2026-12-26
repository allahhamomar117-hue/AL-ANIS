import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, authApi, mosquesApi } from "../lib/api";
import {
  getSelectedMosqueId,
  setSelectedMosqueId,
  type MosqueSelection,
} from "../lib/api/client";
import { qk } from "../lib/api/queryKeys";
import type { PublicMosque } from "../lib/api/types";
import { AuthContext, type AuthContextValue } from "./authContext";
import {
  exitDemoMode,
  getDemoSnapshot,
  getDemoUser,
  subscribeDemoStore,
} from "../demo/demoStore";
import { getSupabase } from "../lib/supabase";

const supabaseConfigured = Boolean(
  import.meta.env.VITE_SUPABASE_URL?.trim() &&
  import.meta.env.VITE_SUPABASE_ANON_KEY?.trim(),
);

/**
 * مزوّد حالة المصادقة: يقرأ جلسة Supabase وملف المستخدم ويوفّر الدور والحلقة
 * لكل الصفحات، مع دالتَي دخول وخروج.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const demo = useSyncExternalStore(
    subscribeDemoStore,
    getDemoSnapshot,
    getDemoSnapshot,
  );

  /**
   * الرمز كحالة React ليكون تفاعلياً، وهو جزء من مفتاح الاستعلام حتى
   * يبدأ جلب ملف المستخدم من جديد عند تغيّر جلسة Supabase.
   */
  const [token, setToken] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<unknown>(null);
  const [selectedMosqueId, setSelectedMosqueState] = useState<MosqueSelection>(
    getSelectedMosqueId,
  );
  const [mosqueOverride, setMosqueOverride] = useState<PublicMosque | null>(
    null,
  );
  useEffect(() => {
    if (!supabaseConfigured || demo.isDemoMode) return;
    let active = true;
    const supabase = getSupabase();

    const timeout = window.setTimeout(() => {
      if (!active) return;
      setAuthError(new Error("انتهت مهلة استعادة الجلسة"));
      setAuthReady(true);
    }, 25_000);
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      window.clearTimeout(timeout);
      setToken(session?.access_token ?? null);
      setAuthError(null);
      setAuthReady(true);
    });

    // INITIAL_SESSION also fires for a restored or absent session.
    return () => {
      window.clearTimeout(timeout);
      active = false;
      data.subscription.unsubscribe();
    };
  }, [demo.isDemoMode]);

  useEffect(() => {
    if (!demo.data) return;
    void queryClient.invalidateQueries({ queryKey: qk.fajr.leaderboard() });
    void queryClient.invalidateQueries({ queryKey: qk.statistics.all });
  }, [demo.data, queryClient]);

  const session = useQuery({
    queryKey: [...qk.auth.me, token],
    queryFn: async () => {
      const { user } = await authApi.me();
      return user;
    },
    enabled: Boolean(token) && !demo.isDemoMode,
    retry: false,
    staleTime: 5 * 60_000,
  });

  const mosqueList = useQuery({
    queryKey: ["mosques", "all"],
    queryFn: async () => {
      const result = await mosquesApi.list();
      /*
       * اختيارٌ محفوظ لجامعٍ لم يعد موجوداً (حُذف، أو قاعدة أخرى) يجعل كل
       * طلب يُردّ بـ404 «الجامع غير موجود» فتتعطّل الواجهة كلها — فيُعاد
       * إلى جامع الحساب. (طلب /mosques نفسه لا يحمل mosqueId، راجع client.ts)
       */
      const selected = getSelectedMosqueId();
      if (
        typeof selected === "number" &&
        !result.data.some((mosque) => mosque.id === selected)
      ) {
        setSelectedMosqueId(null);
        setSelectedMosqueState(null);
        void queryClient.invalidateQueries({
          predicate: (query) => query.queryKey[0] !== "mosques",
        });
      }
      return result;
    },
    enabled: session.data?.role === "SUPER_ADMIN" && !demo.isDemoMode,
    staleTime: 60_000,
  });

  const login = useCallback(
    async (name: string, password: string) => {
      // الترتيب مهم: نحصل على الرمز أولاً. تفريغ الذاكرة قبل ذلك يُطلق
      // إعادة جلب لـ /auth/me بلا رمز، فيفشل 401 ويُفسد الجلسة الجديدة.
      const { token: nextToken, user } = await authApi.login(name, password);
      setSelectedMosqueId(null);
      setSelectedMosqueState(null);
      setMosqueOverride(null);
      queryClient.removeQueries({ predicate: query => query.queryKey[0] !== qk.auth.me[0] });
      queryClient.setQueryData([...qk.auth.me, nextToken], user);
      return user;
    },
    [queryClient],
  );

  const logout = useCallback(() => {
    exitDemoMode();
    if (demo.isDemoMode) {
      queryClient.clear();
      return;
    }
    setSelectedMosqueId(null);
    setSelectedMosqueState(null);
    setMosqueOverride(null);
    if (token) {
      void authApi.logout().catch((error: unknown) => setAuthError(error));
    }
    localStorage.removeItem("canResend");
    queryClient.clear();
  }, [queryClient, token, demo.isDemoMode]);

  const sessionUser = demo.isDemoMode ? getDemoUser() : (session.data ?? null);
  const isSuperAdminSession = sessionUser?.role === "SUPER_ADMIN";
  const isAllMosques = isSuperAdminSession && selectedMosqueId === "all";
  const selectedMosque =
    isSuperAdminSession && typeof selectedMosqueId === "number"
      ? (mosqueList.data?.data.find(
          (mosque) => mosque.id === selectedMosqueId,
        ) ?? null)
      : null;
  const activeMosque = selectedMosque ?? sessionUser?.mosque ?? null;
  const displayedMosque =
    !demo.isDemoMode && mosqueOverride?.id === activeMosque?.id ? mosqueOverride : activeMosque;
  // ثابت المرجع بين الرسمات ما لم يتغيّر مصدره، فلا يُعاد بناء قيمة السياق بلا داعٍ
  const user = useMemo(
    () =>
      sessionUser && displayedMosque
        ? {
            ...sessionUser,
            mosqueId: displayedMosque.id,
            mosque: displayedMosque,
          }
        : sessionUser,
    [sessionUser, displayedMosque],
  );
  const { isPending, isError, error, refetch } = session;

  const selectMosque = useCallback(
    (id: MosqueSelection) => {
      setSelectedMosqueId(id);
      setSelectedMosqueState(id);
      setMosqueOverride(null);
      void queryClient.invalidateQueries();
    },
    [queryClient],
  );

  const updateMosque = useCallback(
    (mosque: PublicMosque) => {
      if (demo.isDemoMode) return;
      setMosqueOverride(mosque);
      queryClient.setQueryData<{
        data: (PublicMosque & { studentCount: number; userCount: number })[];
      }>(
        ["mosques", "all"],
        (current) =>
          current && {
            ...current,
            data: current.data.map((item) =>
              item.id === mosque.id ? { ...item, ...mosque } : item,
            ),
          },
      );
    },
    [queryClient, demo.isDemoMode],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      role: user?.role ?? null,
      halaqaId: user?.halaqa_id ?? null,
      halaqaName: user?.halaqa_name ?? null,
      halaqat: user?.halaqat ?? [],
      // المشرف يرى كل البيانات كالمدير (نطاق القراءة)؛ لكنه لا يدير
      // حسابات الكادر ولا سجلّات الطلاب — دوره تشغيلي يومي
      /*
       * الأقسام تخصّ الإداريين وحدهم — يطابق departmentScope على الخادم.
       * المدرّس تُعاد له فارغةً لأن نطاقه حلقاته المسندة لا أقسامه.
       */
      // وحساب العرض كالإداريين: نطاقه أقسامه (scopedByDepartments على الخادم)
      departments:
        user?.role === "ADMIN" ||
        user?.role === "SUPERVISOR" ||
        user?.role === "VIEWER"
          ? user.departments
          : [],
      isSuperAdmin: user?.role === "SUPER_ADMIN",
      isAdmin:
        user?.role === "SUPER_ADMIN" ||
        user?.role === "ADMIN" ||
        user?.role === "SUPERVISOR",
      isTeacher: user?.role === "TEACHER",
      isSupervisor: user?.role === "SUPERVISOR",
      isViewer: user?.role === "VIEWER",
      canManageStudents: user?.role === "ADMIN" || user?.role === "SUPER_ADMIN",
      canManageUsers: user?.role === "ADMIN" || user?.role === "SUPER_ADMIN",
      hasSession: Boolean(token),
      isLoading:
        !demo.isDemoMode &&
        supabaseConfigured &&
        (!authReady || (Boolean(token) && isPending)),
      error: demo.isDemoMode
        ? null
        : token
          ? isError
            ? error
            : authError
          : supabaseConfigured
            ? new ApiError(401, "يجب تسجيل الدخول")
            : new Error("Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY."),
      login,
      logout,
      refresh: () => void refetch(),
      selectMosque,
      updateMosque,
      isAllMosques,
      mosques: isSuperAdminSession ? (mosqueList.data?.data ?? []) : [],
    }),
    [
      user,
      token,
      authReady,
      authError,
      demo.isDemoMode,
      isPending,
      isError,
      error,
      refetch,
      login,
      logout,
      selectMosque,
      updateMosque,
      isAllMosques,
      isSuperAdminSession,
      mosqueList.data,
    ],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}
