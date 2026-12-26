import AppLoading, { LoadingRedirect } from "./AppLoading";
import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../context/authContext";
import { LoadTimeoutError } from "../lib/loadTimeout";
import { ErrorState } from "./QueryState";

/**
 * حارس المسارات: لا يُعرض المحتوى إلا لجلسة صالحة.
 *
 * - لا يوجد رمز، أو الرمز منتهٍ/غير صالح (401/403) → تحويل حتمي إلى /login.
 * - الخادم متوقف أو خطأ شبكة → رسالة وإعادة محاولة، بلا طرد المستخدم.
 *
 * يُحفظ المسار المقصود في state.from ليعود إليه بعد الدخول.
 */
export default function ProtectedRoute({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const location = useLocation();
  const { user, hasSession, isLoading, error, refresh } = useAuth();

  if (isLoading) return <AppLoading />;

  if (error || !user) {
    const status = (error as { status?: number } | null)?.status;
    const unauthorized = status === 401 || status === 403;
    const timedOut = error instanceof LoadTimeoutError;

    // انتهاء مهلة استعادة الجلسة لا يعني أن المستخدم سجّل الخروج.
    if (unauthorized || (!hasSession && !timedOut)) {
      return <LoadingRedirect to="/login" replace state={{ from: location.pathname }} />;
    }

    // A timed-out Supabase initialization or shared profile read may still be
    // pending. Start a fresh client on retry without clearing the saved session.
    return (
      <div className="min-h-screen bg-white dark:bg-dark-light">
        <ErrorState
          error={timedOut ? error : new Error(t("state.sessionError"))}
          onRetry={timedOut ? () => window.location.reload() : refresh}
        />
      </div>
    );
  }

  return <>{children}</>;
}
