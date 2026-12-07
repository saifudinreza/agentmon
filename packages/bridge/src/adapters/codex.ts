// =====================================================================================
// FILE INI: adapter Codex CLI (issue #049) = penerjemah kedua, pola sama dengan claude-code.ts.
// =====================================================================================
//
// STATUS: dibangun dari DOKUMENTASI resmi Codex (docs/hooks-codex.md); BELUM diuji dengan Codex nyata, dan BELUM disambungkan ke daemon
// (tidak ada rute hook, `setup` Codex, atau program hook `command` yang meneruskan ke daemon: itu issue 050). Fixture di tes ditulis dari dokumentasi.
//
// Fungsi MURNI (kecuali pembaca berkas untuk diff patch). Perbedaan dari Claude Code yang dijaga di sini:
//   - Event dan kolom masukan sama, jadi pemetaan memakai ulang `mapClaudeCodeHook` dengan agent "codex".
//   - Alat pengubah berkas bernama `apply_patch` (inputnya string `command` berformat patch Codex), bukan Write/Edit.
//   - `ask` di PreToolUse TIDAK didukung Codex (hook dianggap gagal dan aksi DILANJUTKAN). Adapter ini tidak pernah mengembalikan `ask`.
//   - Terima sebagian belum terbukti untuk apply_patch: hasilnya kembali ke alur normal (tanpa keputusan), bukan menebak.
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { FileChange, FileDiff, Risk } from "@agentmon/shared";
import type { ApprovalOutcome } from "../approvals";
import { classifyPath, diffText } from "../diff";
import { assessRisk } from "../risk";
import type { HookInput, HookResponse } from "../server";
import { DEFAULT_DENY_REASON, mapClaudeCodeHook, type ClaudeMapResult, type HoldCandidate, type Stamp } from "./claude-code";

export const CODEX_FILE_TOOL = "apply_patch";

/** Memetakan satu input hook Codex menjadi event baku bertanda agent "codex". Tidak pernah melempar. */
export function mapCodexHook(input: HookInput, stampFor: (sessionId: string) => Stamp): ClaudeMapResult {
  return mapClaudeCodeHook(input, stampFor, "codex");
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

/**
 * Apakah aksi ini harus ditahan? PreToolUse hanya untuk `apply_patch`; PermissionRequest untuk semua alat. Mode `bypassPermissions`
 * tidak ditahan (hanya dipantau), data tidak lengkap tidak ditahan.
 */
export function codexHoldCandidate(input: HookInput): HoldCandidate | undefined {
  const point = input.hook_event_name;
  if (point !== "PreToolUse" && point !== "PermissionRequest") return undefined;
  if (input.permission_mode === "bypassPermissions") return undefined;
  const sessionId = text(input.session_id);
  const toolName = text(input.tool_name);
  if (!sessionId || !toolName) return undefined;
  if (point === "PreToolUse" && toolName !== CODEX_FILE_TOOL) return undefined;
  const toolInput = input.tool_input === undefined ? {} : input.tool_input;
  if (!isRecord(toolInput)) return undefined;
  const candidate: HoldCandidate = { point, sessionId, toolName, toolInput };
  const cwd = text(input.cwd);
  if (cwd) candidate.cwd = cwd;
  return candidate;
}

/**
 * Hasil persetujuan menjadi jawaban untuk Codex. approved -> allow; denied -> deny + alasan; SEMUA yang lain (waktu habis, dibatalkan,
 * sebagian) -> undefined (tanpa keputusan). TIDAK PERNAH `ask` (di Codex itu meloloskan aksi) dan tidak pernah `allow` untuk bukan persetujuan.
 */
export function toCodexDecision(point: HoldCandidate["point"], outcome: ApprovalOutcome): HookResponse {
  if (outcome.status === "approved") {
    return point === "PreToolUse"
      ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" } }
      : { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } };
  }
  if (outcome.status === "denied") {
    const reason = outcome.comment?.trim() ? outcome.comment : DEFAULT_DENY_REASON;
    return point === "PreToolUse"
      ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }
      : { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: reason } } };
  }
  return undefined;
}

// ---- Format patch Codex ----------------------------------------------------------------
//   *** Begin Patch
//   *** Add File: path          (baris isi diawali "+")
//   *** Update File: path       (opsional "*** Move to: path"; potongan diawali "@@", baris " " konteks, "-" hapus, "+" tambah)
//   *** Delete File: path
//   *** End Patch
export type PatchChunk = { before: string[]; after: string[] };
export type PatchFile =
  | { op: "add"; path: string; content: string[] }
  | { op: "delete"; path: string }
  | { op: "update"; path: string; moveTo?: string; chunks: PatchChunk[] };

const MAX_PATCH_FILES = 100;

/** Mengurai patch. undefined bila bentuknya tidak dikenali (pemanggil memperlakukannya sebagai tidak bisa dinilai). */
export function parseApplyPatch(patch: string): PatchFile[] | undefined {
  const lines = patch.replace(/\r\n/g, "\n").split("\n");
  if (lines[0]?.trim() !== "*** Begin Patch") return undefined;
  const files: PatchFile[] = [];
  let i = 1;
  let ended = false;
  while (i < lines.length) {
    const line = lines[i] as string;
    if (line.trim() === "*** End Patch") {
      ended = true;
      break;
    }
    if (files.length >= MAX_PATCH_FILES) return undefined;
    const add = /^\*\*\* Add File: (.+)$/.exec(line);
    const del = /^\*\*\* Delete File: (.+)$/.exec(line);
    const upd = /^\*\*\* Update File: (.+)$/.exec(line);
    if (add) {
      const content: string[] = [];
      for (i++; i < lines.length && !(lines[i] as string).startsWith("*** "); i++) {
        const l = lines[i] as string;
        if (!l.startsWith("+")) return undefined;
        content.push(l.slice(1));
      }
      files.push({ op: "add", path: (add[1] as string).trim(), content });
    } else if (del) {
      files.push({ op: "delete", path: (del[1] as string).trim() });
      i++;
    } else if (upd) {
      const file: PatchFile = { op: "update", path: (upd[1] as string).trim(), chunks: [] };
      i++;
      const move = /^\*\*\* Move to: (.+)$/.exec(lines[i] ?? "");
      if (move) {
        file.moveTo = (move[1] as string).trim();
        i++;
      }
      let current: PatchChunk | undefined;
      for (; i < lines.length && !(lines[i] as string).startsWith("*** "); i++) {
        const l = lines[i] as string;
        if (l.startsWith("@@")) {
          current = { before: [], after: [] };
          file.chunks.push(current);
        } else if (l === "") {
          // baris kosong sebagai konteks kosong
          if (!current) file.chunks.push((current = { before: [], after: [] }));
          current.before.push("");
          current.after.push("");
        } else {
          if (!current) file.chunks.push((current = { before: [], after: [] }));
          const tag = l[0];
          const body = l.slice(1);
          if (tag === " ") {
            current.before.push(body);
            current.after.push(body);
          } else if (tag === "-") current.before.push(body);
          else if (tag === "+") current.after.push(body);
          else return undefined;
        }
      }
      files.push(file);
    } else {
      return undefined;
    }
  }
  return ended && files.length > 0 ? files : undefined;
}

/** Jalur berkas yang disentuh patch (termasuk tujuan pindah). */
export function patchPaths(files: PatchFile[]): string[] {
  return files.flatMap((f) => (f.op === "update" && f.moveTo ? [f.path, f.moveTo] : [f.path]));
}

const RANK = { low: 0, medium: 1, high: 2 } as const;

/**
 * Risiko sebuah aksi Codex. `apply_patch`: tertinggi dari risiko tiap jalur yang disentuh (dinilai seperti penulisan berkas), dan menghapus berkas
 * atau patch yang tidak bisa diurai tidak pernah rendah (menghapus = tinggi). Alat lain dinilai oleh penilai biasa dari input alatnya.
 * Penjelasan agent tidak pernah dibaca.
 */
export function assessCodexRisk(toolName: string, toolInput: Record<string, unknown>, cwd?: string): Risk {
  const base = { ...(cwd !== undefined ? { cwd } : {}) };
  if (toolName !== CODEX_FILE_TOOL) return assessRisk({ toolName, toolInput, ...base });
  const patch = text(toolInput.command) ?? text(toolInput.patch);
  const files = patch ? parseApplyPatch(patch) : undefined;
  if (!files) return { level: "medium", reasons: [{ code: "assessment-error", message: "Patch tidak bisa dibaca; dianggap perlu ditinjau." }] };
  let result: Risk = { level: "low", reasons: [] };
  const take = (risk: Risk) => {
    if (RANK[risk.level] > RANK[result.level]) result = { level: risk.level, reasons: [...risk.reasons] };
    else if (risk.level === result.level) result = { level: result.level, reasons: [...result.reasons, ...risk.reasons.filter((r) => !result.reasons.some((x) => x.code === r.code))] };
  };
  for (const file of files) {
    for (const path of file.op === "update" && file.moveTo ? [file.path, file.moveTo] : [file.path]) take(assessRisk({ toolName: "Write", toolInput: { file_path: path }, ...base }));
    if (file.op === "delete") take({ level: "high", reasons: [{ code: "mass-delete", message: "Patch menghapus berkas." }] });
  }
  return result;
}

// ---- Diff dari patch --------------------------------------------------------------------
const MAX_FILE_BYTES = 1024 * 1024;

async function readText(path: string): Promise<{ kind: "text"; text: string } | { kind: "missing" } | { kind: "bad" }> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return { kind: "bad" };
    const buffer = await readFile(path);
    if (buffer.includes(0)) return { kind: "bad" };
    return { kind: "text", text: new TextDecoder("utf-8", { fatal: true }).decode(buffer) };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR" ? { kind: "missing" } : { kind: "bad" };
  }
}

function applyChunks(original: string, chunks: PatchChunk[]): string | undefined {
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const lines = original.replace(/\r\n/g, "\n").split("\n");
  const finalNewline = lines.at(-1) === "";
  if (finalNewline) lines.pop();
  let from = 0;
  for (const chunk of chunks) {
    let at = -1;
    if (chunk.before.length === 0) at = lines.length; // hanya tambah: di akhir
    else {
      for (let start = from; start + chunk.before.length <= lines.length; start++) {
        if (chunk.before.every((l, k) => lines[start + k] === l)) {
          at = start;
          break;
        }
      }
    }
    if (at < 0) return undefined;
    lines.splice(at, chunk.before.length, ...chunk.after);
    from = at + chunk.after.length;
  }
  return lines.join(eol) + (finalNewline ? eol : "");
}

/** Diff per berkas dari patch, dengan membaca isi berkas sekarang. Berkas yang tidak cocok dengan patch dilaporkan sebagai `mismatch`. */
export async function codexPatchDiffs(patch: string, cwd: string): Promise<FileDiff[] | undefined> {
  const files = parseApplyPatch(patch);
  if (!files) return undefined;
  const out: FileDiff[] = [];
  for (const file of files) {
    const full = resolve(cwd, file.path);
    const sensitive = classifyPath(full, { projectRoot: cwd });
    const make = (path: string, change: FileChange): FileDiff => ({ path, toolName: CODEX_FILE_TOOL, sensitive, change });
    const current = await readText(full);
    let oldText: string;
    let newText = "";
    let isNew = false;
    if (file.op === "add") {
      isNew = current.kind === "missing";
      oldText = current.kind === "text" ? current.text : "";
      newText = `${file.content.join("\n")}\n`;
    } else if (current.kind !== "text") {
      out.push(make(file.path, current.kind === "missing" ? { type: "mismatch", reason: "file_missing", message: "Berkas yang mau diubah belum ada." } : { type: "mismatch", reason: "unreadable", message: "Berkas tidak bisa dibaca." }));
      continue;
    } else if (file.op === "delete") {
      oldText = current.text;
    } else {
      oldText = current.text;
      const applied = applyChunks(oldText, file.chunks);
      if (applied === undefined) {
        out.push(make(file.path, { type: "mismatch", reason: "old_string_not_found", message: "Potongan patch tidak cocok dengan isi berkas sekarang." }));
        continue;
      }
      newText = applied;
    }
    const result = diffText(oldText, newText);
    const path = file.op === "update" && file.moveTo ? file.moveTo : file.path;
    if (!result.ok) {
      out.push(make(path, { type: "too_large", isNew, message: "Terlalu banyak baris yang berbeda untuk dihitung rinci; hanya ringkasan." }));
    } else if (result.hunks.length === 0 && !isNew) {
      out.push(make(path, { type: "unchanged", formatChanged: false, format: result.format }));
    } else {
      out.push(make(path, { type: "text", isNew, hunks: result.hunks, added: result.added, removed: result.removed, format: result.format }));
    }
  }
  return out;
}
