// Perintah `telegram setup --yes | status | off` (#053).
// Token bot dibaca dari AGENTMON_TELEGRAM_TOKEN (bukan argumen, supaya tidak tercatat di riwayat shell). Pemilik dikenali dengan
// kode sekali pakai yang harus dikirim ke bot dari obrolan pribadinya; orang yang menemukan bot tidak tahu kodenya.
import { randomBytes } from "node:crypto";
import { callTelegram, TelegramError, type TelegramFetch, type TelegramUpdate } from "./api";
import { isBotToken, loadTelegramConfig, removeTelegramConfig, saveTelegramConfig } from "./config";

export const TELEGRAM_NOTICE = [
  "Approval lewat Telegram (percobaan). Baca dulu:",
  "- Telegram DI LUAR enkripsi ujung-ke-ujung AgentMon. Telegram dapat melihat nama alat, level risiko, jumlah baris, dan keputusan Anda.",
  "- Kode, perintah, dan nama berkas TIDAK dikirim, jadi Anda menyetujui tanpa melihat isinya. Risiko tinggi hanya bisa dijawab di aplikasi HP.",
  "- Siapa pun yang menguasai akun Telegram Anda bisa menyetujui permintaan berisiko rendah dan sedang. Aktifkan verifikasi dua langkah.",
  "- Rincian: docs/telegram.md. Matikan kapan saja dengan: telegram off",
].join("\n");

const WAIT_MS = 5 * 60_000;

export type TelegramCliDeps = {
  env: Record<string, string | undefined>;
  out: (text: string) => void;
  err: (text: string) => void;
  fetch?: TelegramFetch;
  now?: () => number;
  code?: () => string;
};

export async function runTelegram(argv: string[], deps: TelegramCliDeps, home: string): Promise<number> {
  const [action, ...flags] = argv;
  if (!["setup", "status", "off"].includes(action ?? "") || flags.some((f) => f !== "--yes") || (flags.length > 0 && action !== "setup")) {
    deps.err("Pemakaian: telegram setup --yes | telegram status | telegram off");
    return 2;
  }
  if (action === "status") {
    deps.out(loadTelegramConfig(home) ? "Approval Telegram: MENYALA" : "Approval Telegram: mati (bawaan)");
    return 0;
  }
  if (action === "off") {
    removeTelegramConfig(home);
    deps.out("Approval Telegram dimatikan dan token bot dihapus dari laptop ini.");
    return 0;
  }
  deps.out(TELEGRAM_NOTICE);
  if (!flags.includes("--yes")) {
    deps.err("Belum dinyalakan. Setuju? Jalankan: telegram setup --yes");
    return 1;
  }
  const token = deps.env.AGENTMON_TELEGRAM_TOKEN?.trim();
  if (!isBotToken(token)) {
    deps.err("Isi AGENTMON_TELEGRAM_TOKEN dengan token bot dari @BotFather (bot khusus untuk AgentMon).");
    return 1;
  }

  const fetcher = deps.fetch ?? fetch;
  const now = deps.now ?? (() => Date.now());
  const code = (deps.code ?? (() => randomBytes(12).toString("hex")))();
  try {
    const me = await callTelegram<{ username: string }>(fetcher, token, "getMe", {});
    deps.out(`\nBuka https://t.me/${me.username}?start=${code} lalu ketuk Start (atau kirim "/start ${code}" ke bot). Menunggu 5 menit...`);
    const deadline = now() + WAIT_MS;
    let offset = 0;
    while (now() < deadline) {
      const updates = await callTelegram<TelegramUpdate[]>(fetcher, token, "getUpdates", { offset, timeout: 25, allowed_updates: ["message"] }, { timeoutMs: 35_000 });
      for (const update of updates) {
        offset = update.update_id + 1;
        const message = update.message;
        if (message?.chat.type !== "private" || !message.from || message.text !== `/start ${code}`) continue;
        saveTelegramConfig(home, { token, userId: message.from.id, chatId: message.chat.id });
        // Menandai pesan ini sudah dibaca; kegagalan di sini dan di bawah tidak membatalkan pemasangan.
        await callTelegram(fetcher, token, "getUpdates", { offset, timeout: 0 }).catch(() => undefined);
        await callTelegram(fetcher, token, "sendMessage", { chat_id: message.chat.id, text: "AgentMon tersambung. Permintaan izin akan muncul di sini." }).catch(() => undefined);
        deps.out("Tersambung. Daemon yang sedang berjalan memakainya dalam beberapa detik.");
        return 0;
      }
    }
    deps.err("Waktu habis: tidak ada pesan berisi kode itu.");
    return 1;
  } catch (error) {
    deps.err(error instanceof TelegramError ? error.message : "Telegram: galat tak terduga.");
    if (error instanceof TelegramError && error.status === 409) deps.err("Bot sedang dipakai di tempat lain (daemon yang berjalan, atau webhook). Jalankan `telegram off` dulu.");
    return 1;
  }
}
