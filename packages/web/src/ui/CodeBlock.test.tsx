import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { I18nProvider } from "../i18n/react";
import { CodeBlock } from "./CodeBlock";

const renderBlock = (text: string) =>
  render(
    <I18nProvider>
      <CodeBlock text={text} label="Perintah" />
    </I18nProvider>,
  );

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("CodeBlock", () => {
  test("bawaan: baris panjang dilipat (sakelar menyala); mematikannya membuat satu baris, menyalakannya lagi melipat", () => {
    renderBlock(`cd proyek\ncurl https://contoh.com/${"a".repeat(300)}`);
    const pre = screen.getByLabelText("Perintah");
    const toggle = screen.getByRole("button", { name: "Lipat baris Perintah" });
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

  test("isi teks kotak sama persis dengan teks aslinya (nomor baris tidak ikut), tiap baris bernomor dan menjorok sesuai indentasinya", () => {
    const text = "if (x) {\n    jalankan();\n}";
    renderBlock(text);
    const pre = screen.getByLabelText("Perintah");
    expect(pre.textContent).toBe(text);
    expect(pre.hasAttribute("data-numbered")).toBe(true);
    const lines = pre.querySelectorAll<HTMLElement>(".code-line");
    expect(lines.length).toBe(3);
    expect(lines[0]?.style.getPropertyValue("--hang")).toBe("2ch");
    expect(lines[1]?.style.getPropertyValue("--hang")).toBe("6ch");
    expect(screen.getByText("3 baris")).toBeTruthy();
  });

  test("baris baru di akhir teks tidak menjadi baris kosong tambahan, dan isi teks tetap sama persis", () => {
    renderBlock("satu\ndua\n");
    const pre = screen.getByLabelText("Perintah");
    expect(pre.textContent).toBe("satu\ndua\n");
    expect(pre.querySelectorAll(".code-line").length).toBe(2);
    expect(screen.getByText("2 baris")).toBeTruthy();
  });

  test("satu baris: tanpa nomor dan tanpa sakelar lipat (selalu dilipat), Salin tetap ada", () => {
    renderBlock(`curl https://contoh.com/${"a".repeat(300)}`);
    const pre = screen.getByLabelText("Perintah");
    expect(pre.hasAttribute("data-numbered")).toBe(false);
    expect(pre.className).toContain("whitespace-pre-wrap");
    expect(screen.queryByRole("button", { name: "Lipat baris Perintah" })).toBeNull();
    expect(screen.getByRole("button", { name: "Salin Perintah" })).toBeTruthy();
  });

  test("Salin menyalin teks utuh beserta baris barunya, tanpa nomor baris", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    renderBlock("satu\ndua");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Salin Perintah" })));
    expect(writeText).toHaveBeenCalledWith("satu\ndua");
  });

  test("dua kotak di satu layar: nama tombolnya berbeda", () => {
    render(
      <I18nProvider>
        <CodeBlock text="a" label="Perintah" />
        <CodeBlock text="b" label="Isi berkas" />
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
