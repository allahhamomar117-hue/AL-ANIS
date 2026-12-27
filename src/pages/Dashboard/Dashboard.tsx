import { useState, type ReactNode } from "react";
import { FaUsers, FaBookOpen, FaClipboardCheck, FaStar } from "react-icons/fa";

import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { reportsApi } from "../../lib/api";
import { qk } from "../../lib/api/queryKeys";
import { ErrorState, LoadingState } from "../../shared/QueryState";
import { formatDayAndTime } from "../../lib/format/date";
import { useAuth } from "../../context/authContext";

const ACTIVITIES_STEP = 5;

export default function Dashboard() {
  const { t, i18n } = useTranslation();
  /*
   * المشرف: دوره المتابعة اليومية (تسميع وحضور ونقاط وتقارير الحلقات)،
   * فتُخفى عنه بطاقات الإحصاء العامة. الخادم لا يرسل أرقامها له أصلاً،
   * وتبقى له قائمة آخر النشاطات.
   */
  const { isSupervisor } = useAuth();
  const [visibleCount, setVisibleCount] = useState(ACTIVITIES_STEP);

  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: qk.reports.dashboard(),
    queryFn: () => reportsApi.dashboard(),
    select: (res) => res.data,
  });

  return (
    <div className="app-page page-stack">
      {/* ===== Top Stats — تُحجب عن المشرف ===== */}
      {isPending ? (
        <LoadingState />
      ) : isError ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : isSupervisor ? null : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <StatCard
            title={t("dashboard.stats.halaqas.title")}
            value={`${data.halaqat ?? 0} ${t("dashboard.stats.halaqas.unit")}`}
            note={t("dashboard.stats.halaqas.note")}
            icon={<FaBookOpen size={24} />}
          />
          <StatCard
            title={t("dashboard.stats.attendance.title")}
            value={`${data.attendanceRate ?? 0}%`}
            note={`${data.presentToday ?? 0} ${t("dashboard.stats.attendance.unit")}`}
            icon={<FaClipboardCheck size={24} />}
          />
          <StatCard
            title={t("dashboard.stats.students.title")}
            value={`${data.students ?? 0} ${t("dashboard.stats.students.unit")}`}
            note={t("dashboard.stats.students.note")}
            icon={<FaUsers size={24} />}
          />
          <StatCard
            title={t("dashboard.stats.recitations.title")}
            value={`${data.recitationPagesToday ?? 0} ${t("dashboard.stats.recitations.unit")}`}
            note={t("dashboard.stats.recitations.note")}
            icon={<FaStar size={24} />}
          />
        </div>
      )}

      {/* ===== Recent Activities ===== */}
      <div className="panel">
        <h3 className="text-xl font-bold mb-4 text-gray-800 dark:text-white">
          {t("dashboard.recentActivities.title")}
        </h3>

        <hr className="mb-6 border-gray-200 dark:border-gray-600" />

        {data?.recentActivity.length ? (
          data.recentActivity.slice(0, visibleCount).map((activity, index) => (
            <Activity
              key={`${activity.at}-${index}`}
              icon={activity.kind === "recitation" ? <FaBookOpen /> : <FaClipboardCheck />}
              title={
                activity.kind === "recitation"
                  ? t("dashboard.recentActivities.recitation")
                  : t("dashboard.recentActivities.attendance")
              }
              desc={`${activity.student} — ${activity.detail}`}
              time={formatDayAndTime(activity.at, i18n.language)}
            />
          ))
        ) : (
          <p className="text-center text-sm text-gray-400 dark:text-gray-500 py-4">
            {t("dashboard.recentActivities.empty")}
          </p>
        )}

        {(data?.recentActivity.length ?? 0) > ACTIVITIES_STEP && (
          <div className="flex justify-center mt-4">
            <button
              type="button"
              onClick={() =>
                setVisibleCount((c) =>
                  c >= (data?.recentActivity.length ?? 0) ? ACTIVITIES_STEP : c + ACTIVITIES_STEP
                )
              }
              className="btn-secondary"
            >
              {visibleCount >= (data?.recentActivity.length ?? 0)
                ? t("dashboard.recentActivities.showLess")
                : t("dashboard.recentActivities.showMore")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ===== Stat Card ===== */

function StatCard({
  title,
  value,
  note,
  icon,
}: {
  title: string;
  value: ReactNode;
  note: string;
  icon: ReactNode;
}) {
  return (
    <div
      className="panel flex flex-col-reverse justify-between gap-2 sm:flex-row sm:items-center"
    >
      <div>
        <p className="text-gray-500 dark:text-gray-400 text-sm">{title}</p>
        <h2 className="text-lg font-bold text-gray-800 dark:text-white">{value}</h2>
        <span className="accent text-sm">{note}</span>
      </div>
      <div className="text-2xl accent sm:text-3xl">{icon}</div>
    </div>
  );
}

/* ===== Activity Item ===== */

function Activity({
  icon,
  title,
  desc,
  time,
}: {
  icon: ReactNode;
  title: string;
  desc: string;
  time: string;
}) {
  return (
    <div className="mb-4 flex items-start gap-3 last:mb-0">
      <div
        className="w-10 h-10 flex items-center justify-center shrink-0
                   rounded-full bg-primary-light text-primary-dark dark:bg-emerald-950 dark:text-emerald-300"
      >
        {icon}
      </div>

      <div className="min-w-0 flex-1 wrap-anywhere">
        <div className="flex flex-wrap justify-between gap-2">
          <h4 className="font-semibold text-gray-800 dark:text-white">{title}</h4>
          <span className="whitespace-nowrap text-xs text-gray-600 dark:text-gray-300">
            {time}
          </span>
        </div>
        <p className="text-sm text-gray-600 dark:text-gray-300">{desc}</p>
      </div>
    </div>
  );
}
