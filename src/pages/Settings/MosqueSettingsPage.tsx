import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FaImage, FaUndo, FaSave, FaPlus, FaTrash } from "react-icons/fa";
import logo from "../../assets/logo.png";
import { useAuth } from "../../context/authContext";
import { mosquesApi, type MosqueSettings } from "../../lib/api";
import { assetUrl } from "../../lib/api/client";
import { resizeMosqueLogo } from "../../lib/image/resizeMosqueLogo";
import { useToast } from "../../shared/toast/toastContext";

const POINT_FIELDS: {
  key: keyof Pick<
    MosqueSettings,
    | "attendancePresent"
    | "recitationExcellent"
    | "recitationGood"
    | "recitationNeeds"
    | "recitationMin"
    | "fajrPerPrayer"
    | "awqafPerJuz"
    | "assignmentDone"
  >;
  label: string;
}[] = [
  { key: "attendancePresent", label: "attendancePresent" },
  { key: "recitationExcellent", label: "recitationExcellent" },
  { key: "recitationGood", label: "recitationGood" },
  { key: "recitationNeeds", label: "recitationNeeds" },
  { key: "recitationMin", label: "recitationMin" },
  { key: "fajrPerPrayer", label: "fajrPerPrayer" },
  { key: "awqafPerJuz", label: "awqafPerJuz" },
  { key: "assignmentDone", label: "assignmentDone" },
];

export default function MosqueSettingsPage() {
  const { t } = useTranslation();
  const { lang = "ar" } = useParams();
  const { user, updateMosque, isSuperAdmin } = useAuth();
  const { notify } = useToast();
  const mosque = user?.mosque;
  const canManageMosque =
    isSuperAdmin || (user?.role === "ADMIN" && user.adminScope === "MOSQUE");
  const canEditPoints = canManageMosque;
  const [name, setName] = useState(mosque?.name ?? "");
  const [logoUrl, setLogoUrl] = useState<string | null>(
    mosque?.logoUrl ?? null,
  );
  const [saving, setSaving] = useState(false);
  const [processingImage, setProcessingImage] = useState(false);
  const [settings, setSettings] = useState<MosqueSettings | null>(null);
  const [savingPoints, setSavingPoints] = useState(false);
  const [savingBoard, setSavingBoard] = useState(false);
  const [savingQuickReasons, setSavingQuickReasons] = useState(false);
  const [quickReasonDrafts, setQuickReasonDrafts] = useState({
    quickAddReasons: "",
    quickDeductReasons: "",
  });

  useEffect(() => {
    setName(mosque?.name ?? "");
    setLogoUrl(mosque?.logoUrl ?? null);
  }, [mosque]);

  useEffect(() => {
    if (!canEditPoints || !mosque) {
      setSettings(null);
      return;
    }
    let active = true;
    void mosquesApi
      .settings(mosque.id)
      .then(({ data }) => {
        if (active) setSettings(data);
      })
      .catch((error: unknown) => {
        if (active) {
          notify(
            error instanceof Error
              ? error.message
              : t("mosqueSettings.points.loadError"),
            "error",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [canEditPoints, mosque, notify, t]);

  const savePointSettings = async () => {
    if (!mosque || !settings) return;
    setSavingPoints(true);
    try {
      const { data } = await mosquesApi.updateSettings(mosque.id, {
        attendancePresent: settings.attendancePresent,
        recitationExcellent: settings.recitationExcellent,
        recitationGood: settings.recitationGood,
        recitationNeeds: settings.recitationNeeds,
        recitationMin: settings.recitationMin,
        fajrPerPrayer: settings.fajrPerPrayer,
        awqafPerJuz: settings.awqafPerJuz,
        assignmentDone: settings.assignmentDone,
      });
      setSettings(data);
      notify(t("mosqueSettings.points.saved"));
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : t("mosqueSettings.points.saveError"),
        "error",
      );
    } finally {
      setSavingPoints(false);
    }
  };

  const saveBoardSettings = async () => {
    if (!mosque || !settings) return;
    setSavingBoard(true);
    try {
      const { data } = await mosquesApi.updateSettings(mosque.id, {
        studentBoardEnabled: settings.studentBoardEnabled,
        studentBoardPausedMessage: settings.studentBoardPausedMessage,
      });
      setSettings(data);
      notify(t("mosqueSettings.board.saved"));
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : t("mosqueSettings.board.saveError"),
        "error",
      );
    } finally {
      setSavingBoard(false);
    }
  };

  const saveQuickReasons = async () => {
    if (!mosque || !settings) return;
    setSavingQuickReasons(true);
    try {
      const { data } = await mosquesApi.updateSettings(mosque.id, {
        quickAddReasons: settings.quickAddReasons,
        quickDeductReasons: settings.quickDeductReasons,
      });
      setSettings(data);
      notify(t("mosqueSettings.quickReasons.saved"));
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : t("mosqueSettings.quickReasons.saveError"),
        "error",
      );
    } finally {
      setSavingQuickReasons(false);
    }
  };

  const addQuickReason = (key: "quickAddReasons" | "quickDeductReasons") => {
    if (!settings) return;
    const reason = quickReasonDrafts[key].trim();
    if (!reason) return;
    setSettings({ ...settings, [key]: [...settings[key], reason] });
    setQuickReasonDrafts({ ...quickReasonDrafts, [key]: "" });
  };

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
  if (!canManageMosque) return null;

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

        {canEditPoints && (
          <section className="space-y-5 border-t border-gray-200 pt-7 dark:border-gray-700">
            <header>
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">
                {t("mosqueSettings.points.title")}
              </h2>
              <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                {t("mosqueSettings.points.subtitle")}
              </p>
            </header>
            {settings ? (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  {POINT_FIELDS.map(({ key, label }) => (
                    <label key={key} className="block space-y-2">
                      <span className="text-sm font-bold text-gray-800 dark:text-gray-100">
                        {t(`mosqueSettings.points.fields.${label}`)}
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={1_000_000}
                        step={1}
                        value={settings[key]}
                        onChange={(event) =>
                          setSettings((current) =>
                            current
                              ? {
                                  ...current,
                                  [key]: Number(event.target.value),
                                }
                              : current,
                          )
                        }
                        className="w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 text-gray-900 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15 dark:border-gray-600 dark:bg-dark dark:text-white"
                      />
                    </label>
                  ))}
                </div>
                <div className="flex justify-end border-t border-gray-200 pt-4 dark:border-gray-700">
                  <button
                    type="button"
                    onClick={() => void savePointSettings()}
                    disabled={savingPoints}
                    className="flex items-center gap-2 rounded-md bg-emerald-700 px-5 py-2.5 font-bold text-white transition hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <FaSave />
                    {savingPoints
                      ? t("mosqueSettings.points.saving")
                      : t("mosqueSettings.points.save")}
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {t("state.loading")}
              </p>
            )}
          </section>
        )}

        {canEditPoints && (
          <section className="space-y-5 border-t border-gray-200 pt-7 dark:border-gray-700">
            <header>
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">
                {t("mosqueSettings.board.title")}
              </h2>
              <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                {t("mosqueSettings.board.subtitle")}
              </p>
            </header>
            {settings ? (
              <>
                <button
                  type="button"
                  aria-pressed={settings.studentBoardEnabled}
                  onClick={() =>
                    setSettings({
                      ...settings,
                      studentBoardEnabled: !settings.studentBoardEnabled,
                    })
                  }
                  className={`flex min-h-12 w-full items-center justify-between gap-4 rounded-md border px-4 py-3 text-start font-bold transition ${
                    settings.studentBoardEnabled
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-200"
                      : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200"
                  }`}
                >
                  <span>{t("mosqueSettings.board.status")}</span>
                  <span>
                    {t(
                      settings.studentBoardEnabled
                        ? "mosqueSettings.board.enabled"
                        : "mosqueSettings.board.paused",
                    )}
                  </span>
                </button>
                <label className="block space-y-2">
                  <span className="text-sm font-bold text-gray-800 dark:text-gray-100">
                    {t("mosqueSettings.board.messageLabel")}
                  </span>
                  <textarea
                    value={settings.studentBoardPausedMessage}
                    onChange={(event) =>
                      setSettings({
                        ...settings,
                        studentBoardPausedMessage: event.target.value,
                      })
                    }
                    maxLength={500}
                    rows={3}
                    className="w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2.5 text-gray-900 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15 dark:border-gray-600 dark:bg-dark dark:text-white"
                  />
                </label>
                <div className="flex justify-end border-t border-gray-200 pt-4 dark:border-gray-700">
                  <button
                    type="button"
                    onClick={() => void saveBoardSettings()}
                    disabled={
                      savingBoard || !settings.studentBoardPausedMessage.trim()
                    }
                    className="flex items-center gap-2 rounded-md bg-emerald-700 px-5 py-2.5 font-bold text-white transition hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <FaSave />
                    {savingBoard
                      ? t("mosqueSettings.board.saving")
                      : t("mosqueSettings.board.save")}
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {t("state.loading")}
              </p>
            )}
          </section>
        )}

        {canEditPoints && (
          <section className="space-y-5 border-t border-gray-200 pt-7 dark:border-gray-700">
            <header>
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">
                {t("mosqueSettings.quickReasons.title")}
              </h2>
            </header>
            {settings ? (
              <>
                <div className="grid gap-6 md:grid-cols-2">
                  {(
                    [
                      ["quickAddReasons", "addTitle", "addPlaceholder"],
                      [
                        "quickDeductReasons",
                        "deductTitle",
                        "deductPlaceholder",
                      ],
                    ] as const
                  ).map(([key, title, placeholder]) => (
                    <div key={key} className="space-y-3">
                      <h3 className="font-bold text-gray-800 dark:text-gray-100">
                        {t(`mosqueSettings.quickReasons.${title}`)}
                      </h3>
                      <div className="flex gap-2">
                        <input
                          value={quickReasonDrafts[key]}
                          onChange={(event) =>
                            setQuickReasonDrafts({
                              ...quickReasonDrafts,
                              [key]: event.target.value,
                            })
                          }
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              addQuickReason(key);
                            }
                          }}
                          placeholder={t(
                            `mosqueSettings.quickReasons.${placeholder}`,
                          )}
                          maxLength={120}
                          className="min-w-0 flex-1 rounded-md border border-gray-300 bg-white px-3 py-2 text-gray-900 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15 dark:border-gray-600 dark:bg-dark dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() => addQuickReason(key)}
                          disabled={!quickReasonDrafts[key].trim()}
                          aria-label={t("mosqueSettings.quickReasons.add")}
                          className="flex items-center gap-2 rounded-md bg-emerald-700 px-3 py-2 font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          <FaPlus />
                          <span>{t("mosqueSettings.quickReasons.add")}</span>
                        </button>
                      </div>
                      <ul className="space-y-2">
                        {settings[key].map((reason, index) => (
                          <li key={`${key}-${index}`} className="flex gap-2">
                            <input
                              value={reason}
                              onChange={(event) =>
                                setSettings({
                                  ...settings,
                                  [key]: settings[key].map((item, itemIndex) =>
                                    itemIndex === index
                                      ? event.target.value
                                      : item,
                                  ),
                                })
                              }
                              maxLength={120}
                              aria-label={`${t(`mosqueSettings.quickReasons.${title}`)} ${index + 1}`}
                              className="min-w-0 flex-1 rounded-md border border-gray-300 bg-white px-3 py-2 text-gray-900 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15 dark:border-gray-600 dark:bg-dark dark:text-white"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setSettings({
                                  ...settings,
                                  [key]: settings[key].filter(
                                    (_, itemIndex) => itemIndex !== index,
                                  ),
                                })
                              }
                              aria-label={t(
                                "mosqueSettings.quickReasons.remove",
                              )}
                              className="flex size-10 shrink-0 items-center justify-center rounded-md border border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/30"
                            >
                              <FaTrash />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end border-t border-gray-200 pt-4 dark:border-gray-700">
                  <button
                    type="button"
                    onClick={() => void saveQuickReasons()}
                    disabled={
                      savingQuickReasons ||
                      [
                        ...settings.quickAddReasons,
                        ...settings.quickDeductReasons,
                      ].some((reason) => !reason.trim())
                    }
                    className="flex items-center gap-2 rounded-md bg-emerald-700 px-5 py-2.5 font-bold text-white transition hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <FaSave />
                    {savingQuickReasons
                      ? t("mosqueSettings.quickReasons.saving")
                      : t("mosqueSettings.quickReasons.save")}
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {t("state.loading")}
              </p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
