// =====================================================================================
// FILE INI: menjalankan agent milik pengguna secara HEADLESS untuk satu ringkasan (issue #042).
// =====================================================================================
//
// Contoh perintah yang dijalankan (tanpa shell, argumen dipisah satu per satu):
//   claude -p --output-format json --tools "" --no-session-persistence --setting-sources "" --strict-mcp-config --disable-slash-commands
//          --model haiku --system-prompt "<instruksi>" --session-id <uuid> --settings {"disableAllHooks":true}
// Prompt dikirim lewat stdin (bukan argumen) supaya isi kode tidak tampil di daftar proses dan tidak terbentur batas panjang perintah.
//
// TIDAK BOLEH ADA HOOK REKURSIF (agent ini ikut memanggil hook AgentMon, yang memicu ringkasan lagi, dan seterusnya). Dijaga tiga lapis:
//   1. `--setting-sources ""` dan `disableAllHooks`: tidak ada pengaturan pengguna (tempat hook AgentMon terpasang) yang dimuat.
//   2. `--session-id` yang dibuat daemon: hook dari sesi itu DIABAIKAN daemon sepenuhnya (lihat service.ts, isInternal).
//   3. Tanpa alat (`--tools ""`): tidak ada aksi yang bisa memicu hook alat.
// Folder kerja = folder sementara, supaya CLAUDE.md atau pengaturan proyek tidak ikut terbaca (juga menghemat kuota).
//
// CATATAN BIAYA (terukur di laptop pengembang): tanpa `--strict-mcp-config`, `--disable-slash-commands`, dan model kecil, satu panggilan "ok"
// memuat ratusan ribu token konteks (plugin dan skill terpasang). Dengan bendera di atas: sekitar seribu token.
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";

export type RunRequest = { system: string; prompt: string; sessionId: string; model: string; command: string; timeoutMs: number; signal?: AbortSignal; onUsage?: (usage: Usage) => void };
export type Usage = { costUsd?: number; inputTokens?: number; outputTokens?: number };

const amount = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);

/** Pemakaian dari jawaban JSON `claude`; kolom yang tidak ada atau aneh dilewati. */
export function usageOf(parsed: { total_cost_usd?: unknown; usage?: unknown }): Usage {
  const usage = (parsed.usage ?? {}) as Record<string, unknown>;
  const input = [usage.input_tokens, usage.cache_creation_input_tokens, usage.cache_read_input_tokens].map(amount).filter((n) => n !== undefined);
  const costUsd = amount(parsed.total_cost_usd);
  const output = amount(usage.output_tokens);
  return {
    ...(costUsd !== undefined ? { costUsd } : {}),
    ...(input.length > 0 ? { inputTokens: Math.round(input.reduce((a, b) => a + b, 0)) } : {}),
    ...(output !== undefined ? { outputTokens: Math.round(output) } : {}),
  };
}
export type Runner = (request: RunRequest) => Promise<string>;

export function claudeArgs(request: Pick<RunRequest, "system" | "sessionId" | "model">): string[] {
  return [
    "-p",
    "--output-format",
    "json",
    "--tools",
    "",
    "--no-session-persistence",
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--model",
    request.model,
    "--system-prompt",
    request.system,
    "--session-id",
    request.sessionId,
    "--settings",
    JSON.stringify({ disableAllHooks: true }),
  ];
}

/** Menjalankan `claude` sungguhan. Mengembalikan teks jawaban, atau melempar (pemanggil selalu menangkap: gagal berarti kembali ke ringkasan biasa). */
export const runClaude: Runner = (request) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      request.command,
      claudeArgs(request),
      { cwd: tmpdir(), timeout: request.timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true, ...(request.signal ? { signal: request.signal } : {}) },
      (error, stdout) => {
        if (error) return reject(new Error(error.killed || (error as NodeJS.ErrnoException).code === "ABORT_ERR" ? "agent dihentikan (batas waktu atau dimatikan)" : `agent gagal dijalankan (${(error as NodeJS.ErrnoException).code ?? "galat"})`));
        try {
          const parsed = JSON.parse(String(stdout)) as { result?: unknown; is_error?: unknown; total_cost_usd?: unknown; usage?: unknown };
          request.onUsage?.(usageOf(parsed));
          if (parsed.is_error === true || typeof parsed.result !== "string") return reject(new Error("agent menjawab dengan galat"));
          resolve(parsed.result);
        } catch {
          reject(new Error("jawaban agent bukan JSON"));
        }
      },
    );
    child.stdin?.on("error", () => undefined); // proses yang mati lebih dulu tidak boleh menjatuhkan daemon
    child.stdin?.end(request.prompt);
  });
