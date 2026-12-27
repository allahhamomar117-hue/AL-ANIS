import { useState } from "react";
import {
  BookOpen,
  ThumbsUp,
  CheckCircle,
  Save,
  AlertCircle,
} from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { recitationsApi } from "../../lib/api";
import { awardTribeFlagsForEvent } from "@/services/tribesService";
import { qk } from "../../lib/api/queryKeys";
import { useStudent } from "../../lib/api/hooks";
import Avatar from "../../shared/Avatar";
import { ErrorState, LoadingState } from "../../shared/QueryState";
import { SURAHS } from "../../lib/quran/surahs";
import { formatDate } from "../../lib/format/date";
import { useToast } from "../../shared/toast/toastContext";
import { useRecitationDate } from "./useRecitationDate";

/* ================= TYPES ================= */
type RecitationType = "full" | "more" | "surah";
type Rating = "excellent" | "good" | "needs";
/** طريقة تحديد المُسمَّع: بالصفحة أو بالسورة — وكلاهما يغطي المصحف كله. */
type InputMode = "page" | "surah";

/* ================= MAIN ================= */
/**
 * إدخال التسميع — مضغوط ليكتمل في شاشة جوال واحدة بلا تمرير:
 * بطاقة واحدة بأقسام صغيرة، والخيارات أشرطة أفقية بنقرة واحدة.
 */
export default function RecitationRegistration() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const { studentId: studentIdParam, groupId, lang = "ar" } = useParams();
  const { date } = useRecitationDate();

  const studentId = Number(studentIdParam);
  const halaqaId = Number(groupId);

  /** رجوع صريح إلى قائمة طلاب الحلقة — أوثق من navigate(-1). */
  const backToList = () =>
    groupId ? navigate(`/${lang}/recitation-groups/${groupId}?date=${date}`) : navigate(-1);

  const [inputMode, setInputMode] = useState<InputMode>("page");
  const [surahNumber, setSurahNumber] = useState<number | "">("");
  const [recitationType, setRecitationType] = useState<RecitationType>("full");
  const [rating, setRating] = useState<Rating>("good");
  const [notes, setNotes] = useState("");

  const [pageNumber, setPageNumber] = useState<number | "">("");
  const [toPage, setToPage] = useState<number | "">("");

  const student = useStudent(studentId);
  const isSurahMode = inputMode === "surah";

  const create = useMutation({
    mutationFn: () =>
      recitationsApi.create({
        studentId,
        halaqaId: Number.isFinite(halaqaId) ? halaqaId : undefined,
        // بالسورة: الخادم يشتقّ الصفحات ووزن النقاط، فنرسل رقم السورة فقط
        ...(isSurahMode
          ? { type: "surah" as const, surahNumber: Number(surahNumber) }
          : {
              type: recitationType,
              pageNumber: Number(pageNumber),
              toPage: recitationType === "more" ? Number(toPage) : null,
              verse: null,
              pageCompleted: true,
            }),
        rating,
        notes: notes.trim() || null,
        recitedAt: date,
      }),
    onSuccess: ({ data: recitation }) => {
      void queryClient.invalidateQueries({ queryKey: qk.recitations.all });
      // التسميع يمنح نقاطاً، فتتأثر أرصدة الطلاب والحلقات والتقارير
      void queryClient.invalidateQueries({ queryKey: qk.students.all });
      void queryClient.invalidateQueries({ queryKey: qk.halaqat.all });
      void queryClient.invalidateQueries({ queryKey: qk.reports.all });
      const pageCount = Math.max(
        1,
        (recitation.toPage ?? recitation.pageNumber) -
          recitation.pageNumber +
          1,
      );
      const rule =
        recitation.rating === "excellent"
          ? "excellent_page"
          : recitation.rating === "good"
            ? "good_page"
            : "medium_page";
      void awardTribeFlagsForEvent(
        [recitation.studentId],
        rule,
        pageCount,
        `تسميع بتقدير ${recitation.rating}`,
      ).catch(() => {
        notify(t("tribeFlagWarning.recitation"), "error");
      });
      notify(t("recitationRegistration.saved"));
      backToList();
    },
    // التكرار يعود 400 برسالة الخادم — تُعرض كما هي ليعرف الأستاذ سبب الرفض
    onError: (error) => {
      notify(
        error instanceof Error ? error.message : t("state.error"),
        "error",
      );
    },
  });

  // نفس شروط الخادم: بالسورة يكفي اختيارها، و«أكثر من صفحة» يتطلب نهاية صحيحة
  const valid = isSurahMode
    ? typeof surahNumber === "number"
    : typeof pageNumber === "number" &&
      pageNumber > 0 &&
      (recitationType !== "more" ||
        (typeof toPage === "number" && toPage >= pageNumber));

  if (student.isPending) {
    return (
      <div className="min-h-screen bg-white pt-20 dark:bg-dark-light md:pt-24">
        <LoadingState />
      </div>
    );
  }

  if (student.isError) {
    return (
      <div className="min-h-screen bg-white pt-20 dark:bg-dark-light md:pt-24">
        <ErrorState
          error={student.error}
          onRetry={() => void student.refetch()}
        />
      </div>
    );
  }

  const data = student.data.data;

  const numeric = (value: string) => (value === "" ? "" : Number(value));
  const inputClass = "form-field w-full";
  const labelClass =
    "mb-1 block text-xs font-bold text-gray-500 dark:text-gray-400";

  return (
    <div className="app-page">
      <div className="page-stack mx-auto max-w-2xl">
        {/* ---------- رأس الطالب: صورة مصغّرة + الاسم + الحلقة والتاريخ ---------- */}
        <div className="panel flex items-center gap-3">
          <Avatar name={data.name} url={data.avatarUrl} className="size-11" />

          <div className="min-w-0 flex-1">
            <h2 className="font-bold leading-snug wrap-anywhere text-gray-800 dark:text-white">
              {data.name}
            </h2>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-600 dark:text-gray-300">
              <span className="wrap-anywhere">{data.halaqa || t("common.none")}</span>
              <time dateTime={date} className="font-semibold text-emerald-700 dark:text-emerald-300">
                {formatDate(date, i18n.language)}
              </time>
            </p>
          </div>
        </div>

        {/* ---------- بطاقة الإدخال ---------- */}
        <div className="panel space-y-3">
          {/* طريقة التحديد: بالصفحة أو بالسورة */}
          <section>
            <p className={`${labelClass} flex items-center gap-1.5`}>
              <BookOpen size={13} />
              {t("recitationRegistration.inputMode.label")}
            </p>
            <Segmented
              options={[
                {
                  value: "page",
                  label: t("recitationRegistration.inputMode.byPage"),
                },
                {
                  value: "surah",
                  label: t("recitationRegistration.inputMode.bySurah"),
                },
              ]}
              value={inputMode}
              onChange={setInputMode}
            />
          </section>

          {/* نوع التسميع — بالصفحة فقط؛ مع السورة يُحسب المقدار من السورة نفسها */}
          {!isSurahMode && (
            <section>
              <p className={labelClass}>
                {t("recitationRegistration.recitationType")}
              </p>
              <Segmented
                options={[
                  {
                    value: "full",
                    label: t("recitationRegistration.types.full"),
                  },
                  {
                    value: "more",
                    label: t("recitationRegistration.types.more"),
                  },
                ]}
                value={recitationType}
                onChange={setRecitationType}
              />
            </section>
          )}

          {/* اختيار السورة — القائمة المنسدلة وحدها، بكل سور المصحف */}
          {isSurahMode && (
            <section>
              <label className={labelClass}>
                {t("recitationRegistration.surah")}
              </label>
              <select
                value={surahNumber}
                onChange={(e) =>
                  setSurahNumber(
                    e.target.value === "" ? "" : Number(e.target.value),
                  )
                }
                className={inputClass}
              >
                <option value="">
                  {t("recitationRegistration.chooseSurah")}
                </option>
                {SURAHS.map((surah) => (
                  <option key={surah.number} value={surah.number}>
                    {surah.number} · {surah.name}
                  </option>
                ))}
              </select>
            </section>
          )}

          {/* الصفحات — حقلان جنباً إلى جنب حسب نوع التسميع */}
          <section
            className={`grid grid-cols-2 gap-2 ${isSurahMode ? "hidden" : ""}`}
          >
            <div
              className={
                recitationType === "full" ? "col-span-2" : "col-span-1"
              }
            >
              <label className={labelClass}>
                {recitationType === "more"
                  ? t("recitationRegistration.fromPage")
                  : t("recitationRegistration.pageNumber")}
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={604}
                value={pageNumber}
                onChange={(e) => setPageNumber(numeric(e.target.value))}
                className={inputClass}
              />
            </div>

            {recitationType === "more" && (
              <div>
                <label className={labelClass}>
                  {t("recitationRegistration.toPage")}
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={604}
                  value={toPage}
                  onChange={(e) => setToPage(numeric(e.target.value))}
                  className={inputClass}
                />
              </div>
            )}
          </section>

          {/* التقييم — شريط أفقي بثلاثة خيارات */}
          <section>
            <p className={labelClass}>
              {t("recitationRegistration.studentRating")}
            </p>
            <Segmented
              options={[
                {
                  value: "excellent",
                  label: t("recitationRegistration.ratings.excellent"),
                  icon: <CheckCircle size={13} />,
                },
                {
                  value: "good",
                  label: t("recitationRegistration.ratings.good"),
                  icon: <ThumbsUp size={13} />,
                },
                {
                  value: "needs",
                  label: t("recitationRegistration.ratings.average"),
                  icon: <AlertCircle size={13} />,
                },
              ]}
              value={rating}
              onChange={setRating}
            />
          </section>

          {/* الملاحظات — سطران يكفيان لملاحظة سريعة */}
          <section>
            <label className={labelClass}>
              {t("recitationRegistration.teacherNotes")}
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className={`${inputClass} resize-none py-2 leading-snug`}
              placeholder={t("recitationRegistration.notesPlaceholder")}
            />
          </section>
        </div>

        {create.isError && (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-700 dark:bg-red-900/20 dark:text-red-400">
            {create.error instanceof Error
              ? create.error.message
              : t("state.error")}
          </p>
        )}

        {/* ---------- الأزرار ---------- */}
        <div className="flex gap-2">
          <button
            onClick={() => create.mutate()}
            disabled={!valid || create.isPending}
            className="btn-primary flex-1"
          >
            <Save size={17} />
            {create.isPending
              ? t("recitationRegistration.saving")
              : t("recitationRegistration.save")}
          </button>

          <button
            onClick={backToList}
            disabled={create.isPending}
            className="btn-secondary"
          >
            {t("recitationRegistration.cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ================= SEGMENTED CONTROL ================= */
/** خيارات متراصة في سطر واحد — بديل القوائم المتباعدة. */
function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string; icon?: React.ReactNode }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      className="grid gap-1 rounded-2xl bg-gray-100 p-1 dark:bg-dark-light"
      style={{
        gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
      }}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.value)}
            className="filter-tab min-w-0 gap-1 px-1 text-xs sm:text-sm"
          >
            {option.icon}
            <span className="truncate">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
