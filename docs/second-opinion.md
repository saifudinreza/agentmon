# Pendapat kedua (#056, FR-103)

Saat sebuah izin berisi perubahan berkas, laptop bisa meminta agent `claude` terpisah membacanya dan memberi pendapat. Bawaan **mati**.

```sh
pnpm --filter @agentmon/bridge cli second-opinion on --yes            # model bawaan: haiku
pnpm --filter @agentmon/bridge cli second-opinion on --yes --model sonnet
pnpm --filter @agentmon/bridge cli second-opinion status
pnpm --filter @agentmon/bridge cli second-opinion off
```

## Yang perlu diketahui

- **Memakai kuota Anda.** Satu panggilan per izin berisi perubahan berkas teks. Paling banyak satu berjalan; izin yang datang saat itu dilewati.
- "Agent kedua" adalah sesi `claude -p` baru tanpa konteks percakapan, alat, hook, atau MCP. Codex dan agent lain belum didukung.
- Isi perubahan, **termasuk berkas sensitif**, dikirim ke agent itu. Perubahan di atas sekitar 40 KB dilewati; baris di atas 300 karakter dipotong dan ditandai di HP.
- Keputusan tidak menunggu pendapat ini. Batas waktunya 45 detik (`timeoutSeconds` di `~/.agentmon/second-opinion.json`, 5 sampai 120), dan agent dihentikan begitu izin diputuskan.
- Tidak memengaruhi level risiko atau policy, dan tidak memberi vonis "aman". Isi diff bisa memuat kalimat yang berusaha memengaruhi pendapatnya, jadi tetap baca sendiri.
- HP menampilkan lama, token, dan biaya tiap tinjauan. Biaya adalah angka yang dilaporkan `claude` (setara harga API; pada langganan bukan tagihan). Bila dihentikan sebelum menjawab, biayanya tidak dilaporkan walau kuota mungkin terpakai.
- Relay dan aplikasi HP harus diperbarui **sebelum** daemon: versi lama tidak mengenal event `approval.opinion`.
- Tidak tampil di Telegram.

Diuji dengan agent tiruan; belum dengan `claude` sungguhan.
