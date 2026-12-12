// @vitest-environment node
// Test ini MEMBANGUN aplikasi sungguhan (seperti `pnpm build`) ke folder sementara, lalu memeriksa hasilnya.
// Inilah yang membuktikan hal-hal yang tidak terlihat dari kode saja: manifest benar-benar dihasilkan dan
// ditautkan, service worker ada, dan kerangka aplikasi masuk daftar yang disimpan untuk offline.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { build } from "vite";
import { checkCryptoIsLazy, measureInitialJs } from "../scripts/check-bundle-size";
import { manifest } from "./pwa/manifest";

const root = join(__dirname, "..");
let out: string;
// Build kedua TANPA minifikasi, hanya untuk memeriksa rangkaian service worker: nama fungsi (precacheAndRoute dan seterusnya)
// hilang di build produksi yang diminifikasi, sedangkan ukuran dan isi aplikasi tetap diperiksa di build produksi (`out`).
let outReadable: string;

beforeAll(async () => {
  // Vitest menyetel NODE_ENV=test, yang membuat React ikut dibundel dalam versi PENGEMBANGAN (jauh lebih besar). Build produksi sungguhan
  // memakai NODE_ENV=production, jadi build di tes ini dipaksa sama supaya ukuran yang diukur adalah ukuran yang benar-benar dikirim.
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    out = mkdtempSync(join(tmpdir(), "agentmon-build-"));
    await build({ root, configFile: join(root, "vite.config.ts"), logLevel: "silent", build: { outDir: out, emptyOutDir: true } });
    outReadable = mkdtempSync(join(tmpdir(), "agentmon-build-readable-"));
    await build({ root, configFile: join(root, "vite.config.ts"), logLevel: "silent", build: { outDir: outReadable, emptyOutDir: true, minify: false } });
  } finally {
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
  }
}, 180_000);
afterAll(() => {
  rmSync(out, { recursive: true, force: true });
  rmSync(outReadable, { recursive: true, force: true });
});

const read = (file: string) => readFileSync(join(out, file), "utf8");
const readReadable = (file: string) => readFileSync(join(outReadable, file), "utf8");

describe("hasil build", () => {
  test("berkas utama ada: index.html, manifest, service worker, dan ikon", () => {
    for (const file of ["index.html", "manifest.webmanifest", "sw.js", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png"]) {
      expect(existsSync(join(out, file)), file).toBe(true);
    }
  });

  test("index.html menautkan manifest dan memuat aplikasi", () => {
    const html = read("index.html");
    expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(html).toMatch(/<script type="module"[^>]+src="\/assets\/index-[\w-]+\.js"/);
    expect(html).toContain('<div id="root"></div>');
  });

  test("manifest hasil build sama dengan yang didefinisikan, dan bisa dibaca sebagai JSON", () => {
    const built = JSON.parse(read("manifest.webmanifest")) as Record<string, unknown>;
    expect(built).toMatchObject({
      name: manifest.name,
      short_name: manifest.short_name,
      start_url: manifest.start_url,
      scope: manifest.scope,
      display: "standalone",
      lang: "id",
      theme_color: manifest.theme_color,
      background_color: manifest.background_color,
    });
    expect(built.icons).toEqual(manifest.icons);
  });

  test("service worker menyimpan kerangka aplikasi untuk offline: halaman, JS, CSS, dan ikon", () => {
    const sw = read("sw.js");
    // Service worker kita sendiri (src/sw.ts) sudah memuat kode workbox di dalamnya; nama fungsinya dicek di build tanpa minifikasi.
    expect(readReadable("sw.js")).toMatch(/precacheAndRoute\(/);
    // Penulisannya berbeda antar mode build (diminifikasi atau tidak): pola ini longgar soal spasi dan tanda kutip.
    const precached = (pathPattern: string) => new RegExp(`["']?url["']?\\s*:\\s*["']${pathPattern}["']`).test(sw);
    expect(precached("index\\.html")).toBe(true);
    expect(precached("assets/index-[\\w-]+\\.js")).toBe(true);
    expect(precached("assets/index-[\\w-]+\\.css")).toBe(true);
    expect(precached("icons/icon-192\\.png")).toBe(true);
    expect(precached("manifest\\.webmanifest")).toBe(true);
  });

  test("navigasi ke alamat mana pun dijawab kerangka aplikasi saat offline (navigateFallback ke index.html)", () => {
    expect(readReadable("sw.js")).toMatch(/NavigationRoute/);
    expect(readReadable("sw.js")).toMatch(/createHandlerBoundToURL\("\/index\.html"\)/);
  });

  test("versi lama di HP dibersihkan dan versi baru langsung mengambil alih", () => {
    const sw = readReadable("sw.js");
    expect(sw).toMatch(/cleanupOutdatedCaches\(\)/);
    expect(sw).toMatch(/skipWaiting\(\)/);
    expect(sw).toMatch(/clients\.claim\(\)/);
  });

  test("service worker menangani push dan ketukan notifikasi, dan teks notifikasi ikut terbawa", () => {
    const sw = readReadable("sw.js");
    expect(sw).toMatch(/addEventListener\("push"/);
    expect(sw).toMatch(/addEventListener\("notificationclick"/);
    expect(sw).toContain("agentmon:navigate");
    // Teks notifikasi (kedua bahasa) harus ada di dalam service worker, bukan hanya di aplikasi.
    expect(sw).toContain("Izin dibutuhkan");
    expect(sw).toContain("Approval needed");
    // Build produksi yang diminifikasi tetap memasang penanganan itu. Polanya spesifik: kata "push" saja ada di banyak
    // tempat (mis. Array.prototype.push) sehingga tidak membuktikan apa pun.
    const production = read("sw.js");
    expect(production).toMatch(/addEventListener\(\s*["'`]push["'`]\s*,/);
    expect(production).toMatch(/addEventListener\(\s*["'`]notificationclick["'`]\s*,/);
  });

  test("service worker terdaftar sebagai skrip klasik yang berdiri sendiri (tanpa import/export di berkasnya)", () => {
    const sw = read("sw.js");
    // Dikompilasi sebagai skrip klasik (bukan modul): import, export, atau import.meta di berkasnya akan melempar SyntaxError.
    expect(() => new vm.Script(sw, { filename: "sw.js" })).not.toThrow();
    // Pembuktian bahwa pemeriksaan ini sungguh membedakan: modul yang sah bukan skrip klasik.
    expect(() => new vm.Script("export const a = 1;")).toThrow(SyntaxError);
  });

  test("tidak ada sourcemap yang ikut terbit", () => {
    expect(readdirSync(join(out, "assets")).filter((f) => f.endsWith(".map"))).toEqual([]);
  });

  test("JS awal di bawah 200 KB gzip (PRD §14)", () => {
    const report = measureInitialJs(out);
    expect(report.ok, `JS awal ${report.totalGzipBytes} byte`).toBe(true);
    expect(report.totalGzipBytes).toBeGreaterThan(10_000); // memang ada React di dalamnya, bukan build kosong
  });

  test("CSP ketat dikirim lewat _headers: skrip hanya dari berkas sendiri (WASM libsodium diizinkan), tanpa unsafe-inline untuk skrip; tidak ada skrip inline di index.html", () => {
    const headers = read("_headers");
    const csp = /Content-Security-Policy: (.+)/.exec(headers)?.[1] ?? "";
    const directive = (name: string) => new RegExp(`${name} ([^;]*)`).exec(csp)?.[1] ?? "";
    expect(directive("script-src")).toBe("'self' 'wasm-unsafe-eval'");
    expect(directive("script-src")).not.toContain("unsafe-inline");
    expect(directive("script-src")).not.toMatch(/(^|\s)'unsafe-eval'/); // hanya wasm-unsafe-eval
    expect(directive("object-src")).toBe("'none'");
    expect(directive("frame-ancestors")).toBe("'none'");
    expect(directive("default-src")).toBe("'self'");
    expect(read("index.html")).not.toMatch(/<script(?![^>]*src=)[^>]*>[^<]/); // tidak ada skrip inline
  });

  test("libsodium tidak di-precache untuk semua pengguna (disimpan saat dipakai, lihat sw-sodium.ts)", () => {
    expect(readReadable("sw.js")).not.toMatch(/libsodium-wrappers/);
  });

  test("libsodium dimuat belakangan: TIDAK ada di JS awal, tetapi ada di salah satu berkas lain hasil build (issue #033)", () => {
    const report = measureInitialJs(out);
    expect(checkCryptoIsLazy(out, report.files.map((f) => f.file))).toEqual([]);
  });

  test("CSS ikut diproses Tailwind: kelas yang dipakai komponen ada dan tema gelap terdefinisi", () => {
    const css = readFileSync(join(out, "assets", readdirSync(join(out, "assets")).find((f) => f.endsWith(".css")) as string), "utf8");
    expect(css).toContain('[data-theme=dark]');
    expect(css).toContain("--c-bg");
    expect(css).toMatch(/\.min-h-11\s*\{\s*min-height:\s*calc\(var\(--spacing\)\s*\*\s*11\)/); // kelas min-h-11 pada tombol layar keputusan
    expect(css).toMatch(/\.panel\s*\{[^}]*box-shadow/); // panel komik (utilitas buatan sendiri di styles.css)
  });
});
