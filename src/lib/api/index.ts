/**
 * دوال جاهزة لكل نقاط API، مرتّبة حسب الميزة.
 * مثال: const { data } = await halaqatApi.list();
 */
import { api, setToken } from "./client";
import type {
  AssignmentRecord,
  AssignmentSheet,
  AttendanceSession,
  AwqafRecord,
  AwqafStatus,
  AttendanceSheet,
  AttendanceStatus,
  AdminScope,
  AuthUser,
  DailyReport,
  Department,
  DashboardStats,
  Halaqa,
  HalaqaStage,
  HalaqaStudent,
  FajrAttendanceStudent,
  FajrLeaderboardData,
  FajrLeaderboardPaused,
  LeaderboardRow,
  Paged,
  PointTransaction,
  PublicMosque,
  MosqueSummary,
  MosqueSettings,
  Rating,
  Recitation,
  RecitationType,
  RecitationPeriod,
  Role,
  StaffUser,
  StatisticsDashboard,
  Student,
  StudentProfile,
  StudentStatus,
  StudentStats,
} from "./types";

export * from "./types";
export { api, ApiError, getToken, setToken } from "./client";

/* ==================== الدخول ==================== */

export const authApi = {
  /** تسجيل الدخول بالاسم وكلمة المرور. */
  login: async (name: string, password: string) => {
    const result = await api.post<{ token: string; user: AuthUser }>("/auth/login", {
      name,
      password,
    });
    setToken(result.token);
    return result;
  },

  requestOtp: (phone_number: string, country_code = "963") =>
    api.post<{ message: string; expires_in_minutes: number; dev_code?: string }>(
      "/auth/request-otp",
      { phone_number, country_code }
    ),

  verifyOtp: async (params: {
    phone_number: string;
    otp: string;
    country_code?: string;
    fcm_token?: string;
  }) => {
    const result = await api.post<{ token: string; user: AuthUser }>("/auth/verify-otp", {
      country_code: "963",
      ...params,
    });
    setToken(result.token);
    return result;
  },

  me: () => api.get<{ user: AuthUser }>("/auth/me"),

  logout: () => setToken(null),
};

export const mosquesApi = {
  publicBySlug: (slug: string) =>
    api.get<{ mosque: PublicMosque }>(`/mosques/public/${encodeURIComponent(slug)}`),
  list: () => api.get<{ data: MosqueSummary[] }>("/mosques"),
  create: (body: {
    name: string;
    slug: string;
    logoUrl?: string | null;
    adminName: string;
    adminPassword: string;
  }) => api.post<{ data: PublicMosque }>("/mosques", body),
  update: (id: number, body: Partial<Pick<PublicMosque, "name" | "slug" | "logoUrl" | "isActive">>) =>
    api.patch<{ data: PublicMosque }>(`/mosques/${id}`, body),
  settings: (id: number) => api.get<{ data: MosqueSettings }>(`/mosques/${id}/settings`),
  updateSettings: (id: number, body: Partial<MosqueSettings>) =>
    api.patch<{ data: MosqueSettings }>(`/mosques/${id}/settings`, body),
};

/* ==================== الحلقات ==================== */

export const halaqatApi = {
  /** mosqueId: حلقات جامعٍ بعينه (للسوبر أدمن في نافذة الإضافة). */
  list: (params?: { mine?: boolean; active?: boolean; mosqueId?: number }) =>
    api.get<{ data: Halaqa[] }>("/halaqat", params),
  get: (id: number) => api.get<{ data: Halaqa }>(`/halaqat/${id}`),
  students: (id: number) => api.get<{ data: HalaqaStudent[] }>(`/halaqat/${id}/students`),
  /**
   * department مُغفَل (undefined) لا null حين يُنشئ مديرُ قسمٍ حلقة:
   * الخادم يملؤه من قسم المُنشئ. أمّا null فقيمة صريحة تعني «بلا قسم»،
   * ويرفضها الخادم من مدير القسم لأنها خارج نطاقه.
   */
  create: (body: {
    name: string;
    teacher_id?: number | null;
    stage?: HalaqaStage | null;
    department?: Department | null;
    schedule_time?: string | null;
    location?: string | null;
  }) => api.post<{ data: Halaqa }>("/halaqat", body),
  update: (
    id: number,
    body: Partial<{
      name: string;
      teacher_id: number | null;
      stage: HalaqaStage | null;
      department: Department | null;
      schedule_time: string | null;
      location: string | null;
      is_active: boolean;
    }>
  ) =>
    api.patch<{ data: Halaqa }>(`/halaqat/${id}`, body),
  /** تعطيل الحلقة. reassignTo تنقل طلابها إلى حلقة أخرى (يطلبها الخادم إن كان فيها طلاب). */
  remove: (id: number, params?: { reassignTo?: number }) =>
    api.delete<void>(`/halaqat/${id}`, params),

  /**
   * حفظ ترتيب العرض اليدوي. `ids` القائمةُ كاملةً بالترتيب المطلوب —
   * الخادم يُنزل عليها 1..n (راجع PATCH /api/halaqat/order).
   */
  reorder: (ids: number[]) =>
    api.patch<{ data: { ordered: number } }>("/halaqat/order", { ids }),
};

/* ==================== الطلاب والنقاط ==================== */

export const studentsApi = {
  /** status: 'active' (الافتراضي في الخادم) | 'archived' | 'all'. */
  list: (params?: {
    halaqaId?: number;
    search?: string;
    status?: StudentStatus | "all";
    limit?: number;
    offset?: number;
  }) => api.get<Paged<Student>>("/students", params),

  get: (id: number) => api.get<{ data: StudentProfile; stats: StudentStats }>(`/students/${id}`),

  create: (body: {
    name: string;
    code?: string;
    halaqa_id?: number | null;
    birth_date?: string | null;
    student_phone?: string | null;
    parent_phone?: string | null;
  }, mosqueId?: number) =>
    // mosqueId: الجامع المستهدف حين يضيف السوبر أدمن من وضع «جميع الجوامع»
    api.post<{ data: Student }>("/students", body, mosqueId ? { mosqueId } : undefined),

  update: (id: number, body: Partial<{ name: string; halaqa_id: number | null; birth_date: string | null; student_phone: string | null; parent_phone: string | null; is_active: boolean }>) =>
    api.patch<{ data: Student }>(`/students/${id}`, body),

  remove: (id: number, hard = false) =>
    api.delete<void>(`/students/${id}`, hard ? { hard: true } : undefined),

  /**
   * أرشفة الطالب أو إعادته إلى الدورة الجارية — للمدير وحده.
   * لا تمسّ أي سجل: الحضور والتسميع والنقاط والأوقاف تبقى كما هي.
   */
  setStatus: (id: number, status: StudentStatus) =>
    api.patch<{ data: Student }>(`/students/${id}/status`, { status }),

  /** رفع صورة الطالب (data URL بعد تصغيرها في المتصفح). */
  uploadAvatar: (id: number, data: string) =>
    api.post<{ data: Student }>(`/students/${id}/avatar`, { data }),

  /** إزالة الصورة والعودة إلى الحرفين الأولين. */
  removeAvatar: (id: number) => api.delete<{ data: Student }>(`/students/${id}/avatar`),

  transfer: (id: number, halaqa_id: number) =>
    api.post<{ data: Student }>(`/students/${id}/transfer`, { halaqa_id }),

  /** نقل جماعي: مصفوفة طلاب إلى حلقة واحدة (المدير وحده). */
  bulkTransfer: (studentIds: number[], newHalaqaId: number) =>
    api.post<{ data: Student[]; meta: { moved: number; halaqaId: number } }>(
      '/students/bulk-transfer',
      { studentIds, newHalaqaId }
    ),

  points: (id: number, params?: { limit?: number; offset?: number }) =>
    api.get<{ data: PointTransaction[]; meta: { balance: number } }>(
      `/students/${id}/points`,
      params
    ),

  addPoints: (id: number, amount: number, reason?: string) =>
    api.post<{ data: { id: number; delta: number; balance: number } }>(`/students/${id}/points`, {
      amount,
      operation: "add",
      reason,
    }),

  deductPoints: (id: number, amount: number, reason?: string) =>
    api.post<{ data: { id: number; delta: number; balance: number } }>(`/students/${id}/points`, {
      amount,
      operation: "deduct",
      reason,
    }),
};

/* ==================== الحضور ==================== */

export const attendanceApi = {
  /** يجهّز شاشة التسجيل: طلاب الحلقة مع حالتهم في التاريخ المحدد. */
  sheet: (halaqaId: number, date?: string) =>
    api.get<{ data: AttendanceSheet }>(`/attendance/halaqat/${halaqaId}`, { date }),

  /** حفظ حضور حلقة في يوم — آمن للتكرار (يحدّث نفس الجلسة). */
  save: (body: {
    halaqaId: number;
    date?: string;
    teacherStatus?: "present" | "absent";
    notes?: string | null;
    students: { id: number; status: AttendanceStatus }[];
  }) => api.post<{ data: AttendanceSession }>("/attendance", body),

  sessions: (params?: {
    halaqaId?: number;
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
  }) => api.get<{ data: AttendanceSession[] }>("/attendance/sessions", params),

  session: (id: number) => api.get<{ data: AttendanceSession }>(`/attendance/sessions/${id}`),

  setStatus: (sessionId: number, studentId: number, status: AttendanceStatus) =>
    api.patch<{ data: AttendanceSession["students"] }>(
      `/attendance/sessions/${sessionId}/students/${studentId}`,
      { status }
    ),

  removeStudent: (sessionId: number, studentId: number) =>
    api.delete<void>(`/attendance/sessions/${sessionId}/students/${studentId}`),

  removeSession: (sessionId: number) => api.delete<void>(`/attendance/sessions/${sessionId}`),
};

/* ==================== صلاة الفجر ==================== */

/** نطاق عرض الأستاذ في رجال الفجر والإحصاءات. */
export type TeacherScope = "own" | "mosque";

export const fajrApi = {
  /** scope: للأستاذ — "mosque" = جميع طلاب الجامع بدل حلقته. */
  attendance: (date: string, halaqaId?: number, scope?: TeacherScope) =>
    api.get<{
      data: FajrAttendanceStudent[];
      meta: { date: string; total: number; prayedCount: number };
    }>("/fajr", { date, halaqaId, scope }),

  toggle: (studentId: number, date: string, prayed: boolean, scope?: TeacherScope) =>
    api.post<{ data: { studentId: number; date: string; prayed: boolean } }>(
      "/fajr/toggle",
      { studentId, date, prayed, scope },
    ),

  leaderboard: (date?: string, tenant?: { slug?: string; mosqueId?: number }) =>
    api.get<FajrLeaderboardData | FajrLeaderboardPaused>("/fajr/leaderboard", { date, ...tenant }),
};

/* ==================== المقرَّرات (الواجبات) ==================== */

/**
 * مسارات المقرَّرات — لحلقات المكثفة وحدها (الخادم يردّ 403 لغيرها).
 *
 * `save` هو طريق الكتابة الوحيد، ويحمل الورقة كاملة: العنوان وقائمة
 * المنجِزين النهائية. من غاب عن القائمة يُسحب إنجازه ونقاطه في الخادم،
 * فهي حالةٌ مطلوبة لا إضافةٌ على القائم — تماماً كحفظ الحضور.
 */
export const assignmentsApi = {
  /** ورقة مقرَّر اليوم: عنوانه وطلاب الحلقة بحالة إنجاز كلٍّ منهم. */
  sheet: (halaqaId: number, date?: string) =>
    api.get<{ data: AssignmentSheet }>(`/assignments/halaqat/${halaqaId}`, { date }),

  /** حفظ الورقة كاملة — آمن للتكرار (مقرَّر واحد لكل حلقة في اليوم). */
  save: (body: { halaqaId: number; title: string; date?: string; students: number[] }) =>
    api.post<{ data: AssignmentRecord }>("/assignments", body),

  /** سجلّ المقرَّرات السابقة مع منجِزي كلٍّ منها. */
  list: (params?: {
    halaqaId?: number;
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
  }) => api.get<{ data: AssignmentRecord[] }>("/assignments", params),

  record: (id: number) => api.get<{ data: AssignmentRecord }>(`/assignments/${id}`),

  /** حذف سجلّ يوم كامل وإعادة نقاط كل من أنجزه. */
  remove: (assignmentId: number) => api.delete<void>(`/assignments/${assignmentId}`),
};

/* ==================== التلاوة والتسميع ==================== */

export const recitationsApi = {
  list: (params?: {
    studentId?: number;
    halaqaId?: number;
    from?: string;
    to?: string;
    rating?: Rating;
    limit?: number;
    offset?: number;
  }) => api.get<Paged<Recitation>>("/recitations", params),

  get: (id: number) => api.get<{ data: Recitation }>(`/recitations/${id}`),

  create: (body: {
    studentId: number;
    halaqaId?: number;
    type: RecitationType;
    /** بديل عن pageNumber: الخادم يشتقّ الصفحات ووزن النقاط من السورة. */
    surahNumber?: number | null;
    pageNumber?: number;
    toPage?: number | null;
    verse?: number | null;
    pageCompleted?: boolean;
    rating: Rating;
    notes?: string | null;
    recitedAt?: string;
  }) => api.post<{ data: Recitation }>("/recitations", body),

  update: (id: number, body: Partial<{ type: RecitationType; pageNumber: number; toPage: number | null; verse: number | null; pageCompleted: boolean; rating: Rating; notes: string | null; recitedAt: string }>) =>
    api.patch<{ data: Recitation }>(`/recitations/${id}`, body),

  remove: (id: number) => api.delete<void>(`/recitations/${id}`),
};

/* ==================== التقارير ==================== */

export const reportsApi = {
  leaderboard: (params?: {
    type?: "points" | "attendance" | "recitation";
    halaqaId?: number;
    /** الدورة (القسم) — الغياب = كل الدورات ضمن نطاق المستخدم. */
    department?: Department;
    from?: string;
    to?: string;
    limit?: number;
  }) =>
    api.get<{ data: LeaderboardRow[]; meta: { type: string; from: string | null; to: string | null } }>(
      "/reports/leaderboard",
      params
    ),

  dashboard: (date?: string) => api.get<{ data: DashboardStats }>("/reports/dashboard", { date }),

  /** تقرير اليوم لحلقة: حضور وتسميع ونقاط كل طالب — مصدر ملخّص الأهالي. */
  dailyHalaqa: (id: number, date?: string) =>
    api.get<{ data: DailyReport }>(`/reports/halaqat/${id}/daily`, { date }),

  halaqa: (id: number, params?: { from?: string; to?: string }) =>
    api.get<{ data: unknown }>(`/reports/halaqat/${id}`, params),

  student: (id: number, params?: { from?: string; to?: string }) =>
    api.get<{ data: unknown }>(`/reports/students/${id}`, params),
};

/* ==================== المستخدمون ==================== */

export const usersApi = {
  /** دليل الكادر — للمدير وحده (الخادم يرد 403 لغيره). */
  list: (params?: { role?: Role; includeInactive?: boolean }) =>
    api.get<{ data: StaffUser[] }>("/users", params),

  /**
   * departments مُغفَلة تعني «اتركها للخادم» — راجع الملاحظة في
   * halaqatApi.create. والقائمة الفارغة ليست إغفالاً: هي طلبُ نطاق
   * المعهد كاملاً، ولا يقبلها الخادم إلا من المدير العام.
   */
  create: (body: {
    name: string;
    password: string;
    role?: Role;
    adminScope?: AdminScope;
    sectionIds?: Department[];
    departments?: Department[];
    teachingCircleIds?: number[];
    halaqaIds?: number[];
  }) => api.post<{ data: StaffUser }>("/users", body),

  update: (
    id: number,
    body: Partial<{
      name: string;
      password: string;
      role: Role;
      adminScope: AdminScope;
      sectionIds: Department[];
      departments: Department[];
      is_active: boolean;
      teachingCircleIds: number[];
      halaqaIds: number[];
    }>
  ) => api.patch<{ data: StaffUser }>(`/users/${id}`, body),

  /**
   * تعيين كلمة مرور جديدة — مسار مستقل محصور بالمدير، حدّه الأدنى ثمانية أحرف.
   */
  setPassword: (id: number, password: string) =>
    api.put<{ data: StaffUser }>(`/users/${id}/password`, { password }),

  /** تعطيل الحساب — لا حذف فعلي حفاظاً على السجلات المرتبطة. */
  deactivate: (id: number) => api.delete<{ data: StaffUser }>(`/users/${id}`),

  /**
   * حذف نهائي للحساب — لا رجعة فيه. السجلات المرتبطة تبقى بلا صاحب
   * (الحضور والتسميع والنقاط) والحلقة تصبح بلا أستاذ.
   */
  remove: (id: number) =>
    api.delete<{ data: { id: number; name: string } }>(`/users/${id}/permanent`),

  /** الحلقات المسندة إلى مستخدم. */
  halaqat: (id: number) =>
    api.get<{ data: { id: number; name: string; department: Department | null; isPrimary: number }[] }>(`/users/${id}/halaqat`),

  /** استبدال كامل لقائمة الحلقات المسندة. */
  assignHalaqat: (id: number, halaqaIds: number[]) =>
    api.put<{ data: { id: number; name: string }[] }>(`/users/${id}/halaqat`, { halaqaIds }),
};

/* ==================== شهادات وسبر الأوقاف ==================== */

/** سجلّات سبر الأوقاف — كلها محصورة بالمدير (الخادم يرد 403 لغيره). */
export const awqafApi = {
  /** meta.months يحمل كل الأشهر المسجَّلة، لا أشهر النتيجة المفلترة. */
  list: (params?: { month?: string; status?: AwqafStatus; halaqaId?: number }) =>
    api.get<{ data: AwqafRecord[]; meta: { months: string[]; pointsPerJuz: number } }>("/awqaf", params),

  get: (id: number) => api.get<{ data: AwqafRecord }>(`/awqaf/${id}`),

  create: (body: {
    studentId: number;
    examMonth: string;
    status?: AwqafStatus;
    /** جزء واحد على الأقل؛ النقاط عند النجاح 100 × عددها. */
    juzList: number[];
  }) => api.post<{ data: AwqafRecord }>("/awqaf", body),

  update: (
    id: number,
    body: Partial<{ status: AwqafStatus; examMonth: string; juzList: number[] }>
  ) => api.patch<{ data: AwqafRecord }>(`/awqaf/${id}`, body),

  /** حذف فعلي — السجل ليس مرجعاً لبيانات أخرى. */
  remove: (id: number) => api.delete<void>(`/awqaf/${id}`),
};

/* ==================== لوحة الإحصاءات ==================== */

/** تجميعات الإحصاءات الشاملة — للمدير وحده (الخادم يرد 403 لغيره). */
export const statisticsApi = {
  /**
   * `department` فلتر عرضٍ للمدير العام وحده؛ الخادم يتجاهله لمدير القسم
   * فيبقى مقيَّداً بقسمه. `undefined` = كل الأقسام.
   */
  dashboard: (department?: Department | null, period?: RecitationPeriod) =>
    api.get<{ data: StatisticsDashboard }>("/statistics/dashboard", {
      department: department ?? undefined,
      period,
    }),
};
