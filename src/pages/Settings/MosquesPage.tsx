import { useState, type ChangeEvent, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  FaPlus,
  FaImage,
  FaBuilding,
  FaCheck,
  FaTimes,
  FaExchangeAlt,
} from "react-icons/fa";
import logo from "../../assets/logo.png";
import { useAuth } from "../../context/authContext";
import { mosquesApi } from "../../lib/api";
import { assetUrl } from "../../lib/api/client";
import { resizeMosqueLogo } from "../../lib/image/resizeMosqueLogo";
import type { MosqueSummary } from "../../lib/api/types";
import { ErrorState, LoadingState } from "../../shared/QueryState";
import { useToast } from "../../shared/toast/toastContext";

const emptyForm = {
  name: "",
  slug: "",
  adminName: "",
  adminUsername: "",
  adminPassword: "",
};

export default function MosquesPage() {
  const { t } = useTranslation();
  const { lang = "ar" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, selectMosque, updateMosque } = useAuth();
  const { notify } = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [newLogo, setNewLogo] = useState<string | undefined>();
  const [working, setWorking] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState<number | null>(null);

  const query = useQuery({
    queryKey: ["mosques", "all"],
    queryFn: () => mosquesApi.list(),
  });
  const mosques = query.data?.data ?? [];
  const activeMosque = user?.mosque;

  const chooseLogo = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setLogoBusy(true);
    try {
      setNewLogo(await resizeMosqueLogo(file));
    } catch (error) {
      notify(
        error instanceof Error ? error.message : t("mosquesPage.saveError"),
        "error",
      );
    } finally {
      setLogoBusy(false);
    }
  };

  const createMosque = async (event: FormEvent) => {
    event.preventDefault();
    setWorking(true);
    try {
      await mosquesApi.create({
        ...form,
        ...(newLogo ? { logoUrl: newLogo } : {}),
      });
      await queryClient.invalidateQueries({ queryKey: ["mosques", "all"] });
      setDialogOpen(false);
      setForm(emptyForm);
      setNewLogo(undefined);
      notify(t("mosquesPage.created"));
    } catch (error) {
      notify(
        error instanceof Error ? error.message : t("mosquesPage.saveError"),
        "error",
      );
    } finally {
      setWorking(false);
    }
  };

  const toggleActive = async (mosque: MosqueSummary) => {
    setRowBusy(mosque.id);
    try {
      const { data } = await mosquesApi.update(mosque.id, {
        isActive: !mosque.isActive,
      });
      updateMosque(data);
      await queryClient.invalidateQueries({ queryKey: ["mosques", "all"] });
    } catch (error) {
      notify(
        error instanceof Error ? error.message : t("mosquesPage.saveError"),
        "error",
      );
    } finally {
      setRowBusy(null);
    }
  };

  const manageMosque = (mosque: MosqueSummary) => {
    selectMosque(mosque.id);
    navigate(`/${lang}`);
  };

  const backToAnis = () => {
    const anis = mosques.find((mosque) => mosque.slug === "al-anis");
    if (anis) {
      selectMosque(anis.id);
      navigate(`/${lang}`);
    }
  };

  if (query.isPending)
    return (
      <div className="pt-20">
        <LoadingState />
      </div>
    );
  if (query.error)
    return (
      <div className="pt-20">
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );

  return (
    <div
      className="min-h-screen bg-emerald-50/40 pt-20 dark:bg-dark-light md:pt-24"
      dir={lang === "ar" ? "rtl" : "ltr"}
    >
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 md:px-8">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-emerald-900/10 pb-5 dark:border-gray-700">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
              {t("mosquesPage.title")}
            </h1>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
              {t("mosquesPage.subtitle")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {activeMosque?.slug !== "al-anis" && (
              <button
                onClick={backToAnis}
                className="flex items-center gap-2 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-bold text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-dark dark:text-gray-100"
              >
                <FaExchangeAlt />
                {t("mosquesPage.backToAnis")}
              </button>
            )}
            <button
              onClick={() => setDialogOpen(true)}
              className="flex items-center gap-2 rounded-md bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800"
            >
              <FaPlus />
              {t("mosquesPage.add")}
            </button>
          </div>
        </header>

        <div className="overflow-x-auto border-y border-gray-200 dark:border-gray-700">
          <table className="w-full min-w-190 border-collapse text-start text-sm">
            <thead className="bg-gray-100 text-xs uppercase text-gray-600 dark:bg-dark dark:text-gray-300">
              <tr>
                <th className="px-4 py-3 font-bold">
                  {t("mosquesPage.mosque")}
                </th>
                <th className="px-4 py-3 font-bold">{t("mosquesPage.slug")}</th>
                <th className="px-4 py-3 font-bold">
                  {t("mosquesPage.students")}
                </th>
                <th className="px-4 py-3 font-bold">
                  {t("mosquesPage.users")}
                </th>
                <th className="px-4 py-3 font-bold">
                  {t("mosquesPage.status")}
                </th>
                <th className="px-4 py-3 font-bold">
                  {t("mosquesPage.actions")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white dark:divide-gray-700 dark:bg-dark">
              {mosques.map((mosque) => (
                <tr key={mosque.id} className="align-middle">
                  <td className="px-4 py-3">
                    <div className="flex min-w-48 items-center gap-3">
                      <img
                        src={assetUrl(mosque.logoUrl) ?? logo}
                        alt=""
                        className="size-11 shrink-0 object-contain"
                      />
                      <span className="font-bold text-gray-900 dark:text-white">
                        {mosque.name}
                      </span>
                    </div>
                  </td>
                  <td
                    className="px-4 py-3 font-mono text-gray-600 dark:text-gray-300"
                    dir="ltr"
                  >
                    {mosque.slug}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    {mosque.studentCount}
                  </td>
                  <td className="px-4 py-3 tabular-nums">{mosque.userCount}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1.5 font-semibold ${mosque.isActive ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}`}
                    >
                      {mosque.isActive ? <FaCheck /> : <FaTimes />}
                      {t(
                        mosque.isActive
                          ? "mosquesPage.active"
                          : "mosquesPage.inactive",
                      )}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => manageMosque(mosque)}
                        className="whitespace-nowrap rounded-md bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                      >
                        {t("mosquesPage.manage")}
                      </button>
                      <button
                        onClick={() => void toggleActive(mosque)}
                        disabled={rowBusy === mosque.id}
                        className="whitespace-nowrap rounded-md border border-gray-300 px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800"
                      >
                        {rowBusy === mosque.id
                          ? "…"
                          : t(
                              mosque.isActive
                                ? "mosquesPage.deactivate"
                                : "mosquesPage.activate",
                            )}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {mosques.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-12 text-center text-gray-500"
                  >
                    {t("mosquesPage.empty")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {dialogOpen && (
        <div
          className="fixed inset-0 z-70 flex items-center justify-center overflow-y-auto bg-black/50 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDialogOpen(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-mosque-title"
            className="my-6 w-full max-w-2xl bg-white shadow-xl dark:bg-dark"
          >
            <header className="flex items-center gap-3 border-b border-gray-200 px-5 py-4 dark:border-gray-700">
              <FaBuilding className="text-emerald-700 dark:text-emerald-300" />
              <h2
                id="new-mosque-title"
                className="text-lg font-bold text-gray-900 dark:text-white"
              >
                {t("mosquesPage.newTitle")}
              </h2>
              <button
                type="button"
                onClick={() => setDialogOpen(false)}
                aria-label={t("common.cancel")}
                className="ms-auto rounded p-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"
              >
                <FaTimes />
              </button>
            </header>
            <form
              onSubmit={(event) => void createMosque(event)}
              className="grid gap-4 p-5 sm:grid-cols-2"
            >
              <label className="space-y-1.5 sm:col-span-2">
                <span className="text-sm font-bold">
                  {t("mosquesPage.name")}
                </span>
                <input
                  value={form.name}
                  onChange={(event) =>
                    setForm({ ...form, name: event.target.value })
                  }
                  required
                  maxLength={160}
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 dark:border-gray-600 dark:bg-dark-light"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-sm font-bold">
                  {t("mosquesPage.slug")}
                </span>
                <input
                  value={form.slug}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      slug: event.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9-]/g, ""),
                    })
                  }
                  required
                  pattern="[a-z0-9]+(-[a-z0-9]+)*"
                  dir="ltr"
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 dark:border-gray-600 dark:bg-dark-light"
                />
              </label>
              <div className="space-y-1.5">
                <span className="block text-sm font-bold">
                  {t("mosquesPage.logo")}
                </span>
                <label className="flex cursor-pointer items-center gap-2 rounded-md border border-gray-300 px-3 py-2 text-sm dark:border-gray-600">
                  <FaImage />
                  {logoBusy
                    ? t("mosquesPage.processing")
                    : t("mosquesPage.chooseLogo")}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(event) => void chooseLogo(event)}
                    disabled={logoBusy}
                  />
                </label>
                {newLogo && (
                  <img
                    src={newLogo}
                    alt=""
                    className="mt-2 h-12 max-w-24 object-contain"
                  />
                )}
              </div>
              <div className="sm:col-span-2">
                <h3 className="border-b border-gray-200 pb-2 text-sm font-bold dark:border-gray-700">
                  {t("mosquesPage.adminDetails")}
                </h3>
              </div>
              <label className="space-y-1.5">
                <span className="text-sm font-bold">
                  {t("mosquesPage.adminName")}
                </span>
                <input
                  value={form.adminName}
                  onChange={(event) =>
                    setForm({ ...form, adminName: event.target.value })
                  }
                  required
                  maxLength={160}
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 dark:border-gray-600 dark:bg-dark-light"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-sm font-bold">
                  {t("mosquesPage.adminUsername")}
                </span>
                <input
                  value={form.adminUsername}
                  onChange={(event) =>
                    setForm({ ...form, adminUsername: event.target.value })
                  }
                  required
                  minLength={3}
                  maxLength={80}
                  dir="ltr"
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 dark:border-gray-600 dark:bg-dark-light"
                />
              </label>
              <label className="space-y-1.5 sm:col-span-2">
                <span className="text-sm font-bold">
                  {t("mosquesPage.adminPassword")}
                </span>
                <input
                  type="password"
                  value={form.adminPassword}
                  onChange={(event) =>
                    setForm({ ...form, adminPassword: event.target.value })
                  }
                  required
                  minLength={8}
                  maxLength={200}
                  autoComplete="new-password"
                  dir="ltr"
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 dark:border-gray-600 dark:bg-dark-light"
                />
              </label>
              <footer className="flex justify-end gap-2 border-t border-gray-200 pt-4 sm:col-span-2 dark:border-gray-700">
                <button
                  type="button"
                  onClick={() => setDialogOpen(false)}
                  className="rounded-md border border-gray-300 px-4 py-2 text-sm font-semibold dark:border-gray-600"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={working || logoBusy}
                  className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {working
                    ? t("mosquesPage.creating")
                    : t("mosquesPage.create")}
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
