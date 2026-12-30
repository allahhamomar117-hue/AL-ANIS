import { useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Area, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { FaBookOpen, FaCalendarCheck, FaCertificate, FaChartLine, FaUsers } from "react-icons/fa";
import { Archive, Sunrise } from "lucide-react";
import { useAuth } from "../../context/authContext";
import { isDemoMode } from "../../demo/demoStore";
import { useStatistics } from "../../lib/api/hooks";
import { DEPARTMENTS, type Department, type RecitationPeriod } from "../../lib/api/types";
import PageHeader from "../../shared/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "../../shared/QueryState";
import { buildSeasons, type ChartPoint } from "./series";
import CloseSeason from "./CloseSeason";

const format = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });
const periods = ["monthly", "yearly"] as const;

export default function StatisticsDashboard() {
  const { t } = useTranslation();
  const { lang } = useParams();
  const { user, isSuperAdmin, isSupervisor, isAllMosques, departments } = useAuth();
  const scoped = isSupervisor || (user?.role === "ADMIN" && user.adminScope === "SECTION");
  const [department, setDepartment] = useState<Department | null>(null);
  const active = scoped
    ? (department && departments.includes(department) ? department : departments[0] ?? null)
    : isSuperAdmin ? department : null;
  const choices = scoped ? departments : [null, ...DEPARTMENTS];
  const [period, setPeriod] = useState<RecitationPeriod>("monthly");
  const [season, setSeason] = useState<string>();
  const stats = useStatistics(active);
  const seasons = stats.data ? buildSeasons(stats.data) : [];
  const monthly = period === "monthly";
  const selected = seasons.find(s => s.seasonLabel === season) ?? seasons.at(-1);
  const rows = monthly ? selected?.monthly ?? [] : seasons.map(s => s.totals);
  const eligible = seasons.filter(s => !s.archived);
  const canClose = isSuperAdmin && !isAllMosques && !active && !isDemoMode()
    && user?.mosque.isActive && stats.data?.mosqueId === user.mosqueId;
  const cards = selected && [
    { icon: FaBookOpen, key: "pages", value: selected.totals.pages, count: selected.totals.readings },
    { icon: FaCalendarCheck, key: "days", value: selected.totals.days, count: selected.totals.sessions },
    { icon: FaCertificate, key: "awqaf", value: selected.totals.passed, count: selected.totals.candidates },
    { icon: FaUsers, key: "students", value: selected.students, count: selected.halaqat },
  ];

  return (
    <div className="app-page" dir={lang === "ar" ? "rtl" : "ltr"}>
      <div className="page-stack">
        <PageHeader title={<><FaChartLine className="accent" />{t("statistics.title")}</>}
          description={t("statistics.subtitle")}>
          <div className="flex flex-wrap items-center gap-2">
            <div className="tab-strip">
              {periods.map(p => (
                <button key={p} className="filter-tab" aria-pressed={period === p} onClick={() => setPeriod(p)}>
                  {t(`statistics.period.${p}`)}
                </button>
              ))}
            </div>
            {monthly && selected && (
              <select aria-label={t("statistics.season")} dir="ltr" value={selected.seasonLabel}
                onChange={e => setSeason(e.target.value)}
                className="form-field min-h-9 cursor-pointer rounded-xl px-2 text-sm font-medium">
                {seasons.slice().reverse().map(s => <option key={s.seasonLabel}>{s.seasonLabel}</option>)}
              </select>
            )}
            {monthly && selected?.archived && (
              <span className="accent inline-flex items-center gap-1 text-xs font-semibold">
                <Archive size={14} />{t("statistics.archived")}
              </span>
            )}
          </div>
        </PageHeader>
        {(isSuperAdmin || scoped) && choices.length > 0 && (
          <div className="tab-strip" role="group" aria-label={t("statistics.filter.label")}>
            {choices.map(d => (
              <button key={d ?? "all"} className="filter-tab" aria-pressed={active === d} onClick={() => setDepartment(d)}>
                {d ? t(`departments.${d}`) : t("statistics.filter.all")}
              </button>
            ))}
          </div>
        )}
        {stats.isPending ? <LoadingState /> : stats.isError ? (
          <ErrorState error={stats.error} onRetry={() => void stats.refetch()} />
        ) : !selected ? <EmptyState message={t("statistics.empty")} /> : (
          <>
            {monthly && (
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {cards?.map(({ icon: Icon, key, value, count }) => (
                  <div className="panel" key={key}>
                    <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-600 dark:text-gray-300">
                      <Icon className="accent shrink-0" />
                      {t(isAllMosques && key === "days" ? "statistics.mosqueDays" : `statistics.cards.${key}`)}
                    </div>
                    <p className="text-2xl font-bold text-gray-800 sm:text-3xl dark:text-white">{format(value)}</p>
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                      {t(`statistics.cards.${key}Hint`, { count })}
                    </p>
                  </div>
                ))}
              </div>
            )}
            <MetricChart metric="pages" rows={rows} period={period} />
            <MetricChart metric="rate" rows={rows} period={period} />
            <MetricChart metric="passed" rows={rows} period={period} />
            <section className="panel">
              <h2 className="accent mb-2 flex items-center gap-2 text-base font-bold">
                <Sunrise size={19} />{t("statistics.fajr")}
              </h2>
              <table className="w-full text-start text-sm tabular-nums text-gray-800 dark:text-gray-100">
                <thead className="text-xs text-gray-500 dark:text-gray-400">
                  <tr>{["season","participations","participants"].map(k => (
                    <th key={k} className="py-2 text-start">{t(`statistics.${k}`)}</th>
                  ))}</tr>
                </thead>
                <tbody>{(monthly ? [selected] : seasons).map(s => (
                  <tr key={s.seasonLabel} className="border-t border-gray-200 dark:border-white/10">
                    <th className="py-2 text-start"><bdi dir="ltr">{s.seasonLabel}</bdi></th>
                    <td>{format(s.fajrTotal)}</td><td>{format(s.fajrParticipants)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </section>
            {canClose && user && (
              <CloseSeason key={user.mosqueId} mosqueId={user.mosqueId} seasons={eligible} />
            )}
          </>
        )}
      </div>
    </div>
  );
}

type Metric = "pages" | "rate" | "passed";

function MetricChart({ metric, period, rows }: { metric: Metric; period: RecitationPeriod; rows: ChartPoint[] }) {
  const { t } = useTranslation();
  const yearly = period === "yearly";
  const attendance = metric === "rate";
  const chart = metric === "pages" ? "recitationChart" : attendance ? "attendanceChart" : "awqafChart";
  const title = t(`statistics.${chart}.title${metric === "pages" ? "." + period : ""}`);
  const empty = metric === "pages" ? "noRecitations" : attendance ? "noAttendance" : "noAwqaf";
  const hasData = rows.some(row => metric === "pages" ? row.readings : attendance ? row.rate !== null : row.candidates);
  const color = `var(--chart-${metric === "pages" ? "recitation" : attendance ? "attendance" : "awqaf"})`;
  const tick = { fill: "var(--chart-axis)", fontSize: 12 };
  const dot = { r: 4, fill: color, stroke: "var(--chart-surface)", strokeWidth: 2 };

  return (
    <section className="panel">
      <h2 className="text-lg font-bold text-gray-800 dark:text-white">{title}</h2>
      <p className="mb-4 text-xs text-gray-500 dark:text-gray-400">{t(`statistics.${chart}.subtitle.${period}`)}</p>
      {!hasData ? <EmptyState message={t(`statistics.${empty}`)} /> : (
        <div dir="ltr" className="h-56 w-full sm:h-72">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={rows} margin={{ top: 8, right: 14, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id={`${metric}Fill`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.24} />
                  <stop offset="100%" stopColor={color} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
              <XAxis dataKey="label" tick={tick} tickLine={false} minTickGap={6}
                tickFormatter={(label: string) => yearly ? label : String(Number(label.slice(-2)))}
                axisLine={{ stroke: "var(--chart-grid)" }} />
              <YAxis tick={tick} tickLine={false} axisLine={false} width={46}
                allowDecimals={metric !== "passed"} domain={attendance ? [0, 100] : [0, "auto"]}
                tickFormatter={(n: number) => format(n) + (attendance ? "%" : "")} />
              <Tooltip cursor={{ fill: "var(--chart-grid)", opacity: 0.45 }}
                content={({ active, payload }) => active && payload?.length
                  ? <ChartDetails row={payload[0].payload} metric={metric} /> : null} />
              {yearly || metric === "passed" ? (
                <Bar dataKey={metric} maxBarSize={yearly ? 48 : 24} radius={[5,5,0,0]} fill={color} />
              ) : attendance ? (
                <Area dataKey="rate" type="monotone" stroke={color} strokeWidth={2} fill="url(#rateFill)" dot={dot} />
              ) : (
                <Line dataKey="pages" type="monotone" stroke={color} strokeWidth={2} dot={dot} />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

function ChartDetails({ row, metric }: { row: ChartPoint; metric: Metric }) {
  const { t, i18n } = useTranslation();
  const lines = metric === "pages" ? [
    ["statistics.recitationChart.pages", format(row.pages)],
    ["statistics.recitationChart.count", format(row.readings)],
  ] : metric === "rate" ? [
    ["statistics.attendanceChart.rate", row.rate === null ? "—" : format(row.rate) + "%"],
    ["statistics.attendanceChart.attended", format(row.attended) + " / " + format(row.attended + row.absent + row.excused)],
    ["statistics.attendanceChart.absent", format(row.absent)],
    ["statistics.attendanceChart.excused", format(row.excused)],
  ] : [
    ["awqafStatuses.passed", format(row.passed)], ["awqafStatuses.nominated", format(row.nominated)],
    ["awqafStatuses.failed", format(row.failed)], ["statistics.awqafChart.total", format(row.candidates)],
  ];
  return (
    <div dir={i18n.dir()} className="surface px-3 py-2 text-xs text-gray-700 shadow-lg dark:text-gray-200">
      <b dir="ltr">{row.label}</b>
      {lines.map(([key, value]) => (
        <p key={key} className="mt-1 flex justify-between gap-4"><span>{t(key)}</span><b dir="ltr">{value}</b></p>
      ))}
    </div>
  );
}
