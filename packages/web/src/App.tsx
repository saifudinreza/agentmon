// =====================================================================================
// FILE INI: kerangka tampilan aplikasi = "RANGKA RUMAH" yang nanti diisi layar-layar lain.
// =====================================================================================
//
// Isinya baru kerangka: bilah atas (nama aplikasi dan tombol tema), pita peringatan offline, dan
// satu layar kosong yang memandu pengguna memasangkan laptop. Layar pairing (issue berikutnya),
// daftar sesi, dan timeline diisi ke dalam <main> ini.
//
// Tata letak MOBILE-FIRST: dirancang untuk layar HP dulu (satu kolom, tombol minimal 44 piksel
// supaya nyaman disentuh satu tangan, jarak aman untuk notch iPhone), lalu dibatasi lebarnya
// supaya tetap rapi di layar besar.
import { Routes } from "./Home";
import { ConnectionChip } from "./relay/ConnectionChip";
import { RelayProvider, useRelayEntries, type RelayStoreFactory } from "./relay/RelayProvider";
import { useI18n } from "./i18n/react";
import { useOnline } from "./hooks/useOnline";
import { StaleNotificationCleaner } from "./push/stale";
import { useNotificationNavigation } from "./push/useNotificationNavigation";
import { useTheme } from "./theme/useTheme";

function Shell() {
  const { t } = useI18n();
  const online = useOnline();
  const { mode, cycle } = useTheme();
  // Notifikasi yang diketuk saat aplikasi sudah terbuka memindahkan layar lewat pesan dari service worker.
  useNotificationNavigation();
  // Notifikasi hanya terhubung ke relay pertama (lihat Home.tsx); yang usang dibersihkan saat antrean izinnya dimuat.
  const firstEntry = useRelayEntries()[0];
  // Teks yang terlihat di tombol, misalnya "Tema: Otomatis".
  const themeLabel = t("theme.label", { mode: t(`theme.${mode}`) });

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-fg pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <header className="sticky top-0 z-20 border-b border-line/70 bg-bg/85 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex min-h-14 w-full max-w-xl items-center justify-between gap-3 px-4 py-1.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {/* Tanda aplikasi: mata jaga yang mengawasi agent. Hiasan, jadi disembunyikan dari pembaca layar. */}
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-7 shrink-0 text-accent">
              <rect x="1.5" y="1.5" width="21" height="21" rx="7" fill="currentColor" opacity=".16" />
              <path d="M5 12c1.9-3.3 4.2-5 7-5s5.1 1.7 7 5c-1.9 3.3-4.2 5-7 5s-5.1-1.7-7-5Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
              <circle cx="12" cy="12" r="2.7" fill="var(--c-signal)" />
              <circle cx="12" cy="12" r="1.1" fill="var(--c-bg)" />
            </svg>
            <div className="flex min-w-0 flex-col">
              <h1 className="text-[1.0625rem] font-bold leading-tight">{t("app.name")}</h1>
              <ConnectionChip />
            </div>
          </div>
          <button
            type="button"
            onClick={cycle}
            // Nama aksesibel (yang dibaca pembaca layar dan dicari kontrol suara) HARUS memuat teks yang
            // terlihat (WCAG 2.5.3). Kalau hanya "Ganti tema", pengguna tidak pernah mendengar tema
            // yang sedang aktif, dan ucapan "ketuk Tema Otomatis" tidak menemukan tombolnya.
            aria-label={`${t("theme.toggle")}. ${themeLabel}`}
            className="min-h-11 rounded-full px-3 text-sm text-muted active:bg-raised"
          >
            {themeLabel}
          </button>
        </div>
      </header>

      {!online && (
        <div role="status" className="border-b border-signal/30 bg-signal-soft px-4 py-2.5 text-center text-sm text-warn-fg">
          {t("offline.banner")}
        </div>
      )}

      {firstEntry && <StaleNotificationCleaner entry={firstEntry} />}

      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col px-4 pt-5 pb-[calc(2.5rem+env(safe-area-inset-bottom))]">
        <Routes />
      </main>
    </div>

  );
}

/** Kerangka aplikasi. `relayFactory` hanya untuk test (mengganti pembuat sambungan ke relay). */
export function App({ relayFactory }: { relayFactory?: RelayStoreFactory } = {}) {
  return (
    <RelayProvider {...(relayFactory ? { factory: relayFactory } : {})}>
      <Shell />
    </RelayProvider>
  );
}
