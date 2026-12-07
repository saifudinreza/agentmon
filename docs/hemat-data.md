# Hemat data dan sinyal putus (#054, FR-14 dan FR-101)

## Kompresi

Pada laptop E2E, isi event dan balasan yang lebih dari 1 KiB di-gzip **sebelum** dienkripsi. Format kabel dan relay tidak berubah.

Pengukuran (`pnpm --filter @agentmon/bridge exec tsx ../../tools/measure-data.mts`, 12 edit/tulis berkas sumber repo ini, 24 event):

| | Data isi yang dikirim laptop |
| --- | --- |
| Sebelum | 113,5 KiB |
| Sesudah | 46,5 KiB (turun 59%) |

Angka ini dihitung dari ukuran isi tersegel, bukan diukur di jaringan; tidak termasuk amplop event, header, dan WebSocket. Sesi dengan berkas besar turun lebih banyak, sesi berisi perintah pendek hampir tidak berubah. Laptop **tanpa** E2E tidak dikompres.

- HP harus memakai versi aplikasi yang mengenal kompresi. PWA lama membuang event terkompres (izin lalu dijawab di terminal); muat ulang aplikasi sebelum memperbarui daemon.
- Panjang hasil kompresi bergantung pada isinya, dan panjang adalah hal yang masih terlihat relay. Karena itu isi yang menyentuh berkas sensitif **tidak** dikompres.

## Antrean keputusan saat offline

Bila HP offline, Setujui, Tolak, dan terima sebagian masuk antrean dan dikirim saat tersambung lagi.

- Dikirim **hanya** bila permintaan yang sama masih menunggu di relay, isinya tidak berubah, dan belum kedaluwarsa. Selain itu ditandai "tidak dikirim".
- Perintah ke laptop E2E ditandatangani saat Anda memutuskan, terikat ke isi yang Anda lihat. Laptop tetap menolak keputusan untuk izin yang sudah selesai atau kedaluwarsa.
- Antrean hanya di memori: **menutup aplikasi membuangnya**. Antrean bisa dibatalkan selama belum terkirim.

## Riwayat saat offline

Daftar laptop, daftar sesi, dan event sesi yang pernah dibuka tersimpan di HP (`localStorage`), paling banyak 10 sesi dan sekitar 150 ribu karakter per sesi (yang paling lama dibuang). Salinan hanya dipakai bila relay tidak terjangkau, dan dihapus saat pairing dibuang atau token ditolak.

Isi laptop E2E tersimpan terenkripsi. **Isi laptop tanpa E2E tersimpan polos di HP.** Antrean izin tidak disimpan.

Belum diuji di HP sungguhan dengan sinyal putus.
