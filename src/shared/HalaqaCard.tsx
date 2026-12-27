import { ArrowLeftIcon, UserGroupIcon, UserIcon } from "@heroicons/react/24/outline";
import { useTranslation } from "react-i18next";
import type { Department } from "../lib/api/types";
import DepartmentBadge from "./DepartmentBadge";

interface HalaqaCardProps {
  name: string;
  teacher: string;
  students: number;
  /** قسم الحلقة — تُخفى الرقاقة إن لم يُسنَد. */
  department?: Department | null;
  onClick: () => void;
}

export default function HalaqaCard({
  name,
  teacher,
  students,
  department,
  onClick,
}: HalaqaCardProps) {
  const { t } = useTranslation();

  return (
    <button
      type="button"
      onClick={onClick}
      className="panel cursor-pointer text-start transition-colors
        hover:border-primary focus-visible:outline-2 focus-visible:outline-primary dark:hover:border-emerald-400 dark:focus-visible:outline-emerald-300"
    >
      <div className="wrap-anywhere">
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-bold text-gray-800 dark:text-white">{name}</h3>
          {/*
            بلا شرط isSuperAdmin هنا خلافاً للقوائم الإدارية: الشبكة
            يفتحها المدرّس أيضاً، وقد تُسنَد إليه حلقات من قسمين — فالرقاقة
            تفرزهما له. ومدير القسم لا تصله إلا حلقات قسمه أصلاً، فتتكرّر
            عليه رقاقة واحدة لا أكثر: تَكرارٌ محتمَل، أهون من إخفاء تمييزٍ
            يحتاجه المدرّس.
          */}
          <DepartmentBadge department={department ?? null} />
        </div>
        <p className="mb-3 flex items-center gap-1.5 text-sm text-gray-600 dark:text-gray-300">
          <UserIcon aria-hidden="true" className="size-4 shrink-0" /> {teacher}
        </p>
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 rounded-full bg-primary-light px-3 py-1.5 text-sm font-medium text-primary-dark dark:bg-emerald-900/30 dark:text-emerald-300">
            <UserGroupIcon className="w-4 h-4" /> {students} {t("halaqaCard.students")}
          </span>
          <ArrowLeftIcon className="size-5 accent ltr:rotate-180" />
        </div>
      </div>
    </button>
  );
}