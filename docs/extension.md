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

## Publikasi (issue 052)

Alur CI: `.github/workflows/publish-extension.yml` (tag `extension-v<versi>` atau manual). Selalu membuat paket `.vsix` (diuji lokal dengan `@vscode/vsce`, isi `package.json`, `dist/extension.cjs`, `LICENSE` dan `NOTICE`, sekitar 38 KB) dan mengunggahnya sebagai artefak; langkah publikasi hanya jalan bila rahasia `VSCE_PAT` / `OVSX_PAT` ada. **Alur ini belum pernah menerbitkan apa pun.**

Yang harus dilakukan pemilik repo (tidak bisa diwakilkan):

1. VS Code Marketplace: buat publisher di https://marketplace.visualstudio.com/manage (akun Microsoft/Azure DevOps), buat Personal Access Token berlingkup Marketplace (Manage), simpan sebagai rahasia repo `VSCE_PAT`. Nama `publisher` di `packages/extension/package.json` harus sama dengan nama publisher itu (sekarang placeholder `agentmon`).
2. Open VSX: buat akun di https://open-vsx.org, masuk dengan GitHub, setujui Publisher Agreement, buat token, simpan sebagai `OVSX_PAT`, lalu buat namespace (`npx ovsx create-namespace <nama> -p <token>`).
3. Isi kolom `repository` dan tambahkan ikon. Lisensi sudah beres: Apache-2.0, dan `LICENSE` serta `NOTICE` dari akar repo disalin ke paket saat .vsix dibuat.
4. Terbitkan paket npm bridge (issue 047), karena extension memanggil CLI-nya.

## Hasil uji per editor

Belum ada. Tidak satu pun dari VS Code, Antigravity, Cursor, dan Windsurf sudah dipakai untuk menguji extension ini. Isi tabel ini setelah diuji:

| Editor | Versi | Setup | Pair (QR) | Status bar | Keterbatasan |
|---|---|---|---|---|---|
| VS Code | | | | | |
| Antigravity | | | | | |
| Cursor | | | | | |
| Windsurf | | | | | |
