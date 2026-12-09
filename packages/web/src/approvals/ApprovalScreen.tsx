// =====================================================================================
// FILE INI: layar keputusan = "MEJA TANDA TANGAN" tempat pengguna menyetujui atau menolak dari HP.
// =====================================================================================
//
// Menampilkan APA yang diminta agent secara utuh (perintah shell tanpa dipotong, perubahan berkas sebagai teks
// polos), sisa waktu, dan dua pilihan: setujui, atau tolak dengan alasan yang dibaca agent. Setelah memutuskan,
// layar menjelaskan nasib keputusan itu: dikirim, berhasil, dikalahkan perangkat lain, atau kedaluwarsa.
//
// Yang menentukan sah atau tidaknya keputusan adalah laptop (keputusan pertama yang berlaku, dan yang
// kedaluwarsa ditolak). Layar ini hanya mencegah yang jelas sia-sia: tombol mati saat waktu habis, atau saat
// keputusan sedang jalan atau sudah selesai.
import type { FileDiff, PendingApproval, RiskLevel } from "@agentmon/shared";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../i18n/react";
import type { MessageKey } from "../i18n/id";
import { findEntryForMachine, useRelayEntries, useRelayState, type RelayEntry } from "../relay/RelayProvider";
import { CodeBlock } from "../ui/CodeBlock";
import { splitPiecesByLine } from "../ui/code-lines";
import { Heading } from "../ui/Heading";
import { Link } from "../ui/Link";
import { cleanLine } from "../timeline/describe";
import { LazyDiffViewer } from "../diff/LazyDiffViewer";
import { DiffSummaryView } from "./DiffSummaryView";
import { HunkReview } from "./HunkReview";
import { SecondOpinion } from "./SecondOpinion";
import { RiskBadge, markDanger } from "./risk";
import { describeInput, formatDiff } from "./format";
import { approvalKey, formatRemaining, isExpired, remainingMs, type Resolution } from "./model";
import { useNow } from "./useNow";
import type { DecisionState } from "../relay/relay-store";

const FINAL_LABEL: Record<Resolution, MessageKey> = {
  approved: "approval.final.approved",
  partially_approved: "approval.final.partially_approved",
  denied: "approval.final.denied",
  timed_out: "approval.final.timed_out",
  cancelled: "approval.final.cancelled",
  auto_approved: "approval.final.auto_approved",
  auto_denied: "approval.final.auto_denied",
};

const MAX_COMMENT = 2000;

// Arti tiap level risiko dalam kalimat biasa, dengan warna yang sama dengan lencananya.
const LEVEL_BOX: Record<RiskLevel, string> = {
  high: "bg-danger-soft text-fg",
  medium: "bg-signal-soft text-fg",
  low: "bg-raised text-muted",
};

// Jenis alat dikelompokkan supaya bisa dijelaskan ke orang awam tanpa istilah teknis.
type ToolKind = "bash" | "write" | "edit" | "read" | "web" | "other";

// Hanya nama alat bawaan yang dikenal persis. Mencocokkan potongan kata salah golong (alat MCP "execute_sql"
// bukan terminal); alat yang tidak dikenal dijelaskan dengan namanya sendiri.
const KNOWN_TOOLS: Record<string, ToolKind> = {
  bash: "bash",
  powershell: "bash",
  shell: "bash",
  local_shell: "bash",
  exec_command: "bash",
  write: "write",
  edit: "edit",
  multiedit: "edit",
  notebookedit: "edit",
  apply_patch: "edit",
  read: "read",
  notebookread: "read",
  glob: "read",
  grep: "read",
  ls: "read",
  webfetch: "web",
  websearch: "web",
};

export function toolKind(toolName: string): ToolKind {
  return Object.hasOwn(KNOWN_TOOLS, toolName.toLowerCase()) ? (KNOWN_TOOLS[toolName.toLowerCase()] as ToolKind) : "other";
}

const KIND_ICON: Record<ToolKind, ReactNode> = {
  bash: <path d="M4 6.5l4 3.5-4 3.5M10 15h6" />,
  write: <><path d="M6 2.5h6l4 4v11H6z" /><path d="M11 9.5v5M8.5 12h5" /></>,
  edit: <><path d="M4 16l1-4 8.5-8.5 3 3L8 15z" /><path d="M11.5 5.5l3 3" /></>,
  read: <><path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10z" /><circle cx="10" cy="10" r="2.3" /></>,
  web: <><circle cx="10" cy="10" r="7.5" /><path d="M2.5 10h15M10 2.5c2.2 2.2 2.2 12.8 0 15M10 2.5c-2.2 2.2-2.2 12.8 0 15" /></>,
  other: <><circle cx="10" cy="10" r="2.5" /><path d="M10 2.5v2.5M10 15v2.5M2.5 10H5M15 10h2.5M4.7 4.7l1.8 1.8M13.5 13.5l1.8 1.8M4.7 15.3l1.8-1.8M13.5 6.5l1.8-1.8" /></>,
};

/** Satu kalimat yang menjelaskan permintaan dengan bahasa sehari-hari, untuk pengguna yang bukan programmer. */
function PlainExplanation({ toolName }: { toolName: string }) {
  const { t } = useI18n();
  const kind = toolKind(toolName);
  return (
    <p className="flex items-start gap-3 rounded-xl border border-line bg-surface px-3.5 py-3 text-[0.9375rem]">
      <svg aria-hidden="true" viewBox="0 0 20 20" className="mt-0.5 size-5 shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        {KIND_ICON[kind]}
      </svg>
      <span>{kind === "other" ? t("approval.plain.other", { tool: cleanLine(toolName, 40) }) : t(`approval.plain.${kind}`)}</span>
    </p>
  );
}

// Alasan penolakan siap pakai: orang awam tidak perlu merangkai kalimat untuk agent.
const QUICK_REASONS = ["approval.reason.delete", "approval.reason.ask", "approval.reason.safer", "approval.reason.wait"] as const;

/**
 * Menambah alasan siap pakai ke BELAKANG teks yang sudah ada (tidak pernah menimpa ketikan pengguna), atau
 * mencabut alasan itu saja bila sudah ada. Hasil tidak melebihi batas panjang kolom.
 */
export function toggleReason(current: string, reason: string): string {
  if (current.includes(reason)) {
    return current
      .replace(reason, "")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{2,}/g, "\n")
      .trim();
  }
  const base = current.trimEnd();
  const next = base === "" ? reason : `${base} ${reason}`;
  return next.length > MAX_COMMENT ? current : next;
}

/** Getaran singkat sebagai tanda keputusan terkirim (hanya di HP yang mendukung; diam bila tidak). */
function buzz(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // diabaikan: hanya kenyamanan
  }
}

export function ApprovalScreen({ machineId, approvalId, focusHeading = false }: { machineId: string; approvalId: string; focusHeading?: boolean }) {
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
  return <ApprovalBody entry={entry} machineId={machineId} approvalId={approvalId} focusHeading={focusHeading} />;
}

function BackLink() {
  const { t } = useI18n();
  return (
    <Link to="/" className="back-link">
      {t("approval.back")}
    </Link>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-4">
      <h3 className="text-sm font-bold text-muted">{title}</h3>
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

// Perintah shell; bagian berbahaya disorot hanya bila risikonya sedang atau tinggi. Dihitung sekali per teks (layar
// dirender ulang tiap detik). Sorotan dipecah per baris supaya tiap baris tetap bernomor dan dilipat rapi.
function CommandBlock({ value, highlight, label }: { value: string; highlight: boolean; label: string }) {
  const lines = useMemo(() => (highlight ? splitPiecesByLine(markDanger(value)) : undefined), [value, highlight]);
  const renderLine = lines
    ? (index: number) =>
        lines[index]?.map((piece, i) =>
          piece.danger ? (
            <mark key={i} className="rounded bg-danger-soft px-0.5 font-bold text-danger underline decoration-2 underline-offset-2">
              {piece.text}
            </mark>
          ) : (
            piece.text
          ),
        )
    : undefined;
  return <CodeBlock text={value} label={label} renderLine={renderLine} />;
}

// Nama bidang yang dikenal ditampilkan dalam bahasa manusia; nama aslinya tetap terlihat kecil untuk yang butuh.
const FIELD_LABEL: Record<string, MessageKey> = {
  command: "approval.field.command",
  description: "approval.field.description",
  file_path: "approval.field.file_path",
  path: "approval.field.path",
  notebook_path: "approval.field.notebook_path",
  old_string: "approval.field.old_string",
  new_string: "approval.field.new_string",
  content: "approval.field.content",
  pattern: "approval.field.pattern",
  url: "approval.field.url",
  query: "approval.field.query",
};

// Tombol "Ya, setujui" baru aktif sesaat setelah kotak muncul: dua ketukan cepat di tempat yang sama tidak boleh sampai
// menyetujui (layar bisa bergeser ketika kotak muncul).
const CONFIRM_ARM_MS = 700;

function DiffBlock({ diff }: { diff: FileDiff }) {
  const { t } = useI18n();
  const view = formatDiff(diff);
  return (
    <>
      <p className="text-sm text-muted">{view.kind === "text" && view.isNew ? t("approval.diff.newFile", { path: cleanLine(diff.path, 120) }) : t("approval.diff.file", { path: cleanLine(diff.path, 120) })}</p>
      {diff.sensitive.map((reason) => (
        <p key={reason.code} className="mt-1 rounded-lg bg-warn-bg px-3 py-1.5 text-sm font-semibold text-warn-fg">
          {t("approval.diff.sensitive", { reason: cleanLine(reason.message, 120) })}
        </p>
      ))}
      <div className="mt-2">
        {view.kind === "text" ? (
          view.lines.length === 0 ? (
            <p className="text-sm text-muted">{t("approval.diff.unchanged")}</p>
          ) : (
            <>
              <CodeBlock text={view.lines.join("\n")} label={t("approval.diff")} numbered={false} prefixChars={1} />
              {view.hiddenLines > 0 && <p className="mt-1 text-xs text-muted">{t("approval.diff.hidden", { count: view.hiddenLines })}</p>}
            </>
          )
        ) : view.kind === "unchanged" ? (
          <p className="text-sm text-muted">{view.formatChanged ? t("approval.diff.formatOnly") : t("approval.diff.unchanged")}</p>
        ) : view.kind === "binary" ? (
          <p className="text-sm text-muted">{t("approval.diff.binary")}</p>
        ) : view.kind === "too_large" ? (
          <p className="text-sm text-muted">{t("approval.diff.tooLarge", { message: view.message })}</p>
        ) : (
          <p className="text-sm text-muted">{t("approval.diff.mismatch", { message: view.message })}</p>
        )}
      </div>
    </>
  );
}

// Diff teks yang punya hunk memakai penampil yang dimuat belakangan; selama belum siap (atau gagal dimuat), teks biasa
// yang sama tampil, jadi isi yang akan disetujui tetap terbaca. Jenis lain (biner, terlalu besar, dan seterusnya) cukup teks.
function DiffSection({ diff }: { diff: FileDiff }) {
  const plain = <DiffBlock diff={diff} />;
  if (diff.change.type !== "text" || diff.change.hunks.length === 0) return plain;
  return <LazyDiffViewer diffs={[diff]} fallback={plain} />;
}

// Teks status keputusan dalam bahasa manusia, atau undefined bila belum ada keputusan.
function useDecisionText(decision: DecisionState | undefined): { text: string; tone: "info" | "ok" | "warn" | "bad" } | undefined {
  const { t } = useI18n();
  if (!decision) return undefined;
  const status = decision.status ? t(FINAL_LABEL[decision.status]).toLowerCase() : "";
  switch (decision.phase) {
    case "queued":
      return { text: t("approval.status.queued"), tone: "warn" };
    case "stale":
      return { text: t("approval.status.stale"), tone: "warn" };
    case "sending":
      return { text: t("approval.status.sending"), tone: "info" };
    case "sent":
      return { text: t("approval.status.sent"), tone: "info" };
    case "applied":
      return { text: t("approval.status.applied", { status: status || t(decision.decision === "approve" ? "approval.final.approved" : "approval.final.denied").toLowerCase() }), tone: "ok" };
    case "conflict":
      return decision.status === "timed_out" ? { text: t("approval.status.conflictTimedOut"), tone: "warn" } : { text: t("approval.status.conflict", { status }), tone: "warn" };
    case "expired":
      return { text: t("approval.status.expired"), tone: "warn" };
    case "failed":
      return { text: t(`approval.status.failed.${decision.reason ?? "unconfirmed"}`), tone: "bad" };
  }
}

function ApprovalBody({ entry, machineId, approvalId, focusHeading }: { entry: RelayEntry; machineId: string; approvalId: string; focusHeading: boolean }) {
  const { t } = useI18n();
  const state = useRelayState(entry.store);
  const now = useNow();
  const [comment, setComment] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [hunkMode, setHunkMode] = useState(false);

  const key = approvalKey(machineId, approvalId);
  const pending = state.approvals.find((a) => approvalKey(a.machineId, a.approvalId) === key);
  // Isi permintaan tetap tampil setelah selesai (agar pengguna melihat apa yang diputuskan), walau sudah keluar dari antrean.
  const last = useRef<PendingApproval | undefined>(undefined);
  if (pending) last.current = pending;
  const approval = pending ?? last.current;

  const decision = state.decisions[key];
  const resolution = state.resolved[key];
  const decisionText = useDecisionText(decision);
  const machineName = state.machines.find((m) => m.id === machineId)?.name ?? entry.pairing.machines.find((m) => m.id === machineId)?.name ?? machineId;

  // Aksi yang masih mungkin dilakukan.
  const expired = approval ? isExpired(approval, now) : true;
  const inFlight = decision?.phase === "sending" || decision?.phase === "sent";
  const finished = decision !== undefined && decision.phase !== "failed";
  const canDecide = pending !== undefined && !expired && !inFlight && !finished && resolution === undefined && state.status !== "revoked";

  // Isi yang terpotong tidak boleh disetujui: pengguna tidak melihat semuanya. Menolak tetap bisa.
  const canApprove = canDecide && !approval?.truncated;

  // Kotak konfirmasi risiko tinggi: tertutup sendiri bila Setujui tidak lagi mungkin (offline, kedaluwarsa, dan seterusnya),
  // supaya tidak muncul lagi tiba-tiba; "Ya" baru aktif sesaat setelah kotak muncul; fokus ke Batal tanpa menggulir layar.
  const [armed, setArmed] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!canApprove) setConfirming(false);
  }, [canApprove]);
  useEffect(() => {
    setArmed(false);
    if (!confirming) return;
    cancelRef.current?.focus({ preventScroll: true });
    const timer = setTimeout(() => setArmed(true), CONFIRM_ARM_MS);
    return () => clearTimeout(timer);
  }, [confirming]);

  const textareaId = "approval-comment";

  if (!approval) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        <p role="alert" className="rounded-2xl border border-line bg-surface p-6 text-center text-muted">
          {resolution ? t("approval.resolved", { status: t(FINAL_LABEL[resolution]).toLowerCase() }) : t("approval.notFound")}
        </p>
      </div>
    );
  }

  const fields = describeInput(approval.toolName, approval.toolInput);
  const shell = fields.find((f) => f.kind === "shell");
  const others = fields.filter((f) => f !== shell);
  const level = approval.risk?.level;
  const left = remainingMs(approval, now);
  // Tinjau per bagian hanya bila ada lebih dari satu hunk yang terlihat utuh dan keputusan masih bisa dikirim.
  const canReviewByPart = canApprove && approval.diff?.change.type === "text" && approval.diff.change.hunks.length >= 2;

  return (
    <div className="flex flex-col gap-3">
      <BackLink />
      <header className="flex flex-col gap-2 pb-1">
        {/* Balon kata manga: permintaan agent. Ekornya menunjuk ke baris "dari laptop" di bawahnya. */}
        <div className="bubble mb-3 px-4 py-3">
          <Heading focus={focusHeading} className="text-2xl leading-tight break-words">
            {t("approval.screen.title", { tool: cleanLine(approval.toolName, 60) })}
          </Heading>
        </div>
        <p className="text-sm text-muted">{t("approval.from", { machine: machineName })}</p>
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className={`rounded-full px-2.5 py-0.5 font-bold tabular-nums ${expired || left < 60_000 ? "bg-danger-soft text-danger" : "bg-signal-soft text-warn-fg"}`}>
            {expired ? t("approval.expired") : t("approval.remaining", { time: formatRemaining(left) })}
          </span>
          {level && <RiskBadge level={level} />}
        </p>
        <PlainExplanation toolName={approval.toolName} />
        {level && <p className={`rounded-xl px-3.5 py-2.5 text-sm ${LEVEL_BOX[level]}`}>{t(`approval.level.${level}`)}</p>}
        {approval.summary && <p className="text-[0.9375rem]">{cleanLine(approval.summary, 200)}</p>}
        {approval.risk && approval.risk.reasons.length > 0 && (
          <ul className={`flex flex-col gap-1 border-l-2 pl-3 text-sm ${level === "high" ? "border-danger" : "border-signal"}`}>
            {approval.risk.reasons.map((reason) => (
              <li key={reason.code}>{cleanLine(reason.message, 160)}</li>
            ))}
          </ul>
        )}
        {level && <p className="text-xs text-muted">{t("approval.risk.note")}</p>}
      </header>

      {approval.truncated && (
        <p role="alert" className="rounded-lg bg-warn-bg px-3 py-2 text-sm font-semibold text-warn-fg">
          {t("approval.truncated")}
        </p>
      )}
      {shell && (
        <Section title={t("approval.command")}>
          <CommandBlock value={shell.value} highlight={level === "medium" || level === "high"} label={t("approval.command")} />
        </Section>
      )}
      {others.length > 0 && (
        <Section title={t("approval.input")}>
          <dl className="flex flex-col gap-3.5">
            {others.map((field) => {
              const raw = cleanLine(field.label, 40);
              // Hanya kunci milik peta ini sendiri: nama bidang berasal dari agent ("__proto__", "constructor", ...).
              const known = Object.hasOwn(FIELD_LABEL, field.label) ? FIELD_LABEL[field.label] : undefined;
              const name = known ? t(known) : raw;
              return (
                <div key={field.label}>
                  <dt className="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-sm font-semibold">
                    {name}
                    {known && <span className="font-mono text-xs font-normal text-muted">{raw}</span>}
                  </dt>
                  <dd>
                    <CodeBlock text={field.value} label={name} />
                  </dd>
                </div>
              );
            })}
          </dl>
        </Section>
      )}
      {approval.diffSummary && approval.diffSummary.files.length > 0 && (
        <Section title={t("summary.title")}>
          <DiffSummaryView summary={approval.diffSummary} />
        </Section>
      )}
      <Section title={t("approval.diff")}>{approval.diff ? <DiffSection diff={approval.diff} /> : <p className="text-sm text-muted">{t("approval.diff.none")}</p>}</Section>

      {approval.opinionPending && <SecondOpinion entry={entry} machineId={machineId} sessionId={approval.sessionId} approvalId={approvalId} />}

      {canReviewByPart && approval.diff && (
        hunkMode ? (
          <HunkReview
            diff={approval.diff}
            highRisk={level === "high"}
            disabled={!canApprove}
            onClose={() => setHunkMode(false)}
            onSubmit={(result) => {
              setHunkMode(false);
              if (result.decision === "approve") entry.store.decide(machineId, approvalId, "approve");
              else if (result.decision === "deny") entry.store.decide(machineId, approvalId, "deny", result.comment);
              else entry.store.decide(machineId, approvalId, "partial", undefined, result.hunks);
            }}
          />
        ) : (
          <button type="button" onClick={() => setHunkMode(true)} className="min-h-12 rounded-xl border border-accent/40 bg-accent-soft px-4 font-bold text-accent active:opacity-80">
            {t("hunk.start")}
          </button>
        )
      )}

      <section className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4">
        <label htmlFor={textareaId} className="text-sm font-bold">
          {t("approval.comment.label")}
        </label>
        <textarea
          id={textareaId}
          value={comment}
          maxLength={MAX_COMMENT}
          rows={3}
          disabled={!canDecide}
          onChange={(event) => setComment(event.target.value)}
          aria-describedby="approval-comment-hint"
          className="w-full rounded-xl border border-line bg-bg p-3 text-base text-fg placeholder:text-muted disabled:opacity-60"
        />
        <p id="approval-comment-hint" className="text-xs text-muted">
          {t("approval.comment.hint")}
        </p>
        {canDecide && (
          <div className="mt-1 flex flex-col gap-2">
            <p className="text-xs font-bold text-muted">{t("approval.reasons.label")}</p>
            <div className="flex flex-wrap gap-2">
              {QUICK_REASONS.map((key) => {
                const text = t(key);
                const chosen = comment.includes(text);
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={chosen}
                    onClick={() => setComment((current) => toggleReason(current, text))}
                    className={`min-h-10 rounded-full border px-3.5 text-left text-sm transition-colors active:scale-[0.97] ${chosen ? "border-accent bg-accent-soft font-bold text-accent" : "border-line bg-bg text-fg"}`}
                  >
                    {text}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Status keputusan dan penjelasan; diumumkan ke pembaca layar setiap kali berubah. */}
      <div aria-live="polite" role="status" className="min-h-6">
        {decisionText ? (
          <p
            className={`rounded-xl px-3.5 py-2.5 text-sm font-semibold ${
              decisionText.tone === "bad" ? "bg-danger-soft text-danger" : decisionText.tone === "warn" ? "bg-warn-bg text-warn-fg" : decisionText.tone === "ok" ? "bg-ok/12 text-ok" : "bg-accent-soft text-fg"
            }`}
          >
            {decisionText.text}
          </p>
        ) : expired && resolution === undefined ? (
          <p className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm text-warn-fg">{t("approval.status.expired")}</p>
        ) : resolution !== undefined ? (
          <p className="rounded-xl bg-raised px-3.5 py-2.5 text-sm">{t("approval.resolved", { status: t(FINAL_LABEL[resolution]).toLowerCase() })}</p>
        ) : null}
        {decision?.phase === "queued" && (
          <button type="button" onClick={() => entry.store.cancelQueued(machineId, approvalId)} className="mt-2 min-h-11 rounded-xl border border-line bg-surface px-4 text-sm font-semibold">
            {t("approval.queue.cancel")}
          </button>
        )}
        {state.status !== "online" && canDecide && <p className="mt-2 text-sm text-muted">{t("approval.queue.hint")}</p>}
        {decision?.phase === "failed" && pending && !expired && (
          <button type="button" onClick={() => entry.store.decide(machineId, approvalId, decision.decision, decision.decision === "deny" ? comment : undefined, decision.hunks)} className="mt-2 min-h-11 rounded-xl border border-line bg-surface px-4 text-sm font-semibold">
            {t("approval.retry")}
          </button>
        )}
      </div>

      {/* Tombol keputusan menempel di bawah layar: terjangkau jempol tanpa menggulir isi permintaan yang panjang.
          Tombol tetap tampil (mati) saat keputusan tidak mungkin lagi; alasannya terbaca di status di atasnya. */}
      {/* Selama "Tinjau per bagian", keputusan diambil di kartu bagian itu sendiri: bilah ini disembunyikan supaya tidak
          ada dua tombol Tolak dan Setujui tidak menyetujui seluruh berkas tanpa sengaja. */}
      {!hunkMode && (
      <div className="decision-bar sticky bottom-0 z-10 -mx-4 mt-1 border-t border-line bg-bg/90 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-md">
          {confirming && canApprove && (
            <div
              role="alertdialog"
              aria-labelledby="approval-confirm-title"
              aria-describedby="approval-confirm-reasons"
              onKeyDown={(event) => event.key === "Escape" && setConfirming(false)}
              className="mb-3 flex flex-col gap-2 rounded-2xl border border-danger/60 bg-danger-soft p-3.5"
            >
              <p id="approval-confirm-title" className="font-bold text-danger">
                {t("approval.risk.confirm.title")}
              </p>
              <div id="approval-confirm-reasons">
                {approval.risk?.reasons.map((reason) => (
                  <p key={reason.code} className="text-sm">
                    {cleanLine(reason.message, 160)}
                  </p>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button type="button" ref={cancelRef} onClick={() => setConfirming(false)} className="min-h-12 rounded-xl border border-line bg-surface px-4 font-bold">
                  {t("approval.risk.confirm.back")}
                </button>
                <button
                  type="button"
                  disabled={!armed}
                  onClick={() => {
                    setConfirming(false);
                    buzz([20, 40, 20]);
                    entry.store.decide(machineId, approvalId, "approve");
                  }}
                  className="min-h-12 rounded-xl bg-danger px-4 font-bold text-bg transition-opacity active:opacity-80 disabled:opacity-40"
                >
                  {t("approval.risk.confirm.yes")}
                </button>
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={!canDecide}
              aria-describedby="approval-deny-hint"
              onClick={() => {
                buzz(40);
                entry.store.decide(machineId, approvalId, "deny", comment);
              }}
              className="min-h-13 rounded-xl border border-danger/60 bg-danger-soft px-4 text-[1.0625rem] font-bold text-danger active:opacity-80 disabled:opacity-40"
            >
              {t("approval.deny")}
            </button>
            <button
              type="button"
              disabled={!canApprove}
              aria-describedby="approval-approve-hint"
              onClick={() => {
                if (level === "high") return setConfirming(true);
                buzz([20, 40, 20]);
                entry.store.decide(machineId, approvalId, "approve");
              }}
              className="min-h-13 rounded-xl bg-accent px-4 text-[1.0625rem] font-bold text-on-accent active:opacity-80 disabled:opacity-40"
            >
              {t("approval.approve")}
            </button>
          </div>
          {/* Akibat tiap tombol, dalam kalimat biasa, tepat di bawahnya. */}
          <div className="mt-1.5 grid grid-cols-2 gap-3 text-center text-xs text-muted">
            <span id="approval-deny-hint">{t("approval.deny.hint")}</span>
            <span id="approval-approve-hint">{t("approval.approve.hint")}</span>
          </div>
      </div>
      )}
    </div>
  );
}
