import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { App } from "../App";
import { I18nProvider } from "../i18n/react";
import { stubMatchMedia } from "../testing";

function renderAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(
    <I18nProvider>
      <App />
    </I18nProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  stubMatchMedia(false);
});
afterEach(cleanup);

describe("menu bawah (#145)", () => {
  test("tampil di layar utama tab, dengan tab aktif ditandai aria-current", () => {
    renderAt("/riwayat");
    const nav = screen.getByRole("navigation", { name: "Menu utama" });
    const links = Array.from(nav.querySelectorAll("a"));
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/", "/izin", "/riwayat", "/pengaturan"]);
    expect(screen.getByRole("link", { name: "Riwayat" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Beranda" }).getAttribute("aria-current")).toBeNull();
  });

  test("berpindah tab tanpa memuat ulang, dan judul besar ikut berganti", () => {
    renderAt("/");
    fireEvent.click(screen.getByRole("link", { name: "Pengaturan" }));
    expect(window.location.pathname).toBe("/pengaturan");
    expect(screen.getByRole("heading", { level: 2, name: "Pengaturan" })).toBeTruthy();
  });

  test.each(["/a/m1/x", "/s/m1/s1", "/devices", "/panduan"])("disembunyikan di layar detail %s", (path) => {
    renderAt(path);
    expect(screen.queryByRole("navigation", { name: "Menu utama" })).toBeNull();
  });

  test("tanpa izin yang menunggu, tab Izin tidak memakai lencana", () => {
    renderAt("/");
    expect(screen.getByRole("link", { name: "Izin" })).toBeTruthy();
  });
});
