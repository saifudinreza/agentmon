// Antrean izin yang menunggu keputusan, di beranda. Yang berisiko tinggi di atas (FR-27) dan tiap baris
// menampilkan sisa waktu. Permintaan yang sudah lewat batas waktunya tidak ditampilkan (tidak bisa diputuskan).
import type { PendingApproval } from "@agentmon/shared";
import { useState, type CSSProperties } from "react";
import { useI18n } from "../i18n/react";
import { useRelayState, type RelayEntry } from "../relay/RelayProvider";
import { cleanLine } from "../timeline/describe";
import { PATH_KEYS, shortenPath } from "../timeline/path";
import { Link } from "../ui/Link";
import { describeInput } from "./format";
import { RiskBadge } from "./risk";
import { formatRemaining, isExpired, remainingMs } from "./model";
import { useNow } from "./useNow";


/** Satu baris yang menggambarkan apa yang diminta: perintah, berkas, atau ringkasan. */
export function targetOf(approval: PendingApproval): string {
  const field = describeInput(approval.toolName, approval.toolInput)[0];
  if (approval.summary !== undefined || !field) return cleanLine(approval.summary ?? "", 100);
  // Jalur berkas diringkas untuk daftar; layar keputusan (yang dibuka dengan mengetuk baris) menampilkan jalur UTUH.
  return PATH_KEYS.has(field.label) ? shortenPath(cleanLine(field.value, 500)) : cleanLine(field.value, 100);
}

export const approvalPath = (machineId: string, approvalId: string) => `/a/${encodeURIComponent(machineId)}/${encodeURIComponent(approvalId)}`;

export function ApprovalList({ entry }: { entry: RelayEntry }) {
  const { t } = useI18n();
  const state = useRelayState(entry.store);
  const now = useNow();
  const items = state.approvals.filter((a) => !isExpired(a, now));
  if (items.length === 0) {
    // Antrean kosong: katakan dengan jelas bahwa tidak ada yang perlu dilakukan, supaya pengguna tidak menebak-nebak.
    // Hanya saat tersambung: offline, antrean di HP bisa usang, jadi "tidak ada" belum tentu benar.
    if (!state.approvalsLoaded || state.status !== "online") return null;
    return (
      <div className="flex items-start gap-3 panel px-4 py-3.5">
        <svg aria-hidden="true" viewBox="0 0 20 20" className="mt-0.5 size-5 shrink-0 text-ok" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="10" cy="10" r="8" />
          <path d="M6.5 10.2l2.4 2.4 4.6-4.8" />
        </svg>
        <div>
          <p className="font-bold">{t("home.calm.title")}</p>
          <p className="text-sm text-muted">{t("home.calm.body")}</p>
        </div>
      </div>
    );
  }

  const machineName = (id: string) => state.machines.find((m) => m.id === id)?.name ?? entry.pairing.machines.find((m) => m.id === id)?.name ?? id;

  return (
    // Panel kuning dengan garis fokus manga: satu-satunya tempat yang "berteriak", karena di sinilah keputusanmu ditunggu.
    // Teks di atas kuning selalu tinta (#16161a), di tema terang maupun gelap, supaya kontrasnya tetap tinggi.
    <section aria-label={t("approval.queue.title")} className="relative flex flex-col gap-3 overflow-hidden rounded-2xl border border-line bg-signal p-3 text-[#16161a] shadow-[3px_3px_0_var(--c-shadow)] [--c-accent:#16161a]">
      <span aria-hidden="true" className="speed pointer-events-none absolute inset-0 opacity-45 [--c-fg:#16161a]" />
      <h2 className="relative flex items-center gap-2 px-1 text-base">
        <span aria-hidden="true" className="relative flex size-2.5">
          <span className="absolute inset-0 animate-ping rounded-full bg-[#16161a] opacity-50 motion-reduce:hidden" />
          <span className="relative size-2.5 rounded-full bg-[#16161a]" />
        </span>
        {t("approval.queue.title")}
        <span className="rounded-full bg-[#16161a] px-2 font-sans text-sm font-bold text-[#ffd400] tabular-nums">{items.length}</span>
      </h2>
      <ul className="relative flex flex-col gap-2.5">
        {items.map((approval) => {
          const left = remainingMs(approval, now);
          const level = approval.risk?.level;
          const target = targetOf(approval);
          const urgent = left < 60_000;
          return (
            <li key={`${approval.machineId}/${approval.approvalId}`}>
              <Link
                to={approvalPath(approval.machineId, approval.approvalId)}
                aria-label={`${t("approval.queue.item", { tool: approval.toolName })}. ${t("approval.remaining", { time: formatRemaining(left) })}`}
                className={`relative flex flex-col gap-2 overflow-hidden rounded-xl border bg-surface px-4 pt-3.5 pb-4 text-fg shadow-[2px_2px_0_#16161a] transition-transform active:scale-[0.985] motion-reduce:transition-none ${level === "high" ? "border-danger" : "border-line"}`}
              >
                <span className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-[1.0625rem] font-bold">{cleanLine(approval.toolName, 60)}</span>
                    {level ? <RiskBadge level={level} /> : null}
                  </span>
                  <span className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-sm font-bold tabular-nums ${urgent ? "bg-danger text-bg" : "bg-fg text-bg"}`}>{t("approval.remaining", { time: formatRemaining(left) })}</span>
                </span>
                {/* Balon kata: yang diminta agent, dengan ekor menunjuk ke nama laptop di bawahnya. */}
                {target && (
                  <span className="bubble mb-3 px-3 py-2">
                    <span className="line-clamp-4 font-mono text-[0.875rem] whitespace-pre-wrap text-fg wrap-anywhere">{target}</span>
                  </span>
                )}
                {approval.risk?.reasons[0] && <span className="text-sm text-muted">{cleanLine(approval.risk.reasons[0].message, 120)}</span>}
                <span className="flex items-center justify-between gap-3 text-xs text-muted">
                  <span className="truncate">{machineName(approval.machineId)}</span>
                  <span aria-hidden="true" className="chevron" />
                </span>
                <TimeBar approval={approval} left={left} urgent={urgent} />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Bilah tipis di tepi bawah kartu yang menyusut sampai waktu habis: sisa waktu terbaca sekilas tanpa membaca angka.
 * Panjang awal dan durasi dihitung SEKALI saat kartu muncul; selebihnya animasi CSS (tidak digambar ulang tiap detik).
 */
function TimeBar({ approval, left, urgent }: { approval: PendingApproval; left: number; urgent: boolean }) {
  const [start] = useState(() => {
    const total = Date.parse(approval.expiresAt) - Date.parse(approval.requestedAt);
    // Tanggal tidak sah (NaN) atau terbalik: bilah penuh lalu tetap menyusut sesuai sisa waktu.
    const from = Number.isFinite(total) && total > 0 ? Math.min(1, Math.max(0, left / total)) : 1;
    return { from, duration: Number.isFinite(left) ? Math.max(0, left) : 0 };
  });
  return (
    // Dengan "kurangi gerakan", bilah disembunyikan (bilah diam menyesatkan); sisa waktu tetap tertulis sebagai angka.
    <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1 bg-line/50 motion-reduce:hidden">
      <span
        className={`drain block h-full ${urgent ? "bg-danger" : "bg-signal"}`}
        style={{ "--from": start.from, "--duration": `${start.duration}ms` } as CSSProperties}
      />
    </span>
  );
}
