import {
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, authApi, getToken, mosquesApi, setToken } from "../lib/api";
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

/**
 * مزوّد حالة المصادقة: يقرأ الجلسة من /auth/me ويوفّر الدور والحلقة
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
   * الرمز كحالة React ليكون تفاعلياً، وهو جزء من مفتاح الاستعلام:
   * تغيّره يبدأ استعلاماً جديداً، فلا يتسرّب خطأ 401 من جلسة سابقة
   * إلى الجلسة الجديدة (كان يسبب ارتداداً إلى /login بعد الدخول).
   */
  const [, setTokenRevision] = useState(0);
  const [selectedMosqueId, setSelectedMosqueState] = useState<MosqueSelection>(
    getSelectedMosqueId,
  );
  const [mosqueOverride, setMosqueOverride] = useState<PublicMosque | null>(
    null,
  );
  const token = demo.isDemoMode ? null : getToken();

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
    async (username: string, password: string) => {
      // الترتيب مهم: نحصل على الرمز أولاً. تفريغ الذاكرة قبل ذلك يُطلق
      // إعادة جلب لـ /auth/me بلا رمز، فيفشل 401 ويُفسد الجلسة الجديدة.
      const { user } = await authApi.login(username, password);
      setSelectedMosqueId(null);
      setSelectedMosqueState(null);
      setMosqueOverride(null);
      queryClient.clear();
      setTokenRevision((revision) => revision + 1);
      return user;
    },
    [queryClient],
  );

  const logout = useCallback(() => {
    exitDemoMode();
    setSelectedMosqueId(null);
    setSelectedMosqueState(null);
    setMosqueOverride(null);
    setToken(null);
    setTokenRevision((revision) => revision + 1);
    localStorage.removeItem("canResend");
    queryClient.clear();
  }, [queryClient]);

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
    mosqueOverride?.id === activeMosque?.id ? mosqueOverride : activeMosque;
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
    [queryClient],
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
      isLoading: !demo.isDemoMode && Boolean(token) && isPending,
      error: demo.isDemoMode
        ? null
        : token
          ? isError
            ? error
            : null
          : new ApiError(401, "يجب تسجيل الدخول"),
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
