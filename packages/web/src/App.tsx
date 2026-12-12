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
import { usePath } from "./router";
import { ThemeProvider } from "./theme/useTheme";
import { isTabPath, TabBar } from "./ui/TabBar";

function Shell() {
  const { t } = useI18n();
  const online = useOnline();
  const path = usePath();
  const tabs = isTabPath(path);
  // Notifikasi yang diketuk saat aplikasi sudah terbuka memindahkan layar lewat pesan dari service worker.
  useNotificationNavigation();
  // Notifikasi hanya terhubung ke relay pertama (lihat Home.tsx); yang usang dibersihkan saat antrean izinnya dimuat.
  const firstEntry = useRelayEntries()[0];

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-fg pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <header className="sticky top-0 z-20 border-b-2 border-line bg-bg/90 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex min-h-14 w-full max-w-xl items-center justify-between gap-3 px-4 py-1.5">
          <div className="flex min-w-0 items-center gap-3">
            {/* Tanda aplikasi: maskot robot yang sama dengan ikon di layar utama HP. Hiasan, jadi alt kosong. */}
            <img src="/icons/icon-192.png" alt="" width={36} height={36} className="size-9 shrink-0 rounded-[0.6rem] border-2 border-line bg-surface" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <h1 className="text-lg leading-none">{t("app.name")}</h1>
              <ConnectionChip />
            </div>
          </div>
        </div>
      </header>

      {!online && (
        <div role="status" className="border-b border-signal/30 bg-signal-soft px-4 py-2.5 text-center text-sm text-warn-fg">
          {t("offline.banner")}
        </div>
      )}

      {firstEntry && <StaleNotificationCleaner entry={firstEntry} />}

      <main className={`mx-auto flex w-full max-w-xl flex-1 flex-col px-4 pt-5 ${tabs ? "pb-[calc(6rem+env(safe-area-inset-bottom))]" : "pb-[calc(2.5rem+env(safe-area-inset-bottom))]"}`}>
        <Routes />
      </main>
      <TabBar path={path} />
    </div>

  );
}

/** Kerangka aplikasi. `relayFactory` hanya untuk test (mengganti pembuat sambungan ke relay). */
export function App({ relayFactory }: { relayFactory?: RelayStoreFactory } = {}) {
  return (
    <RelayProvider {...(relayFactory ? { factory: relayFactory } : {})}>
      <ThemeProvider>
        <Shell />
      </ThemeProvider>
    </RelayProvider>
  );
}
