
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "../App";
import { I18nProvider } from "../i18n/react";
import { savePairing } from "../pairing/storage";
import type { DeviceConnectionOptions } from "../relay/connection";
import { ev, fakeRelay } from "../relay/fake-relay";
import type { RelayStoreFactory } from "../relay/RelayProvider";
import { createRelayStore, type RelayStore } from "../relay/relay-store";
import { stubMatchMedia } from "../testing";
import { EventRow } from "../timeline/EventRow";
import { turnPath } from "./TurnScreen";

const COMMAND_ID = "11111111-1111-4111-8111-111111111111";
let relay: ReturnType<typeof fakeRelay>;
let connection: DeviceConnectionOptions;
let stores: RelayStore[];
let sent: Array<{ kind: string; machineId?: string; body: Record<string, unknown> }>;
let sendOk: boolean;
let counter: number;
const NOW = Date.parse("2026-11-11T10:00:00.000Z");

const factory: RelayStoreFactory = (pairing) => {
  const store = createRelayStore({
    relayUrl: pairing.relayUrl,
    token: pairing.deviceToken,
    api: relay.api,
    newId: () => `${COMMAND_ID.slice(0, -2)}${String(++counter).padStart(2, "0")}`,
    connect: (options) => {
      connection = options;
      return {
        reconnectNow: vi.fn(),
        status: () => "online" as const,
        close: vi.fn(),
        send: (frame) => {
          if (!sendOk) return false;
          sent.push(frame as (typeof sent)[number]);
          return true;
        },
      };
    },
  });
  stores.push(store);
  return store;
};

function renderApp(path: string) {
  window.history.replaceState(null, "", path);
  return render(
    <I18nProvider>
      <App relayFactory={factory} />
    </I18nProvider>,
  );
}
const lastCommandId = () => sent[sent.length - 1]?.body.commandId as string;
const lastBody = () => sent[sent.length - 1]?.body as Record<string, unknown>;
const replyTo = (body: Record<string, unknown>) => act(() => connection.onReply?.("m1", { commandId: lastCommandId(), turnId: "t1", ...body }));
const recap = (extra: Record<string, unknown> = {}) =>
  ev(0, {
    type: "turn.review_requested",
    ts: "2026-11-11T10:00:00.000Z",
    payload: { turnId: "t1", files: ["/proj/a.ts", "/proj/b.ts"], durationMs: 150_000, rejected: 1, autoApproved: 2, checkpointId: "cp1", awaitingFeedback: true, windowSeconds: 30, ...extra },
  });

const FILE_DIFF = {
  path: "/proj/a.ts",
  toolName: "Turn",
  sensitive: [],
  change: {
    type: "text",
    isNew: false,
    added: 1,
    removed: 1,
    format: { oldEol: "lf", newEol: "lf", oldFinalNewline: true, newFinalNewline: true },
    hunks: [{ id: "h1", oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: [{ type: "remove", text: "lama", oldLine: 1 }, { type: "add", text: "baru", newLine: 1 }] }],
  },
};

beforeEach(() => {
  window.localStorage.clear();
  document.head.innerHTML = '<meta name="theme-color" content="#000000">';
  stubMatchMedia(true);
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  window.scrollBy = vi.fn() as unknown as typeof window.scrollBy;
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  relay = fakeRelay();
  stores = [];
  sent = [];
  sendOk = true;
  counter = 0;
  savePairing(window.localStorage, { relayUrl: "https://relay.contoh.com", deviceId: "d1", deviceToken: "d".repeat(64), machine: { id: "m1", name: "Laptop Kantor", pairedAt: "2026-11-01T00:00:00.000Z" } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

async function open(event = recap()) {
  relay.data.events["m1/s1"] = [event];
  renderApp(turnPath("m1", "s1", "t1"));
  act(() => connection.onStatus("online"));
  await screen.findByText(/150|3 menit/);
}

describe("layar review giliran", () => {
  test("menampilkan rekap: lama, jumlah berkas, yang ditolak dan yang disetujui otomatis", async () => {
    await open();
    expect(screen.getByText("Lama 3 menit · 2 berkas berubah · 1 ditolak · 2 disetujui otomatis")).toBeTruthy();
    expect(screen.getByText("/proj/a.ts")).toBeTruthy();
    expect(screen.getByText("/proj/b.ts")).toBeTruthy();
  });

  test("giliran yang tidak ada di riwayat: dijelaskan, bukan layar kosong", async () => {
    relay.data.events["m1/s1"] = [];
    renderApp(turnPath("m1", "s1", "tidak-ada"));
    act(() => connection.onStatus("online"));
    await screen.findByText("Giliran ini tidak ditemukan di riwayat sesi.");
  });

  test("lihat perubahan: meminta diff gabungan berkas itu ke laptop dan menampilkannya", async () => {
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: "Lihat perubahan" })[0] as HTMLElement);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ kind: "command", machineId: "m1", body: { type: "turn.diff", turnId: "t1", path: "/proj/a.ts" } });
    replyTo({ type: "turn.diff.result", outcome: "ok", diff: FILE_DIFF });
    await screen.findByText("baru");
    fireEvent.click(screen.getByRole("button", { name: "Sembunyikan" }));
    expect(screen.queryByText("baru")).toBeNull();
  });

  test("diff tidak tersedia: alasan ditampilkan", async () => {
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: "Lihat perubahan" })[0] as HTMLElement);
    await waitFor(() => expect(sent).toHaveLength(1));
    replyTo({ type: "turn.diff.result", outcome: "unavailable", reason: "no_checkpoint", message: "x" });
    await screen.findByText(/Tidak ada checkpoint untuk giliran ini/);
  });

  test("jawaban diff dari giliran lain ditolak sebagai tidak dikenal", async () => {
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: "Lihat perubahan" })[0] as HTMLElement);
    await waitFor(() => expect(sent).toHaveLength(1));
    replyTo({ type: "turn.diff.result", outcome: "ok", diff: FILE_DIFF, turnId: "lain" });
    await screen.findByText(/Jawaban laptop tidak dikenal/);
  });

  test("umpan balik: hitung mundur, kirim, dan jawaban queued menandakan agent melanjutkan", async () => {
    await open();
    expect(screen.getByText("Laptop menunggu umpan balik Anda, sisa 30 detik.")).toBeTruthy();
    const send = screen.getByRole("button", { name: "Kirim umpan balik" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true); // kosong tidak bisa dikirim
    fireEvent.change(screen.getByLabelText("Umpan balik untuk agent"), { target: { value: "  tambahkan tes  " } });
    fireEvent.click(send);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(lastBody()).toMatchObject({ type: "turn.feedback", turnId: "t1", text: "tambahkan tes" });
    replyTo({ type: "turn.feedback.result", outcome: "queued" });
    await screen.findByText("Terkirim. Agent melanjutkan pekerjaannya di laptop.");
    expect(screen.queryByLabelText("Umpan balik untuk agent")).toBeNull(); // satu umpan balik per giliran
  });

  test("terlambat: laptop menjawab expired dan kolom tetap ada untuk dibaca ulang", async () => {
    await open();
    fireEvent.change(screen.getByLabelText("Umpan balik untuk agent"), { target: { value: "perbaiki" } });
    fireEvent.click(screen.getByRole("button", { name: "Kirim umpan balik" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    replyTo({ type: "turn.feedback.result", outcome: "expired" });
    await screen.findByText("Terlambat: laptop sudah tidak menunggu, agent sudah berhenti.");
  });

  test("jendela sudah lewat: kolom umpan balik tidak ditampilkan", async () => {
    vi.setSystemTime(NOW + 60_000);
    await open();
    expect(screen.queryByLabelText("Umpan balik untuk agent")).toBeNull();
    expect(screen.getByText("Laptop sudah tidak menunggu umpan balik untuk giliran ini, jadi agent sudah berhenti.")).toBeTruthy();
  });

  test("laptop tidak menunggu sejak awal: dijelaskan, tanpa kolom umpan balik", async () => {
    await open(recap({ awaitingFeedback: false, windowSeconds: undefined }));
    expect(screen.queryByLabelText("Umpan balik untuk agent")).toBeNull();
    expect(screen.getByText(/Laptop tidak menunggu umpan balik untuk giliran ini/)).toBeTruthy();
  });

  test("tautan rollback membawa checkpoint awal giliran; tanpa checkpoint tidak ada tautannya", async () => {
    await open();
    expect(screen.getByRole("link", { name: "Kembalikan ke sebelum giliran ini" }).getAttribute("href")).toBe("/r/m1/cp1");
    cleanup();
    await open(recap({ checkpointId: undefined }));
    expect(screen.queryByRole("link", { name: "Kembalikan ke sebelum giliran ini" })).toBeNull();
  });

  test("gagal terkirim (offline): pesan galat, umpan balik tidak hilang dari kolom", async () => {
    await open();
    sendOk = false;
    fireEvent.change(screen.getByLabelText("Umpan balik untuk agent"), { target: { value: "perbaiki" } });
    fireEvent.click(screen.getByRole("button", { name: "Kirim umpan balik" }));
    await screen.findByText(/Tidak tersambung ke relay/);
    expect((screen.getByLabelText("Umpan balik untuk agent") as HTMLTextAreaElement).value).toBe("perbaiki");
  });
});

describe("baris timeline", () => {
  test("rekap giliran punya tautan ke layar review", () => {
    window.history.replaceState(null, "", "/");
    render(
      <I18nProvider>
        <ul>
          <EventRow event={recap()} />
        </ul>
      </I18nProvider>,
    );
    expect(screen.getByRole("link", { name: "Tinjau giliran ini" }).getAttribute("href")).toBe(turnPath("m1", "s1", "t1"));
  });
});

describe("ringkasan buatan AI", () => {
  const aiEvent = (extra: Record<string, unknown> = {}) =>
    ev(1, {
      type: "turn.ai_summary",
      payload: { turnId: "t1", generatedBy: "ai", summary: "Menambah validasi input pada dua berkas.", groups: [{ title: "Validasi input", items: [{ path: "/proj/a.ts", hunkIds: ["h1", "h2"] }, { path: "/proj/b.ts" }] }], ...extra },
    });

  test("ditampilkan dengan label 'Dibuat AI', peringatan, dan kelompok per maksud", async () => {
    relay.data.events["m1/s1"] = [recap(), aiEvent()];
    renderApp(turnPath("m1", "s1", "t1"));
    act(() => connection.onStatus("online"));
    await screen.findByText("Menambah validasi input pada dua berkas.");
    expect(screen.getByText("Dibuat AI")).toBeTruthy();
    expect(screen.getByText(/tidak memengaruhi penilaian risiko/)).toBeTruthy();
    expect(screen.getByText("Validasi input")).toBeTruthy();
    expect(screen.getByText(/bagian h1, h2/)).toBeTruthy();
  });

  test("tanpa ringkasan AI (mati, gagal, atau lambat): rekap biasa tetap tampil dan tidak ada bagian ringkasan", async () => {
    await open();
    expect(screen.getByText("/proj/a.ts")).toBeTruthy();
    expect(screen.queryByText("Dibuat AI")).toBeNull();
  });

  test("ringkasan untuk giliran lain tidak ditampilkan di giliran ini", async () => {
    relay.data.events["m1/s1"] = [recap(), aiEvent({ turnId: "lain" })];
    renderApp(turnPath("m1", "s1", "t1"));
    act(() => connection.onStatus("online"));
    await screen.findByText("/proj/a.ts");
    expect(screen.queryByText("Dibuat AI")).toBeNull();
  });

  test("teks berisi markup ditampilkan sebagai teks biasa (tidak dirender)", async () => {
    relay.data.events["m1/s1"] = [recap(), aiEvent({ summary: "<img src=x onerror=alert(1)> selesai" })];
    renderApp(turnPath("m1", "s1", "t1"));
    act(() => connection.onStatus("online"));
    await screen.findByText(/<img src=x onerror=alert\(1\)> selesai/);
    expect(document.querySelector("main img")).toBeNull();
  });
});
