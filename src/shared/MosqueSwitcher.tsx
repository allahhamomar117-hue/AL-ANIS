import { useTranslation } from "react-i18next";
import { FaBuilding } from "react-icons/fa";
import { useAuth } from "../context/authContext";

/**
 * مبدّل الجوامع — للسوبر أدمن وحده.
 *
 * «جميع الجوامع» عرضٌ مجمّع للقراءة (الإحصاءات والطلاب والأوقاف)، وأي
 * جامع من القائمة يصير نطاق كل القراءات والكتابات (?mosqueId=<id>).
 * تبديل الاختيار يُبطل كل الاستعلامات (selectMosque) فتتحدّث الصفحة.
 */
export default function MosqueSwitcher({ topClass }: { topClass: string }) {
  const { t } = useTranslation();
  const { isSuperAdmin, isAllMosques, mosques, user, selectMosque } = useAuth();
  if (!isSuperAdmin) return null;

  const value = isAllMosques ? "all" : String(user?.mosque.id ?? "");

  return (
    <div
      className={`fixed ${topClass} left-0 z-40 flex h-12 w-full items-center gap-3 border-b border-emerald-900/10 bg-emerald-50/95 px-4 text-sm backdrop-blur-md dark:border-gray-700 dark:bg-gray-900/95`}
    >
      <label className="flex min-w-0 items-center gap-2">
        <FaBuilding className="shrink-0 text-emerald-700 dark:text-emerald-300" />
        <span className="shrink-0 font-semibold text-gray-700 dark:text-gray-200">
          {t("mosqueSwitcher.label")}
        </span>
        <select
          value={value}
          onChange={(event) =>
            selectMosque(
              event.target.value === "all" ? "all" : Number(event.target.value),
            )
          }
          className="h-9 min-w-0 max-w-64 rounded-lg border border-emerald-900/15 bg-white px-2 font-bold text-gray-800 outline-none focus:ring-2 focus:ring-emerald-500 dark:border-gray-600 dark:bg-dark dark:text-white"
        >
          <option value="all">{t("mosqueSwitcher.allMosques")}</option>
          {/* قبل وصول القائمة: الجامع الحالي وحده، كي لا يظهر «جميع الجوامع» مختاراً خطأً */}
          {mosques.length === 0 && user && !isAllMosques && (
            <option value={user.mosque.id}>{user.mosque.name}</option>
          )}
          {mosques.map((mosque) => (
            <option key={mosque.id} value={mosque.id}>
              {mosque.name}
              {mosque.isActive ? "" : ` (${t("mosqueSwitcher.inactive")})`}
            </option>
          ))}
        </select>
      </label>
      {isAllMosques && (
        <p className="hidden min-w-0 truncate text-xs text-gray-500 dark:text-gray-400 md:block">
          {t("mosqueSwitcher.allModeHint")}
        </p>
      )}
    </div>
  );
}

/**
 * يحلّ محلّ صفحةٍ لا تعمل إلا على جامع واحد (الحضور، التسميع، الحلقات،
 * الكادر، إعدادات الجامع…) حين يكون السوبر أدمن في وضع «جميع الجوامع»:
 * يطلب اختيار الجامع بدل أن تُعرض بيانات جامع الحساب على أنها «الكل».
 */
export function AllMosquesNotice() {
  const { t } = useTranslation();
  const { mosques, selectMosque } = useAuth();

  return (
    <div className="mx-auto max-w-3xl px-4 pt-28 pb-10 md:pt-32">
      <section className="rounded-2xl border border-emerald-200 bg-white p-6 shadow-sm dark:border-emerald-900 dark:bg-dark">
        <p className="mb-4 font-semibold text-gray-800 dark:text-white">
          {t("mosqueSwitcher.allModeNotice")}
        </p>
        <div className="flex flex-wrap gap-2">
          {mosques
            .filter((mosque) => mosque.isActive)
            .map((mosque) => (
              <button
                key={mosque.id}
                type="button"
                onClick={() => selectMosque(mosque.id)}
                className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800 transition hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200"
              >
                {mosque.name}
              </button>
            ))}
        </div>
      </section>
    </div>
  );
}
