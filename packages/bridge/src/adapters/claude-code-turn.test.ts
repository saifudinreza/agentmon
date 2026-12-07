// FILE INI: TEST review per giliran lewat penangan hook Claude Code (#041). Yang dijaga: giliran tanpa perubahan berkas tidak menghasilkan rekap;
// umpan balik dari HP membuat Stop dijawab `block` (agent melanjutkan); tidak ada loop; jendela tunggu tidak membuat terminal macet.
import type { AgentMonEvent } from "@agentmon/shared";
import { describe, expect, test, vi } from "vitest";
import { createApprovalEngine } from "../approvals";
import { createDaemonControl } from "../control";
import type { HookContext, HookInput } from "../server";
import { createTurnReviews } from "../turn-review";
import { createClaudeCodeHandler } from "./claude-code-handler";

const input = (extra: Record<string, unknown>): HookInput => ({ session_id: "s1", cwd: "/proj", permission_mode: "default", ...extra }) as unknown as HookInput;
const postWrite = (path = "/proj/a.ts") => input({ hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: path, content: "x" }, tool_response: {} });
const preWrite = () => input({ hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: "/proj/a.ts", content: "x" } });
const stop = (extra: Record<string, unknown> = {}) => input({ hook_event_name: "Stop", ...extra });

function setup(options: { holdEnabled?: boolean; windowMs?: number } = {}) {
  const events: AgentMonEvent[] = [];
  const logs: string[] = [];
  const approvals = createApprovalEngine({ defaultTimeoutMs: 60_000 });
  const control = createDaemonControl({ holdEnabled: options.holdEnabled ?? true, approvals });
  const context: HookContext = { machineId: "laptop-1", approvals, control, logger: { info: (m) => logs.push(m), error: (m) => logs.push(`ERROR ${m}`) } };
  const turnReviews = createTurnReviews();
  let checkpoints = 0;
  const handler = createClaudeCodeHandler({
    emit: (event) => void events.push(event),
    turnReviews,
    turnReviewWindowMs: options.windowMs ?? 5000,
    checkpoint: async () => ({ ok: true, id: `cp${++checkpoints}`, ref: "r", commit: "c", root: "/proj", durationMs: 1 }),
  });
  const recaps = () => events.filter((e) => e.type === "turn.review_requested").map((e) => e.payload as Record<string, unknown>);
  const lastTurnId = () => String(recaps().at(-1)?.turnId);
  // PreToolUse yang ditahan menunggu keputusan: disetujui seketika supaya tes bisa lanjut.
  const preWriteApproved = async () => {
    const pending = handler(preWrite(), context);
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    approvals.decide({ approvalId: approvals.listPending()[0]!.approvalId, decision: "approve" });
    await pending;
  };
  return { events, logs, context, handler, turnReviews, recaps, lastTurnId, preWriteApproved };
}

describe("rekap per giliran", () => {
  test("giliran tanpa perubahan berkas: tidak ada rekap dan hook tidak ditahan", async () => {
    const s = setup();
    await s.handler(input({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: "/proj/a.ts" }, tool_response: {} }), s.context);
    const started = Date.now();
    expect(await s.handler(stop(), s.context)).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(500);
    expect(s.recaps()).toHaveLength(0);
    expect(s.events.some((e) => e.type === "agent.stopped")).toBe(true);
  });

  test("ada berkas berubah: rekap memuat berkas, durasi, penghitung, dan checkpoint awal giliran", async () => {
    const s = setup({ windowMs: 20 });
    await s.preWriteApproved(); // checkpoint cp1 = sebelum perubahan pertama
    await s.handler(postWrite("/proj/a.ts"), s.context);
    await s.preWriteApproved(); // checkpoint cp2 tidak menggeser titik awal
    await s.handler(postWrite("/proj/b.ts"), s.context);
    await s.handler(stop(), s.context);
    expect(s.recaps()).toHaveLength(1);
    expect(s.recaps()[0]).toMatchObject({ files: ["/proj/a.ts", "/proj/b.ts"], checkpointId: "cp1", rejected: 0, autoApproved: 0, awaitingFeedback: true });
  });

  test("umpan balik dari HP: Stop dijawab block dengan umpan balik (dikutip), sehingga agent melanjutkan", async () => {
    const s = setup();
    await s.handler(postWrite(), s.context);
    const response = s.handler(stop({ stop_hook_active: false }), s.context);
    await vi.waitFor(() => expect(s.recaps()).toHaveLength(1));
    expect(s.turnReviews.feedback(s.lastTurnId(), "tambahkan tes untuk fungsi ini")).toBe("queued");
    const answer = (await response) as { decision: string; reason: string };
    expect(answer.decision).toBe("block");
    expect(answer.reason).toContain("tambahkan tes untuk fungsi ini");
    expect(answer.reason).toContain("Pengguna");
  });

  test("tidak ada umpan balik sampai jendela habis: agent berhenti seperti biasa", async () => {
    const s = setup({ windowMs: 30 });
    await s.handler(postWrite(), s.context);
    expect(await s.handler(stop(), s.context)).toBeUndefined();
    expect(s.turnReviews.feedback(s.lastTurnId(), "terlambat")).toBe("expired");
  });

  test("tidak ada loop: Stop akibat umpan balik (stop_hook_active) hanya mengirim rekap informasi dan tidak menunggu", async () => {
    const s = setup();
    await s.handler(postWrite(), s.context);
    const first = s.handler(stop({ stop_hook_active: false }), s.context);
    await vi.waitFor(() => expect(s.recaps()).toHaveLength(1));
    s.turnReviews.feedback(s.lastTurnId(), "perbaiki");
    await first;
    // agent melanjutkan, mengubah berkas lagi, lalu Stop lagi dengan tanda aktif
    await s.handler(postWrite("/proj/c.ts"), s.context);
    const started = Date.now();
    expect(await s.handler(stop({ stop_hook_active: true }), s.context)).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(500);
    expect(s.recaps()).toHaveLength(2);
    expect(s.recaps()[1]).toMatchObject({ files: ["/proj/c.ts"], awaitingFeedback: false });
  });

  test("pengaman kedua: tanpa tanda stop_hook_active pun, sesi yang baru dilanjutkan tidak ditahan lagi; giliran baru (false) boleh", async () => {
    const s = setup({ windowMs: 2000 });
    await s.handler(postWrite(), s.context);
    const first = s.handler(stop({ stop_hook_active: false }), s.context);
    await vi.waitFor(() => expect(s.recaps()).toHaveLength(1));
    s.turnReviews.feedback(s.lastTurnId(), "perbaiki");
    await first;
    await s.handler(postWrite("/proj/c.ts"), s.context);
    await s.handler(stop(), s.context); // tanda tidak ada
    expect(s.recaps()[1]).toMatchObject({ awaitingFeedback: false });
    await s.handler(postWrite("/proj/d.ts"), s.context);
    const third = s.handler(stop({ stop_hook_active: false }), s.context); // pengguna memulai giliran baru
    await vi.waitFor(() => expect(s.recaps()).toHaveLength(3));
    expect(s.recaps()[2]).toMatchObject({ awaitingFeedback: true });
    s.turnReviews.feedback(s.lastTurnId(), "selesai");
    await third;
  });

  test("terminal tidak macet: aktivitas lain dari sesi yang ditunggu menutup jendela seketika", async () => {
    const s = setup({ windowMs: 10_000 });
    await s.handler(postWrite(), s.context);
    const response = s.handler(stop(), s.context);
    await vi.waitFor(() => expect(s.recaps()).toHaveLength(1));
    const started = Date.now();
    await s.handler(input({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: {}, tool_response: {} }), s.context); // agent atau pengguna bergerak
    expect(await response).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1000);
  });

  test("sesi lain tidak menutup jendela", async () => {
    const s = setup({ windowMs: 150 });
    await s.handler(postWrite(), s.context);
    const response = s.handler(stop(), s.context);
    await vi.waitFor(() => expect(s.recaps()).toHaveLength(1));
    await s.handler({ ...postWrite(), session_id: "s2" } as unknown as HookInput, s.context);
    s.turnReviews.feedback(s.lastTurnId(), "lanjut");
    expect(((await response) as { decision: string }).decision).toBe("block");
  });

  test("penahanan mati atau tidak ada HP: rekap tetap dikirim tetapi hook tidak ditahan", async () => {
    const s = setup({ holdEnabled: false });
    await s.handler(postWrite(), s.context);
    const started = Date.now();
    expect(await s.handler(stop(), s.context)).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(500);
    expect(s.recaps()[0]).toMatchObject({ awaitingFeedback: false });
    expect(s.recaps()[0]).not.toHaveProperty("windowSeconds");
  });

  test("jendela 0 detik mematikan penantian tetapi rekap tetap dikirim", async () => {
    const s = setup({ windowMs: 0 });
    await s.handler(postWrite(), s.context);
    expect(await s.handler(stop(), s.context)).toBeUndefined();
    expect(s.recaps()[0]).toMatchObject({ awaitingFeedback: false });
  });

  test("giliran berikutnya mulai dari nol: berkas giliran lalu tidak ikut", async () => {
    const s = setup({ windowMs: 10 });
    await s.handler(postWrite("/proj/a.ts"), s.context);
    await s.handler(stop(), s.context);
    await s.handler(postWrite("/proj/b.ts"), s.context);
    await s.handler(stop(), s.context);
    expect(s.recaps().map((r) => r.files)).toEqual([["/proj/a.ts"], ["/proj/b.ts"]]);
  });

  test("tanpa pengelola review per giliran, rekap tetap dikirim dan hook tidak ditahan", async () => {
    const events: AgentMonEvent[] = [];
    const approvals = createApprovalEngine({ defaultTimeoutMs: 60_000 });
    const context: HookContext = { machineId: "m", approvals, control: createDaemonControl({ holdEnabled: true, approvals }), logger: { info: () => undefined, error: () => undefined } };
    const handler = createClaudeCodeHandler({ emit: (e) => void events.push(e) });
    await handler(postWrite(), context);
    expect(await handler(stop(), context)).toBeUndefined();
    expect(events.filter((e) => e.type === "turn.review_requested")).toHaveLength(1);
  });
});
