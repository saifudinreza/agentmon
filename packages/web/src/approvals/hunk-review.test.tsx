import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { FileDiff, PendingApproval } from "@agentmon/shared";
import { swipeOutcome } from "./HunkReview";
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
let sent: Array<Record<string, unknown>>;

const pending = (approvalId: string, extra: Partial<PendingApproval> = {}): PendingApproval => ({
  machineId: "m1",
  sessionId: "s1",
  approvalId,
  toolName: "Bash",
  toolInput: { command: "npm test" },
  requestedAt: "2026-11-11T10:00:00.000Z",
  expiresAt: "2099-01-01T00:00:00.000Z",
  ...extra,
});

const FORMAT = { oldEol: "lf", newEol: "lf", oldFinalNewline: true, newFinalNewline: true } as const;
const hunk = (id: string, start: number, oldText: string, newText: string) => ({
  id,
  oldStart: start,
  oldLines: 1,
  newStart: start,
  newLines: 1,
  lines: [
    { type: "remove" as const, text: oldText, oldLine: start },
    { type: "add" as const, text: newText, newLine: start },
  ],
});
const diffOf = (count = 3, extra: Partial<FileDiff> = {}): FileDiff => ({
  path: "src/a.ts",
  toolName: "Write",
  sensitive: [],
  change: { type: "text", isNew: false, hunks: Array.from({ length: count }, (_, i) => hunk(`h${i + 1}`, 10 * (i + 1), `lama ${i + 1}`, `baru ${i + 1}`)), added: count, removed: count, format: FORMAT },
  ...extra,
});
const withDiff = (diff: FileDiff, extra: Partial<PendingApproval> = {}) => pending("a1", { toolName: "Write", toolInput: { file_path: "src/a.ts", content: "x" }, diff, risk: { level: "low", reasons: [] }, ...extra });
const commands = () => sent.filter((f) => f.kind === "command").map((f) => f.body as Record<string, unknown>);

const factory: RelayStoreFactory = (pairing) => {
  const store = createRelayStore({
    relayUrl: pairing.relayUrl,
    token: pairing.deviceToken,
    api: relay.api,
    newId: () => COMMAND_ID,
    connect: (options) => {
      connection = options;
      return {
        reconnectNow: vi.fn(),
        status: () => "online" as const,
        close: vi.fn(),
        send: (frame) => {
          sent.push(frame as Record<string, unknown>);
          return true;
        },
      };
    },
  });
  stores.push(store);
  return store;
};

function renderApp(path = "/") {
  window.history.replaceState(null, "", path);
  return render(
    <I18nProvider>
      <App relayFactory={factory} />
    </I18nProvider>,
  );
}
const sync = async () => {
  act(() => connection.onStatus("online"));
  await act(async () => connection.onReady());
  await waitFor(() => expect(stores[0]?.getState().approvalsLoaded).toBe(true));
};

beforeEach(() => {
  window.localStorage.clear();
  document.head.innerHTML = '<meta name="theme-color" content="#000000">';
  stubMatchMedia(true);
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  window.scrollBy = vi.fn() as unknown as typeof window.scrollBy;
  relay = fakeRelay();
  stores = [];
  sent = [];
  savePairing(window.localStorage, { relayUrl: "https://relay.contoh.com", deviceId: "d1", deviceToken: "d".repeat(64), machine: { id: "m1", name: "Laptop Kantor", pairedAt: "2026-11-01T00:00:00.000Z" } });
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

async function open(approval: PendingApproval) {
  relay.data.approvals = [approval];
  renderApp("/a/m1/a1");
  await sync();
}
const startReview = async () => fireEvent.click(await screen.findByRole("button", { name: "Tinjau per bagian…" }));
const click = (name: string | RegExp) => {
  const region = screen.queryByRole("region", { name: "Tinjau per bagian" });
  fireEvent.click((region ? within(region) : screen).getByRole("button", { name }));
};

describe("swipeOutcome (gestur)", () => {
  test.each([
    ["geser kanan jauh dan mendatar", 140, 10, 100, "approve"],
    ["geser kiri jauh dan mendatar", -140, 10, 200, "reject"],
    ["terlalu pendek", 60, 0, 100, undefined],
    ["menggulir kode: dominan menurun", 120, 150, 100, undefined],
    ["miring (kurang dari 2x mendatar)", 120, 70, 100, undefined],
    ["dimulai di tepi kiri (gestur kembali milik sistem)", 140, 0, 10, undefined],
    ["dimulai di tepi kanan", -140, 0, 380, undefined],
  ])("%s", (_name, dx, dy, startX, expected) => {
    expect(swipeOutcome(dx, dy, startX, 390)).toBe(expected);
  });
});

describe("review per bagian", () => {
  test("tombol hanya ada bila ada lebih dari satu bagian", async () => {
    await open(withDiff(diffOf(1)));
    await screen.findByRole("button", { name: "Tolak" });
    expect(screen.queryByRole("button", { name: "Tinjau per bagian…" })).toBeNull();
  });

  test("isi yang terpotong tidak bisa diterima, jadi tidak ada mode per bagian", async () => {
    await open(withDiff(diffOf(3), { truncated: true }));
    await screen.findByRole("button", { name: "Tolak" });
    expect(screen.queryByRole("button", { name: "Tinjau per bagian…" })).toBeNull();
  });

  test("kartu menampilkan progres dan isi bagian; TIDAK ADA yang terkirim sebelum konfirmasi akhir", async () => {
    await open(withDiff(diffOf(3)));
    await startReview();
    await screen.findByText(/Bagian 1 dari 3/);
    expect(screen.getByLabelText("Isi bagian 1 dari 3").textContent).toContain("baru 1");
    click("Terima");
    click("Tolak");
    expect(screen.getByText(/Bagian 3 dari 3/)).toBeTruthy();
    click("Terima");
    await screen.findByText("Ringkasan pilihan Anda");
    expect(screen.getByText("2 diterima, 1 ditolak")).toBeTruthy();
    expect(screen.getByText(/Belum ada yang terkirim/)).toBeTruthy();
    expect(commands()).toHaveLength(0);
  });

  test("sebagian: mengirim keputusan partial dengan rincian per bagian dan komentar", async () => {
    await open(withDiff(diffOf(3)));
    await startReview();
    click("Terima");
    click("Tolak dengan alasan…");
    click("Tidak perlu"); // komentar cepat
    click("Tolak bagian ini");
    click("Terima");
    click("Kirim: 2 diterima, 1 ditolak");
    await waitFor(() => expect(commands()).toHaveLength(1));
    expect(commands()[0]).toMatchObject({
      type: "approval.decision",
      approvalId: "a1",
      decision: "partial",
      hunks: [{ hunkId: "h1", decision: "approve" }, { hunkId: "h2", decision: "reject", comment: "Tidak perlu" }, { hunkId: "h3", decision: "approve" }],
    });
  });

  test("semua diterima: dikirim sebagai approve biasa (bukan partial)", async () => {
    await open(withDiff(diffOf(2)));
    await startReview();
    click("Terima");
    click("Terima");
    click("Kirim: setujui semua");
    await waitFor(() => expect(commands()).toHaveLength(1));
    expect(commands()[0]).toMatchObject({ decision: "approve" });
    expect(commands()[0]).not.toHaveProperty("hunks");
  });

  test("semua ditolak: dikirim sebagai deny dengan komentar per bagian", async () => {
    await open(withDiff(diffOf(2)));
    await startReview();
    click("Tolak");
    click("Tolak dengan alasan…");
    click("Pendekatan salah");
    click("Tolak bagian ini");
    click("Kirim: tolak semua");
    await waitFor(() => expect(commands()).toHaveLength(1));
    expect(commands()[0]).toMatchObject({ decision: "deny", comment: "Bagian 2: Pendekatan salah" });
  });

  test("urungkan: kembali ke bagian sebelumnya dan pilihan itu dikosongkan", async () => {
    await open(withDiff(diffOf(3)));
    await startReview();
    click("Terima");
    expect(screen.getByText(/Bagian 2 dari 3/)).toBeTruthy();
    click("Urungkan");
    expect(screen.getByText(/Bagian 1 dari 3/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Urungkan" }) as HTMLButtonElement).disabled).toBe(true);
  });

  test("urungkan setelah 'Ubah' membatalkan pilihan yang terakhir diputuskan, bukan bagian di sebelahnya", async () => {
    await open(withDiff(diffOf(3)));
    await startReview();
    click("Terima");
    click("Terima");
    click("Terima");
    click("Ubah pilihan bagian 3");
    click("Tolak"); // bagian 3 diubah; bagian 2 tidak boleh ikut terhapus
    click("Urungkan");
    expect(screen.getByText(/Bagian 3 dari 3/)).toBeTruthy();
    click("Terima");
    await screen.findByText("3 diterima, 0 ditolak");
  });

  test("dari ringkasan, satu pilihan bisa diubah lalu kembali ke ringkasan", async () => {
    await open(withDiff(diffOf(2)));
    await startReview();
    click("Terima");
    click("Terima");
    click("Ubah pilihan bagian 1");
    click("Tolak");
    await screen.findByText("1 diterima, 1 ditolak");
    click("Kirim: 1 diterima, 1 ditolak");
    await waitFor(() => expect(commands()).toHaveLength(1));
    expect(commands()[0]).toMatchObject({ decision: "partial", hunks: [{ hunkId: "h1", decision: "reject" }, { hunkId: "h2", decision: "approve" }] });
  });

  test("risiko tinggi: menerima bagian butuh konfirmasi tambahan; Kembali tidak menerima", async () => {
    await open(withDiff(diffOf(2), { risk: { level: "high", reasons: [] } }));
    await startReview();
    click("Terima");
    expect(screen.getByRole("alertdialog", { name: "Terima bagian berisiko tinggi?" })).toBeTruthy();
    expect(screen.getByText(/Bagian 1 dari 2/)).toBeTruthy(); // belum maju
    click("Kembali");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    click("Terima");
    click("Ya, terima");
    expect(screen.getByText(/Bagian 2 dari 2/)).toBeTruthy();
  });

  test("berkas sensitif juga butuh konfirmasi, tetapi menolak tidak", async () => {
    await open(withDiff(diffOf(2, { sensitive: [{ code: "env", message: "berkas rahasia" }] })));
    await startReview();
    click("Tolak");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByText(/Bagian 2 dari 2/)).toBeTruthy();
    click("Terima");
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });

  test("tidak berisiko tinggi: menerima langsung tanpa dialog", async () => {
    await open(withDiff(diffOf(2)));
    await startReview();
    click("Terima");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  test("tombol kirim mati saat koneksi putus (keputusan tidak bisa dikirim)", async () => {
    await open(withDiff(diffOf(2)));
    await startReview();
    click("Terima");
    click("Terima");
    act(() => connection.onStatus("offline"));
    await waitFor(() => expect((screen.queryByRole("button", { name: "Kirim: setujui semua" }) as HTMLButtonElement | null)?.disabled ?? true).toBe(true));
  });

  test("teks dari agent dengan karakter berbahaya ditampilkan sebagai kodenya", async () => {
    const diff = diffOf(2);
    if (diff.change.type === "text") diff.change.hunks[0]!.lines[1]!.text = "aman\u202egpj";
    await open(withDiff(diff));
    await startReview();
    expect(screen.getByLabelText("Isi bagian 1 dari 2").textContent).toContain("\\u202e");
  });

  test("geser kanan pada kartu menerima bagian; geser menurun (menggulir) tidak melakukan apa-apa", async () => {
    await open(withDiff(diffOf(3)));
    await startReview();
    const card = screen.getByTestId("hunk-card");
    fireEvent.pointerDown(card, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(card, { clientX: 130, clientY: 300, pointerId: 1 }); // menurun: gulir
    expect(screen.getByText(/Bagian 1 dari 3/)).toBeTruthy();
    fireEvent.pointerDown(card, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(card, { clientX: 260, clientY: 110, pointerId: 1 }); // kanan jauh: terima
    expect(screen.getByText(/Bagian 2 dari 3/)).toBeTruthy();
    expect(commands()).toHaveLength(0); // geser hanya mengisi pilihan
  });
});
