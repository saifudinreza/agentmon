// =====================================================================================
// Approval lewat Telegram (#053, FR-100). Desain dan batasnya: docs/telegram.md.
// =====================================================================================
//
// Bot berjalan DI LAPTOP dan berbicara langsung dengan Telegram (long polling); relay tidak terlibat.
// Telegram berada DI LUAR enkripsi ujung-ke-ujung, jadi aturannya ketat:
//   - pesan tidak pernah memuat kode, perintah, jalur berkas, atau alasan risiko;
//   - tombol hanya ada untuk risiko rendah dan sedang yang isinya utuh; selain itu diarahkan ke aplikasi HP;
//   - keputusan hanya diterima dari SATU akun, di obrolan pribadinya, lewat tombol bernomor acak sekali pakai.
// Keputusan masuk ke approval engine yang sama dengan HP dan CLI: yang pertama yang berlaku.
import { randomBytes } from "node:crypto";
import type { AgentMonEvent } from "@agentmon/shared";
import type { ApprovalEngine } from "../approvals";
import type { Logger } from "../logger";
import { callTelegram, TelegramError, type TelegramFetch, type TelegramUpdate } from "./api";
import { loadTelegramConfig, type TelegramConfig } from "./config";

const POLL_SECONDS = 25;
const HEALTHY_MS = 60_000;
const MAX_CARDS = 200;
// Setelah pesan gagal terkirim, Telegram tidak dipakai sebagai alasan menahan aksi selama ini.
const SEND_FAILED_MS = 5 * 60_000;

const RISK_LABEL = { low: "rendah", medium: "sedang", high: "tinggi" } as const;
const RESULT_LABEL: Record<string, string> = {
  approved: "Disetujui",
  partially_approved: "Disetujui sebagian",
  denied: "Ditolak",
  timed_out: "Waktu habis: jawab di terminal",
  cancelled: "Dibatalkan",
};

type Card = { approvalId: string; nonce: string; approvable: boolean; text: string; config: TelegramConfig; messageId?: number; result?: string };

export type TelegramBotOptions = {
  home: string;
  decide: ApprovalEngine["decide"];
  logger: Logger;
  fetch?: TelegramFetch;
  now?: () => number;
  /** Jeda saat mati atau gagal. Diganti di test. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};

const defaultSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

/** Level risiko untuk Telegram. Tanpa penilaian = dianggap tinggi. */
function riskOf(payload: Record<string, unknown>): "low" | "medium" | "high" {
  const level = (payload.risk as { level?: unknown } | undefined)?.level;
  return level === "low" || level === "medium" ? level : "high";
}

/** Bisakah permintaan ini disetujui dari Telegram? Risiko tinggi, isi terpotong, dan keluar dari sandbox harus dilihat di aplikasi. */
export function telegramCanApprove(payload: Record<string, unknown>): boolean {
  // Keluar dari sandbox dinilai dari isi perintahnya saja, jadi diperiksa terpisah: selalu perlu dilihat di aplikasi.
  const unsandboxed = (payload.toolInput as { dangerouslyDisableSandbox?: unknown } | undefined)?.dangerouslyDisableSandbox === true;
  return riskOf(payload) !== "high" && payload.truncated !== true && !unsandboxed;
}

/** Isi pesan. Hanya nama alat (disaring), level risiko, jumlah baris, dan batas waktu. */
export function approvalText(payload: Record<string, unknown>): { text: string; approvable: boolean } {
  const tool = String(payload.toolName ?? "").replace(/[^A-Za-z0-9_.-]/g, "?").slice(0, 64) || "?";
  const risk = riskOf(payload);
  const approvable = telegramCanApprove(payload);
  const change = (payload.diff as { change?: { type?: string; added?: number; removed?: number } } | undefined)?.change;
  const expires = new Date(String(payload.expiresAt ?? ""));
  const lines = [
    "AgentMon: agent meminta izin",
    `Alat: ${tool}`,
    `Risiko: ${RISK_LABEL[risk]}`,
    ...(change?.type === "text" ? [`Perubahan: +${Number(change.added)} -${Number(change.removed)} baris`] : []),
    ...(Number.isNaN(expires.getTime()) ? [] : [`Berlaku sampai ${expires.toTimeString().slice(0, 5)} (jam laptop)`]),
    approvable ? "Isi perubahan tidak dikirim ke Telegram. Lihat di aplikasi AgentMon sebelum menyetujui bila ragu." : "Buka aplikasi AgentMon untuk memutuskan; permintaan ini tidak bisa dijawab dari Telegram.",
  ];
  return { text: lines.join("\n"), approvable };
}

export function createTelegramBot(options: TelegramBotOptions) {
  const fetcher = options.fetch ?? fetch;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;
  const abort = new AbortController();
  const cards = new Map<string, Card>(); // kunci: approvalId
  let lastOk: number | undefined;
  let offset = 0;
  let sendFailedAt: number | undefined;
  let offsetToken: string | undefined;
  let sending: Promise<unknown> = Promise.resolve(); // satu antrean: "selesai" tidak boleh mendahului "diminta"

  const report = (error: unknown) => options.logger.error(error instanceof TelegramError ? error.message : `Telegram: ${error instanceof Error ? error.name : "galat"}`);
  const api = <T>(config: TelegramConfig, method: string, body: Record<string, unknown>) => callTelegram<T>(fetcher, config.token, method, body, { signal: abort.signal });
  const queue = (job: () => Promise<unknown>) => (sending = sending.then(job).catch(report));

  async function send(card: Card) {
    sendFailedAt = now(); // dihapus lagi bila berhasil
    const message = await api<{ message_id: number }>(card.config, "sendMessage", {
      chat_id: card.config.chatId,
      text: card.text,
      ...(card.approvable
        ? { reply_markup: { inline_keyboard: [[{ text: "Setujui", callback_data: `y:${card.nonce}` }, { text: "Tolak", callback_data: `n:${card.nonce}` }]] } }
        : {}),
    });
    card.messageId = message.message_id;
    sendFailedAt = undefined;
  }

  // Mengganti pesan dengan hasilnya; tanpa reply_markup, tombolnya ikut hilang.
  async function finish(card: Card) {
    if (card.messageId === undefined) return;
    await api(card.config, "editMessageText", { chat_id: card.config.chatId, message_id: card.messageId, text: `${card.text}\n\nHasil: ${card.result ?? "selesai"}` });
  }

  async function handle(update: TelegramUpdate, config: TelegramConfig) {
    const query = update.callback_query;
    if (!query) return; // pesan teks biasa tidak berarti apa-apa
    const chat = query.message?.chat;
    if (query.from.id !== config.userId || !chat || chat.id !== config.chatId || chat.type !== "private") {
      options.logger.error("Telegram: tombol dari pengirim atau obrolan yang tidak dikenal, diabaikan");
      return;
    }
    const [verb, nonce] = (query.data ?? "").split(":");
    const card = [...cards.values()].find((c) => c.nonce === nonce && c.messageId === query.message?.message_id);
    let answer = "Permintaan ini sudah tidak berlaku.";
    if (card && verb === "y" && !card.approvable) answer = "Setujui lewat aplikasi AgentMon.";
    else if (card && (verb === "y" || verb === "n")) {
      const result = options.decide({ approvalId: card.approvalId, decision: verb === "y" ? "approve" : "deny" });
      if (result.ok) {
        answer = verb === "y" ? "Disetujui." : "Ditolak.";
        options.logger.info(`keputusan dari Telegram: ${verb === "y" ? "approve" : "deny"}`);
      } else if (result.reason === "already_resolved") answer = `Sudah selesai: ${RESULT_LABEL[result.status] ?? result.status}.`;
    }
    await api(config, "answerCallbackQuery", { callback_query_id: query.id, text: answer });
  }

  async function poll() {
    let failures = 0;
    while (!abort.signal.aborted) {
      // Dibaca ulang setiap putaran: `telegram on` dan `off` berlaku tanpa memulai ulang daemon.
      const config = loadTelegramConfig(options.home);
      if (!config) {
        lastOk = undefined;
        await sleep(5000, abort.signal);
        continue;
      }
      if (config.token !== offsetToken) [offsetToken, offset] = [config.token, 0];
      try {
        // Panggilan pertama tidak menunggu lama, supaya status "terjangkau" cepat diketahui.
        const wait = lastOk === undefined ? 0 : POLL_SECONDS;
        const updates = await callTelegram<TelegramUpdate[]>(fetcher, config.token, "getUpdates", { offset, timeout: wait, allowed_updates: ["callback_query"] }, { timeoutMs: (wait + 10) * 1000, signal: abort.signal });
        lastOk = now();
        failures = 0;
        for (const update of updates) {
          offset = update.update_id + 1;
          const current = loadTelegramConfig(options.home);
          if (current) await handle(update, current).catch(report);
        }
        if (wait === 0 || updates.length === 0) await sleep(1000, abort.signal); // rem bila Telegram menjawab seketika
      } catch (error) {
        if (abort.signal.aborted) break;
        lastOk = undefined;
        if (failures === 0) report(error);
        await sleep(Math.min(60_000, 5000 * 2 ** failures++), abort.signal);
      }
    }
  }

  let polling: Promise<void> | undefined;
  return {
    start(): void {
      polling ??= poll();
    },
    async stop(): Promise<void> {
      abort.abort();
      await polling;
    },
    /** Bisa dihubungi sekarang? Dipakai untuk memutuskan apakah aksi layak ditahan. */
    reachable: (): boolean =>
      lastOk !== undefined && now() - lastOk < HEALTHY_MS && (sendFailedAt === undefined || now() - sendFailedAt >= SEND_FAILED_MS) && loadTelegramConfig(options.home) !== undefined,
    /** Dipanggil untuk setiap event daemon. Seketika kembali; pengiriman berjalan di belakang. */
    onEvent(event: AgentMonEvent): void {
      const payload = event.payload as Record<string, unknown>;
      const approvalId = String(payload.approvalId ?? "");
      if (event.type === "approval.requested") {
        const config = loadTelegramConfig(options.home);
        if (!config) return;
        const card: Card = { approvalId, nonce: randomBytes(16).toString("hex"), config, ...approvalText(payload) };
        cards.set(approvalId, card);
        if (cards.size > MAX_CARDS) cards.delete(cards.keys().next().value as string);
        void queue(() => send(card));
      } else if (event.type === "approval.resolved") {
        const card = cards.get(approvalId);
        if (!card) return;
        card.result = RESULT_LABEL[String(payload.status)] ?? "selesai";
        void queue(async () => {
          await finish(card);
          cards.delete(approvalId);
        });
      }
    },
    /** Untuk test: tunggu antrean kirim kosong. */
    idle: (): Promise<unknown> => sending,
  };
}
