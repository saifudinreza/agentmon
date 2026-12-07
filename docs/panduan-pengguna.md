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

## Bila ada masalah
- Daemon mati atau HP tidak terjangkau: Claude Code bertanya di terminal seperti biasa; AgentMon tidak pernah memblokir.
- `cli status` menunjukkan keadaan daemon dan relay.
- Hapus semuanya: `cli uninstall` ([uninstall.md](uninstall.md)).
