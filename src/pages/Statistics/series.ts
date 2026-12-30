import type { StatsMonth, StatisticsDashboard } from "../../lib/api/types";

export function attendanceRate({ attended, absent, excused }: Pick<StatsMonth, "attended" | "absent" | "excused">) {
  const total = attended + absent + excused;
  return total ? Math.round(10000 * attended / total) / 100 : null;
}

function sumPeriods(rows: StatsMonth[], label: string) {
  const sum = (key: keyof StatsMonth) => rows.reduce((n, row) => n + row[key], 0);
  const attendance = { attended: sum("attended"), absent: sum("absent"), excused: sum("excused") };
  return {
    label, ...attendance, rate: attendanceRate(attendance),
    pages: Math.round(sum("pages") * 100) / 100, readings: sum("readings"),
    days: sum("days"), sessions: sum("sessions"), passed: sum("passed"),
    nominated: sum("nominated"), failed: sum("failed"),
    candidates: sum("passed") + sum("failed") + sum("nominated"),
  };
}

export type ChartPoint = ReturnType<typeof sumPeriods>;

export function buildSeasons(data: StatisticsDashboard) {
  const labels = [...new Set(data.seasons.map(s => s.seasonLabel))].sort();
  return labels.map(seasonLabel => {
    const group = data.seasons.filter(s => s.seasonLabel === seasonLabel);
    const months = group.flatMap(s => s.monthly);
    // Mosques can start and close on different dates. Keep each calendar month distinct.
    const periods = new Map<string, StatsMonth[]>();
    for (const row of months) {
      const key = row.year + "/" + String(row.month).padStart(2, "0");
      const rows = periods.get(key) ?? [];
      rows.push(row);
      periods.set(key, rows);
    }
    return {
      seasonLabel,
      startedAt: group.map(s => s.startedAt).sort()[0],
      archived: group.every(s => s.archived),
      students: group.reduce((n,s) => n + s.students, 0),
      halaqat: group.reduce((n,s) => n + s.halaqat, 0),
      fajrTotal: group.reduce((n,s) => n + s.fajrTotal, 0),
      fajrParticipants: group.reduce((n,s) => n + s.fajrParticipants, 0),
      totals: sumPeriods(months, seasonLabel),
      monthly: [...periods.keys()].sort().map(key => sumPeriods(periods.get(key)!, key)),
    };
  });
}
