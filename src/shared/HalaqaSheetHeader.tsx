import { CalendarDays, History, UsersRound } from "lucide-react";
import { Link } from "react-router-dom";
import PageHeader from "./PageHeader";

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
  records?: { to: string; label: string };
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
  records,
}: Props) {
  return (
    <>
      <PageHeader title={title} back={{ to: backTo, label: backLabel }} />
      <div className="panel">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex min-w-0 flex-1 items-center gap-2">
            <UsersRound aria-hidden="true" className="size-5 shrink-0 accent" />
            <span className="min-w-0 font-bold wrap-anywhere text-gray-800 dark:text-gray-100">
              {halaqaName ?? "…"}
            </span>
            {studentCountLabel && (
              <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                {studentCountLabel}
              </span>
            )}
            {records && (
              <Link to={records.to} className="btn-secondary ms-auto shrink-0 px-2 text-xs after:absolute after:inset-0 sm:ms-1 sm:text-sm">
                <History aria-hidden="true" className="size-4" />
                {records.label}
              </Link>
            )}
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold text-gray-700 sm:shrink-0 dark:text-gray-200">
            <CalendarDays aria-hidden="true" className="size-5 shrink-0 accent" />
            {dateLabel}
            <input
              type="date"
              dir="ltr"
              value={date}
              onChange={(event) => onDateChange(event.target.value)}
              onBlur={onDateBlur}
              className="form-field h-11 flex-1 font-medium tabular-nums sm:w-44 sm:flex-none"
            />
          </label>
        </div>
        {notice && (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium leading-relaxed text-pretty text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">
            {notice}
          </p>
        )}
      </div>
    </>
  );
}
