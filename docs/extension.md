# Extension editor (issue 051)

Paket `packages/extension` (`agentmon-vscode`): instalasi tanpa terminal untuk VS Code dan turunannya (Cursor, Windsurf, Antigravity).

## Perintah

- **AgentMon: Setup**: memeriksa Node.js (butuh 22 ke atas; bila belum ada, muncul pesan dan tombol ke nodejs.org), lalu menjalankan `setup --no-pair` dari CLI yang sama (logika setup tidak ditulis ulang).
- **AgentMon: Pair device**: menjalankan `pair`, mengambil alamat pairing dari keluarannya, dan menampilkan QR di panel samping. Menutup panel membatalkan pairing. Alamat pairing (memuat rahasia sekali pakai) tidak ditulis ke panel keluaran.
- **AgentMon: Tampilkan status** dan **status bar**: daemon hidup atau mati, dijeda, jumlah izin menunggu, dan keadaan relay/HP. Dibaca dari `GET /status` di 127.0.0.1 dengan token lokal.

## Pengaturan

`agentmon.cliCommand` (cakupan mesin, tidak bisa ditimpa folder proyek): perintah CLI. Karena dijalankan lewat shell, hanya karakter aman yang diizinkan. Paket npm belum terbit (lihat [rilis-beta.md](rilis-beta.md)), jadi bawaan `npx -y @agentmon/bridge` belum bisa jalan; arahkan ke checkout lokal.

## Startup

Aktivasi hanya mendaftarkan perintah dan item status bar; pemeriksaan status pertama ditunda 3 detik.

## Belum terbukti

Semua logika inti dites (`src/core/core.test.ts`), tetapi **belum dijalankan di editor sungguhan**: tombol, panel QR, dan status bar belum dilihat langsung; "setup sampai pairing tanpa terminal" dan "startup tidak lebih lambat" belum diukur; daemon tidak dinyalakan oleh extension (pakai autostart). Pengemasan (`vsce`) dan publikasi masuk issue 052.
- Port daemon selain bawaan hanya dikenali bila AGENTMON_PORT ada di lingkungan editor.
