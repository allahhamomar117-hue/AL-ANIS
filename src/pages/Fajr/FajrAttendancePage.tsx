import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Check, Search, Sunrise } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  fajrApi,
  halaqatApi,
  type FajrAttendanceStudent,
  type TeacherScope,
} from "../../lib/api";
import { qk } from "../../lib/api/queryKeys";
import { useAuth } from "../../context/authContext";
import TeacherScopeToggle from "../../shared/TeacherScopeToggle";
import Avatar from "../../shared/Avatar";
import { EmptyState, ErrorState, LoadingState } from "../../shared/QueryState";

function localToday(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export default function FajrAttendancePage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [date, setDate] = useState(localToday);
  const [halaqaId, setHalaqaId] = useState("");
  const [search, setSearch] = useState("");
  const { isTeacher, halaqaName, halaqat: ownHalaqat } = useAuth();

  /*
   * الأستاذ: حلقته افتراضياً، أو جميع طلاب الجامع باختياره. يُجلب النطاق
   * كاملاً وتُرشَّح الحلقة محلياً — فقائمة الحلقات تُشتقّ من الطلاب أنفسهم،
   * لأن /halaqat يعيد للأستاذ حلقاته وحدها.
   * المدير والمشرف: كما كان، الترشيح بالحلقة على الخادم.
   */
  const [teacherScope, setTeacherScope] = useState<TeacherScope>("own");
  const serverHalaqaId = !isTeacher && halaqaId ? Number(halaqaId) : undefined;
  const attendanceKey = isTeacher
    ? qk.fajr.attendanceScoped(date, teacherScope)
    : qk.fajr.attendance(date, serverHalaqaId);

  const halaqat = useQuery({
    queryKey: qk.halaqat.all,
    queryFn: () => halaqatApi.list({ active: true }),
    select: (result) => result.data,
    enabled: !isTeacher,
  });
  const attendance = useQuery({
    queryKey: attendanceKey,
    queryFn: () =>
      fajrApi.attendance(
        date,
        serverHalaqaId,
        isTeacher ? teacherScope : undefined,
      ),
  });
  const toggle = useMutation({
    mutationFn: (change: { studentId: number; prayed: boolean }) =>
      fajrApi.toggle(
        change.studentId,
        date,
        change.prayed,
        isTeacher ? teacherScope : undefined,
      ),
    onSuccess: (_result, change) => {
      const key = attendanceKey;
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
    },
  });

  const fetchedStudents = attendance.data?.data ?? [];
  const halaqaOptions = isTeacher
    ? [
        ...new Map(
          fetchedStudents.map((student) => [
            student.halaqaId,
            { id: student.halaqaId, name: student.halaqa },
          ]),
        ).values(),
      ]
    : (halaqat.data ?? []);
  const students =
    isTeacher && halaqaId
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
    <div className="min-h-screen px-4 pb-10 pt-20 font-['Cairo'] text-slate-800 dark:text-slate-100 md:px-8 md:pt-24">
      <div className="mx-auto max-w-5xl">
        <header className="mb-6 flex flex-col gap-5 border-b border-amber-200/70 pb-6 dark:border-amber-100/10 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="flex items-center gap-2 text-sm font-bold text-amber-700 dark:text-amber-300">
              <Sunrise className="size-5" /> {t("fajr.managerEyebrow")}
            </p>
            <h1 className="mt-2 text-3xl font-black">{t("fajr.title")}</h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {t("fajr.managerSubtitle")}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:flex">
            <label className="relative flex h-11 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 dark:border-white/10 dark:bg-slate-900">
              <CalendarDays className="size-4 shrink-0 text-amber-600 dark:text-amber-300" />
              <span className="sr-only">{t("fajr.date")}</span>
              <input
                aria-label={t("fajr.date")}
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                className="min-w-0 bg-transparent text-sm outline-none"
              />
            </label>
            <select
              aria-label={t("fajr.filterHalaqa")}
              value={halaqaId}
              onChange={(event) => setHalaqaId(event.target.value)}
              className="h-11 min-w-36 rounded-lg border border-slate-200 bg-white px-3 text-sm dark:border-white/10 dark:bg-slate-900"
            >
              <option value="">{t("fajr.allHalaqat")}</option>
              {halaqaOptions.map((halaqa) => (
                <option key={halaqa.id} value={halaqa.id}>
                  {halaqa.name}
                </option>
              ))}
            </select>
          </div>
        </header>

        {isTeacher && (
          <div className="mb-5">
            <TeacherScopeToggle
              value={teacherScope}
              onChange={(scope) => {
                setTeacherScope(scope);
                setHalaqaId("");
              }}
              halaqaName={ownHalaqat.length <= 1 ? halaqaName : null}
            />
          </div>
        )}

        <section
          className="mb-5 border-b border-slate-200 pb-5 dark:border-white/10"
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
              className="h-full rounded-full bg-linear-to-r from-amber-300 via-orange-400 to-emerald-500 transition-[width] duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        </section>

        <div className="mb-4 flex h-11 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 dark:border-white/10 dark:bg-slate-900">
          <Search className="size-4 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("fajr.search")}
            aria-label={t("fajr.search")}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400"
          />
        </div>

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
          <ul className="divide-y divide-slate-200 dark:divide-white/10">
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
  return (
    <li className="flex min-h-17 items-center gap-3 py-2.5">
      <Avatar
        name={student.name}
        url={student.avatarUrl}
        className="size-10 shrink-0 rounded-full"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold">{student.name}</p>
        <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
          {student.halaqa} · {student.code}
        </p>
      </div>
      <button
        type="button"
        onClick={onToggle}
        disabled={busy}
        aria-pressed={student.prayed}
        className={`grid size-11 shrink-0 place-items-center rounded-lg border transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:opacity-60 ${student.prayed ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-300/25 dark:bg-emerald-300/10 dark:text-emerald-200" : "border-slate-200 bg-white text-slate-400 hover:border-amber-300 hover:text-amber-700 dark:border-white/10 dark:bg-slate-900 dark:text-slate-500"}`}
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
