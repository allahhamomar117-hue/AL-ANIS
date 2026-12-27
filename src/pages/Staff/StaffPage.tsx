import PageHeader from "../../shared/PageHeader";
import { useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  FaEdit,
  FaTv,
  FaUserPlus,
  FaUserShield,
  FaUserTie,
} from "react-icons/fa";
import { useStaff } from "../../lib/api/hooks";
import type { Role, StaffUser } from "../../lib/api/types";
import { useAuth } from "../../context/authContext";
import DepartmentBadge from "../../shared/DepartmentBadge";
import { ErrorState, LoadingState } from "../../shared/QueryState";
import PopupDepartmentManagerForm from "./PopupDepartmentManagerForm";
import PopupStaffForm from "./PopupStaffForm";

/**
 * صفحة إدارة الكادر — للمدير وحده (المسار محمي بـ RequireManager،
 * وكل مسارات /api/users محصورة بدور ADMIN على الخادم).
 *
 * لا عمود لحالة الحساب هنا: الحسابات مفعّلة افتراضياً، وتعطيلها
 * وتفعيلها من داخل نافذة «تعديل» مع بقية بيانات الحساب.
 */
export default function StaffPage() {
  const { t } = useTranslation();
  const { lang = "ar" } = useParams();
  const { isSuperAdmin, user } = useAuth();

  const [form, setForm] = useState<{ role: Role; editing?: StaffUser } | null>(
    null,
  );
  /*
   * حالةٌ مستقلّة عن form لا وضعٌ ثالث داخله: نافذة تعيين مدير الدورة
   * لا تُنشئ حساباً ولا تحمل role ولا editing، فحشرها في الكائن نفسه
   * يجعل حقليه اختياريَّين على بقية الاستدعاءات بلا سبب.
   */
  const [assigningManager, setAssigningManager] = useState(false);

  const staff = useStaff({ includeInactive: true });

  const list = staff.data ?? [];

  const roleBadge = (role: Role) =>
    role === "ADMIN"
      ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
      : role === "SUPERVISOR"
        ? "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300"
        : role === "VIEWER"
          ? "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300"
          : "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300";

  return (
    <div
      className="app-page"
      dir={lang === "ar" ? "rtl" : "ltr"}
    >
      <div className="page-stack">
        <PageHeader title={t("staff.title")} description={t("staff.subtitle")}>
          <div className="grid grid-cols-2 gap-2 sm:max-w-[66%] sm:flex sm:flex-wrap sm:justify-end">
            {(isSuperAdmin || user?.role === "ADMIN") && (
              <button
                onClick={() => setForm({ role: "ADMIN" })}
                className="btn-secondary"
              >
                <FaUserShield />
                {t("staff.addManager")}
              </button>
            )}
            <button
              onClick={() => setForm({ role: "TEACHER" })}
              className="btn-primary"
            >
              <FaUserPlus />
              {t("staff.addTeacher")}
            </button>
            <button
              onClick={() => setForm({ role: "SUPERVISOR" })}
              className="btn-secondary"
            >
              <FaUserTie />
              {t("staff.addSupervisor")}
            </button>
            {/* حساب شاشة العرض في المسجد — لوحة الصدارة وحدها، للقراءة فقط */}
            <button
              onClick={() => setForm({ role: "VIEWER" })}
              className="btn-secondary"
            >
              <FaTv />
              {t("staff.addViewer")}
            </button>
            {/*
              تعيين مدير دورة — ترقية حسابٍ قائم لا إنشاء حساب.

              للمدير العام وحده: مدير الدورة لا يعيّن نظيراً له على دورته،
              وهذا ليس إخفاءً تجميلياً — كل قائمته كادرُ دورته الواحدة،
              فالنافذة تعرض عليه حقلاً واحداً محسوماً سلفاً، وكل ما تفعله
              هو صناعة مديرٍ ثانٍ لنفس النطاق.
            */}
            {isSuperAdmin && (
              <button
                onClick={() => setAssigningManager(true)}
                className="btn-secondary"
              >
                <FaUserShield />
                {t("staff.addDepartmentManager")}
              </button>
            )}
          </div>
        </PageHeader>

        {staff.isPending ? (
          <LoadingState />
        ) : staff.isError ? (
          <ErrorState
            error={staff.error}
            onRetry={() => void staff.refetch()}
          />
        ) : list.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-gray-300 py-16 text-center text-gray-400 dark:border-gray-600">
            {t("staff.empty")}
          </p>
        ) : (
          <ul className="page-stack">
            {list.map((member) => (
              <li
                key={member.id}
                className="panel flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-bold text-gray-800 dark:text-white">
                      {member.name}
                    </p>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${roleBadge(member.role)}`}
                    >
                      {t(`roles.${member.role}`)}
                    </span>
                    {member.role === "ADMIN" && (
                      <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
                        {t(
                          member.adminScope === "MOSQUE"
                            ? "staff.mosqueAdminBadge"
                            : "staff.sectionAdminBadge",
                        )}
                      </span>
                    )}
                    {member.halaqatCount > 0 && (
                      <span
                        title={member.halaqatNames ?? undefined}
                        className="max-w-full truncate rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200"
                      >
                        {t("staff.teachingBadge", {
                          names: member.halaqatNames ?? "",
                        })}
                      </span>
                    )}
                    {/*
                      رقاقة القسم، ونصٌّ صريح بدلها حين لا قسم — والغياب
                      هنا ليس نقصاً في البيانات بل معنى: حسابٌ بلا قسم
                      نطاقُه المعهد كلّه. تركه فارغاً يقرأ كحقل لم يُملأ.

                      كلاهما يُعرض للمدير العام وحده: قائمةُ مديرِ القسم
                      كلّها قسمُه، فالرقاقة على كل صفّ ضجيج لا تمييز.
                    */}
                    {isSuperAdmin &&
                      (member.departments.length > 0 ? (
                        member.departments.map((dept) => (
                          <DepartmentBadge key={dept} department={dept} />
                        ))
                      ) : (
                        <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-bold text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                          {t("staff.allDepartments")}
                        </span>
                      ))}
                  </div>

                  {member.role === "TEACHER" && (
                    <p className="mt-1 truncate text-xs text-gray-500 dark:text-gray-400">
                      {member.halaqatNames ?? t("staff.noAssignedHalaqat")}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 gap-2">
                  {/* نافذة واحدة: البيانات والحلقات وكلمة المرور */}
                  <button
                    onClick={() =>
                      setForm({ role: member.role, editing: member })
                    }
                    className="btn-secondary"
                  >
                    <FaEdit />
                    {t("staff.edit")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {form && (
        <PopupStaffForm
          role={form.role}
          editing={form.editing}
          onClose={() => setForm(null)}
        />
      )}

      {assigningManager && (
        <PopupDepartmentManagerForm
          onClose={() => setAssigningManager(false)}
        />
      )}
    </div>
  );
}
