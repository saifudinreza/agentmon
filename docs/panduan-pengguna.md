# Panduan pengguna (beta)

Panduan ini untuk memasang AgentMon dari repo ini ke laptop dan HP Anda. Baca dulu keterbatasan di [README](../README.md).

## Prasyarat
- Node 22 atau lebih baru, pnpm, dan Claude Code terpasang.
- Sebuah relay yang Anda jalankan sendiri ([deploy.md](deploy.md)), beserta alamat PWA-nya.
- HP dengan peramban modern (notifikasi push butuh PWA terpasang di layar utama pada iOS).

## 1. Pasang dependensi
```bash
pnpm install
```

## 2. Daftarkan laptop ke relay
Isi `AGENTMON_RELAY_URL` dan `AGENTMON_ADMIN_SECRET` (milik Anda sebagai pemilik relay), lalu:
```bash
pnpm --filter @agentmon/bridge cli register --name "Laptop saya"
```

## 3. Pasang hook ke Claude Code dan pasangkan HP
```bash
pnpm --filter @agentmon/bridge cli setup
```
Pindai QR yang muncul dengan HP (isi `AGENTMON_APP_URL` dengan alamat PWA). Mulai ulang sesi Claude Code yang sudah terbuka. Detail: [setup.md](setup.md).

## 4. Nyalakan daemon
```bash
AGENTMON_HOLD=1 pnpm --filter @agentmon/bridge daemon
```
`AGENTMON_HOLD=1` membuat aksi pengubah berkas ditahan sampai dijawab dari HP. Agar menyala otomatis saat masuk ke laptop: `cli autostart install --hold` ([autostart.md](autostart.md)).

## 5. Memakai
- **Izin masuk:** buka notifikasi atau beranda PWA. Baca risikonya, lalu setujui, tolak (dengan alasan untuk agent), atau tinjau per bagian.
- **Aturan otomatis:** lihat dan tambah dari HP, atau ubah `~/.agentmon/policy.json` ([policy.md](policy.md)). Tidak ada aturan = semua izin naik ke HP.
- **Setelah agent selesai:** buka rekap giliran untuk diff gabungan, kirim umpan balik (jendela 30 detik), atau kembali ke sebelum giliran.
- **Jeda:** `cli pause` melepas semua yang menunggu ke terminal; `cli resume` melanjutkan.
- **Ringkasan AI (opsional, memakai kuota):** `cli ai-summary on --yes` ([ai-summary.md](ai-summary.md)).

## 6. Update ke versi terbaru
Relay dan PWA dibangun dari fork Anda, sedangkan kode di laptop dari repo yang Anda clone. Ketiganya harus versi yang sama (misalnya `pair` versi baru menolak HP tanpa enkripsi), jadi update dengan urutan ini:

1. **Fork:** di GitHub buka fork Anda, klik **Sync fork > Update branch**. Render dan Cloudflare Pages men-deploy ulang sendiri; tunggu relay **Live** dan deployment Pages **Success**.
2. **Laptop:** `git pull` lalu `pnpm install` di folder proyek.
3. **Daemon:** `cli restart` (daemon lama dihentikan; autostart menyalakannya lagi dengan kode baru), lalu `cli setup --no-pair` (aman diulang) dan buka ulang Claude Code. Tanpa autostart, `restart` memberi tahu cara menyalakannya.
4. **HP:** tutup lalu buka lagi PWA dari ikon di layar utama.

## Bila ada masalah
- Daemon mati atau HP tidak terjangkau: Claude Code bertanya di terminal seperti biasa; AgentMon tidak pernah memblokir.
- `cli status` menunjukkan keadaan daemon dan relay.
- `register` menolak alamat yang masih berisi tulisan contoh tutorial (`ALAMAT-RELAY-ANDA`), dan membedakan alamat yang salah (bukan relay AgentMon: `/health` tidak menjawab 200) dari `ADMIN_SECRET` yang belum aktif di relay.
- Sudah pernah memasang dari folder lain: jalankan `cli uninstall --purge-data` di folder lama dulu, supaya dua daemon tidak berebut port yang sama.
- Hapus semuanya: `cli uninstall` ([uninstall.md](uninstall.md)).
