import { memo, useLayoutEffect, useRef } from "react";
import {
  Award,
  BadgeCheck,
  BookOpen,
  CalendarCheck,
  ChevronLeft,
  CircleCheck,
  Crown,
  Flame,
  Medal,
  ShieldCheck,
  Star,
  Sunrise,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import Avatar from "../../shared/Avatar";
import { formatNumber, type BoardTab, type FajrSort, type Student } from "./boardRanking";

interface ScoreProps {
  student: Student;
  tab: BoardTab;
  sort: FajrSort;
}
type SelectStudent = { onSelect: (id: number) => void };

const scoreMetrics = {
  points: { field: "points", unit: "fajr.pointsValue", label: "points", Icon: Star },
  fajr: { field: "totalFajr", unit: "fajr.fajrLabel", label: "totalFajr", Icon: Sunrise },
  streak: { field: "currentStreak", unit: "common.days", label: "days", Icon: Flame },
  recitation: {
    field: "recitationPages",
    unit: "publicBoard.pages",
    label: "recitation",
    Icon: BookOpen,
  },
  attendance: {
    field: "attendance",
    unit: "fajr.attendanceShort",
    label: "attended",
    Icon: CalendarCheck,
  },
} as const;

function selectedMetric(tab: BoardTab, sort: FajrSort) {
  return tab === "fajr" && sort === "streak" ? "streak" : tab;
}

function Score({ student, tab, sort }: ScoreProps) {
  const { t } = useTranslation();
  const metric = selectedMetric(tab, sort);
  const { field, unit, Icon } = scoreMetrics[metric];
  const count = student[field];
  const label = t(unit, { count });
  return (
    <span className="board-score">
      <Icon size={16} />
      {metric === "streak" ? (
        <strong>{label}</strong>
      ) : (
        <>
          <strong dir="ltr">
            {formatNumber(count)}
            {metric === "attendance" && "%"}
          </strong>
          <span>{label}</span>
        </>
      )}
    </span>
  );
}

const achievements = [
  [40, "rankMedal", Medal],
  [20, "rankHero", Award],
  [7, "rankKnight", ShieldCheck],
  [3, "rankInitiate", Sunrise],
] as const;

function Badge({ student }: { student: Student }) {
  const { t } = useTranslation();
  const badge = achievements.find(([threshold]) => student.totalFajr >= threshold);
  if (!badge) return null;
  const [threshold, style, Icon] = badge;
  return (
    <span className={`fajr-badge ${style}`}>
      <Icon size={15} />
      {t("publicBoard.prayerBadge", { count: threshold })}
    </span>
  );
}

function Portrait({ student }: { student: Student }) {
  const { t } = useTranslation();
  return (
    <span className="medal-portrait" data-place={student.rank}>
      {student.rank === 1 && <Crown className="winner-crown" aria-hidden />}
      <span className="medal-ring">
        <Avatar name={student.name} url={student.avatarUrl} className="rank-avatar" />
      </span>
      <b aria-label={t("fajr.rank", { rank: student.rank })}>{student.rank}</b>
    </span>
  );
}

export function Podium({
  students,
  tab,
  sort,
  onSelect,
}: Omit<ScoreProps, "student"> & SelectStudent & { students: Student[] }) {
  const { t } = useTranslation();
  return (
    <section className="honor-podium" data-count={students.length} aria-label={t("fajr.topThree")}>
      {students.map((student) => (
        <button
          className="podium-place"
          data-place={student.rank}
          key={student.id}
          onClick={() => onSelect(student.id)}
          aria-haspopup="dialog"
        >
          <span className="podium-plate" />
          <Portrait student={student} />
          <strong className="podium-name" dir="auto">
            {student.name}
          </strong>
          <span className="podium-group" dir="auto">
            {student.halaqa}
          </span>
          <Score student={student} tab={tab} sort={sort} />
          {tab === "fajr" && student.prayedToday && (
            <CircleCheck className="podium-today" size={17} aria-label={t("publicBoard.today")} />
          )}
        </button>
      ))}
    </section>
  );
}

export const StudentRow = memo(function StudentRow({
  student,
  tab,
  sort,
  onSelect,
  index,
}: ScoreProps & SelectStudent & { index: number }) {
  const { t } = useTranslation();
  return (
    <button
      className="rank-row"
      onClick={() => onSelect(student.id)}
      aria-haspopup="dialog"
      style={index < 8 ? { animationDelay: `${index * 25}ms` } : undefined}
    >
      <span className="rank-index" aria-label={t("fajr.rank", { rank: student.rank })}>
        {student.rank}
      </span>
      <span className="row-portrait" data-color={student.id % 4}>
        <Avatar name={student.name} url={student.avatarUrl} className="rank-avatar" />
        {student.prayedToday && <CircleCheck size={16} aria-label={t("publicBoard.today")} />}
      </span>
      <span className="row-person">
        <strong dir="auto">{student.name}</strong>
        <span dir="auto">{student.halaqa}</span>
      </span>
      <Badge student={student} />
      {tab === "fajr" && (
        <span className="row-detail">
          {sort === "streak"
            ? `${formatNumber(student.totalFajr)} ${t("fajr.fajrLabel", { count: student.totalFajr })}`
            : t("common.days", { count: student.currentStreak })}
        </span>
      )}
      {tab === "recitation" && (
        <span className="row-detail">{t("fajr.awqafExams", { count: student.awqaf_count })}</span>
      )}
      <Score student={student} tab={tab} sort={sort} />
      <ChevronLeft size={17} className="board-arrow" />
    </button>
  );
});

export function StudentDetails({
  student,
  tab,
  sort,
  onDismiss,
}: ScoreProps & { onDismiss: () => void }) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  const activeStat = selectedMetric(tab, sort);
  const category = tab === "fajr" ? t(`publicBoard.${sort}`) : t(`leaderboard.tabs.${tab}`);
  return (
    <dialog
      ref={dialog}
      className="student-details"
      aria-labelledby="student-name"
      onCancel={onDismiss}
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
    >
      <div className="details-body">
        <button aria-label={t("publicBoard.close")} className="board-icon" onClick={onDismiss}>
          <X size={20} />
        </button>
        <Portrait student={student} />
        <h2 id="student-name" dir="auto">
          {student.name}
        </h2>
        <p className="detail-group" dir="auto">
          {student.halaqa}
        </p>
        <p className="detail-rank">
          {t("fajr.rank", { rank: student.rank })} · {category}
        </p>
        <dl>
          {Object.entries(scoreMetrics).map(([metric, { field, label, Icon }]) => (
            <div key={metric} className={metric === activeStat ? "active-stat" : undefined}>
              <dt>
                <Icon size={16} /> {t(`publicBoard.${label}`)}
              </dt>
              <dd dir="ltr">
                {formatNumber(student[field])}
                {metric === "attendance" && "%"}
              </dd>
            </div>
          ))}
          <div>
            <dt>
              <BadgeCheck size={16} /> {t("publicBoard.awqaf")}
            </dt>
            <dd dir="ltr">{formatNumber(student.awqaf_count)}</dd>
          </div>
        </dl>
        <div className="detail-badges">
          <Badge student={student} />
          {student.prayedToday && (
            <span className="fajr-badge rankInitiate">
              <CircleCheck size={15} /> {t("publicBoard.today")}
            </span>
          )}
        </div>
      </div>
    </dialog>
  );
}
