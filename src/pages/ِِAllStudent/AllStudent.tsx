import PageHeader from "../../shared/PageHeader";
import { useEffect, useState } from "react";
import {
  MdVisibility,
  MdEdit,
  MdDelete,
  MdSwapHoriz,
  MdArchive,
  MdUnarchive,
} from "react-icons/md";
import { IoPersonAdd } from "react-icons/io5";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PopupEditStudent } from "./PopupEditStudent";
import { PopupDeleteStudent } from "./PopupDeleteStudent";
import { PopupAddStudent } from "./PopupAddStudent";
import { PopupTransferStudents } from "./PopupTransferStudents";
import {
  useBulkTransferStudents,
  useDeleteStudent,
  useHalaqat,
  useSetStudentStatus,
  useStudents,
} from "../../lib/api/hooks";
import type { Student, StudentStatus } from "../../lib/api/types";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "../../shared/QueryState";
import { useCurrentHalaqa } from "../../lib/api/useCurrentHalaqa";
import { useToast } from "../../shared/toast/toastContext";
import Avatar from "../../shared/Avatar";
import { useAuth } from "../../context/authContext";

type PopupKind = "edit" | "delete" | "addStudent" | "transfer";

export default function AllStudent() {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const { notify } = useToast();

  const [activeStudent, setActiveStudent] = useState<Student | null>(null);
  const [popup, setPopup] = useState<PopupKind | null>(null);

  /*
   * النقل الجماعي: التحديد يُحفظ كمجموعة معرّفات لا ككائنات طلاب، فيبقى
   * صالحاً بعد أي إعادة جلب. ما يخرج من نتيجة البحث الحالية يُصفّى عند
   * الاستعمال (selectedIds أدناه) فلا يُنقل طالب لا يراه المدير.
   */
  const [selection, setSelection] = useState<Set<number>>(new Set());

  /* ===== FILTER + SEARCH ===== */
  const [selectedHalaqa, setSelectedHalaqa] = useState<number | "all">("all");
  const [search, setSearch] = useState("");
  const [trimmedSearch, setTrimmedSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const pageSize = 100;
  useEffect(() => {
    const timer = setTimeout(() => setTrimmedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  /**
   * طور الطالب المعروض. الافتراضي «النشطون» — الدورة الجارية هي شغل
   * اليوم، والمؤرشفون أرشيفٌ يُطلب عند الحاجة.
   */
  const [statusFilter, setStatusFilter] = useState<StudentStatus | "all">(
    "active",
  );

  const current = useCurrentHalaqa();
  /**
   * الصلاحيات: المدير وحده يضيف ويعدّل ويحذف. المدرّس يرى طلاب حلقته
   * للاطّلاع فقط — تُخفى أزرار الإضافة والتعديل والحذف. المشرف لا يصل
   * إلى هذه الصفحة أصلاً (RequireStudentManager).
   * الخادم يفرض القيد نفسه، فهذا لتوضيح الواجهة لا للحماية.
   */
  const {
    canManageStudents: canAddStudents,
    isAllMosques,
    selectMosque,
  } = useAuth();
  /*
   * وضع «جميع الجوامع» (سوبر أدمن): عرض مجمّع للقراءة. الإضافة تبقى (مع
   * اختيار الجامع المستهدف في النافذة)، أمّا التعديل والحذف والأرشفة والنقل
   * فتتطلّب جامع الطالب نفسه — يُختار من المبدّل أو بفتح ملف الطالب.
   */
  const canManageStudents = canAddStudents && !isAllMosques;
  /** فتح ملف الطالب: في وضع «جميع الجوامع» يُنتقل أولاً إلى جامعه. */
  const viewStudent = (student: Student) => {
    if (isAllMosques && student.mosqueId) selectMosque(student.mosqueId);
    navigate(`StudentProfile/${student.id}`);
  };
  const halaqatQuery = useHalaqat();
  const effectiveHalaqaId =
    !current.showHalaqaPicker || isAllMosques
      ? undefined
      : selectedHalaqa === "all"
        ? undefined
        : selectedHalaqa;

  const studentsQuery = useStudents({
    halaqaId: effectiveHalaqaId,
    search: trimmedSearch || undefined,
    status: statusFilter,
    limit: pageSize,
    offset,
  });

  const deleteStudent = useDeleteStudent();
  const bulkTransfer = useBulkTransferStudents();
  const setStudentStatus = useSetStudentStatus();

  const students = studentsQuery.data?.data ?? [];
  const total = studentsQuery.data?.meta.total ?? 0;
  const halaqat = halaqatQuery.data ?? [];

  /** المحدَّدون الظاهرون في القائمة الحالية وحدهم. */
  const selectedIds = students
    .filter((s) => selection.has(s.id))
    .map((s) => s.id);
  const allVisibleSelected =
    students.length > 0 && selectedIds.length === students.length;

  const toggleStudent = (id: number) =>
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAllVisible = () =>
    setSelection((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) students.forEach((s) => next.delete(s.id));
      else students.forEach((s) => next.add(s.id));
      return next;
    });

  const handleClose = () => {
    setPopup(null);
    setActiveStudent(null);
    deleteStudent.reset();
    bulkTransfer.reset();
  };

  const handleBulkTransfer = async (newHalaqaId: number) => {
    if (selectedIds.length === 0) return;
    const res = await bulkTransfer.mutateAsync({
      studentIds: selectedIds,
      newHalaqaId,
    });
    notify(
      t("toast.studentsTransferred", {
        count: res.meta.moved,
        halaqa: halaqat.find((h) => h.id === newHalaqaId)?.name ?? "",
      }),
    );
    setSelection(new Set());
    handleClose();
  };

  const handleDeleteStudent = async () => {
    if (!activeStudent) return;
    await deleteStudent.mutateAsync({ id: activeStudent.id });
    notify(t("toast.studentDeleted"));
    handleClose();
  };

  const openPopup = (kind: PopupKind, student?: Student) => {
    if (student) setActiveStudent(student);
    setPopup(kind);
  };

  /**
   * أرشفة الطالب أو إعادته. بلا نافذة تأكيد: العملية غير هادمة ويعكسها
   * الزرّ نفسه في نقرة — خلافاً للحذف. والإشعار يسمّي الطالب لأن الصفّ
   * يختفي من القائمة فور الحفظ (فلتر «النشطون») فلا يبقى أثر بصريّ يدلّ
   * على ما جرى.
   */
  const toggleArchive = async (student: Student) => {
    const next: StudentStatus =
      student.status === "archived" ? "active" : "archived";
    try {
      await setStudentStatus.mutateAsync({ id: student.id, status: next });
      notify(
        t(
          next === "archived"
            ? "toast.studentArchived"
            : "toast.studentRestored",
          {
            name: student.name,
          },
        ),
      );
    } catch (error) {
      notify(
        error instanceof Error ? error.message : t("state.error"),
        "error",
      );
    }
  };

  const renderBody = () => {
    if (studentsQuery.isPending) return <LoadingState />;
    if (studentsQuery.isError) {
      return (
        <ErrorState
          error={studentsQuery.error}
          onRetry={() => void studentsQuery.refetch()}
        />
      );
    }
    if (students.length === 0) {
      return <EmptyState message={t("allStudents.noStudents")} icon="🧑‍🎓" />;
    }

    return (
      <>
        {/* ===== DESKTOP TABLE ===== */}
        <div className="surface hidden overflow-x-auto md:block">
          <table className="w-full text-right">
            <thead>
              <tr className="bg-emerald-50 dark:bg-dark-light text-emerald-700 dark:text-white text-sm border-b dark:border-gray-600">
                {canManageStudents && (
                  <th className="px-4 py-4 w-12">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleAllVisible}
                      aria-label={t("allStudents.selectAll")}
                      title={t("allStudents.selectAll")}
                      className="size-5 shrink-0 cursor-pointer accent-primary dark:scheme-dark"
                    />
                  </th>
                )}
                <th className="px-6 py-4 font-bold">
                  {t("allStudents.studentName")}
                </th>
                <th className="px-6 py-4 font-bold">
                  {t("allStudents.points")}
                </th>
                <th className="px-6 py-4 font-bold text-left">
                  {t("allStudents.actions")}
                </th>
              </tr>
            </thead>

            <tbody className="divide-y dark:divide-gray-700">
              {students.map((s) => (
                <tr
                  key={s.id}
                  className="hover:bg-emerald-50/60 dark:hover:bg-dark-light"
                >
                  {canManageStudents && (
                    <td className="px-4 py-4">
                      <input
                        type="checkbox"
                        checked={selection.has(s.id)}
                        onChange={() => toggleStudent(s.id)}
                        aria-label={`${t("allStudents.select")} ${s.name}`}
                        className="size-5 shrink-0 cursor-pointer accent-primary dark:scheme-dark"
                      />
                    </td>
                  )}
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <Avatar
                        name={s.name}
                        url={s.avatarUrl}
                        className="size-10"
                      />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-gray-800 dark:text-white">
                            {s.name}
                          </span>
                          {s.status === "archived" && <ArchivedBadge />}
                        </div>
                        <div className="text-xs text-gray-600 dark:text-gray-300">
                          #{s.code}
                          {isAllMosques && s.mosqueName && (
                            <MosqueTag name={s.mosqueName} />
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4 font-bold text-emerald-700 dark:text-emerald-400">
                    {s.points}
                  </td>
                  <td className="px-6 py-4">
                    <ActionButtons
                      student={s}
                      canManage={canManageStudents}
                      onView={() => viewStudent(s)}
                      onPopup={openPopup}
                      onToggleArchive={() => void toggleArchive(s)}
                      archiving={setStudentStatus.isPending}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* ===== MOBILE CARDS ===== */}
        <div className="page-stack md:hidden">
          {students.map((s) => (
            <div
              key={s.id}
              className="panel"
            >
              <div className="flex items-center gap-2 border-b border-gray-200 pb-3 dark:border-gray-700">
                {canManageStudents && (
                  <input
                    type="checkbox"
                    checked={selection.has(s.id)}
                    onChange={() => toggleStudent(s.id)}
                    aria-label={`${t("allStudents.select")} ${s.name}`}
                    className="size-5 shrink-0 cursor-pointer accent-primary dark:scheme-dark"
                  />
                )}
                <Avatar
                  name={s.name}
                  url={s.avatarUrl}
                  className="size-10 sm:size-11"
                />
                <div className="min-w-0 flex-1 wrap-anywhere">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-gray-800 dark:text-white">
                      {s.name}
                    </span>
                    {s.status === "archived" && <ArchivedBadge />}
                  </div>
                  <div className="text-xs text-gray-600 dark:text-gray-300">
                    {t("allStudents.studentNumber")} {s.code}
                    {isAllMosques && s.mosqueName && (
                      <MosqueTag name={s.mosqueName} />
                    )}
                  </div>
                </div>
                <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                  {s.points}
                </div>
              </div>

              {/* خط الرأس أعلاه يفصلها وحده — بلا حدّ ثانٍ يزدحم به الكرت */}
              <div className="pt-3">
                <ActionButtons
                  student={s}
                  canManage={canManageStudents}
                  onView={() => viewStudent(s)}
                  onPopup={openPopup}
                  onToggleArchive={() => void toggleArchive(s)}
                  archiving={setStudentStatus.isPending}
                  small
                />
              </div>
            </div>
          ))}
        </div>
      </>
    );
  };

  return (
    <div
      className="app-page"
      dir={i18n.language === "ar" ? "rtl" : "ltr"}
    >
      <div className="page-stack">
        <PageHeader
          title={t("allStudents.title")}
          description={
            <>
              {canAddStudents
                ? t("allStudents.subtitle")
                : (current.halaqaName ?? t("allStudents.readOnlySubtitle"))}
              {!studentsQuery.isPending && (
                <span className="ms-2 font-bold text-emerald-700 dark:text-emerald-400">
                  ({t("allStudents.total")}: {total})
                </span>
              )}
            </>
          }
        >
          {canAddStudents && (
            <button
              onClick={() => openPopup("addStudent")}
              className="btn-primary"
            >
              {t("allStudents.addStudentButton")}
              <IoPersonAdd />
            </button>
          )}
        </PageHeader>

        {/* ===== SEARCH ===== */}
        <div className="relative">
          <input
            type="search"
            value={search}
            onChange={(e) => { setOffset(0); setSearch(e.target.value); }}
            placeholder={t("allStudents.searchPlaceholder")}
            aria-label={t("allStudents.searchPlaceholder")}
            className="form-field w-full"
          />
        </div>

        {/* ===== فلتر طور الطالب — للمدير وحده (هو من يؤرشف) ===== */}
        {canAddStudents && (
          <div className="tab-strip">
            {(["active", "archived", "all"] as const).map((option) => (
              <button
                key={option}
                onClick={() => { setOffset(0); setStatusFilter(option); }}
                className="filter-tab"
                aria-pressed={statusFilter === option}
              >
                {t(`allStudents.statusFilter.${option}`)}
              </button>
            ))}
          </div>
        )}

        {/* ===== FILTER (SCROLLABLE) — للمشرف فقط ===== */}
        {current.showHalaqaPicker && !isAllMosques && (
          <div className="tab-strip">
            <button
              onClick={() => { setOffset(0); setSelectedHalaqa("all"); }}
              className="filter-tab"
              aria-pressed={selectedHalaqa === "all"}
            >
              {t("allStudents.allStudents")}
            </button>

            {halaqat.map((h) => (
              <button
                key={h.id}
                onClick={() => { setOffset(0); setSelectedHalaqa(h.id); }}
                className="filter-tab"
                aria-pressed={selectedHalaqa === h.id}
              >
                {h.name}
              </button>
            ))}
          </div>
        )}

        {/* ===== BULK TRANSFER BAR — يظهر بمجرد تحديد طالب ===== */}
        {canManageStudents && selectedIds.length > 0 && (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-dark px-4 py-3">
            <span className="font-bold text-emerald-700 dark:text-emerald-400">
              {t("allStudents.selected", { count: selectedIds.length })}
            </span>
            <div className="flex gap-3">
              <button
                onClick={() => setSelection(new Set())}
                className="btn-secondary"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => setPopup("transfer")}
                className="btn-primary"
              >
                <MdSwapHoriz className="text-xl" />
                {t("allStudents.transferSelected", {
                  count: selectedIds.length,
                })}
              </button>
            </div>
          </div>
        )}

        {renderBody()}
        {(offset > 0 || total > pageSize) && (
          <nav className="flex items-center justify-center gap-3 py-3 text-gray-700 dark:text-gray-200">
            <button disabled={!offset} className="btn-secondary"
              onClick={() => setOffset(Math.max(0, offset - pageSize))}>
              {i18n.language === "ar" ? "السابق" : "Previous"}
            </button>
            <span>{1 + offset / pageSize} / {Math.max(1, Math.ceil(total / pageSize))}</span>
            <button disabled={offset + pageSize >= total} className="btn-secondary"
              onClick={() => setOffset(offset + pageSize)}>
              {i18n.language === "ar" ? "التالي" : "Next"}
            </button>
          </nav>
        )}
      </div>

      {/* ===== POPUPS ===== */}
      {popup === "edit" && activeStudent && canManageStudents && (
        <PopupEditStudent student={activeStudent} onClose={handleClose} />
      )}
      {popup === "delete" && activeStudent && canManageStudents && (
        <PopupDeleteStudent
          studentName={activeStudent.name}
          deleting={deleteStudent.isPending}
          error={deleteStudent.error}
          onDelete={() => void handleDeleteStudent()}
          onClose={handleClose}
        />
      )}
      {popup === "addStudent" && canAddStudents && (
        <PopupAddStudent onClose={handleClose} />
      )}
      {popup === "transfer" && canManageStudents && (
        <PopupTransferStudents
          count={selectedIds.length}
          halaqat={halaqat}
          transferring={bulkTransfer.isPending}
          error={bulkTransfer.error}
          onTransfer={(halaqaId) => void handleBulkTransfer(halaqaId)}
          onClose={handleClose}
        />
      )}
    </div>
  );
}

/**
 * شارة «مؤرشف» — لازمة في فلتر «الكل» وحده، حيث يختلط الطوران في قائمة
 * واحدة فلا يميّزهما شيء. تُحذف الحاجة إليها في الفلترين الآخرين لأن
 * القائمة كلها من طورٍ واحد، لكن إبقاءها أبسط من إخفائها شرطياً.
 */
/** اسم جامع الطالب — في وضع «جميع الجوامع» وحده. */
function MosqueTag({ name }: { name: string }) {
  return (
    <span className="ms-2 inline-block rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-800 dark:bg-sky-900/40 dark:text-sky-200">
      {name}
    </span>
  );
}

function ArchivedBadge() {
  const { t } = useTranslation();
  return (
    <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
      {t("studentStatuses.archived")}
    </span>
  );
}

/* ===== ACTION BUTTONS ===== */
function ActionButtons({
  student,
  canManage,
  onView,
  onPopup,
  onToggleArchive,
  archiving,
  small,
}: {
  student: Student;
  /** المدير والمشرف وحدهما يعدّلان؛ المدرّس للاطّلاع فقط. */
  canManage: boolean;
  onView: () => void;
  onPopup: (kind: PopupKind, student: Student) => void;
  onToggleArchive: () => void;
  archiving: boolean;
  small?: boolean;
}) {
  const { t } = useTranslation();

  /*
   * الجوال (small): الأزرار صف واحد متساوي العرض يتوسّط البطاقة، بارتفاع
   * 44px — أدنى هدف لمس مريح — وبلا التفاف مهما ضاقت الشاشة.
   * الجدول: أيقونات مربّعة متراصة في عمود الإجراءات.
   */
  const button = small
    ? "h-11 flex-1 basis-0 min-w-0 max-w-[96px]"
    : "size-11 shrink-0";
  const row = small
    ? "flex flex-row flex-nowrap items-center justify-center gap-3"
    : "flex flex-row flex-nowrap items-center gap-2";
  const base =
    "flex cursor-pointer items-center justify-center rounded-xl transition active:scale-95";

  return (
    <div className={row}>
      <button
        onClick={onView}
        aria-label={t("allStudents.actions")}
        title={t("allStudents.actions")}
        className={`${button} ${base} bg-slate-100 dark:bg-white/10`}
      >
        <MdVisibility className="text-xl text-gray-800 dark:text-white" />
      </button>

      {canManage && (
        <>
          <button
            onClick={() => onPopup("edit", student)}
            aria-label={t("allStudents.editStudent")}
            title={t("allStudents.editStudent")}
            className={`${button} ${base} bg-blue-50 dark:bg-blue-400/10`}
          >
            <MdEdit className="text-xl text-blue-800 dark:text-blue-300" />
          </button>

          {/*
           * الأرشفة قبل الحذف في الترتيب: هي الإجراء الشائع في نهاية
           * الدورة، والحذف استثناء لخطأ إدخال. وأيقونتان مختلفتان لأنهما
           * عمليتان مختلفتان — المؤرشف يُستعاد، والمحذوف لا.
           */}
          <button
            onClick={onToggleArchive}
            disabled={archiving}
            aria-label={
              student.status === "archived"
                ? t("allStudents.restoreStudent")
                : t("allStudents.archiveStudent")
            }
            title={
              student.status === "archived"
                ? t("allStudents.restoreStudent")
                : t("allStudents.archiveStudent")
            }
            className={`${button} ${base} disabled:opacity-50 ${
              student.status === "archived"
                ? "bg-primary-light dark:bg-emerald-400/10"
                : "bg-amber-50 dark:bg-amber-400/10"
            }`}
          >
            {student.status === "archived" ? (
              <MdUnarchive className="text-xl text-primary-dark dark:text-emerald-300" />
            ) : (
              <MdArchive className="text-xl text-amber-800 dark:text-amber-300" />
            )}
          </button>

          <button
            onClick={() => onPopup("delete", student)}
            aria-label={t("allStudents.deleteStudent")}
            title={t("allStudents.deleteStudent")}
            className={`${button} ${base} bg-red-50 dark:bg-red-400/10`}
          >
            <MdDelete className="text-xl text-red-800 dark:text-red-300" />
          </button>
        </>
      )}
    </div>
  );
}
