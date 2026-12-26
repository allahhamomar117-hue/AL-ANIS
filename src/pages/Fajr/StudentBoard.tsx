import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  CalendarDays,
  CalendarCheck,
  CircleAlert,
  Flame,
  ListOrdered,
  Moon,
  PauseCircle,
  Search,
  Sun,
  Sunrise,
  Trophy,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { ApiError, fajrApi, type FajrLeaderboardData } from "../../lib/api";
import { qk } from "../../lib/api/queryKeys";
import { assetUrl } from "../../lib/api/client";
import { formatDate } from "../../lib/format/date";
import AppLoading from "../../shared/AppLoading";
import BoardHighlights, { FajrProgress } from "./BoardHighlights";
import { Podium, StudentDetails, StudentRow } from "./BoardStudents";
import { rankStudents, searchKey, type BoardTab, type FajrSort } from "./boardRanking";
import "./student-board.css";

const tabs = [
  ["points", Trophy, "leaderboard.tabs.points"],
  ["fajr", Sunrise, "fajr.tabs.fajr"],
  ["recitation", BookOpen, "leaderboard.tabs.recitation"],
  ["attendance", CalendarCheck, "leaderboard.tabs.attendance"],
] as const;
const pageSize = 50;

// Existing mosques may still return the original database default.
const legacyPauseMessage =
  "جاري تحديث لوحة الأوائل وتدقيق النقاط... ترقّبوا النتائج قريباً بإذن الله \u2728";

export default function StudentBoard() {
  const { t, i18n } = useTranslation();
  const { lang, slug } = useParams();
  const language = lang === "en" ? "en" : "ar";
  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
    if (i18n.language !== language) void i18n.changeLanguage(language);
  }, [language, i18n]);

  const leaderboard = useQuery({
    queryKey: [...qk.fajr.leaderboard(), slug],
    queryFn: () => fajrApi.leaderboard(undefined, { slug }),
    enabled: Boolean(slug),
    refetchInterval: 30_000,
  });

  if (slug && leaderboard.isPending) return <AppLoading />;
  const board = leaderboard.data;
  const unavailable =
    !slug || (leaderboard.error instanceof ApiError && leaderboard.error.status === 404);
  const pauseMessage = board?.paused ? board.message?.trim() : undefined;
  return (
    <main className="honor-board" dir={language === "ar" ? "rtl" : "ltr"}>
      {unavailable || !board || board.paused ? (
        <section className="board-notice" role={board?.paused ? "status" : "alert"}>
          {board?.paused && !unavailable ? (
            <>
              <PauseCircle size={30} />
              <h1>{t("publicBoard.pausedTitle")}</h1>
              {pauseMessage && pauseMessage !== legacyPauseMessage && <p dir="auto">{pauseMessage}</p>}
            </>
          ) : (
            <>
              <CircleAlert size={30} />
              <h1>{t(unavailable ? "publicBoard.unavailableTitle" : "publicBoard.loadError")}</h1>
              {unavailable && <p>{t("publicBoard.unavailableBody")}</p>}
              {slug && (
                <button className="board-action" onClick={() => void leaderboard.refetch()}>
                  {t("publicBoard.retry")}
                </button>
              )}
            </>
          )}
        </section>
      ) : (
        <Ranking key={slug} board={board} stale={leaderboard.isError} />
      )}
    </main>
  );
}

function BoardHeader({ board }: { board: FajrLeaderboardData }) {
  const { t, i18n } = useTranslation();
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const themeLabel = t(dark ? "publicBoard.light" : "publicBoard.dark");
  const toggleTheme = () => {
    document.documentElement.classList.toggle("dark", !dark);
    setDark(!dark);
    try {
      localStorage.setItem("darkMode", String(!dark));
    } catch {
      /* Private browsing */
    }
  };
  return (
    <header className="board-header">
      <img
        src={assetUrl(board.mosque.logoUrl) ?? "/favicon.png"}
        alt=""
        width="56"
        height="56"
        onError={(event) => {
          if (!event.currentTarget.src.endsWith("/favicon.png"))
            event.currentTarget.src = "/favicon.png";
        }}
      />
      <div>
        <h1>{t("fajr.publicBoardTitle")}</h1>
        <p dir="auto">{board.mosque.name}</p>
      </div>
      <time dateTime={board.meta.date}>
        <CalendarDays size={17} /> {formatDate(board.meta.date, i18n.language)}
      </time>
      <button className="board-icon" onClick={toggleTheme} title={themeLabel} aria-label={themeLabel}>
        {dark ? <Sun size={19} /> : <Moon size={19} />}
      </button>
    </header>
  );
}

function Ranking({ board, stale }: { board: FajrLeaderboardData; stale: boolean }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<BoardTab>("points");
  const [sort, setSort] = useState<FajrSort>("prayers");
  const [selection, setSelection] = useState<{ id: number; tab: BoardTab } | null>(null);
  const [query, setQuery] = useState("");
  const [filterToday, setFilterToday] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const list = useRef<HTMLElement>(null);

  const pointsRanking = useMemo(() => rankStudents(board.data, "points", "prayers"), [board.data]);
  const students = useMemo(
    () => (tab === "points" ? pointsRanking : rankStudents(board.data, tab, sort)),
    [board.data, pointsRanking, tab, sort],
  );
  const select = useCallback((id: number) => setSelection({ id, tab }), [tab]);
  const detailRanking = selection?.tab === "points" ? pointsRanking : students;
  const selected = selection && detailRanking.find((student) => student.id === selection.id);
  const isFajr = tab === "fajr";
  const onlyToday = isFajr && filterToday;
  const term = searchKey(query);
  const results =
    term || onlyToday
      ? students.filter(
          (s) =>
            (!onlyToday || s.prayedToday) &&
            (!term || searchKey(`${s.name} ${s.halaqa}`).includes(term)),
        )
      : students.slice(3);
  const showToday = () => {
    setFilterToday(true);
    setQuery("");
    setLimit(pageSize);
    requestAnimationFrame(() =>
      list.current?.scrollIntoView({
        block: "start",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      }),
    );
  };
  const ranking = { tab, sort, onSelect: select };

  return (
    <div className="board-shell">
      <BoardHeader board={board} />
      {stale && (
        <p role="status" className="board-warning">
          {t("publicBoard.refreshError")}
        </p>
      )}
      <BoardHighlights
        leader={pointsRanking[0]}
        onSelect={(id) => setSelection({ id, tab: "points" })}
      />
      <nav className="board-tabs" aria-label={t("publicBoard.category")}>
        {tabs.map(([key, Icon, label]) => (
          <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
            <Icon size={19} /> {t(label)}
          </button>
        ))}
      </nav>
      {isFajr && (
        <>
          <FajrProgress meta={board.meta} onFilter={showToday} />
          <div className="board-sorts">
            {(["prayers", "streak"] as const).map((key) => (
              <button key={key} aria-pressed={sort === key} onClick={() => setSort(key)}>
                {key === "prayers" ? <Sunrise size={16} /> : <Flame size={16} />}
                {t(`publicBoard.${key}`)}
              </button>
            ))}
          </div>
        </>
      )}
      {students.length === 0 ? (
        <p className="board-empty">{t("publicBoard.empty")}</p>
      ) : (
        <>
          <Podium students={students.slice(0, 3)} {...ranking} />
          <section
            id="student-list"
            ref={list}
            aria-labelledby="list-heading"
            hidden={students.length <= 3 && !onlyToday && !term}
          >
            <div className="rank-tools">
              <h2 id="list-heading">
                <ListOrdered size={21} /> {t("publicBoard.ranking")}
                <span>{term || onlyToday ? results.length : students.length}</span>
              </h2>
              <label className="rank-search">
                <Search size={17} />
                <input
                  type="search"
                  value={query}
                  placeholder={t("publicBoard.search")}
                  aria-label={t("publicBoard.search")}
                  onChange={(event) => {
                    setLimit(pageSize);
                    setQuery(event.target.value);
                  }}
                />
              </label>
            </div>
            {onlyToday && (
              <button
                className="board-action today-filter"
                aria-label={t("publicBoard.all")}
                onClick={() => setFilterToday(false)}
              >
                {t("publicBoard.todayList")} <X size={16} />
              </button>
            )}
            {!results.length && (term || onlyToday) && (
              <p className="board-empty">{t("publicBoard.noResults")}</p>
            )}
            {results.slice(0, limit).map((student, index) => (
              <StudentRow key={student.id} student={student} index={index} {...ranking} />
            ))}
            {results.length > limit && (
              <button className="board-action" onClick={() => setLimit(limit + pageSize)}>
                {t("publicBoard.more")}
              </button>
            )}
          </section>
        </>
      )}
      {selected && (
        <StudentDetails
          student={selected}
          tab={selection.tab}
          sort={sort}
          onDismiss={() => setSelection(null)}
        />
      )}
    </div>
  );
}
