# Situs AgentMon

Halaman perkenalan AgentMon: penjelasan, fitur, alasan memakai, cara pasang, pairing laptop ke HP, cara pakai, dan tombol unduh. Di bawah hero ada strip fakta produk, demo interaktif (simulasi di browser, tanpa jaringan), dan video 1 menit (`assets/agentmon-video.mp4`, hasil kompres 720p dari `my-video/agentmon-anime/agentmon.mp4`). Ada juga statistik langsung (pengunjung online, hari ini, total, yang sudah mengunduh/memasang, bintang GitHub).

Setiap angka statistik baru tampil setelah melewati ambang `data-min` di `index.html` (online 5, hari ini 50, total 1.000, mengunduh 100, bintang 50). Kalau belum ada yang lewat, seluruh bagian statistik disembunyikan, karena angka kecil malah membuat situs tampak sepi. Ubah `data-min` untuk menyetel ambangnya. Pencatatan tetap berjalan di belakang layar.

Situs ini terpisah dari aplikasi HP (`packages/web`) dan relay. Di-hosting **gratis** di Cloudflare Pages; statistik memakai Pages Functions + D1 (keduanya masuk paket gratis).

```
site/
  public/            berkas statis (HTML, CSS, JS, gambar) yang disajikan apa adanya
  functions/api/     /api/stats: mencatat dan membaca statistik pengunjung
  schema.sql         tabel D1
  wrangler.toml      konfigurasi Pages + binding D1 "DB"
```

## Cara kerja statistik

- Browser membuat UUID acak di `localStorage` (tanpa cookie, IP tidak disimpan).
- Selama tab terlihat, browser mengirim detak ke `/api/stats` setiap 15 detik. **Online** = detak dalam 45 detik terakhir; saat tab ditutup, `sendBeacon` langsung mengurangi angkanya.
- **Sudah mengunduh / memasang** = jumlah pengunjung unik yang menekan *Unduh ZIP* atau menyalin perintah `git clone`. Ini perkiraan minat, bukan jumlah instalasi yang terbukti.
- Bintang GitHub diambil langsung dari API publik GitHub.
- Corong minat, hanya untuk pemilik (tidak ditampilkan di situs), dibaca lewat `GET /api/stats`. Semuanya jumlah pengunjung unik:
  - `demoStarted`: menjawab izin pertama di demo. Demo mulai sendiri saat terlihat, jadi yang hanya menggulir lewat tidak terhitung.
  - `demoDone`: menyelesaikan ketiga izin di demo.
  - `videoPlays`: memutar video.
  - `githubClicks`: membuka repo GitHub.

  Contoh: `curl -s https://agentmon-site.pages.dev/api/stats`.
- Angka bisa digelembungkan orang iseng (tidak ada login); cukup untuk etalase, jangan dipakai sebagai data bisnis.

## Mencoba di laptop

```bash
cd site
npx wrangler pages dev public --d1 DB=agentmon-site
```
Buka http://localhost:8788. Tabel dibuat otomatis oleh fungsi saat permintaan pertama.

## Deploy pertama kali (gratis)

1. Masuk ke Cloudflare: `npx wrangler login`
2. Buat database dan salin `database_id` yang dicetak ke `wrangler.toml`:
   ```bash
   npx wrangler d1 create agentmon-site
   ```
3. (Opsional, fungsi juga membuatnya sendiri) Buat tabelnya di database online:
   ```bash
   npx wrangler d1 execute agentmon-site --remote --file schema.sql
   ```
4. Terbitkan:
   ```bash
   npx wrangler pages deploy
   ```
   Pertama kali, Wrangler menanyakan nama proyek; pakai `agentmon-site`. Situs tersedia di `https://agentmon-site.pages.dev`.

Memperbarui situs: ulangi langkah 4.

## Domain sendiri (opsional)

Alamat `*.pages.dev` sudah gratis selamanya. Domain seperti `agentmon.io` harus dibeli (sekitar puluhan dolar per tahun untuk `.io`); setelah dibeli, tambahkan di dashboard Cloudflare: *Workers & Pages > agentmon-site > Custom domains*.
