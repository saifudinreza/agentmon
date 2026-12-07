# Hook Codex CLI (issue 048)

> **STATUS: BELUM TERBUKTI.** Codex CLI tidak terpasang di laptop pengembang saat dokumen ini ditulis (7 Desember 2026), jadi semua isi di bawah berasal dari dokumentasi resmi (https://learn.chatgpt.com/docs/hooks, dibaca 7 Desember 2026) dan **belum diuji dengan Codex nyata**. Tidak ada fixture asli. Issue 048 belum bisa dianggap selesai sampai kolom "Terbukti?" di bawah diisi lewat uji nyata. Cara menguji ada di bagian akhir.

## Perbedaan terbesar dari Claude Code

| | Claude Code | Codex CLI |
|---|---|---|
| Jenis hook | `http` ke daemon (tanpa proses baru) | **Hanya `command` dan `mcp_tool`.** Tidak ada `http`. `prompt` dan `agent` dilewati. |
| Konsekuensi | Hook langsung memanggil `127.0.0.1` | Perlu **program kecil** (hook `command`) yang membaca JSON dari stdin, meneruskannya ke daemon, lalu menulis jawabannya ke stdout. Setiap hook memulai proses baru; kecepatan (target 150 ms) perlu diukur, dan hook `node` pernah terukur lambat di laptop ini ([hooks-claude-code.md](hooks-claude-code.md)). |
| Konfigurasi | `settings.json` | `hooks.json` di `$CODEX_HOME` (pengguna), `.codex/hooks.json` (proyek tepercaya), sistem, atau `[hooks]` di `config.toml`. |
| Trust | Tidak ada | Hook non-managed harus ditinjau lewat `/hooks`; **trust terikat ke hash hook**, jadi perubahan hook membuatnya dilewati sampai dipercaya ulang. `--dangerously-bypass-hook-trust` melewatinya untuk satu pemanggilan. Hook yang belum dipercaya **dilewati diam-diam**, yaitu AgentMon tidak ikut menentukan apa pun. |

## Tabel kesetaraan (dari dokumentasi)

| Kemampuan | Dokumentasi Codex | Terbukti? |
|---|---|---|
| Menahan sebelum aksi | `PreToolUse` | belum |
| Izinkan | `hookSpecificOutput.permissionDecision: "allow"` | belum |
| Tolak + alasan | `permissionDecision: "deny"` + `permissionDecisionReason`; bentuk lama `decision: "block"` + `reason` | belum (apakah model membaca alasannya tidak dijelaskan) |
| `ask` di `PreToolUse` | **Diurai tetapi tidak didukung: Codex menandai hook gagal dan MELANJUTKAN aksi.** | belum |
| Kembali ke alur normal | Keluar kode 0 tanpa keluaran dianggap sukses tanpa keputusan | belum |
| Mengubah input | `updatedInput` hanya bersama `allow` | belum |
| Izin | `PermissionRequest`: `decision.behavior` `allow`/`deny` + `message`; `updatedInput`, `updatedPermissions`, `interrupt` dicadangkan dan **gagal tertutup** | belum |
| Catatan ke agent | `additionalContext` (`PreToolUse`, `PostToolUse`, `UserPromptSubmit`) | belum |
| Lanjut setelah selesai | `Stop` + `decision: "block"` + `reason` (menjadi prompt baru); `stop_hook_active` ada di input | belum |
| Timeout | Bawaan 600 detik (`SessionEnd` dan `Interrupt` 1 detik) | belum (perilaku saat habis tidak dijelaskan) |
| Kode keluar | `0` sukses; `2` memblokir dengan alasan dari stderr | belum |

Nama alat: `Bash` (termasuk `exec_command`), `apply_patch` untuk semua suntingan berkas (matcher boleh `Edit`/`Write`, tetapi `tool_name` tetap `apply_patch`), `mcp__<server>__<alat>`. Alat bawaan yang dihosting (mis. `WebSearch`) **tidak tercakup hook**.

## Kolom masukan

Kolom umum: `session_id`, `transcript_path`, `cwd`, `hook_event_name`, `model`, umumnya `permission_mode`. `PreToolUse`: `tool_name`, `tool_use_id`, `tool_input`, `turn_id`. `PostToolUse`: ditambah `tool_response`. `Stop`: `stop_hook_active`, `last_assistant_message`. Sama dengan Claude Code untuk `hook_event_name` dan `tool_name`, jadi `HookInput` di `server.ts` tidak perlu dilonggarkan untuk dua kolom itu (**belum diverifikasi** dengan keluaran nyata).

## Fitur yang tidak bisa disamakan, dan pilar yang terdampak

| Fitur | Masalah di Codex | Pilar |
|---|---|---|
| Tolak aman saat ragu | `ask` tidak aman (aksi tetap jalan). Adapter **tidak boleh pernah** mengembalikan `ask` di `PreToolUse`; keadaan ragu harus berarti "tidak ada keputusan" atau `deny`. | Review (keamanan) |
| Terima sebagian | Harus menyusun ulang `apply_patch` (`updatedInput` hanya bersama `allow`, string `command`); belum ada bukti bisa. Cadangan: tolak utuh + komentar per hunk. | Review per hunk |
| Perubahan input tanpa sepengetahuan agent | Perlu `additionalContext` seperti di Claude Code; dukungannya belum teruji. | Review per hunk |
| Izin lewat `PermissionRequest` | `updatedInput` tidak bisa; hanya `allow`/`deny`. | Review |
| Pemantauan alat yang dihosting | Tidak ada hook untuk `WebSearch` dan sejenisnya. | Timeline |
| Hook belum dipercaya atau hash berubah | Hook dilewati diam-diam; update AgentMon yang mengubah hook memaksa trust ulang. Command hook harus stabil antar versi (mis. memanggil program tetap yang isinya tidak berubah). | Semua |
| Kecepatan hook `command` | Satu proses per hook. | Semua |

## Cara kembali ke alur normal tanpa meloloskan aksi

Hook keluar kode 0 tanpa keluaran (atau tidak ada yang menjawab karena hook dilewati). Menurut dokumentasi ini dianggap sukses tanpa keputusan, dan aksi mengikuti kebijakan izin Codex sendiri. **Belum terbukti** bahwa ini tidak meloloskan aksi yang seharusnya ditanyakan; wajib diuji di `PreToolUse` dan `PermissionRequest`. Jangan memakai kode keluar 2 untuk jalur normal (itu memblokir).

## Yang harus diuji dengan Codex nyata

1. Pasang hook pencatat (`command`) untuk semua event; simpan masukan mentah sebagai fixture.
2. `allow`, `deny` (apakah model membaca alasannya), tanpa keputusan, kode keluar 1 dan 2, dan hook yang timeout: pastikan tidak ada yang meloloskan aksi di luar kebijakan Codex.
3. `ask` di `PreToolUse`: konfirmasi aksi tetap jalan.
4. `updatedInput` pada `apply_patch` dan `additionalContext`: apakah agent diberi tahu.
5. `Stop` + `block`: apakah menjadi prompt lanjutan dan `stop_hook_active` pada panggilan kedua.
6. Ubah isi hook: konfirmasi perlu trust ulang, dan ukur latensi hook `command`.

## Adapter (issue 049)

`packages/bridge/src/adapters/codex.ts`: pemetaan event (memakai ulang pemetaan Claude Code dengan agent `codex`), `codexHoldCandidate`, `toCodexDecision` (**tidak pernah `ask`**; terima sebagian belum terbukti untuk `apply_patch`, jadi kembali ke alur normal), `parseApplyPatch`, `assessCodexRisk` (tertinggi dari semua jalur patch; menghapus berkas = tinggi; patch tak terbaca tidak pernah rendah), dan `codexPatchDiffs` (diff nyata dari isi berkas sekarang, `mismatch` bila potongan tidak cocok). Satu perubahan kecil di inti: `mapClaudeCodeHook` dan `buildClaudeEvent` menerima parameter `agent` (bawaan `claude-code`).

**Belum ada:** rute hook Codex di daemon, program hook `command` yang meneruskan ke daemon, `setup` untuk Codex (issue 050), penyembunyian fitur yang tidak didukung di UI, dan satu pun uji dengan Codex nyata. Tes memakai fixture yang ditulis dari dokumentasi.

## Setup dan uninstall (issue 050)

`packages/bridge/src/codex-config.ts`: `mergeCodexHooks` / `removeCodexHooks` (bentuk `hooks.json` dari dokumentasi; hook pengguna tetap utuh, idempoten, cadangan lewat penulis atomik yang sama dengan setup Claude Code), `checkCodexVersion` (versi minimum **belum diketahui**: dokumentasi tidak menyebutnya, jadi hasilnya `unknown` sampai diisi di `MIN_CODEX_VERSION`), dan `CODEX_TRUST_GUIDE` (panduan `/hooks`). Hook kita dikenali dari penanda `agentmon-codex-hook` di dalam command.

- **`uninstall`** kini ikut membuang hook AgentMon dari `hooks.json` Codex (`$CODEX_HOME` atau `~/.codex`; `--dry-run` hanya melaporkan). Aman walau Codex tidak dipakai.
- **`setup` belum memasang hook Codex.** Hook `command` butuh program penerus ke daemon dan rute daemon Codex yang belum ada; memasang hook ke program yang tidak ada hanya membuat Codex mencatat hook gagal. Fungsi pemasangan sudah siap dan diuji, tinggal dipanggil bila program itu ada.
- Belum diuji dengan Codex nyata, termasuk bahwa `hooks.json` hasil penggabungan terbaca dan bisa dipercaya lewat `/hooks`.
