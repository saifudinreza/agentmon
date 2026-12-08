// FILE INI: TEST terima sebagian lewat penangan hook Claude Code (#039), dengan berkas sungguhan. Yang dijaga: jawaban `allow` membawa `updatedInput` yang hasilnya persis
// pilihan pengguna beserta catatan `additionalContext` untuk agent; berkas yang berubah selama menunggu membuat keputusan tidak diterapkan (alur izin normal);
// dan cadangan "tolak utuh dengan komentar per hunk" bila tidak bisa disusun.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentMonEvent } from "@agentmon/shared";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createApprovalEngine } from "../approvals";
import { createDaemonControl } from "../control";
import type { HookContext, HookInput } from "../server";
import { createClaudeCodeHandler } from "./claude-code-handler";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "agentmon partial hook "));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const lines = (count: number) => Array.from({ length: count }, (_, i) => `baris ${i + 1}`);
const change = (source: string[], edits: Record<number, string>) => source.map((text, i) => edits[i + 1] ?? text);

function setup() {
  const logs: string[] = [];
  const events: AgentMonEvent[] = [];
  const approvals = createApprovalEngine({ defaultTimeoutMs: 60_000 });
  const control = createDaemonControl({ holdEnabled: true, approvals });
  const context: HookContext = { machineId: "laptop-1", approvals, control, logger: { info: (m) => logs.push(m), error: (m) => logs.push(`ERROR ${m}`) } };
  const handler = createClaudeCodeHandler({ emit: (event) => void events.push(event) });
  const waitPending = () => vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
  const decidePartial = (hunks: Array<{ hunkId: string; decision: "approve" | "reject"; comment?: string }>) => {
    const [first] = approvals.listPending();
    return approvals.decide({ approvalId: first!.approvalId, decision: "partial", hunks });
  };
  return { logs, events, context, handler, waitPending, decidePartial };
}

const writeInput = (path: string, content: string): HookInput =>
  ({ hook_event_name: "PreToolUse", session_id: "sesi-1", cwd: dir, permission_mode: "default", tool_name: "Write", tool_input: { file_path: path, content } }) as unknown as HookInput;

describe("terima sebagian lewat penangan hook", () => {
  test("Write: allow dengan updatedInput persis pilihan, dan catatan untuk agent menyebut hunk yang ditolak beserta komentarnya", async () => {
    const old = lines(40);
    const path = join(dir, "a.txt");
    writeFileSync(path, `${old.join("\n")}\n`);
    const s = setup();
    const response = s.handler(writeInput(path, `${change(old, { 3: "BARU 3", 35: "BARU 35" }).join("\n")}\n`), s.context);
    await s.waitPending();
    s.decidePartial([
      { hunkId: "h1", decision: "approve" },
      { hunkId: "h2", decision: "reject", comment: "jangan ubah baris ini" },
    ]);
    const answer = (await response) as { hookSpecificOutput: Record<string, unknown> };
    expect(answer.hookSpecificOutput).toMatchObject({ hookEventName: "PreToolUse", permissionDecision: "allow" });
    expect((answer.hookSpecificOutput.updatedInput as Record<string, unknown>).content).toBe(`${change(old, { 3: "BARU 3" }).join("\n")}\n`);
    const notice = String(answer.hookSpecificOutput.additionalContext);
    expect(notice).toContain("SEBAGIAN");
    expect(notice).toContain("jangan ubah baris ini");
    expect(notice).toContain("baris 35");
    expect(s.events.some((e) => e.type === "approval.resolved")).toBe(true);
  });

  test("berkas berubah selama menunggu keputusan: tidak diterapkan, ask di terminal", async () => {
    const old = lines(40);
    const path = join(dir, "b.txt");
    writeFileSync(path, `${old.join("\n")}\n`);
    const s = setup();
    const response = s.handler(writeInput(path, `${change(old, { 3: "BARU 3", 35: "BARU 35" }).join("\n")}\n`), s.context);
    await s.waitPending();
    writeFileSync(path, `${change(old, { 20: "DIUBAH ORANG LAIN" }).join("\n")}\n`); // berubah sambil menunggu
    s.decidePartial([
      { hunkId: "h1", decision: "approve" },
      { hunkId: "h2", decision: "reject" },
    ]);
    expect(await response).toMatchObject({ hookSpecificOutput: { permissionDecision: "ask" } });
    expect(s.logs.join("\n")).toContain("terima sebagian tidak diterapkan (changed)");
  });

  test("akhir baris campuran tidak bisa disusun aman: cadangan tolak utuh dengan komentar per hunk, tidak ada updatedInput", async () => {
    const old = lines(40);
    const path = join(dir, "c.txt");
    writeFileSync(path, `${old.slice(0, 20).join("\r\n")}\r\n${old.slice(20).join("\n")}\n`);
    const s = setup();
    const response = s.handler(writeInput(path, `${change(old, { 3: "BARU 3", 35: "BARU 35" }).join("\n")}\n`), s.context);
    await s.waitPending();
    s.decidePartial([
      { hunkId: "h1", decision: "approve" },
      { hunkId: "h2", decision: "reject", comment: "tidak perlu" },
    ]);
    const answer = (await response) as { hookSpecificOutput: Record<string, unknown> };
    expect(answer.hookSpecificOutput).toMatchObject({ permissionDecision: "deny" });
    expect(answer.hookSpecificOutput).not.toHaveProperty("updatedInput");
    expect(String(answer.hookSpecificOutput.permissionDecisionReason)).toContain("tidak perlu");
    expect(String(answer.hookSpecificOutput.permissionDecisionReason)).toContain("Tidak ada yang diterapkan");
  });

  test("keputusan yang tidak mencakup semua hunk: tidak diterapkan, ask di terminal", async () => {
    const old = lines(40);
    const path = join(dir, "d.txt");
    writeFileSync(path, `${old.join("\n")}\n`);
    const s = setup();
    const response = s.handler(writeInput(path, `${change(old, { 3: "BARU 3", 35: "BARU 35" }).join("\n")}\n`), s.context);
    await s.waitPending();
    s.decidePartial([
      { hunkId: "h1", decision: "approve" },
      { hunkId: "h9", decision: "reject" },
    ]);
    expect(await response).toMatchObject({ hookSpecificOutput: { permissionDecision: "ask" } });
    expect(s.logs.join("\n")).toContain("invalid_decisions");
  });

  test("ringkasan sesi mencatat berkas yang diterima sebagian", async () => {
    const old = lines(40);
    const path = join(dir, "e.txt");
    writeFileSync(path, `${old.join("\n")}\n`);
    const s = setup();
    const response = s.handler(writeInput(path, `${change(old, { 3: "BARU 3", 35: "BARU 35" }).join("\n")}\n`), s.context);
    await s.waitPending();
    s.decidePartial([
      { hunkId: "h1", decision: "approve" },
      { hunkId: "h2", decision: "reject" },
    ]);
    await response;
    await s.handler({ hook_event_name: "SessionEnd", session_id: "sesi-1", cwd: dir } as unknown as HookInput, s.context);
    const recap = s.events.find((e) => e.type === "session.recap")?.payload as { filesChanged: string[] };
    expect(recap.filesChanged).toContain(path);
  });
});
