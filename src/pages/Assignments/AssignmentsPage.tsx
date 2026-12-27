import { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { assignmentsApi } from "../../lib/api";
import { awardTribeFlagsForEvent } from "@/services/tribesService";
import { qk } from "../../lib/api/queryKeys";
import type { AssignmentSheet } from "../../lib/api/types";
import { todayLocal } from "../../lib/format/date";
import { useCurrentHalaqa } from "../../lib/api/useCurrentHalaqa";
import { ErrorState, LoadingState } from "../../shared/QueryState";
import { useToast } from "../../shared/toast/toastContext";
import { StudentSheetToolbar, StudentStatusCard } from "../../shared/StudentSheet";
import HalaqaSheetHeader from "../../shared/HalaqaSheetHeader";

/**
 * تسجيل مقرَّر اليوم وإنجازات طلاب الحلقة — لقسم المكثفة وحده.
 *
 * الصفحة نسخة من صفحة الحضور في بنيتها وسلوكها معاً: عنوانٌ وتاريخ في
 * الأعلى، بطاقة لكل طالب بمفتاح تبديل، وزرٌّ واحد أسفل الصفحة يحفظ
 * الورقة كاملة. التبديل يغيّر حالةً محلية فقط — لا شبكة قبل الحفظ.
 *
 * ── لماذا الحالة المحلية لا الإرسال الفوري؟ ─────────────────────────
 * الأستاذ معتاد نمط الحضور: يؤشّر ثم يحفظ. والإرسال عند كل ضغطة يكسر
 * هذه العادة ويجعل التراجع عن خطأ إجراءً شبكياً بدل تصحيحٍ قبل الحفظ.
 * والخادم يقابل ذلك بمزامنةٍ بالفرق داخل معاملة واحدة: يمنح نقاط من
 * أُضيف ويسحب نقاط من أُزيل، ومن لم يتغيّر لا يُمسّ.
 */
export default function AssignmentsPage() {
  const { t } = useTranslation();
  const params = useParams();

  const halaqaId = Number(params.id);

  /*
   * التاريخ يُقرأ من الرابط إن وُجد: صفحة السجلّات تفتح يوماً مضى
   * للتعديل عبر ?date=، فبدونه كانت تفتح على اليوم الحالي وتُظهر ورقة
   * فارغة بدل السجلّ المطلوب.
   */
  const [search] = useSearchParams();
  const [date, setDate] = useState(search.get("date") || todayLocal());

  const { isTeacher } = useCurrentHalaqa();
  const lang = params?.lang || "ar";
  // المدرّس تُفتح صفحةُ الاختيار على حلقته فترتدّ إلى هنا — فيعود للرئيسية
  const backTo = isTeacher ? `/${lang}` : `/${lang}/assignments-groups`;

  const sheet = useQuery({
    queryKey: qk.assignments.sheet(halaqaId, date),
    queryFn: () => assignmentsApi.sheet(halaqaId, date),
    select: (res) => res.data,
    enabled: Number.isFinite(halaqaId),
  });

  return (
    <div className="app-page page-stack">
      <HalaqaSheetHeader
        title={t("assignmentsPage.title")}
        backTo={backTo}
        backLabel={isTeacher ? t("common.backHome") : t("assignmentsPage.back")}
        halaqaName={sheet.data?.halaqa.name}
        dateLabel={t("attendancePage.date")}
        date={date}
        onDateChange={setDate}
        notice={sheet.data?.recorded ? t("assignmentsPage.recordedNotice") : undefined}
        records={{
          to: `/${lang}/assignments-groups/assignments-record`,
          label: t("assignmentGroups.recordButton"),
        }}
      />

      {sheet.isPending ? (
        <LoadingState />
      ) : sheet.isError ? (
        <ErrorState error={sheet.error} onRetry={() => void sheet.refetch()} />
      ) : (
        /* المفتاح يعيد تهيئة النموذج عند تغيّر الحلقة أو التاريخ، فلا حاجة
           لمزامنته بـ useEffect — نفس نهج صفحة الحضور. */
        <AssignmentSheetForm
          key={`${halaqaId}-${date}`}
          sheet={sheet.data}
          halaqaId={halaqaId}
          date={date}
        />
      )}
    </div>
  );
}

/** نموذج تسجيل المقرَّر — حالته المحلية تبدأ من الورقة القادمة من الخادم. */
function AssignmentSheetForm({
  sheet,
  halaqaId,
  date,
}: {
  sheet: AssignmentSheet;
  halaqaId: number;
  date: string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const [title, setTitle] = useState(sheet.title);

  /** التعديلات المحلية قبل الحفظ: معرّف الطالب → أنجز؟ */
  const [done, setDone] = useState<Record<number, boolean>>(() =>
    Object.fromEntries(
      sheet.students.map((s) => [s.id, s.completedId !== null]),
    ),
  );
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const newlyCompletedStudentIds = sheet.students
        .filter((student) => done[student.id] && student.completedId === null)
        .map((student) => student.id);

      await assignmentsApi.save({
        halaqaId,
        title: title.trim(),
        date,
        // القائمة هي الحالة النهائية: من غاب عنها يُسحب إنجازه في الخادم
        students: Object.entries(done)
          .filter(([, isDone]) => isDone)
          .map(([id]) => Number(id)),
      });
      return newlyCompletedStudentIds;
    },
    onSuccess: (newlyCompletedStudentIds) => {
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: qk.assignments.all });
      /*
       * الإنجاز يمنح نقاطاً، فتتأثر أرصدة الطلاب وبطاقات الحلقات
       * والتقارير — نفس ما يُبطله حفظ الحضور للسبب نفسه.
       */
      void queryClient.invalidateQueries({ queryKey: qk.students.all });
      void queryClient.invalidateQueries({ queryKey: qk.halaqat.all });
      void queryClient.invalidateQueries({ queryKey: qk.reports.all });
      notify(t("assignmentsPage.saved"));
      if (newlyCompletedStudentIds.length > 0) {
        void awardTribeFlagsForEvent(
          newlyCompletedStudentIds,
          "assignment_completion",
          1,
          `إنجاز مقرر ${title.trim()}`,
        ).catch(() => {
          notify(
            "تم حفظ إنجاز المقرر، لكن تعذر إضافة بعض رايات القبائل.",
            "error",
          );
        });
      }
    },
    onError: (error) =>
      notify(
        error instanceof Error ? error.message : t("state.error"),
        "error",
      ),
  });

  const toggle = (id: number) => {
    setDone((prev) => ({ ...prev, [id]: !prev[id] }));
    setSaved(false);
  };

  const setAll = (value: boolean) => {
    setDone(Object.fromEntries(sheet.students.map((s) => [s.id, value])));
    setSaved(false);
  };

  const doneCount = Object.values(done).filter(Boolean).length;

  /** الحفظ يحتاج عنواناً: المقرَّر بلا عنوان لا يقول للأهالي شيئاً. */
  const canSave = title.trim().length > 0 && sheet.students.length > 0;

  return (
    <>
      <div className="panel flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <label htmlFor="assignment-title" className="text-sm font-semibold text-gray-700 dark:text-gray-200">
          {t("assignmentsPage.titleLabel")}
        </label>
        <input
          id="assignment-title"
          type="text"
          value={title}
          maxLength={200}
          placeholder={t("assignmentsPage.titlePlaceholder")}
          onChange={(e) => {
            setTitle(e.target.value);
            setSaved(false);
          }}
          className="form-field placeholder:text-sm sm:flex-1"
        />
      </div>

      <StudentSheetToolbar
        kind="assignment"
        title={t("attendancePage.studentsList")}
        count={doneCount}
        total={sheet.students.length}
        pointsLabel={<><bdi dir="ltr">+{sheet.pointsPerCompletion}</bdi> {t("common.points")}</>}
        markLabel={t("assignmentsPage.markAll")}
        clearLabel={t("assignmentsPage.clearAll")}
        onSetAll={setAll}
      />

      <div className="card-grid">
        {sheet.students.map((student, index) => (
          <StudentStatusCard
            kind="assignment"
            key={student.id}
            student={student}
            number={index + 1}
            checked={done[student.id] ?? false}
            checkedLabel={t("assignmentsPage.done")}
            uncheckedLabel={t("assignmentsPage.notDone")}
            onToggle={() => toggle(student.id)}
          />
        ))}
      </div>

      {sheet.students.length === 0 && (
        <p className="py-6 text-center text-gray-600 dark:text-gray-300">
          {t("allStudents.noStudents")}
        </p>
      )}

      {save.isError && (
        <p className="mt-3 rounded-xl bg-red-50 px-4 py-2.5 text-sm font-bold text-red-700 dark:bg-red-900/20 dark:text-red-400">
          {save.error instanceof Error ? save.error.message : t("state.error")}
        </p>
      )}

      <footer className="panel flex flex-col items-center gap-2 sm:flex-row sm:gap-4">
        <button
          onClick={() => save.mutate()}
          disabled={save.isPending || !canSave}
          className="btn-primary w-full shrink-0 sm:w-auto sm:min-w-48"
        >
          <Save aria-hidden="true" className="size-5" />
          {save.isPending ? t("assignmentsPage.saving") : t("assignmentsPage.save")}
        </button>
        <div role="status" className="text-center text-sm font-semibold sm:text-start">
          {!canSave && sheet.students.length > 0 ? (
            <span className="text-amber-800 dark:text-amber-300">
              {t("assignmentsPage.titleRequired")}
            </span>
          ) : saved ? (
            <span className="accent">{t("assignmentsPage.saved")}</span>
          ) : null}
        </div>
      </footer>
    </>
  );
}
