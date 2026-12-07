// =====================================================================================
// FILE INI: pengaturan RINGKASAN AI (issue #042) = "SAKLAR" yang bawaannya MATI. Disimpan di ~/.agentmon/ai-summary.json.
// =====================================================================================
//
// Fitur ini memakai agent milik pengguna (mis. `claude -p`), jadi ia memakai KUOTA pengguna. Karena itu bawaannya mati dan hanya menyala bila
// pengguna menyalakannya sendiri dengan sadar (perintah `ai-summary on --yes`, setelah membaca penjelasan kuota di bawah).
//   - Berkas tidak ada, rusak, atau `enabled` bukan persis `true`: dianggap MATI (galat selalu jatuh ke mati, tidak pernah ke menyala).
//   - Dibaca ULANG setiap kali akan memanggil agent, jadi mematikan berlaku seketika tanpa memulai ulang daemon.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const AI_SUMMARY_FILE = "ai-summary.json";
export const DEFAULT_AI_MODEL = "haiku"; // model kecil dan murah; ringkasan tidak butuh model besar
export const DEFAULT_AI_TIMEOUT_SECONDS = 60;
export const MAX_AI_TIMEOUT_SECONDS = 120;
export const DEFAULT_AI_COMMAND = "claude";

export type AiSummaryConfig = { enabled: boolean; model: string; timeoutSeconds: number; command: string };

export const DISABLED: AiSummaryConfig = { enabled: false, model: DEFAULT_AI_MODEL, timeoutSeconds: DEFAULT_AI_TIMEOUT_SECONDS, command: DEFAULT_AI_COMMAND };

export const aiSummaryPath = (home: string) => join(home, AI_SUMMARY_FILE);

// Nama model dan perintah dipakai sebagai argumen proses (tanpa shell), tetapi tetap dibatasi supaya berkas yang diubah orang lain tidak bisa menyelipkan apa pun.
export const SAFE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,60}$/;
export const SAFE_COMMAND = /^[^\0\r\n"]{1,300}$/;

/** Membaca pengaturan. Tidak pernah melempar; apa pun yang tidak beres berarti MATI. */
export function loadAiSummaryConfig(home: string): AiSummaryConfig {
  try {
    const raw = JSON.parse(readFileSync(aiSummaryPath(home), "utf8")) as Record<string, unknown>;
    if (raw === null || typeof raw !== "object" || raw.enabled !== true) return DISABLED;
    const model = typeof raw.model === "string" && SAFE_MODEL.test(raw.model) ? raw.model : DEFAULT_AI_MODEL;
    const command = typeof raw.command === "string" && SAFE_COMMAND.test(raw.command) ? raw.command : DEFAULT_AI_COMMAND;
    const seconds = typeof raw.timeoutSeconds === "number" && Number.isFinite(raw.timeoutSeconds) ? raw.timeoutSeconds : DEFAULT_AI_TIMEOUT_SECONDS;
    return { enabled: true, model, command, timeoutSeconds: Math.min(MAX_AI_TIMEOUT_SECONDS, Math.max(5, Math.round(seconds))) };
  } catch {
    return DISABLED;
  }
}

/** Menyalakan atau mematikan; pengaturan lain yang sudah ada dipertahankan. Penulisan atomik. */
export function setAiSummaryEnabled(home: string, enabled: boolean): void {
  let existing: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(aiSummaryPath(home), "utf8"));
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) existing = parsed as Record<string, unknown>;
  } catch {
    // belum ada atau rusak: mulai dari kosong
  }
  const file = aiSummaryPath(home);
  if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ ...existing, enabled }, null, 2)}\n`);
  renameSync(tmp, file);
}

/** Penjelasan yang WAJIB dibaca sebelum menyalakan. */
export const QUOTA_NOTICE = [
  "Ringkasan AI memakai agent milik Anda (perintah `claude`) di laptop ini, jadi MEMAKAI KUOTA langganan atau API Anda.",
  "- Satu panggilan untuk setiap giliran agent yang mengubah berkas (paling banyak satu panggilan berjalan, dan ada jeda antar panggilan).",
  "- Memakai model kecil (bawaan: haiku), tanpa alat dan tanpa hook; isi perubahan berkas giliran itu dikirim ke agent Anda sebagai bahan ringkasan.",
  "- Ringkasan diberi label \"dibuat AI\" di HP dan TIDAK PERNAH memengaruhi level risiko atau aturan otomatis.",
  "- Bila gagal atau lambat, HP tetap menampilkan ringkasan biasa (tanpa AI). Matikan kapan saja dengan: ai-summary off",
].join("\n");
