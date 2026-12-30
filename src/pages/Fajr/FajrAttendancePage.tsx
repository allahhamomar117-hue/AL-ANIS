import PageHeader from "../../shared/PageHeader";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Check, Search, Sunrise } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  fajrApi,
  type FajrAttendanceStudent,
} from "../../lib/api";
import { qk } from "../../lib/api/queryKeys";
import { useAuth } from "../../context/authContext";
import Avatar from "../../shared/Avatar";
import { EmptyState, ErrorState, LoadingState } from "../../shared/QueryState";
import { useToast } from "../../shared/toast/toastContext";

import { compareStudents } from "../../lib/studentOrder";

function localToday(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export default function FajrAttendancePage() {
  const { t } = useTranslation();
  const { notify } = useToast();
  const queryClient = useQueryClient();
  const [date, setDate] = useState(localToday);
  const [halaqaId, setHalaqaId] = useState("");
  const [search, setSearch] = useState("");
  // Build the picker from the mosque-wide Fajr roster, independent of ordinary RLS lists.
  const { user } = useAuth();
  const attendanceKey = [...qk.fajr.attendance(date), user?.mosqueId, user?.id];
  const attendance = useQuery({
    queryKey: attendanceKey,
    queryFn: () => fajrApi.attendance(date, undefined, "mosque"),
  });
  const toggle = useMutation({
    mutationFn: (change: { studentId: number; date: string; prayed: boolean }) =>
      fajrApi.toggle(change.studentId, change.date, change.prayed, "mosque"),
    onMutate: () => attendanceKey,
    onSuccess: ({ data: change }, _variables, key) => {
      queryClient.setQueryData<Awaited<ReturnType<typeof fajrApi.attendance>>>(
        key,
        (previous) => {
          if (!previous) return previous;
          const data = previous.data.map((student) =>
            student.id === change.studentId
              ? { ...student, prayed: change.prayed }
              : student,
          );
          return {
            ...previous,
            data,
            meta: {
              ...previous.meta,
              prayedCount: data.filter((student) => student.prayed).length,
            },
          };
        },
      );
      void queryClient.invalidateQueries({ queryKey: qk.fajr.all });
      void queryClient.invalidateQueries({ queryKey: qk.statistics.all });
      void queryClient.invalidateQueries({ queryKey: qk.students.all });
      void queryClient.invalidateQueries({ queryKey: qk.halaqat.all, refetchType: "none" });
      void queryClient.invalidateQueries({ queryKey: qk.reports.all });
    },
    onError: () => notify(t("fajr.saveError"), "error"),
  });

  const fetchedStudents = useMemo(
    () => attendance.data?.data.slice().sort(compareStudents) ?? [],
    [attendance.data],
  );
  const halaqaOptions = Array.from(new Map(
    fetchedStudents.map(({ halaqaId, halaqa }) => [halaqaId, { id: halaqaId, name: halaqa }]),
  ).values());
  const students = halaqaId
    ? fetchedStudents.filter((student) => student.halaqaId === Number(halaqaId))
    : fetchedStudents;
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const visibleStudents = students.filter(
    (student) =>
      !normalizedSearch ||
      student.name.toLocaleLowerCase().includes(normalizedSearch) ||
      student.code.toLocaleLowerCase().includes(normalizedSearch),
  );
  const prayedCount = students.filter((student) => student.prayed).length;
  const total = students.length;
  const progress = total ? (prayedCount / total) * 100 : 0;

  return (
    <div className="app-page text-gray-800 dark:text-gray-100">
      <div className="page-stack">
        <PageHeader
          title={t("fajr.title")}
          description={t("fajr.managerSubtitle")}
          eyebrow={<><Sunrise className="size-5" />{t("fajr.managerEyebrow")}</>}
        >
          <div className="grid gap-2 min-[390px]:grid-cols-[1.2fr_1fr] sm:flex">
            <label className="flex min-w-0 items-center gap-2">
              <CalendarDays className="size-5 shrink-0 accent" />
              <span className="sr-only">{t("fajr.date")}</span>
              <input
                aria-label={t("fajr.date")}
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                dir="ltr"
                className="form-field h-11 w-full tabular-nums sm:w-44"
              />
            </label>
            <select
              aria-label={t("fajr.filterHalaqa")}
              value={halaqaId}
              onChange={(event) => setHalaqaId(event.target.value)}
              className="form-field sm:max-w-44"
            >
              <option value="">{t("fajr.allHalaqat")}</option>
              {halaqaOptions.map((halaqa) => (
                <option key={halaqa.id} value={halaqa.id}>
                  {halaqa.name}
                </option>
              ))}
            </select>
          </div>
        </PageHeader>

        {attendance.isSuccess && <section
          className="panel"
          aria-label={t("fajr.dailyGoal")}
        >
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-sm font-bold">
              {t("fajr.attendedCount", { count: prayedCount })}
            </p>
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {t("fajr.totalCount", { count: total })}
            </p>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        </section>}

        {attendance.isSuccess && <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 accent" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("fajr.search")}
            aria-label={t("fajr.search")}
            className="form-field w-full ps-10"
          />
        </div>}

        {attendance.isPending ? (
          <LoadingState />
        ) : attendance.isError ? (
          <ErrorState
            error={attendance.error}
            onRetry={() => void attendance.refetch()}
          />
        ) : visibleStudents.length === 0 ? (
          <EmptyState message={t("fajr.noStudents")} />
        ) : (
          <ul className="card-grid">
            {visibleStudents.map((student) => (
              <FajrStudentRow
                key={student.id}
                student={student}
                busy={
                  toggle.isPending && toggle.variables?.studentId === student.id
                }
                onToggle={() =>
                  toggle.mutate({
                    studentId: student.id,
                    date,
                    prayed: !student.prayed,
                  })
                }
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function FajrStudentRow({
  student,
  busy,
  onToggle,
}: {
  student: FajrAttendanceStudent;
  busy: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <li className="panel flex items-center gap-3">
      <Avatar
        name={student.name}
        url={student.avatarUrl}
        className="size-10 shrink-0 rounded-full"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold">{student.name}</p>
        <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
          {student.halaqa}{student.code && ` · ${student.code}`}
        </p>
      </div>
      <button
        type="button"
        onClick={onToggle}
        disabled={busy || !student.canEdit}
        aria-label={t("fajr.attendanceFor", { name: student.name })}
        aria-pressed={student.prayed}
        className={`grid size-11 shrink-0 place-items-center rounded-xl border transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary dark:focus-visible:outline-emerald-300 disabled:opacity-60 ${student.prayed ? "border-primary bg-primary text-white" : "border-slate-200 bg-white text-slate-400 hover:border-amber-300 hover:text-amber-700 dark:border-white/10 dark:bg-slate-900 dark:text-slate-500"}`}
      >
        {student.prayed ? (
          <Check className="size-5" />
        ) : (
          <Sunrise className="size-5" />
        )}
      </button>
    </li>
  );
}
