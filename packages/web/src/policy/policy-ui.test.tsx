import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "../App";
import { I18nProvider } from "../i18n/react";
import { savePairing } from "../pairing/storage";
import type { DeviceConnectionOptions } from "../relay/connection";
import { fakeRelay } from "../relay/fake-relay";
import type { RelayStoreFactory } from "../relay/RelayProvider";
import { createRelayStore, type RelayStore } from "../relay/relay-store";
import { stubMatchMedia } from "../testing";

const COMMAND_ID = "11111111-1111-4111-8111-111111111111";
let relay: ReturnType<typeof fakeRelay>;
let connection: DeviceConnectionOptions;
let stores: RelayStore[];
let sent: Array<{ kind: string; machineId?: string; body: Record<string, unknown> }>;
let sendOk: boolean;
let counter: number;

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
const replyTo = (body: Record<string, unknown>) => act(() => connection.onReply?.("m1", { type: "policy.result", commandId: lastCommandId(), ...body }));
const RULE = { id: "tes", action: "allow", tool: "Bash", commands: ["npm test"] };
const listReply = (extra: Record<string, unknown> = {}) => replyTo({ outcome: "list", rules: [RULE], problems: [], suggestions: [{ tool: "Bash", command: "git status", count: 3 }], ...extra });

beforeEach(() => {
  window.localStorage.clear();
  document.head.innerHTML = '<meta name="theme-color" content="#000000">';
  stubMatchMedia(true);
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  window.scrollBy = vi.fn() as unknown as typeof window.scrollBy;
  relay = fakeRelay();
  stores = [];
  sent = [];
  sendOk = true;
  counter = 0;
  savePairing(window.localStorage, { relayUrl: "https://relay.contoh.com", deviceId: "d1", deviceToken: "d".repeat(64), machine: { id: "m1", name: "Laptop Kantor", pairedAt: "2026-11-01T00:00:00.000Z" } });
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

// Membuka layar dan menyambungkan koneksi; pratinjau baru diminta setelah tersambung.
async function open(path = "/p/m1") {
  renderApp(path);
  act(() => connection.onStatus("online"));
  await waitFor(() => expect(sent).toHaveLength(1));
}

async function openList(extra: Record<string, unknown> = {}) {
  await open();
  listReply(extra);
}

describe("layar aturan otomatis: melihat", () => {
  test("meminta daftar ke laptop yang benar dan menampilkan aturan aktif dan saran", async () => {
    await openList();
    expect(sent[0]).toMatchObject({ kind: "command", machineId: "m1", body: { type: "policy.list" } });
    await screen.findByText("tes");
    expect(screen.getByText("npm test")).toBeTruthy();
    expect(screen.getByText("Izinkan")).toBeTruthy();
    expect(screen.getByText("git status")).toBeTruthy();
    expect(screen.getByText("Bash · disetujui 3 kali")).toBeTruthy();
  });

  test("tanpa aturan dan saran: pesan kosong yang menjelaskan", async () => {
    await openList({ rules: [], suggestions: [] });
    await screen.findByText(/Belum ada aturan/);
    expect(screen.getByText(/Belum ada saran/)).toBeTruthy();
  });

  test("masalah pada berkas aturan ditampilkan", async () => {
    await openList({ problems: ["berkas bukan JSON"] });
    await screen.findByText("berkas bukan JSON");
  });

  test("teks dari berkas laptop dengan karakter berbahaya ditampilkan sebagai kodenya", async () => {
    await openList({ rules: [{ id: "x", action: "allow", tool: "Bash", commands: ["ls"], note: "aman\u202egpj" }] });
    await screen.findByText("aman\\u202egpj");
  });

});

describe("layar aturan otomatis: galat", () => {
  test("perintah tidak bisa dikirim (offline): pesan galat dan tombol coba lagi", async () => {
    sendOk = false;
    renderApp("/p/m1");
    act(() => connection.onStatus("online"));
    await screen.findByText("Tidak ada koneksi ke relay.");
    expect(screen.getByRole("button", { name: "Coba lagi" })).toBeTruthy();
  });

  test("balasan yang bentuknya tidak dikenal: pesan 'tidak dikenali'", async () => {
    await open();
    replyTo({ outcome: "aneh" });
    await screen.findByText("Jawaban laptop tidak dikenali.");
  });
});

describe("layar aturan otomatis: mengaktifkan saran", () => {
  test("dua ketukan: pertama meminta konfirmasi (belum mengirim), kedua mengirim perintah persis tanpa wildcard", async () => {
    await openList();
    fireEvent.click(await screen.findByRole("button", { name: "Izinkan otomatis…" }));
    expect(sent).toHaveLength(1); // belum ada perintah ubah
    expect(screen.getByText(/Izinkan "git status" otomatis/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ya, izinkan" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]?.body).toMatchObject({ type: "policy.add", tool: "Bash", command: "git status" });
    expect(String(sent[1]?.body.command)).not.toContain("*");
  });

  test("berhasil: pemberitahuan dan daftar diambil ulang dari laptop", async () => {
    await openList();
    fireEvent.click(await screen.findByRole("button", { name: "Izinkan otomatis…" }));
    fireEvent.click(screen.getByRole("button", { name: "Ya, izinkan" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    replyTo({ outcome: "added", ruleId: "hp-1234abcd" });
    await screen.findByText("Aturan ditambahkan.");
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]?.body).toMatchObject({ type: "policy.list" });
  });

  test("batal sesudah konfirmasi: tidak ada perintah ubah yang dikirim", async () => {
    await openList();
    fireEvent.click(await screen.findByRole("button", { name: "Izinkan otomatis…" }));
    fireEvent.click(screen.getByRole("button", { name: "Batal" }));
    expect(sent).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Izinkan otomatis…" })).toBeTruthy();
  });

  test.each([
    ["unsigned", /harus bertanda tangan/],
    ["not_allowed", /tidak aman untuk diizinkan otomatis/],
    ["policy_file_invalid", /Berkas aturan di laptop rusak/],
    ["duplicate", /sudah ada/],
  ])("laptop menolak (%s): alasannya ditampilkan", async (reason, text) => {
    await openList();
    fireEvent.click(await screen.findByRole("button", { name: "Izinkan otomatis…" }));
    fireEvent.click(screen.getByRole("button", { name: "Ya, izinkan" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    replyTo({ outcome: "refused", reason, message: "x" });
    await screen.findByText(text);
  });
});

describe("layar aturan otomatis: mencabut", () => {
  test("dua ketukan: konfirmasi dulu, lalu perintah cabut dengan nomor aturan", async () => {
    await openList();
    fireEvent.click(await screen.findByRole("button", { name: "Cabut aturan tes" }));
    expect(sent).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Ya, cabut" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]?.body).toMatchObject({ type: "policy.remove", ruleId: "tes" });
    replyTo({ outcome: "removed", ruleId: "tes" });
    await screen.findByText("Aturan dicabut.");
  });

  test("ditolak tanpa tanda tangan: aturan tetap di daftar dan alasan tampil", async () => {
    await openList();
    fireEvent.click(await screen.findByRole("button", { name: "Cabut aturan tes" }));
    fireEvent.click(screen.getByRole("button", { name: "Ya, cabut" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    replyTo({ outcome: "refused", reason: "unsigned", message: "x" });
    await screen.findByText(/harus bertanda tangan/);
  });
});

describe("beranda", () => {
  test("tiap laptop punya tautan ke layar aturan", async () => {
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Aturan otomatis" });
    expect(link.getAttribute("href")).toBe("/p/m1");
  });
});
