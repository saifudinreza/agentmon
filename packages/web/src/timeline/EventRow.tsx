import type { Envelope } from "@agentmon/shared";
import { memo, useMemo, useState } from "react";
import { useI18n } from "../i18n/react";
import { describeEvent, type Tone } from "./describe";
import { rollbackPath } from "../rollback/RollbackScreen";
import { reviewOf, turnPath } from "../turn/TurnScreen";
import { Link } from "../ui/Link";
import { formatClock } from "./format";

// Titik di rel timeline menurut "nada" event: permintaan izin menonjol, kegagalan merah, dan seterusnya.
const TONE_DOT: Record<Tone, string> = {
  neutral: "bg-muted",
  ok: "bg-ok",
  warn: "bg-signal ring-2 ring-fg",
  bad: "bg-danger",
  info: "bg-info",
};

/**
 * Satu baris timeline. Dibungkus `memo`: bila event baru ditambahkan, baris yang sudah ada tidak digambar
 * ulang (event tidak pernah berubah), sehingga sesi dengan ribuan event tetap lancar.
 * `content-visibility: auto` membuat browser melewati penataan baris yang jauh di luar layar.
 */
export const EventRow = memo(function EventRow({ event }: { event: Envelope }) {
  const { t, locale } = useI18n();
  const view = useMemo(() => describeEvent(event), [event]);
  // Jalur berkas diringkas di daftar; mengetuk barisnya menampilkan jalur lengkap.
  const [expanded, setExpanded] = useState(false);
  const turnId = useMemo(() => reviewOf(event)?.payload.turnId, [event]);
  // Titik simpan: tawarkan "Kembalikan ke sini".
  const rawId = event.type === "checkpoint.created" ? (event.payload as { checkpointId?: unknown }).checkpointId : undefined;
  const checkpointId = typeof rawId === "string" && rawId !== "" ? rawId : undefined;
  // Rollback yang sudah terjadi: tawarkan membatalkannya (kembali ke keadaan sebelum rollback).
  const rawSafety = event.type === "checkpoint.restored" ? (event.payload as { safetyCheckpointId?: unknown }).safetyCheckpointId : undefined;
  const undoId = typeof rawSafety === "string" && rawSafety !== "" ? rawSafety : undefined;
  // Event yang butuh perhatian (izin, kegagalan) diberi latar supaya menonjol saat menggulir cepat.
  const loud = view.tone === "warn" || view.tone === "bad";
  return (
    <li className={`relative py-2.5 pl-7 [contain-intrinsic-size:auto_56px] [content-visibility:auto] ${loud ? "my-1 rounded-xl bg-surface pr-3" : ""}`}>
      <span aria-hidden="true" className={`absolute top-[1.1rem] left-[0.1875rem] size-2.5 rounded-full ring-4 ${loud ? "ring-surface" : "ring-bg"} ${TONE_DOT[view.tone]}`} />
      <div className="flex items-baseline justify-between gap-3">
        <span className={`font-semibold ${view.tone === "bad" ? "text-danger" : ""}`}>{t(view.titleKey, view.titleParams)}</span>
        <time dateTime={event.ts} className="shrink-0 text-xs tabular-nums text-muted">
          {formatClock(event.ts, locale)}
        </time>
      </div>
      {view.detail && view.fullDetail ? (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)} className="-mb-1 block w-full py-1 text-left font-mono text-[0.8125rem] break-all text-muted">
          {expanded ? view.fullDetail : view.detail}
          <span className="sr-only"> {t(expanded ? "timeline.path.collapse" : "timeline.path.expand")}</span>
        </button>
      ) : view.detail ? (
        <p className="mt-0.5 break-words text-sm text-muted">{view.detail}</p>
      ) : null}
      {undoId ? (
        <Link to={rollbackPath(event.machineId, undoId)} className="mt-1 inline-flex min-h-11 items-center text-sm underline">
          {t("rollback.undo")}
        </Link>
      ) : null}
      {turnId ? (
        <Link to={turnPath(event.machineId, event.sessionId, turnId)} className="mt-1 inline-flex min-h-11 items-center text-sm underline">
          {t("turn.link")}
        </Link>
      ) : null}
      {checkpointId ? (
        <Link to={rollbackPath(event.machineId, checkpointId)} className="mt-1 inline-flex min-h-11 items-center text-sm underline">
          {t("rollback.link")}
        </Link>
      ) : null}
    </li>
  );
});
