import { useEffect, useState } from "react";
import { BookOpen, ChevronLeft, Crown, Sunrise } from "lucide-react";
import { useTranslation } from "react-i18next";
import { todayLocal } from "../../lib/format/date";
import type { FajrLeaderboardData } from "../../lib/api";
import Avatar from "../../shared/Avatar";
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
        سورة {surah}، الآية {number}
      </cite>
    </figure>
  );
}

interface Props {
  showFajrProgress: boolean;
  meta: FajrLeaderboardData["meta"];
  leader: Student | undefined;
  onSelect: (id: number) => void;
  onFilter: () => void;
}

function Spotlight({ leader, onSelect }: Pick<Props, "leader" | "onSelect">) {
  const { t } = useTranslation();
  if (!leader) return null;
  return (
    <button className="board-spotlight" onClick={() => onSelect(leader.id)} aria-haspopup="dialog">
      <span className="spotlight-portrait" aria-hidden="true">
        <Avatar key={leader.avatarUrl} name={leader.name} url={leader.avatarUrl} className="rank-avatar" />
      </span>
      <span className="spotlight-student">
        <strong dir="auto">{leader.name}</strong>
        <span dir="auto">{leader.halaqa}</span>
      </span>
      <span className="spotlight-result">
        <span className="spotlight-title">
          <Crown size={15} aria-hidden /> {t("publicBoard.courseLeader")}
        </span>
        <span>
          <b dir="ltr">{formatNumber(leader.points)}</b> {t("fajr.pointsValue", { count: leader.points })}
        </span>
      </span>
    </button>
  );
}

function FajrProgress({ meta, onFilter }: Pick<Props, "meta" | "onFilter">) {
  const { t } = useTranslation();
  const { fajrTodayCount: prayed, totalStudentsCount: total } = meta;
  const percent = total > 0 ? Math.min(100, Math.round((prayed / total) * 100)) : 0;
  return (
    <>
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
    </>
  );
}

export default function BoardHighlights({ showFajrProgress, meta, leader, onSelect, onFilter }: Props) {
  return (
    <div className="board-highlights">
      <DailyVerse />
      {(showFajrProgress || leader) && (
        <section className="today-card">
          {showFajrProgress && <FajrProgress meta={meta} onFilter={onFilter} />}
          <Spotlight leader={leader} onSelect={onSelect} />
        </section>
      )}
    </div>
  );
}
