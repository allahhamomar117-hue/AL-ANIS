import { ArrowLeft, CalendarDays, UsersRound } from "lucide-react";
import { Link } from "react-router-dom";

interface Props {
  title: string;
  backTo: string;
  backLabel: string;
  halaqaName?: string;
  studentCountLabel?: string;
  dateLabel: string;
  date: string;
  onDateChange: (date: string) => void;
  onDateBlur?: () => void;
  notice?: string;
}

export default function HalaqaSheetHeader({
  title,
  backTo,
  backLabel,
  halaqaName,
  studentCountLabel,
  dateLabel,
  date,
  onDateChange,
  onDateBlur,
  notice,
}: Props) {
  return (
    <header className="mb-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-bold text-gray-900 min-[360px]:text-xl sm:text-2xl dark:text-white">
          {title}
        </h1>
        <Link
          to={backTo}
          className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-xl border border-gray-200
            bg-white px-2.5 text-xs font-semibold text-gray-700 shadow-sm transition-colors hover:bg-gray-50
            min-[360px]:text-sm sm:px-4 dark:border-white/10 dark:bg-dark dark:text-gray-100 dark:hover:bg-dark-light"
        >
          <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
          {backLabel}
        </Link>
      </div>

      <div className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm sm:px-4 dark:border-white/10 dark:bg-dark">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-2">
            <UsersRound aria-hidden="true" className="size-5 shrink-0 text-emerald-700 dark:text-emerald-400" />
            <span className="min-w-0 font-bold wrap-anywhere text-gray-800 dark:text-gray-100">
              {halaqaName ?? "…"}
            </span>
            {studentCountLabel && (
              <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                {studentCountLabel}
              </span>
            )}
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 sm:shrink-0 dark:text-gray-200">
            <CalendarDays aria-hidden="true" className="size-5 shrink-0 text-emerald-700 dark:text-emerald-400" />
            {dateLabel}
            <input
              type="date"
              dir="ltr"
              value={date}
              onChange={(event) => onDateChange(event.target.value)}
              onBlur={onDateBlur}
              className="h-11 min-w-0 flex-1 rounded-lg border border-gray-300 bg-gray-50 px-2 text-base font-medium
                text-gray-900 tabular-nums focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/30 focus:outline-none
                sm:w-44 sm:flex-none dark:border-gray-600 dark:bg-dark-light dark:text-white dark:scheme-dark"
            />
          </label>
        </div>
        {notice && (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium leading-relaxed text-pretty text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">
            {notice}
          </p>
        )}
      </div>
    </header>
  );
}
