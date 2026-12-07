// Pencatat log relay.
//
// ATURAN PENTING: log TIDAK PERNAH berisi isi pesan, token, maupun isi event. Isi pesan lewat
// relay bisa berupa kode atau data pengguna (dan mulai tahap 4 terenkripsi, yang tidak boleh
// bocor ke log juga). Yang boleh dicatat hanya kejadian umum: koneksi dibuka dan ditutup, peran,
// kode alasan penolakan, dan jumlah. Penulis log bertanggung jawab memilih apa yang dicatat.
export type Logger = {
  info(message: string): void;
  error(message: string): void;
};

/**
 * Ringkasan galat yang AMAN untuk log: hanya jenis galat dan kode pendek (mis. kode SQLSTATE `23505` atau `ECONNRESET`), TIDAK PERNAH `message`.
 * Alasannya: pesan galat Drizzle berbentuk "Failed query: <SQL> params: <nilai>", jadi satu INSERT event yang gagal akan menulis isi event, hash
 * token, atau kunci langganan push ke log. Pesan driver lain juga bisa memuat nilai baris. Semua catatan galat di relay wajib lewat fungsi ini.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return "galat";
  const code = [error, (error as { cause?: unknown }).cause]
    .map((e) => (typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined))
    .find((c): c is string => typeof c === "string" && /^[A-Z0-9_]{3,40}$/.test(c));
  return code ? `${error.name} kode=${code}` : error.name;
}

// Pencatat yang tidak menulis apa pun (bawaan untuk test).
export const silentLogger: Logger = { info: () => undefined, error: () => undefined };

// Pencatat ke konsol, dengan cap waktu. Hosting seperti Render menangkap keluaran ini.
export function createConsoleLogger(): Logger {
  const line = (level: string, message: string) => `${new Date().toISOString()} ${level} ${message}`;
  return {
    info: (message) => console.log(line("INFO", message)),
    error: (message) => console.error(line("ERROR", message)),
  };
}
