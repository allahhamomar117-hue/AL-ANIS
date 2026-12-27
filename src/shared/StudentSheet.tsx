import { Check, X } from "lucide-react";
import type { Student } from "../lib/api/types";
import Avatar from "./Avatar";

interface ToolbarProps {
  title: string;
  count: number;
  total: number;
  pointsLabel?: React.ReactNode;
  markLabel: string;
  clearLabel: string;
  onSetAll: (checked: boolean) => void;
}

export function StudentSheetToolbar({
  title, count, total, pointsLabel, markLabel, clearLabel, onSetAll,
}: ToolbarProps) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <h2 className="flex flex-wrap items-center gap-2 font-bold text-gray-900 dark:text-white">
        {title}
        <span dir="ltr" className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-sm tabular-nums text-primary-dark dark:bg-emerald-900/50 dark:text-emerald-300">
          {count}/{total}
        </span>
        {pointsLabel && (
          <span className="text-sm font-medium text-gray-600 dark:text-gray-300">
            • {pointsLabel}
          </span>
        )}
      </h2>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-primary" onClick={() => onSetAll(true)}>
          {markLabel}
        </button>
        <button type="button" className="btn-secondary" onClick={() => onSetAll(false)}>
          {clearLabel}
        </button>
      </div>
    </div>
  );
}

interface CardProps {
  student: Pick<Student, "name" | "avatarUrl" | "code">;
  number: number;
  checked: boolean;
  checkedLabel: string;
  uncheckedLabel: string;
  onToggle: () => void;
}

export function StudentStatusCard({
  student, number, checked, checkedLabel, uncheckedLabel, onToggle,
}: CardProps) {
  const Icon = checked ? Check : X;
  return (
    <div className="panel flex items-center gap-2 sm:gap-3">
      <div className="relative shrink-0">
        <Avatar name={student.name} url={student.avatarUrl} className="size-10 sm:size-11" />
        <span className="absolute -start-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full
          bg-emerald-100 px-1 text-[11px] font-bold text-emerald-900 ring-2 ring-white
          dark:bg-emerald-900 dark:text-emerald-100 dark:ring-dark">
          {number}
        </span>
      </div>
      <div className="min-w-0 flex-1 wrap-anywhere">
        <p className="text-[15px] font-bold leading-snug text-gray-900 min-[360px]:text-base dark:text-white">
          {student.name}
        </p>
        <p className="text-[13px] tabular-nums text-gray-600 dark:text-gray-300">
          <bdi dir="ltr">#{student.code}</bdi>
        </p>
      </div>

      {/* The 32px switch sits inside a 44px touch target. */}
      <label className="relative inline-flex min-h-11 shrink-0 cursor-pointer items-center">
        <input
          type="checkbox"
          className="peer sr-only"
          aria-label={`${student.name} — ${checkedLabel}`}
          checked={checked}
          onChange={onToggle}
        />
        <span className={`inline-flex h-8 w-21 items-center gap-1 rounded-full p-1 text-xs font-semibold text-white
          transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2
          peer-focus-visible:outline-primary dark:peer-focus-visible:outline-emerald-300 ${
            checked ? "bg-primary" : "flex-row-reverse bg-status-negative"
          }`}>
          <span className="grid size-6 place-items-center rounded-full bg-white">
            <Icon aria-hidden="true" className={checked ? "text-primary" : "text-status-negative"} size={15} strokeWidth={2.5} />
          </span>
          <span className="flex-1 text-center whitespace-nowrap">
            {checked ? checkedLabel : uncheckedLabel}
          </span>
        </span>
      </label>
    </div>
  );
}
