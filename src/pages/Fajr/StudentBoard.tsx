import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Award,
  BookOpen,
  Check,
  Flame,
  Medal,
  Sunrise,
  Trophy,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { fajrApi, type FajrLeaderboardRow } from "../../lib/api";
import { qk } from "../../lib/api/queryKeys";
import Avatar from "../../shared/Avatar";
import { ErrorState, LoadingState } from "../../shared/QueryState";

type BoardTab = "fajr" | "points" | "recitation" | "attendance";
type FajrSort = "prayers" | "streak";
const numberFormat = new Intl.NumberFormat();

export default function StudentBoard() {
  const { t } = useTranslation();
  const { lang = "ar" } = useParams();
  const [tab, setTab] = useState<BoardTab>("fajr");
  const [fajrSort, setFajrSort] = useState<FajrSort>("prayers");
  const leaderboard = useQuery({
    queryKey: qk.fajr.leaderboard(),
    queryFn: () => fajrApi.leaderboard(),
    refetchInterval: 30_000,
  });

  if (leaderboard.isPending) return <LoadingState label={t("state.loading")} />;
  if (leaderboard.isError) {
    return (
      <ErrorState
        error={leaderboard.error}
        onRetry={() => void leaderboard.refetch()}
      />
    );
  }

  const source = leaderboard.data.data;
  const students = [...source]
    .sort((first, second) => {
      if (tab === "fajr") {
        return fajrSort === "prayers"
          ? second.totalFajr - first.totalFajr ||
              second.currentStreak - first.currentStreak
          : second.currentStreak - first.currentStreak ||
              second.totalFajr - first.totalFajr;
      }
      if (tab === "points") return second.points - first.points;
      if (tab === "recitation")
        return (
          second.recitationPages - first.recitationPages ||
          second.assignmentCount - first.assignmentCount
        );
      return (
        second.attendance - first.attendance ||
        second.attendedDays - first.attendedDays
      );
    })
    .map((student, index) => ({ ...student, rank: index + 1 }));
  return (
    <main
      dir={lang === "ar" ? "rtl" : "ltr"}
      className="min-h-dvh overflow-hidden bg-[#07100f] text-white"
    >
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_50%_-20%,rgba(245,158,11,0.2),transparent_55%),linear-gradient(180deg,#0b1715_0%,#07100f_50%,#101317_100%)]" />
      <div className="relative mx-auto max-w-6xl px-4 pb-14 pt-6 sm:px-7 sm:pt-9">
        <header className="mb-6 flex items-end justify-between gap-4 border-b border-amber-100/10 pb-5 sm:mb-8 sm:pb-7">
          <div>
            <p className="flex items-center gap-2 text-xs font-bold text-amber-300 sm:text-sm">
              <Sunrise className="size-4" /> {t("fajr.managerEyebrow")}
            </p>
            <h1 className="mt-2 text-3xl font-black tracking-normal sm:text-4xl">
              {t("fajr.boardTitle")}
            </h1>
            <p className="mt-1 text-sm text-white/55">
              {t("fajr.boardSubtitle")}
            </p>
          </div>
          <div className="hidden items-center gap-2 text-xs font-semibold text-white/55 sm:flex">
            <Users className="size-4 text-emerald-300" />
            {numberFormat.format(students.length)}
          </div>
        </header>

        <nav
          className="mb-7 grid grid-cols-2 gap-2 sm:mb-9 sm:grid-cols-4"
          aria-label={t("fajr.boardTitle")}
        >
          {(["fajr", "points", "recitation", "attendance"] as const).map(
            (item) => (
              <button
                key={item}
                type="button"
                aria-pressed={tab === item}
                onClick={() => setTab(item)}
                className={`min-h-11 rounded-lg border px-3 py-2 text-xs font-bold transition sm:text-sm ${tab === item ? "border-amber-200/50 bg-amber-300/15 text-amber-100 shadow-[inset_0_-2px_0_rgba(251,191,36,0.65)]" : "border-white/10 bg-white/3 text-white/55 hover:bg-white/8 hover:text-white"}`}
              >
                {t(`fajr.tabs.${item}`)}
              </button>
            ),
          )}
        </nav>

        {tab === "fajr" && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg font-black sm:text-xl">
              <Trophy className="size-5 text-amber-300" />
              {t("fajr.topThree")}
            </h2>
            <div className="inline-flex rounded-lg border border-white/10 bg-black/20 p-1">
              {(["prayers", "streak"] as const).map((sort) => (
                <button
                  key={sort}
                  type="button"
                  aria-pressed={fajrSort === sort}
                  onClick={() => setFajrSort(sort)}
                  className={`rounded-md px-3 py-2 text-[11px] font-bold transition sm:text-xs ${fajrSort === sort ? "bg-amber-300 text-slate-950" : "text-white/60 hover:text-white"}`}
                >
                  {t(
                    sort === "prayers"
                      ? "fajr.sortByPrayers"
                      : "fajr.sortByStreak",
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        {students.length === 0 ? (
          <p className="py-12 text-center text-sm text-white/50">
            {t("fajr.emptyBoard")}
          </p>
        ) : (
          <>
            <section
              className="mb-6 grid grid-cols-3 items-end gap-2 sm:mb-8 sm:gap-4"
              aria-label={t("fajr.topThree")}
            >
              {[students[1], students[0], students[2]]
                .filter(
                  (student): student is FajrLeaderboardRow =>
                    student !== undefined,
                )
                .map((student) => (
                  <PodiumStudent
                    key={student.id}
                    student={student}
                    position={student.rank}
                    tab={tab}
                    t={t}
                  />
                ))}
            </section>

            <section
              className="divide-y divide-white/8 border-y border-white/10"
              aria-label={t(`fajr.tabs.${tab}`)}
            >
              {students.slice(3).map((student) => (
                <LeaderboardStudent
                  key={student.id}
                  student={student}
                  tab={tab}
                  t={t}
                />
              ))}
            </section>
          </>
        )}
      </div>
    </main>
  );
}

function PodiumStudent({
  student,
  position,
  tab,
  t,
}: {
  student: FajrLeaderboardRow;
  position: number;
  tab: BoardTab;
  t: (key: string, options?: Record<string, unknown>) => string;
}) {
  return (
    <article
      className={`relative flex min-w-0 flex-col items-center rounded-t-xl border border-b-0 px-2 pb-3 pt-4 text-center ${position === 1 ? "min-h-52 border-amber-200/40 bg-linear-to-b from-amber-300/15 to-amber-300/2 sm:min-h-60" : "min-h-44 border-white/10 bg-white/3 sm:min-h-52"}`}
    >
      {position === 1 && <CrownMark />}
      <span
        className={`mb-2 grid size-6 place-items-center rounded-full text-[10px] font-black ${position === 1 ? "bg-amber-300 text-amber-950" : "bg-white/10 text-white/60"}`}
      >
        #{position}
      </span>
      <Avatar
        name={student.name}
        url={student.avatarUrl}
        className={`rounded-full ring-2 ${position === 1 ? "size-14 ring-amber-300 sm:size-17" : "size-11 ring-white/15 sm:size-14"}`}
      />
      <h3 className="mt-2 w-full truncate text-xs font-black sm:text-sm">
        {student.name}
      </h3>
      <p className="mt-0.5 w-full truncate text-[10px] text-white/45">
        {student.halaqa}
      </p>
      <Metric student={student} tab={tab} t={t} />
      {tab === "fajr" && student.totalFajr >= 3 && (
        <RankBadge student={student} t={t} />
      )}
      {tab === "fajr" && student.prayedToday && (
        <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-300/12 px-2 py-0.5 text-[9px] font-black text-emerald-200">
          {t("fajr.prayedToday")}
        </span>
      )}
    </article>
  );
}

function CrownMark() {
  return (
    <span
      aria-hidden="true"
      className="absolute -top-3 grid size-7 place-items-center rounded-full bg-amber-300 text-amber-950 shadow-[0_0_16px_rgba(251,191,36,0.4)]"
    >
      <Award className="size-4" />
    </span>
  );
}

function LeaderboardStudent({
  student,
  tab,
  t,
}: {
  student: FajrLeaderboardRow;
  tab: BoardTab;
  t: (key: string, options?: Record<string, unknown>) => string;
}) {
  return (
    <article className="flex min-h-17 items-center gap-3 py-2.5">
      <span className="w-8 shrink-0 text-center text-xs font-black tabular-nums text-white/40">
        #{student.rank}
      </span>
      <Avatar
        name={student.name}
        url={student.avatarUrl}
        className="size-10 shrink-0 rounded-full"
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate text-sm font-bold">{student.name}</h3>
          {tab === "fajr" && student.prayedToday && (
            <span className="shrink-0 rounded-full bg-emerald-300/12 px-2 py-0.5 text-[9px] font-black text-emerald-200">
              {t("fajr.prayedToday")}
            </span>
          )}
        </div>
        <p className="mt-0.5 truncate text-[10px] text-white/40">
          {student.halaqa}
          {tab === "fajr"
            ? ` · ${t("fajr.streak", { count: student.currentStreak })}`
            : ""}
        </p>
      </div>
      <div className="shrink-0 text-end">
        <Metric student={student} tab={tab} t={t} />
        {tab === "fajr" && student.rankTitle && (
          <RankBadge student={student} t={t} />
        )}
      </div>
    </article>
  );
}

function Metric({
  student,
  tab,
  t,
}: {
  student: FajrLeaderboardRow;
  tab: BoardTab;
  t: (key: string, options?: Record<string, unknown>) => string;
}) {
  const value =
    tab === "fajr"
      ? student.totalFajr
      : tab === "points"
        ? student.points
        : tab === "recitation"
          ? student.recitationPages
          : student.attendance;
  const detail =
    tab === "fajr"
      ? t("fajr.fajrCount", { count: student.totalFajr })
      : tab === "points"
        ? t("fajr.pointsValue")
        : tab === "recitation"
          ? t("fajr.assignments", { count: student.assignmentCount })
          : t("fajr.attendanceRate", { rate: student.attendance });
  return (
    <p className="mt-1 flex items-center justify-end gap-1 text-sm font-black tabular-nums text-amber-200">
      <strong>
        {tab === "attendance" ? `${value}%` : numberFormat.format(value)}
      </strong>
      <span className="text-[9px] font-semibold text-white/45">
        {tab === "fajr" ? (
          <Flame className="inline size-3 text-orange-300" />
        ) : tab === "recitation" ? (
          <BookOpen className="inline size-3" />
        ) : tab === "points" ? (
          <Trophy className="inline size-3" />
        ) : (
          <Check className="inline size-3" />
        )}
        {tab !== "fajr" && ` ${detail}`}
      </span>
    </p>
  );
}

function RankBadge({
  student,
  t,
}: {
  student: FajrLeaderboardRow;
  t: (key: string) => string;
}) {
  const key =
    student.totalFajr >= 40
      ? "rankMedal"
      : student.totalFajr >= 20
        ? "rankHero"
        : student.totalFajr >= 7
          ? "rankKnight"
          : student.totalFajr >= 3
            ? "rankInitiate"
            : "noRankTitle";
  return (
    <span className="mt-1 inline-flex max-w-full items-center gap-1 truncate rounded-full border border-amber-200/15 bg-amber-200/8 px-2 py-0.5 text-[9px] font-bold text-amber-100/85">
      <Medal className="size-3 shrink-0" />
      {t(`fajr.${key}`)}
    </span>
  );
}
