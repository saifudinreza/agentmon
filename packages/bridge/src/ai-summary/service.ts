// =====================================================================================
// FILE INI: layanan RINGKASAN AI per giliran (issue #042) = "juru tulis opsional" yang tidak pernah menghalangi agent.
// =====================================================================================
//
// Dipanggil setelah rekap giliran (#041) dikirim. Berjalan di LATAR BELAKANG: tidak menahan hook, dan kegagalan apa pun hanya dicatat; HP tetap
// memegang rekap biasa (berkas, jumlah, diff gabungan). Jaminan:
//   - MATI = TIDAK ADA PANGGILAN: pengaturan dibaca ulang tepat sebelum memanggil, dan dicek berkala selama agent berjalan (mati di tengah jalan =
//     proses dihentikan dan hasilnya dibuang).
//   - Satu panggilan pada satu waktu, dengan jeda minimum antar panggilan, supaya kuota pengguna tidak terkuras oleh banyak giliran beruntun.
//   - Sesi milik agent ringkasan ini (`isInternal`) DIABAIKAN SEPENUHNYA oleh penangan hook: tidak ada hook rekursif.
//   - Hasil hanya diteruskan bila lolos validasi; tidak ada jalur dari hasil ini ke risiko atau policy.
import { randomUUID } from "node:crypto";
import type { AiSummary, FileDiff } from "@agentmon/shared";
import { loadAiSummaryConfig } from "./config";
import { buildPrompt } from "./prompt";
import { runClaude, type Runner } from "./runner";
import { validateAiSummary } from "./validate";

export const MIN_GAP_MS = 30_000;
const INTERNAL_TTL_MS = 5 * 60_000;
const POLL_MS = 2000;

export type AiSummaryOutcome = "emitted" | "disabled" | "busy" | "throttled" | "no_diffs" | "invalid" | "failed";

export type AiSummaryOptions = {
  home: string;
  /** Diff gabungan giliran itu (dari checkpoint). Kosong = tidak ada yang bisa diringkas. */
  getDiffs: (turnId: string) => Promise<FileDiff[]>;
  /** Meneruskan hasil yang SUDAH DIVALIDASI ke event `turn.ai_summary`. */
  emit: (turnId: string, sessionId: string, summary: AiSummary) => void;
  run?: Runner;
  log?: (message: string) => void;
  now?: () => number;
  newSessionId?: () => string;
  minGapMs?: number;
  pollMs?: number;
};

export function createAiSummaryService(options: AiSummaryOptions) {
  const run = options.run ?? runClaude;
  const log = options.log ?? (() => undefined);
  const now = options.now ?? (() => Date.now());
  const newSessionId = options.newSessionId ?? randomUUID;
  const minGap = options.minGapMs ?? MIN_GAP_MS;
  const pollMs = options.pollMs ?? POLL_MS;
  const internal = new Map<string, number>(); // id sesi agent ringkasan -> kedaluwarsa
  const running = new Set<AbortController>();
  let busy = false;
  let lastStartedAt = Number.NEGATIVE_INFINITY;

  const isInternal = (sessionId: string): boolean => {
    const until = internal.get(sessionId);
    if (until === undefined) return false;
    if (until < now()) {
      internal.delete(sessionId);
      return false;
    }
    return true;
  };

  async function request(turn: { turnId: string; sessionId: string }): Promise<AiSummaryOutcome> {
    const config = loadAiSummaryConfig(options.home);
    if (!config.enabled) return "disabled"; // tidak ada panggilan sama sekali
    if (busy) {
      log("ringkasan AI: dilewati (masih ada yang berjalan)");
      return "busy";
    }
    if (now() - lastStartedAt < minGap) {
      log("ringkasan AI: dilewati (terlalu rapat dengan panggilan sebelumnya, menjaga kuota)");
      return "throttled";
    }
    busy = true;
    const controller = new AbortController();
    running.add(controller);
    let poll: ReturnType<typeof setInterval> | undefined;
    const sessionId = newSessionId();
    try {
      const diffs = await options.getDiffs(turn.turnId);
      if (diffs.length === 0) return "no_diffs";
      const built = buildPrompt(diffs);
      lastStartedAt = now();
      internal.set(sessionId, now() + INTERNAL_TTL_MS); // didaftarkan SEBELUM agent dijalankan, supaya hook pertamanya pun diabaikan
      // Dimatikan di tengah jalan: hentikan agent.
      poll = setInterval(() => {
        if (!loadAiSummaryConfig(options.home).enabled) controller.abort();
      }, pollMs);
      poll.unref?.();
      const answer = await run({ system: built.system, prompt: built.prompt, sessionId, model: config.model, command: config.command, timeoutMs: config.timeoutSeconds * 1000, signal: controller.signal });
      if (!loadAiSummaryConfig(options.home).enabled) return "disabled"; // dimatikan selagi menunggu: hasil dibuang
      const summary = validateAiSummary(answer, built.known);
      if (!summary) {
        log("ringkasan AI: jawaban tidak lolos pemeriksaan, memakai ringkasan biasa");
        return "invalid";
      }
      options.emit(turn.turnId, turn.sessionId, summary);
      return "emitted";
    } catch (error) {
      // Isi pesan galat tidak dicatat (bisa memuat potongan prompt); cukup jenisnya.
      log(`ringkasan AI: gagal, memakai ringkasan biasa (${error instanceof Error ? error.message.slice(0, 120) : "galat"})`);
      return "failed";
    } finally {
      clearInterval(poll);
      running.delete(controller);
      busy = false;
    }
  }

  return {
    request,
    isInternal,
    /** Menghentikan semua agent ringkasan yang sedang berjalan (daemon berhenti). */
    stop(): void {
      for (const controller of running) controller.abort();
    },
  };
}

export type AiSummaryService = ReturnType<typeof createAiSummaryService>;
