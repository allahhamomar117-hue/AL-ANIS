import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useLocation, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import logo from "../assets/logo.png";

import type { IconType } from "react-icons";
import {
  FaCertificate,
  FaChartLine,
  FaUsers,
  FaBookOpen,
  FaChartBar,
  FaClipboardCheck,
  FaClipboardList,
  FaUserCircle,
  FaStar,
  FaFileAlt,
  FaSignOutAlt,
  FaFlag,
  FaSun,
  FaTv,
  FaLink,
  FaBuilding,
  FaCog,
} from "react-icons/fa";

import ConfirmDialog from "./ConfirmDialog";
import QuickPointsModal from "./QuickPointsModal";
import DailyReportModal from "./DailyReportModal";
import { useAuth } from "../context/authContext";
import { halaqatApi } from "../lib/api";
import { useIntensiveHalaqat } from "../lib/api/useIntensiveHalaqat";
import { isDemoMode } from "../demo/demoStore";
import { useToast } from "./toast/toastContext";

/**
 * تبويبات خارج دور المشرف التشغيلي: سجلّات الطلاب، ولوحة الصدارة
 * والإحصاءات العامة، والمقرَّرات — إدارتها للمدير وأستاذ المكثفة وحدهما.
 * تُحذف من شريطه كلياً — لا تعطيل ولا تظليل.
 */
const SUPERVISOR_HIDDEN = new Set(["students", "reports", "assignments"]);

/**
 * شريط حساب شاشة العرض: الشعار وزرّ الخروج فقط.
 *
 * مكوّن مستقلّ لا فرعٌ داخل شريط الكادر: ذاك يستدعي useIntensiveHalaqat
 * (أي GET /api/halaqat) عند كل تحميل، والخادم يردّه بـ403 لحساب العرض.
 * ولا نقاط سريعة ولا تقرير يوم ولا إعدادات — الشاشة أمام الطلاب.
 */
function ViewerNavbar() {
  const navigate = useNavigate();
  const { lang = "ar" } = useParams();
  const { t } = useTranslation();
  const { user: me, logout } = useAuth();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const demoMode = isDemoMode();

  return (
    <>
      <div
        className={`fixed ${demoMode ? "top-12" : "top-0"} left-0 z-50 flex h-16 w-full items-center gap-3 border-b border-gray-200
          bg-white/95 px-3 shadow-sm backdrop-blur-md dark:border-gray-700 dark:bg-dark md:px-8 ${
            lang === "ar" ? "rtl" : "ltr"
          }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <img
            src={me?.mosque.logoUrl || logo}
            alt={me?.mosque.name ?? "logo"}
            className="h-11 w-auto shrink-0 object-contain md:h-14"
          />
          <span className="hidden max-w-36 truncate text-sm font-bold text-gray-700 dark:text-gray-200 lg:block">
            {me?.mosque.name}
          </span>
        </div>
        <div className="flex-1" />
        {me && (
          <span className="hidden text-sm font-semibold text-gray-700 dark:text-gray-200 sm:inline">
            {me.name}
            <span className="ms-1 rounded-full bg-gray-100 px-2 py-0.5 text-[10px] text-gray-500 dark:bg-gray-800 dark:text-gray-400">
              {t(`roles.${me.role}`)}
            </span>
          </span>
        )}
        <button
          onClick={() => setConfirmLogout(true)}
          title={t("settingsPage.account.logout")}
          aria-label={t("settingsPage.account.logout")}
          className="flex h-11 shrink-0 items-center justify-center rounded-xl px-3 text-gray-500 transition
            hover:bg-red-50 hover:text-red-600 dark:text-gray-400 dark:hover:bg-red-900/20"
        >
          <FaSignOutAlt className="text-lg" />
        </button>
      </div>

      {confirmLogout && (
        <ConfirmDialog
          title={t("settingsPage.account.logoutConfirmTitle")}
          message={t("settingsPage.account.logoutConfirmMessage")}
          confirmLabel={t("settingsPage.account.logout")}
          tone="danger"
          onConfirm={() => {
            setConfirmLogout(false);
            logout();
            navigate("/login", { replace: true });
          }}
          onCancel={() => setConfirmLogout(false)}
        />
      )}
    </>
  );
}

function Navbar() {
  const { isViewer } = useAuth();
  return isViewer ? <ViewerNavbar /> : <StaffNavbar />;
}

function StaffNavbar() {
  const navigate = useNavigate();
  const location = useLocation();
  const { lang } = useParams();
  const { t } = useTranslation();
  const { notify } = useToast();

  const isArabic = lang === "ar";
  const demoMode = isDemoMode();
  const {
    user: me,
    isSupervisor,
    canManageUsers,
    isSuperAdmin,
    isTeacher,
  } = useAuth();
  const teacherHalaqat = useQuery({
    queryKey: ["navbar", "tribe-award-halaqat"],
    queryFn: () => halaqatApi.list({ mine: true }),
    enabled: isTeacher,
  });
  const canTeacherAward =
    isTeacher &&
    (teacherHalaqat.data?.data ?? []).some(
      (halaqa) =>
        halaqa.stage === "middle_high" || halaqa.stage === "intensive",
    );

  /*
   * المقرَّرات ميزة قسم المكثفة، فالتبويب يظهر لمن بين حلقاته حلقةٌ منه.
   * السؤال على الحلقات لا على قسم الحساب: المدرّس قد يجمع بين قسمين
   * (راجع useIntensiveHalaqat).
   */
  const { hasAny: hasIntensive } = useIntensiveHalaqat();

  const [quickPoints, setQuickPoints] = useState(false);
  const [dailyReport, setDailyReport] = useState(false);
  const mosqueSlug = me?.mosque.slug ?? "al-anis";
  const copyStudentPortal = async () => {
    const url = `${window.location.origin}/${lang ?? "ar"}/m/${mosqueSlug}/students`;
    try {
      await navigator.clipboard.writeText(url);
      notify(t("navbar.portalCopied"));
    } catch {
      notify(t("navbar.portalCopyFailed"), "error");
    }
  };

  /* ===== Navigation Items ===== */
  /*
   * صفحة الطلاب للمدير (بكامل الصلاحيات) وللمدرّس (اطّلاع على حلقته).
   * المشرف دوره تشغيلي يومي — تسميع وحضور ونقاط وتقارير — فيُحذف التبويب
   * من شريطه كلياً (لا تعطيل ولا تظليل) تبسيطاً للواجهة، والمسار محميّ
   * بـ RequireStudentManager فلا ينفع الدخول عبر الرابط.
   */
  const navItems: {
    key: string;
    title: string;
    icon: IconType;
    path: string;
    /** تبويب إداري بحت: يظهر للمدير وحده (لا المشرف ولا المدرّس). */
    adminOnly?: boolean;
    /**
     * أضيق من adminOnly: للمدير العام وحده، فيُحجب عن مديري الأقسام أيضاً.
     * علمٌ مستقلّ لا قيمة ثانية في adminOnly كي يبقى شرطُ كلٍّ منهما مقروءاً
     * في سطر التبويب نفسه.
     */
    superAdminOnly?: boolean;
    /**
     * تبويب ميزةٍ لا تبويب دور: يظهر لمن يملك حلقة مكثفة، أيّاً كان دوره.
     * منفصل عن الأعلام الثلاثة أعلاه لأنه يسأل عن الحلقات لا عن الحساب.
     */
    intensiveOnly?: boolean;
    /** رابط إدارة القبائل: المدير العام أو مدرس الإعدادي/الثانوي/المكثفة. */
    tribeAwardOnly?: boolean;
    /** للمدير والسوبر أدمن والأستاذ (رجال الفجر والإحصاءات). */
    managerOrTeacher?: boolean;
  }[] = [
    {
      key: "fajr",
      title: t("fajr.navTitle"),
      icon: FaSun,
      path: "fajr",
      managerOrTeacher: true,
    },
    {
      key: "attendance",
      title: t("dashboard.attendance.title"),
      icon: FaClipboardCheck,
      path: "attendance-groups",
    },
    {
      key: "recitation",
      title: t("dashboard.recitation.title"),
      icon: FaBookOpen,
      path: "recitation-groups",
    },
    {
      key: "assignments",
      title: t("assignmentsPage.navTitle"),
      icon: FaClipboardList,
      path: "assignments-groups",
      intensiveOnly: true,
    },
    {
      key: "awqaf",
      title: t("awqaf.navTitle"),
      icon: FaCertificate,
      path: "awqaf",
      adminOnly: true,
    },
    {
      key: "students",
      title: t("dashboard.students.title"),
      icon: FaUsers,
      path: "all-student",
    },
    {
      key: "reports",
      title: t("dashboard.reports.title"),
      icon: FaChartBar,
      path: "reports",
    },
    {
      key: "statistics",
      title: t("statistics.navTitle"),
      icon: FaChartLine,
      path: "statistics",
      managerOrTeacher: true,
    },
    {
      key: "mosque-settings",
      title: t("mosqueSettings.navTitle"),
      icon: FaCog,
      path: "mosque-settings",
      adminOnly: true,
    },
    {
      key: "mosques",
      title: t("mosquesPage.navTitle"),
      icon: FaBuilding,
      path: "mosques",
      superAdminOnly: true,
    },
    {
      key: "tribes-admin",
      title: t("navbar.tribesAdmin"),
      icon: FaFlag,
      path: "admin/tribes",
      tribeAwardOnly: true,
    },
  ].filter(
    (item) =>
      !(isSupervisor && SUPERVISOR_HIDDEN.has(item.key)) &&
      !(item.adminOnly && !canManageUsers) &&
      !(item.superAdminOnly && !isSuperAdmin) &&
      !(
        item.tribeAwardOnly &&
        !((isSuperAdmin && canManageUsers) || canTeacherAward)
      ) &&
      !(item.intensiveOnly && !hasIntensive) &&
      !(demoMode && item.key === "tribes-admin") &&
      !(item.managerOrTeacher && !canManageUsers && !isTeacher),
  );

  const isActive = (path: string) => {
    const current = location.pathname.replace(/^\/[^/]+/, "").replace(/^\//, "");
    return current === path || current.startsWith(`${path}/`);
  };

  /*
   * «شهادات الأوقاف» تُعرض قبل الخانة الأخيرة مباشرةً في كل شريط.
   * يُحسب موضعها بعد الفلترة لا في المصفوفة الأصلية: الخانة الأخيرة تتبدّل
   * بحسب الدور (إدارة القبائل، الجوامع، إعدادات الجامع…).
   */
  const placeAwqafBeforeLast = <T extends { key: string }>(items: T[]): T[] => {
    const awqaf = items.find((item) => item.key === "awqaf");
    if (!awqaf) return items;
    const rest = items.filter((item) => item !== awqaf);
    if (rest.length === 0) return [awqaf];
    return [...rest.slice(0, -1), awqaf, rest[rest.length - 1]];
  };
  const desktopNavItems = placeAwqafBeforeLast(
    navItems.filter((item) => item.key !== "mosques"),
  );
  const mobileNavItems = placeAwqafBeforeLast(navItems);

  return (
    <>
      {/* ===== الشريط العلوي ===== */}
      <div
        className={`fixed ${demoMode ? "top-12" : "top-0"} left-0 z-50 flex h-16 w-full items-center gap-1.5 px-2
          bg-white/95 backdrop-blur-md dark:bg-dark lg:px-3 xl:gap-2 xl:px-4 2xl:px-8
          border-b border-gray-200 dark:border-gray-700 shadow-sm ${
            isArabic ? "rtl" : "ltr"
          }`}
      >
        {/* ===== Logo ===== */}
        <div className="flex min-w-0 shrink-0 items-center gap-1.5">
          <img
            src={me?.mosque.logoUrl || logo}
            alt={me?.mosque.name ?? "logo"}
            onClick={() => navigate(`/${lang}`)}
            className="h-11 md:h-14 w-auto shrink-0 cursor-pointer object-contain"
          />
          <span className="hidden max-w-24 truncate text-xs font-bold text-gray-700 dark:text-gray-200 xl:block">
            {me?.mosque.name}
          </span>
        </div>

        {/* ===== التنقّل — على الشاشات المتوسطة فأكبر فقط ===== */}
        <div className="hidden min-w-0 flex-1 overflow-x-auto scrollbar-hide md:mx-0 md:block xl:mx-1 2xl:mx-4">
          <div className="flex w-max flex-nowrap items-center gap-0.5 xl:gap-1">
            {desktopNavItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.key}
                    onClick={() => navigate(`/${lang}/${item.path}`)}
                    className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-2 text-xs font-semibold transition cursor-pointer xl:gap-1.5 xl:px-2 xl:text-sm 2xl:px-3
                    ${
                      isActive(item.path)
                        ? "bg-emerald-100 text-emerald-700 border-b-2 border-emerald-500 dark:bg-emerald-900/40 dark:text-emerald-300"
                        : "text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
                    }`}
                  >
                    <Icon className="text-lg opacity-80" />
                    <span>{item.title}</span>
                  </button>
                );
              })}
          </div>
        </div>

        {isSuperAdmin && (
          <button
            type="button"
            onClick={() => navigate(`/${lang}/mosques`)}
            className={`hidden shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-bold transition md:flex ${
              isActive("mosques")
                ? "bg-emerald-700 text-white"
                : "bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-900/40 dark:text-emerald-200 dark:hover:bg-emerald-900/70"
            }`}
          >
            <FaBuilding className="text-base" />
            {t("mosquesPage.navTitle")}
          </button>
        )}

        {/* على الجوال: مساحة مرنة تدفع الأزرار إلى الطرف */}
        <div className="flex-1 md:hidden" />

        <button
          type="button"
          onClick={() =>
            window.open(
              `/${lang ?? "ar"}/m/${mosqueSlug}/tv`,
              "_blank",
              "noopener,noreferrer",
            )
          }
          title={t("navbar.openTv")}
          aria-label={t("navbar.openTv")}
          className="flex size-10 shrink-0 items-center justify-center rounded-lg text-gray-600 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
        >
          <FaTv className="text-lg" />
        </button>
        <button
          type="button"
          onClick={() => void copyStudentPortal()}
          title={t("navbar.copyPortal")}
          aria-label={t("navbar.copyPortal")}
          className="flex size-10 shrink-0 items-center justify-center rounded-lg text-gray-600 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
        >
          <FaLink className="text-lg" />
        </button>

        {/* ===== نقاط سريعة ===== */}
        <button
          onClick={() => setQuickPoints(true)}
          title={t("quickPoints.title")}
          aria-label={t("quickPoints.button")}
          className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-emerald-500 px-2 text-xs font-bold
            lg:px-2.5 lg:text-sm xl:gap-2 xl:px-3
            text-white shadow-md transition hover:bg-emerald-600 hover:shadow-lg cursor-pointer active:scale-95"
        >
          <FaStar className="text-lg" />
          <span className="hidden lg:inline">{t("quickPoints.button")}</span>
        </button>

        {/* ===== تقرير اليوم — جاهز للإرسال إلى مجموعة الأهالي ===== */}
        <button
          onClick={() => setDailyReport(true)}
          title={t("dailyReport.title")}
          aria-label={t("dailyReport.button")}
          className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-sky-500 px-2 text-xs font-bold
            lg:px-2.5 lg:text-sm xl:gap-2 xl:px-3
            text-white shadow-md transition hover:bg-sky-600 hover:shadow-lg cursor-pointer active:scale-95"
        >
          <FaFileAlt className="text-lg" />
          <span className="hidden lg:inline">{t("dailyReport.button")}</span>
        </button>

        {/* ===== Profile — نقرة واحدة إلى الإعدادات (اللغة والوضع الليلي والخروج هناك) ===== */}
        <button
          onClick={() => navigate(`/${lang}/settings`)}
          aria-label={t("settings.settings")}
          title={me?.name ?? t("settings.settings")}
          className={`flex h-11 shrink-0 items-center gap-2 rounded-lg px-1 transition cursor-pointer
            active:scale-95 hover:bg-gray-100 dark:hover:bg-gray-800 ${
              isActive("settings") ? "bg-gray-100 dark:bg-gray-800" : ""
            }`}
        >
          <FaUserCircle className="w-8 h-8 text-gray-500 dark:text-gray-400" />
          {me && (
            <span className="hidden text-sm font-semibold text-gray-700 dark:text-gray-200 2xl:inline">
              {me.name}
              <span className="ms-1 rounded-full bg-gray-100 px-2 py-0.5 text-[10px] text-gray-500 dark:bg-gray-800 dark:text-gray-400">
                {t(`roles.${me.role}`)}
              </span>
            </span>
          )}
        </button>
      </div>

      {/* ===== شريط التنقّل السفلي — للجوال ===== */}
      <nav
        className={`fixed bottom-0 left-0 z-50 w-full md:hidden
          border-t border-gray-200 bg-white/95 backdrop-blur-md
          pb-[env(safe-area-inset-bottom)] dark:border-gray-700 dark:bg-dark ${
            isArabic ? "rtl" : "ltr"
          }`}
      >
        <div className="flex flex-nowrap items-stretch overflow-x-auto scrollbar-hide">
          {mobileNavItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.path);
            return (
              <button
                key={item.key}
                onClick={() => navigate(`/${lang}/${item.path}`)}
                className={`flex min-h-15 min-w-16 shrink-0 flex-col items-center justify-center gap-1 px-1 py-2
                  text-[11px] font-semibold transition active:scale-95 ${
                    active
                      ? "text-emerald-600 dark:text-emerald-300"
                      : "text-gray-500 dark:text-gray-400"
                  }`}
              >
                <Icon className={`text-xl ${active ? "" : "opacity-70"}`} />
                <span className="max-w-full truncate">{item.title}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {quickPoints && (
        <QuickPointsModal onClose={() => setQuickPoints(false)} />
      )}
      {dailyReport && (
        <DailyReportModal onClose={() => setDailyReport(false)} />
      )}
    </>
  );
}

export default Navbar;
