# Rilis beta publik: status (issue 047)

Rilis publik belum dilakukan. Daftar di bawah memisahkan yang sudah ada dari yang masih harus dikerjakan manusia.

## Sudah
- README, panduan pengguna, kebijakan keamanan, dan penjelasan keterbatasan (posisi review-first, rollback, penilai risiko): [README](../README.md), [panduan-pengguna.md](panduan-pengguna.md), [SECURITY.md](../SECURITY.md).
- Tiga pilar berfungsi dan diuji secara otomatis di tiga sistem operasi (CI): review per hunk, risiko, policy, rollback, review per giliran.

## Belum (tidak bisa dikerjakan otomatis)
- [ ] Menutup pertanyaan terbuka PRD §18 (identitas, model produk, batas lingkup HP, level risiko bawaan, retensi, nama final dan pengecekan nama di npm).
- [ ] Memilih hosting produksi berdasarkan data staging (#021) dan men-deploy.
- [ ] Menerbitkan paket ke npm (semua paket masih `private`, versi `0.0.0`; nama `agentmon` belum dicek).
- [ ] Smoke test dari mesin bersih di macOS, Windows, dan Linux, termasuk HP nyata ([device-test-matrix.md](device-test-matrix.md)).
- [ ] Pemakaian harian 2 minggu dan pengukuran metrik PRD §17: tanpa insiden agent macet dan tanpa aksi berbahaya yang lolos otomatis.
- [ ] Mengukur "tiga pilar selesai dan sudah diukur" (uji pengguna swipe, uji Claude Code sungguhan untuk umpan balik per giliran).
