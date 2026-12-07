// Pemanggil Telegram Bot API. Token ada DI DALAM alamat, jadi galat dari fetch tidak pernah diteruskan apa adanya:
// yang keluar dari sini hanya nama metode dan kode status.
export type TelegramFetch = typeof fetch;

export class TelegramError extends Error {
  constructor(
    readonly method: string,
    readonly status: number,
  ) {
    super(status === 0 ? `Telegram ${method}: tidak terjangkau` : `Telegram ${method}: ditolak (${status})`);
  }
}

export type TelegramUpdate = {
  update_id: number;
  message?: { text?: string; from?: { id: number }; chat: { id: number; type: string } };
  callback_query?: { id: string; data?: string; from: { id: number }; message?: { message_id: number; chat: { id: number; type: string } } };
};

export async function callTelegram<T>(
  fetcher: TelegramFetch,
  token: string,
  method: string,
  body: Record<string, unknown>,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  let status = 0;
  try {
    const timeout = AbortSignal.timeout(options.timeoutMs ?? 10_000);
    const response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
    status = response.status;
    const reply = (await response.json()) as { ok?: boolean; result?: T };
    if (reply.ok === true) return reply.result as T;
  } catch {
    // jatuh ke galat bersih di bawah
  }
  throw new TelegramError(method, status);
}
