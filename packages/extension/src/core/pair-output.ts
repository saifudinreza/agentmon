// Mengambil alamat pairing dari keluaran perintah `pair` (QR teks, lalu alamatnya pada baris tersendiri).
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

export function extractPairingUrl(output: string): string | undefined {
  const lines = output.replace(ANSI, "").split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim();
    if (/^https?:\/\/\S+$/.test(line)) return line;
  }
  return undefined;
}
