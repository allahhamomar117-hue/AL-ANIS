import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  FaExclamationTriangle,
  FaEye,
  FaEyeSlash,
  FaTimes,
  FaTrash,
  FaTv,
  FaUserPlus,
  FaUserTie,
} from "react-icons/fa";
import {
  useCreateUser,
  useDeleteUser,
  useHalaqat,
  useSetUserPassword,
  useUpdateUser,
  useUserHalaqat,
} from "../../lib/api/hooks";
import {
  DEPARTMENTS,
  type AdminScope,
  type Department,
  type Role,
  type StaffUser,
} from "../../lib/api/types";
import { useAuth } from "../../context/authContext";
import { departmentsToSend } from "../../lib/department";
import DepartmentsField from "../../shared/DepartmentsField";
import { useToast } from "../../shared/toast/toastContext";

/** الحدّ الأدنى عند الإنشاء (يفرضه الخادم على /users). */
const MIN_CREATE = 4;
/** الحدّ الأدنى عند تغيير كلمة المرور (يفرضه الخادم على /users/:id/password). */
const MIN_RESET = 8;

/**
 * نافذة إنشاء/تعديل حساب كادر.
 *
 * عند التعديل تحمل النافذة أيضاً حقل كلمة مرور اختياري: يُترك فارغاً
 * للإبقاء على القديمة، وإن مُلئ أُرسل بعد حفظ البيانات عبر
 * PUT /users/:id/password (الخادم لا يعيد التجزئة، فالحقل يبدأ فارغاً دوماً).
 */
export default function PopupStaffForm({
  onClose,
  role: initialRole,
  editing,
}: {
  onClose: () => void;
  /** الدور المبدئي عند الإضافة: أستاذ أو مشرف. */
  role: Role;
  editing?: StaffUser;
}) {
  const { t } = useTranslation();
  const { notify } = useToast();
  const { user, isSuperAdmin } = useAuth();
  const canCreateManagers = isSuperAdmin || user?.role === "ADMIN";
  const canChooseAdminScope = isSuperAdmin || user?.adminScope === "MOSQUE";
  const canChooseDepartments = isSuperAdmin || user?.role === "ADMIN";

  const isEdit = Boolean(editing);
  const [name, setName] = useState(editing?.name ?? "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [visible, setVisible] = useState(false);
  const [role, setRole] = useState<Role>(editing?.role ?? initialRole);
  const [adminScope, setAdminScope] = useState<AdminScope>(
    editing?.role === "ADMIN" ? editing.adminScope : "SECTION",
  );
  /**
   * الأقسام. تُهيّأ من الحساب المُعدَّل، وفارغةً عند الإنشاء.
   *
   * مدير الجامع ومدير النظام يختارانها؛ الحسابات ذات النطاق المقيد
   * تستخدم أقسامها المسندة تلقائياً ولا ترسل قيمة من النموذج.
   */
  const [departments, setDepartments] = useState<Department[]>(() =>
    editing?.role === "ADMIN" && editing.adminScope === "MOSQUE"
      ? [...DEPARTMENTS]
      : [...(editing?.departments ?? [])],
  );
  const [isActive, setIsActive] = useState(
    editing ? editing.isActive === 1 : true,
  );
  /** null = لم يلمس المستخدم الرقاقات بعد، فالمعروض هو الإسناد الحالي. */
  const [picked, setPicked] = useState<number[] | null>(null);
  const [teachingEnabled, setTeachingEnabled] = useState<boolean | null>(null);
  /** نافذة تأكيد الحذف النهائي — خطوة ثانية مقصودة، فالعملية لا رجعة فيها. */
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const { data: halaqat = [] } = useHalaqat();

  /**
   * نطاق الحساب الحالي كما يراه الخادم: صفوف الإسناد + الحلقات التي هو
   * أستاذها الأساسي. كلها رقاقات قابلة للإلغاء، والخادم يزامن المصدرين معاً.
   */
  const assigned = useUserHalaqat(editing?.id);

  // الرقاقات تعرض النطاق الحالي ما لم يعدّله المستخدم، فيرسل الحفظ القائمة
  // كاملة بدل قائمة فارغة تمحو ما سبق
  const assignedIds = useMemo(
    () => (assigned.data ?? []).map((h) => h.id),
    [assigned.data],
  );
  const halaqaIds = picked ?? assignedIds;
  const outsideAdminScope = (department: Department | null) =>
    user?.role === "ADMIN" &&
    user.adminScope === "SECTION" &&
    (department === null || !user.departments.includes(department));
  const assignableHalaqat = halaqat.filter(
    (halaqa) => !outsideAdminScope(halaqa.department),
  );
  const circleOptions = [
    ...assignableHalaqat.map(({ id, name, department }) => ({
      id,
      name,
      department,
    })),
    ...(assigned.data ?? [])
      .filter((halaqa) => outsideAdminScope(halaqa.department))
      .map(({ id, name, department }) => ({ id, name, department })),
  ];
  const hasOutsideAssignedCircle = (assigned.data ?? []).some((halaqa) =>
    outsideAdminScope(halaqa.department),
  );

  const createUser = useCreateUser();
  const updateUser = useUpdateUser();
  const setUserPassword = useSetUserPassword();
  const deleteUser = useDeleteUser();
  const pending =
    createUser.isPending ||
    updateUser.isPending ||
    setUserPassword.isPending ||
    deleteUser.isPending;
  const error =
    createUser.error ??
    updateUser.error ??
    setUserPassword.error ??
    deleteUser.error;

  const isDualRole = role === "ADMIN" || role === "SUPERVISOR";
  const showTeaching = teachingEnabled ?? (editing?.halaqatCount ?? 0) > 0;
  const needsHalaqat = role === "TEACHER" || (isDualRole && showTeaching);
  // المدير لا يعطّل حسابه ولا يحذفه؛ الخادم يرفض الأمرين أيضاً
  const isSelf = editing?.id === user?.id;
  const canToggleActive = isEdit && !isSelf;
  const canDelete = isEdit && !isSelf;

  const minLength = isEdit ? MIN_RESET : MIN_CREATE;
  const tooShort = password !== "" && password.length < minLength;
  const mismatch = isEdit && password !== "" && confirm !== password;
  const passwordOk = isEdit
    ? password === "" || (password.length >= MIN_RESET && confirm === password)
    : password.length >= MIN_CREATE;
  const teachingChangePending =
    isEdit &&
    (role === "TEACHER" ||
      (isDualRole && (teachingEnabled !== null || picked !== null))) &&
    !assigned.isSuccess;

  const valid =
    name.trim().length >= 3 &&
    passwordOk &&
    (user?.role !== "ADMIN" || departments.length > 0) &&
    (role !== "ADMIN" || adminScope !== "SECTION" || departments.length > 0) &&
    !teachingChangePending;

  const toggleHalaqa = (id: number) => {
    setPicked((prev) => {
      const base = prev ?? assignedIds;
      return base.includes(id) ? base.filter((x) => x !== id) : [...base, id];
    });
  };

  const submit = async () => {
    if (!valid || pending) return;

    try {
      if (isEdit && editing) {
        /*
         * الأقسام تُطوى في الجسم فقط حين تكون لها قيمة تُرسل: مدير القسم
         * تُعيد له departmentsToSend القيمة undefined، ولو مُرّرت كمفتاح
         * صريح لَسَرَتْ في JSON.stringify كغياب — وهو ما نريده — لكن
         * الطيّ المشروط يجعل النية ظاهرة في الكود لا مستنتَجة منه.
         */
        const depts = departmentsToSend(departments, canChooseDepartments);

        await updateUser.mutateAsync({
          id: editing.id,
          name: name.trim(),
          role,
          ...(depts !== undefined
            ? {
                sectionIds:
                  role === "ADMIN" && adminScope === "MOSQUE"
                    ? [...DEPARTMENTS]
                    : depts,
              }
            : {}),
          ...(role === "ADMIN" ? { adminScope } : {}),
          ...(canToggleActive ? { is_active: isActive } : {}),
          // الإرسال استبدال كامل، والقائمة محمّلة بالإسناد الحالي فلا يضيع منها شيء.
          // لا تُرسل قبل وصول الإسناد كي لا يُمحى بقائمة فارغة.
          ...(assigned.isSuccess && role === "TEACHER"
            ? { teachingCircleIds: halaqaIds }
            : assigned.isSuccess &&
                isDualRole &&
                (teachingEnabled !== null || picked !== null)
              ? { teachingCircleIds: showTeaching ? halaqaIds : [] }
              : {}),
        });
        // كلمة المرور مسار مستقل على الخادم، فتُرسل بعد نجاح حفظ البيانات
        if (password !== "") {
          await setUserPassword.mutateAsync({ id: editing.id, password });
          notify(t("staff.passwordChanged", { name: name.trim() }));
        }
        notify(t("staff.updated"));
      } else {
        const depts = departmentsToSend(departments, canChooseDepartments);

        await createUser.mutateAsync({
          name: name.trim(),
          password,
          role,
          ...(depts !== undefined
            ? {
                sectionIds:
                  role === "ADMIN" && adminScope === "MOSQUE"
                    ? [...DEPARTMENTS]
                    : depts,
              }
            : {}),
          ...(role === "ADMIN" ? { adminScope } : {}),
          teachingCircleIds: needsHalaqat ? halaqaIds : [],
        });
        notify(t("staff.created"));
      }
      onClose();
    } catch {
      // الرسالة تظهر من كائن الخطأ أسفل النموذج
    }
  };

  const remove = async () => {
    if (!editing || !canDelete || pending) return;
    try {
      await deleteUser.mutateAsync(editing.id);
      notify(t("staff.deleted", { name: editing.name }));
      onClose();
    } catch {
      // الرسالة تظهر من كائن الخطأ أسفل النموذج
      setConfirmingDelete(false);
    }
  };

  const fieldClass =
    "w-full rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-dark-light px-4 py-3 text-gray-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-400";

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
            {role === "TEACHER" ? (
              <FaUserPlus />
            ) : role === "VIEWER" ? (
              <FaTv />
            ) : (
              <FaUserTie />
            )}
            {isEdit ? t("staff.editTitle") : t("staff.addTitle")}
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

        {/* الدور */}
        <div>
          <label className="mb-1 block text-sm font-semibold text-gray-700 dark:text-gray-300">
            {t("staff.role")}
          </label>
          <div
            className={`grid gap-2 rounded-xl bg-gray-100 p-1 dark:bg-dark-light ${canCreateManagers ? "grid-cols-4" : "grid-cols-3"}`}
          >
            {(canCreateManagers
              ? (["ADMIN", "TEACHER", "SUPERVISOR", "VIEWER"] as const)
              : (["TEACHER", "SUPERVISOR", "VIEWER"] as const)
            ).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setRole(option)}
                className={`rounded-lg py-2 text-sm font-bold transition ${
                  role === option
                    ? "bg-emerald-500 text-white shadow"
                    : "text-gray-600 dark:text-gray-300"
                }`}
              >
                {t(`roles.${option}`)}
              </button>
            ))}
          </div>
          {role === "VIEWER" && (
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {t("staff.viewerHint")}
            </p>
          )}
        </div>

        {role === "ADMIN" && canChooseAdminScope && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-gray-700 dark:text-gray-300">
              {t("staff.adminScope")}
            </legend>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-gray-200 p-3 dark:border-gray-700">
              <input
                type="radio"
                name="adminScope"
                checked={adminScope === "MOSQUE"}
                onChange={() => {
                  setAdminScope("MOSQUE");
                  setDepartments([...DEPARTMENTS]);
                }}
                className="mt-1 accent-emerald-600"
              />
              <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">
                {t("staff.mosqueAdmin")}
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-gray-200 p-3 dark:border-gray-700">
              <input
                type="radio"
                name="adminScope"
                checked={adminScope === "SECTION"}
                onChange={() => {
                  setAdminScope("SECTION");
                  if (
                    editing?.role === "ADMIN" &&
                    editing.adminScope === "MOSQUE"
                  ) {
                    setDepartments([]);
                  }
                }}
                className="mt-1 accent-emerald-600"
              />
              <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">
                {t("staff.sectionAdmin")}
              </span>
            </label>
          </fieldset>
        )}

        {/* الاسم */}
        <div>
          <label className="mb-1 block text-sm font-semibold text-gray-700 dark:text-gray-300">
            {t("staff.name")}
          </label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={fieldClass}
          />
        </div>

        {/*
          الأقسام — للأدوار الثلاثة لا للإداريين وحدهم.

          نطاق المدرّس حلقاته لا أقسامه، لكن user_departments هو ما يقرّر
          ظهوره في قائمة كادر مدير قسمه: مدرّس بلا أقسام لا يراه مدير
          قسمه ولا يستطيع تعديله، فيبدو الحساب مفقوداً.
        */}
        {role === "ADMIN" && adminScope === "MOSQUE" ? (
          <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-200">
            {t("staff.allSectionsIncluded")}
          </p>
        ) : (
          <DepartmentsField
            value={departments}
            onChange={setDepartments}
            label={t("staff.departments")}
            emptyHint={t("staff.allDepartmentsHint")}
            lockedHint={t("staff.departmentLocked")}
            editableForAdmin={canChooseDepartments}
            selectionRequired={
              user?.role === "ADMIN" ||
              (role === "ADMIN" && adminScope === "SECTION")
            }
            requiredHint={t("staff.departmentSelectionRequired")}
          />
        )}

        {/* كلمة المرور — مطلوبة عند الإنشاء، اختيارية عند التعديل */}
        <div>
          <label className="mb-1 block text-sm font-semibold text-gray-700 dark:text-gray-300">
            {isEdit ? t("staff.newPasswordOptional") : t("staff.password")}
          </label>
          <div className="relative">
            <input
              type={visible ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              placeholder={isEdit ? t("staff.passwordKeepHint") : undefined}
              className={fieldClass}
            />
            <button
              type="button"
              onClick={() => setVisible((v) => !v)}
              aria-label={t(
                visible ? "staff.hidePassword" : "staff.showPassword",
              )}
              className="absolute inset-y-0 end-3 flex items-center text-gray-400 transition hover:text-gray-600 dark:hover:text-gray-200"
            >
              {visible ? <FaEyeSlash /> : <FaEye />}
            </button>
          </div>
          {tooShort && (
            <p className="mt-1 text-xs font-semibold text-red-600 dark:text-red-400">
              {isEdit
                ? t("staff.passwordMinEight")
                : t("staff.passwordTooShort")}
            </p>
          )}
        </div>

        {/* التأكيد — يظهر عند التعديل فور كتابة كلمة مرور جديدة */}
        {isEdit && password !== "" && (
          <div>
            <label className="mb-1 block text-sm font-semibold text-gray-700 dark:text-gray-300">
              {t("staff.confirmPassword")}
            </label>
            <input
              type={visible ? "text" : "password"}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              className={fieldClass}
            />
            {mismatch && (
              <p className="mt-1 text-xs font-semibold text-red-600 dark:text-red-400">
                {t("staff.passwordMismatch")}
              </p>
            )}
          </div>
        )}

        {isDualRole && (
          <label className="flex items-center gap-2 text-sm font-bold text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={showTeaching}
              onChange={(event) => setTeachingEnabled(event.target.checked)}
              disabled={showTeaching && hasOutsideAssignedCircle}
              className="size-4 accent-emerald-600"
            />
            {t("staff.teachesCirclesToo")}
          </label>
        )}
        {isDualRole && showTeaching && hasOutsideAssignedCircle && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {t("staff.outsideTeachingLocked")}
          </p>
        )}

        {/* حلقات التدريس المستقلة عن الدور الإداري */}
        {needsHalaqat && (
          <div>
            <label className="mb-1 block text-sm font-semibold text-gray-700 dark:text-gray-300">
              {t(isDualRole ? "staff.teachingCircles" : "staff.halaqat")}
            </label>
            {circleOptions.length === 0 ? (
              <p className="text-xs text-gray-400">{t("staff.noHalaqat")}</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {circleOptions.map((h) => {
                  const locked =
                    outsideAdminScope(h.department) &&
                    assignedIds.includes(h.id);
                  return (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => toggleHalaqa(h.id)}
                      disabled={locked}
                      title={
                        locked ? t("staff.outsideTeachingLocked") : undefined
                      }
                      className={`rounded-full px-3 py-1.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-70 ${
                        halaqaIds.includes(h.id)
                          ? "bg-emerald-500 text-white shadow"
                          : "bg-gray-100 text-gray-700 hover:bg-emerald-100 dark:bg-dark-light dark:text-gray-200 dark:hover:bg-emerald-900/40"
                      }`}
                    >
                      {h.department
                        ? `${h.name} - ${t(`departments.${h.department}`)}`
                        : `${h.name} - ${t("staff.unassignedDepartment")}`}
                    </button>
                  );
                })}
              </div>
            )}
            {isEdit && assigned.isPending && (
              <p className="mt-1 text-xs text-gray-400">{t("state.loading")}</p>
            )}
            {isEdit && (
              <p className="mt-1 text-xs text-gray-400">
                {t("staff.halaqatSyncHint")}
              </p>
            )}
          </div>
        )}

        {/* تفعيل/تعطيل الحساب */}
        {canToggleActive && (
          <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="size-4 accent-emerald-600"
            />
            {t("staff.accountActive")}
          </label>
        )}

        {error && (
          <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-bold text-red-700 dark:bg-red-900/20 dark:text-red-400">
            {error instanceof Error ? error.message : t("state.error")}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
          {/* حذف نهائي — أقصى اليسار كي لا يُضغط بالخطأ مع الحفظ */}
          {canDelete && (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              disabled={pending}
              className="me-auto flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 font-bold text-white transition hover:bg-red-700 disabled:opacity-50"
            >
              <FaTrash />
              {t("staff.deleteAccount")}
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="rounded-xl bg-gray-200 px-4 py-2 text-gray-800 transition hover:bg-gray-300 disabled:opacity-50 dark:bg-gray-700 dark:text-white dark:hover:bg-gray-600"
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!valid || pending}
            className="rounded-xl bg-emerald-600 px-5 py-2 font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
          >
            {pending ? t("state.saving") : t("staff.save")}
          </button>
        </div>
      </div>

      {/* تأكيد الحذف — فوق نافذة التعديل */}
      {confirmingDelete && editing && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4"
          onClick={(e) => {
            // بلا إيقاف، يصعد النقر إلى خلفية نافذة التعديل فتُغلق هي أيضاً
            e.stopPropagation();
            setConfirmingDelete(false);
          }}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-2xl border border-red-200 bg-white p-6 shadow-2xl dark:border-red-900/60 dark:bg-dark"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="flex items-center gap-2 text-lg font-bold text-red-700 dark:text-red-400">
              <FaExclamationTriangle />
              {t("staff.deleteTitle")}
            </h3>

            <p className="text-sm text-gray-700 dark:text-gray-300">
              {t("staff.deleteConfirm", { name: editing.name })}
            </p>
            <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-bold text-red-700 dark:bg-red-900/20 dark:text-red-400">
              {t("staff.deleteWarning")}
            </p>

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                disabled={deleteUser.isPending}
                className="rounded-xl bg-gray-200 px-4 py-2 text-gray-800 transition hover:bg-gray-300 disabled:opacity-50 dark:bg-gray-700 dark:text-white dark:hover:bg-gray-600"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={() => void remove()}
                disabled={deleteUser.isPending}
                className="flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2 font-bold text-white transition hover:bg-red-700 disabled:opacity-50"
              >
                <FaTrash />
                {deleteUser.isPending
                  ? t("staff.deleting")
                  : t("staff.deleteAccount")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
