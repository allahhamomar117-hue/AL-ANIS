import { useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  FaCertificate,
  FaCheck,
  FaChevronDown,
  FaPlus,
  FaTimes,
  FaTrashAlt,
  FaUndo,
} from "react-icons/fa";
import {
  useAwqafRecords,
  useDeleteAwqafRecord,
  useUpdateAwqafRecord,
} from "../../lib/api/hooks";
import type { AwqafRecord, AwqafStatus } from "../../lib/api/types";
import { formatMonth } from "../../lib/format/date";
import { AWQAF_STATUSES } from "../../lib/api/types";
import Avatar from "../../shared/Avatar";
import { EmptyState, ErrorState, LoadingState } from "../../shared/QueryState";
import { useToast } from "../../shared/toast/toastContext";
import { awardTribeFlagsForEvent } from "@/services/tribesService";
import PopupAwqafForm from "./PopupAwqafForm";
import { useAuth } from "../../context/authContext";

/** ألوان الحالة — مصدر واحد للرقاقة ولأزرار الفلترة معاً. */
const STATUS_STYLES: Record<AwqafStatus, string> = {
  nominated:
    "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  passed:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  failed: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
};

interface MonthGroup {
  month: string;
  records: AwqafRecord[];
  passed: number;
}

/**
 * تجميع السجلات بشهر السبر، مرتّبةً من الأحدث إلى الأقدم.
 *
 * الخادم يعيدها مرتّبة أصلاً (exam_month DESC ثم الاسم)، لكن الترتيب
 * يُفرض هنا صراحةً: الاعتماد على ترتيب المصدر يجعل تغييراً في جملة
 * ORDER BY يعيد تركيب الصفحة بصمت.
 */
function groupByMonth(records: AwqafRecord[]): MonthGroup[] {
  const groups = records.reduce<Record<string, AwqafRecord[]>>(
    (acc, record) => {
      (acc[record.examMonth] ??= []).push(record);
      return acc;
    },
    {},
  );

  return Object.entries(groups)
    .map(([month, rows]) => ({
      month,
      records: rows,
      passed: rows.filter((r) => r.status === "passed").length,
    }))
    .sort((a, b) => b.month.localeCompare(a.month));
}

/**
 * شهادات وسبر الأوقاف — إدارة المرشّحين لاختبارات وزارة الأوقاف ونتائجهم،
 * معروضةً أقساماً قابلة للطيّ حسب شهر السبر.
 *
 * للمدير وحده: المسار محميّ بـ RequireManager، وكل مسارات /api/awqaf
 * محصورة بدور ADMIN على الخادم.
 */
export default function AwqafExams() {
  const { t } = useTranslation();
  const { lang = "ar" } = useParams();
  const { notify } = useToast();
  /*
   * وضع «جميع الجوامع» (سوبر أدمن): السجلّات مجمّعة للقراءة مع اسم الجامع.
   * الترشيح والتعديل والحذف تتطلّب جامعاً محدداً من المبدّل.
   */
  const { isAllMosques } = useAuth();

  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<AwqafRecord | null>(null);
  const [status, setStatus] = useState<AwqafStatus | "">("");

  /*
   * الأشهر كلها مطويّة افتراضياً (بما فيها الأحدث)، وما في هذا الكائن هو
   * ما فتحه المستخدم يدوياً — أو ما فُتح تلقائياً لأن مرشّحاً أُضيف إليه.
   *
   * الحالة مفصولة عن البيانات عمداً: تحديث حالة طالب يعيد جلب القائمة،
   * لكن هذا الكائن لا يُمسّ، فيبقى الشهر المفتوح مفتوحاً.
   */
  const [openMonths, setOpenMonths] = useState<Record<string, boolean>>({});

  const records = useAwqafRecords({ status: status || undefined });
  const update = useUpdateAwqafRecord();
  const remove = useDeleteAwqafRecord();

  const list = records.data?.data ?? [];
  const groups = groupByMonth(list);

  const isOpen = (m: string) => openMonths[m] ?? false;
  const toggle = (m: string) =>
    setOpenMonths((current) => ({ ...current, [m]: !isOpen(m) }));
  /** يفتح شهر المرشّح الجديد لحظة الحفظ فيراه المستخدم فوراً. */
  const openMonth = (m: string) =>
    setOpenMonths((current) => ({ ...current, [m]: true }));

  /**
   * الأزرار السريعة تحفظ فوراً بلا زرّ "حفظ نهائي"، فالإشعار هو الدليل
   * الوحيد على وصول التعديل إلى الخادم — ولذلك يسمّي الطالب وحالته
   * الجديدة لا "تم التحديث" وحدها: الجدول يحتمل نقرات متتابعة على صفوف
   * مختلفة، ورسالةٌ مجرّدة لا تقول أيُّها حُفظ.
   *
   * ويُنتظر mutateAsync قبل الإشعار، فلا يُبشَّر بحفظٍ لم يُؤكّده الخادم.
   */
  const setStatusOf = async (record: AwqafRecord, next: AwqafStatus) => {
    try {
      const updated = await update.mutateAsync({ id: record.id, status: next });
      if (record.status !== "passed" && updated.data.status === "passed") {
        void awardTribeFlagsForEvent(
          [updated.data.studentId],
          "awqaf_certificate",
          1,
          `شهادة أوقاف ${updated.data.examMonth}`,
        ).catch(() => {
          notify(t("tribeFlagWarning.awqafUpdated"), "error");
        });
      }
      notify(
        t("awqaf.statusUpdated", {
          name: record.studentName,
          status: t(`awqafStatuses.${next}`),
        }),
      );
    } catch (error) {
      // رسالة الخادم وحدها لا تقول أيُّ عملية فشلت ولا على أيّ طالب
      notify(
        t("awqaf.saveFailed", {
          name: record.studentName,
          reason: error instanceof Error ? error.message : t("state.error"),
        }),
        "error",
      );
    }
  };

  const confirmDelete = async (record: AwqafRecord) => {
    try {
      await remove.mutateAsync({ id: record.id, studentId: record.studentId });
      notify(t("awqaf.deleted"));
      setDeleting(null);
    } catch (error) {
      notify(
        t("awqaf.deleteFailed", {
          name: record.studentName,
          reason: error instanceof Error ? error.message : t("state.error"),
        }),
        "error",
      );
    }
  };

  const chipClass = (active: boolean) =>
    `rounded-xl px-4 py-2 text-sm font-bold transition ${
      active
        ? "bg-emerald-600 text-white shadow"
        : "bg-white text-gray-700 hover:bg-gray-100 dark:bg-dark dark:text-gray-200 dark:hover:bg-gray-700"
    }`;

  return (
    <div
      className="min-h-screen bg-emerald-50/40 pt-20 dark:bg-dark-light md:pt-24"
      dir={lang === "ar" ? "rtl" : "ltr"}
    >
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-10 md:px-8">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold text-gray-800 dark:text-white md:text-4xl">
              <FaCertificate className="text-emerald-600 dark:text-emerald-400" />
              {t("awqaf.title")}
            </h1>
            <p className="text-sm text-gray-600 dark:text-gray-300 md:text-base">
              {t("awqaf.subtitle")}
            </p>
          </div>

          {!isAllMosques && (
            <button
              onClick={() => setAdding(true)}
              className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 font-bold text-white shadow transition hover:bg-emerald-700"
            >
              <FaPlus />
              {t("awqaf.add")}
            </button>
          )}
        </header>

        {/* ===== الفلاتر ===== */}
        <div className="space-y-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-dark">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-gray-600 dark:text-gray-300">
              {t("awqaf.filterStatus")}
            </span>
            <button
              onClick={() => setStatus("")}
              className={chipClass(status === "")}
            >
              {t("awqaf.all")}
            </button>
            {AWQAF_STATUSES.map((option) => (
              <button
                key={option}
                onClick={() => setStatus(option)}
                className={chipClass(status === option)}
              >
                {t(`awqafStatuses.${option}`)}
              </button>
            ))}
          </div>
        </div>

        {/* ===== الأقسام حسب شهر السبر ===== */}
        {records.isPending ? (
          <LoadingState />
        ) : records.isError ? (
          <ErrorState
            error={records.error}
            onRetry={() => void records.refetch()}
          />
        ) : groups.length === 0 ? (
          <EmptyState message={t("awqaf.empty")} icon="🎓" />
        ) : (
          <div className="space-y-4">
            {groups.map((group) => (
              <MonthSection
                key={group.month}
                group={group}
                open={isOpen(group.month)}
                onToggle={() => toggle(group.month)}
                pending={update.isPending}
                onSetStatus={setStatusOf}
                onDelete={setDeleting}
                readOnly={isAllMosques}
              />
            ))}
          </div>
        )}
      </div>

      {adding && (
        <PopupAwqafForm
          pointsPerJuz={records.data?.meta.pointsPerJuz ?? 100}
          onClose={() => setAdding(false)}
          onCreated={(record) => openMonth(record.examMonth)}
        />
      )}

      {deleting && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
          onClick={() => setDeleting(null)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl dark:border-gray-600 dark:bg-dark"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-bold text-red-700 dark:text-red-400">
              {t("awqaf.deleteTitle", { name: deleting.studentName })}
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {t("awqaf.deleteHint")}
            </p>

            <div className="flex justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => setDeleting(null)}
                className="rounded-xl border border-gray-300 px-5 py-2.5 font-bold text-gray-700 transition hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-dark-light"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={() => void confirmDelete(deleting)}
                disabled={remove.isPending}
                className="rounded-xl bg-red-600 px-6 py-2.5 font-bold text-white shadow transition hover:bg-red-700 disabled:opacity-50"
              >
                {remove.isPending ? t("state.deleting") : t("common.delete")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ==================== قسم الشهر ==================== */

/**
 * قسم شهرٍ واحد: ترويسة قابلة للنقر ثم جدول طلابه.
 *
 * الترويسة زرّ حقيقي لا div بمستمع نقر: يأتي معه تركيز لوحة المفاتيح
 * ومفتاحا Enter/Space مجاناً، وaria-expanded يخبر قارئ الشاشة بحالة
 * الطيّ — وهي معلومة لا يحملها السهم المرسوم.
 */
function MonthSection({
  group,
  open,
  onToggle,
  pending,
  onSetStatus,
  onDelete,
  readOnly,
}: {
  group: MonthGroup;
  open: boolean;
  onToggle: () => void;
  pending: boolean;
  onSetStatus: (record: AwqafRecord, next: AwqafStatus) => void;
  onDelete: (record: AwqafRecord) => void;
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const label = formatMonth(group.month);
  const panelId = `awqaf-month-${group.month}`;

  return (
    <section className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm dark:border-gray-700 dark:bg-dark">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        title={
          open
            ? t("awqaf.collapseHint", { month: label })
            : t("awqaf.expandHint", { month: label })
        }
        className={`flex w-full items-center gap-3 px-4 py-4 text-start transition hover:bg-emerald-50/60 dark:hover:bg-dark-light ${
          open ? "bg-emerald-50/40 dark:bg-dark-light/50" : ""
        }`}
      >
        {/*
         * السهم يدور لا يُستبدل بأيقونة أخرى: الحركة نفسها تربط الحالتين
         * في ذهن القارئ. ولا يُقلب في RTL — دورانه رأسيّ لا أفقيّ.
         */}
        <FaChevronDown
          aria-hidden
          className={`shrink-0 text-gray-400 transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
        />

        <span className="flex-1 truncate font-bold text-gray-800 dark:text-white">
          {t("awqaf.sectionTitle", { month: label })}
        </span>

        {group.passed > 0 && (
          <span className="hidden shrink-0 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300 sm:inline">
            {t("awqaf.passedBadge", { count: group.passed })}
          </span>
        )}

        <span className="shrink-0 rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-bold text-gray-600 dark:bg-dark-light dark:text-gray-300">
          {t("awqaf.recordsCount", { count: group.records.length })}
        </span>
      </button>

      {open && (
        <div id={panelId}>
          <RecordsTable
            records={group.records}
            pending={pending}
            onSetStatus={onSetStatus}
            onDelete={onDelete}
            readOnly={readOnly}
          />

          <div className="flex justify-end border-t border-gray-100 px-4 py-3 dark:border-gray-700">
            <button
              type="button"
              onClick={onToggle}
              className="flex items-center gap-2 rounded-xl bg-gray-100 px-4 py-2 text-sm font-bold text-gray-700 transition hover:bg-gray-200 dark:bg-dark-light dark:text-gray-200 dark:hover:bg-gray-700"
            >
              <FaChevronDown className="rotate-180 text-xs" />
              {t("awqaf.collapseSection")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/* ==================== جدول الطلاب ==================== */

/**
 * جدول سجلّات شهر واحد. لا عمود للشهر هنا: ترويسة القسم تحمله، وتكراره
 * في كل صفّ يشغل عرضاً ثميناً بقيمة واحدة مكرّرة.
 */
function RecordsTable({
  records,
  pending,
  onSetStatus,
  onDelete,
  readOnly,
}: {
  records: AwqafRecord[];
  pending: boolean;
  onSetStatus: (record: AwqafRecord, next: AwqafStatus) => void;
  onDelete: (record: AwqafRecord) => void;
  /** وضع «جميع الجوامع»: بلا أزرار، ومع اسم جامع كل سجلّ. */
  readOnly: boolean;
}) {
  const { t } = useTranslation();

  return (
    <div className="overflow-x-auto border-t border-gray-100 dark:border-gray-700">
      <table className="w-full min-w-180 text-sm">
        <thead className="bg-gray-50 text-gray-600 dark:bg-dark-light dark:text-gray-300">
          <tr>
            <th className="px-4 py-3 text-start font-bold">
              {t("awqaf.student")}
            </th>
            <th className="px-4 py-3 text-start font-bold">
              {t("awqaf.halaqa")}
            </th>
            <th className="px-4 py-3 text-start font-bold">
              {t("awqaf.juzList")}
            </th>
            <th className="px-4 py-3 text-start font-bold">
              {t("awqaf.status")}
            </th>
            {!readOnly && (
              <th className="px-4 py-3 text-start font-bold">
                {t("awqaf.actions")}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {records.map((record) => (
            <tr
              key={record.id}
              className="border-t border-gray-100 dark:border-gray-700"
            >
              <td className="px-4 py-3">
                <div className="flex items-center gap-3">
                  <Avatar
                    name={record.studentName}
                    url={record.studentAvatarUrl}
                    className="size-9"
                    textClassName="text-xs"
                  />
                  <div className="min-w-0">
                    <p className="truncate font-bold text-gray-800 dark:text-white">
                      {record.studentName}
                    </p>
                    <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                      {record.studentCode}
                    </p>
                  </div>
                </div>
              </td>

              <td className="px-4 py-3 text-gray-700 dark:text-gray-300">
                {record.halaqa || t("common.none")}
                {readOnly && record.mosqueName && (
                  <p className="text-xs font-bold text-sky-700 dark:text-sky-300">
                    {record.mosqueName}
                  </p>
                )}
              </td>

              {/*
               * الأجزاء شاراتٌ في صفّ واحد مع مجموع نقاطها: النتيجة تنطبق
               * عليها كلها دفعةً واحدة، فلا معنى لصفّ مستقلّ لكل جزء.
               */}
              <td className="px-4 py-3">
                {record.juzList.length ? (
                  <div className="flex max-w-56 flex-wrap items-center gap-1">
                    {record.juzList.map((number) => (
                      <span
                        key={number}
                        title={t("awqaf.juzOption", { number })}
                        className="inline-flex min-w-7 justify-center rounded-md bg-sky-50 px-1.5 py-0.5 text-xs font-bold tabular-nums text-sky-800 dark:bg-sky-900/30 dark:text-sky-200"
                      >
                        {number}
                      </span>
                    ))}
                    <span
                      className={`ms-1 whitespace-nowrap text-xs font-bold ${
                        record.status === "passed"
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-gray-500 dark:text-gray-400"
                      }`}
                      title={t("awqaf.pointsHint", {
                        points: record.pointsPerJuz,
                      })}
                    >
                      {t("awqaf.pointsValue", { points: record.points })}
                    </span>
                  </div>
                ) : (
                  <span className="text-gray-400">{t("common.none")}</span>
                )}
              </td>

              <td className="px-4 py-3">
                <span
                  className={`inline-block rounded-full px-3 py-1 text-xs font-bold ${STATUS_STYLES[record.status]}`}
                >
                  {t(`awqafStatuses.${record.status}`)}
                </span>
              </td>

              {/*
               * الأزرار السريعة تعرض ما ليس مطبَّقاً الآن فقط: زر "ناجح"
               * على سجلّ ناجح لا يفعل شيئاً، ووجوده يوهم بإجراء متاح. من
               * نتيجة مسجَّلة يُتاح "إعادة إلى مرشّح" لتصحيح إدخال خاطئ
               * بلا حذف السجل.
               */}
              {!readOnly && (
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-2">
                    {record.status !== "passed" && (
                      <button
                        onClick={() => onSetStatus(record, "passed")}
                        disabled={pending}
                        title={t("awqaf.markPassed")}
                        className="flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50 dark:bg-emerald-900/20 dark:text-emerald-300"
                      >
                        <FaCheck />
                        {t("awqafStatuses.passed")}
                      </button>
                    )}

                    {record.status !== "failed" && (
                      <button
                        onClick={() => onSetStatus(record, "failed")}
                        disabled={pending}
                        title={t("awqaf.markFailed")}
                        className="flex items-center gap-1.5 rounded-lg bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 transition hover:bg-red-100 disabled:opacity-50 dark:bg-red-900/20 dark:text-red-400"
                      >
                        <FaTimes />
                        {t("awqafStatuses.failed")}
                      </button>
                    )}

                    {record.status !== "nominated" && (
                      <button
                        onClick={() => onSetStatus(record, "nominated")}
                        disabled={pending}
                        title={t("awqaf.markNominated")}
                        className="flex items-center gap-1.5 rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-bold text-gray-700 transition hover:bg-gray-200 disabled:opacity-50 dark:bg-dark-light dark:text-gray-200"
                      >
                        <FaUndo />
                        {t("awqafStatuses.nominated")}
                      </button>
                    )}

                    <button
                      onClick={() => onDelete(record)}
                      title={t("common.delete")}
                      className="flex items-center gap-1.5 rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-bold text-gray-600 transition hover:bg-red-100 hover:text-red-700 dark:bg-dark-light dark:text-gray-300"
                    >
                      <FaTrashAlt />
                    </button>
                  </div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
