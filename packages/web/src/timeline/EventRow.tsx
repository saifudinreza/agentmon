import type { Envelope } from "@agentmon/shared";
import { memo, useMemo, useState } from "react";
import { useI18n } from "../i18n/react";
import { describeEvent, type Tone } from "./describe";
import { rollbackPath } from "../rollback/RollbackScreen";
import { reviewOf, turnPath } from "../turn/TurnScreen";
import { Link } from "../ui/Link";
import { formatClock } from "./format";

// Garis penanda di kiri baris menurut "nada" event: permintaan izin menonjol, kegagalan merah, dan seterusnya.
const TONE_BORDER: Record<Tone, string> = {
  neutral: "border-line",
  ok: "border-ok",
  warn: "border-warn",
  bad: "border-danger",
  info: "border-info",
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
  return (
    <li className={`rounded-lg border-l-4 bg-surface px-3 py-2 [contain-intrinsic-size:auto_56px] [content-visibility:auto] ${TONE_BORDER[view.tone]}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium">{t(view.titleKey, view.titleParams)}</span>
        <time dateTime={event.ts} className="shrink-0 text-xs tabular-nums text-muted">
          {formatClock(event.ts, locale)}
        </time>
      </div>
      {view.detail && view.fullDetail ? (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)} className="mt-0.5 block min-h-11 w-full break-all text-left text-sm text-muted">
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
