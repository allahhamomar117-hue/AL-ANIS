import { useEffect, useState } from "react";
import { BookOpen, ChevronLeft, Flame, Sparkles, Sunrise, Trophy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { todayLocal } from "../../lib/format/date";
import type { FajrLeaderboardData } from "../../lib/api";
import { formatNumber, type Student } from "./boardRanking";

const verses = [
  ["إِنَّ قُرْآنَ الْفَجْرِ كَانَ مَشْهُودًا", "الإسراء", 78],
  ["وَلَقَدْ يَسَّرْنَا الْقُرْآنَ لِلذِّكْرِ فَهَلْ مِنْ مُدَّكِرٍ", "القمر", 17],
  ["وَرَتِّلِ الْقُرْآنَ تَرْتِيلًا", "المزمل", 4],
  ["وَسَبِّحْ بِحَمْدِ رَبِّكَ قَبْلَ طُلُوعِ الشَّمْسِ وَقَبْلَ الْغُرُوبِ", "ق", 39],
  ["وَقُلْ رَبِّ زِدْنِي عِلْمًا", "طه", 114],
  ["فَاقْرَءُوا مَا تَيَسَّرَ مِنَ الْقُرْآنِ", "المزمل", 20],
  ["وَاذْكُرِ اسْمَ رَبِّكَ بُكْرَةً وَأَصِيلًا", "الإنسان", 25],
] as const;

function DailyVerse() {
  const { t } = useTranslation();
  const [day, setDay] = useState(todayLocal);
  useEffect(() => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const timer = window.setTimeout(() => setDay(todayLocal()), midnight.getTime() - Date.now() + 100);
    return () => window.clearTimeout(timer);
  }, [day]);
  // ISO calendar dates are parsed at UTC midnight, independent of DST.
  const [verse, surah, number] = verses[Math.floor(Date.parse(day) / 86_400_000) % verses.length];
  return (
    <figure className="daily-verse" dir="rtl">
      <figcaption>
        <BookOpen size={17} /> {t("publicBoard.verse")}
      </figcaption>
      <blockquote lang="ar">﴿{verse}﴾</blockquote>
      <cite lang="ar">
        سورة {surah} · الآية {number}
      </cite>
    </figure>
  );
}

function Spotlight({ students, onSelect }: { students: Student[]; onSelect: (id: number) => void }) {
  const { t } = useTranslation();
  // Use the original order to keep the winner consistent as tabs change.
  const star = students.reduce<Student | undefined>(
    (best, row) =>
      !best ||
      row.currentStreak > best.currentStreak ||
      (row.currentStreak === best.currentStreak && row.points > best.points)
        ? row
        : best,
    undefined,
  );
  if (!star || (star.currentStreak <= 0 && star.points <= 0)) return null;
  const streak = star.currentStreak > 0;
  return (
    <button className="board-spotlight" onClick={() => onSelect(star.id)} aria-haspopup="dialog">
      <span className="spotlight-icon">{streak ? <Flame size={19} /> : <Trophy size={18} />}</span>
      <span>{t(streak ? "publicBoard.longest" : "publicBoard.highest")}</span>
      <strong dir="auto">{star.name}</strong>
      <b>
        {streak
          ? t("common.days", { count: star.currentStreak })
          : `${formatNumber(star.points)} ${t("fajr.pointsValue")}`}
      </b>
      <Sparkles size={15} className="spotlight-stars" />
    </button>
  );
}

interface Props {
  board: FajrLeaderboardData;
  onSelect: (id: number) => void;
  onFilter: () => void;
}

export default function BoardHighlights({ board, onSelect, onFilter }: Props) {
  const { t } = useTranslation();
  const { fajrTodayCount: prayed, totalStudentsCount: total } = board.meta;
  const percent = total > 0 ? Math.min(100, Math.round((prayed / total) * 100)) : 0;
  return (
    <div className="board-highlights">
      <DailyVerse />
      <section className="today-card">
        <button
          className="today-summary"
          title={prayed ? t("publicBoard.showToday") : undefined}
          onClick={onFilter}
          disabled={!prayed}
          aria-controls="student-list"
          aria-label={`${t("publicBoard.showToday")} · ${prayed} / ${total}`}
        >
          <span className="today-title">
            <Sunrise size={21} />
            {t("publicBoard.today")}
            {prayed > 0 && <ChevronLeft size={16} className="board-arrow" />}
          </span>
          <span className="today-count">
            <strong>{formatNumber(prayed)}</strong>{" "}
            {t("publicBoard.of", { total: formatNumber(total) })}
          </span>
          <b dir="ltr">{percent}%</b>
        </button>
        <div
          className="today-track"
          role="progressbar"
          aria-label={t("fajr.todayCard.label")}
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div style={{ width: `${percent}%` }} />
        </div>
        <Spotlight students={board.data} onSelect={onSelect} />
      </section>
    </div>
  );
}
