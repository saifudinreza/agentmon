// Beranda: laptop yang terpasang beserta sesinya, dan cara memasangkan laptop baru.
// Memilih layar menurut alamat juga ada di sini (Routes).
import { useEffect, useRef } from "react";
import type { PairingLink } from "@agentmon/shared";
import { ApprovalList } from "./approvals/ApprovalList";
import { ApprovalScreen } from "./approvals/ApprovalScreen";
import { DevicesScreen } from "./devices/DevicesScreen";
import { useI18n } from "./i18n/react";
import { Onboarding } from "./onboarding/Onboarding";
import { e2eStatus, getE2e } from "./e2e/runtime";
import { PairScreen } from "./pairing/PairScreen";
import { PolicyScreen } from "./policy/PolicyScreen";
import { ApprovalsScreen, HistoryScreen } from "./tabs/TabScreens";
import { SettingsScreen } from "./settings/SettingsScreen";
import { RollbackScreen } from "./rollback/RollbackScreen";
import { setPendingLink } from "./pairing/pending";
import { PasteLinkForm } from "./pairing/PasteLinkForm";
import { useRelayEntries, useRelayState, type RelayEntry } from "./relay/RelayProvider";
import { navigate, usePath } from "./router";
import { formatWhen } from "./timeline/format";
import { sessionState } from "./timeline/status";
import { TimelineScreen } from "./timeline/TimelineScreen";
import { TurnScreen } from "./turn/TurnScreen";
import { Heading } from "./ui/Heading";
import { Link } from "./ui/Link";

// Menitipkan tautan hasil tempel (hanya di memori), lalu pindah ke layar pairing.
function startPairing(link: PairingLink) {
  setPendingLink(link);
  navigate("/pair");
}

const MAX_SESSIONS_SHOWN = 20;
/** Beranda hanya menampilkan sesi terbaru; sisanya di tab Riwayat. */
const HOME_SESSIONS_SHOWN = 3;

function safeHost(relayUrl: string): string {
  try {
    return new URL(relayUrl).host;
  } catch {
    return relayUrl;
  }
}

export function RelaySection({ entry, home = false }: { entry: RelayEntry; home?: boolean }) {
  const { t, locale } = useI18n();
  const state = useRelayState(entry.store);
  const host = safeHost(entry.pairing.relayUrl);

  if (state.status === "revoked") {
    return (
      <section role="alert" className="rounded-2xl border border-danger/40 bg-danger-soft p-4">
        <p className="font-bold text-danger">{t("conn.revoked")}</p>
        <p className="mt-1 text-sm text-fg/85">{t("conn.revoked.body")}</p>
      </section>
    );
  }

  // Sebelum daftar pertama tiba, tampilkan laptop yang tersimpan di perangkat (status belum diketahui).
  const machines = state.machinesLoaded ? state.machines : entry.pairing.machines.map((m) => ({ id: m.id, name: m.name, online: false }));

  return (
    <>
      {home && <ApprovalList entry={entry} />}
      {state.syncError && (
        <p role="status" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm text-warn-fg">
          {t("sync.error")}
        </p>
      )}
      {machines.map((machine) => {
        const sessions = state.sessions[machine.id];
        return (
          <section key={`${host}/${machine.id}`} aria-label={machine.name} className="panel overflow-hidden">
            {/* Kepala panel: arsiran titik (screentone) di kanan seperti judul panel manga, nama laptop di atas kertas polos. */}
            <div className="relative flex items-center justify-between gap-3 border-b-2 border-line px-4 py-3">
              <span aria-hidden="true" className="tone tone-fade pointer-events-none absolute inset-0" />
              <div className="relative min-w-0">
                <h2 className="truncate text-lg leading-tight">{machine.name || machine.id}</h2>
                <p className="mt-0.5 truncate text-[0.8125rem] text-muted">{t("home.machine.via", { host })}</p>
              </div>
              {state.machinesLoaded && (
                <p className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 border-line bg-surface px-2.5 py-1 text-xs font-bold ${machine.online ? "text-ok" : "text-muted"}`}>
                  <span aria-hidden="true" className={`size-1.5 rounded-full ${machine.online ? "bg-ok" : "bg-muted"}`} />
                  {machine.online ? t("machine.online") : t("machine.offline")}
                </p>
              )}
            </div>
            {e2eStatus(machine.id) === "no-keys" && (
              <p role="alert" className="mx-4 mt-3 rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm text-warn-fg">
                {t("home.machine.noKeys")}
              </p>
            )}
            {e2eStatus(machine.id) === "ok" && (getE2e()?.gate.stats().rejected ?? 0) + (getE2e()?.gate.stats().plaintextRejected ?? 0) > 0 && (
              <p role="status" className="mx-4 mt-2 text-xs text-muted">
                {t("home.machine.rejected")}
              </p>
            )}

            {sessions === undefined ? (
              <p className="px-4 py-4 text-sm text-muted">{t("sessions.loading")}</p>
            ) : sessions.length === 0 ? (
              <p className="px-4 py-4 text-sm text-muted">{t("sessions.empty")}</p>
            ) : (
              <ul>
                {sessions.slice(0, home ? HOME_SESSIONS_SHOWN : MAX_SESSIONS_SHOWN).map((session) => {
                  const status = sessionState(session);
                  return (
                    <li key={session.sessionId} className="border-b border-line/60 last:border-b-0">
                      <Link
                        to={`/s/${encodeURIComponent(machine.id)}/${encodeURIComponent(session.sessionId)}`}
                        className="flex min-h-14 items-center gap-3 px-4 py-2.5 active:bg-raised"
                      >
                        <span
                          aria-hidden="true"
                          className={`size-2 shrink-0 rounded-full ${status === "active" ? "bg-ok shadow-[0_0_0_4px_color-mix(in_srgb,var(--c-ok)_18%,transparent)]" : "bg-muted"}`}
                        />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="flex items-baseline justify-between gap-3">
                            <span className="font-bold">{t(`session.agent.${session.agent}`)}</span>
                            <span className={`text-xs font-semibold ${status === "active" ? "text-ok" : "text-muted"}`}>{t(`session.status.${status}`)}</span>
                          </span>
                          <span className="truncate text-sm text-muted">
                            {t("session.started", { time: formatWhen(session.startedAt, locale) })}, {t("session.last", { time: formatWhen(session.lastEventAt, locale) })}
                          </span>
                        </span>
                        <span aria-hidden="true" className="chevron" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
            {home && sessions !== undefined && sessions.length > HOME_SESSIONS_SHOWN && (
              <Link to="/riwayat" className="flex min-h-12 items-center justify-between gap-3 border-t border-line px-4 text-sm font-bold active:bg-raised">
                {t("home.sessions.all", { count: Math.min(sessions.length, MAX_SESSIONS_SHOWN) })}
                <span aria-hidden="true" className="chevron" />
              </Link>
            )}
            <Link to={`/p/${encodeURIComponent(machine.id)}`} className="flex min-h-12 items-center justify-between gap-3 border-t border-line bg-bg/40 px-4 text-sm font-semibold text-accent active:bg-raised">
              {t("policy.link")}
              <span aria-hidden="true" className="chevron" />
            </Link>
          </section>
        );
      })}
    </>
  );
}

export function Home({ focusHeading = false }: { focusHeading?: boolean }) {
  const { t } = useI18n();
  const entries = useRelayEntries();
  const hasMachines = entries.some((e) => e.pairing.machines.length > 0);

  return (
    <div className="flex flex-col gap-4">
      {hasMachines ? (
        <>
          <Heading focus={focusHeading} className="page-title">
            {t("tab.home")}
          </Heading>
          {entries.map((entry) => (
            <RelaySection key={entry.pairing.relayUrl} entry={entry} home />
          ))}
        </>
      ) : (
        <>
          <section className="flex flex-col items-center px-4 pt-6 pb-2 text-center">
            {/* Laptop dan HP yang belum tersambung: gambaran langkah yang diminta, bukan hiasan acak. */}
            <svg aria-hidden="true" viewBox="0 0 120 64" className="mb-5 h-16 w-30 text-fg">
              <rect x="6" y="8" width="58" height="38" rx="4" fill="none" stroke="currentColor" strokeWidth="2.5" />
              <path d="M0 52h70" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
              <rect x="90" y="10" width="26" height="46" rx="5" fill="var(--c-signal)" stroke="currentColor" strokeWidth="2.5" />
              <path d="M68 30h18" stroke="currentColor" strokeWidth="2.5" strokeDasharray="3 4" strokeLinecap="round" />
              <rect x="24" y="18" width="22" height="18" rx="2" fill="none" stroke="currentColor" strokeWidth="2.5" />
            </svg>
            <Heading focus={focusHeading} className="text-2xl leading-tight">
              {t("empty.title")}
            </Heading>
            {/* Tiga langkah berurutan: memang sebuah urutan, jadi diberi nomor. */}
            <ol className="mt-5 flex w-full max-w-sm flex-col gap-2 text-left">
              {(["empty.step.install", "empty.step.pair", "empty.step.scan"] as const).map((key, i) => (
                <li key={key} className="flex items-start gap-3 rounded-xl border border-line bg-surface px-3.5 py-3">
                  <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-fg text-sm font-bold text-bg">
                    {i + 1}
                  </span>
                  <span className="pt-0.5 text-[0.9375rem]">{t(key)}</span>
                </li>
              ))}
            </ol>
            <Link to="/panduan" className="mt-4 inline-flex min-h-12 w-full max-w-sm items-center justify-center rounded-xl bg-accent px-4 font-bold text-on-accent active:opacity-80">
              {t("empty.guide")}
            </Link>
          </section>
          <PairSection />
        </>
      )}
    </div>
  );
}

/** Memasangkan laptop lewat tautan yang ditempel. Di beranda saat belum ada laptop, dan di Pengaturan. */
export function PairSection() {
  const { t } = useI18n();
  return (
    <section className="panel p-4">
      <h2 className="text-lg">{t("home.pair.title")}</h2>
      <p className="mt-1 mb-4 text-sm text-muted">{t("home.pair.body")}</p>
      <PasteLinkForm onLink={startPairing} />
    </section>
  );
}

// Alamat /s/<laptop>/<sesi> menjadi timeline. Bagian yang tidak bisa didekode dianggap tidak sah.
function parseTimelinePath(path: string): { machineId: string; sessionId: string } | undefined {
  const match = /^\/s\/([^/]+)\/([^/]+)$/.exec(path);
  if (!match) return undefined;
  try {
    return { machineId: decodeURIComponent(match[1] as string), sessionId: decodeURIComponent(match[2] as string) };
  } catch {
    return undefined;
  }
}

// Alamat /a/<laptop>/<izin> menjadi layar keputusan.
function parseApprovalPath(path: string): { machineId: string; approvalId: string } | undefined {
  const match = /^\/a\/([^/]+)\/([^/]+)$/.exec(path);
  if (!match) return undefined;
  try {
    return { machineId: decodeURIComponent(match[1] as string), approvalId: decodeURIComponent(match[2] as string) };
  } catch {
    return undefined;
  }
}

// Alamat /p/<laptop> menjadi layar aturan otomatis.
function parsePolicyPath(path: string): { machineId: string } | undefined {
  const match = /^\/p\/([^/]+)$/.exec(path);
  if (!match) return undefined;
  try {
    return { machineId: decodeURIComponent(match[1] as string) };
  } catch {
    return undefined;
  }
}

// Alamat /r/<laptop>/<checkpoint> menjadi layar rollback.
function parseRollbackPath(path: string): { machineId: string; checkpointId: string } | undefined {
  const match = /^\/r\/([^/]+)\/([^/]+)$/.exec(path);
  if (!match) return undefined;
  try {
    return { machineId: decodeURIComponent(match[1] as string), checkpointId: decodeURIComponent(match[2] as string) };
  } catch {
    return undefined;
  }
}

// Alamat /t/<laptop>/<sesi>/<giliran> menjadi layar review per giliran.
function parseTurnPath(path: string): { machineId: string; sessionId: string; turnId: string } | undefined {
  const match = /^\/t\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(path);
  if (!match) return undefined;
  try {
    return { machineId: decodeURIComponent(match[1] as string), sessionId: decodeURIComponent(match[2] as string), turnId: decodeURIComponent(match[3] as string) };
  } catch {
    return undefined;
  }
}

/** Memilih layar menurut alamat. */
export function Routes() {
  const path = usePath();
  // Fokus dipindahkan ke judul layar baru hanya untuk perpindahan setelah halaman terbuka, bukan saat pertama dimuat.
  const rendered = useRef(false);
  const focusHeading = rendered.current;
  useEffect(() => {
    rendered.current = true;
  }, []);

  if (path === "/pair") return <PairScreen key="pair" focusHeading={focusHeading} />;
  if (path === "/panduan") return <Onboarding key="panduan" focusHeading={focusHeading} />;
  if (path === "/devices") return <DevicesScreen key="devices" focusHeading={focusHeading} />;
  if (path === "/izin") return <ApprovalsScreen key="izin" focusHeading={focusHeading} />;
  if (path === "/riwayat") return <HistoryScreen key="riwayat" focusHeading={focusHeading} />;
  if (path === "/pengaturan") return <SettingsScreen key="pengaturan" focusHeading={focusHeading} />;
  const approval = parseApprovalPath(path);
  if (approval) return <ApprovalScreen key={`a/${approval.machineId}/${approval.approvalId}`} {...approval} focusHeading={focusHeading} />;
  const policy = parsePolicyPath(path);
  if (policy) return <PolicyScreen key={`p/${policy.machineId}`} {...policy} focusHeading={focusHeading} />;
  const rollback = parseRollbackPath(path);
  if (rollback) return <RollbackScreen key={`r/${rollback.machineId}/${rollback.checkpointId}`} {...rollback} focusHeading={focusHeading} />;
  const turn = parseTurnPath(path);
  if (turn) return <TurnScreen key={`t/${turn.machineId}/${turn.sessionId}/${turn.turnId}`} {...turn} focusHeading={focusHeading} />;
  const timeline = parseTimelinePath(path);
  if (timeline) return <TimelineScreen key={`s/${timeline.machineId}/${timeline.sessionId}`} {...timeline} focusHeading={focusHeading} />;
  return <Home key="home" focusHeading={focusHeading} />;
}
