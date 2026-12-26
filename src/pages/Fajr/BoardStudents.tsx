import { memo, useLayoutEffect, useRef, type CSSProperties } from "react";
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
  ScrollText,
  ShieldCheck,
  Sparkles,
  Star,
  Sunrise,
  Trophy,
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

function Score({ student, tab, sort }: ScoreProps) {
  const { t } = useTranslation();
  const [value, label, Icon] =
    tab === "fajr" && sort === "streak"
      ? ([t("common.days", { count: student.currentStreak }), "", Flame] as const)
      : (
          {
            points: [formatNumber(student.points), "fajr.pointsValue", Star],
            fajr: [formatNumber(student.totalFajr), "fajr.fajrLabel", Sunrise],
            recitation: [formatNumber(student.recitationPages), "publicBoard.pages", BookOpen],
            attendance: [`${student.attendance}%`, "fajr.attendanceShort", CalendarCheck],
          } as const
        )[tab];
  return (
    <span className="board-score">
      <Icon size={16} fill={tab === "points" ? "currentColor" : "none"} />
      <strong dir={label ? "ltr" : undefined}>{value}</strong>
      {label && <span>{t(label)}</span>}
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
  const [, key, Icon] = badge;
  return (
    <span className={`fajr-badge ${key}`}>
      <Icon size={15} />
      {t(`fajr.${key}`)}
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
      style={index < 10 ? { animationDelay: `${index * 45}ms` } : undefined}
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
            ? `${student.totalFajr} ${t("fajr.fajrLabel")}`
            : t("fajr.streak", { count: student.currentStreak })}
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

function Confetti() {
  return (
    <div className="board-confetti" aria-hidden>
      {Array.from({ length: 24 }, (_, i) => (
        <i
          key={i}
          style={
            {
              left: `${(i * 37) % 100}%`,
              animationDelay: `${(i * 73) % 380}ms`,
              "--sway": `${((i * 41) % 110) - 55}px`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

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

  const stats = [
    ["points", formatNumber(student.points), Star],
    ["totalFajr", formatNumber(student.totalFajr), Sunrise],
    ["days", formatNumber(student.currentStreak), Flame],
    ["recitation", formatNumber(student.recitationPages), BookOpen],
    ["attended", `${student.attendance}%`, CalendarCheck],
    ["awqaf", formatNumber(student.awqaf_count), BadgeCheck],
    ["assignments", formatNumber(student.assignmentCount), ScrollText],
  ] as const;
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
        <Confetti />
        <Portrait student={student} />
        <h2 id="student-name" dir="auto">
          {student.name}
        </h2>
        <p className="detail-group" dir="auto">
          {student.halaqa}
        </p>
        <p className="detail-rank">
          <Trophy size={16} /> {t("fajr.rank", { rank: student.rank })} · {category}
        </p>
        <p className="detail-cheer">
          <Sparkles size={17} />
          {t("publicBoard.cheer")}
        </p>
        <dl>
          {stats.map(([label, value, Icon]) => (
            <div key={label}>
              <dt>
                <Icon size={16} /> {t(`publicBoard.${label}`)}
              </dt>
              <dd dir="ltr">{value}</dd>
            </div>
          ))}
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
