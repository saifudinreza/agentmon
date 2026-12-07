import type { PendingApproval } from "@agentmon/shared";
import { describe, expect, test, vi } from "vitest";
import { approvalKey } from "../approvals/model";
import type { DeviceConnectionOptions } from "./connection";
import { ev, fakeRelay } from "./fake-relay";
import { createRelayStore } from "./relay-store";

const KEY = approvalKey("m1", "a1");
const base: PendingApproval = { machineId: "m1", sessionId: "s1", approvalId: "a1", toolName: "Bash", toolInput: { command: "npm test", timeout: 1 }, requestedAt: "2026-11-11T10:00:00.000Z", expiresAt: "2099-01-01T00:00:00.000Z" };

// Mulai online dengan satu izin, lalu koneksi putus.
async function offlineWithPending() {
  const relay = fakeRelay();
  relay.data.approvals = [base];
  let options!: DeviceConnectionOptions;
  const link = { up: true };
  const sent: unknown[] = [];
  const store = createRelayStore({
    relayUrl: "https://relay.contoh.com",
    token: "t".repeat(64),
    api: relay.api,
    connect: (opts) => {
      options = opts;
      return { reconnectNow: vi.fn(), status: () => "online" as const, close: vi.fn(), send: (frame) => (link.up ? (sent.push(frame), true) : false) };
    },
  });
  store.start();
  const reconnect = async () => {
    link.up = true;
    options.onStatus("online");
    options.onReady();
    await store.refresh();
  };
  await reconnect();
  link.up = false;
  options.onStatus("offline");
  store.decide("m1", "a1", "approve");
  return { store, relay, sent, reconnect, live: (e: ReturnType<typeof ev>) => options.onEvent(e), phase: () => store.getState().decisions[KEY]?.phase };
}

describe("antrean keputusan saat offline", () => {
  test("diantrekan, lalu dikirim sekali saat tersambung lagi dan permintaannya masih sama", async () => {
    const t = await offlineWithPending();
    expect(t.phase()).toBe("queued");
    expect(t.sent).toHaveLength(0);
    // Urutan kunci dari database relay boleh berbeda.
    t.relay.data.approvals = [{ ...base, toolInput: { timeout: 1, command: "npm test" } }];
    await t.reconnect();
    await t.reconnect();
    expect(t.sent).toHaveLength(1);
    expect(t.phase()).toBe("sent");
  });

  test.each([
    ["sudah tidak menunggu", []],
    ["isinya berubah", [{ ...base, toolInput: { command: "rm -rf /" } }]],
    ["sudah kedaluwarsa", [{ ...base, expiresAt: "2000-01-01T00:00:00.000Z" }]],
  ])("TIDAK dikirim bila permintaan %s", async (_name, approvals) => {
    const t = await offlineWithPending();
    t.relay.data.approvals = approvals as PendingApproval[];
    await t.reconnect();
    expect(t.sent).toHaveLength(0);
    expect(t.phase()).toBe("stale");
  });

  test("diselesaikan perangkat lain selagi diantrekan: konflik walau hasilnya sama, dan tidak dikirim", async () => {
    const t = await offlineWithPending();
    t.live(ev(11, { type: "approval.resolved", payload: { approvalId: "a1", status: "approved" } }));
    expect(t.phase()).toBe("conflict");
    await t.reconnect();
    expect(t.sent).toHaveLength(0);
  });

  test("dibatalkan: tidak dikirim", async () => {
    const t = await offlineWithPending();
    t.store.cancelQueued("m1", "a1");
    await t.reconnect();
    expect(t.sent).toHaveLength(0);
    expect(t.phase()).toBeUndefined();
  });

  test("antrean izin gagal diambil: tetap diantrekan, tidak dikirim membabi buta", async () => {
    const t = await offlineWithPending();
    t.relay.api.approvals = () => Promise.reject(new Error("putus"));
    await t.reconnect();
    expect(t.sent).toHaveLength(0);
    expect(t.phase()).toBe("queued");
  });
});
