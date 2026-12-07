// Halaman webview untuk QR pairing. Tanpa skrip; CSP mengunci semuanya selain gaya sebaris.
import QRCode from "qrcode";

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function pairingHtml(url: string): Promise<string> {
  // Hanya http(s): alamat lain tidak boleh tampil sebagai tautan atau QR.
  if (!/^https?:\/\//.test(url)) throw new Error("Alamat pairing harus http(s)");
  const svg = await QRCode.toString(url, { type: "svg", margin: 4, errorCorrectionLevel: "M" });
  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';"><title>AgentMon: Pair device</title><style>body{font-family:sans-serif;padding:1rem}.qr{background:#fff;width:20rem;max-width:100%;padding:.5rem}.qr svg{width:100%;height:auto}code{word-break:break-all}</style></head><body><h2>Pindai dengan kamera HP</h2><div class="qr">${svg}</div><p>Bila QR tidak terbaca, buka alamat ini di HP (hanya berlaku sekali; jangan dibagikan):</p><p><code>${escapeHtml(url)}</code></p><p>Menunggu HP... Tutup panel ini untuk membatalkan.</p></body></html>`;
}
