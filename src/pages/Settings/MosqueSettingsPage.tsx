import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FaImage, FaUndo, FaSave } from "react-icons/fa";
import logo from "../../assets/logo.png";
import { useAuth } from "../../context/authContext";
import { mosquesApi } from "../../lib/api";
import { assetUrl } from "../../lib/api/client";
import { resizeMosqueLogo } from "../../lib/image/resizeMosqueLogo";
import { useToast } from "../../shared/toast/toastContext";

export default function MosqueSettingsPage() {
  const { t } = useTranslation();
  const { lang = "ar" } = useParams();
  const { user, updateMosque } = useAuth();
  const { notify } = useToast();
  const mosque = user?.mosque;
  const [name, setName] = useState(mosque?.name ?? "");
  const [logoUrl, setLogoUrl] = useState<string | null>(
    mosque?.logoUrl ?? null,
  );
  const [saving, setSaving] = useState(false);
  const [processingImage, setProcessingImage] = useState(false);

  useEffect(() => {
    setName(mosque?.name ?? "");
    setLogoUrl(mosque?.logoUrl ?? null);
  }, [mosque]);

  const chooseLogo = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setProcessingImage(true);
    try {
      setLogoUrl(await resizeMosqueLogo(file));
    } catch (error) {
      notify(
        error instanceof Error ? error.message : t("mosqueSettings.imageError"),
        "error",
      );
    } finally {
      setProcessingImage(false);
    }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!mosque || !name.trim()) return;
    setSaving(true);
    try {
      const { data } = await mosquesApi.update(mosque.id, {
        name: name.trim(),
        logoUrl,
      });
      updateMosque(data);
      notify(t("mosqueSettings.saved"));
    } catch (error) {
      notify(
        error instanceof Error ? error.message : t("mosqueSettings.saveError"),
        "error",
      );
    } finally {
      setSaving(false);
    }
  };

  if (!mosque) return null;

  return (
    <div
      className="min-h-screen bg-emerald-50/40 pt-20 dark:bg-dark-light md:pt-24"
      dir={lang === "ar" ? "rtl" : "ltr"}
    >
      <div className="mx-auto max-w-3xl space-y-8 px-4 py-8 md:px-8">
        <header className="border-b border-emerald-900/10 pb-5 dark:border-gray-700">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            {t("mosqueSettings.title")}
          </h1>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
            {t("mosqueSettings.subtitle")}
          </p>
        </header>

        <form onSubmit={save} className="space-y-7">
          <section className="grid gap-6 sm:grid-cols-[160px_1fr]">
            <div className="flex flex-col items-center gap-3">
              <div className="flex size-36 items-center justify-center overflow-hidden border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-dark">
                <img
                  src={assetUrl(logoUrl) ?? logo}
                  alt={name || mosque.name}
                  className="max-h-full max-w-full object-contain"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 rounded-md border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-white dark:border-gray-600 dark:text-gray-200 dark:hover:bg-dark">
                <FaImage />
                {processingImage
                  ? t("mosqueSettings.processing")
                  : t("mosqueSettings.chooseLogo")}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  onChange={(event) => void chooseLogo(event)}
                  disabled={processingImage}
                />
              </label>
              <button
                type="button"
                onClick={() => setLogoUrl(null)}
                className="flex items-center gap-2 text-sm text-gray-600 hover:text-emerald-700 dark:text-gray-300"
              >
                <FaUndo />
                {t("mosqueSettings.restoreDefault")}
              </button>
            </div>

            <div className="space-y-5">
              <label className="block space-y-2">
                <span className="text-sm font-bold text-gray-800 dark:text-gray-100">
                  {t("mosqueSettings.name")}
                </span>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                  maxLength={160}
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 text-gray-900 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15 dark:border-gray-600 dark:bg-dark dark:text-white"
                />
              </label>
              <div className="border-s-2 border-emerald-600 ps-4 text-sm text-gray-600 dark:text-gray-300">
                <p className="font-semibold text-gray-800 dark:text-gray-100">
                  {t("mosqueSettings.preview")}
                </p>
                <div className="mt-2 flex items-center gap-3">
                  <img
                    src={assetUrl(logoUrl) ?? logo}
                    alt=""
                    className="h-10 max-w-20 object-contain"
                  />
                  <span className="truncate font-bold">
                    {name || mosque.name}
                  </span>
                </div>
              </div>
            </div>
          </section>

          <footer className="flex justify-end border-t border-gray-200 pt-5 dark:border-gray-700">
            <button
              type="submit"
              disabled={saving || processingImage || !name.trim()}
              className="flex items-center gap-2 rounded-md bg-emerald-700 px-5 py-2.5 font-bold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FaSave />
              {saving ? t("mosqueSettings.saving") : t("mosqueSettings.save")}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}
