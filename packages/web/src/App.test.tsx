import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { App } from "./App";
import { I18nProvider } from "./i18n/react";
import { stubMatchMedia, setOnline } from "./testing";
import { THEME_COLORS, THEME_STORAGE_KEY } from "./theme/theme";

// Tombol tema ada di tab Pengaturan (#145).
function renderApp(locale?: "id" | "en", path = "/pengaturan") {
  window.history.replaceState(null, "", path);
  return render(
    <I18nProvider {...(locale ? { initialLocale: locale } : {})}>
      <App />
    </I18nProvider>,
  );
}

beforeEach(() => {
  document.head.innerHTML = '<meta name="theme-color" content="#000000">';
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.lang = "";
  window.localStorage.clear();
  setOnline(true);
});
afterEach(cleanup);

describe("tampilan dasar", () => {
  test("Bahasa Indonesia adalah bawaan, dan bahasa halaman ikut diatur", () => {
    stubMatchMedia(true);
    renderApp(undefined, "/");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("AgentMon");
    expect(screen.getByRole("heading", { level: 2, name: "Belum ada laptop terpasang" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("id");
  });

  test("bahasa Inggris tersedia lewat i18n dan mengubah lang halaman", () => {
    stubMatchMedia(true);
    renderApp("en", "/");
    expect(screen.getByRole("heading", { level: 2, name: "No laptop paired yet" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
  });

  test("pilihan bahasa yang tersimpan dipakai saat aplikasi dibuka lagi", () => {
    stubMatchMedia(true);
    window.localStorage.setItem("agentmon.locale", "en");
    renderApp(undefined, "/");
    expect(screen.getByRole("heading", { level: 2, name: "No laptop paired yet" })).toBeTruthy();
  });

  test("tidak ada teks Indonesia yang tertinggal saat bahasa Inggris dipilih", () => {
    stubMatchMedia(true);
    const { container } = renderApp("en");
    expect(container.textContent).not.toMatch(/Belum|laptop terpasang|Tema|Gelap|Terang|Otomatis/);
  });

});

describe("aksesibilitas pilihan tema", () => {
  // Tiga tombol radio asli dalam satu grup bernama "Tema": pembaca layar menyebut nama grup, pilihan, dan mana yang terpilih.
  test("grup bernama Tema berisi tiga pilihan, dan yang aktif ditandai terpilih", () => {
    stubMatchMedia(true);
    renderApp();
    const group = screen.getByRole("group", { name: "Tema" });
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.closest("label")?.textContent)).toEqual(["Otomatis", "Terang", "Gelap"]);
    expect(radios.every((r) => group.contains(r))).toBe(true);
    expect((screen.getByRole("radio", { name: "Terang" }) as HTMLInputElement).checked).toBe(true);
  });

  test("di bahasa Inggris juga berlabel", () => {
    stubMatchMedia(true);
    renderApp("en");
    expect(screen.getByRole("group", { name: "Theme" })).toBeTruthy();
    expect((screen.getByRole("radio", { name: "Light" }) as HTMLInputElement).checked).toBe(true);
  });
});

describe("offline", () => {
  test("pita offline muncul saat jaringan putus dan hilang saat kembali; kerangka tetap tampil", () => {
    stubMatchMedia(true);
    renderApp();
    expect(screen.queryByRole("status")).toBeNull();

    act(() => setOnline(false));
    expect(screen.getByRole("status").textContent).toContain("offline");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("AgentMon"); // kerangka tidak hilang

    act(() => setOnline(true));
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("dibuka saat sudah offline: pita langsung tampil", () => {
    stubMatchMedia(true);
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    renderApp();
    expect(screen.getByRole("status")).toBeTruthy();
  });

  test("pendengar event dilepas saat komponen dilepas (tidak bocor)", () => {
    stubMatchMedia(true);
    const { unmount } = renderApp();
    unmount();
    expect(() => act(() => setOnline(false))).not.toThrow();
  });
});

describe("tema", () => {
  test("belum memilih: terang (kertas manga, tema utama)", () => {
    stubMatchMedia(false);
    renderApp();
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  });

  test("belum memilih: tetap terang walau HP gelap, dan warna bilah status ikut", () => {
    stubMatchMedia(true);
    renderApp();
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute("content")).toBe(THEME_COLORS.light);
  });

  test("tema tetap terpasang di layar mana pun, bukan hanya saat Pengaturan terbuka", () => {
    stubMatchMedia(false);
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    renderApp(undefined, "/");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  test("memilih tema langsung memasangnya dan menyimpannya", () => {
    stubMatchMedia(false);
    renderApp();
    const radio = (name: string) => screen.getByRole("radio", { name }) as HTMLInputElement;
    expect(radio("Terang").checked).toBe(true);

    fireEvent.click(radio("Gelap"));
    expect(radio("Gelap").checked).toBe(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    fireEvent.click(radio("Otomatis"));
    expect(radio("Otomatis").checked).toBe(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("light"); // HP terang
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("system");

    fireEvent.click(radio("Terang"));
    expect(radio("Terang").checked).toBe(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
  });

  test("pilihan yang tersimpan dipulihkan saat aplikasi dibuka lagi, meski HP berkata lain", () => {
    stubMatchMedia(true); // HP gelap
    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    renderApp();
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  });

  test("pada mode otomatis, tema ikut berubah saat pengaturan HP berubah", () => {
    const media = stubMatchMedia(false);
    window.localStorage.setItem(THEME_STORAGE_KEY, "system");
    renderApp();
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    act(() => media.setDark(true));
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  test("pada pilihan manual, perubahan pengaturan HP tidak mengganggu", () => {
    const media = stubMatchMedia(false);
    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    renderApp();
    act(() => media.setDark(true));
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  });

  test("pendengar pengaturan HP dilepas saat dilepas dan saat pilihan berganti (tidak menumpuk)", () => {
    const media = stubMatchMedia(true);
    const { unmount } = renderApp();
    expect(media.listenerCount()).toBe(1);
    fireEvent.click(screen.getByRole("radio", { name: "Gelap" }));
    fireEvent.click(screen.getByRole("radio", { name: "Otomatis" }));
    expect(media.listenerCount()).toBe(1);
    unmount();
    expect(media.listenerCount()).toBe(0);
  });

  test("penyimpanan yang tidak bisa dipakai (mode privat): aplikasi tetap terbuka dan tema tetap berganti", () => {
    stubMatchMedia(true);
    const original = Object.getOwnPropertyDescriptor(window, "localStorage") as PropertyDescriptor;
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("SecurityError");
      },
    });
    try {
      renderApp();
      // Terang -> gelap.
      fireEvent.click(screen.getByRole("radio", { name: "Gelap" }));
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    } finally {
      Object.defineProperty(window, "localStorage", original);
    }
  });
});
