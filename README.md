# AgentMon

Pantau dan setujui aksi agent coding (saat ini Claude Code) dari HP, dengan **review sebelum mengizinkan**: Anda melihat perubahan, risikonya, lalu memutuskan.

> **Status: beta, belum dirilis publik.** Paket belum diterbitkan ke npm dan belum ada hosting produksi bersama; saat ini dipasang dari repo ini. Lihat [docs/rilis-beta.md](docs/rilis-beta.md) untuk apa yang sudah dan belum siap.

## Apa ini

Daemon kecil di laptop menerima hook dari Claude Code. Aksi yang mengubah berkas ditahan sampai Anda menjawab dari HP (PWA). Dari HP Anda bisa:

- melihat diff per bagian (hunk), menerima sebagian atau menolak dengan alasan yang dibaca agent, termasuk dengan geser kartu;
- melihat level risiko (rendah, sedang, tinggi) beserta alasannya;
- membuat aturan otomatis (policy) untuk aksi yang jelas aman, dan mencabutnya;
- meninjau satu giliran kerja setelah agent selesai: rekap, diff gabungan, umpan balik agar agent memperbaiki, atau kembali ke titik sebelum giliran (rollback);
- opsional: ringkasan giliran buatan AI (memakai kuota Anda, bawaan mati).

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

## Mulai

Panduan langkah demi langkah: [docs/panduan-pengguna.md](docs/panduan-pengguna.md). Kebutuhan: Node 22 atau lebih baru, pnpm, Claude Code, dan relay yang Anda jalankan sendiri (satu perintah: [docs/self-host.md](docs/self-host.md); layanan terkelola: [docs/deploy.md](docs/deploy.md); rincian: [docs/relay.md](docs/relay.md)).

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

## Pengembangan

```bash
pnpm install
pnpm check      # lint, typecheck, test, build, ukuran, rahasia
```

## Lisensi

AgentMon dirilis dengan [Apache License 2.0](LICENSE). Anda boleh memakai, mengubah, dan menyebarkan kode ini, termasuk untuk keperluan komersial, asalkan menyertakan berkas `LICENSE` dan `NOTICE` serta menandai berkas yang Anda ubah.

Copyright 2026 Saifudin Reza.
