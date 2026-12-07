# Approval lewat Telegram (percobaan, #053 / FR-100)

Menjawab permintaan izin langsung dari obrolan Telegram, tanpa membuka PWA. **Bawaan mati.** Baru diuji dengan Telegram tiruan di test, belum dengan bot sungguhan.

## Keputusan desain keamanan

**Di mana bot berjalan.** Di daemon laptop, memakai long polling ke Telegram. Relay AgentMon tidak ikut: tidak memegang token bot, tidak melihat keputusan, dan tidak berubah sama sekali. Tidak ada port yang dibuka ke internet.

**Hubungan dengan enkripsi ujung-ke-ujung.** Telegram berada **di luar** E2E. Obrolan dengan bot tidak terenkripsi ujung-ke-ujung, dan keputusan dari Telegram tidak ditandatangani kunci perangkat seperti keputusan dari PWA. Ini jalur yang sengaja lebih lemah, karena itu hanya menyala bila dipilih sendiri dan dibatasi:

| Hal | Aturan |
| --- | --- |
| Isi pesan | Nama alat, level risiko, jumlah baris berubah, batas waktu. **Tidak pernah** kode, perintah, nama atau jalur berkas, alasan risiko, atau nama proyek. |
| Risiko rendah dan sedang | Tombol Setujui dan Tolak. |
| Risiko tinggi, tanpa penilaian, isi terpotong, atau perintah keluar sandbox | Tanpa tombol; diarahkan ke PWA. |
| Identitas pengirim | Nomor akun **dan** nomor obrolan pribadi harus sama dengan yang tercatat saat pemasangan. Grup ditolak. |
| Tombol | Berisi nomor acak sekali pakai yang terikat pada satu pesan. Setelah daemon dimulai ulang, tombol lama tidak berlaku. |
| Keputusan ganda | Masuk ke antrean izin yang sama dengan PWA dan CLI; yang pertama berlaku, yang terlambat ditolak. |
| Terima sebagian, komentar, umpan balik giliran | Tidak tersedia dari Telegram. |

**Yang harus Anda terima bila menyalakannya:**

- Anda menyetujui **tanpa melihat isinya**. Bila ragu, buka PWA.
- "Sedang" mencakup apa saja yang tidak dikenali penilai, misalnya `node skrip.js`, `gh pr merge`, `vercel deploy --prod`, atau alat MCP yang mengirim email. Semuanya bisa disetujui dari Telegram tanpa terlihat isinya.
- Level risiko adalah bantuan, bukan jaminan (lihat [risk-levels.md](risk-levels.md)).
- Siapa pun yang menguasai akun Telegram Anda bisa menyetujui permintaan risiko rendah dan sedang. Aktifkan verifikasi dua langkah.
- Pemegang token bot bisa mengirim pesan palsu atas nama bot dan mengganggu penerimaan tombol, tetapi tidak bisa memalsukan nomor pengirim.
- Token disimpan di `~/.agentmon/telegram.json`. Program yang berjalan sebagai pengguna yang sama (termasuk agent) bisa membacanya, sama seperti berkas token daemon.

## Memasang

1. Di Telegram, buat bot **khusus** lewat `@BotFather` (`/newbot`) dan salin tokennya.
2. Isi token lewat lingkungan, jangan sebagai argumen perintah.

   PowerShell: `$env:AGENTMON_TELEGRAM_TOKEN = "<token>"`
   bash: `read -rs AGENTMON_TELEGRAM_TOKEN && export AGENTMON_TELEGRAM_TOKEN`
3. `pnpm --filter @agentmon/bridge cli telegram setup --yes`
4. Buka tautan yang dicetak lalu ketuk **Start**.
5. Jalankan daemon dengan penahanan menyala (`AGENTMON_HOLD=1`).

Periksa dengan `cli telegram status`, matikan dengan `cli telegram off` (token ikut dihapus dari laptop; cabut juga di `@BotFather` bila tidak dipakai lagi).

## Perilaku

- Selama Telegram terjangkau, aksi ditahan walau PWA sedang tidak online. Permintaan berisiko tinggi tetap menunggu PWA sampai batas waktu, lalu kembali ke terminal. `cli pause` melepasnya seketika.
- Bila Telegram tidak terjangkau, perilakunya sama seperti tanpa fitur ini. Bila sebuah pesan gagal terkirim (misalnya bot diblokir), Telegram tidak dipakai selama 5 menit; aksi yang sudah telanjur ditahan tetap menunggu sampai dijawab, `pause`, atau batas waktu.
- Bot yang memakai webhook, atau dipakai program lain, tidak bisa dipakai.

## Discord dan WhatsApp

Belum dibuat. Aturan di atas berlaku juga bila nanti ditambahkan. WhatsApp butuh akun bisnis dan webhook publik, jadi tidak cocok dengan model "bot berjalan di laptop".
