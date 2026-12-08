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

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const TABS: Array<{ to: TabPath; label: MessageKey; icon: ReactNode }> = [
  { to: "/", label: "tab.home", icon: <path {...stroke} d="M4 11l8-6 8 6v8a1 1 0 0 1-1 1h-4v-5h-6v5H5a1 1 0 0 1-1-1z" /> },
  {
    to: "/izin",
    label: "tab.approvals",
    icon: (
      <>
        <path {...stroke} d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
        <path {...stroke} d="M9 12l2 2 4-4" />
      </>
    ),
  },
  {
    to: "/riwayat",
    label: "tab.history",
    // Empat panel komik: riwayat dibaca seperti halaman manga.
    icon: (
      <>
        <rect {...stroke} x="4" y="3" width="7" height="8" />
        <rect {...stroke} x="13" y="3" width="7" height="5" />
        <rect {...stroke} x="13" y="10" width="7" height="11" />
        <rect {...stroke} x="4" y="13" width="7" height="8" />
      </>
    ),
  },
  {
    to: "/pengaturan",
    label: "tab.settings",
    icon: (
      <>
        <circle {...stroke} cx="12" cy="12" r="3" />
        <path {...stroke} d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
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
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 pt-1.5 pb-1 text-xs ${current ? "font-bold text-fg" : "font-semibold text-muted active:text-fg"}`}
              >
                <span aria-hidden="true" className={`relative flex h-7 w-13 items-center justify-center rounded-full ${current ? "bg-fg text-bg" : ""}`}>
                  <svg viewBox="0 0 24 24" className="size-[22px]">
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
