// Pintu masuk aplikasi: memasang React ke <div id="root"> dan mendaftarkan service worker.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App";
import { initE2eIfPresent, setE2eMarkers } from "./e2e/runtime";
import { e2eMachineIds, loadPairings } from "./pairing/storage";
import { VaultBroken } from "./e2e/VaultBroken";
import { I18nProvider } from "./i18n/react";
// Huruf disimpan bersama aplikasi (bukan dari Google Fonts): CSP hanya mengizinkan berkas sendiri, dan tetap jalan offline.
import "@fontsource-variable/atkinson-hyperlegible-next";
import "@fontsource-variable/atkinson-hyperlegible-mono";
// Huruf judul gaya manga: hanya huruf Latin (berkas kecil).
import "@fontsource/dela-gothic-one/latin-400.css";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Elemen #root tidak ditemukan di index.html");

// Brankas kunci E2E dibuka DULU (dan libsodium dimuat bila ada isinya), supaya event pertama pun lewat gerbang. Brankas yang rusak tidak
// disembunyikan atau dikosongkan: layar menjelaskannya.
async function boot(container: HTMLElement) {
  let broken = false;
  try {
    // Laptop yang ditandai E2E di penyimpanan pairing: gerbang harus hidup (dan brankas bisa dibuka) SEBELUM layar digambar.
    const marked = e2eMachineIds(loadPairings(window.localStorage));
    setE2eMarkers(marked);
    await initE2eIfPresent(undefined, { required: marked.size > 0 });
  } catch {
    broken = true;
  }
  createRoot(container).render(
    <StrictMode>
      <I18nProvider>{broken ? <VaultBroken /> : <App />}</I18nProvider>
    </StrictMode>,
  );
}
void boot(root);

// Service worker = penjaga yang menyimpan berkas aplikasi di HP supaya terbuka saat offline.
// Hanya di build produksi: di mode pengembangan ia menyimpan berkas lama dan membingungkan.
if (import.meta.env.PROD) registerSW({ immediate: true });
