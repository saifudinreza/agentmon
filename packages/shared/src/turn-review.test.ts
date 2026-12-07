// FILE INI: TEST bentuk perintah dan balasan review per giliran (#041), dan rekap giliran yang diperluas.
import { describe, expect, test } from "vitest";
import { parseEvent } from "./parse";
import { MAX_TURN_FEEDBACK, TurnDiffCommandSchema, TurnDiffResultSchema, TurnFeedbackCommandSchema, TurnFeedbackResultSchema } from "./turn-review";

const ID = "11111111-1111-4111-8111-111111111111";

describe("rekap giliran", () => {
  const base = { v: 1, id: ID, machineId: "m", sessionId: "s", seq: 1, ts: "2026-11-11T10:00:00.000Z", agent: "claude-code", type: "turn.review_requested" };
  test("bentuk lama (hanya turnId dan files) tetap sah", () => {
    expect(parseEvent({ ...base, payload: { turnId: "t", files: ["a.ts"] } }).status).toBe("ok");
  });
  test("bentuk baru dengan rekap lengkap sah; angka negatif atau jendela nol tidak", () => {
    expect(parseEvent({ ...base, payload: { turnId: "t", files: ["a.ts"], durationMs: 1000, rejected: 1, autoApproved: 2, checkpointId: "cp1", awaitingFeedback: true, windowSeconds: 30 } }).status).toBe("ok");
    expect(parseEvent({ ...base, payload: { turnId: "t", files: ["a.ts"], rejected: -1 } }).status).toBe("invalid");
    expect(parseEvent({ ...base, payload: { turnId: "t", files: ["a.ts"], windowSeconds: 0 } }).status).toBe("invalid");
  });
});

describe("perintah", () => {
  test("umpan balik: dipangkas, tidak boleh kosong atau lebih panjang dari batas", () => {
    expect(TurnFeedbackCommandSchema.parse({ type: "turn.feedback", commandId: ID, turnId: "t", text: "  perbaiki  " }).text).toBe("perbaiki");
    expect(TurnFeedbackCommandSchema.safeParse({ type: "turn.feedback", commandId: ID, turnId: "t", text: "   " }).success).toBe(false);
    expect(TurnFeedbackCommandSchema.safeParse({ type: "turn.feedback", commandId: ID, turnId: "t", text: "x".repeat(MAX_TURN_FEEDBACK + 1) }).success).toBe(false);
    expect(TurnFeedbackCommandSchema.safeParse({ type: "turn.feedback", commandId: "bukan-uuid", turnId: "t", text: "x" }).success).toBe(false);
  });
  test("diff: butuh giliran dan jalur", () => {
    expect(TurnDiffCommandSchema.safeParse({ type: "turn.diff", commandId: ID, turnId: "t", path: "/a.ts" }).success).toBe(true);
    expect(TurnDiffCommandSchema.safeParse({ type: "turn.diff", commandId: ID, turnId: "t", path: "" }).success).toBe(false);
  });
});

describe("balasan", () => {
  test("hasil umpan balik hanya yang dikenal", () => {
    expect(TurnFeedbackResultSchema.safeParse({ type: "turn.feedback.result", commandId: ID, turnId: "t", outcome: "queued" }).success).toBe(true);
    expect(TurnFeedbackResultSchema.safeParse({ type: "turn.feedback.result", commandId: ID, turnId: "t", outcome: "aneh" }).success).toBe(false);
  });
  test("diff tidak tersedia wajib menyebut alasan yang dikenal", () => {
    expect(TurnDiffResultSchema.safeParse({ type: "turn.diff.result", commandId: ID, turnId: "t", outcome: "unavailable", reason: "no_checkpoint", message: "x" }).success).toBe(true);
    expect(TurnDiffResultSchema.safeParse({ type: "turn.diff.result", commandId: ID, turnId: "t", outcome: "unavailable", reason: "lain", message: "x" }).success).toBe(false);
  });
});
