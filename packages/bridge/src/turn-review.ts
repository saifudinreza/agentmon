// =====================================================================================
// FILE INI: review PER GILIRAN setelah agent selesai (issue #041). Berjalan di laptop.
// =====================================================================================
//
// Hook hanya melihat satu aksi dalam satu waktu. Begitu agent selesai satu giliran (hook `Stop`), di sinilah gambaran utuhnya dipakai:
//   1. `open()`   mencatat giliran itu (berkas yang berubah, checkpoint awal) dan membuka JENDELA tunggu singkat.
//   2. HP bisa mengirim `turn.feedback` selama jendela terbuka; `wait()` lalu mengembalikan umpan balik itu, dan penangan hook menjawab
//      Claude Code supaya agent MELANJUTKAN pekerjaan. Tanpa umpan balik, jendela habis dan hook dijawab seperti biasa (agent berhenti).
//   3. HP juga bisa meminta `turn.diff`: diff gabungan satu berkas, dari checkpoint awal giliran ke keadaan sekarang.
//
// Aturan keselamatan:
//   - TIDAK ADA LOOP: satu jendela hanya menerima SATU umpan balik, dan sesi yang baru saja dilanjutkan lewat umpan balik tidak dibuka jendela
//     lagi sampai ada giliran baru dari pengguna (`resetSession`). Pengecekan ini ada di daemon, tidak bergantung pada `stop_hook_active` dari Claude Code.
//   - Jendela ditutup lebih awal bila sesi itu menunjukkan aktivitas lain (`release`), supaya terminal tidak terasa macet.
//   - Hanya berkas yang tercatat sebagai bagian giliran yang bisa diminta diff-nya, dan jalurnya harus di dalam repo checkpoint.
//   - Isi umpan balik dibersihkan dari karakter kontrol sebelum dibaca agent.
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  MAX_TURN_FEEDBACK,
  TURN_DIFF_COMMAND,
  TURN_DIFF_REPLY,
  TURN_FEEDBACK_COMMAND,
  TURN_FEEDBACK_REPLY,
  TurnDiffCommandSchema,
  TurnFeedbackCommandSchema,
  type FileChange,
  type FileDiff,
} from "@agentmon/shared";
import type { CheckpointService } from "./checkpoint";
import { classifyPath, diffText } from "./diff";

export const DEFAULT_REVIEW_WINDOW_MS = 30_000;
const MAX_RECORDS = 100;
const MAX_DIFF_BYTES = 1024 * 1024;
const MAX_DIFF_JSON_BYTES = 300_000;

export type TurnRecord = {
  turnId: string;
  sessionId: string;
  cwd: string;
  files: string[];
  checkpointId?: string;
};

type Waiter = { settle: (feedback: string | undefined) => void; timer: ReturnType<typeof setTimeout> };

// Menghapus karakter kontrol dan pembalik arah tulisan (teks ini dibaca agent dan masuk ke log), merapikan spasi, dan membatasi panjang.
// eslint-disable-next-line no-control-regex -- sengaja: justru karakter kontrol yang dibuang
const UNSAFE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;
export function cleanFeedback(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(UNSAFE, "").trim().slice(0, MAX_TURN_FEEDBACK);
}

// Jalur nyata (tautan simbolik dan nama pendek Windows diselesaikan). Berkas yang sudah dihapus: bagian yang masih ada diselesaikan, sisanya ditempel.
// Perlu karena git melaporkan akar repo dalam bentuk nyata, sedangkan agent memberi jalur sesuai yang ia lihat (mis. /var di macOS adalah /private/var).
function realish(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(realish(parent), basename(path));
  }
}

export type TurnReviewOptions = {
  checkpoints?: Pick<CheckpointService, "lookup" | "readFileAt">;
  newId?: () => string;
  log?: (message: string) => void;
};

export function createTurnReviews(options: TurnReviewOptions = {}) {
  const newId = options.newId ?? randomUUID;
  const log = options.log ?? (() => undefined);
  const records = new Map<string, TurnRecord>(); // urutan masuk: yang pertama paling lama
  const waiters = new Map<string, Waiter>(); // jendela yang masih terbuka
  const answered = new Set<string>(); // giliran yang jendelanya sudah ditutup (umpan balik datang, atau habis)
  const continuedSessions = new Set<string>(); // sesi yang baru dilanjutkan lewat umpan balik: tidak dibuka jendela lagi

  const forget = () => {
    while (records.size > MAX_RECORDS) {
      const oldest = records.keys().next().value as string;
      records.delete(oldest);
      answered.delete(oldest);
    }
  };

  /** Mencatat giliran dan mengembalikan nomornya. */
  function open(record: Omit<TurnRecord, "turnId">): TurnRecord {
    const full: TurnRecord = { ...record, turnId: newId() };
    records.set(full.turnId, full);
    forget();
    return full;
  }

  /** Apakah jendela boleh dibuka untuk sesi ini? Tidak bila sesi baru saja dilanjutkan oleh umpan balik (pencegah loop). */
  const canOpenWindow = (sessionId: string) => !continuedSessions.has(sessionId);

  /**
   * Menunggu umpan balik sampai `ms` milidetik. Mengembalikan teks umpan balik (sudah dibersihkan) atau undefined bila habis atau dilepas.
   */
  function wait(turnId: string, ms: number): Promise<string | undefined> {
    const record = records.get(turnId);
    if (!record || ms <= 0 || waiters.has(turnId)) return Promise.resolve(undefined);
    return new Promise((resolvePromise) => {
      const settle = (feedback: string | undefined) => {
        const waiter = waiters.get(turnId);
        if (!waiter) return;
        clearTimeout(waiter.timer);
        waiters.delete(turnId);
        answered.add(turnId);
        if (feedback !== undefined) continuedSessions.add(record.sessionId);
        resolvePromise(feedback);
      };
      waiters.set(turnId, { settle, timer: setTimeout(() => settle(undefined), ms) });
    });
  }

  /** Umpan balik dari HP. `queued` hanya bila jendela masih terbuka dan isinya tidak kosong. */
  function feedback(turnId: string, text: string): "queued" | "expired" | "unknown" | "invalid" {
    const record = records.get(turnId);
    if (!record) return "unknown";
    const clean = cleanFeedback(text);
    if (clean === "") return "invalid";
    const waiter = waiters.get(turnId);
    if (!waiter) return "expired";
    waiter.settle(clean);
    return "queued";
  }

  /** Menutup jendela sesi ini tanpa umpan balik (agent atau pengguna sudah melakukan hal lain). */
  function release(sessionId: string): void {
    for (const [turnId, waiter] of [...waiters]) if (records.get(turnId)?.sessionId === sessionId) waiter.settle(undefined);
  }

  /** Giliran baru dari pengguna: sesi boleh dibuka jendela lagi. */
  function resetSession(sessionId: string): void {
    continuedSessions.delete(sessionId);
  }

  // ---- Diff gabungan satu giliran ----
  async function readNow(path: string): Promise<{ kind: "text"; text: string } | { kind: "missing" } | { kind: "binary" } | { kind: "too_large"; bytes: number } | { kind: "failed" }> {
    try {
      const info = await stat(path);
      if (!info.isFile()) return { kind: "failed" };
      if (info.size > MAX_DIFF_BYTES) return { kind: "too_large", bytes: info.size };
      const buffer = await readFile(path);
      if (buffer.subarray(0, 8000).includes(0)) return { kind: "binary" };
      try {
        return { kind: "text", text: new TextDecoder("utf-8", { fatal: true }).decode(buffer) };
      } catch {
        return { kind: "binary" };
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return code === "ENOENT" || code === "ENOTDIR" ? { kind: "missing" } : { kind: "failed" };
    }
  }

  async function diffFor(turnId: string, path: string): Promise<{ ok: true; diff: FileDiff } | { ok: false; reason: "unknown_turn" | "no_checkpoint" | "not_in_turn" | "unsafe_path" | "failed"; message: string }> {
    const record = records.get(turnId);
    if (!record) return { ok: false, reason: "unknown_turn", message: "Giliran ini tidak dikenal laptop (mungkin laptop dimulai ulang)." };
    if (!record.files.includes(path)) return { ok: false, reason: "not_in_turn", message: "Berkas ini bukan bagian dari giliran tersebut." };
    const checkpointId = record.checkpointId;
    const entry = checkpointId ? options.checkpoints?.lookup(checkpointId) : undefined;
    if (!checkpointId || !entry || !options.checkpoints) {
      return { ok: false, reason: "no_checkpoint", message: "Tidak ada checkpoint untuk giliran ini, jadi diff gabungan tidak bisa dibuat." };
    }
    const root = realish(entry.root);
    const absolute = realish(resolve(record.cwd, path));
    const rel = relative(root, absolute);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return { ok: false, reason: "unsafe_path", message: "Berkas ini di luar repo checkpoint." };
    const relPath = rel.split(sep).join("/");

    const before = await options.checkpoints.readFileAt(checkpointId, relPath, MAX_DIFF_BYTES);
    const now = await readNow(absolute);
    const sensitive = classifyPath(absolute, { projectRoot: root });
    const done = (change: FileChange): { ok: true; diff: FileDiff } => ({ ok: true, diff: { path, toolName: "Turn", sensitive, change } });
    if (before.kind === "unknown" || before.kind === "failed" || now.kind === "failed") return { ok: false, reason: "failed", message: "Isi berkas tidak bisa dibaca untuk dibandingkan." };
    if (before.kind === "binary" || now.kind === "binary") return done({ type: "binary", isNew: before.kind === "missing" });
    if (before.kind === "too_large" || now.kind === "too_large") {
      return done({ type: "too_large", isNew: before.kind === "missing", message: `Berkas lebih besar dari ${MAX_DIFF_BYTES} byte; isinya tidak dibandingkan.` });
    }
    const isNew = before.kind === "missing";
    const oldText = before.kind === "text" ? before.text : "";
    const newText = now.kind === "text" ? now.text : "";
    const result = diffText(oldText, newText);
    if (!result.ok) {
      return done({ type: "too_large", isNew, oldLines: result.oldLines, newLines: result.newLines, added: result.added, removed: result.removed, message: "Terlalu banyak baris yang berbeda untuk dihitung rinci; hanya ringkasan." });
    }
    const { format } = result;
    if (result.hunks.length === 0 && !isNew && now.kind !== "missing") {
      const eolChanged = format.oldEol !== format.newEol && format.oldEol !== "none" && format.newEol !== "none";
      return done({ type: "unchanged", formatChanged: eolChanged || format.oldFinalNewline !== format.newFinalNewline, format });
    }
    const diff = done({ type: "text", isNew, hunks: result.hunks, added: result.added, removed: result.removed, format });
    // Dikirim lewat relay yang membatasi ukuran pesan: yang terlalu besar diganti ringkasan.
    if (Buffer.byteLength(JSON.stringify(diff.diff)) > MAX_DIFF_JSON_BYTES) {
      return done({ type: "too_large", isNew, added: result.added, removed: result.removed, message: "Diff terlalu besar untuk dikirim ke HP; hanya ringkasan." });
    }
    return diff;
  }

  /** Diff gabungan semua berkas giliran (paling banyak `max`), untuk ringkasan AI. Berkas yang tidak bisa dibandingkan dilewati. */
  async function diffsOf(turnId: string, max = 20): Promise<FileDiff[]> {
    const record = records.get(turnId);
    if (!record) return [];
    const out: FileDiff[] = [];
    for (const path of record.files.slice(0, max)) {
      const result = await diffFor(turnId, path);
      if (result.ok) out.push(result.diff);
    }
    return out;
  }

  /** Menangani perintah dari HP. undefined = bukan perintah giliran. */
  async function handle(body: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    if (body.type === TURN_FEEDBACK_COMMAND) {
      const parsed = TurnFeedbackCommandSchema.safeParse(body);
      if (!parsed.success) {
        const commandId = typeof body.commandId === "string" ? body.commandId : undefined;
        const turnId = typeof body.turnId === "string" ? body.turnId : undefined;
        // Tanpa nomor yang sah tidak ada yang bisa dibalas.
        return commandId && turnId ? { type: TURN_FEEDBACK_REPLY, commandId, turnId, outcome: "invalid" } : undefined;
      }
      const outcome = feedback(parsed.data.turnId, parsed.data.text);
      log(`umpan balik giliran dari HP: ${outcome}`); // isi umpan balik tidak pernah dicatat
      return { type: TURN_FEEDBACK_REPLY, commandId: parsed.data.commandId, turnId: parsed.data.turnId, outcome };
    }
    if (body.type === TURN_DIFF_COMMAND) {
      const parsed = TurnDiffCommandSchema.safeParse(body);
      if (!parsed.success) return undefined;
      const { commandId, turnId, path } = parsed.data;
      const result = await diffFor(turnId, path);
      return result.ok ? { type: TURN_DIFF_REPLY, commandId, turnId, outcome: "ok", diff: result.diff } : { type: TURN_DIFF_REPLY, commandId, turnId, outcome: "unavailable", reason: result.reason, message: result.message };
    }
    return undefined;
  }

  return { open, wait, feedback, release, resetSession, canOpenWindow, handle, diffsOf, get: (turnId: string) => records.get(turnId) };
}

export type TurnReviews = ReturnType<typeof createTurnReviews>;
