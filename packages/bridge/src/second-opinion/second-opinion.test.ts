// TEST pendapat kedua (#056). Jaminan: mati = tidak ada panggilan; kegagalan, lambat, atau izin selesai tidak mengganggu apa pun;
// lama dan biaya selalu dilaporkan; hasil tidak membawa vonis.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eventPayloads, type FileDiff } from "@agentmon/shared";
import { afterAll, describe, expect, test } from "vitest";
import { usageOf, type Runner } from "../ai-summary/runner";
import { runCli } from "../cli";
import { loadSecondOpinionConfig, setSecondOpinion } from "./config";
import { createSecondOpinionService, parseOpinion, type OpinionPayload } from "./service";

const scratch = mkdtempSync(join(tmpdir(), "agentmon-opini-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
const home = (enabled = true) => {
  const dir = join(scratch, String(++counter));
  if (enabled) setSecondOpinion(dir, { enabled: true });
  return dir;
};

const diff: FileDiff = {
  path: "a.ts",
  toolName: "Edit",
  sensitive: [],
  change: { type: "text", isNew: false, added: 1, removed: 1, format: { oldEol: "lf", newEol: "lf", oldFinalNewline: true, newFinalNewline: true }, hunks: [{ id: "h1", oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: [{ type: "remove", text: "a" }, { type: "add", text: "b" }] }] },
};
const approval = (settled: Promise<unknown> = new Promise(() => undefined)) => ({ approvalId: "ap1", sessionId: "s1", diff, expiresAt: new Date(Date.now() + 60_000).toISOString(), settled });

function service(dir: string, run: Runner) {
  const events: OpinionPayload[] = [];
  const s = createSecondOpinionService({ home: dir, run, emit: (_sessionId, payload) => events.push(payload), newSessionId: () => "internal-1", pollMs: 10 });
  return { s, events };
}
/** Agent yang tidak pernah menjawab sampai dihentikan. */
const hang: Runner = (r) => new Promise((_resolve, reject) => r.signal?.addEventListener("abort", () => reject(new Error("dihentikan"))));

describe("pendapat kedua", () => {
  test("mati (bawaan): tidak ada panggilan", async () => {
    let calls = 0;
    const { s, events } = service(home(false), async () => {
      calls++;
      return "";
    });
    expect(s.request(approval())).toBeUndefined();
    expect([calls, events.length]).toEqual([0, 0]);
  });

  test("berhasil: pendapat, lama, dan biaya terkirim; kolom vonis yang diselipkan dibuang", async () => {
    const { s, events } = service(home(), async (r) => {
      r.onUsage?.({ costUsd: 0.002, inputTokens: 900, outputTokens: 80 });
      return JSON.stringify({ opinion: "Mengganti a menjadi b.", concerns: ["periksa pemanggil"], verdict: "aman", risk: "low" });
    });
    await s.request(approval());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ approvalId: "ap1", status: "ok", model: "haiku", costUsd: 0.002, inputTokens: 900, outputTokens: 80, concerns: ["periksa pemanggil"] });
    expect(events[0]).not.toHaveProperty("verdict");
    expect(events[0]).not.toHaveProperty("risk");
    expect(eventPayloads["approval.opinion"].safeParse(events[0]).success).toBe(true);
    expect(s.isInternal("internal-1")).toBe(true);
  });

  test("agent gagal atau menjawab ngawur: dilaporkan gagal, tidak melempar", async () => {
    for (const run of [async () => Promise.reject(new Error("x")), async () => "bukan json"] as Runner[]) {
      const { s, events } = service(home(), run);
      await s.request(approval());
      expect(events[0]).toMatchObject({ status: "failed" });
    }
  });

  test("izin keburu diputuskan: agent dihentikan", async () => {
    let settle = () => {};
    const { s, events } = service(home(), hang);
    const done = s.request(approval(new Promise<void>((resolve) => (settle = resolve))));
    settle();
    await done;
    expect(events[0]).toMatchObject({ status: "cancelled" });
  });

  test("batas waktu tidak melewati sisa waktu izin", async () => {
    const { s, events } = service(home(), hang);
    await s.request({ ...approval(), expiresAt: new Date(Date.now() + 30).toISOString() });
    expect(events[0]).toMatchObject({ status: "timed_out" });
  });

  test("dimatikan di tengah jalan: agent dihentikan; izin kedua saat sibuk dilewati", async () => {
    const dir = home();
    const { s, events } = service(dir, hang);
    const first = s.request(approval());
    expect(s.request({ ...approval(), approvalId: "ap2" })).toBeUndefined();
    setSecondOpinion(dir, { enabled: false });
    await first;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ approvalId: "ap1", status: "cancelled" });
  });

  test("tanpa perubahan teks: tidak ada panggilan", async () => {
    const { s, events } = service(home(), hang);
    await s.request({ ...approval(), diff: { ...diff, change: { type: "binary" } as FileDiff["change"] } });
    expect(events).toHaveLength(0);
  });

  test("parseOpinion dan usageOf membuang yang tidak sah", () => {
    expect(parseOpinion('{"concerns":["x"]}')).toBeUndefined();
    expect(usageOf({ total_cost_usd: "mahal", usage: { input_tokens: 2, cache_read_input_tokens: 3, output_tokens: -1 } })).toEqual({ inputTokens: 5 });
  });

  test("CLI: menyala hanya dengan --yes, dan model bisa dipilih", async () => {
    const dir = home(false);
    const deps = { env: { AGENTMON_HOME: dir }, out: () => {}, err: () => {} };
    expect(await runCli(["second-opinion", "on"], deps)).toBe(1);
    expect(loadSecondOpinionConfig(dir).enabled).toBe(false);
    expect(await runCli(["second-opinion", "on", "--yes", "--model", "sonnet"], deps)).toBe(0);
    expect(loadSecondOpinionConfig(dir)).toMatchObject({ enabled: true, model: "sonnet" });
    expect(await runCli(["second-opinion", "off"], deps)).toBe(0);
    expect(loadSecondOpinionConfig(dir).enabled).toBe(false);
  });
});
