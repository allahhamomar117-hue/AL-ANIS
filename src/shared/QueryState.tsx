import { useTranslation } from "react-i18next";
import { LoadTimeoutError } from "../lib/loadTimeout";

export { default as LoadingState } from "./AppLoading";

/** حالة الخطأ مع زر إعادة المحاولة. */
export function ErrorState({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  const message = error instanceof LoadTimeoutError
    ? t("state.loadTimeout")
    : error instanceof Error ? error.message : t("state.error");

  /*
   * 403 ليس عطلاً بل حدّ صلاحيات: يقع حين يُفتح رابط لطالب خارج نطاق
   * المدرّس (رابط محفوظ، أو طالب نُقل بعد آخر تحديث للقائمة). عرضه
   * بمظهر الأعطال — ⚠ و"حدث خطأ" وزر إعادة محاولة لن تنجح أبداً — يُفزع
   * المستخدم بلا سبب، فنفصله برسالة هادئة وطريق عودة.
   */
  const status = (error as { status?: number } | null)?.status;

  if (status === 409 && (error as { details?: unknown }).details === "season_closed") {
    return <EmptyState icon="🗂️" message={t("statistics.closedDay")} />;
  }
  if (status === 403) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
        <span className="text-4xl">🔒</span>
        <p className="font-bold text-gray-800 dark:text-white">{t("state.forbiddenTitle")}</p>
        <p className="max-w-md text-sm text-gray-600 dark:text-gray-300">
          {t("state.forbiddenHint")}
        </p>
        <button
          onClick={() => window.history.back()}
          className="btn-primary mt-2"
        >
          {t("state.goBack")}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
      <span className="text-4xl">⚠️</span>
      <p className="font-bold text-red-700 dark:text-red-400">{t("state.error")}</p>
      <p className="max-w-md text-sm text-gray-600 dark:text-gray-300">{message}</p>
      {onRetry && (
        <button
          onClick={onRetry}
          className="btn-primary mt-2"
        >
          {t("state.retry")}
        </button>
      )}
    </div>
  );
}

/** حالة عدم وجود بيانات. */
export function EmptyState({ message, icon = "📋" }: { message?: string; icon?: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-gray-500 dark:text-gray-300">
      <span className="text-4xl">{icon}</span>
      <p className="text-sm">{message ?? t("state.empty")}</p>
    </div>
  );
}
