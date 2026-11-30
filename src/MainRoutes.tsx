import { useSyncExternalStore, type ReactNode } from "react";
import { Routes, Route, Navigate, useParams } from "react-router-dom";
import MainLayout from "./MainLayout";
import Dashboard from "./pages/Dashboard/Dashboard";
import AttendancePage from "./pages/Attendance/AttendancePage";
import AttendanceGroups from "./pages/Attendance/AttendanceGroups";
import AssignmentGroups from "./pages/Assignments/AssignmentGroups";
import AssignmentsPage from "./pages/Assignments/AssignmentsPage";
import AssignmentsRecords from "./pages/Assignments/AssignmentsRecords";
import RecitationGroups from "./pages/Recitation/RecitationGroups";
import Reports from "./pages/Reports/Reports";
import RecitationPage from "./pages/Recitation/RecitationPage";
import RecitationRegistration from "./pages/Recitation/RecitationRegistration";
import AttendanceRecord from "./pages/Attendance/AttendanceRecord";
import RecitationRecords from "./pages/Recitation/RecitationRecords";
import AllStudent from "./pages/ِِAllStudent/AllStudent";
import StudentProfile from "./pages/ِِAllStudent/StudentProfile";
import SettingsPage from "./pages/Settings/SettingsPage";
import StaffPage from "./pages/Staff/StaffPage";
import ProtectedRoute from "./shared/ProtectedRoute";
import RequireManager from "./shared/RequireManager";
import RequireSuperAdmin from "./shared/RequireSuperAdmin";
import DenySupervisor from "./shared/DenySupervisor";
import HalaqatPage from "./pages/Halaqat/HalaqatPage";
import AwqafExams from "./pages/Awqaf/AwqafExams";
import StatisticsDashboard from "./pages/Statistics/StatisticsDashboard";
import LoginPage from "./pages/logIn/LoginPage";
import TribesAdmin from "./pages/TribesAdmin/TribesAdmin";
import TribesTV from "./pages/TribesTV/TribesTV";
import FajrAttendancePage from "./pages/Fajr/FajrAttendancePage";
import StudentBoard from "./pages/Fajr/StudentBoard";
import MosqueSettingsPage from "./pages/Settings/MosqueSettingsPage";
import MosquesPage from "./pages/Settings/MosquesPage";
import { getDemoSnapshot, subscribeDemoStore } from "./demo/demoStore";
import { useAuth } from "./context/authContext";

function DemoRestrictedRoute({ children }: { children: ReactNode }) {
  const demo = useSyncExternalStore(
    subscribeDemoStore,
    getDemoSnapshot,
    getDemoSnapshot,
  );
  const { lang = "ar" } = useParams();
  return demo.isDemoMode ? (
    <Navigate to={`/${lang}`} replace />
  ) : (
    <>{children}</>
  );
}

/** المدير والسوبر أدمن والأستاذ — لرجال الفجر والإحصاءات. */
function RequireManagerOrTeacher({ children }: { children: ReactNode }) {
  const { canManageUsers, isTeacher } = useAuth();
  const { lang = "ar" } = useParams();
  return canManageUsers || isTeacher ? (
    <>{children}</>
  ) : (
    <Navigate to={`/${lang}`} replace />
  );
}

function LegacyStudentRedirect() {
  const { lang = "ar" } = useParams();
  return <Navigate to={`/${lang}/m/al-anis/students`} replace />;
}

function LegacyTVRedirect() {
  const { lang = "ar" } = useParams();
  return <Navigate to={`/${lang}/m/al-anis/tv`} replace />;
}

const MainRoutes = () => {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/ar" replace />} />

      {/* ===== مسارات عامة (بلا حماية) ===== */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/:lang/login" element={<LoginPage />} />
      <Route
        path="/students"
        element={<Navigate to="/ar/m/al-anis/students" replace />}
      />
      <Route path="/:lang/students" element={<LegacyStudentRedirect />} />
      <Route path="/:lang/m/:slug/students" element={<StudentBoard />} />
      <Route
        path="/tribes-mobile"
        element={<Navigate to="/ar/m/al-anis/students" replace />}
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
      <Route path="/LogInEnter" element={<Navigate to="/login" replace />} />
      <Route path="/LogInEnd" element={<Navigate to="/login" replace />} />
      <Route path="/login/verify" element={<Navigate to="/login" replace />} />
      <Route
        path="/admin/tribes"
        element={<Navigate to="/ar/admin/tribes" replace />}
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
        <Route
          path="fajr"
          element={
            <RequireManagerOrTeacher>
              <FajrAttendancePage />
            </RequireManagerOrTeacher>
          }
        />
        <Route path="attendance" element={<AttendancePage />} />
        <Route
          path="attendance-groups/attendance-record"
          element={<AttendanceRecord />}
        />
        <Route path="attendance-groups" element={<AttendanceGroups />} />
        <Route path="attendance-groups/:id" element={<AttendancePage />} />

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
        <Route path="assignments-groups/:id" element={<AssignmentsPage />} />

        <Route path="recitation-groups" element={<RecitationGroups />} />
        <Route
          path="recitation-groups/recitation-records"
          element={<RecitationRecords />}
        />
        <Route path="recitation-groups/:id" element={<RecitationPage />} />
        <Route
          path="recitation-groups/:groupId/students/:studentId"
          element={<RecitationRegistration />}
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
              <StudentProfile />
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

        {/* لوحة الإحصاءات الشاملة: للمدير والأستاذ. الأستاذ يرى أرقام حلقته
            افتراضياً أو جامعه كله باختياره (/api/statistics?scope=mosque) */}
        <Route
          path="statistics"
          element={
            <RequireManagerOrTeacher>
              <StatisticsDashboard />
            </RequireManagerOrTeacher>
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
      <Route path="*" element={<Navigate to="/ar" replace />} />
    </Routes>
  );
};

export default MainRoutes;
