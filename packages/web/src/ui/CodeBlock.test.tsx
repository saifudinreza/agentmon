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
  test("bawaan: baris panjang dibungkus, termasuk kata tanpa spasi; bisa diubah ke satu baris dan kembali", () => {
    renderBlock(`curl https://contoh.com/${"a".repeat(300)}`);
    const pre = screen.getByLabelText("Perintah");
    expect(pre.className).toContain("whitespace-pre-wrap");
    expect(pre.className).toContain("wrap-anywhere");

    fireEvent.click(screen.getByRole("button", { name: "Satu baris" }));
    expect(pre.className).not.toContain("whitespace-pre-wrap");
    expect(pre.className).toContain("whitespace-pre");

    fireEvent.click(screen.getByRole("button", { name: "Bungkus" }));
    expect(pre.className).toContain("whitespace-pre-wrap");
  });

  test("Salin menyalin teks yang terlihat dan memberi tanda tersalin", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    renderBlock("npm test");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Salin" })));
    expect(writeText).toHaveBeenCalledWith("npm test");
    expect(screen.getByRole("button", { name: "Tersalin" })).toBeTruthy();
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByRole("button", { name: "Salin" })).toBeTruthy();
  });

  test("gagal menyalin (izin ditolak): pesan jelas, tidak melempar galat", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => Promise.reject(new Error("ditolak"))) } });
    renderBlock("npm test");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Salin" })));
    expect(screen.getByRole("button", { name: "Gagal menyalin" })).toBeTruthy();
  });
});
