// =====================================================================================
// FILE INI: layar aturan otomatis (policy) = melihat aturan aktif, saran aturan, dan mencabut aturan dari HP (issue #038).
// =====================================================================================
//
// Layar ini hanya MENAMPILKAN dan MENGUSULKAN. Yang menentukan adalah laptop:
//   - Daftar aturan dan saran datang dari laptop (`policy.list`). Saran dihitung di laptop dari persetujuan yang berulang, selalu perintah PERSIS (tanpa
//     wildcard) dan tidak pernah aksi berisiko tinggi, karena lolos penilaian mesin policy laptop sebelum dikirim.
//   - Mengaktifkan saran dan mencabut aturan butuh dua ketukan, lalu dikirim sebagai perintah bertanda tangan (E2E). Laptop menolak perubahan tanpa tanda
//     tangan yang sah (`unsigned`), dan menilai ulang usulan sebelum menulis.
import { PolicyRemoteResultSchema, type PolicyRemoteResult } from "@agentmon/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { escapeUnsafe } from "../approvals/format";
import { useI18n } from "../i18n/react";
import type { MessageKey } from "../i18n/id";
import { findEntryForMachine, useRelayEntries, useRelayState, type RelayEntry } from "../relay/RelayProvider";
import type { RequestFailure } from "../relay/relay-store";
import { Heading } from "../ui/Heading";
import { Link } from "../ui/Link";

type Listing = Extract<PolicyRemoteResult, { outcome: "list" }>;
type Refused = Extract<PolicyRemoteResult, { outcome: "refused" }>;
type Pending = { kind: "add"; tool: "Bash" | "PowerShell"; command: string } | { kind: "remove"; ruleId: string };
type Phase = { kind: "loading" } | { kind: "error"; reason: RequestFailure | "bad-reply" } | { kind: "ready"; listing: Listing };
type Notice = { kind: "added" } | { kind: "removed" } | { kind: "refused"; reason: Refused["reason"] } | { kind: "failed"; reason: RequestFailure | "bad-reply" };

const ERROR_KEY: Record<RequestFailure | "bad-reply", MessageKey> = {
  offline: "policy.error.offline",
  "laptop-offline": "policy.error.laptopOffline",
  "not-allowed": "policy.error.notAllowed",
  "rate-limited": "policy.error.rateLimited",
  unconfirmed: "policy.error.unconfirmed",
  "bad-reply": "policy.error.badReply",
};
const REFUSED_KEY: Record<Refused["reason"], MessageKey> = {
  unsigned: "policy.refused.unsigned",
  invalid_command: "policy.refused.invalidCommand",
  not_allowed: "policy.refused.notAllowed",
  duplicate: "policy.refused.duplicate",
  too_many_rules: "policy.refused.tooMany",
  policy_file_invalid: "policy.refused.fileInvalid",
  not_found: "policy.refused.notFound",
  write_failed: "policy.refused.writeFailed",
};
const ACTION_KEY = { allow: "policy.action.allow", ask: "policy.action.ask", deny: "policy.action.deny" } as const;

/** Teks dari berkas laptop ditampilkan sebagai teks biasa: karakter kontrol dibuat terlihat dan panjangnya dibatasi. */
const safe = (text: string, max = 200) => escapeUnsafe(text.length > max ? `${text.slice(0, max)}…` : text);

export function policyPath(machineId: string): string {
  return `/p/${encodeURIComponent(machineId)}`;
}

function BackLink() {
  const { t } = useI18n();
  return (
    <Link to="/" className="inline-flex min-h-11 items-center self-start text-sm text-muted underline">
      {t("approval.back")}
    </Link>
  );
}

export function PolicyScreen({ machineId, focusHeading = false }: { machineId: string; focusHeading?: boolean }) {
  const { t } = useI18n();
  const entries = useRelayEntries();
  const entry = findEntryForMachine(entries, machineId);
  if (!entry) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        <p role="alert" className="rounded-2xl border border-line bg-surface p-6 text-center text-muted">
          {t("approval.notFound")}
        </p>
      </div>
    );
  }
  return <PolicyBody entry={entry} machineId={machineId} focusHeading={focusHeading} />;
}

function PolicyBody({ entry, machineId, focusHeading }: { entry: RelayEntry; machineId: string; focusHeading: boolean }) {
  const { t } = useI18n();
  const state = useRelayState(entry.store);
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [pending, setPending] = useState<Pending | undefined>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | undefined>();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const result = await entry.store.request(machineId, { type: "policy.list" });
    if (!alive.current) return;
    if (!result.ok) return setPhase({ kind: "error", reason: result.reason });
    const parsed = PolicyRemoteResultSchema.safeParse(result.reply);
    if (!parsed.success || parsed.data.outcome !== "list") return setPhase({ kind: "error", reason: "bad-reply" });
    setPhase({ kind: "ready", listing: parsed.data });
  }, [entry, machineId]);

  // Daftar diminta SEKALI begitu koneksi siap (perintah yang dikirim sebelum tersambung pasti gagal).
  const started = useRef(false);
  const online = state.status === "online";
  useEffect(() => {
    if (!online || started.current) return;
    started.current = true;
    void load();
  }, [online, load]);

  async function confirm(action: Pending) {
    setBusy(true);
    setNotice(undefined);
    const body = action.kind === "add" ? { type: "policy.add", tool: action.tool, command: action.command } : { type: "policy.remove", ruleId: action.ruleId };
    const result = await entry.store.request(machineId, body);
    if (!alive.current) return;
    setBusy(false);
    setPending(undefined);
    if (!result.ok) return setNotice({ kind: "failed", reason: result.reason });
    const parsed = PolicyRemoteResultSchema.safeParse(result.reply);
    if (!parsed.success || parsed.data.outcome === "list") return setNotice({ kind: "failed", reason: "bad-reply" });
    if (parsed.data.outcome === "refused") setNotice({ kind: "refused", reason: parsed.data.reason });
    else setNotice({ kind: parsed.data.outcome });
    await load(); // daftar selalu diambil ulang dari laptop: yang tampil adalah yang benar-benar tersimpan
  }

  const listing = phase.kind === "ready" ? phase.listing : undefined;
  return (
    <div className="flex flex-col gap-3">
      <BackLink />
      <Heading focus={focusHeading} className="text-xl font-semibold">
        {t("policy.title")}
      </Heading>
      <p className="text-sm text-muted">{t("policy.intro")}</p>

      <div aria-live="polite" className="flex flex-col gap-3">
        {state.status === "revoked" && (
          <p role="alert" className="rounded-2xl border border-line bg-surface p-4">
            {t("conn.revoked")}
          </p>
        )}
        {phase.kind === "loading" && state.status !== "revoked" && <p className="text-sm text-muted">{online || started.current ? t("policy.loading") : t("policy.connecting")}</p>}

        {phase.kind === "error" && (
          <div role="alert" className="rounded-2xl border border-line bg-surface p-4">
            <p>{t(ERROR_KEY[phase.reason])}</p>
            {phase.reason !== "bad-reply" && (
              <button
                type="button"
                onClick={() => {
                  setPhase({ kind: "loading" });
                  void load();
                }}
                className="mt-2 min-h-11 rounded-lg border border-line px-4 text-sm"
              >
                {t("devices.retry")}
              </button>
            )}
          </div>
        )}

        {notice && (
          <p role={notice.kind === "added" || notice.kind === "removed" ? "status" : "alert"} className="rounded-2xl border border-line bg-surface p-4 text-sm">
            {notice.kind === "added" && t("policy.notice.added")}
            {notice.kind === "removed" && t("policy.notice.removed")}
            {notice.kind === "refused" && t(REFUSED_KEY[notice.reason])}
            {notice.kind === "failed" && t(ERROR_KEY[notice.reason])}
          </p>
        )}

        {listing && (
          <>
            {listing.problems.length > 0 && (
              <div role="alert" className="rounded-2xl border border-line bg-warn-bg p-4 text-sm text-warn-fg">
                <p className="font-semibold">{t("policy.problems")}</p>
                <ul className="mt-1 list-disc pl-5">
                  {listing.problems.map((problem) => (
                    <li key={problem}>{safe(problem, 300)}</li>
                  ))}
                </ul>
              </div>
            )}

            <section aria-label={t("policy.suggestions.title")} className="rounded-2xl border border-line bg-surface p-4">
              <h2 className="text-lg font-semibold">{t("policy.suggestions.title")}</h2>
              {listing.suggestions.length === 0 ? (
                <p className="mt-1 text-sm text-muted">{t("policy.suggestions.empty")}</p>
              ) : (
                <>
                  <p className="mt-1 text-sm text-muted">{t("policy.suggestions.body")}</p>
                  <ul className="mt-2 divide-y divide-line">
                    {listing.suggestions.map((s) => {
                      const asking = pending?.kind === "add" && pending.tool === s.tool && pending.command === s.command;
                      return (
                        <li key={`${s.tool}/${s.command}`} className="py-3">
                          <p className="break-words font-mono text-sm">{safe(s.command)}</p>
                          <p className="text-xs text-muted">{t("policy.suggestions.count", { tool: s.tool, count: s.count })}</p>
                          {asking ? (
                            <div className="mt-2 flex flex-col gap-2">
                              <p className="text-sm">{t("policy.add.confirm", { command: safe(s.command, 80) })}</p>
                              <div className="flex gap-2">
                                <button type="button" disabled={busy} onClick={() => void confirm(pending)} className="min-h-11 flex-1 rounded-lg bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-60">
                                  {busy ? t("policy.working") : t("policy.add.yes")}
                                </button>
                                <button type="button" disabled={busy} onClick={() => setPending(undefined)} className="min-h-11 rounded-lg border border-line px-4 text-sm">
                                  {t("devices.cancel")}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button type="button" disabled={busy} onClick={() => setPending({ kind: "add", tool: s.tool, command: s.command })} className="mt-2 min-h-11 rounded-lg border border-line px-4 text-sm">
                              {t("policy.add.start")}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </section>

            <section aria-label={t("policy.rules.title")} className="rounded-2xl border border-line bg-surface p-4">
              <h2 className="text-lg font-semibold">{t("policy.rules.title")}</h2>
              {listing.rules.length === 0 ? (
                <p className="mt-1 text-sm text-muted">{t("policy.rules.empty")}</p>
              ) : (
                <ul className="mt-2 divide-y divide-line">
                  {listing.rules.map((rule) => {
                    const asking = pending?.kind === "remove" && pending.ruleId === rule.id;
                    const patterns = rule.commands ?? rule.paths ?? [];
                    return (
                      <li key={rule.id} className="py-3">
                        <p className="flex items-baseline justify-between gap-3">
                          <span className="font-medium">{safe(rule.id, 64)}</span>
                          <span className={`text-xs ${rule.action === "deny" ? "font-semibold text-danger" : "text-muted"}`}>{t(ACTION_KEY[rule.action])}</span>
                        </p>
                        <p className="text-xs text-muted">{safe(rule.tool, 64)}</p>
                        {patterns.length > 0 && <p className="break-words font-mono text-sm">{patterns.map((p) => safe(p, 120)).join(" · ")}</p>}
                        {rule.note && <p className="text-xs text-muted">{safe(rule.note, 120)}</p>}
                        {asking ? (
                          <div className="mt-2 flex flex-col gap-2">
                            <p className="text-sm">{t("policy.remove.confirm", { id: safe(rule.id, 64) })}</p>
                            <div className="flex gap-2">
                              <button type="button" disabled={busy} onClick={() => void confirm(pending)} className="min-h-11 flex-1 rounded-lg bg-danger px-4 text-sm font-semibold text-on-accent disabled:opacity-60">
                                {busy ? t("policy.working") : t("policy.remove.yes")}
                              </button>
                              <button type="button" disabled={busy} onClick={() => setPending(undefined)} className="min-h-11 rounded-lg border border-line px-4 text-sm">
                                {t("devices.cancel")}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button type="button" disabled={busy} aria-label={t("policy.remove.aria", { id: safe(rule.id, 64) })} onClick={() => setPending({ kind: "remove", ruleId: rule.id })} className="mt-2 min-h-11 rounded-lg border border-line px-4 text-sm">
                            {t("policy.remove.start")}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
