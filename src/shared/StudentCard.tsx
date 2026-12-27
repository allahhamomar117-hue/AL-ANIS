import { PenLine } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { HalaqaStudent } from "../lib/api/types";
import Avatar from "./Avatar";

interface Props {
  student: HalaqaStudent;
  to: string;
  onSelect?: (id: string) => void;
}

export default function StudentCard({ student, to, onSelect }: Props) {
  const { t } = useTranslation();

  return (
    <Link
      to={to}
      onClick={() => onSelect?.(String(student.id))}
      className="panel group flex flex-col gap-3 transition-colors hover:border-primary focus-visible:outline-2
        focus-visible:outline-primary sm:flex-row sm:items-center dark:hover:border-emerald-400 dark:focus-visible:outline-emerald-300"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
        <Avatar name={student.name} url={student.avatarUrl} className="size-10 sm:size-11" />
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold leading-snug wrap-anywhere text-gray-900 dark:text-white">
            {student.name}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-5 text-gray-600 dark:text-gray-300">
            {student.lastRecitation ? (
              <>
                <span className="inline-flex flex-wrap items-center gap-1">
                  {t("studentCard.lastRecitation")}
                  <time dir="ltr" dateTime={student.lastRecitation} className="font-medium tabular-nums">
                    {student.lastRecitation}
                  </time>
                </span>
                <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                  {t("recitationRegistration.pageNumber")} {student.lastPage ?? t("common.none")}
                </span>
              </>
            ) : (
              t("studentCard.noRecitation")
            )}
          </div>
        </div>
      </div>
      <span className="btn-primary shrink-0 group-hover:bg-primary-dark">
        <PenLine aria-hidden="true" className="size-4" />
        {t("studentCard.recordRecitation")}
      </span>
    </Link>
  );
}
