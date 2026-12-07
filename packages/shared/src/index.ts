// FILE INI: "pintu depan" paket shared. Paket lain (bridge, server, web) cukup menulis
//   import { parseEvent } from "@agentmon/shared";
// tanpa perlu tahu isi di dalamnya terbagi ke file mana saja. Kalau suatu hari file
// di dalamnya dipecah atau dipindah, paket lain tidak perlu ikut diubah.
//
// Hubungannya dengan package.json paket ini: bagian "exports" menunjuk ke file ini.

// Nama proyek. Dipakai test di bridge/server/web untuk membuktikan bahwa ketiganya
// benar-benar bisa mengambil kode dari paket shared.
export const PROJECT_NAME = "AgentMon";

// "export * from" = teruskan SEMUA yang di-export file itu lewat pintu ini.
export * from "./ai-summary"; // ringkasan giliran buatan AI (opt-in)
export * from "./approval"; // status dan keputusan approval
export * from "./commands"; // perintah keputusan dari HP dan balasannya
export * from "./device-api"; // jawaban API baca riwayat untuk HP
export * from "./e2e-wire"; // bentuk data pairing E2E (kunci publik, tantangan, jawaban, kotak surat)
export * from "./diff"; // bentuk perubahan sebuah berkas (diff, hunk)
export * from "./events"; // amplop dan jenis event
export * from "./pairing"; // bentuk data dan alamat QR untuk pairing
export * from "./policy"; // bentuk berkas aturan policy
export * from "./policy-remote"; // perintah dan balasan melihat dan mengubah aturan dari HP
export * from "./parse"; // parseEvent() dan hasilnya
export * from "./pending"; // antrean izin yang menunggu, dihitung dari riwayat event
export * from "./push"; // langganan dan isi notifikasi Web Push
export * from "./registration"; // pendaftaran laptop ke relay (oleh pemilik relay)
export * from "./relay"; // bingkai pesan antara klien dan relay
export * from "./risk"; // level risiko dan hasil policy
export * from "./rollback"; // perintah dan balasan rollback (kembali ke checkpoint)
export * from "./summary"; // ringkasan perubahan yang disusun daemon
export * from "./turn-review"; // umpan balik dan diff gabungan per giliran
