import { useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import StudentCard from "../../shared/StudentCard";
import HalaqaSheetHeader from "../../shared/HalaqaSheetHeader";
import { useHalaqa, useHalaqaStudents } from "../../lib/api/hooks";
import { useCurrentHalaqa } from "../../lib/api/useCurrentHalaqa";
import { EmptyState, ErrorState, LoadingState } from "../../shared/QueryState";
import { useRecitationDate } from "./useRecitationDate";

export default function RecitationPage() {
  const { id: groupId, lang = "ar" } = useParams();
  const { t } = useTranslation();
  const { date, setDate } = useRecitationDate();
  // حقل التاريخ يرسل قيمة فارغة أثناء الكتابة، فلا نستبدلها باليوم قبل اكتمالها.
  const [draftDate, setDraftDate] = useState<string>();

  const halaqaId = Number(groupId);

  // نفس علّة صفحة الحضور: قائمة الحلقات تفتح حلقة المدرّس تلقائياً،
  // فالعودة إليها ترتدّ إلى هنا. المدرّس يعود إلى الرئيسية.
  const { isTeacher } = useCurrentHalaqa();
  const backTo = isTeacher ? `/${lang}` : `/${lang}/recitation-groups`;
  const { data: halaqa } = useHalaqa(halaqaId);
  const { data: students, isPending, isError, error, refetch } = useHalaqaStudents(halaqaId);

  return (
    <div className="mx-auto max-w-6xl px-3 pt-20 pb-6 sm:px-6 md:pt-24">
      <HalaqaSheetHeader
        title={t("recitationPage.title")}
        backTo={backTo}
        backLabel={isTeacher ? t("common.backHome") : t("recitationPage.back")}
        halaqaName={halaqa?.name}
        studentCountLabel={students && t("recitationPage.studentCount", { count: students.length })}
        dateLabel={t("recitationPage.date")}
        date={draftDate ?? date}
        onDateChange={(next) => {
          setDraftDate(next);
          setDate(next);
        }}
        onDateBlur={() => setDraftDate(undefined)}
      />

      {/* Students Grid */}
      {isPending ? (
        <LoadingState />
      ) : isError ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : students.length === 0 ? (
        <EmptyState message={t("allStudents.noStudents")} icon="🧑‍🎓" />
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {students.map((student) => (
            <StudentCard
              key={student.id}
              student={student}
              to={`/${lang}/recitation-groups/${halaqaId}/students/${student.id}?date=${date}`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
