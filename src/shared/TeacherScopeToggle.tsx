import { useTranslation } from "react-i18next";
import type { TeacherScope } from "../lib/api";

/**
 * تبديل نطاق عرض الأستاذ بين «حلقتي» (الافتراضي) و«جميع طلاب الجامع».
 *
 * مقصور على رجال الفجر والإحصاءات: في الحضور والتسميع والطلاب يرى
 * الأستاذ حلقته وحدها ولا خيار له — والخادم يفرض ذلك (accessibleHalaqaIds).
 */
export default function TeacherScopeToggle({
  value,
  onChange,
  halaqaName,
}: {
  value: TeacherScope;
  onChange: (scope: TeacherScope) => void;
  halaqaName?: string | null;
}) {
  const { t } = useTranslation();
  const options: { scope: TeacherScope; label: string }[] = [
    {
      scope: "own",
      label: halaqaName
        ? `${t("teacherScope.mine")} (${halaqaName})`
        : t("teacherScope.mine"),
    },
    { scope: "mosque", label: t("teacherScope.mosque") },
  ];

  return (
    <div
      role="radiogroup"
      aria-label={t("teacherScope.label")}
      className="inline-flex rounded-xl border border-gray-200 bg-white p-1 dark:border-gray-700 dark:bg-dark"
    >
      {options.map((option) => {
        const active = value === option.scope;
        return (
          <button
            key={option.scope}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.scope)}
            className={`whitespace-nowrap rounded-lg px-4 py-2 text-sm font-bold transition ${
              active
                ? "bg-emerald-600 text-white shadow-sm"
                : "text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
