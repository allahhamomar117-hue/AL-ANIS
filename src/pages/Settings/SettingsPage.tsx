import PageHeader from "../../shared/PageHeader";
import { useEffect, useState } from "react";
import { useNavigate, useLocation, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  FaSignOutAlt,
  FaUserCircle,
  FaMoon,
  FaSun,
  FaGlobe,
  FaUsersCog,
  FaLayerGroup,
  FaBuilding,
  FaCog,
  FaCrown,
} from "react-icons/fa";
import { useAuth } from "../../context/authContext";
import { isDemoMode } from "../../demo/demoStore";
import { ErrorState, LoadingState } from "../../shared/QueryState";
import ConfirmDialog from "../../shared/ConfirmDialog";

/** صفحة الإعدادات: بطاقة الحساب (مع تسجيل الخروج) وبطاقة التفضيلات. */
export default function SettingsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { lang = "ar" } = useParams();

  const {
    user,
    isLoading,
    error,
    refresh,
    logout,
    canManageUsers,
    isSuperAdmin,
  } = useAuth();

  const [darkMode, setDarkMode] = useState(() => document.documentElement.classList.contains("dark"));
  const [loggingOut, setLoggingOut] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    try { localStorage.setItem("darkMode", String(darkMode)); } catch { /* Private browsing */ }
  }, [darkMode]);

  const toggleLanguage = () => {
    const next = lang === "ar" ? "en" : "ar";
    void i18n.changeLanguage(next);
    navigate(location.pathname.replace(`/${lang}`, `/${next}`), {
      replace: true,
    });
  };

  const handleLogout = () => {
    setLoggingOut(true);
    logout();
    if (isDemoMode()) window.location.assign("/login");
    else navigate("/login", { replace: true });
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-emerald-50/40 dark:bg-dark-light">
        <LoadingState />
      </div>
    );
  }

  if (error || !user) {
    return (
      <div className="min-h-screen bg-emerald-50/40 dark:bg-dark-light">
        <ErrorState error={error} onRetry={refresh} />
      </div>
    );
  }

  const me = user;

  return (
    <div
      className="app-page"
      dir={lang === "ar" ? "rtl" : "ltr"}
    >
      {/* MainLayout يوفّر عنصر main، فنستخدم div لتفادي تداخل معالم الصفحة */}
      <div className="page-stack mx-auto max-w-3xl">
        {/* ===== العنوان ===== */}
        <PageHeader title={t("settingsPage.title")} description={t("settingsPage.subtitle")} />

        {/* ===== بطاقة الحساب ===== */}
        <section className="panel">
          <h2 className="mb-5 text-lg font-bold text-gray-800 dark:text-white">
            {t("settingsPage.account.title")}
          </h2>

          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <FaUserCircle className="size-14 shrink-0 accent" />

              <div className="min-w-0">
                <p className="truncate text-lg font-bold text-gray-800 dark:text-white">
                  {me.name}
                </p>
                <p
                  className="truncate text-sm text-gray-500 dark:text-gray-400"
                  dir="ltr"
                >
                  {me.name}
                </p>
                {isSuperAdmin ? (
                  <span className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800 ring-1 ring-amber-300 dark:bg-amber-900/40 dark:text-amber-200 dark:ring-amber-700">
                    <FaCrown />
                    {t("roles.SUPER_ADMIN")}
                  </span>
                ) : (
                  <span className="mt-2 inline-block rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                    {t(`roles.${me.role}`)}
                  </span>
                )}
                {me.mosque && (
                  <p className="mt-1 truncate text-xs text-gray-500 dark:text-gray-400">
                    {me.mosque.name}
                  </p>
                )}
              </div>
            </div>

            <button
              onClick={() => setConfirmLogout(true)}
              disabled={loggingOut}
              className="btn-danger"
            >
              <FaSignOutAlt />
              {t("settingsPage.account.logout")}
            </button>
          </div>
        </section>

        {isSuperAdmin && (
          <section className="panel">
            <div className="flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap">
              <div className="flex min-w-0 grow basis-40 items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                  <FaBuilding />
                </span>
                <div>
                  <p className="font-semibold text-gray-800 dark:text-white">
                    {t("mosquesPage.title")}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {t("mosquesPage.subtitle")}
                  </p>
                </div>
              </div>
              <button
                onClick={() => navigate(`/${lang}/mosques`)}
                className="btn-primary shrink-0"
              >
                {t("mosquesPage.openManagement")}
              </button>
            </div>
          </section>
        )}

        {/* ===== إعدادات الجامع (الاسم والشعار) — للمدير والسوبر أدمن ===== */}
        {(isSuperAdmin ||
          (user?.role === "ADMIN" && user.adminScope === "MOSQUE")) && (
          <section className="panel">
            <div className="flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap">
              <div className="flex min-w-0 grow basis-40 items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-600 dark:bg-dark-light dark:text-gray-300">
                  <FaCog />
                </span>
                <div>
                  <p className="font-semibold text-gray-800 dark:text-white">
                    {t("mosqueSettings.title")}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {t("mosqueSettings.subtitle")}
                  </p>
                </div>
              </div>
              <button
                onClick={() => navigate(`/${lang}/mosque-settings`)}
                className="btn-primary shrink-0"
              >
                {t("staff.open")}
              </button>
            </div>
          </section>
        )}

        {/* ===== إدارة الكادر — تظهر للمدير وحده ===== */}
        {canManageUsers && (
          <section className="panel">
            <div className="flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap">
              <div className="flex min-w-0 grow basis-40 items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-600 dark:bg-dark-light dark:text-gray-300">
                  <FaUsersCog />
                </span>
                <div>
                  <p className="font-semibold text-gray-800 dark:text-white">
                    {t("staff.title")}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {t("staff.subtitle")}
                  </p>
                </div>
              </div>

              <button
                onClick={() => navigate(`/${lang}/staff`)}
                className="btn-primary shrink-0"
              >
                {t("staff.open")}
              </button>
            </div>
          </section>
        )}

        {/* ===== إدارة الحلقات — تظهر للمدير وحده ===== */}
        {canManageUsers && (
          <section className="panel">
            <div className="flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap">
              <div className="flex min-w-0 grow basis-40 items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-600 dark:bg-dark-light dark:text-gray-300">
                  <FaLayerGroup />
                </span>
                <div>
                  <p className="font-semibold text-gray-800 dark:text-white">
                    {t("halaqatAdmin.title")}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {t("halaqatAdmin.subtitle")}
                  </p>
                </div>
              </div>

              <button
                onClick={() => navigate(`/${lang}/halaqat`)}
                className="btn-primary shrink-0"
              >
                {t("staff.open")}
              </button>
            </div>
          </section>
        )}

        {/* ===== بطاقة التفضيلات ===== */}
        <section className="panel">
          <h2 className="mb-5 text-lg font-bold text-gray-800 dark:text-white">
            {t("settingsPage.preferences.title")}
          </h2>

          <div className="divide-y divide-gray-100 dark:divide-gray-700">
            {/* الوضع الليلي */}
            <div className="flex items-center justify-between gap-4 py-4 first:pt-0">
              <div className="flex min-w-0 grow basis-40 items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-600 dark:bg-dark-light dark:text-gray-300">
                  {darkMode ? <FaMoon /> : <FaSun />}
                </span>
                <div>
                  <p className="font-semibold text-gray-800 dark:text-white">
                    {t("settingsPage.preferences.darkMode")}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {t("settingsPage.preferences.darkModeHint")}
                  </p>
                </div>
              </div>

              {/* مفتاح التبديل */}
              <button
                role="switch"
                aria-checked={darkMode}
                aria-label={t("settingsPage.preferences.darkMode")}
                onClick={() => setDarkMode(!darkMode)}
                className={`relative h-7 w-14 shrink-0 rounded-full transition-colors ${
                  darkMode ? "bg-primary" : "bg-gray-300 dark:bg-gray-600"
                }`}
              >
                <span
                  className={`absolute top-1 size-5 rounded-full bg-white shadow transition-all ${
                    darkMode ? "start-8" : "start-1"
                  }`}
                />
              </button>
            </div>

            {/* اللغة */}
            <div className="flex items-center justify-between gap-4 py-4 last:pb-0">
              <div className="flex min-w-0 grow basis-40 items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-600 dark:bg-dark-light dark:text-gray-300">
                  <FaGlobe />
                </span>
                <div>
                  <p className="font-semibold text-gray-800 dark:text-white">
                    {t("settingsPage.preferences.language")}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {lang === "ar" ? "العربية" : "English"}
                  </p>
                </div>
              </div>

              <button
                onClick={toggleLanguage}
                className="btn-secondary"
              >
                {lang === "ar" ? "English" : "العربية"}
              </button>
            </div>
          </div>
        </section>
      </div>

      {confirmLogout && (
        <ConfirmDialog
          title={t("settingsPage.account.logoutConfirmTitle")}
          message={t("settingsPage.account.logoutConfirmMessage")}
          confirmLabel={t("settingsPage.account.logout")}
          tone="danger"
          onConfirm={() => {
            setConfirmLogout(false);
            handleLogout();
          }}
          onCancel={() => setConfirmLogout(false)}
        />
      )}
    </div>
  );
}
