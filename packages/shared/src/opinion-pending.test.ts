// Penanda pendapat kedua (#056) harus sampai ke antrean izin di HP; tanpa penanda, HP tidak memuat sesi sama sekali.
import { describe, expect, test } from "vitest";
import type { Envelope } from "./events";
import { computePendingApprovals } from "./pending";

const requested = (extra: Record<string, unknown>): Envelope =>
  ({
    v: 1,
    id: "11111111-1111-4111-8111-111111111111",
    machineId: "m",
    sessionId: "s",
    seq: 1,
    ts: "2026-12-07T10:00:00Z",
    agent: "claude-code",
    type: "approval.requested",
    payload: { approvalId: "a", toolName: "Edit", toolInput: {}, expiresAt: "2026-12-07T10:09:00Z", ...extra },
  }) as Envelope;

describe("opinionPending", () => {
  const now = new Date("2026-12-07T10:01:00Z");

  test("diteruskan bila ada, tidak ada bila tidak", () => {
    expect(computePendingApprovals([requested({ opinionPending: true })], now)[0]?.opinionPending).toBe(true);
    expect(computePendingApprovals([requested({})], now)[0]).not.toHaveProperty("opinionPending");
  });
});
