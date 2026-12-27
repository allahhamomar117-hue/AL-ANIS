import { useState } from "react";
import { useParams } from "react-router-dom";
import { UserCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { attendanceApi } from "../../lib/api";
import { awardTribeFlagsForEvent } from "@/services/tribesService";
import { qk } from "../../lib/api/queryKeys";
import type { AttendanceSheet, AttendanceStatus } from "../../lib/api/types";
import { ErrorState, LoadingState } from "../../shared/QueryState";
import { useToast } from "../../shared/toast/toastContext";
import { todayLocal } from "../../lib/format/date";
import { useCurrentHalaqa } from "../../lib/api/useCurrentHalaqa";
import { StudentSheetToolbar, StudentStatusCard } from "../../shared/StudentSheet";
import HalaqaSheetHeader from "../../shared/HalaqaSheetHeader";

export default function AttendancePage() {
  const { t } = useTranslation();
  const params = useParams();

  const halaqaId = Number(params.id);

  const today = todayLocal();
  const [date, setDate] = useState(today);

  /**
   * وجهة زر العودة.
   *
   * صفحة الحلقات تفتح حلقة المدرّس تلقائياً (Navigate في AttendanceGroups)،
   * فالعودة إليها ترتدّ فوراً إلى هذه الصفحة نفسها ويبدو الزر معطّلاً.
   * المدرّس لا قائمة حلقات له أصلاً، فنعيده إلى الرئيسية.
   */
  const { isTeacher } = useCurrentHalaqa();
  const lang = params?.lang || "ar";
  const backTo = isTeacher ? `/${lang}` : `/${lang}/attendance-groups`;

  const sheet = useQuery({
    queryKey: qk.attendance.sheet(halaqaId, date),
    queryFn: () => attendanceApi.sheet(halaqaId, date),
    select: (res) => res.data,
    enabled: Number.isFinite(halaqaId),
  });

  return (
    <div className="app-page page-stack">
      <HalaqaSheetHeader
        title={t("attendancePage.title")}
        backTo={backTo}
        backLabel={isTeacher ? t("common.backHome") : t("attendancePage.back")}
        halaqaName={sheet.data?.halaqa.name}
        dateLabel={t("attendancePage.date")}
        date={date}
        onDateChange={setDate}
        notice={sheet.data?.recorded ? t("attendancePage.recordedNotice") : undefined}
      />

      {sheet.isPending ? (
        <LoadingState />
      ) : sheet.isError ? (
        <ErrorState error={sheet.error} onRetry={() => void sheet.refetch()} />
      ) : (
        /* المفتاح يعيد تهيئة النموذج عند تغيّر الحلقة أو التاريخ، فلا حاجة لمزامنته بـ useEffect */
        <AttendanceSheetForm
          key={`${halaqaId}-${date}`}
          sheet={sheet.data}
          halaqaId={halaqaId}
          date={date}
        />
      )}
    </div>
  );
}

/** نموذج تسجيل الحضور — حالته المحلية تبدأ من الورقة القادمة من الخادم. */
function AttendanceSheetForm({
  sheet,
  halaqaId,
  date,
}: {
  sheet: AttendanceSheet;
  halaqaId: number;
  date: string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  /** التعديلات المحلية قبل الحفظ: معرّف الطالب → حالته. */
  const [statuses, setStatuses] = useState<Record<number, AttendanceStatus>>(
    () => Object.fromEntries(sheet.students.map((s) => [s.id, s.status])),
  );
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const newlyPresentStudentIds = sheet.students
        .filter((student) => {
          const wasPresent =
            student.status === "present" || student.status === "late";
          const nextStatus = statuses[student.id];
          const isPresent = nextStatus === "present" || nextStatus === "late";
          return !wasPresent && isPresent;
        })
        .map((student) => student.id);

      await attendanceApi.save({
        halaqaId,
        date,
        // الأستاذ لا يُحضَّر: الحقل باقٍ في العقد على الخادم بقيمة ثابتة
        teacherStatus: "present",
        students: Object.entries(statuses).map(([id, status]) => ({
          id: Number(id),
          status,
        })),
      });
      return newlyPresentStudentIds;
    },
    onSuccess: (newlyPresentStudentIds) => {
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: qk.attendance.all });
      // الحضور يمنح نقاطاً، فتتأثر أرصدة الطلاب والحلقات والتقارير
      void queryClient.invalidateQueries({ queryKey: qk.students.all });
      void queryClient.invalidateQueries({ queryKey: qk.halaqat.all });
      void queryClient.invalidateQueries({ queryKey: qk.reports.all });
      notify(t("attendancePage.saved"));
      if (newlyPresentStudentIds.length > 0) {
        void awardTribeFlagsForEvent(
          newlyPresentStudentIds,
          "student_attendance",
          1,
          `حضور ${date}`,
        ).catch(() => {
          notify(t("tribeFlagWarning.attendance"), "error");
        });
      }
    },
  });

  const toggleStatus = (id: number, status: AttendanceStatus) => {
    setStatuses((prev) => ({ ...prev, [id]: status }));
    setSaved(false);
  };

  const setAll = (status: AttendanceStatus) => {
    setStatuses(Object.fromEntries(sheet.students.map((s) => [s.id, status])));
    setSaved(false);
  };

  const presentCount = Object.values(statuses).filter(
    (s) => s === "present" || s === "late",
  ).length;

  return (
    <>
      <StudentSheetToolbar
        kind="attendance"
        title={t("attendancePage.studentsList")}
        count={presentCount}
        total={sheet.students.length}
        markLabel={t("attendancePage.markAll")}
        clearLabel={t("attendancePage.clearAll")}
        onSetAll={(checked) => setAll(checked ? "present" : "absent")}
      />

      <div className="card-grid">
        {sheet.students.map((student, index) => {
          const status = statuses[student.id] ?? "absent";
          return (
            <StudentStatusCard
              kind="attendance"
              key={student.id}
              student={student}
              number={index + 1}
              checked={status === "present" || status === "late"}
              checkedLabel={t("common.present")}
              uncheckedLabel={t("common.absent")}
              onToggle={() =>
                toggleStatus(student.id, status === "present" ? "absent" : "present")
              }
            />
          );
        })}
      </div>

      {sheet.students.length === 0 && (
        <p className="py-6 text-center text-gray-600 dark:text-gray-300">
          {t("allStudents.noStudents")}
        </p>
      )}

      {save.isError && (
        <p className="mt-4 rounded-xl bg-red-50 dark:bg-red-900/20 px-4 py-3 text-sm font-bold text-red-700 dark:text-red-400">
          {save.error instanceof Error ? save.error.message : t("state.error")}
        </p>
      )}

      <footer className="panel flex flex-col items-center gap-2 sm:flex-row sm:gap-4">
        <button
          onClick={() => save.mutate()}
          disabled={save.isPending || sheet.students.length === 0}
          className="btn-primary w-full shrink-0 sm:w-auto sm:min-w-48"
        >
          <UserCheck aria-hidden="true" className="size-5" />
          {save.isPending ? t("attendancePage.saving") : t("attendancePage.save")}
        </button>

        <div className="text-center text-sm leading-relaxed text-pretty sm:text-start">
          {saved && (
            <p role="status" className="font-bold text-emerald-700 dark:text-emerald-300">
              {t("attendancePage.saved")}
            </p>
          )}
          <p className="text-gray-600 dark:text-gray-300">{t("attendancePage.notice")}</p>
        </div>
      </footer>
    </>
  );
}
