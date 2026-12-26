import { useState } from "react";
import { useParams } from "react-router-dom";
import { Check, UserCheck, X } from "lucide-react";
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
import Avatar from "../../shared/Avatar";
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
    <div className="mx-auto max-w-6xl px-3 pt-20 pb-6 sm:px-6 md:pt-24">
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
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="flex items-center gap-2 font-bold text-gray-900 dark:text-white">
          {t("attendancePage.studentsList")}
          <span dir="ltr" className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-sm tabular-nums text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300">
            {presentCount}/{sheet.students.length}
          </span>
        </h2>

        <div className="grid grid-cols-2 gap-2 text-sm font-semibold">
          <button
            onClick={() => setAll("present")}
            className="min-h-11 cursor-pointer rounded-xl border border-emerald-200 bg-emerald-50 px-2
              text-emerald-800 transition-colors hover:bg-emerald-100 sm:px-4 dark:border-emerald-700/60
              dark:bg-emerald-950 dark:text-emerald-300 dark:hover:bg-emerald-900"
          >
            {t("attendancePage.markAll")}
          </button>
          <button
            onClick={() => setAll("absent")}
            className="min-h-11 cursor-pointer rounded-xl border border-red-200 bg-red-50 px-2
              text-red-800 transition-colors hover:bg-red-100 sm:px-4 dark:border-red-700/60
              dark:bg-red-950 dark:text-red-300 dark:hover:bg-red-900"
          >
            {t("attendancePage.clearAll")}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {sheet.students.map((student, index) => {
          const status = statuses[student.id] ?? "absent";

          return (
            <div
              key={student.id}
              className="flex items-center gap-2 rounded-2xl border border-gray-200 bg-white p-3
                shadow-sm sm:gap-3 sm:p-4 dark:border-white/10 dark:bg-dark"
            >
              <div className="relative shrink-0">
                <Avatar name={student.name} url={student.avatarUrl} className="size-10 sm:size-11" />
                <span className="absolute -start-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full
                  bg-emerald-100 px-1 text-[11px] font-bold text-emerald-900 ring-2 ring-white
                  dark:bg-emerald-900 dark:text-emerald-100 dark:ring-dark">
                  {index + 1}
                </span>
              </div>
              <div className="min-w-0 flex-1 wrap-anywhere">
                <p className="text-[15px] font-bold leading-snug text-gray-900 min-[360px]:text-base dark:text-white">
                  {student.name}
                </p>
                <bdi dir="ltr" className="text-[13px] tabular-nums text-gray-600 dark:text-gray-300">
                  #{student.code}
                </bdi>
              </div>

              <StatusSwitch
                name={student.name}
                present={status === "present" || status === "late"}
                onToggle={() =>
                  toggleStatus(
                    student.id,
                    status === "present" ? "absent" : "present",
                  )
                }
              />
            </div>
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

      <footer className="mt-4 flex flex-col items-center gap-2 rounded-2xl border border-gray-200 bg-white p-3
        shadow-sm sm:flex-row sm:gap-4 sm:p-4 dark:border-white/10 dark:bg-dark">
        <button
          onClick={() => save.mutate()}
          disabled={save.isPending || sheet.students.length === 0}
          className="flex min-h-12 w-full shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl
            bg-emerald-700 px-4 font-bold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed
            disabled:opacity-50 sm:w-auto sm:min-w-48 dark:bg-emerald-400 dark:text-emerald-950 dark:hover:bg-emerald-300"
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

/** مفتاح حاضر/غائب. */
function StatusSwitch({
  name,
  present,
  onToggle,
}: {
  name: string;
  present: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const Icon = present ? Check : X;

  return (
    <label className="relative inline-flex shrink-0 cursor-pointer">
      <input
        type="checkbox"
        className="peer sr-only"
        aria-label={`${name} — ${t("common.present")}`}
        checked={present}
        onChange={onToggle}
      />
      <span
        className={`inline-flex min-h-11 min-w-22 items-center gap-1 rounded-full p-1.5 text-[13px] font-bold sm:min-w-24
          text-white transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2
          peer-focus-visible:outline-emerald-600 ${
            present ? "bg-emerald-700" : "flex-row-reverse bg-red-700"
          }`}
      >
        <span className={`grid size-7 place-items-center rounded-full bg-white sm:size-8 ${present ? "text-emerald-700" : "text-red-700"}`}>
          <Icon aria-hidden="true" className="size-5" strokeWidth={3} />
        </span>
        <span className="flex-1 px-1 text-center whitespace-nowrap">
          {present ? t("common.present") : t("common.absent")}
        </span>
      </span>
    </label>
  );
}
