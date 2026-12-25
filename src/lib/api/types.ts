/** أنواع البيانات القادمة من API الأنيس. */

/** VIEWER: حساب شاشة العرض — لوحة الصدارة وحدها، للقراءة فقط. */
export type Role = "SUPER_ADMIN" | "ADMIN" | "SUPERVISOR" | "TEACHER" | "VIEWER";
export type AdminScope = "MOSQUE" | "SECTION";

export interface PublicMosque {
  id: number;
  name: string;
  slug: string;
  logoUrl: string | null;
  isActive: boolean;
}

export interface MosqueSummary extends PublicMosque {
  studentCount: number;
  userCount: number;
}

export interface MosqueSettings {
  attendancePresent: number;
  recitationExcellent: number;
  recitationGood: number;
  recitationNeeds: number;
  recitationMin: number;
  fajrPerPrayer: number;
  awqafPerJuz: number;
  assignmentDone: number;
  studentBoardEnabled: boolean;
  studentBoardPausedMessage: string;
  quickAddReasons: string[];
  quickDeductReasons: string[];
}

/**
 * أقسام المعهد — مفاتيح ثابتة، الترجمة في locales تحت departments.
 *
 * لا تخلطها بـ HALAQA_STAGES: تلك مرحلة دراسية وصفية، وهذه تقسيم إداري
 * يحدّد من يرى ماذا — والمكثفة لا مقابل لها في المراحل.
 *
 * دلالة `null` تختلف بين الحقلين:
 *   AuthUser.departments / StaffUser.departments (فارغة) ⇒ كل أقسام الجامع؛
 *     SUPER_ADMIN وحده يعبر إلى جوامع أخرى.
 *   Halaqa.department (null)                              ⇒ حلقة بلا قسم بعد،
 *     يراها مدير الجامع أو SUPER_ADMIN.
 *
 * ولا تلتبس الحالتان: أقسام الحساب قائمةٌ فارغُها أوسعُ نطاق، وقسم
 * الحلقة قيمةٌ مفردة فراغُها أضيقُه (لا يراها إلا المدير العام).
 */
export const DEPARTMENTS = ["PRIMARY", "MIDDLE_HIGH", "INTENSIVE"] as const;
export type Department = (typeof DEPARTMENTS)[number];
export type AttendanceStatus = "present" | "absent" | "late" | "excused";
export type RecitationType = "full" | "half" | "more" | "surah";
export type Rating = "excellent" | "good" | "needs";
export type PointKind = "manual" | "attendance" | "recitation" | "adjustment" | "awqaf" | "assignment" | "fajr";

export interface AuthUser {
  id: number;
  name: string;
  phone_number: string | null;
  country_code: string;
  role: Role;
  adminScope: AdminScope;
  mosqueId: number;
  mosque: {
    id: number;
    name: string;
    slug: string;
    logoUrl: string | null;
    isActive: boolean;
  };
  /**
   * أقسام الإداري.
   *
   * الفارغة = المعهد كلّه (المدير العام)، لا «بلا قسم» — راجع رأس
   * server/src/services/scope.ts. والمدرّس لا تعنيه: نطاقه حلقاته.
   */
  departments: Department[];
  /** حلقة المدرّس الافتراضية — null للمدير والمشرف (يريان الجميع). */
  halaqa_id: number | null;
  halaqa_name: string | null;
  /** كل حلقات المستخدم؛ فارغة للمدير والمشرف. */
  halaqat: { id: number; name: string }[];
}

/**
 * المرحلة الدراسية للحلقة — مفاتيح ثابتة، الترجمة في locales تحت halaqaStages.
 *
 * القيم تطابق أقسام المعهد الثلاثة واحدةً بواحدة (مع اختلاف حالة الأحرف:
 * المرحلة lowercase كبقية المفاتيح الوصفية، والقسم UPPERCASE كما يُخزَّن).
 * الإعدادي والثانوي قسم واحد في المعهد فمرحلة واحدة هنا — كانا مفصولين
 * قبل الترقية 013 وأُدمجا فيها.
 *
 * تبقى منفصلة عن DEPARTMENTS رغم التطابق: هذه وصفٌ للحلقة، وتلك تقرّر من
 * يراها (راجع accessibleHalaqaIds في الخادم). دمجُهما في حقل واحد يجعل
 * تعديلَ وصفٍ تغييراً في الصلاحيات.
 */
export const HALAQA_STAGES = ["primary", "middle_high", "intensive"] as const;
export type HalaqaStage = (typeof HALAQA_STAGES)[number];

export interface Halaqa {
  id: number;
  name: string;
  teacherId: number | null;
  teacher: string;
  stage: HalaqaStage | null;
  /** قسم الحلقة — null للحلقات التي لم تُسنَد بعد (لا يراها إلا المدير العام). */
  department: Department | null;
  scheduleTime: string | null;
  location: string | null;
  isActive: number;
  /** ترتيب العرض اليدوي — 0 يعني «لم يُرتَّب بعد» فيسقط إلى ترتيب الاسم. */
  sortOrder: number;
  students: number;
}

/**
 * طور الطالب — الترجمة في locales تحت studentStatuses.
 *
 * مستقلّ عن isActive: ذاك سجلٌّ أُلغي لخطأ إدخال، وهذا طالب أنهى دورته
 * وتبقى سجلاته التاريخية كاملة.
 */
export const STUDENT_STATUSES = ["active", "archived"] as const;
export type StudentStatus = (typeof STUDENT_STATUSES)[number];

export interface Student {
  id: number;
  code: string;
  name: string;
  halaqaId: number | null;
  halaqa: string;
  birthDate: string | null;
  studentPhone: string | null;
  parentPhone: string | null;
  avatarUrl: string | null;
  points: number;
  status: StudentStatus;
  isActive: number;
  createdAt: string;
  /** جامع الطالب — يُعرض اسمه في وضع «جميع الجوامع» للسوبر أدمن. */
  mosqueId?: number;
  mosqueName?: string;
}

export interface StudentProfile extends Student {
  passed_awqaf_count: number;
}

export interface HalaqaStudent {
  id: number;
  code: string;
  name: string;
  points: number;
  avatarUrl: string | null;
  lastRecitation: string | null;
  lastPage: number | null;
}

export interface StudentStats {
  attendance: { sessions: number; attended: number; rate: number };
  recitations: { total: number; excellent: number; lastDate: string | null };
}

export interface PointTransaction {
  id: number;
  delta: number;
  reason: string | null;
  kind: PointKind;
  referenceId: number | null;
  createdAt: string;
  createdBy: string;
}

export interface AttendanceEntry {
  id: number;
  studentId: number;
  name: string;
  code: string;
  avatarUrl: string | null;
  status: AttendanceStatus;
}

export interface AttendanceSession {
  id: number;
  halaqaId: number;
  halaqa: string;
  date: string;
  teacherStatus: "present" | "absent";
  notes: string | null;
  students: AttendanceEntry[];
}

export interface AttendanceSheet {
  halaqa: { id: number; name: string; teacher: string };
  date: string;
  sessionId: number | null;
  teacherStatus: "present" | "absent";
  notes: string | null;
  recorded: boolean;
  students: {
    id: number;
    code: string;
    name: string;
    avatarUrl: string | null;
    status: AttendanceStatus;
  }[];
}

/* ==================== المقرَّرات (الواجبات) ==================== */

/**
 * ورقة مقرَّر اليوم لحلقة — لقسم المكثفة وحده.
 *
 * مقرَّر واحد لكل حلقة في اليوم (قيد UNIQUE على الخادم)، فالورقة تحرّره
 * إن وُجد وتنشئه إن لم يوجد — كورقة الحضور تماماً.
 */
export interface AssignmentSheet {
  halaqa: { id: number; name: string; teacher: string };
  date: string;
  /** null = لم يُكتب مقرَّر لهذا اليوم بعد. */
  assignmentId: number | null;
  /** عنوان المقرَّر، أو "" إن لم يوجد. */
  title: string;
  recorded: boolean;
  /**
   * نقاط الإنجاز الواحد كما يقرّرها الخادم.
   *
   * تُقرأ ولا تُكتب في الواجهة: رقمٌ مثبّت في نصّ الصفحة يصير كذباً صامتاً
   * لحظة تغيير POINTS_ASSIGNMENT في الخادم.
   */
  pointsPerCompletion: number;
  students: AssignmentStudent[];
}

export interface AssignmentStudent {
  id: number;
  code: string;
  name: string;
  avatarUrl: string | null;
  /**
   * معرّف صفّ الإنجاز — وجوده (لا قيمته) هو حالة "أنجز".
   * null = لم يُنجز.
   */
  completedId: number | null;
}

/**
 * سجلّ مقرَّر ليوم مضى، بمنجِزيه — تغذّي صفحة "سجل المقرَّرات".
 *
 * `students` هنا المنجِزون وحدهم، خلافاً لـ AssignmentSheet التي تحمل
 * طلاب الحلقة كلّهم: تلك ورقةُ تسجيلٍ تحتاج غير المنجِز ليُؤشَّر عليه،
 * وهذه عرضُ ما جرى.
 */
export interface AssignmentRecord {
  id: number;
  halaqaId: number;
  halaqa: string;
  title: string;
  date: string;
  students: {
    id: number;
    studentId: number;
    name: string;
    code: string;
    avatarUrl: string | null;
  }[];
}

export interface Recitation {
  id: number;
  studentId: number;
  studentName: string;
  studentAvatarUrl: string | null;
  halaqaId: number | null;
  halaqa: string;
  type: RecitationType;
  pageNumber: number;
  toPage: number | null;
  verse: number | null;
  pageCompleted: number;
  /** رقم السورة عند التسميع بالسور (جزء عمّ)، أو null للتسميع بالصفحة. */
  surahNumber: number | null;
  rating: Rating;
  notes: string | null;
  recitedAt: string;
  recordedBy: string;
  createdAt: string;
}

export interface LeaderboardRow {
  id: number;
  name: string;
  avatarUrl: string | null;
  group: string;
  points: number;
  /** نسبة الحضور المئوية. */
  attendance: number;
  /** أيام حضره فعلاً، من أصل أيام الدوام المسجَّلة له. */
  attendedDays: number;
  totalDays: number;
  /** مجموع الصفحات المسمّعة (السورة بوزنها من جزء عمّ، ونصف الصفحة 0.5). */
  recitationPages: number;
  recitationCount: number;
  rank: number;
}

export interface FajrAttendanceStudent {
  id: number;
  name: string;
  code: string;
  avatarUrl: string | null;
  halaqaId: number;
  halaqa: string;
  halaqaSortOrder: number;
  prayed: boolean;
  canEdit?: boolean;
}

export interface FajrLeaderboardRow {
  id: number;
  name: string;
  avatarUrl: string | null;
  halaqa: string;
  points: number;
  totalFajr: number;
  currentStreak: number;
  prayedToday: boolean;
  rankTitle: string;
  recitationPages: number;
  recitationCount: number;
  assignmentCount: number;
  awqaf_count: number;
  attendance: number;
  attendedDays: number;
  totalDays: number;
  rank: number;
}

export interface FajrLeaderboardData {
  paused: false;
  mosque: PublicMosque;
  data: FajrLeaderboardRow[];
  meta: {
    date: string;
    totalFajr: number;
    fajrTodayCount: number;
    totalStudentsCount: number;
  };
}

export interface FajrLeaderboardPaused {
  paused: true;
  message: string;
}

export interface DashboardStats {
  date: string;
  /*
   * أرقام البطاقات اختيارية: الخادم يحجبها عن المشرف (دوره المتابعة
   * اليومية لا الإحصاء العام)، فلا تصل في ردّه أصلاً.
   */
  halaqat?: number;
  students?: number;
  halaqatRecordedToday?: number;
  attendanceRate?: number;
  presentToday?: number;
  /** مجموع صفحات اليوم لا عدد سجلّات التسميع؛ قد يكون كسرياً (نصف صفحة = 0.5). */
  recitationPagesToday?: number;
  /** آخر النشاطات: متابعة تشغيلية، تصل لكل الأدوار ضمن نطاقها. */
  recentActivity: { kind: string; student: string; at: string; detail: string }[];
}

export interface Paged<T> {
  data: T[];
  meta: { total: number; limit: number; offset: number };
}

/** صف في دليل الكادر — يُعاد من /api/users (للمدير وحده). */
/** سطر طالب في تقرير اليوم: حضوره، ما سمّعه، ونقاط يومه. */
export interface DailyReportStudent {
  id: number;
  name: string;
  /** null = لم تُسجَّل جلسة حضور لهذا اليوم بعد. */
  status: AttendanceStatus | null;
  points: number;
  /** نقاط المشاركة اليدوية الممنوحة اليوم (من "نقاط سريعة"). */
  participation: number;
  /** حركات تلك النقاط بأسبابها، لتُعرض مع المجموع لا مجرّدةً منه. */
  participationEntries: { studentId: number; delta: number; reason: string | null }[];
  recitations: {
    studentId: number;
    type: RecitationType;
    pageNumber: number;
    toPage: number | null;
    surahNumber: number | null;
    rating: Rating;
  }[];
  /**
   * عنوان المقرَّر الذي أنجزه الطالب اليوم، أو null إن لم يُنجز (أو لم
   * يُكتب مقرَّر أصلاً). عمودٌ واحد بسيط لأن مقرَّر اليوم واحد بقيد
   * UNIQUE على الخادم.
   */
  assignment: string | null;
}

export interface DailyReport {
  /**
   * القسم يصل مع الحلقة لا يُستنتج في الواجهة: عليه يتوقّف ظهور عمود
   * "المقرَّرات" — وهو ميزة خاصّة بـ INTENSIVE.
   */
  halaqa: { id: number; name: string; teacher: string; department: Department | null };
  date: string;
  /** هل سُجّل حضور هذا اليوم؟ */
  recorded: boolean;
  students: DailyReportStudent[];
}

export interface StaffUser {
  id: number;
  name: string;
  role: Role;
  adminScope: AdminScope;
  /**
   * أقسام الحساب (علاقة متعدّد إلى متعدّد منذ الترقية 017).
   * الفارغة = نطاق المعهد كلّه (مدير عام)، لا «بلا قسم».
   */
  departments: Department[];
  isActive: number;
  createdAt: string;
  hasPassword: number;
  halaqatCount: number;
  halaqatNames: string | null;
}

/* ==================== شهادات وسبر الأوقاف ==================== */

/** حالة الطالب في دورة سبر الأوقاف — الترجمة في locales تحت awqafStatuses. */
export const AWQAF_STATUSES = ["nominated", "passed", "failed"] as const;
export type AwqafStatus = (typeof AWQAF_STATUSES)[number];

export interface AwqafRecord {
  id: number;
  studentId: number;
  studentName: string;
  studentCode: string;
  studentAvatarUrl: string | null;
  halaqaId: number | null;
  halaqa: string;
  /** شهر السبر بصيغة YYYY-MM. */
  examMonth: string;
  status: AwqafStatus;
  /** أصغر الأجزاء المُختبَرة 1..30. null في السجلّات السابقة لإضافة الحقل. */
  juz: number | null;
  /** كل أجزاء الترشيح مرتّبة — ينجح فيها الطالب معاً أو يرسب معاً. */
  juzList: number[];
  /** عدد الأجزاء (0 في السجلّات القديمة جداً بلا جزء). */
  juzCount: number;
  /** النقاط الممنوحة لكل جزء في الجامع وقت عرض السجل. */
  pointsPerJuz: number;
  /** نقاط النجاح لهذا السجلّ. */
  points: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  mosqueId?: number;
  mosqueName?: string;
}

/* ==================== لوحة الإحصاءات ==================== */

/** نقطة في السلسلة الشهرية للتسميع. الشهر بصيغة YYYY-MM. */
/** حبيبة سلسلة التسميع في صفحة الإحصاءات. */
export type RecitationPeriod = "monthly" | "daily";

export interface RecitationPoint {
  /** 'YYYY-MM' في العرض الشهري و'YYYY-MM-DD' في اليومي. */
  bucket: string;
  /** الصفحات محسوبة بأوزان جزء عمّ ونصف الصفحة — نفس قاعدة لوحة الصدارة. */
  pages: number;
  count: number;
}

/** نقطة على مخطّط الحضور — يوم دوام أو شهر دوام وقع فعلاً. */
export interface AttendancePoint {
  /** 'YYYY-MM' في العرض الشهري و'YYYY-MM-DD' في اليومي. */
  bucket: string;
  /** حاضر أو متأخّر — نفس تعريف لوحة الصدارة. */
  attended: number;
  absent: number;
  excused: number;
  /** المسجَّلون في جلسات ذلك اليوم/الشهر. */
  total: number;
  /** نسبة مئوية صحيحة (0–100)، محسوبة على الخادم. */
  rate: number;
}

export interface AwqafPeriodStats {
  passed: number;
  nominated: number;
  failed: number;
  total: number;
}

export interface StatisticsDashboard {
  totals: {
    recitationPages: number;
    recitationCount: number;
    /** أيام سُجّلت فيها جلسة حضور واحدة على الأقل. */
    attendanceDays: number;
    attendanceSessions: number;
    awqafPassed: number;
    awqafTotal: number;
    students: number;
    halaqat: number;
  };
  /**
   * سلسلة التسميع بالحبيبة المطلوبة، متّصلة زمنياً: الفجوات تُملأ بأصفار
   * فلا ينقطع الخطّ. الحبيبة يعيدها الخادم فلا تُستنتج من شكل المفتاح،
   * واليومي محصور بنافذة الأيام الأخيرة.
   */
  recitationSeries: {
    period: RecitationPeriod;
    points: RecitationPoint[];
  };
  /**
   * سلسلة الحضور بنفس حبيبة التسميع.
   *
   * لا تُملأ فجواتها: كل نقطة يومُ دوامٍ أو شهرُ دوامٍ سُجّلت فيه جلسة
   * فعلاً، فالعطل لا تدخل المحور أصفاراً.
   */
  attendanceSeries: {
    period: RecitationPeriod;
    points: AttendancePoint[];
  };
  awqafStats: {
    /** أشهر السبر المسجّلة فقط — لا تُملأ الفجوات (السبر واقعة متقطّعة). */
    byMonth: (AwqafPeriodStats & { month: string })[];
    byYear: (AwqafPeriodStats & { year: string })[];
  };
}
