# Kebijakan keamanan

## Melaporkan celah

Laporkan celah keamanan **secara privat**, bukan lewat issue publik: gunakan fitur "Report a vulnerability" (Security advisories) di repositori GitHub ini. Sertakan langkah mengulang dan dampaknya. Ini proyek beta; belum ada jaminan waktu respons.

## Model ancaman (ringkas)

Yang dijaga:
- **Relay tidak dipercaya.** Event, keputusan, dan perintah dari HP dienkripsi dan ditandatangani ujung ke ujung; relay hanya melihat metadata ([docs/security-e2e.md](docs/security-e2e.md)). Perintah yang mengubah aturan otomatis hanya diterima bila bertanda tangan.
- **Gagal berarti tidak meloloskan.** Waktu habis, dijeda, atau galat tidak pernah dijawab izin oleh AgentMon (batasnya di bawah).
- **Isi diff dan keluaran AI tidak dipercaya.** Ringkasan AI tidak pernah memengaruhi level risiko atau policy ([docs/ai-summary.md](docs/ai-summary.md)).
- **Rahasia tidak masuk log.** Isi perintah, komentar, dan token tidak dicatat.

## Batas yang diketahui (bukan celah baru)

- Agent berjalan sebagai pengguna yang sama sehingga bisa membaca token daemon. API lokal karena itu hanya bisa menolak, menjeda, dan menghentikan, tidak bisa menyetujui (kecuali `AGENTMON_LOCAL_APPROVE=1`). Ini bukan batas antar-proses: agent yang boleh menjalankan perintah apa saja masih bisa menjalankan ulang daemon dengan opsi itu, memasangkan perangkat baru, mengubah aturan, atau mencopot hook ([docs/daemon.md](docs/daemon.md)).
- Daemon yang dimatikan paksa atau crash saat menahan memutus koneksi hook, sehingga Claude Code memakai alur izinnya sendiri: di mode `acceptEdits` atau dengan aturan `permissions.allow` yang cocok, aksi itu jalan tanpa persetujuan.
- Permintaan yang ditahan lalu waktunya habis atau dilepas (`pause`, `/stop`, `SessionEnd`) dijawab `ask`, jadi manusia ditanya di terminal. Aksi BERIKUTNYA saat dijeda tidak ditahan sama sekali.
- Di mode selain `default`, perintah shell yang bukan hanya-baca ditahan, tetapi ini mengurangi risiko, bukan menutupnya: perintah yang Anda izinkan (mis. `npm test`) menjalankan skrip apa pun di proyek; `git status` dan `git diff` menjalankan program yang disebut konfigurasi repo (`core.fsmonitor`, filter, driver diff) bila sudah ada di sana; perintah hanya-baca tetap bisa membaca berkas rahasia; alat MCP dan `Monitor` dengan sumber WebSocket (alamatnya bisa membawa data keluar) tidak ditahan di `PreToolUse`; dan saat dijeda atau penahanan mati tidak ada yang ditahan.
- Saat HP tidak terjangkau, perubahan berkas lewat alat edit tidak ditahan, jadi di mode `acceptEdits` ia jalan. Perintah shell ditanyakan di terminal.
- Penilai risiko berbasis aturan dapat dikelabui oleh perintah yang disamarkan dengan cara yang belum dikenal ([docs/risk-levels.md](docs/risk-levels.md)).
- Rollback tidak mencakup berkas yang diabaikan git atau efek di luar repo.
- Belum ada audit keamanan independen.

## Versi yang didukung

Hanya cabang `main` (beta).
