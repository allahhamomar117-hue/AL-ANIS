import AppLoading, { LoadingRedirect } from "./shared/AppLoading";
import { Suspense, useSyncExternalStore, type ReactNode } from "react";
import { lazyWithTimeout as lazy } from "./shared/lazyWithTimeout";
import { Routes, Route, Outlet, useParams } from "react-router-dom";

import ProtectedRoute from "./shared/ProtectedRoute";
import RequireManager from "./shared/RequireManager";
import RequireSuperAdmin from "./shared/RequireSuperAdmin";
import DenySupervisor from "./shared/DenySupervisor";

import { getDemoSnapshot, subscribeDemoStore } from "./demo/demoStore";
import { AuthProvider } from "./context/AuthProvider";
import { useAuth } from "./context/authContext";
import { ToastProvider } from "./shared/toast/ToastProvider";

const MainLayout = lazy(() => import("./MainLayout"));
const LoginPage = lazy(() => import("./pages/logIn/LoginPage"));

function ValidIds({ children }: { children: ReactNode }) {
  const { id, groupId, studentId, lang = "ar" } = useParams();
  if ([id, groupId, studentId].some(value => value !== undefined &&
      (!Number.isSafeInteger(Number(value)) || Number(value) < 1))) {
    return <LoadingRedirect to={`/${lang}`} replace />;
  }
  return children;
}

const Dashboard = lazy(() => import("./pages/Dashboard/Dashboard"));
const AttendancePage = lazy(() => import("./pages/Attendance/AttendancePage"));
const AttendanceGroups = lazy(() => import("./pages/Attendance/AttendanceGroups"));
const AssignmentGroups = lazy(() => import("./pages/Assignments/AssignmentGroups"));
const AssignmentsPage = lazy(() => import("./pages/Assignments/AssignmentsPage"));
const AssignmentsRecords = lazy(() => import("./pages/Assignments/AssignmentsRecords"));
const RecitationGroups = lazy(() => import("./pages/Recitation/RecitationGroups"));
const Reports = lazy(() => import("./pages/Reports/Reports"));
const RecitationPage = lazy(() => import("./pages/Recitation/RecitationPage"));
const RecitationRegistration = lazy(() => import("./pages/Recitation/RecitationRegistration"));
const AttendanceRecord = lazy(() => import("./pages/Attendance/AttendanceRecord"));
const RecitationRecords = lazy(() => import("./pages/Recitation/RecitationRecords"));
const AllStudent = lazy(() => import("./pages/ِِAllStudent/AllStudent"));
const StudentProfile = lazy(() => import("./pages/ِِAllStudent/StudentProfile"));
const SettingsPage = lazy(() => import("./pages/Settings/SettingsPage"));
const StaffPage = lazy(() => import("./pages/Staff/StaffPage"));
const HalaqatPage = lazy(() => import("./pages/Halaqat/HalaqatPage"));
const AwqafExams = lazy(() => import("./pages/Awqaf/AwqafExams"));
const StatisticsDashboard = lazy(() => import("./pages/Statistics/StatisticsDashboard"));
const TribesAdmin = lazy(() => import("./pages/TribesAdmin/TribesAdmin"));
const TribesTV = lazy(() => import("./pages/TribesTV/TribesTV"));
const FajrAttendancePage = lazy(() => import("./pages/Fajr/FajrAttendancePage"));
const StudentBoard = lazy(() => import("./pages/Fajr/StudentBoard"));
const MosqueSettingsPage = lazy(() => import("./pages/Settings/MosqueSettingsPage"));
const MosquesPage = lazy(() => import("./pages/Settings/MosquesPage"));

function DemoRestrictedRoute({ children }: { children: ReactNode }) {
  const demo = useSyncExternalStore(
    subscribeDemoStore,
    getDemoSnapshot,
    getDemoSnapshot,
  );
  const { lang = "ar" } = useParams();
  return demo.isDemoMode ? (
    <LoadingRedirect to={`/${lang}`} replace />
  ) : (
    <>{children}</>
  );
}

function RequireStatistics({ children }: { children: ReactNode }) {
  const { canManageUsers, isTeacher, isSupervisor, departments } = useAuth();
  const { lang = "ar" } = useParams();
  return canManageUsers || isTeacher || (isSupervisor && departments.length > 0) ? (
    <>{children}</>
  ) : (
    <LoadingRedirect to={`/${lang}`} replace />
  );
}

function LegacyStudentRedirect() {
  const { lang = "ar" } = useParams();
  return <LoadingRedirect to={`/${lang}/m/al-anis/students`} replace />;
}

function LegacyTVRedirect() {
  const { lang = "ar" } = useParams();
  return <LoadingRedirect to={`/${lang}/m/al-anis/tv`} replace />;
}

function SessionLayout() {
  return (
    <AuthProvider>
      <ToastProvider>
        <Suspense fallback={<AppLoading />}>
          <Outlet />
        </Suspense>
      </ToastProvider>
    </AuthProvider>
  );
}

export default function MainRoutes() {
  const sessionRoutes = (
    <Route element={<SessionLayout />}>
      <Route path="/" element={<LoadingRedirect to="/ar" replace />} />

      {/* ===== مسارات عامة (بلا حماية) ===== */}
      <Route
        path="/login"
        element={<DemoRestrictedRoute><LoginPage /></DemoRestrictedRoute>}
      />
      <Route
        path="/:lang/login"
        element={<DemoRestrictedRoute><LoginPage /></DemoRestrictedRoute>}
      />
      <Route
        path="/students"
        element={<LoadingRedirect to="/ar/m/al-anis/students" replace />}
      />
      <Route path="/:lang/students" element={<LegacyStudentRedirect />} />
      <Route path="/:lang/m/:slug/students" element={<StudentBoard />} />
      <Route
        path="/tribes-mobile"
        element={<LoadingRedirect to="/ar/m/al-anis/students" replace />}
      />
      <Route
        path="/:lang/m/:slug/tv"
        element={
          <DemoRestrictedRoute>
            <TribesTV />
          </DemoRestrictedRoute>
        }
      />
      <Route path="/:lang/tribes-tv" element={<LegacyTVRedirect />} />
      <Route path="/:lang/tribes-mobile" element={<LegacyStudentRedirect />} />

      {/* المسارات القديمة تُحوَّل إلى الجديدة حفاظاً على الروابط المحفوظة */}
      <Route path="/LogInEnter" element={<LoadingRedirect to="/login" replace />} />
      <Route path="/LogInEnd" element={<LoadingRedirect to="/login" replace />} />
      <Route path="/login/verify" element={<LoadingRedirect to="/login" replace />} />
      <Route
        path="/admin/tribes"
        element={<LoadingRedirect to="/ar/admin/tribes" replace />}
      />

      {/* ===== مسارات التطبيق: كلها خلف حارس الجلسة ===== */}
      <Route
        path="/:lang"
        element={
          <ProtectedRoute>
            <MainLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="fajr" element={<FajrAttendancePage />} />
        <Route path="attendance" element={<LoadingRedirect to="../attendance-groups" replace />} />
        <Route
          path="attendance-groups/attendance-record"
          element={<AttendanceRecord />}
        />
        <Route path="attendance-groups" element={<AttendanceGroups />} />
        <Route path="attendance-groups/:id" element={<ValidIds><AttendancePage /></ValidIds>} />

        {/* المقرَّرات: بلا حارس دور — الأستاذ نفسه يسجّلها. والحصر على قسم
            المكثفة قرارُ حلقةٍ لا قرارُ دور، فمكانه الخادم
            (assertIntensiveHalaqa)؛ وصفحة الاختيار لا تعرض إلا حلقات
            المكثفة فلا يبلغ المستخدمُ حلقةً تُردّ عنه. */}
        <Route path="assignments-groups" element={<AssignmentGroups />} />
        {/* السجلّ قبل :id — وإلا ابتلعه المسار المتغيّر فصار "assignments-record"
            معرّفَ حلقة (NaN) وفُتحت ورقةٌ فارغة بدل الصفحة. */}
        <Route
          path="assignments-groups/assignments-record"
          element={<AssignmentsRecords />}
        />
        <Route path="assignments-groups/:id" element={<ValidIds><AssignmentsPage /></ValidIds>} />

        <Route path="recitation-groups" element={<RecitationGroups />} />
        <Route
          path="recitation-groups/recitation-records"
          element={<RecitationRecords />}
        />
        <Route path="recitation-groups/:id" element={<ValidIds><RecitationPage /></ValidIds>} />
        <Route
          path="recitation-groups/:groupId/students/:studentId"
          element={<ValidIds><RecitationRegistration /></ValidIds>}
        />

        {/* صفحة الطلاب: المدير بكامل الصلاحيات، والمدرّس يرى طلاب حلقته
            للاطّلاع فقط. المشرف محجوب عنها كلياً — دوره تشغيلي يومي
            (النطاق والصلاحيات من الخادم على أي حال). */}
        <Route
          path="all-student"
          element={
            <DenySupervisor>
              <AllStudent />
            </DenySupervisor>
          }
        />
        <Route
          path="all-student/StudentProfile/:id"
          element={
            <DenySupervisor>
              <ValidIds><StudentProfile /></ValidIds>
            </DenySupervisor>
          }
        />

        {/* لوحة الصدارة والإحصاءات: للمدير وللمدرّس ضمن حلقاته.
            المشرف محجوب — تركيزه على المتابعة اليومية لا الإحصاء العام. */}
        <Route
          path="reports"
          element={
            <DenySupervisor>
              <Reports />
            </DenySupervisor>
          }
        />
        <Route path="settings" element={<SettingsPage />} />
        <Route
          path="mosque-settings"
          element={
            <RequireManager>
              <MosqueSettingsPage />
            </RequireManager>
          }
        />
        <Route
          path="mosques"
          element={
            <RequireSuperAdmin>
              <MosquesPage />
            </RequireSuperAdmin>
          }
        />

        <Route
          path="admin/tribes"
          element={
            <DemoRestrictedRoute>
              <TribesAdmin />
            </DemoRestrictedRoute>
          }
        />

        {/* إدارة الحلقات: للمدير وحده — منها تُشتقّ كل قوائم اختيار الحلقات */}
        <Route
          path="halaqat"
          element={
            <RequireManager>
              <HalaqatPage />
            </RequireManager>
          }
        />

        {/* لوحة الإحصاءات الشاملة: للأستاذ ضمن حلقاته المسندة إليه. */}
        <Route
          path="statistics"
          element={
            <RequireStatistics>
              <StatisticsDashboard />
            </RequireStatistics>
          }
        />

        {/* شهادات وسبر الأوقاف: لمدير الجامع والسوبر أدمن — مسارات
            /api/awqaf محصورة بـ requireStudentManager ومعزولة بـ mosque_id */}
        <Route
          path="awqaf"
          element={
            <RequireManager>
              <AwqafExams />
            </RequireManager>
          }
        />

        {/* إدارة الكادر: للمدير وحده — الخادم يرد 403 لغيره على أي حال */}
        <Route
          path="staff"
          element={
            <RequireManager>
              <StaffPage />
            </RequireManager>
          }
        />
      </Route>

      {/* أي مسار آخر: إلى الصفحة الرئيسية (ومنها الحارس إلى /login عند اللزوم) */}
      <Route path="*" element={<LoadingRedirect to="/ar" replace />} />
    </Route>
  );

  return (
    <Routes>
      {sessionRoutes}
    </Routes>
  );
}
