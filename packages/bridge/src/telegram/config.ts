// Pengaturan Telegram (#053): ~/.agentmon/telegram.json. Tidak ada berkas = fitur MATI (bawaan).
// Isinya token bot milik pengguna dan SATU orang yang boleh memutuskan (nomor akun dan nomor obrolan pribadinya).
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const TELEGRAM_FILE = "telegram.json";

export type TelegramConfig = { token: string; userId: number; chatId: number };

export const telegramPath = (home: string) => join(home, TELEGRAM_FILE);

// Bentuk token BotFather. Diperiksa juga karena token ditempel ke alamat permintaan.
export const isBotToken = (value: unknown): value is string => typeof value === "string" && /^\d{3,20}:[A-Za-z0-9_-]{20,80}$/.test(value);

/** Membaca pengaturan. Tidak pernah melempar; apa pun yang tidak beres berarti MATI. */
export function loadTelegramConfig(home: string): TelegramConfig | undefined {
  try {
    const raw = JSON.parse(readFileSync(telegramPath(home), "utf8")) as Partial<TelegramConfig> | null;
    if (!raw || !isBotToken(raw.token) || !Number.isSafeInteger(raw.userId) || !Number.isSafeInteger(raw.chatId)) return undefined;
    return { token: raw.token, userId: raw.userId as number, chatId: raw.chatId as number };
  } catch {
    return undefined;
  }
}

export function saveTelegramConfig(home: string, config: TelegramConfig): void {
  const file = telegramPath(home);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  try {
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true }); // jangan meninggalkan berkas sementara berisi token
    throw error;
  }
}

export const removeTelegramConfig = (home: string): void => rmSync(telegramPath(home), { force: true });
