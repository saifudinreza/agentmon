# Menjalankan relay sendiri (#055, FR-102)

Satu perintah menyalakan relay, PostgreSQL, aplikasi HP (PWA), dan HTTPS di server Anda sendiri.

## Yang dibutuhkan

- Server Linux dengan IP publik, [Docker Engine](https://docs.docker.com/engine/install/) dan Compose v2, dan `git`. Node tidak perlu.
- Nama domain (atau subdomain) dengan record `A`/`AAAA` menuju server itu.
- Port **80** dan **443** terbuka dan belum dipakai program lain.
- Sekitar 2 GB memori saat membangun (perkiraan, belum diukur).

## Menjalankan

```sh
git clone https://github.com/saifudinreza/agentmon.git
cd agentmon
./deploy/selfhost/up.sh relay.contoh.com
```

Skrip membuat `deploy/selfhost/.env` (kata sandi database, rahasia admin, kunci Web Push), membangun gambar, lalu menyalakan semuanya. Menjalankan ulang aman: rahasia tidak diganti.

- Aplikasi HP: `https://relay.contoh.com`
- Alamat relay: `https://relay.contoh.com/relay`

## HTTPS

Wajib: notifikasi dan service worker hanya bekerja lewat HTTPS, dan laptop menolak relay tanpa enkripsi. Caddy meminta sertifikat Let's Encrypt sendiri saat pertama menyala dan memperbaruinya otomatis. Bila gagal, periksa DNS dan port 80/443, lalu lihat `docker compose -f deploy/selfhost/docker-compose.yml logs web`.

Sudah punya reverse proxy sendiri di port 443? Susunan ini tidak cocok apa adanya: Anda perlu mengubah `Caddyfile` dan `ports`, dan memastikan proxy Anda menimpa (bukan meneruskan) `X-Forwarded-For`, karena relay memercayainya.

## Menyambungkan laptop dan HP

Ambil `ADMIN_SECRET` dari `deploy/selfhost/.env` di server, isi sebagai variabel lingkungan di laptop (jangan sebagai argumen), lalu:

```sh
# bash
AGENTMON_ADMIN_SECRET=<rahasia> pnpm --filter @agentmon/bridge cli setup --relay https://relay.contoh.com/relay
```

```powershell
$env:AGENTMON_ADMIN_SECRET="<rahasia>"
pnpm --filter @agentmon/bridge cli setup --relay https://relay.contoh.com/relay
Remove-Item Env:AGENTMON_ADMIN_SECRET
```

`setup` memasang hook, mendaftarkan laptop, lalu menampilkan QR. Pindai dengan HP, buka, dan aktifkan notifikasi. Bila `AGENTMON_APP_URL`, `AGENTMON_RELAY_URL`, atau `AGENTMON_RELAY_TOKEN` masih tersisa di profil shell dari relay lama, hapus dulu.

## Merawat

| Keperluan | Perintah (dari akar repo) |
| --- | --- |
| Memperbarui | `git pull && ./deploy/selfhost/up.sh` |
| Melihat log | `docker compose -f deploy/selfhost/docker-compose.yml logs -f` |
| Berhenti | `docker compose -f deploy/selfhost/docker-compose.yml down` (data tetap ada) |
| Cadangan database | `docker compose -f deploy/selfhost/docker-compose.yml exec -T db pg_dump -U agentmon agentmon > cadangan.sql` |

Simpan juga salinan `.env` di tempat aman. Kunci Web Push yang hilang berarti semua HP harus mengaktifkan notifikasi lagi.

## Yang sudah dan belum diuji

CI menjalankan `up.sh localhost` di mesin Linux bersih lalu menguji lewat HTTPS (sertifikat lokal): PWA tampil, laptop terdaftar, pairing, kunci push tersedia, WebSocket tersambung.

Belum diuji: sertifikat Let's Encrypt dengan domain sungguhan, dan notifikasi yang benar-benar sampai ke HP lewat relay sendiri.
