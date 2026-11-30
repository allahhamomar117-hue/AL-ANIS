import { useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { FaCertificate, FaSearch, FaTimes } from "react-icons/fa";
import { useCreateAwqafRecord, useStudents } from "../../lib/api/hooks";
import { awardTribeFlagsForEvent } from "@/services/tribesService";
import {
  AWQAF_POINTS_PER_JUZ,
  AWQAF_STATUSES,
  type AwqafRecord,
  type AwqafStatus,
} from "../../lib/api/types";
import Avatar from "../../shared/Avatar";
import { useToast } from "../../shared/toast/toastContext";

/** أجزاء المصحف 1..30 — خيارات قائمة الجزء. */
const JUZ_OPTIONS = Array.from({ length: 30 }, (_, i) => i + 1);

/** الشهر الحالي بصيغة YYYY-MM بالتوقيت المحلي (لا UTC، فلا ينزلق الشهر). */
function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * ترشيح طالب لدورة سبر — للمدير وحده (الخادم يرد 403 لغيره).
 *
 * اختيار الطالب بالبحث لا بقائمة منسدلة: عدد الطلاب يفوق ما تحتمله
 * قائمة واحدة، والمدير يعرف الاسم الذي يبحث عنه.
 */
export default function PopupAwqafForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  /** بعد الحفظ الناجح — الصفحة تفتح به شهر المرشّح الجديد. */
  onCreated?: (record: AwqafRecord) => void;
}) {
  const { t } = useTranslation();
  const { notify } = useToast();

  const [search, setSearch] = useState("");
  const [studentId, setStudentId] = useState<number | null>(null);
  const [examMonth, setExamMonth] = useState(currentMonth());
  const [status, setStatus] = useState<AwqafStatus>("nominated");
  /**
   * الأجزاء المختارة — جزء واحد على الأقل، وتبدأ فارغة حتى لا يُحفظ جزء
   * لم يختره أحد. تُحفظ مرتّبة فيطابق الملخّص ما يخزّنه الخادم.
   */
  const [juzList, setJuzList] = useState<number[]>([]);
  const toggleJuz = (number: number) =>
    setJuzList((current) =>
      current.includes(number)
        ? current.filter((n) => n !== number)
        : [...current, number].sort((a, b) => a - b),
    );

  const students = useStudents({
    search: search.trim() || undefined,
    limit: 30,
  });
  const create = useCreateAwqafRecord();

  const list = students.data?.data ?? [];
  const selected = list.find((s) => s.id === studentId) ?? null;

  const valid =
    studentId !== null &&
    juzList.length > 0 &&
    /^\d{4}-\d{2}$/.test(examMonth);

  const submit = async () => {
    if (!valid || create.isPending) return;
    try {
      const created = await create.mutateAsync({
        studentId: studentId!,
        examMonth,
        status,
        juzList,
      });
      if (created.data.status === "passed") {
        void awardTribeFlagsForEvent(
          [created.data.studentId],
          "awqaf_certificate",
          1,
          `شهادة أوقاف ${created.data.examMonth}`,
        ).catch(() => {
          notify(t("tribeFlagWarning.awqafCreated"), "error");
        });
      }
      notify(t("awqaf.created"));
      onCreated?.(created.data);
      onClose();
    } catch {
      // الرسالة تظهر من كائن الخطأ أسفل النموذج
    }
  };

  const fieldClass =
    "w-full rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-dark-light px-4 py-3 text-gray-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-400";
  const labelClass =
    "mb-1 block text-sm font-semibold text-gray-700 dark:text-gray-300";

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl dark:border-gray-600 dark:bg-dark"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-bold text-emerald-700 dark:text-emerald-400">
            <FaCertificate />
            {t("awqaf.addTitle")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.cancel")}
            className="rounded-lg p-2 text-gray-400 transition hover:bg-gray-100 dark:hover:bg-dark-light"
          >
            <FaTimes />
          </button>
        </div>

        {/* اختيار الطالب */}
        <div>
          <label className={labelClass}>{t("awqaf.student")}</label>

          <div className="relative">
            <FaSearch className="pointer-events-none absolute top-1/2 -translate-y-1/2 text-gray-400 ltr:left-4 rtl:right-4" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("awqaf.searchStudent")}
              className={`${fieldClass} ltr:pl-11 rtl:pr-11`}
            />
          </div>

          <div className="mt-2 max-h-48 overflow-y-auto rounded-xl border border-gray-200 dark:border-gray-600">
            {students.isPending ? (
              <p className="p-4 text-center text-sm text-gray-400">
                {t("state.loading")}
              </p>
            ) : list.length === 0 ? (
              <p className="p-4 text-center text-sm text-gray-400">
                {t("awqaf.noStudents")}
              </p>
            ) : (
              list.map((student) => (
                <button
                  key={student.id}
                  type="button"
                  onClick={() => setStudentId(student.id)}
                  className={`flex w-full items-center gap-3 px-3 py-2 text-start transition ${
                    student.id === studentId
                      ? "bg-emerald-100 dark:bg-emerald-900/40"
                      : "hover:bg-gray-50 dark:hover:bg-dark-light"
                  }`}
                >
                  <Avatar
                    name={student.name}
                    url={student.avatarUrl}
                    className="size-8"
                    textClassName="text-xs"
                  />
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-gray-800 dark:text-white">
                    {student.name}
                  </span>
                  <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">
                    {student.halaqa || t("common.none")}
                  </span>
                </button>
              ))
            )}
          </div>

          {selected && (
            <p className="mt-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
              {t("awqaf.selected", { name: selected.name })}
            </p>
          )}
        </div>

        {/* شهر السبر */}
        <div>
          <label className={labelClass}>{t("awqaf.month")}</label>
          <input
            type="month"
            value={examMonth}
            onChange={(e) => setExamMonth(e.target.value)}
            className={fieldClass}
          />
        </div>

        {/* الحالة — الافتراضي "مرشّح"، ويُسمح بتسجيل نتيجة سابقة مباشرةً */}
        <div>
          <label className={labelClass}>{t("awqaf.status")}</label>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as AwqafStatus)}
            className={fieldClass}
          >
            {AWQAF_STATUSES.map((option) => (
              <option key={option} value={option}>
                {t(`awqafStatuses.${option}`)}
              </option>
            ))}
          </select>
        </div>

        {/*
         * الأجزاء المُختبَرة — شبكة متعددة الاختيار. الطالب ينجح فيها معاً
         * أو يرسب معاً، ونقاطه عند النجاح 100 × عددها.
         */}
        <fieldset>
          <div className="mb-1 flex items-center justify-between gap-2">
            <legend className={labelClass}>{t("awqaf.juzList")}</legend>
            {juzList.length > 0 && (
              <button
                type="button"
                onClick={() => setJuzList([])}
                className="text-xs font-bold text-gray-500 underline-offset-2 hover:text-red-600 hover:underline dark:text-gray-400"
              >
                {t("awqaf.clearJuz")}
              </button>
            )}
          </div>
          <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">
            {t("awqaf.juzHint")}
          </p>

          <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-10">
            {JUZ_OPTIONS.map((number) => {
              const active = juzList.includes(number);
              return (
                <button
                  key={number}
                  type="button"
                  onClick={() => toggleJuz(number)}
                  aria-pressed={active}
                  aria-label={t("awqaf.juzOption", { number })}
                  title={t("awqaf.juzOption", { number })}
                  className={`h-10 rounded-lg border text-sm font-bold tabular-nums transition focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    active
                      ? "border-emerald-600 bg-emerald-600 text-white shadow"
                      : "border-gray-200 bg-white text-gray-700 hover:border-emerald-300 hover:bg-emerald-50 dark:border-gray-600 dark:bg-dark-light dark:text-gray-200 dark:hover:bg-emerald-900/30"
                  }`}
                >
                  {number}
                </button>
              );
            })}
          </div>

          <p
            aria-live="polite"
            className={`mt-3 rounded-xl px-3 py-2 text-sm font-bold ${
              juzList.length
                ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300"
                : "bg-gray-50 text-gray-500 dark:bg-dark-light dark:text-gray-400"
            }`}
          >
            {juzList.length
              ? t("awqaf.juzSummary", {
                  count: juzList.length,
                  list: juzList.join(t("awqaf.listSeparator")),
                  points: juzList.length * AWQAF_POINTS_PER_JUZ,
                })
              : t("awqaf.juzNoneSelected")}
          </p>
        </fieldset>

        {!valid && (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {t("awqaf.requiredHint")}
          </p>
        )}

        {create.error && (
          <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-bold text-red-700 dark:bg-red-900/20 dark:text-red-400">
            {create.error instanceof Error
              ? create.error.message
              : t("state.error")}
          </p>
        )}

        <div className="flex justify-end gap-3 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-gray-300 px-5 py-2.5 font-bold text-gray-700 transition hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-dark-light"
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!valid || create.isPending}
            className="rounded-xl bg-emerald-600 px-6 py-2.5 font-bold text-white shadow transition hover:bg-emerald-700 disabled:opacity-50"
          >
            {create.isPending ? t("state.saving") : t("awqaf.save")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
