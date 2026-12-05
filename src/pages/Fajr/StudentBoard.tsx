import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Award,
  BookOpen,
  Check,
  Flame,
  Medal,
  Sparkles,
  Trophy,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { ApiError, fajrApi, type FajrLeaderboardRow } from "../../lib/api";
import { qk } from "../../lib/api/queryKeys";
import { assetUrl } from "../../lib/api/client";
import logo from "../../assets/logo.png";
import Avatar from "../../shared/Avatar";
import { ErrorState, LoadingState } from "../../shared/QueryState";

type BoardTab = "points" | "fajr" | "recitation" | "attendance";
type FajrSort = "prayers" | "streak";
const numberFormat = new Intl.NumberFormat();

export default function StudentBoard() {
  const { t } = useTranslation();
  const { lang = "ar", slug } = useParams();
  const [tab, setTab] = useState<BoardTab>("points");
  const [fajrSort, setFajrSort] = useState<FajrSort>("prayers");
  const leaderboard = useQuery({
    queryKey: [...qk.fajr.leaderboard(), slug],
    queryFn: () => fajrApi.leaderboard(undefined, { slug }),
    enabled: Boolean(slug),
    refetchInterval: 30_000,
  });

  if (!slug) return <PublicUnavailable lang={lang} />;
  if (leaderboard.isPending) return <LoadingState label={t("state.loading")} />;
  if (
    leaderboard.isError &&
    leaderboard.error instanceof ApiError &&
    leaderboard.error.status === 404
  ) {
    return (
      <PublicUnavailable
        lang={lang}
        onRetry={() => void leaderboard.refetch()}
      />
    );
  }
  if (leaderboard.isError) {
    return (
      <ErrorState
        error={leaderboard.error}
        onRetry={() => void leaderboard.refetch()}
      />
    );
  }
  if (leaderboard.data.paused) {
    return <PausedBoard lang={lang} message={leaderboard.data.message} />;
  }

  const source = leaderboard.data.data;
  const mosque = leaderboard.data.mosque;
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
      className="min-h-dvh overflow-x-hidden bg-[#07100f] text-white"
    >
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_50%_-20%,rgba(245,158,11,0.2),transparent_55%),linear-gradient(180deg,#0b1715_0%,#07100f_50%,#101317_100%)]" />
      <div className="relative mx-auto max-w-6xl px-4 pb-14 pt-5 sm:px-7 sm:pt-8">
        <header className="mb-6 flex flex-col items-center justify-center gap-3 border-b border-white/10 pb-6 sm:mb-8 sm:flex-row sm:gap-5">
          <div className="flex size-20 shrink-0 items-center justify-center rounded-2xl bg-white/95 p-2 shadow-lg ring-1 ring-amber-400/40 sm:size-24">
            <img
              src={assetUrl(mosque.logoUrl) ?? logo}
              alt=""
              className="max-h-full max-w-full object-contain"
            />
          </div>
          <div className="min-w-0 text-center sm:text-start">
            <h1 className="wrap-break-word text-2xl font-black sm:text-3xl">
              {mosque.name}
            </h1>
            <p className="mt-1 text-sm font-semibold text-amber-100/75 sm:text-base">
              {t("fajr.publicBoardTitle")}
            </p>
          </div>
        </header>
        <nav
          className="mb-7 grid grid-cols-2 gap-2 sm:mb-9 sm:grid-cols-4"
          aria-label={t("fajr.tabs.points")}
        >
          {(["points", "fajr", "recitation", "attendance"] as const).map(
            (item) => (
              <button
                key={item}
                type="button"
                aria-pressed={tab === item}
                onClick={() => setTab(item)}
                className={`min-h-12 min-w-0 rounded-lg border px-2.5 py-2.5 text-sm font-bold leading-snug transition duration-200 active:scale-[0.98] sm:px-3 sm:text-base ${tab === item ? "border-amber-200/50 bg-amber-300/15 text-amber-100 shadow-[inset_0_-2px_0_rgba(251,191,36,0.65)]" : "border-white/10 bg-white/3 text-white/65 hover:-translate-y-0.5 hover:bg-white/8 hover:text-white"}`}
              >
                {t(`fajr.tabs.${item}`)}
              </button>
            ),
          )}
        </nav>

        {tab === "fajr" && (
          <FajrTodayCard
            prayed={leaderboard.data.meta.fajrTodayCount}
            total={leaderboard.data.meta.totalStudentsCount}
          />
        )}

        {tab === "fajr" && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-xl font-black sm:text-2xl">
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
                  className={`rounded-md px-3 py-2 text-sm font-bold transition sm:text-base ${fajrSort === sort ? "bg-amber-300 text-slate-950" : "text-white/70 hover:text-white"}`}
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
          <p className="py-12 text-center text-base text-white/60">
            {t("fajr.emptyBoard")}
          </p>
        ) : (
          <>
            <section
              className="mb-6 grid grid-cols-3 items-end gap-1.5 overflow-visible pt-10 sm:mb-8 sm:gap-4 sm:pt-12"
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

function PausedBoard({ lang, message }: { lang: string; message: string }) {
  const { t } = useTranslation();
  return (
    <main
      dir={lang === "ar" ? "rtl" : "ltr"}
      className="relative grid min-h-dvh place-items-center overflow-hidden bg-[#07100f] px-5 text-white"
    >
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_20%,rgba(245,158,11,0.2),transparent_55%),linear-gradient(180deg,#0b1715_0%,#07100f_65%,#101317_100%)]" />
      <section
        className="relative w-full max-w-xl py-12 text-center"
        role="status"
      >
        <div className="mx-auto mb-7 grid size-20 place-items-center rounded-full border border-amber-200/30 bg-amber-300/10 text-amber-200 shadow-[0_0_70px_-20px_rgba(251,191,36,0.65)]">
          <Sparkles className="size-9" aria-hidden />
        </div>
        <p className="mb-3 text-sm font-bold tracking-wide text-amber-200/80">
          {t("publicBoard.pausedEyebrow")}
        </p>
        <h1 className="text-3xl font-black text-amber-50 sm:text-4xl">
          {t("publicBoard.pausedTitle")}
        </h1>
        <p className="mx-auto mt-5 max-w-lg whitespace-pre-wrap text-base leading-8 text-white/75 sm:text-lg">
          {message}
        </p>
        <div className="mx-auto mt-8 h-px w-24 bg-linear-to-r from-transparent via-amber-300/70 to-transparent" />
        <p className="mt-5 text-sm font-semibold text-white/45">
          {t("publicBoard.pausedFooter")}
        </p>
      </section>
    </main>
  );
}

function PublicUnavailable({
  lang,
  onRetry,
}: {
  lang: string;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <main
      dir={lang === "ar" ? "rtl" : "ltr"}
      className="grid min-h-dvh place-items-center bg-[#07100f] px-5 text-white"
    >
      <section className="max-w-md text-center" role="alert">
        <h1 className="text-xl font-black">
          {t("publicBoard.unavailableTitle")}
        </h1>
        <p className="mt-2 text-sm leading-6 text-white/65">
          {t("publicBoard.unavailableBody")}
        </p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-5 min-h-11 rounded-lg border border-white/15 px-4 text-sm font-bold hover:bg-white/10"
          >
            {t("publicBoard.retry")}
          </button>
        )}
      </section>
    </main>
  );
}

/**
 * عدّاد «صلى الفجر اليوم» لتبويب رجال الفجر — بنفس تدرّج شريط صفحة
 * الأساتذة (/fajr)، على خلفية اللوحة الداكنة ولمستها الذهبية.
 */
function FajrTodayCard({ prayed, total }: { prayed: number; total: number }) {
  const { t } = useTranslation();
  const percent = total ? Math.min(100, Math.round((prayed / total) * 100)) : 0;

  return (
    <section
      className="mb-6 rounded-2xl border border-amber-200/25 bg-linear-to-br from-amber-300/10 via-white/3 to-emerald-400/5 p-4 shadow-[0_10px_30px_-12px_rgba(251,191,36,0.35)] sm:p-5"
      aria-label={t("fajr.todayCard.label")}
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2 text-base font-black text-amber-50 sm:text-lg">
          <Flame className="size-5 shrink-0 text-amber-300" aria-hidden />
          <span className="min-w-0">
            {t("fajr.todayCard.text", { prayed, total })}
          </span>
        </p>
        <span className="shrink-0 rounded-full bg-amber-300/15 px-3 py-1 text-sm font-black tabular-nums text-amber-200">
          {t("fajr.todayCard.percent", { percent })}
        </span>
      </div>
      <div
        className="h-2.5 overflow-hidden rounded-full bg-white/10"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={prayed}
        aria-label={t("fajr.todayCard.label")}
      >
        <div
          className="h-full rounded-full bg-linear-to-r from-amber-300 via-orange-400 to-emerald-500 transition-[width] duration-500"
          style={{ width: `${percent}%` }}
        />
      </div>
    </section>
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
      className={`relative flex min-w-0 flex-col items-center overflow-visible rounded-t-xl border border-b-0 px-2 pb-3 text-center transition duration-300 hover:-translate-y-1 ${position === 1 ? "min-h-52 border-amber-200/50 bg-linear-to-b from-amber-300/20 to-amber-300/3 pt-7 shadow-[0_0_20px_rgba(234,179,8,0.24)] sm:min-h-60" : "min-h-44 border-white/10 bg-white/3 pt-4 sm:min-h-52"}`}
    >
      {position === 1 && <CrownMark />}
      <span
        className={`mb-2 grid size-7 place-items-center rounded-full text-xs font-black ${position === 1 ? "bg-amber-300 text-amber-950" : "bg-white/10 text-white/70"}`}
      >
        #{position}
      </span>
      <Avatar
        name={student.name}
        url={student.avatarUrl}
        className={`rounded-full ring-2 ${position === 1 ? "size-14 ring-amber-300 sm:size-17" : "size-11 ring-white/15 sm:size-14"}`}
      />
      <h3 className="mt-2 min-h-10 w-full wrap-break-word text-sm font-black leading-snug sm:text-base">
        {student.name}
      </h3>
      <p className="mt-0.5 w-full truncate text-xs text-white/55">
        {student.halaqa}
      </p>
      <div className="flex w-full min-w-0 flex-col items-center">
        <Metric student={student} tab={tab} t={t} stacked />
        {tab === "fajr" && student.totalFajr >= 3 && (
          <RankBadge student={student} t={t} />
        )}
        {tab === "fajr" && student.prayedToday && (
          <span className="mt-1 inline-flex max-w-full items-center gap-1 truncate rounded-full bg-emerald-300/12 px-2 py-0.5 text-[10px] font-black text-emerald-100 sm:text-xs">
            {t("fajr.prayedToday")}
          </span>
        )}
      </div>
    </article>
  );
}

function CrownMark() {
  return (
    <span
      aria-hidden="true"
      className="absolute -top-7 left-1/2 z-10 grid size-9 -translate-x-1/2 place-items-center rounded-full border border-amber-100/80 bg-amber-300 text-amber-950 shadow-[0_0_20px_rgba(251,191,36,0.55)]"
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
    <article className="flex min-h-17 min-w-0 items-center gap-2 overflow-hidden py-2.5 sm:gap-3">
      <span className="w-9 shrink-0 text-center text-sm font-black tabular-nums text-white/55">
        #{student.rank}
      </span>
      <Avatar
        name={student.name}
        url={student.avatarUrl}
        className="size-11 shrink-0 rounded-full"
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="min-w-0 truncate text-base font-bold sm:text-lg">
            {student.name}
          </h3>
          {tab === "fajr" && student.prayedToday && (
            <span className="shrink-0 rounded-full bg-emerald-300/12 px-2 py-0.5 text-[10px] font-black text-emerald-100 sm:text-xs">
              {t("fajr.prayedToday")}
            </span>
          )}
        </div>
        <p className="mt-0.5 truncate text-xs text-white/55 sm:text-sm">
          {student.halaqa}
          {tab === "fajr"
            ? ` · ${t("fajr.streak", { count: student.currentStreak })}`
            : ""}
        </p>
      </div>
      <div className="max-w-[42%] shrink-0 overflow-hidden text-end sm:max-w-[38%]">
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
  stacked = false,
}: {
  student: FajrLeaderboardRow;
  tab: BoardTab;
  t: (key: string, options?: Record<string, unknown>) => string;
  stacked?: boolean;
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
      ? t("fajr.fajrLabel")
      : tab === "points"
        ? t("fajr.pointsValue")
        : tab === "recitation"
          ? t("fajr.assignments", { count: student.assignmentCount })
          : t("fajr.attendanceShort");
  return (
    <p
      className={`mt-1 flex min-w-0 max-w-full items-center gap-1 text-base font-black tabular-nums text-amber-100 sm:text-lg ${stacked ? "flex-col justify-center" : "justify-end"}`}
    >
      <strong className="shrink-0 text-xs sm:text-sm">
        {tab === "attendance" ? `${value}%` : numberFormat.format(value)}
      </strong>
      <span
        className={`inline-flex min-w-0 max-w-full items-center gap-1 truncate text-[10px] font-semibold text-white/65 sm:text-xs ${stacked ? "justify-center text-center" : "shrink-0"}`}
      >
        {tab === "fajr" ? (
          <Flame className="inline size-4 text-orange-300" />
        ) : tab === "recitation" ? (
          <BookOpen className="inline size-4" />
        ) : tab === "points" ? (
          <Trophy className="inline size-4" />
        ) : (
          <Check className="inline size-4" />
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
    <span className="mt-1 inline-flex max-w-full items-center gap-1 truncate rounded-full border border-amber-200/15 bg-amber-200/8 px-2 py-1 text-[10px] font-bold text-amber-50 sm:text-xs">
      <Medal className="size-3.5 shrink-0" />
      {t(`fajr.${key}`)}
    </span>
  );
}
