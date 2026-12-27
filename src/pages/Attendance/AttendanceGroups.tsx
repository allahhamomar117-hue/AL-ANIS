import PageHeader from "../../shared/PageHeader";
import { History } from "lucide-react";
import { LoadingRedirect } from "../../shared/AppLoading";
import HalaqaGrid from "../../shared/HalaqaGrid";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useHalaqat } from "../../lib/api/hooks";
import { useCurrentHalaqa } from "../../lib/api/useCurrentHalaqa";
import { EmptyState, ErrorState, LoadingState } from "../../shared/QueryState";

export default function AttendanceGroups() {
  const navigate = useNavigate();
  const params = useParams();
  const { t } = useTranslation();

  const { data: halaqat, isPending, isError, error, refetch } = useHalaqat();
  const current = useCurrentHalaqa();

  const handleSelectHalaqa = (id: number) => {
    navigate(`/${params?.lang || "ar"}/attendance-groups/${id}`);
  };

  // المدرّس مرتبط بحلقة واحدة: نفتحها مباشرة بلا خطوة اختيار
  if (!current.isLoading && current.isTeacher && current.halaqat.length === 1 && current.halaqaId) {
    return <LoadingRedirect to={`/${params?.lang || "ar"}/attendance-groups/${current.halaqaId}`} replace />;
  }

  return (
    <div className="app-page page-stack">
      <PageHeader title={t("attendanceGroups.title")} description={t("attendanceGroups.subtitle")}>
        <button className="btn-primary" onClick={() => navigate("attendance-record")}>
          <History aria-hidden="true" className="size-4" />
          {t("attendanceGroups.recordButton")}
        </button>
      </PageHeader>

      {isPending ? (
        <LoadingState />
      ) : isError ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : halaqat.length === 0 ? (
        <EmptyState message={t("halaqaGroups.empty")} icon="🕌" />
      ) : (
        <HalaqaGrid halaqat={halaqat} onSelect={(id) => handleSelectHalaqa(id)} />
      )}
    </div>
  );
}
