// =====================================================================================
// FILE INI: review per hunk = "KARTU GESER" untuk menerima atau menolak tiap bagian perubahan (issue #040).
// =====================================================================================
//
// Satu kartu satu bagian (hunk). Geser kanan = terima, geser kiri = tolak; tombol selalu ada sebagai pengganti gestur (satu tangan, dan pembaca layar).
// Aturan keselamatannya:
//   - TIDAK ADA yang terkirim sebelum pengguna menekan tombol kirim di ringkasan. Menggeser kartu hanya mengisi pilihan.
//   - Gestur hanya dihitung bila jelas mendatar (jauh dan lebih mendatar daripada menurun) dan tidak dimulai di tepi layar (gestur kembali milik sistem),
//     jadi menggulir kode panjang tidak pernah memicu geser. Area kartu memakai `touch-action: pan-y`.
//   - Perubahan berisiko tinggi (risiko tinggi atau berkas sensitif) butuh konfirmasi tambahan sebelum bagian diterima, juga lewat geser.
//   - Semua pilihan bisa diurungkan dan diubah dari ringkasan.
import type { FileDiff, HunkDecision } from "@agentmon/shared";
import { useRef, useState } from "react";
import { useI18n } from "../i18n/react";
import type { MessageKey } from "../i18n/id";
import { cleanLine } from "../timeline/describe";
import { escapeUnsafe } from "./format";
import { hangStyle } from "../ui/code-lines";

type Hunk = Extract<FileDiff["change"], { type: "text" }>["hunks"][number];

/** Hasil akhir review: menyetujui semua, menolak semua, atau sebagian. */
export type HunkReviewResult = { decision: "approve" } | { decision: "deny"; comment?: string } | { decision: "partial"; hunks: HunkDecision[] };

/** Geser dihitung bila jaraknya cukup jauh dan jelas mendatar. */
export const SWIPE_MIN_PX = 96;
export const SWIPE_RATIO = 2;
/** Sentuhan yang dimulai sedekat ini dari tepi layar dibiarkan untuk gestur sistem (kembali, dan sejenisnya). */
export const EDGE_PX = 24;
const MAX_HUNK_COMMENT = 500;

const QUICK_COMMENTS: MessageKey[] = ["hunk.quick.dontChange", "hunk.quick.tooBroad", "hunk.quick.unneeded", "hunk.quick.wrongApproach"];

/** Menilai satu gestur. Fungsi murni supaya mudah diuji. */
export function swipeOutcome(dx: number, dy: number, startX: number, viewportWidth: number): "approve" | "reject" | undefined {
  if (startX < EDGE_PX || startX > viewportWidth - EDGE_PX) return undefined;
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * SWIPE_RATIO) return undefined;
  return dx > 0 ? "approve" : "reject";
}

function lineClass(type: "context" | "add" | "remove"): string {
  return type === "add" ? "bg-ok-bg text-ok" : type === "remove" ? "bg-warn-bg text-danger" : "text-muted";
}
const PREFIX = { context: " ", add: "+", remove: "-" } as const;

function HunkLines({ hunk, label }: { hunk: Hunk; label: string }) {
  return (
    <pre tabIndex={0} aria-label={label} className="code-lines max-h-72 overflow-y-auto rounded-xl border border-line/70 bg-bg p-2 font-mono text-[0.875rem] leading-relaxed whitespace-pre-wrap wrap-anywhere" style={{ touchAction: "pan-y" }}>
      {hunk.lines.map((line, i) => {
        const text = escapeUnsafe(line.text);
        // Baris yang dilipat menjorok di bawah awal kodenya sendiri (melewati tanda "+ "/"- "), bukan kembali ke tepi.
        return (
          <span key={i} className={`code-line code-hang pr-1 [--hang-pad:0.25rem] ${lineClass(line.type)}`} style={hangStyle(`${PREFIX[line.type]} ${text}`, 2)}>
            {PREFIX[line.type]} {text}
          </span>
        );
      })}
    </pre>
  );
}

export function HunkReview({
  diff,
  highRisk,
  disabled,
  onSubmit,
  onClose,
}: {
  diff: FileDiff;
  /** Risiko tinggi pada aksi ini: menerima bagian butuh konfirmasi tambahan. */
  highRisk: boolean;
  disabled: boolean;
  onSubmit: (result: HunkReviewResult) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const hunks = diff.change.type === "text" ? diff.change.hunks : [];
  const total = hunks.length;
  const [choices, setChoices] = useState<Array<HunkDecision | undefined>>(() => hunks.map(() => undefined));
  const [index, setIndex] = useState(0);
  // Urutan bagian yang diputuskan (terakhir di ujung): "Urungkan" membatalkan yang terakhir diputuskan, bukan sekadar bagian sebelumnya (beda setelah "Ubah").
  const [trail, setTrail] = useState<number[]>([]);
  const [commenting, setCommenting] = useState(false);
  const [comment, setComment] = useState("");
  const [confirmingApprove, setConfirmingApprove] = useState(false);
  const [drag, setDrag] = useState(0);
  const start = useRef<{ x: number; y: number; id: number } | undefined>(undefined);

  // Berkas sensitif atau risiko tinggi: tiap bagian yang diterima harus dikonfirmasi.
  const needsConfirm = highRisk || diff.sensitive.length > 0;
  const reviewing = index < total;
  const hunk = hunks[index];

  const choose = (decision: HunkDecision["decision"], note?: string) => {
    if (!hunk) return;
    const trimmed = note?.trim().slice(0, MAX_HUNK_COMMENT);
    const next = choices.map((c, i) => (i === index ? { hunkId: hunk.id, decision, ...(trimmed ? { comment: trimmed } : {}) } : c));
    setChoices(next);
    setTrail((prev) => [...prev.filter((i) => i !== index), index]);
    // Lanjut ke bagian berikutnya yang belum diputuskan; bila semua sudah, ke ringkasan.
    const following = next.findIndex((c, i) => i > index && c === undefined);
    setIndex(following === -1 ? total : following);
    setCommenting(false);
    setComment("");
    setConfirmingApprove(false);
    setDrag(0);
  };
  const askApprove = () => (needsConfirm ? setConfirmingApprove(true) : choose("approve"));
  const undo = () => {
    const last = trail[trail.length - 1];
    if (last === undefined) return;
    setChoices((prev) => prev.map((c, i) => (i === last ? undefined : c)));
    setTrail((prev) => prev.slice(0, -1));
    setIndex(last);
    setCommenting(false);
    setConfirmingApprove(false);
  };

  // --- Gestur geser ---
  const onPointerDown = (event: React.PointerEvent) => {
    if (confirmingApprove || commenting) return;
    start.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const s = start.current;
    if (!s || s.id !== event.pointerId) return;
    const dx = event.clientX - s.x;
    const dy = event.clientY - s.y;
    // Hanya geser mendatar yang menggeser kartu; gulir menurun dibiarkan.
    setDrag(Math.abs(dx) > Math.abs(dy) * SWIPE_RATIO ? Math.max(-160, Math.min(160, dx)) : 0);
  };
  const onPointerEnd = (event: React.PointerEvent) => {
    const s = start.current;
    start.current = undefined;
    setDrag(0);
    if (!s || s.id !== event.pointerId) return;
    const outcome = swipeOutcome(event.clientX - s.x, event.clientY - s.y, s.x, window.innerWidth);
    if (outcome === "approve") askApprove();
    else if (outcome === "reject") choose("reject");
  };

  const approvedCount = choices.filter((c) => c?.decision === "approve").length;
  const rejectedCount = choices.filter((c) => c?.decision === "reject").length;

  const submit = () => {
    const decided = choices.filter((c): c is HunkDecision => c !== undefined);
    if (decided.length !== total) return;
    if (rejectedCount === 0) return onSubmit({ decision: "approve" });
    if (approvedCount === 0) {
      const notes = decided.map((c, i) => (c.comment ? `${t("hunk.part", { n: i + 1 })}: ${c.comment}` : "")).filter(Boolean);
      return onSubmit({ decision: "deny", ...(notes.length > 0 ? { comment: notes.join("\n") } : {}) });
    }
    onSubmit({ decision: "partial", hunks: decided });
  };

  const rangeOf = (h: Hunk) => (h.oldLines === 0 ? t("hunk.range.after", { line: h.oldStart }) : t("hunk.range", { from: h.oldStart, to: h.oldStart + h.oldLines - 1 }));

  return (
    <section aria-label={t("hunk.title")} className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-lg font-semibold">{t("hunk.title")}</h3>
        <button type="button" onClick={onClose} className="min-h-11 px-2 text-sm text-muted underline">
          {t("hunk.close")}
        </button>
      </div>
      <p className="text-xs text-muted">{cleanLine(diff.path, 120)}</p>

      {reviewing && hunk ? (
        <>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={index} aria-label={t("hunk.progress", { n: index + 1, total })} className="h-1.5 overflow-hidden rounded bg-raised">
            <div className="h-full bg-accent" style={{ width: `${(index / total) * 100}%` }} />
          </div>
          <p className="text-sm text-muted">
            {t("hunk.progress", { n: index + 1, total })} · {rangeOf(hunk)}
          </p>
          {needsConfirm && <p className="rounded-lg bg-warn-bg px-3 py-1.5 text-sm font-semibold text-warn-fg">{t("hunk.highRisk")}</p>}

          <div
            data-testid="hunk-card"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            style={{ transform: `translateX(${drag}px)`, touchAction: "pan-y" }}
            className="rounded-xl"
          >
            <HunkLines hunk={hunk} label={t("hunk.card", { n: index + 1, total })} />
          </div>
          <p className="text-xs text-muted">{t("hunk.swipeHint")}</p>

          {confirmingApprove ? (
            <div role="alertdialog" aria-label={t("hunk.confirm.title")} className="flex flex-col gap-2 rounded-xl border border-danger bg-bg p-3">
              <p className="font-semibold text-danger">{t("hunk.confirm.title")}</p>
              <p className="text-sm">{t("hunk.confirm.body")}</p>
              <div className="grid grid-cols-2 gap-3">
                <button type="button" onClick={() => setConfirmingApprove(false)} className="min-h-12 rounded-lg border border-line px-4 font-semibold">
                  {t("hunk.confirm.back")}
                </button>
                <button type="button" onClick={() => choose("approve")} className="min-h-12 rounded-lg bg-danger px-4 font-semibold text-bg">
                  {t("hunk.confirm.yes")}
                </button>
              </div>
            </div>
          ) : commenting ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap gap-2">
                {QUICK_COMMENTS.map((key) => (
                  <button key={key} type="button" onClick={() => setComment(t(key))} className="min-h-11 rounded-full border border-line px-3 text-sm">
                    {t(key)}
                  </button>
                ))}
              </div>
              <label htmlFor="hunk-comment" className="text-sm font-medium">
                {t("hunk.comment.label")}
              </label>
              <textarea id="hunk-comment" value={comment} maxLength={MAX_HUNK_COMMENT} rows={2} onChange={(event) => setComment(event.target.value)} className="w-full rounded-lg border border-line bg-bg p-3 text-base text-fg" />
              <div className="grid grid-cols-2 gap-3">
                <button type="button" onClick={() => setCommenting(false)} className="min-h-12 rounded-lg border border-line px-4 font-semibold">
                  {t("devices.cancel")}
                </button>
                <button type="button" onClick={() => choose("reject", comment)} className="min-h-12 rounded-lg border border-danger px-4 font-semibold text-danger">
                  {t("hunk.reject.withComment")}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <button type="button" onClick={() => choose("reject")} className="min-h-12 rounded-lg border border-danger px-4 font-semibold text-danger active:opacity-80">
                  {t("hunk.reject")}
                </button>
                <button type="button" onClick={askApprove} className="min-h-12 rounded-lg bg-accent px-4 font-semibold text-on-accent active:opacity-80">
                  {t("hunk.approve")}
                </button>
              </div>
              <div className="flex items-center justify-between">
                <button type="button" onClick={() => setCommenting(true)} className="min-h-11 px-2 text-sm underline">
                  {t("hunk.comment.start")}
                </button>
                <button type="button" onClick={undo} disabled={trail.length === 0} className="min-h-11 px-2 text-sm underline disabled:opacity-40">
                  {t("hunk.undo")}
                </button>
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <p className="text-sm font-semibold">{t("hunk.summary.title")}</p>
          <p className="rounded-lg bg-bg px-3 py-2 text-sm">{t("hunk.summary.counts", { approved: approvedCount, rejected: rejectedCount })}</p>
          <ul className="divide-y divide-line">
            {hunks.map((h, i) => {
              const choice = choices[i];
              return (
                <li key={h.id} className="flex items-start justify-between gap-3 py-2">
                  <div>
                    <p className="text-sm">
                      {t("hunk.part", { n: i + 1 })} · {rangeOf(h)}
                    </p>
                    <p className={`text-sm font-semibold ${choice?.decision === "reject" ? "text-danger" : "text-ok"}`}>{choice?.decision === "reject" ? t("hunk.summary.rejected") : t("hunk.summary.approved")}</p>
                    {choice?.comment && <p className="break-words text-xs text-muted">{cleanLine(choice.comment, 200)}</p>}
                  </div>
                  <button type="button" aria-label={t("hunk.summary.changeAria", { n: i + 1 })} onClick={() => setIndex(i)} className="min-h-11 shrink-0 px-2 text-sm underline">
                    {t("hunk.summary.change")}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted">{t("hunk.summary.notSent")}</p>
          <button type="button" disabled={disabled} onClick={submit} className="min-h-12 rounded-lg bg-accent px-4 font-semibold text-on-accent active:opacity-80 disabled:opacity-40">
            {rejectedCount === 0 ? t("hunk.submit.all") : approvedCount === 0 ? t("hunk.submit.none") : t("hunk.submit.partial", { approved: approvedCount, rejected: rejectedCount })}
          </button>
          <button type="button" onClick={undo} className="min-h-11 px-2 text-sm underline">
            {t("hunk.undo")}
          </button>
        </>
      )}
    </section>
  );
}
