// Menu bawah seperti aplikasi native (#145): empat tab utama, selalu di jangkauan jempol.
// Hanya tampil di layar utama tiap tab. Layar detail (keputusan izin, timeline, rollback, dan seterusnya) punya tombol
// kembali sendiri, dan layar keputusan memakai bagian bawah untuk tombol Setujui dan Tolak.
import type { PendingApproval } from "@agentmon/shared";
import { useCallback, useSyncExternalStore, type ReactNode } from "react";
import { isExpired } from "../approvals/model";
import { useNow } from "../approvals/useNow";
import { useI18n } from "../i18n/react";
import type { MessageKey } from "../i18n/id";
import { useRelayEntries, type RelayEntry } from "../relay/RelayProvider";
import { Link } from "./Link";

export const TAB_PATHS = ["/", "/izin", "/riwayat", "/pengaturan"] as const;
export type TabPath = (typeof TAB_PATHS)[number];

export function isTabPath(path: string): path is TabPath {
  return (TAB_PATHS as readonly string[]).includes(path);
}

/** Jumlah izin yang masih bisa diputuskan, dari semua relay. Ikut berkurang saat izin kedaluwarsa (useNow berdetak). */
export function usePendingCount(): number {
  const entries = useRelayEntries();
  const now = useNow(10_000);
  const subscribe = useCallback(
    (notify: () => void) => {
      const unsubscribers = entries.map((e) => e.store.subscribe(notify));
      return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
    },
    [entries],
  );
  // Snapshot = daftar izin dari tiap store (referensi stabil selama store tidak berubah); hitungan dengan waktu sekarang di luar.
  const lists = useSyncExternalStore(subscribe, () => approvalsOf(entries));
  return lists.reduce((sum, list) => sum + list.filter((a) => !isExpired(a, now)).length, 0);
}

// Referensi array yang sama selama tidak ada store yang berubah, supaya useSyncExternalStore tidak menggambar ulang terus.
let lastLists: ReadonlyArray<readonly PendingApproval[]> = [];
function approvalsOf(entries: RelayEntry[]): ReadonlyArray<readonly PendingApproval[]> {
  const next = entries.map((e) => e.store.getState().approvals);
  if (next.length === lastLists.length && next.every((list, i) => list === lastLists[i])) return lastLists;
  lastLists = next;
  return next;
}

// Satu gaya garis untuk keempat ikon (kanvas 24, garis 2, ujung membulat), supaya tampak satu keluarga.
const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const TABS: Array<{ to: TabPath; label: MessageKey; icon: ReactNode }> = [
  {
    to: "/",
    label: "tab.home",
    icon: (
      <>
        <path {...stroke} d="M3.5 10.5 12 3.8l8.5 6.7" />
        <path {...stroke} d="M5.5 9v10.2a.8.8 0 0 0 .8.8H10v-5.5h4V20h3.7a.8.8 0 0 0 .8-.8V9" />
      </>
    ),
  },
  {
    to: "/izin",
    label: "tab.approvals",
    // Perisai bercentang: izin yang Anda jaga.
    icon: (
      <>
        <path {...stroke} d="M12 3.2 19 6v5.2c0 4.3-2.9 7.8-7 9.6-4.1-1.8-7-5.3-7-9.6V6z" />
        <path {...stroke} d="m8.8 12.2 2.2 2.2 4.2-4.4" />
      </>
    ),
  },
  {
    to: "/riwayat",
    label: "tab.history",
    // Jam dengan panah mundur: apa yang sudah terjadi.
    icon: (
      <>
        <path {...stroke} d="M4.6 13.6A7.6 7.6 0 1 0 5.9 7" />
        <path {...stroke} d="M4.4 3.8V7.4H8" />
        <path {...stroke} d="M12 8.2V12l2.8 1.8" />
      </>
    ),
  },
  {
    to: "/pengaturan",
    label: "tab.settings",
    // Tiga penggeser: atur sesuai selera.
    icon: (
      <>
        <path {...stroke} d="M4 6.5h9M17 6.5h3M4 12h2M10 12h10M4 17.5h7M15 17.5h5" />
        <circle {...stroke} cx="15" cy="6.5" r="2" />
        <circle {...stroke} cx="8" cy="12" r="2" />
        <circle {...stroke} cx="13" cy="17.5" r="2" />
      </>
    ),
  },
];

export function TabBar({ path }: { path: string }) {
  const { t } = useI18n();
  const pending = usePendingCount();
  if (!isTabPath(path)) return null;
  return (
    <nav aria-label={t("tab.label")} className="tab-bar fixed inset-x-0 bottom-0 z-20 border-t-2 border-line bg-surface pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]">
      <ul className="mx-auto grid w-full max-w-xl grid-cols-4">
        {TABS.map((tab) => {
          const current = tab.to === path;
          const badge = tab.to === "/izin" && pending > 0 ? pending : 0;
          return (
            <li key={tab.to}>
              <Link
                to={tab.to}
                {...(current ? { "aria-current": "page" as const } : {})}
                {...(badge ? { "aria-label": `${t(tab.label)}, ${t("tab.pending", { count: badge })}` } : {})}
                className={`flex min-h-15 flex-col items-center justify-center gap-1 pt-2 pb-1.5 text-[0.75rem] leading-none ${current ? "font-bold text-fg" : "font-semibold text-muted active:text-fg"}`}
              >
                <span aria-hidden="true" className={`relative flex h-8 w-14 items-center justify-center rounded-full transition-colors motion-reduce:transition-none ${current ? "bg-fg text-bg" : ""}`}>
                  <svg viewBox="0 0 24 24" className="size-6">
                    {tab.icon}
                  </svg>
                  {badge > 0 && (
                    <span className="absolute -top-1 right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-surface bg-danger px-1 text-[11px] leading-none font-bold text-bg tabular-nums">
                      {badge > 99 ? "99+" : badge}
                    </span>
                  )}
                </span>
                {t(tab.label)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
