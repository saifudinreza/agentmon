import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { I18nProvider } from "../i18n/react";
import { CodeBlock } from "./CodeBlock";

const renderBlock = (text: string) =>
  render(
    <I18nProvider>
      <CodeBlock label="Perintah">{text}</CodeBlock>
    </I18nProvider>,
  );

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("CodeBlock", () => {
  test("bawaan: baris panjang dibungkus (sakelar menyala); mematikannya membuat satu baris, menyalakannya lagi membungkus", () => {
    renderBlock(`curl https://contoh.com/${"a".repeat(300)}`);
    const pre = screen.getByLabelText("Perintah");
    const toggle = screen.getByRole("button", { name: "Bungkus Perintah" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(pre.className).toContain("whitespace-pre-wrap");
    expect(pre.className).toContain("wrap-anywhere");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(pre.className).not.toContain("whitespace-pre-wrap");
    expect(pre.className).toContain("whitespace-pre");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(pre.className).toContain("whitespace-pre-wrap");
  });

  test("dua kotak di satu layar: nama tombolnya berbeda", () => {
    render(
      <I18nProvider>
        <CodeBlock label="Perintah">a</CodeBlock>
        <CodeBlock label="Isi berkas">b</CodeBlock>
      </I18nProvider>,
    );
    expect(screen.getByRole("button", { name: "Salin Perintah" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Salin Isi berkas" })).toBeTruthy();
  });

  test("Salin menyalin teks yang terlihat, mengumumkannya di luar tombol, dan ketukan berulang memulai hitungan ulang", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { container } = renderBlock("npm test");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Salin Perintah" })));
    expect(writeText).toHaveBeenCalledWith("npm test");
    expect(screen.getByRole("button", { name: "Tersalin Perintah" })).toBeTruthy();
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe("Tersalin");

    act(() => vi.advanceTimersByTime(1000));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Tersalin Perintah" })));
    act(() => vi.advanceTimersByTime(1000)); // 2 detik sejak ketukan pertama, 1 detik sejak yang kedua
    expect(screen.getByRole("button", { name: "Tersalin Perintah" })).toBeTruthy();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole("button", { name: "Salin Perintah" })).toBeTruthy();
  });

  test("timer dibatalkan saat kotak dilepas", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => undefined) } });
    const { unmount } = renderBlock("npm test");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Salin Perintah" })));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  test("gagal menyalin (izin ditolak): pesan jelas, tidak melempar galat", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => Promise.reject(new Error("ditolak"))) } });
    renderBlock("npm test");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Salin Perintah" })));
    expect(screen.getByRole("button", { name: "Gagal menyalin Perintah" })).toBeTruthy();
  });
});
