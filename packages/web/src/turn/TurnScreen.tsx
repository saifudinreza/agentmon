// =====================================================================================
// FILE INI: layar REVIEW PER GILIRAN (issue #041) = "rapor" satu giliran kerja agent setelah ia selesai.
// =====================================================================================
//
// Isinya: rekap (lama, berkas yang berubah, yang ditolak, yang disetujui otomatis), perubahan GABUNGAN tiap berkas (dari checkpoint awal
// giliran sampai sekarang), kolom umpan balik yang membuat agent melanjutkan memperbaiki, dan tautan ke rollback.
//
// Umpan balik hanya bisa dikirim selama laptop MASIH menunggu (jendela singkat setelah giliran selesai). Layar ini menghitung mundurnya dan
// menutup kolomnya saat habis; jawaban laptop tetap yang menentukan (`expired` bila terlambat).
import { EventSchema, TurnDiffResultSchema, TurnFeedbackResultSchema, MAX_TURN_FEEDBACK, type Envelope, type FileDiff } from "@agentmon/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import type { z } from "zod";
import { useNow } from "../approvals/useNow";
import { LazyDiffViewer } from "../diff/LazyDiffViewer";
import { useI18n } from "../i18n/react";
import type { MessageKey } from "../i18n/id";
import { findEntryForMachine, useRelayEntries, useRelayState, type RelayEntry } from "../relay/RelayProvider";
import { sessionKey, type RequestFailure } from "../relay/relay-store";
import { rollbackPath } from "../rollback/RollbackScreen";
import { Heading } from "../ui/Heading";
import { Link } from "../ui/Link";

export function turnPath(machineId: string, sessionId: string, turnId: string): string {
  return `/t/${encodeURIComponent(machineId)}/${encodeURIComponent(sessionId)}/${encodeURIComponent(turnId)}`;
}

const ERROR_KEY: Record<RequestFailure | "bad-reply", MessageKey> = {
  offline: "rollback.error.offline",
  "laptop-offline": "rollback.error.laptopOffline",
  "not-allowed": "rollback.error.notAllowed",
  "rate-limited": "rollback.error.rateLimited",
  unconfirmed: "rollback.error.unconfirmed",
  "bad-reply": "rollback.error.badReply",
};
const DIFF_REASON_KEY = {
  unknown_turn: "turn.diff.unknown_turn",
  no_checkpoint: "turn.diff.no_checkpoint",
  not_in_turn: "turn.diff.not_in_turn",
  unsafe_path: "turn.diff.unsafe_path",
  failed: "turn.diff.failed",
} as const satisfies Record<string, MessageKey>;
const FEEDBACK_RESULT_KEY = {
  queued: "turn.feedback.queued",
  expired: "turn.feedback.expired",
  unknown: "turn.feedback.unknown",
  invalid: "turn.feedback.invalid",
} as const satisfies Record<string, MessageKey>;

type AiSummaryPayload = Extract<z.infer<typeof EventSchema>, { type: "turn.ai_summary" }>["payload"];

/** Ringkasan buatan AI untuk giliran ini, bila ada dan sah. */
export function aiSummaryOf(envelope: Envelope, turnId: string): AiSummaryPayload | undefined {
  if (envelope.type !== "turn.ai_summary") return undefined;
  const parsed = EventSchema.safeParse(envelope);
  return parsed.success && parsed.data.type === "turn.ai_summary" && parsed.data.payload.turnId === turnId ? parsed.data.payload : undefined;
}

type ReviewEvent = { ts: string; payload: Extract<z.infer<typeof EventSchema>, { type: "turn.review_requested" }>["payload"] };

/** Isi rekap giliran dari sebuah event, atau undefined bila bukan rekap giliran yang sah. */
export function reviewOf(envelope: Envelope): ReviewEvent | undefined {
  if (envelope.type !== "turn.review_requested") return undefined;
  const parsed = EventSchema.safeParse(envelope);
  return parsed.success && parsed.data.type === "turn.review_requested" ? { ts: parsed.data.ts, payload: parsed.data.payload } : undefined;
}

function BackLink({ machineId, sessionId }: { machineId: string; sessionId: string }) {
  const { t } = useI18n();
  return (
    <Link to={`/s/${encodeURIComponent(machineId)}/${encodeURIComponent(sessionId)}`} className="inline-flex min-h-11 items-center self-start text-sm text-muted underline">
      {t("turn.back")}
    </Link>
  );
}

export function TurnScreen({ machineId, sessionId, turnId, focusHeading = false }: { machineId: string; sessionId: string; turnId: string; focusHeading?: boolean }) {
  const { t } = useI18n();
  const entries = useRelayEntries();
  const entry = findEntryForMachine(entries, machineId);
  if (!entry) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink machineId={machineId} sessionId={sessionId} />
        <p role="alert" className="rounded-2xl border border-line bg-surface p-6 text-center text-muted">
          {t("approval.notFound")}
        </p>
      </div>
    );
  }
  return <TurnBody entry={entry} machineId={machineId} sessionId={sessionId} turnId={turnId} focusHeading={focusHeading} />;
}

type DiffState = { kind: "loading" } | { kind: "ok"; diff: FileDiff } | { kind: "error"; message: MessageKey };

function TurnBody({ entry, machineId, sessionId, turnId, focusHeading }: { entry: RelayEntry; machineId: string; sessionId: string; turnId: string; focusHeading: boolean }) {
  const { t } = useI18n();
  const state = useRelayState(entry.store);
  const now = useNow();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    entry.store.openSession(machineId, sessionId);
    return () => entry.store.closeSession(machineId, sessionId);
  }, [entry.store, machineId, sessionId]);

  const events = state.events[sessionKey(machineId, sessionId)];
  const event = useMemo(() => {
    for (const envelope of events ?? []) {
      const review = reviewOf(envelope);
      if (review?.payload.turnId === turnId) return review;
    }
    return undefined;
  }, [events, turnId]);
  const ai = useMemo(() => {
    for (const envelope of events ?? []) {
      const found = aiSummaryOf(envelope, turnId);
      if (found) return found;
    }
    return undefined;
  }, [events, turnId]);
  const [diffs, setDiffs] = useState<Record<string, DiffState | undefined>>({});
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<MessageKey | undefined>();
  const [error, setError] = useState<MessageKey | undefined>();

  const back = <BackLink machineId={machineId} sessionId={sessionId} />;
  if (!event) {
    return (
      <div className="flex flex-col gap-3">
        {back}
        <Heading focus={focusHeading} className="text-xl font-semibold">
          {t("turn.title")}
        </Heading>
        <p role="status" className="rounded-2xl border border-line bg-surface p-6 text-center text-muted">
          {t("turn.notFound")}
        </p>
      </div>
    );
  }

  const p = event.payload;
  const deadline = p.awaitingFeedback && p.windowSeconds ? Date.parse(event.ts) + p.windowSeconds * 1000 : undefined;
  const secondsLeft = deadline === undefined ? 0 : Math.max(0, Math.ceil((deadline - now) / 1000));
  const canSend = deadline !== undefined && secondsLeft > 0 && result !== "turn.feedback.queued";

  async function toggleDiff(path: string) {
    if (diffs[path]) return setDiffs((prev) => ({ ...prev, [path]: undefined }));
    setDiffs((prev) => ({ ...prev, [path]: { kind: "loading" } }));
    const response = await entry.store.request(machineId, { type: "turn.diff", turnId, path });
    if (!alive.current) return;
    const done = (next: DiffState) => setDiffs((prev) => ({ ...prev, [path]: next }));
    if (!response.ok) return done({ kind: "error", message: ERROR_KEY[response.reason] });
    const parsed = TurnDiffResultSchema.safeParse(response.reply);
    if (!parsed.success || parsed.data.turnId !== turnId) return done({ kind: "error", message: ERROR_KEY["bad-reply"] });
    done(parsed.data.outcome === "ok" ? { kind: "ok", diff: { ...parsed.data.diff, path } } : { kind: "error", message: DIFF_REASON_KEY[parsed.data.reason] });
  }

  async function sendFeedback() {
    const clean = text.trim();
    if (!clean || sending) return;
    setSending(true);
    setError(undefined);
    const response = await entry.store.request(machineId, { type: "turn.feedback", turnId, text: clean });
    if (!alive.current) return;
    setSending(false);
    if (!response.ok) return setError(ERROR_KEY[response.reason]);
    const parsed = TurnFeedbackResultSchema.safeParse(response.reply);
    if (!parsed.success || parsed.data.turnId !== turnId) return setError(ERROR_KEY["bad-reply"]);
    setResult(FEEDBACK_RESULT_KEY[parsed.data.outcome]);
    if (parsed.data.outcome === "queued") setText("");
  }

  return (
    <div className="flex flex-col gap-3">
      {back}
      <Heading focus={focusHeading} className="text-xl font-semibold">
        {t("turn.title")}
      </Heading>
      <p className="rounded-lg bg-surface px-3 py-2 text-sm">
        {t("turn.summary", { minutes: Math.max(1, Math.round((p.durationMs ?? 0) / 60_000)), files: p.files.length, rejected: p.rejected ?? 0, auto: p.autoApproved ?? 0 })}
      </p>

      {ai && (
        <section aria-label={t("turn.ai.title")} className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold">{t("turn.ai.title")}</h3>
            <span className="rounded-full border border-info px-2 py-0.5 text-xs font-semibold text-info">{t("turn.ai.badge")}</span>
          </div>
          <p className="break-words text-sm">{ai.summary}</p>
          {ai.groups.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className="text-xs font-semibold text-muted">{t("turn.ai.groups")}</p>
              <ul className="flex flex-col gap-2">
                {ai.groups.map((group, index) => (
                  <li key={index} className="rounded-lg bg-bg p-2">
                    <p className="break-words text-sm font-medium">{group.title}</p>
                    <ul className="mt-1 flex flex-col gap-0.5">
                      {group.items.map((item) => (
                        <li key={item.path} className="break-all text-xs text-muted">
                          {item.path}
                          {item.hunkIds && item.hunkIds.length > 0 ? ` · ${t("turn.ai.hunks", { ids: item.hunkIds.join(", ") })}` : ""}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted">{t("turn.ai.warning")}</p>
        </section>
      )}

      <section aria-label={t("turn.files")} className="flex flex-col gap-2">
        <h3 className="font-semibold">{t("turn.files")}</h3>
        <p className="text-xs text-muted">{t("turn.diff.hint")}</p>
        <ul className="flex flex-col gap-2">
          {p.files.map((file) => {
            const diff = diffs[file];
            return (
              <li key={file} className="rounded-xl border border-line bg-surface p-3">
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0 break-all text-sm">{file}</span>
                  <button type="button" aria-expanded={diff !== undefined} onClick={() => void toggleDiff(file)} className="min-h-11 shrink-0 px-2 text-sm underline">
                    {diff ? t("turn.diff.hide") : t("turn.diff.show")}
                  </button>
                </div>
                {diff?.kind === "loading" && <p className="text-sm text-muted">{t("turn.diff.loading")}</p>}
                {diff?.kind === "error" && (
                  <p role="alert" className="text-sm text-danger">
                    {t(diff.message)}
                  </p>
                )}
                {diff?.kind === "ok" && <LazyDiffViewer diffs={[diff.diff]} fallback={<p className="text-sm text-muted">{t("turn.diff.loading")}</p>} />}
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-label={t("turn.feedback.title")} className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4">
        <h3 className="font-semibold">{t("turn.feedback.title")}</h3>
        {deadline === undefined ? (
          <p className="text-sm text-muted">{t("turn.feedback.notWaiting")}</p>
        ) : result === "turn.feedback.queued" ? null : secondsLeft > 0 ? (
          <p role="timer" className="text-sm font-semibold">
            {t("turn.feedback.waiting", { seconds: secondsLeft })}
          </p>
        ) : (
          <p className="text-sm text-muted">{t("turn.feedback.closed")}</p>
        )}
        {canSend && (
          <>
            <label htmlFor="turn-feedback" className="text-sm font-medium">
              {t("turn.feedback.label")}
            </label>
            <textarea id="turn-feedback" value={text} maxLength={MAX_TURN_FEEDBACK} rows={3} onChange={(e) => setText(e.target.value)} className="w-full rounded-lg border border-line bg-bg p-3 text-base text-fg" />
            <p className="text-xs text-muted">{t("turn.feedback.hint")}</p>
            <button type="button" disabled={sending || text.trim() === ""} onClick={() => void sendFeedback()} className="min-h-12 rounded-lg bg-accent px-4 font-semibold text-on-accent disabled:opacity-40">
              {sending ? t("turn.feedback.sending") : t("turn.feedback.send")}
            </button>
          </>
        )}
        <div aria-live="polite">
          {result && <p className={`text-sm ${result === "turn.feedback.queued" ? "font-semibold text-ok" : "text-danger"}`}>{t(result)}</p>}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {t(error)}
            </p>
          )}
        </div>
      </section>

      {p.checkpointId && (
        <section className="flex flex-col gap-1">
          <Link to={rollbackPath(machineId, p.checkpointId)} className="inline-flex min-h-12 items-center justify-center rounded-lg border border-danger px-4 font-semibold text-danger">
            {t("turn.rollback")}
          </Link>
          <p className="text-xs text-muted">{t("turn.rollback.hint")}</p>
        </section>
      )}
    </div>
  );
}
