// Alat bantu tata letak kode yang dibungkus di layar HP.
//
// Masalah yang diselesaikan: saat baris panjang dibungkus, potongan lanjutannya mulai di tepi kiri, sama seperti baris
// baru sungguhan. Mata tidak bisa membedakan "ini masih baris yang sama" dari "ini baris berikutnya", dan indentasi
// kode jadi kacau. Solusinya "indentasi gantung": potongan lanjutan menjorok sedikit lebih dalam dari awal teks baris
// itu sendiri, jadi terlihat jelas menggantung di bawah barisnya.
import type { CSSProperties } from "react";

/** Lebar tab di kotak kode (dalam karakter). Kecil, karena layar HP sempit; harus sama dengan `tab-size` di CSS. */
export const TAB_CH = 2;
/** Seberapa jauh potongan lanjutan menjorok melewati awal teks barisnya. */
const HANG_EXTRA_CH = 2;
/**
 * Batas jorokan: baris yang sangat dalam indentasinya tetap menyisakan ruang baca di layar sempit. Cukup lebar supaya
 * potongan lanjutan hampir selalu jatuh DI KANAN awal kodenya (kalau di kiri, ia terlihat seperti baris baru).
 */
const HANG_MAX_CH = 24;

/**
 * Jorokan potongan lanjutan untuk satu baris (dalam karakter): `skip` karakter awalan (misalnya tanda +/- diff), lalu
 * spasi/tab di awal baris, ditambah sedikit lagi.
 */
export function hangCh(line: string, skip = 0): number {
  let width = skip;
  for (let i = skip; i < line.length; i++) {
    const ch = line[i];
    if (ch === " ") width += 1;
    else if (ch === "\t") width += TAB_CH;
    else break;
  }
  return Math.min(width + HANG_EXTRA_CH, HANG_MAX_CH);
}

/** Gaya indentasi gantung untuk elemen blok berisi satu baris kode (dipakai bersama kelas `code-hang` di styles.css). */
export function hangStyle(line: string, skip = 0): CSSProperties {
  return { "--hang": `${hangCh(line, skip)}ch` } as CSSProperties;
}

/** Memecah potongan teks berurutan menjadi baris-baris, tanpa mengubah isi teksnya. */
export function splitPiecesByLine<T extends { text: string }>(pieces: T[]): T[][] {
  const lines: T[][] = [[]];
  for (const piece of pieces) {
    const parts = piece.text.split("\n");
    parts.forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part !== "") (lines[lines.length - 1] as T[]).push({ ...piece, text: part });
    });
  }
  return lines;
}
