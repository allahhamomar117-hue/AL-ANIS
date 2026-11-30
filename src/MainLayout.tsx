import { Navigate, Outlet, useLocation, useParams } from "react-router-dom";
import { useEffect, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import Navbar from "./shared/Navbar";
import { useAuth } from "./context/authContext";
import DemoBanner from "./demo/DemoBanner";
import { getDemoSnapshot, subscribeDemoStore } from "./demo/demoStore";
import { getSelectedMosqueId } from "./lib/api/client";

/** الهيكل العام للصفحات المحمية. الحارس مطبَّق على مستوى المسار في MainRoutes. */
const MainLayout = () => {
  const { lang } = useParams(); // ar | en
  const { t, i18n } = useTranslation();
  const { isViewer, isSuperAdmin, user, selectMosque } = useAuth();
  const demo = useSyncExternalStore(
    subscribeDemoStore,
    getDemoSnapshot,
    getDemoSnapshot,
  );
  const location = useLocation();
  const isDemoTv =
    demo.isDemoMode &&
    location.pathname.endsWith("/reports") &&
    new URLSearchParams(location.search).get("tv") === "1";
  const showDemoBanner = demo.isDemoMode && !isDemoTv;
  const scopedMosque =
    isSuperAdmin &&
    getSelectedMosqueId() !== null &&
    user?.mosque.slug !== "al-anis";

  useEffect(() => {
    if (lang !== "ar" && lang !== "en") return;
    if (i18n.language !== lang) {
      i18n.changeLanguage(lang);
    }

    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = lang === "ar" ? "ar" : "en";
  }, [lang, i18n]);

  /*
   * حساب شاشة العرض لا يرى إلا لوحة الصدارة: أي مسار آخر (الرئيسية بعد
   * الدخول، أو رابط كُتب يدوياً) يُحوَّل إليها قبل أن تُحمَّل صفحته — فلا
   * تُطلق صفحةٌ طلباتٍ يردّها الخادم بـ403 على الشاشة أمام الطلاب.
   */
  // لغة غير مدعومة في الرابط (مثل /fr/...): تُستبدل بالعربية مع بقية المسار
  if (lang !== "ar" && lang !== "en") {
    const rest = location.pathname.replace(/^\/[^/]*/, "");
    return (
      <Navigate to={`/ar${rest}${location.search}`} replace />
    );
  }

  if (isViewer && !location.pathname.endsWith("/reports")) {
    return <Navigate to={`/${lang ?? "ar"}/reports`} replace />;
  }

  return (
    <div
      className={`app-bg flex min-h-screen flex-col ${showDemoBanner || scopedMosque ? "pt-12" : ""}`}
    >
      {showDemoBanner && <DemoBanner />}
      <Navbar />
      {scopedMosque && (
        <div
          className={`fixed ${demo.isDemoMode ? "top-28" : "top-16"} left-0 z-40 flex h-12 w-full items-center justify-between gap-3 border-b border-amber-300 bg-amber-50 px-4 text-sm text-amber-950 shadow-sm dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100`}
        >
          <p className="min-w-0 truncate">
            <span className="font-semibold">
              {t("mosquesPage.browsing")}
            </span>{" "}
            <span className="font-bold">{user?.mosque.name}</span>
          </p>
          <button
            type="button"
            onClick={() => selectMosque(1)}
            className="shrink-0 rounded-md border border-amber-700/40 px-3 py-1.5 font-bold transition hover:bg-amber-100 dark:hover:bg-amber-900"
          >
            {t("mosquesPage.backToAnis")}
          </button>
        </div>
      )}

      {/* pb للجوال: مساحة لشريط التنقّل السفلي الثابت */}
      <main className="flex-1 pb-24 md:pb-0">
        <Outlet />
      </main>
    </div>
  );
};

export default MainLayout;
