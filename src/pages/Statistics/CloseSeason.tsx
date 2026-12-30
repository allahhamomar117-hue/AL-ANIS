import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Archive, TriangleAlert, X } from "lucide-react";
import { useAuth } from "../../context/authContext";
import { statisticsApi, type ClosePreview } from "../../lib/api";
import { useToast } from "../../shared/toast/toastContext";
import { attendanceRate } from "./series";

type Season = { seasonLabel: string; startedAt: string };

export default function CloseSeason({ mosqueId, seasons }: { mosqueId: number; seasons: Season[] }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const [seasonLabel, setSeasonLabel] = useState("");
  const [startedAt, setStartedAt] = useState("");
  const selected = seasons.find(s => s.seasonLabel === seasonLabel);
  const { notify } = useToast();
  const qc = useQueryClient();
  const close = useMutation({
    mutationFn: ({ preview, phrase, acknowledged }: { preview: ClosePreview; phrase: string; acknowledged: boolean }) =>
      statisticsApi.close(preview, phrase, acknowledged),
    retry: false,
    onSuccess: (_, { preview }) => {
      dialog.current?.close();
      notify(t("statistics.close.success", { seasonLabel: preview.seasonLabel }));
    },
    // After a lost response, check server state instead of repeating a destructive request.
    onSettled: () => {
      const affected = ["statistics", "reports", "attendance", "fajr", "assignments", "students", "halaqat"];
      void qc.invalidateQueries({ predicate: q => affected.includes(String(q.queryKey[0])) });
    },
  });
  const preview = useQuery({
    queryKey: ["season-preview", user?.id, mosqueId, seasonLabel, startedAt],
    queryFn: () => statisticsApi.preview(mosqueId, seasonLabel, startedAt),
    enabled: !!selected && !!startedAt,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const reset = () => {
    setSeasonLabel("");
    setStartedAt("");
    close.reset();
  };

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {!seasons.length && <span className="text-xs text-gray-500">{t("statistics.close.none")}</span>}
      <button type="button" className="btn-danger" disabled={!seasons.length} onClick={() => dialog.current?.showModal()}>
        <Archive size={16} />{t("statistics.close.title")}
      </button>
      <dialog ref={dialog} onClose={reset} onCancel={e => { if (close.isPending) e.preventDefault(); }}
        aria-labelledby="close-season-title"
        className="panel fixed inset-0 m-auto max-h-[90dvh] w-[min(94vw,34rem)] overflow-y-auto text-sm text-gray-800 shadow-2xl backdrop:bg-black/55 dark:text-gray-100">
        <header className="mb-4">
          <h2 id="close-season-title" className="flex items-center gap-2 text-lg font-bold">
            <TriangleAlert className="shrink-0 text-red-600" size={20} />{t("statistics.close.title")}
            <button type="button" className="ms-auto shrink-0 cursor-pointer rounded-lg p-2 hover:bg-gray-100 dark:hover:bg-white/10"
              disabled={close.isPending} aria-label={t("statistics.close.cancel")} onClick={() => dialog.current?.close()}>
              <X size={18} />
            </button>
          </h2>
          <p className="mt-1 font-semibold accent">{user?.mosque.name} · {user?.name}</p>
        </header>
        <label className="flex items-center justify-between gap-2 font-medium">
          {t("statistics.close.season")}
          <select className="form-field text-sm" dir="ltr" value={seasonLabel} disabled={close.isPending}
            onChange={e => {
              const next = seasons.find(s => s.seasonLabel === e.target.value);
              close.reset();
              setSeasonLabel(next?.seasonLabel ?? "");
              setStartedAt(next?.startedAt ?? "");
            }}>
            <option value="">{t("statistics.close.choose")}</option>
            {seasons.slice().reverse().map(s => <option key={s.seasonLabel}>{s.seasonLabel}</option>)}
          </select>
        </label>
        {selected && (
          <label className="mt-3 flex items-center justify-between gap-2 font-medium">
            {t("statistics.close.start")}
            <input type="date" dir="ltr" className="form-field text-sm" value={startedAt}
              disabled={close.isPending} onChange={e => { close.reset(); setStartedAt(e.target.value); }} />
          </label>
        )}
        {selected && preview.isFetching && <p role="status" className="mt-4">{t("statistics.close.loading")}</p>}
        {(preview.error || close.error) && (
          <div role="alert" className="mt-4 space-y-3 text-red-700 dark:text-red-300">
            <p>{(preview.error ?? close.error)?.message}</p>
            <button type="button" className="btn-secondary" onClick={() => {
              close.reset();
              void preview.refetch();
            }}>{t("statistics.close.refresh")}</button>
          </div>
        )}
        {preview.data && !preview.isFetching && !preview.error && !close.error &&
          selected && preview.data.mosqueId === mosqueId && preview.data.seasonLabel === seasonLabel &&
          preview.data.startedAt === startedAt && (
            <Confirmation key={[seasonLabel, startedAt, preview.data.revision].join(":")} preview={preview.data} pending={close.isPending}
              execute={(phrase, acknowledged) => close.mutate({ preview: preview.data, phrase, acknowledged })} />
          )}
        <button type="button" className="btn-secondary mt-2 w-full" disabled={close.isPending}
          onClick={() => dialog.current?.close()}>{t("statistics.close.cancel")}</button>
      </dialog>
    </div>
  );
}

function Confirmation({ preview, pending, execute }: {
  preview: ClosePreview;
  pending: boolean;
  execute: (phrase: string, acknowledged: boolean) => void;
}) {
  const { t } = useTranslation();
  const [phrase, setPhrase] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const { seasonLabel, startedAt, throughDate, counts, totals, summary } = preview;
  const expected = `تصفير موسم ${seasonLabel}`;
  const valid = phrase === expected && acknowledged && !pending;
  const rate = attendanceRate(totals);

  return (
    <div className="mt-4 space-y-3 leading-relaxed">
      <div className="rounded-xl bg-emerald-50 p-3 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100">
        <strong>{t("statistics.close.archive", { seasonLabel: "\u2066" + seasonLabel + "\u2069" })}</strong>
        <p className="font-medium">{t("statistics.close.range", {
          start: "\u2066" + startedAt + "\u2069", end: "\u2066" + throughDate + "\u2069",
        })}</p>
        <p>{t("statistics.close.metrics", { ...totals, rate: rate === null ? "—" : rate + "%" })}</p>
        <p>{t("statistics.close.roster", { ...summary })}</p>
        <p className="mt-2">{t("statistics.close.kept")}</p>
      </div>
      <div className="rounded-xl bg-red-50 p-3 text-red-900 dark:bg-red-950/50 dark:text-red-200">
        <strong>{t("statistics.close.deleted")}</strong>
        <p>{t("statistics.close.details", counts)}</p>
        <p>{t("statistics.close.points", counts)}</p>
        {counts.reallocated > 0 && <p>{t("statistics.close.reallocated", counts)}</p>}
      </div>
      <label className="block">
        {t("statistics.close.type")} <b dir="rtl" className="select-all">تصفير موسم <bdi dir="ltr">{seasonLabel}</bdi></b>
        <input className="form-field mt-1 block w-full" dir="rtl" autoComplete="off" spellCheck={false}
          value={phrase} disabled={pending} onChange={e => setPhrase(e.target.value)} />
      </label>
      <label className="flex cursor-pointer items-start gap-2">
        <input type="checkbox" className="mt-1 size-4 shrink-0 accent-red-700" checked={acknowledged}
          disabled={pending} onChange={e => setAcknowledged(e.target.checked)} />
        {t("statistics.close.acknowledge")}
      </label>
      <button type="button" className="btn-danger w-full" disabled={!valid}
        onClick={() => { if (valid) execute(phrase, acknowledged); }}>
        {t(pending ? "statistics.close.running" : "statistics.close.title")}
      </button>
    </div>
  );
}
