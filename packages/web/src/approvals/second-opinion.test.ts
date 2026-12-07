import type { Envelope } from "@agentmon/shared";
import { describe, expect, test } from "vitest";
import { opinionOf } from "./SecondOpinion";

const envelope = (payload: Record<string, unknown>): Envelope =>
  ({ v: 1, id: "11111111-1111-4111-8111-111111111111", machineId: "m", sessionId: "s", seq: 1, ts: "2026-12-07T10:00:00Z", agent: "claude-code", type: "approval.opinion", payload }) as Envelope;

describe("opinionOf (#056)", () => {
  const payload = { approvalId: "a1", generatedBy: "ai", status: "ok", model: "haiku", durationMs: 10, opinion: "x" };

  test("hanya pendapat untuk izin yang diminta", () => {
    expect(opinionOf([envelope(payload)], "a1")?.opinion).toBe("x");
    expect(opinionOf([envelope(payload)], "a2")).toBeUndefined();
  });

  test("event yang tidak sah (tanpa label AI) diabaikan", () => {
    expect(opinionOf([envelope({ ...payload, generatedBy: "manusia" })], "a1")).toBeUndefined();
  });
});
