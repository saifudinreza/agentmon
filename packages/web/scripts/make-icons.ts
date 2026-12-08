// =====================================================================================
// FILE INI: pembuat ikon aplikasi = "PENCETAK STEMPEL" gambar logo dalam berbagai ukuran.
// =====================================================================================
//
// Menggambar logo (robot penjaga di layar HP: agent bekerja di laptop, kamu mengawasinya dari HP) langsung ke berkas PNG,
// tanpa pustaka gambar. Gambarnya orisinal, bukan logo atau maskot milik pihak lain. Dijalankan sekali:
// `pnpm --filter @agentmon/web icons`. Hasilnya
// (public/icons/*.png) ikut di-commit, jadi build tidak bergantung pada skrip ini.
//
// Empat ikon, karena tiap platform meminta bentuk berbeda:
//   icon-192, icon-512        ikon biasa, sudut membulat, latar luar transparan (Android, desktop)
//   icon-maskable-512         memenuhi seluruh kotak; Android memotongnya jadi lingkaran atau bentuk
//                             lain, jadi isi pentingnya dikecilkan ke bagian tengah ("safe zone")
//   apple-touch-icon (180)    memenuhi seluruh kotak tanpa sudut membulat; iOS membulatkannya sendiri
//                             dan menampilkan transparansi sebagai hitam
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

type Rgb = readonly [number, number, number];

// Warna diambil dari palet aplikasi (styles.css) supaya ikon dan aplikasi terasa satu keluarga.
export const BG_TOP: Rgb = [0x2a, 0x2f, 0x5e]; // indigo malam
export const BG_BOTTOM: Rgb = [0x11, 0x13, 0x20]; // tinta
const GLOW: Rgb = [0xa8, 0xb0, 0xff]; // lavender (accent)
const FRAME_TOP: Rgb = [0xd4, 0xd8, 0xff]; // bingkai HP: lavender terang di atas...
const FRAME: Rgb = [0xa8, 0xb0, 0xff]; // ...lavender di bawah
const SCREEN: Rgb = [0x1a, 0x1d, 0x36]; // layar HP: sedikit lebih terang dari latar
const HEAD_TOP: Rgb = [0xe4, 0xe7, 0xff]; // kepala robot
const HEAD: Rgb = [0xb4, 0xbb, 0xff];
const EAR: Rgb = [0x8a, 0x93, 0xe6];
const VISOR: Rgb = [0x13, 0x15, 0x1d]; // kaca wajah robot
export const SIGNAL: Rgb = [0xf2, 0xbd, 0x55]; // mata dan antena: kuning sinyal ("ada yang perlu dilihat")
const SIGNAL_EDGE: Rgb = [0xc7, 0x7d, 0x1c];
const SHINE: Rgb = [0xff, 0xf6, 0xe0];

// Ukuran dalam koordinat relatif terhadap tengah ikon, dari lebar ikon (sebelum glyphScale).
export const PHONE = { halfWidth: 0.215, halfHeight: 0.345, radius: 0.08, stroke: 0.04 };
const SLOT = { y: -0.285, halfWidth: 0.04, halfHeight: 0.01 }; // celah speaker
const HOME_BAR = { y: 0.29, halfWidth: 0.055, halfHeight: 0.01 };
export const ROBOT_Y = 0.03; // robot sedikit di bawah tengah, supaya antena muat
const HEAD_BOX = { halfWidth: 0.13, halfHeight: 0.105, radius: 0.05 };
const VISOR_BOX = { halfWidth: 0.1, halfHeight: 0.07, radius: 0.04 };
const EAR_BOX = { x: 0.148, halfWidth: 0.02, halfHeight: 0.04, radius: 0.012 };
export const EYE = { x: 0.045, y: -0.012, radius: 0.026 };
const ANTENNA = { top: -0.165, halfWidth: 0.009, ball: 0.026 };
const GLOW_RADIUS = 0.44;
const GLOW_STRENGTH = 0.24;

export type IconOptions = {
  /** Bagian sudut yang dibulatkan, dari lebar ikon. 0 = persegi penuh. */
  cornerRadius: number;
  /** Pengecil gambar logo terhadap tengah ikon. 1 = ukuran penuh. */
  glyphScale: number;
  /** Beri latar di luar sudut membulat? Bila tidak, bagian itu transparan. */
  opaqueCorners: boolean;
  /** Gambar logonya? Hanya dimatikan oleh test (membandingkan dengan latar polos). */
  glyph?: boolean;
};

// Apakah titik (0..1) berada di dalam persegi bersudut membulat?
function insideRoundedSquare(x: number, y: number, radius: number): boolean {
  if (radius <= 0) return true;
  const cx = Math.min(Math.max(x, radius), 1 - radius);
  const cy = Math.min(Math.max(y, radius), 1 - radius);
  return Math.hypot(x - cx, y - cy) <= radius;
}

/** Jarak bertanda ke persegi panjang bersudut membulat yang berpusat di (0,0): negatif di dalam. */
function roundRect(u: number, v: number, halfWidth: number, halfHeight: number, radius: number): number {
  const qx = Math.abs(u) - halfWidth + radius;
  const qy = Math.abs(v) - halfHeight + radius;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

/** Lampu bulat kuning: lebih terang di tengah, dengan kilau kecil di kiri atas. */
function lamp(du: number, dv: number, radius: number): Rgb | undefined {
  const r = Math.hypot(du, dv);
  if (r > radius) return undefined;
  if (Math.hypot(du + radius * 0.35, dv + radius * 0.35) <= radius * 0.3) return SHINE;
  return mix(SIGNAL, SIGNAL_EDGE, (r / radius) ** 2);
}

/** Warna satu titik (0..1) di dalam ikon: latar bergradasi, cahaya lembut, lalu HP dan robot di atasnya. */
export function paint(x: number, y: number, options: IconOptions): Rgb {
  const s = options.glyphScale;
  let color = mix(BG_TOP, BG_BOTTOM, y);
  // Cahaya lavender redup di belakang HP.
  const glow = Math.max(0, 1 - Math.hypot(x - 0.5, y - 0.5) / (GLOW_RADIUS * Math.max(s, 0.6)));
  color = mix(color, GLOW, GLOW_STRENGTH * glow * glow);
  if (options.glyph === false) return color;

  // Koordinat relatif tengah, dibagi skala logo.
  const u = (x - 0.5) / s;
  const v = (y - 0.5) / s;
  const frameShade = mix(FRAME_TOP, FRAME, clamp01((v + PHONE.halfHeight) / (2 * PHONE.halfHeight)));

  // HP: bingkai, lalu layar di dalamnya.
  const phone = roundRect(u, v, PHONE.halfWidth, PHONE.halfHeight, PHONE.radius);
  if (phone > 0) return color;
  if (phone > -PHONE.stroke) return frameShade;
  if (roundRect(u, v - SLOT.y, SLOT.halfWidth, SLOT.halfHeight, SLOT.halfHeight) <= 0) return frameShade;
  if (roundRect(u, v - HOME_BAR.y, HOME_BAR.halfWidth, HOME_BAR.halfHeight, HOME_BAR.halfHeight) <= 0) return frameShade;

  // Robot di layar, berpusat di ROBOT_Y.
  const rv = v - ROBOT_Y;
  const ball = lamp(u, rv - ANTENNA.top, ANTENNA.ball);
  if (ball) return ball;
  if (Math.abs(u) <= ANTENNA.halfWidth && rv >= ANTENNA.top && rv <= -HEAD_BOX.halfHeight) return HEAD;
  if (roundRect(Math.abs(u) - EAR_BOX.x, rv, EAR_BOX.halfWidth, EAR_BOX.halfHeight, EAR_BOX.radius) <= 0) return EAR;
  if (roundRect(u, rv, HEAD_BOX.halfWidth, HEAD_BOX.halfHeight, HEAD_BOX.radius) <= 0) {
    if (roundRect(u, rv, VISOR_BOX.halfWidth, VISOR_BOX.halfHeight, VISOR_BOX.radius) > 0) {
      return mix(HEAD_TOP, HEAD, clamp01((rv + HEAD_BOX.halfHeight) / (2 * HEAD_BOX.halfHeight)));
    }
    const eye = lamp(Math.abs(u) - EYE.x, rv - EYE.y, EYE.radius);
    if (eye) return eye;
    // Senyum: busur tipis di bawah mata.
    const smile = Math.hypot(u, rv - 0.005);
    if (rv > 0.03 && smile >= 0.033 && smile <= 0.045) return HEAD;
    return VISOR;
  }
  return SCREEN;
}

/** Menggambar ikon sebagai piksel RGBA. Tepi dihaluskan dengan 4x4 contoh per piksel. */
export function renderIconPixels(size: number, options: IconOptions): Uint8Array {
  const SAMPLES = 4;
  const pixels = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let coverage = 0;
      const sum: [number, number, number] = [0, 0, 0];
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const x = (px + (sx + 0.5) / SAMPLES) / size;
          const y = (py + (sy + 0.5) / SAMPLES) / size;
          if (!options.opaqueCorners && !insideRoundedSquare(x, y, options.cornerRadius)) continue;
          coverage++;
          const c = paint(x, y, options);
          sum[0] += c[0];
          sum[1] += c[1];
          sum[2] += c[2];
        }
      }
      const offset = (py * size + px) * 4;
      for (let channel = 0; channel < 3; channel++) pixels[offset + channel] = coverage === 0 ? 0 : Math.round((sum[channel] as number) / coverage);
      pixels[offset + 3] = Math.round((coverage / (SAMPLES * SAMPLES)) * 255);
    }
  }
  return pixels;
}

// ---- Penulis PNG: tanda tangan, IHDR, IDAT (data dimampatkan zlib), IEND ----
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

export function encodePng(size: number, rgba: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); // lebar
  header.writeUInt32BE(size, 4); // tinggi
  header[8] = 8; // kedalaman bit
  header[9] = 6; // RGBA
  // Tiap baris diawali satu byte "filter" (0 = tanpa filter).
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export const ICONS: ReadonlyArray<{ file: string; size: number; options: IconOptions }> = [
  { file: "icon-192.png", size: 192, options: { cornerRadius: 0.22, glyphScale: 1, opaqueCorners: false } },
  { file: "icon-512.png", size: 512, options: { cornerRadius: 0.22, glyphScale: 1, opaqueCorners: false } },
  { file: "icon-maskable-512.png", size: 512, options: { cornerRadius: 0, glyphScale: 0.66, opaqueCorners: true } },
  { file: "apple-touch-icon.png", size: 180, options: { cornerRadius: 0, glyphScale: 0.84, opaqueCorners: true } },
];

export function writeIcons(outDir: string): void {
  mkdirSync(outDir, { recursive: true });
  for (const icon of ICONS) {
    writeFileSync(join(outDir, icon.file), encodePng(icon.size, renderIconPixels(icon.size, icon.options)));
  }
}

// Dijalankan langsung (bukan diimpor test): tulis ke public/icons.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");
  writeIcons(outDir);
  console.log(`Ikon ditulis ke ${outDir}`);
}
