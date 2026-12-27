import AppLoading, { LoadingRedirect } from "./shared/AppLoading";
import AppErrorBoundary from "./shared/AppErrorBoundary";
import { Outlet, useLocation, useParams } from "react-router-dom";
import { Suspense, useEffect, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import Navbar from "./shared/Navbar";
import { useAuth } from "./context/authContext";
import DemoBanner from "./demo/DemoBanner";
import { getDemoSnapshot, subscribeDemoStore } from "./demo/demoStore";
import MosqueSwitcher, { AllMosquesNotice } from "./shared/MosqueSwitcher";

/**
 * الصفحات التي تعمل في وضع «جميع الجوامع»: قراءات مجمّعة يدعمها الخادم
 * (الإحصاءات، الطلاب، الأوقاف) وصفحتا الإعدادات وإدارة الجوامع. ما عداها
 * يطلب اختيار جامع (AllMosquesNotice).
 */
const ALL_MOSQUES_PAGES = new Set([
  "statistics",
  "all-student",
  "awqaf",
  "settings",
  "mosques",
]);

/** الهيكل العام للصفحات المحمية. الحارس مطبَّق على مستوى المسار في MainRoutes. */
const MainLayout = () => {
  const { lang } = useParams(); // ar | en
  const { i18n } = useTranslation();
  const { isViewer, isSuperAdmin, isAllMosques } = useAuth();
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
  const showSwitcher = isSuperAdmin && !demo.isDemoMode;
  // أول مقطع بعد اللغة: /ar/all-student/StudentProfile/3 ⇒ "all-student"
  const pageKey = location.pathname.split("/")[2] ?? "";
  const pageSupportsAll =
    ALL_MOSQUES_PAGES.has(pageKey) &&
    !location.pathname.includes("/StudentProfile/");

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
    return <LoadingRedirect to={`/ar${rest}${location.search}`} replace />;
  }

  if (isViewer && !/\/(reports|fajr)\/?$/.test(location.pathname)) {
    return <LoadingRedirect to={`/${lang ?? "ar"}/reports`} replace />;
  }

  return (
    <div
      className={`app-bg flex min-h-screen flex-col ${showDemoBanner ? "pt-[var(--demo-height,3rem)]" : showSwitcher ? "pt-12" : ""}`}
    >
      {showDemoBanner && <DemoBanner />}
      <Navbar />
      {showSwitcher && <MosqueSwitcher topClass="top-16" />}

      {/* pb للجوال: مساحة لشريط التنقّل السفلي الثابت */}
      <main className="flex-1 pb-24 md:pb-0">
        <AppErrorBoundary key={location.pathname} inline>
          <Suspense fallback={<div className="app-page"><AppLoading /></div>}>
            {isAllMosques && !pageSupportsAll ? <AllMosquesNotice /> : <Outlet />}
          </Suspense>
        </AppErrorBoundary>
      </main>
    </div>
  );
};

export default MainLayout;
