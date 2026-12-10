# AgentMon

Pantau dan setujui aksi agent coding (saat ini Claude Code) dari HP, dengan **review sebelum mengizinkan**: Anda melihat perubahan, risikonya, lalu memutuskan.

## 👉 Tutorial unduh dan pasang: [agentmon-site.pages.dev](https://agentmon-site.pages.dev/)

Baru pertama kali? Mulai dari situs itu. Isinya panduan bergambar untuk orang awam, lengkap dengan kotak "Berhasil kalau…" di tiap langkah:
[cara pasang](https://agentmon-site.pages.dev/#pasang) · [pairing HP](https://agentmon-site.pages.dev/#pairing) · [pemakaian sehari-hari](https://agentmon-site.pages.dev/#pakai) · [unduh](https://agentmon-site.pages.dev/#unduh)

> **Status: beta, belum dirilis publik.** Paket belum diterbitkan ke npm dan belum ada hosting produksi bersama; saat ini dipasang dari repo ini. Lihat [docs/rilis-beta.md](docs/rilis-beta.md) untuk apa yang sudah dan belum siap.

## Apa ini

Daemon kecil di laptop menerima hook dari Claude Code. Aksi yang mengubah berkas ditahan sampai Anda menjawab dari HP (PWA). Di mode Claude Code yang jarang bertanya (`acceptEdits`, `auto`, `plan`, `dontAsk`), perintah shell yang bukan hanya-baca juga ditahan ([docs/daemon.md](docs/daemon.md)). Dari HP Anda bisa:

- melihat diff per bagian (hunk), menerima sebagian atau menolak dengan alasan yang dibaca agent, termasuk dengan geser kartu;
- melihat level risiko (rendah, sedang, tinggi) beserta alasannya;
- membuat aturan otomatis (policy) untuk aksi yang jelas aman, dan mencabutnya;
- meninjau satu giliran kerja setelah agent selesai: rekap, diff gabungan, umpan balik agar agent memperbaiki, atau kembali ke titik sebelum giliran (rollback);
- opsional: ringkasan giliran buatan AI (memakai kuota Anda, bawaan mati) ([docs/ai-summary.md](docs/ai-summary.md));
- opsional: pendapat kedua dari agent `claude` terpisah atas sebuah perubahan (memakai kuota Anda, bawaan mati, belum diuji dengan `claude` sungguhan) ([docs/second-opinion.md](docs/second-opinion.md));
- opsional: menjawab izin lewat Telegram (percobaan, bawaan mati, di luar enkripsi ujung ke ujung, belum diuji dengan bot sungguhan) ([docs/telegram.md](docs/telegram.md)).

Isi pesan dikompres agar hemat data, dan keputusan yang dibuat saat HP offline dikirim begitu tersambung lagi, selama aplikasi tidak ditutup dan izinnya masih menunggu ([docs/hemat-data.md](docs/hemat-data.md)).

Relay hanya meneruskan pesan **terenkripsi ujung ke ujung** antara laptop dan HP yang sudah dipasangkan; relay hanya melihat metadata ([docs/security-e2e.md](docs/security-e2e.md)).

## Posisi: review-first

AgentMon adalah alat **review**, bukan alat kendali jarak jauh umum. Ia tidak mengirim prompt bebas dari HP ke agent (kecuali umpan balik atas satu giliran), dan **tidak menggantikan** pemeriksaan Anda sendiri.

## Keterbatasan yang perlu diketahui

- **Penilai risiko adalah bantuan, bukan jaminan.** Berbasis aturan, tanpa AI; sudah pernah ditemukan banyak cara menyamarkan perintah berbahaya dan masih ada yang belum ditemukan. "Rendah" bukan berarti pasti aman ([docs/risk-levels.md](docs/risk-levels.md)).
- **Rollback terbatas.** Berbasis checkpoint git: hanya untuk folder repo git, tidak mencakup berkas yang diabaikan git atau perubahan di luar repo (database, jaringan, paket terpasang), dan ditolak saat agent masih berjalan.
- **Token hook dapat dibaca agent yang diawasi** (berada di pengaturan Claude Code). Jangan mengandalkan AgentMon untuk mengawasi agent yang tidak Anda percaya ([docs/setup.md](docs/setup.md)).
- Hook hanya melihat satu aksi dalam satu waktu; gambaran utuh baru ada setelah giliran selesai (review per giliran).
- Mode `bypassPermissions` Claude Code hanya dipantau, tidak ditahan.
- Belum diuji di HP dan sistem operasi yang beragam ([docs/device-test-matrix.md](docs/device-test-matrix.md)). Codex CLI belum didukung.
- Extension VS Code ([docs/extension.md](docs/extension.md)) belum diterbitkan dan belum dijalankan di editor sungguhan.

## Cara pakai dari awal sampai akhir

Contoh perintah di bawah untuk **PowerShell di Windows**. Di macOS/Linux, ganti `$env:NAMA="nilai"; perintah` dengan `NAMA=nilai perintah`. Ganti alamat contoh (`https://agentmon-relay.onrender.com`, `https://agentmon.pages.dev`) dengan alamat relay dan PWA milik Anda.

Gambaran singkatnya: **laptop** menjalankan daemon yang menerima hook dari Claude Code, **relay** di internet meneruskan pesan terenkripsi, dan **HP** membuka aplikasi web (PWA) untuk menyetujui atau menolak.

### Yang perlu disiapkan
- Laptop: [Node.js](https://nodejs.org) 22 atau lebih baru, Git, dan Claude Code (perintah `claude` bisa dijalankan di terminal).
- pnpm, cukup sekali: `npm install -g pnpm@12.16.1`
- Relay dan PWA yang sudah di-deploy. Belum punya? Ikuti [docs/deploy.md](docs/deploy.md) (Render + Neon + Cloudflare Pages) atau [docs/self-host.md](docs/self-host.md).
- HP: Android dengan Chrome, atau iPhone dengan **Safari** (iOS 16.4 ke atas; di iPhone aplikasi harus dipasang ke layar utama agar notifikasi bisa jalan).

### Langkah 1. Ambil kode dan pasang dependensi
```powershell
git clone https://github.com/saifudinreza/agentmon.git
cd agentmon
pnpm install
```

### Langkah 2. Daftarkan laptop ke relay (sekali per laptop)
1. Buat **rahasia admin** acak:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   Jangan tempel hasilnya di chat atau repo.
2. Di dashboard relay (Render: *Environment > Add*), tambahkan variabel `ADMIN_SECRET` berisi rahasia itu. Relay akan restart sendiri.
3. Daftarkan laptop:
   ```powershell
   $env:AGENTMON_RELAY_URL="https://agentmon-relay.onrender.com"
   $env:AGENTMON_ADMIN_SECRET="<rahasia dari langkah 1>"
   pnpm --filter @agentmon/bridge cli register --name "Laptop saya"
   Remove-Item Env:AGENTMON_ADMIN_SECRET
   ```
   Relay gratis yang sedang tidur butuh sekitar 40 sampai 50 detik untuk bangun; perintahnya akan menunggu. Alamat relay dan token disimpan di `~/.agentmon/relay.json`, jadi tidak perlu diisi lagi.

### Langkah 3. Sambungkan Claude Code ke AgentMon
```powershell
pnpm --filter @agentmon/bridge cli setup --no-pair
```
Ini menambahkan hook ke pengaturan Claude Code (`~/.claude/settings.json`); pengaturan lama Anda tetap ada dan dicadangkan. Ingin melihat dulu tanpa mengubah apa pun? Tambahkan `--dry-run`. **Tutup lalu buka lagi** sesi Claude Code yang sedang terbuka (termasuk di VS Code), karena sesi lama tidak memuat hook baru.

### Langkah 4. Nyalakan daemon
Pilihan yang disarankan, menyala otomatis setiap kali Anda masuk ke laptop:
```powershell
pnpm --filter @agentmon/bridge cli autostart install --hold
```
Atau jalankan manual di satu jendela terminal (biarkan terbuka):
```powershell
$env:AGENTMON_HOLD="1"; pnpm --filter @agentmon/bridge daemon
```
`--hold` / `AGENTMON_HOLD=1` artinya aksi agent **ditahan sampai dijawab dari HP**. Tanpa itu, AgentMon hanya memantau. Cek keadaannya kapan saja:
```powershell
pnpm --filter @agentmon/bridge cli status
```

### Langkah 5. Pasangkan HP
1. Tampilkan QR di laptop:
   ```powershell
   $env:AGENTMON_APP_URL="https://agentmon.pages.dev"; pnpm --filter @agentmon/bridge cli pair
   ```
2. Pindai QR dengan **kamera HP**, lalu buka tautannya.
   - **Android:** tautan terbuka di Chrome dan HP langsung terpasang dengan laptop. Lanjut ke langkah 6.
   - **iPhone:** tautan terbuka di Safari. Aplikasi akan meminta Anda **memasangnya ke layar utama dulu** (langkah 6) dan menyediakan tombol **Salin tautan pairing**. Ketuk tombol itu sebelum lanjut, karena aplikasi di layar utama iPhone tidak berbagi data dengan Safari.
3. QR berlaku sebentar. Kalau kedaluwarsa, jalankan lagi perintah `pair`.

### Langkah 6. Pasang aplikasi ke layar utama (Add to Home Screen)
**Android (Chrome):**
1. Buka alamat PWA Anda di Chrome.
2. Ketuk menu **⋮** di kanan atas, pilih **Instal aplikasi** (atau **Tambahkan ke layar utama**).
3. Ketuk **Instal**. Ikon AgentMon muncul di layar utama dan daftar aplikasi.

**iPhone (Safari):**
1. Buka alamat PWA Anda di **Safari** (bukan Chrome atau browser di dalam aplikasi lain).
2. Ketuk tombol **Bagikan** (kotak dengan panah ke atas) di bilah bawah.
3. Gulir, pilih **Tambahkan ke Layar Utama**, lalu ketuk **Tambah**.
4. Buka AgentMon **dari ikon di layar utama**, lalu tempel tautan yang tadi disalin di kolom **Tempel tautan pairing**.

Mulai sekarang, selalu buka AgentMon dari ikon di layar utama.

### Langkah 7. Nyalakan notifikasi
Di aplikasi (dibuka dari ikon layar utama), cari kartu **Notifikasi**, ketuk **Aktifkan notifikasi**, lalu izinkan saat HP bertanya. Pakai tombol uji di kartu yang sama untuk memastikan notifikasi sampai. Notifikasi butuh relay yang sudah diisi kunci VAPID ([docs/deploy.md](docs/deploy.md)).

### Langkah 8. Pakai sehari-hari
1. Kerjakan sesuatu dengan Claude Code seperti biasa.
2. Saat agent mau mengubah berkas, HP berbunyi. Buka kartunya: lihat perubahan (diff) dan level risikonya, lalu:
   - **Setujui**: agent lanjut;
   - **Tolak**: tulis alasannya, agent membaca dan menyesuaikan diri;
   - **Tinjau per bagian**: terima sebagian perubahan saja.
3. Setelah agent selesai satu giliran, HP menerima **rekap**: daftar berkas yang berubah, diff gabungan, kolom umpan balik agar agent memperbaiki, dan tombol untuk kembali ke keadaan sebelum giliran (rollback).
4. Terlalu sering ditanya untuk hal yang jelas aman (mis. `npm test`)? Buat **aturan otomatis** dari HP (tautan "Aturan otomatis" di kartu laptop) atau lewat `~/.agentmon/policy.json` ([docs/policy.md](docs/policy.md)).
5. Sedang di depan laptop dan ingin menjawab di terminal saja:
   ```powershell
   pnpm --filter @agentmon/bridge cli pause    # berhenti menahan; yang sedang menunggu dilepas ke terminal
   pnpm --filter @agentmon/bridge cli resume   # mulai menahan lagi
   ```

### Memperbarui aplikasi di HP
Aplikasi memperbarui dirinya sendiri saat dibuka setelah versi baru di-deploy (kadang perlu ditutup lalu dibuka sekali lagi). **Ikon di layar utama** tidak selalu ikut berubah: bila masih ikon lama, hapus AgentMon dari layar utama lalu pasang lagi (langkah 6). Di iPhone, ini juga menghapus data aplikasi, jadi pasangkan ulang HP (langkah 5).

### Bila ada masalah
- **HP tidak menerima apa-apa:** cek `cli status` (daemon jalan? relay tersambung? ada HP terpasang?), pastikan daemon dijalankan dengan `--hold`, dan sesi Claude Code sudah dibuka ulang setelah `setup`.
- **Daemon mati atau HP tidak terjangkau:** Claude Code bertanya di terminal seperti biasa. AgentMon tidak pernah membuat agent macet.
- **Lihat perangkat terpasang / cabut HP yang hilang:** `cli devices`, `cli revoke <nomor>`.
- **Copot semuanya** (hook, autostart, data): `pnpm --filter @agentmon/bridge cli uninstall` ([docs/uninstall.md](docs/uninstall.md)).

Rincian tiap langkah: [docs/panduan-pengguna.md](docs/panduan-pengguna.md), [docs/setup.md](docs/setup.md), [docs/autostart.md](docs/autostart.md), [docs/web.md](docs/web.md).

## Dokumentasi

| Topik | Berkas |
|---|---|
| Pemasangan hook | [docs/setup.md](docs/setup.md) |
| Daemon dan perintah | [docs/daemon.md](docs/daemon.md), [docs/autostart.md](docs/autostart.md), [docs/uninstall.md](docs/uninstall.md) |
| Aturan otomatis | [docs/policy.md](docs/policy.md) |
| Level risiko | [docs/risk-levels.md](docs/risk-levels.md) |
| Keamanan dan enkripsi | [SECURITY.md](SECURITY.md), [docs/security-e2e.md](docs/security-e2e.md), [docs/crypto.md](docs/crypto.md) |
| Ringkasan AI (opt-in) | [docs/ai-summary.md](docs/ai-summary.md) |
| HP (PWA) | [docs/web.md](docs/web.md) |
| Hook Claude Code | [docs/hooks-claude-code.md](docs/hooks-claude-code.md) |
| Relay (sendiri atau layanan terkelola) | [docs/self-host.md](docs/self-host.md), [docs/deploy.md](docs/deploy.md), [docs/relay.md](docs/relay.md) |
| Telegram (percobaan) | [docs/telegram.md](docs/telegram.md) |
| Pendapat kedua (opt-in) | [docs/second-opinion.md](docs/second-opinion.md) |
| Hemat data dan antrean offline | [docs/hemat-data.md](docs/hemat-data.md) |
| Extension editor | [docs/extension.md](docs/extension.md) |
| Situs perkenalan | [agentmon-site.pages.dev](https://agentmon-site.pages.dev/), kodenya di [site/](site/README.md) |

## Pengembangan

```bash
pnpm install
pnpm check      # lint, typecheck, test, build, ukuran, rahasia
```

## Lisensi

AgentMon dirilis dengan [Apache License 2.0](LICENSE). Anda boleh memakai, mengubah, dan menyebarkan kode ini, termasuk untuk keperluan komersial, asalkan menyertakan berkas `LICENSE` dan `NOTICE` serta menandai berkas yang Anda ubah.

Copyright 2026 Saifudin Reza.
