// Pengaturan PENDAPAT KEDUA (#056) di ~/.agentmon/second-opinion.json. Bawaan MATI karena memakai kuota pengguna; apa pun yang rusak = mati.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_AI_COMMAND, DEFAULT_AI_MODEL, SAFE_COMMAND, SAFE_MODEL } from "../ai-summary/config";

export { SAFE_MODEL };
export const SECOND_OPINION_FILE = "second-opinion.json";
export const DEFAULT_OPINION_TIMEOUT_SECONDS = 45;
export const MAX_OPINION_TIMEOUT_SECONDS = 120;

export type SecondOpinionConfig = { enabled: boolean; model: string; timeoutSeconds: number; command: string };

const DISABLED: SecondOpinionConfig = { enabled: false, model: DEFAULT_AI_MODEL, timeoutSeconds: DEFAULT_OPINION_TIMEOUT_SECONDS, command: DEFAULT_AI_COMMAND };

function readRaw(home: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(home, SECOND_OPINION_FILE), "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function loadSecondOpinionConfig(home: string): SecondOpinionConfig {
  const raw = readRaw(home);
  if (raw.enabled !== true) return DISABLED;
  const seconds = typeof raw.timeoutSeconds === "number" && Number.isFinite(raw.timeoutSeconds) ? raw.timeoutSeconds : DEFAULT_OPINION_TIMEOUT_SECONDS;
  return {
    enabled: true,
    model: typeof raw.model === "string" && SAFE_MODEL.test(raw.model) ? raw.model : DEFAULT_AI_MODEL,
    command: typeof raw.command === "string" && SAFE_COMMAND.test(raw.command) ? raw.command : DEFAULT_AI_COMMAND,
    timeoutSeconds: Math.min(MAX_OPINION_TIMEOUT_SECONDS, Math.max(5, Math.round(seconds))),
  };
}

/** Menyimpan perubahan; pengaturan lain dipertahankan. Penulisan atomik. */
export function setSecondOpinion(home: string, change: { enabled: boolean; model?: string }): void {
  mkdirSync(home, { recursive: true });
  const file = join(home, SECOND_OPINION_FILE);
  writeFileSync(`${file}.tmp`, `${JSON.stringify({ ...readRaw(home), ...change }, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

export const OPINION_NOTICE = [
  "Pendapat kedua menjalankan agent `claude` terpisah di laptop ini, jadi MEMAKAI KUOTA langganan atau API Anda.",
  "- Satu panggilan untuk setiap izin yang berisi perubahan berkas teks (paling banyak satu panggilan berjalan; izin lain saat itu dilewati).",
  "- Isi perubahan berkas itu, termasuk berkas sensitif, dikirim ke agent tersebut. Tanpa alat, hook, atau MCP.",
  "- Anda tidak perlu menunggunya: keputusan bisa diambil kapan saja. Hasilnya TIDAK memengaruhi level risiko atau aturan otomatis.",
  "- Lama dan perkiraan biaya tiap tinjauan tampil di HP. Matikan kapan saja dengan: second-opinion off",
].join("\n");
