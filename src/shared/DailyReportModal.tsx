import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { FaTimes, FaWhatsapp, FaDownload } from "react-icons/fa";
import { ClipboardList, UsersRound } from "lucide-react";
import { toPng } from "html-to-image";
import logo from "../assets/logo.png";
import backgroundPattern from "../assets/background.jpg";
import { reportsApi } from "../lib/api";
import { qk } from "../lib/api/queryKeys";
import { useHalaqat } from "../lib/api/hooks";
import { useCurrentHalaqa } from "../lib/api/useCurrentHalaqa";
import type { DailyReport, DailyReportStudent } from "../lib/api/types";
import { surahName } from "../lib/quran/surahs";
import { formatDate, todayLocal } from "../lib/format/date";
import { ErrorState, LoadingState } from "./QueryState";

/**
 * الشعار والزخرفة مُحمَّلان سلفاً: الالتقاط لا ينتظر الشبكة، فصورة لم
 * تكتمل تخرج بترويسة فارغة أو ورقة بلا زخرفة.
 *
 * المحاولة مخزَّنة لا نتيجتها: الملفّان كبيران نسبياً، فإن فشل فكّهما مرة
 * (شبكة متقطّعة) أُعيدت المحاولة عند التصدير التالي بدل تثبيت الفشل.
 */
let assetsPromise: Promise<boolean> | null = null;

const loadAssets = (): Promise<boolean> => {
  if (!assetsPromise) {
    assetsPromise = (async () => {
      try {
        await Promise.all(
          [logo, backgroundPattern].map(async (src) => {
            const image = new Image();
            image.src = src;
            await image.decode();
          })
        );
        return true;
      } catch {
        // الصورتان زينة لا أكثر — فشل تحميلهما لا يمنع التصدير
        assetsPromise = null;
        return false;
      }
    })();
  }
  return assetsPromise;
};

// بدء التحميل فور استيراد الوحدة، قبل أن يفتح المستخدم النافذة.
void loadAssets();

/**
 * عرض ورقة A4 بدقة 96dpi — عرض الصورة المصدَّرة دائماً.
 *
 * العرض وحده ثابت؛ الارتفاع يتبع المحتوى بحدّ أدنى ارتفاع A4، فالحلقة
 * الصغيرة تخرج بورقة كاملة والكبيرة تطول بدل أن تُقصّ أو يصغر خطها.
 */
const A4_WIDTH = 794;
const A4_MIN_HEIGHT = 1123;
/** هامش الورقة من كل جهة. */
const A4_PADDING = 32;
/** عرض محتوى الورقة داخل الهوامش. */
const CONTENT_WIDTH = A4_WIDTH - A4_PADDING * 2;

/**
 * تقرير اليوم لحلقة واحدة، جاهزاً للإرسال إلى مجموعة الأهالي.
 *
 * البيانات كلها من نداء واحد (reports/halaqat/:id/daily) فلا تتفرّق
 * الحالة بين الحضور والتسميع والنقاط.
 */
export default function DailyReportModal({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();

  const current = useCurrentHalaqa();
  const groups = useHalaqat();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const [halaqaId, setHalaqaId] = useState<number | "">(current.halaqaId ?? "");
  const today = todayLocal();
  const [date, setDate] = useState(today);
  const validDate = date.length === 10 && date <= today;

  const report = useQuery({
    queryKey: qk.reports.dailyHalaqa(Number(halaqaId), date),
    queryFn: () => reportsApi.dailyHalaqa(Number(halaqaId), date),
    select: (res) => res.data,
    enabled: halaqaId !== "" && validDate,
  });

  /** ورقة التصدير المخفية — هي وحدها ما يُلتقط. */
  const exportRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);

  /** اسم ملف آمن: يُبقي الحروف والأرقام والمسافات فقط، ويذكر الحلقة والتاريخ. */
  const fileName = (halaqa: string) =>
    `${halaqa.replace(/[^\p{L}\p{N} _-]/gu, "-").trim() || "report"}-${date}.png`;

  /**
   * تصدير ورقة التقرير صورةً وتنزيلها.
   *
   * تُلتقط الحاوية المخفية لا نافذة العرض: النافذة تمرّر عمودياً،
   * فكان الالتقاط يخرج مقصوصاً بأشرطة تمرير وبعدد طلاب ناقص. الحاوية
   * المخفية بلا overflow ولا ارتفاع أقصى، فتضم الطلاب كلهم.
   *
   * بلا `transform: scale` إطلاقاً: التحجيم مع محتوى RTL يفسد إحداثيات
   * getBoundingClientRect التي تبني عليها المكتبة، فتخرج الصورة مقصوصة
   * أفقياً. بدلاً منه عرض ثابت وارتفاع حرّ يتبع المحتوى (لقطة طويلة)،
   * فلا حاجة إلى تصغير أصلاً ولا يصغر الخط عن حدّ القراءة.
   *
   * html-to-image يرسم العنصر عبر foreignObject فيحترم CSS كما هو
   * (بما فيه ألوان Tailwind بصيغة oklch)، وpixelRatio 2 يعطي وضوحاً
   * كافياً للقراءة على الجوال.
   */
  const downloadImage = async (halaqa: string) => {
    if (exporting) return null;

    // الورقة تُركَّب الآن: التركيب يسبق الالتقاط، فننتظر دورة رسم كاملة
    // ثم مهلة قصيرة ليكتمل بناء العنصر وتحميل خطوطه.
    setExportFailed(false);
    setExporting(true);
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    await new Promise((resolve) => setTimeout(resolve, 120));
    await document.fonts?.ready;
    await loadAssets();

    const node = exportRef.current;
    if (!node) {
      setExporting(false);
      return null;
    }

    try {
      // العرض وحده يُمرَّر؛ الارتفاع يأخذه العنصر من محتواه الفعلي
      const dataUrl = await toPng(node, {
        width: A4_WIDTH,
        pixelRatio: 2,
        style: { opacity: "1" },
        backgroundColor: "#ffffff",
        cacheBust: true,
      });

      const link = document.createElement("a");
      link.href = dataUrl;
      link.download = fileName(halaqa);
      link.click();

      return dataUrl;
    } catch {
      setExportFailed(true);
      return null;
    } finally {
      setExporting(false);
    }
  };

  /**
   * المشاركة = تنزيل الصورة ثم فتح واتساب ليرفقها المستخدم يدوياً.
   * لا يُمرَّر أي نص في الرابط: الويب لا يسمح بإرفاق ملف برمجياً.
   */
  const shareOnWhatsApp = async (halaqa: string) => {
    const image = await downloadImage(halaqa);
    if (!image) return;

    const isMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
    window.open(isMobile ? "whatsapp://send" : "https://web.whatsapp.com/", "_blank");
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-labelledby="daily-report-heading"
      className="m-auto max-h-none w-[calc(100%-1rem)] max-w-3xl overflow-visible rounded-2xl bg-transparent text-gray-900 shadow-2xl backdrop:bg-black/50 dark:text-gray-100"
      onCancel={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        className="surface flex max-h-[calc(100dvh-1.5rem)] flex-col gap-3 overflow-y-auto overscroll-contain p-3 sm:gap-4 sm:p-5"
      >
        <header className="flex shrink-0 items-center gap-2">
          <span className="grid size-10 place-items-center rounded-xl bg-emerald-50 accent dark:bg-emerald-900/40">
            <ClipboardList aria-hidden="true" className="size-5" />
          </span>
          <h2 id="daily-report-heading" className="flex-1 text-lg font-bold">
            {t(date === today ? "dailyReport.title" : "dailyReport.sheetBadge")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.cancel")}
            className="grid size-11 cursor-pointer place-items-center rounded-xl text-gray-500 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-dark-light"
          >
            <FaTimes />
          </button>
        </header>

        <div className="flex shrink-0 gap-2 text-sm font-semibold sm:gap-3" onChange={() => setExportFailed(false)}>
          {current.showHalaqaPicker && (
            <label className="grid min-w-0 flex-1 gap-1">
              {t("attendancePage.halaqaLabel")}
              <select
                value={halaqaId}
                disabled={exporting || groups.isPending}
                onChange={(e) => setHalaqaId(e.target.value === "" ? "" : Number(e.target.value))}
                className="form-field w-full px-2 font-normal sm:px-3"
              >
                <option value="">{t("dailyReport.chooseHalaqa")}</option>
                {groups.data?.map((halaqa) => (
                  <option key={halaqa.id} value={halaqa.id}>{halaqa.name}</option>
                ))}
              </select>
            </label>
          )}
          <label className="grid w-36 shrink-0 gap-1 only:w-full min-[360px]:w-40 sm:w-48">
            {t("attendancePage.date")}
            <input
              type="date"
              dir="ltr"
              required
              max={today}
              value={date}
              disabled={exporting}
              onChange={(e) => setDate(e.target.value)}
              className="form-field w-full px-2 font-normal tabular-nums sm:px-3"
            />
          </label>
        </div>

        {!validDate ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">{t("dailyReport.invalidDate")}</p>
        ) : current.showHalaqaPicker && groups.isError ? (
          <ErrorState error={groups.error} onRetry={() => void groups.refetch()} />
        ) : current.showHalaqaPicker && groups.isPending ? (
          <LoadingState />
        ) : halaqaId === "" ? (
          <div className="grid justify-items-center gap-2 rounded-xl border border-dashed border-emerald-200 bg-emerald-50/50 px-4 py-8 text-center dark:border-emerald-700 dark:bg-emerald-950/30">
            <span className="mb-1 grid size-12 place-items-center rounded-full bg-emerald-100 accent dark:bg-emerald-900">
              <UsersRound aria-hidden="true" className="size-6" />
            </span>
            <h3 className="font-bold">{t(groups.data?.length ? "dailyReport.emptyTitle" : "halaqaGroups.empty")}</h3>
            {!!groups.data?.length && (
              <p className="max-w-xs text-sm leading-relaxed text-gray-600 dark:text-gray-300">{t("dailyReport.emptyHint")}</p>
            )}
          </div>
        ) : report.isPending ? (
          <LoadingState />
        ) : report.isError ? (
          <ErrorState error={report.error} onRetry={() => void report.refetch()} />
        ) : (
          <>
            <div
              key={`${halaqaId}-${date}`}
              className="min-h-44 max-h-[52dvh] overflow-y-auto overscroll-contain rounded-xl border border-gray-200 dark:border-white/15"
            >
              {!report.data.recorded && (
                <p className="bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 dark:bg-amber-900/20 dark:text-amber-300">
                  {t("dailyReport.notRecorded")}
                </p>
              )}
              <ReportSheet data={report.data} />
            </div>

            {/* تبقى الورقة داخل الشاشة للقياس وتظهر فقط في نسخة toPng. */}
            {exporting && (
              <div
                aria-hidden
                // dir="ltr" مقصود: html-to-image يلتقط انطلاقاً من (0,0)
                // يساراً، وحاوية RTL تزيح المحتوى يميناً فتخرج الصورة
                // مقصوصة على آخر عمود. الاتجاه العربي يعود في الداخل.
                dir="ltr"
                className="pointer-events-none fixed opacity-0"
                style={{
                  top: 0,
                  left: 0,
                  width: `${A4_WIDTH}px`,
                  // الارتفاع حرّ: ورقة كاملة للحلقة الصغيرة، وأطول للكبيرة
                  minHeight: `${A4_MIN_HEIGHT}px`,
                  height: "auto",
                  padding: `${A4_PADDING}px`,
                  // الزخرفة خلفية الورقة كاملة، وفوقها حجاب داكن خفيف يعمّق لونها
                  // ويبرز بطاقاتها البيضاء. مكتوبة صراحةً لا بفئات Tailwind: تدرّجات v4
                  // تُبنى بمتغيّرات CSS قد لا تنتقل سليمة إلى foreignObject
                  backgroundColor: "#ffffff",
                  backgroundImage: `linear-gradient(rgba(0, 0, 0, 0.08), rgba(0, 0, 0, 0.08)), url(${backgroundPattern})`,
                  backgroundSize: "cover, cover",
                  backgroundPosition: "center, center",
                  backgroundRepeat: "no-repeat, no-repeat",
                }}
                ref={exportRef}
              >
                <div
                  dir={i18n.language === "ar" ? "rtl" : "ltr"}
                  style={{ width: `${CONTENT_WIDTH}px`, position: "relative", zIndex: 10 }}
                >
                  <ReportSheet data={report.data} print />
                </div>
              </div>
            )}

            {exportFailed ? (
              <p role="alert" className="text-center text-sm text-red-700 dark:text-red-300">{t("dailyReport.imageFailed")}</p>
            ) : (
              <p className="text-center text-xs leading-relaxed text-gray-600 dark:text-gray-300">
                {t("dailyReport.shareNotice")}
              </p>
            )}

            <div className="grid shrink-0 grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
              <button
                type="button"
                onClick={() => void downloadImage(report.data.halaqa.name)}
                disabled={exporting}
                className="btn-secondary"
              >
                {exporting ? <Spinner /> : <FaDownload />}
                {exporting ? t("dailyReport.preparing") : t("dailyReport.downloadImage")}
              </button>
              <button
                type="button"
                onClick={() => void shareOnWhatsApp(report.data.halaqa.name)}
                disabled={exporting}
                className="btn-primary"
              >
                {exporting ? <Spinner /> : <FaWhatsapp className="text-lg" />}
                {exporting ? t("dailyReport.preparing") : t("dailyReport.share")}
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>,
    document.body
  );
}

/** دوّارة صغيرة تُظهر أن التقاط الصورة جارٍ. */
function Spinner() {
  return (
    <span
      aria-hidden
      className="size-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  );
}

/* ================= ورقة المتابعة ================= */

/**
 * الجدول نفسه للمعاينة والتصدير. تتكيّف المعاينة مع الجوال والثيم،
 * وتبقى ورقة الصورة بعرض ثابت وخلفية بيضاء.
 */
function ReportSheet({ data, print }: { data: DailyReport; print?: boolean }) {
  const { t, i18n } = useTranslation();

  const describeRecitation = (student: DailyReportStudent) =>
    student.recitations
      .map((r) => {
        const surah = surahName(r.surahNumber);
        if (surah) return t("dailyReport.surah", { surah });
        if (r.type === "more" && r.toPage)
          return t("dailyReport.pageRange", { from: r.pageNumber, to: r.toPage });
        return t("dailyReport.page", { page: r.pageNumber });
      })
      .join(" + ");

  /**
   * أسباب حركات النقاط اليدوية لليوم، مدموجة بفاصل واحد.
   *
   * الحركة بلا سبب تُتجاهَل لا تُعرض فارغة، والسبب المكرَّر يُذكر مرة
   * واحدة (مكافأتان بالسبب نفسه لا تعنيان سطرين). ومع أكثر من حركة
   * تُذكر قيمة كل واحدة قبل سببها كي يُعرف مصدر المجموع.
   */
  const describeReasons = (student: DailyReportStudent) => {
    const entries = (student.participationEntries ?? []).filter((e) => e.reason?.trim());
    if (entries.length === 0) return "";

    const parts = entries.map((entry) =>
      entries.length > 1
        ? `${entry.delta > 0 ? "+" : "−"}${Math.abs(entry.delta)} ${entry.reason!.trim()}`
        : entry.reason!.trim()
    );
    return [...new Set(parts)].join(" · ");
  };

  /**
   * عمود المقرَّرات لحلقات المكثفة وحدها.
   *
   * القسم يُقرأ من الحلقة كما وصلت من الخادم، لا يُستنتج من وجود مقرَّر
   * في البيانات: الحلقة المكثفة التي لم يُكتب لها مقرَّر اليوم يجب أن
   * يظهر عمودها بشُرَط فارغة — فغيابه يقول "لا مقرَّرات هنا" بينما
   * الحقيقة "لم يُسجَّل بعد".
   */
  const showAssignments = data.halaqa.department === "INTENSIVE";
  const columns = [
    { key: "student", width: showAssignments ? 20 : 24 },
    { key: "attendance", width: showAssignments ? 14 : 16 },
    { key: "participation", width: showAssignments ? 16 : 20 },
    { key: "recitation", width: showAssignments ? 20 : 26 },
    ...(showAssignments ? [{ key: "assignments", width: 18 }] : []),
    { key: "points", width: showAssignments ? 12 : 14 },
  ];

  const statusChip = (status: DailyReportStudent["status"]) => {
    if (!status) return "bg-gray-100 text-gray-600";
    if (status === "present") return "bg-emerald-100 text-emerald-800";
    if (status === "late") return "bg-amber-100 text-amber-800";
    if (status === "excused") return "bg-sky-100 text-sky-800";
    return "bg-red-100 text-red-800";
  };

  const muted = print ? "text-gray-500" : "text-gray-600 dark:text-gray-300";

  return (
    <div className={`w-full wrap-anywhere ${print ? "text-gray-800" : ""}`} dir={i18n.language === "ar" ? "rtl" : "ltr"}>
      {/*
        في التصدير الترويسة وثيقة رسمية: بطاقة بيضاء بشريط أخضر على حرفها،
        الشعار في صدر السطر (يمين العربية) والعنوان موسّطاً إلى جانبه، وتحته
        شارة نوع التقرير. على الشاشة تبقى الترويسة نصّاً موسّطاً بلا شعار.
      */}
      <div
        className={
          print
            ? "relative flex items-center gap-5 overflow-hidden rounded-2xl border border-gray-200/80 bg-white/95 px-6 py-5 shadow-sm"
            : "border-b border-gray-200 bg-emerald-50/60 px-3 py-2.5 text-center dark:border-white/10 dark:bg-emerald-950/30"
        }
      >
        {print && (
          <>
            {/* الشريط الأخضر: يسار البطاقة فيزيائياً في الاتجاهين معاً */}
            <span
              aria-hidden
              className="absolute bottom-4 left-0 top-4 w-1.5 rounded-full bg-primary"
            />
            <div className="shrink-0 rounded-xl border border-gray-200 bg-white p-2">
              <img
                src={logo}
                alt=""
                style={{ height: "84px", width: "auto", objectFit: "contain", display: "block" }}
              />
            </div>
          </>
        )}

        <div className={print ? "min-w-0 flex-1 text-center" : ""}>
          <p
            className={`font-bold ${print ? "text-2xl text-[#1f2d3d]" : "text-base accent"}`}
          >
            {print
              ? t("dailyReport.sheetHeading", { halaqa: data.halaqa.name })
              : t("dailyReport.sheetTitle", { halaqa: data.halaqa.name })}
          </p>

          {/* المعلّم ثم التاريخ ثم العدد: أهمّها أولاً في اتجاه القراءة */}
          <p className={`mt-1 ${muted} ${print ? "text-sm" : "text-xs leading-relaxed"}`}>
            {[
              data.halaqa.teacher || null,
              formatDate(data.date, i18n.language),
              t("dailyReport.studentCount", { count: data.students.length }),
            ]
              .filter(Boolean)
              .join("   ·   ")}
          </p>

          {print && (
            <span className="mt-2.5 inline-block rounded-full bg-emerald-100/90 px-4 py-1 text-xs font-bold text-emerald-800">
              {t("dailyReport.sheetBadge")}
            </span>
          )}
        </div>
      </div>

      <div className={print ? "mt-4 overflow-hidden rounded-2xl border border-gray-200/80 shadow-sm" : ""}>
        <table
          className={`w-full table-fixed border-collapse text-center tabular-nums ${
            print
              ? "text-xs [&_td]:border [&_td]:border-gray-100 [&_td]:px-2 [&_td]:py-1.5"
              : "report-preview text-sm"
          }`}
        >
          <colgroup>
            {columns.map(({ key, width }) => <col key={key} style={{ width: `${width}%` }} />)}
          </colgroup>
          <thead className={print ? "bg-[#243447] text-white" : "bg-gray-100 text-gray-700 sm:sticky sm:top-0 dark:bg-dark-light dark:text-white"}>
            <tr>
              {columns.map(({ key }) => (
                <th key={key} scope="col" className="px-1.5 py-2 text-xs font-bold first:text-start">
                  {t(`dailyReport.columns.${key}`)}
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {data.students.map((student, index) => {
              const recitation = describeRecitation(student);
              const ratings = [...new Set(student.recitations.map((r) => r.rating))];
              const reasons = describeReasons(student);

              return (
                <tr
                  key={student.id}
                  // في التصدير خلفيات شبه معتمة: الزخرفة تظهر خلفها بخفوت
                  // والنص يبقى مقروءاً فوقها
                  className={
                    print
                      ? index % 2 ? "bg-gray-50/90" : "bg-white/90"
                      : "even:bg-gray-50 dark:even:bg-white/5"
                  }
                >
                  <td className="text-start font-bold">
                    {student.name}
                  </td>

                  <td>
                    <span
                      className={`inline-block max-w-full rounded-full px-2 py-0.5 text-xs font-bold ${statusChip(student.status)}`}
                    >
                      {student.status
                        ? t(`attendanceStatus.${student.status}`)
                        : t("dailyReport.noStatus")}
                    </span>
                  </td>

                  {/*
                    العمود يجمع حركات النقاط اليدوية لليوم، وهي
                    مكافآت وحسومات معاً. الشرط `> 0` وحده كان يُخفي
                    الحسم فيصل التقرير إلى الأهالي ناقصاً، فنعرض
                    الإشارتين ونميّزهما باللون.
                  */}
                  <td data-label={t("dailyReport.columns.participation")}>
                    <div>
                      {student.participation > 0 ? (
                        <bdi dir="ltr" className={`font-bold text-emerald-700 ${print ? "" : "dark:text-emerald-300"}`}>+{student.participation}</bdi>
                      ) : student.participation < 0 ? (
                        <bdi dir="ltr" className={`font-bold text-red-700 ${print ? "" : "dark:text-red-300"}`}>−{Math.abs(student.participation)}</bdi>
                      ) : (
                        <span className={muted}>{t("common.none")}</span>
                      )}
                      {reasons && (
                        <span className={`mt-0.5 block leading-snug ${print ? "text-[10px]" : "text-xs"} ${muted}`}>{reasons}</span>
                      )}
                    </div>
                  </td>

                  <td data-label={t("dailyReport.columns.recitation")}>
                    {recitation ? (
                      <span>
                        {recitation}
                        {ratings.length > 0 && (
                          <span className={`text-xs ${muted}`}>
                            {" · "}
                            {ratings
                              .map((rating) =>
                                t(
                                  `recitationRegistration.ratings.${rating === "needs" ? "average" : rating}`
                                )
                              )
                              .join(" / ")}
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className={muted}>{t("dailyReport.noRecitation")}</span>
                    )}
                  </td>

                  {/*
                    المقرَّر: شارة خضراء بعنوانه إن أنجزه، وشرطة رمادية إن
                    لم يُنجز. العنوان لا كلمة "أنجز" وحدها: وليّ الأمر
                    يقرأ الورقة بلا سياق، و"أنجز المقرَّر" بلا ذكر ما هو
                    لا يقول له شيئاً.
                  */}
                  {showAssignments && (
                    <td data-label={t("dailyReport.columns.assignments")}>
                      {student.assignment ? (
                        <span className="inline-block max-w-full rounded-lg bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-900">
                          {student.assignment}
                        </span>
                      ) : (
                        <span className={muted}>{t("common.none")}</span>
                      )}
                    </td>
                  )}
                  <td data-label={t("dailyReport.columns.points")}>
                    <bdi dir="ltr" className="font-bold">{student.points}</bdi>
                  </td>
                </tr>
              );
            })}

            {data.students.length === 0 && (
              <tr>
                <td colSpan={columns.length} className={`col-span-full px-3 py-10 text-center text-sm ${muted}`}>
                  {t("allStudents.noStudents")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* دعاء الختام: يقفل الورقة كوثيقة، ولا محلّ له في معاينة الشاشة */}
      {print && (
        <p className="mt-5 text-center text-sm font-bold text-gray-600">
          {t("dailyReport.sheetFooter")}
        </p>
      )}
    </div>
  );
}
