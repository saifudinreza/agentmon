// Pendapat kedua (#056): bahan baca berlabel "dibuat AI" di layar keputusan. Tidak mengubah tombol, risiko, atau apa pun.
import { EventSchema, type AgentMonEvent, type Envelope } from "@agentmon/shared";
import { useEffect, useMemo } from "react";
import { useI18n } from "../i18n/react";
import { useRelayState, type RelayEntry } from "../relay/RelayProvider";
import { sessionKey } from "../relay/relay-store";
import { cleanLine } from "../timeline/describe";

type Opinion = Extract<AgentMonEvent, { type: "approval.opinion" }>["payload"];

export function opinionOf(envelopes: readonly Envelope[], approvalId: string): Opinion | undefined {
  for (const envelope of envelopes) {
    if (envelope.type !== "approval.opinion") continue;
    const parsed = EventSchema.safeParse(envelope);
    if (parsed.success && parsed.data.type === "approval.opinion" && parsed.data.payload.approvalId === approvalId) return parsed.data.payload;
  }
  return undefined;
}

export function SecondOpinion({ entry, machineId, sessionId, approvalId }: { entry: RelayEntry; machineId: string; sessionId: string; approvalId: string }) {
  const { t } = useI18n();
  const state = useRelayState(entry.store);
  useEffect(() => {
    entry.store.openSession(machineId, sessionId);
    return () => entry.store.closeSession(machineId, sessionId);
  }, [entry.store, machineId, sessionId]);
  const events = state.events[sessionKey(machineId, sessionId)];
  const opinion = useMemo(() => opinionOf(events ?? [], approvalId), [events, approvalId]);
  if (!opinion) {
    return (
      <p role="status" className="rounded-2xl border border-dashed border-line bg-surface p-4 text-sm text-muted">
        {t("opinion.pending")}
      </p>
    );
  }

  const tokens = (opinion.inputTokens ?? 0) + (opinion.outputTokens ?? 0);
  const meta = [
    t("opinion.time", { seconds: (opinion.durationMs / 1000).toFixed(1) }),
    opinion.costUsd !== undefined ? t("opinion.cost", { cost: opinion.costUsd.toFixed(4) }) : t("opinion.costUnknown"),
    ...(tokens > 0 ? [t("opinion.tokens", { count: tokens })] : []),
    cleanLine(opinion.model, 40),
  ].join(" · ");

  return (
    <section aria-label={t("opinion.title")} className="rounded-2xl border border-dashed border-line bg-surface p-4">
      <h3 className="text-sm font-semibold text-muted">{t("opinion.title")}</h3>
      {opinion.status === "ok" && opinion.opinion ? (
        <>
          <p className="mt-2 text-sm">{cleanLine(opinion.opinion, 800)}</p>
          {opinion.concerns && opinion.concerns.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-sm">
              {opinion.concerns.map((concern, i) => (
                <li key={i}>{cleanLine(concern, 200)}</li>
              ))}
            </ul>
          )}
          {opinion.partial && <p className="mt-2 text-xs text-muted">{t("opinion.partial")}</p>}
          <p className="mt-2 text-xs text-muted">{t("opinion.note")}</p>
        </>
      ) : (
        <p className="mt-2 text-sm text-muted">{t(opinion.status === "timed_out" ? "opinion.timedOut" : opinion.status === "cancelled" ? "opinion.cancelled" : "opinion.failed")}</p>
      )}
      <p className="mt-2 text-xs text-muted">{meta}</p>
    </section>
  );
}
