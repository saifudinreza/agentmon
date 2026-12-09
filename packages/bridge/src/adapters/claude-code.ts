// =====================================================================================
// FILE INI: adapter Claude Code = "PENERJEMAH".
// =====================================================================================
//
// GAMBARAN BESAR (alur proyek, dari awal sampai file ini):
//
//   Claude Code            Daemon (server.ts)         Handler                Adapter (file ini)
//   -----------            ------------------         -------                ------------------
//   "Saya mau pakai   -->  menerima kiriman JSON -->  claude-code-handler -> mapClaudeCodeHook()
//    alat Edit"            lewat /hook, memeriksa      memanggil adapter     menerjemahkan ke
//   (hook "http")          token, lalu meneruskan                            bahasa baku AgentMon
//
// ANALOGI: bayangkan kantor pos internasional.
//   - Surat dari Claude Code ditulis dalam "bahasa Claude" (PreToolUse, tool_input, ...).
//   - Seluruh kantor AgentMon (relay, HP, timeline) hanya mengerti "bahasa baku" yang
//     aturannya ada di paket `shared` (events.ts).
//   - File ini adalah PENERJEMAH di loket depan. Ia membaca surat Claude, lalu menulis ulang
//     dalam bahasa baku. Nanti Codex punya penerjemah sendiri, tetapi seluruh kantor di
//     belakangnya tidak perlu diubah sama sekali.
//
// SIFAT PENTING FILE INI: ia FUNGSI MURNI. Artinya:
//   - tidak membaca/menulis berkas, tidak memakai jaringan, tidak menyimpan ingatan;
//   - input yang sama SELALU menghasilkan output yang sama.
// Kenapa dibuat begitu? Supaya mudah dites: cukup beri contoh surat (fixture), lihat
// hasil terjemahannya. Hal-hal yang berubah-ubah (nomor unik, nomor urut, jam) sengaja
// DIBERIKAN DARI LUAR lewat parameter `stampFor`, bukan dibuat di sini.

// ---- IMPORT (meminjam alat dari file lain) --------------------------------------------
//
// Dari paket `shared` (kantor pusat aturan bahasa baku):
//   CONTRACT_VERSION = nomor edisi formulir (sekarang 1), ikut ditulis di tiap amplop.
//   eventPayloads    = "peta" aturan ISI surat per jenis event (tool.requested, dst).
//   parseEvent       = petugas pos yang memeriksa surat LENGKAP (amplop + isi) sebelum
//                      dianggap sah. Tidak pernah melempar error.
//   AgentMonEvent    = TIPE (bentuk) event yang sah.
//   EventType        = TIPE nama-nama event yang sah ("tool.requested", dst).
//
// "type AgentMonEvent" di dalam kurung kurawal artinya: yang dipinjam hanya TIPE-nya
// (untuk pemeriksaan sebelum program jalan). Tipe dibuang saat program benar-benar berjalan,
// jadi tidak menambah beban.
import { CONTRACT_VERSION, eventPayloads, parseEvent, type AgentMonEvent, type EventType } from "@agentmon/shared";
// "import type" = meminjam tipe saja. HookInput = bentuk minimum kiriman hook yang diterima
// daemon (objek JSON yang punya hook_event_name). Didefinisikan di server.ts.
// "../server" artinya "file server di folder satu tingkat di atas".
import type { ApprovalOutcome } from "../approvals";
import { isReadOnlyCommand } from "../risk/read-only";
import type { HookInput, HookResponse } from "../server";

// ---- TIPE: bentuk data yang dipakai file ini ------------------------------------------

// "Stempel pos" yang ditempel pada setiap event. Semuanya diberikan dari luar (handler),
// bukan dibuat di sini, supaya file ini tetap murni.
//   machineId = laptop mana yang mengirim.
//   id        = nomor unik surat (UUID), supaya surat yang sama tidak diproses dua kali.
//   seq       = nomor urut dalam satu sesi (0, 1, 2, ...), untuk menyusun ulang bila telat.
//   ts        = cap waktu pengiriman (teks format ISO 8601).
// "export type" = bentuk ini boleh dipakai file lain.
export type Stamp = {
  machineId: string;
  id: string;
  seq: number;
  ts: string;
};

// Permintaan izin dari event PermissionRequest, dalam bentuk NETRAL.
// Kenapa bukan event kontrak? Event `approval.requested` butuh nomor persetujuan dan batas
// waktu yang BARU dibuat oleh approval engine (issue 007). Adapter belum bisa membuatnya,
// jadi ia hanya menyerahkan bahan mentahnya.
//
// Tanda "?" setelah nama kolom (cwd?) = kolom ini BOLEH tidak ada.
// Record<string, unknown> = "kamus": pasangan nama dan nilai apa saja (isi input tiap
// alat berbeda-beda, misalnya Edit punya file_path, Bash punya command).
export type PermissionRequestInfo = {
  sessionId: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  cwd?: string;
  permissionMode?: string;
};

// HASIL terjemahan. Selalu tepat SALAH SATU dari enam bentuk di bawah, dan kolom `status`
// menjadi penandanya (disebut "discriminated union"; analogi: lampu sinyal yang memberi
// tahu bentuk mana yang sedang dipegang).
//
// Manfaatnya: TypeScript MEMAKSA pemanggil memeriksa `status` dulu sebelum membaca isinya,
// sehingga tidak ada kasus yang terlupa ditangani. Tanda "|" dibaca "atau".
export type ClaudeMapResult =
  // 1. Event baku yang siap dikirim, lengkap dengan amplopnya.
  | { status: "event"; event: AgentMonEvent }
  // 2. Agent meminta izin. Diteruskan ke approval engine, belum menjadi event.
  | { status: "permission_request"; request: PermissionRequestInfo }
  // 3. Sesi selesai. Kontrak tidak punya event "sesi berakhir" sendiri; rekap
  //    (`session.recap`) dihitung dari catatan sesi di issue lain, jadi di sini hanya penanda.
  | { status: "session_ended"; sessionId: string; reason: string }
  // 4. Event dikenal tetapi sengaja tidak dipakai (UserPromptSubmit berisi teks perintahmu,
  //    yang tidak perlu dan tidak boleh dikirim ke mana-mana).
  | { status: "ignored"; hookEvent: string }
  // 5. Nama event tidak dikenal (misalnya dari Claude Code versi baru). Dicatat, bukan error.
  | { status: "unknown"; hookEvent: string }
  // 6. Event dikenal, tetapi isinya tidak lengkap atau bentuknya salah.
  | { status: "invalid"; hookEvent: string; message: string };

// ---- ALAT BANTU KECIL -----------------------------------------------------------------

// Daftar nama event yang dikenali. "Set" = kumpulan nilai unik yang cepat dicari dengan
// .has(). Ditulis SEKALI di tingkat file (bukan di dalam fungsi) supaya tidak dibuat ulang
// setiap kali ada hook masuk. "ReadonlySet" = hanya boleh dibaca, tidak boleh diubah.
const KNOWN_EVENTS: ReadonlySet<string> = new Set([
  "SessionStart",
  "PreToolUse",
  "PostToolUse",
  "Notification",
  "Stop",
  "PermissionRequest",
  "SessionEnd",
]);

// Pemeriksa: "apakah nilai ini objek biasa (kamus)?". Data dari luar tidak bisa dipercaya,
// jadi bentuknya harus dicek dulu. Di JavaScript, daftar (array) dan null juga bertipe
// "object", maka keduanya dikecualikan secara eksplisit.
//
// "value is Record<...>" disebut TYPE GUARD: kalau fungsi ini mengembalikan true, TypeScript
// otomatis tahu bahwa setelah itu `value` adalah kamus, tanpa perlu memaksa tipe manual.
// "unknown" = "kita tidak tahu ini apa", jadi wajib diperiksa sebelum disentuh.
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Mengambil teks yang TIDAK KOSONG, atau undefined bila bukan teks / kosong.
// Dipakai untuk membaca kolom dari data luar dengan aman (angka, null, "" semuanya ditolak).
const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

// Membuang kolom yang nilainya undefined, supaya payload bersih. Contoh:
//   { cwd: "C:/proyek", permissionMode: undefined }  ->  { cwd: "C:/proyek" }
//
// Cara bacanya:
//   Object.entries(fields)  = ubah objek jadi daftar pasangan [nama, nilai].
//   .filter(...)            = simpan hanya pasangan yang nilainya BUKAN undefined.
//                             "[, value]" = abaikan nama, ambil nilainya saja.
//   Object.fromEntries(...) = susun lagi daftar pasangan itu menjadi objek.
//
// "<T extends Record<...>>" disebut GENERIC: cetakan bertipe. Artinya "apa pun bentuk objek
// yang masuk, bentuk yang sama keluar". Dengan begitu pemanggil tidak kehilangan info tipe.
function compact<T extends Record<string, unknown>>(fields: T): T {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;
}

// Hasil buildEvent: bahan event yang sah (type + payload), ATAU laporan masalah.
// "payload" = ISI surat (di luar amplop).
type Built = { type: EventType; payload: Record<string, unknown> } | { problem: string };

// ---- LANGKAH 1: menyusun jenis dan isi event ------------------------------------------
//
// Menerjemahkan SATU input hook menjadi pasangan (jenis event baku, isi event baku).
// Hanya untuk hook yang memang menjadi event kontrak. Mengembalikan:
//   - { type, payload }   bila berhasil,
//   - { problem: "..." }  bila kolom wajib hilang,
//   - undefined           bila nama hook ini bukan milik fungsi ini.
//
// "switch" = percabangan berdasarkan nilai. Tiap "case" adalah satu kemungkinan nama hook.
function buildEvent(name: string, input: HookInput): Built | undefined {
  switch (name) {
    // Sesi dimulai. Catatan: Claude Code TIDAK mengirim event ini lewat hook "http"
    // (hanya lewat hook "command"), tetapi pemetaannya tetap disiapkan untuk fixture dan
    // untuk agent lain. Lihat docs/hooks-claude-code.md bagian 8a-2.
    case "SessionStart": {
      const cwd = text(input.cwd); // cwd = folder kerja
      if (!cwd) return { problem: "cwd kosong" };
      return { type: "session.started", payload: compact({ cwd, permissionMode: text(input.permission_mode) }) };
    }
    // Agent MAU memakai sebuah alat (belum dijalankan). Menjadi `tool.requested`.
    case "PreToolUse": {
      const toolName = text(input.tool_name);
      if (!toolName) return { problem: "tool_name kosong" };
      // Alat tanpa argumen bisa datang tanpa tool_input sama sekali: dianggap objek kosong.
      // Tapi bila ADA dan bukan objek (misalnya daftar atau teks), itu data rusak -> ditolak.
      const toolInput = input.tool_input === undefined ? {} : input.tool_input;
      if (!isRecord(toolInput)) return { problem: "tool_input bukan objek" };
      return { type: "tool.requested", payload: compact({ toolName, toolInput, toolUseId: text(input.tool_use_id) }) };
    }
    // Alat SUDAH selesai dipakai. Menjadi `tool.completed`.
    case "PostToolUse": {
      const toolName = text(input.tool_name);
      if (!toolName) return { problem: "tool_name kosong" };
      // PostToolUse hanya muncul bila alat berhasil dijalankan (kegagalan alat adalah event
      // lain yang belum kita pasang). Satu-satunya tanda gagal di sini adalah perintah
      // yang dihentikan di tengah jalan (`interrupted`).
      const response = isRecord(input.tool_response) ? input.tool_response : {};
      const ok = response.interrupted !== true;
      return { type: "tool.completed", payload: compact({ toolName, toolUseId: text(input.tool_use_id), ok }) };
    }
    // Pesan dari agent (misalnya "Claude butuh perhatianmu"). Menjadi `agent.notification`.
    // Bentuk aslinya belum pernah teramati; pemetaan ini berdasarkan dokumentasi.
    case "Notification": {
      const message = text(input.message);
      if (!message) return { problem: "message kosong" };
      return { type: "agent.notification", payload: compact({ message, title: text(input.title) }) };
    }
    // Agent selesai satu giliran. Menjadi `agent.stopped`. Pesan terakhir agent bersifat opsional.
    case "Stop":
      return { type: "agent.stopped", payload: compact({ lastMessage: text(input.last_assistant_message) }) };
    // Nama lain bukan urusan fungsi ini.
    default:
      return undefined;
  }
}

// ---- FUNGSI UTAMA: pintu masuk penerjemah ---------------------------------------------

/**
 * Memetakan satu input hook Claude Code.
 *
 * ALUR (berurutan, berhenti di langkah pertama yang cocok):
 *   1. UserPromptSubmit                -> "ignored"
 *   2. Nama event tidak dikenal        -> "unknown"
 *   3. session_id kosong               -> "invalid"
 *   4. SessionEnd                      -> "session_ended"
 *   5. PermissionRequest               -> "permission_request" (atau "invalid")
 *   6. Sisanya (Pre/PostToolUse, Stop, dst):
 *        a. susun jenis + isi             (buildEvent)
 *        b. periksa ISI dulu              (eventPayloads) - belum memakai nomor urut
 *        c. beri identitas                (stampFor)
 *        d. periksa SURAT LENGKAP         (parseEvent)
 *      lalu -> "event" (atau "invalid" bila ada yang ditolak)
 *
 * `stampFor` dipanggil HANYA bila hasilnya event, dan hanya setelah isinya terbukti sah.
 * Fungsi ini sendiri tidak menyimpan nomor urut: pemanggil menaikkan nomor urut sesi hanya
 * setelah menerima hasil "event". Dengan begitu data yang ditolak (termasuk penolakan
 * terakhir oleh `parseEvent`) tidak meninggalkan celah di nomor urut. Celah itu berbahaya
 * karena penerima akan mengira ada pesan yang hilang.
 *
 * Tidak pernah melempar error: data aneh dikembalikan sebagai "invalid".
 *
 * @param input    kiriman mentah dari Claude Code
 * @param stampFor fungsi yang memberi stempel (id, nomor urut, jam) untuk sebuah sesi
 *                 (fungsi sebagai parameter = "callback": ibarat loket yang berkata
 *                 "kalau butuh stempel, panggil petugas ini")
 */
export function mapClaudeCodeHook(input: HookInput, stampFor: (sessionId: string) => Stamp, agent: AgentMonEvent["agent"] = "claude-code"): ClaudeMapResult {
  const hookEvent = input.hook_event_name;

  // Langkah 1. Sengaja tidak dipakai: isinya teks perintah pengguna, dan tidak ada event
  // kontrak yang membutuhkannya (lihat hook-config.ts).
  if (hookEvent === "UserPromptSubmit") return { status: "ignored", hookEvent };

  // Langkah 2. Nama yang tidak ada di daftar tamu -> dicatat, tidak dianggap error. Misalnya
  // Claude Code versi baru menambah event baru; AgentMon lama tidak boleh rusak karenanya.
  if (!KNOWN_EVENTS.has(hookEvent)) return { status: "unknown", hookEvent };

  // Langkah 3. Setiap event harus punya sesi. Tanpa itu, event tidak bisa ditempatkan.
  const sessionId = text(input.session_id);
  if (!sessionId) return { status: "invalid", hookEvent, message: "session_id kosong" };

  // Langkah 4. Sesi selesai: hanya penanda. Alasan berakhirnya disimpan; bila tidak ada, "unknown".
  // "??" dibaca "kalau yang kiri kosong (undefined), pakai yang kanan".
  if (hookEvent === "SessionEnd") {
    return { status: "session_ended", sessionId, reason: text(input.reason) ?? "unknown" };
  }

  // Langkah 5. Permintaan izin -> bahan mentah untuk approval engine (bukan event).
  if (hookEvent === "PermissionRequest") {
    const toolName = text(input.tool_name);
    if (!toolName) return { status: "invalid", hookEvent, message: "tool_name kosong" };
    const toolInput = input.tool_input === undefined ? {} : input.tool_input;
    if (!isRecord(toolInput)) return { status: "invalid", hookEvent, message: "tool_input bukan objek" };
    return {
      status: "permission_request",
      request: compact({
        sessionId,
        toolName,
        toolInput,
        cwd: text(input.cwd),
        permissionMode: text(input.permission_mode),
      }),
    };
  }

  // Langkah 6a. Menyusun jenis dan isi event.
  const built = buildEvent(hookEvent, input);
  if (!built) return { status: "unknown", hookEvent };
  // Operator "in" memeriksa apakah objek punya kolom tertentu. Bila ada kolom "problem",
  // berarti buildEvent melaporkan masalah.
  if ("problem" in built) return { status: "invalid", hookEvent, message: built.problem };

  // Langkah 6b-6d. Periksa isi, beri identitas, rakit dan periksa surat lengkap.
  const finished = buildClaudeEvent(built.type, built.payload, sessionId, stampFor, agent);
  if (!finished.ok) return { status: "invalid", hookEvent, message: finished.message };
  return { status: "event", event: finished.event };
}

/**
 * Merakit satu event baku yang lengkap dari jenis dan isinya. Dipakai oleh pemetaan hook di
 * atas, dan oleh penangan untuk event yang LAHIR DI DAEMON (approval.requested dan
 * approval.resolved), supaya semuanya diberi identitas dan diperiksa dengan cara yang sama.
 *
 * Urutannya penting: isi diperiksa lebih dulu, SEBELUM `stampFor` dipanggil, sehingga data
 * yang ditolak tidak memakai nomor urut.
 */
export function buildClaudeEvent(
  type: EventType,
  payload: Record<string, unknown>,
  sessionId: string,
  stampFor: (sessionId: string) => Stamp,
  agent: AgentMonEvent["agent"] = "claude-code",
): { ok: true; event: AgentMonEvent } | { ok: false; message: string } {
  // Periksa ISI lebih dulu, SEBELUM memakai nomor urut. eventPayloads[...] memilih aturan isi
  // yang cocok untuk jenis event ini, .safeParse() memeriksanya tanpa melempar error (hasilnya
  // punya kolom .success).
  const payloadCheck = eventPayloads[type].safeParse(payload);
  if (!payloadCheck.success) {
    // Pesan sengaja tidak menyertakan isi data, hanya jenis eventnya (isi bisa rahasia).
    return { ok: false, message: `isi tidak sesuai kontrak untuk ${type}` };
  }

  // Isi sudah terbukti sah, baru minta stempel (id, nomor urut, jam).
  const stamp = stampFor(sessionId);

  // Rakit surat LENGKAP (amplop + isi) lalu periksa sekali lagi lewat pintu validasi yang sama
  // dengan yang dipakai bagian lain AgentMon. Hasilnya bertipe AgentMonEvent yang pasti benar,
  // jadi tidak perlu memaksa tipe dengan "as".
  const parsed = parseEvent({
    v: CONTRACT_VERSION, // nomor edisi formulir
    id: stamp.id,
    machineId: stamp.machineId,
    sessionId,
    seq: stamp.seq,
    ts: stamp.ts,
    agent, // penanda surat ini dari agent mana (bawaan claude-code; adapter Codex mengisi "codex")
    type,
    payload,
  });
  if (parsed.status !== "ok") return { ok: false, message: `event ditolak kontrak: ${parsed.status}` };
  return { ok: true, event: parsed.event };
}

// ---- KEBIJAKAN TITIK TAHAN DAN TERJEMAHAN KEPUTUSAN ------------------------------------
//
// Dua pertanyaan yang dijawab di bawah ini, keduanya fungsi murni:
//   1. Aksi mana yang DITAHAN sampai ada keputusan?          -> holdCandidate()
//   2. Hasil persetujuan diterjemahkan jadi jawaban apa?      -> toClaudeDecision()
//
// Dasarnya temuan riset (docs/hooks-claude-code.md bagian 4 dan 6):
//   - PreToolUse muncul untuk SEMUA alat. `allow` di sana melewati prompt izin Claude, jadi
//     tidak ada prompt kedua setelah disetujui.
//   - PermissionRequest hanya muncul bila Claude memang akan bertanya (tidak untuk Read,
//     Glob, atau perintah yang dianggap aman seperti echo).

// Alat yang mengubah berkas. Ditahan di PreToolUse (FR-20). Alat yang hanya membaca
// (Read, Glob, Grep, dan sebagainya) tidak ada di daftar ini, jadi tidak pernah ditahan.
// Perintah shell sengaja TIDAK ada di sini: yang perlu ditahan tergantung isinya (lihat shellNeedsHold).
export const FILE_MUTATING_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

// Alat yang menjalankan perintah shell. Monitor menjalankan perintah di latar dengan Bash.
export const HOLD_SHELL_TOOLS: ReadonlySet<string> = new Set(["Bash", "PowerShell", "Monitor"]);

/**
 * Perintah shell yang harus diurus di PreToolUse (issue #144). Di mode `default` Claude Code bertanya sendiri (PermissionRequest).
 * Di mode lain ia bisa menjalankan perintah tanpa bertanya, jadi semua yang bukan hanya-baca dianggap berisiko mengubah berkas.
 * Monitor tanpa `command` (sumber WebSocket) tidak menjalankan shell.
 */
export function shellNeedsHold(input: HookInput): boolean {
  const mode = input.permission_mode;
  if (input.hook_event_name !== "PreToolUse" || mode === undefined || mode === "default") return false;
  const toolName = text(input.tool_name);
  if (!toolName || !HOLD_SHELL_TOOLS.has(toolName) || !isRecord(input.tool_input)) return false;
  if (toolName === "Monitor" && input.tool_input.command === undefined) return false;
  return !isReadOnlyCommand(input.tool_input.command, toolName === "PowerShell" ? "powershell" : "bash");
}

// Aksi yang layak ditahan, lengkap dengan titik tahannya.
export type HoldCandidate = {
  point: "PreToolUse" | "PermissionRequest";
  sessionId: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  // Folder kerja agent, untuk menghitung diff dengan path relatif.
  cwd?: string;
};

/**
 * Mode izin yang berarti "jangan tanya saya": AgentMon TIDAK MENAHAN aksi di PreToolUse (timeline dan checkpoint tetap jalan).
 * Pengguna yang menyalakan mode ini di terminal sudah memilih Claude Code yang memutuskan; menahan setiap aksi untuk HP
 * justru membatalkan pilihan itu.
 * - `bypassPermissions`: keputusan PRD §18. Claude Code tidak pernah bertanya, jadi tidak ada yang ditahan sama sekali.
 * - `auto`: Claude Code memutuskan sendiri lewat pemeriksa keamanannya. Bila ia MEMUTUSKAN bertanya ke pengguna, hook
 *   PermissionRequest muncul, dan itu tetap diteruskan ke HP seperti di mode `default`.
 * - `dontAsk`: Claude Code menolak sendiri yang tidak diizinkan aturan, tanpa bertanya. PermissionRequest pun tidak ditahan: persetujuan
 *   dari HP akan menjadi `allow`, padahal pengguna memilih "tolak yang tidak diizinkan aturan".
 * Aturan TOLAK di policy.json tetap berlaku di `auto` dan `dontAsk` (dijawab `deny` langsung, lihat handlePolicy); di `bypassPermissions` tidak.
 */
export const MONITOR_ONLY_MODES: ReadonlySet<string> = new Set(["bypassPermissions", "auto", "dontAsk"]);
/** Mode yang PermissionRequest-nya pun tidak ditahan. */
const NEVER_HOLD_MODES: ReadonlySet<string> = new Set(["bypassPermissions", "dontAsk"]);

/** Mode `auto` atau `dontAsk`: Claude Code yang memutuskan, tetapi aturan tolak pengguna tetap dijawab `deny` (lihat handlePolicy). */
export function isHandsOffMode(input: HookInput): boolean {
  return input.permission_mode === "auto" || input.permission_mode === "dontAsk";
}

/**
 * Apakah input hook ini aksi yang harus ditahan? Mengembalikan undefined bila tidak.
 *
 * - PreToolUse: alat pengubah berkas (FILE_MUTATING_TOOLS), dan perintah shell bukan hanya-baca di mode selain `default`.
 *   Tidak di MONITOR_ONLY_MODES (`bypassPermissions`, `auto`, `dontAsk`).
 * - PermissionRequest: semua alat, karena Claude sedang akan bertanya kepada pengguna (juga di `auto`). Tidak di `bypassPermissions`
 *   dan `dontAsk`.
 * - Data tidak lengkap atau bentuknya salah: tidak ditahan (agent berjalan normal).
 */
export function holdCandidate(input: HookInput): HoldCandidate | undefined {
  const point = input.hook_event_name;
  if (point !== "PreToolUse" && point !== "PermissionRequest") return undefined;
  if (typeof input.permission_mode === "string" && NEVER_HOLD_MODES.has(input.permission_mode)) return undefined;
  if (point === "PreToolUse" && typeof input.permission_mode === "string" && MONITOR_ONLY_MODES.has(input.permission_mode)) return undefined;

  const sessionId = text(input.session_id);
  const toolName = text(input.tool_name);
  if (!sessionId || !toolName) return undefined;
  if (point === "PreToolUse" && !FILE_MUTATING_TOOLS.has(toolName) && !shellNeedsHold(input)) return undefined;

  const toolInput = input.tool_input === undefined ? {} : input.tool_input;
  if (!isRecord(toolInput)) return undefined;
  const candidate: HoldCandidate = { point, sessionId, toolName, toolInput };
  const cwd = text(input.cwd);
  if (cwd) candidate.cwd = cwd;
  return candidate;
}

/**
 * Aksi yang boleh diputuskan OTOMATIS oleh policy (issue #037).
 *
 * Hanya `PreToolUse`: dokumentasi resmi Claude Code menyatakan keputusan `allow` dari hook PreToolUse TIDAK menimpa aturan deny atau
 * ask milik pengguna (deny tetap memblokir, ask tetap bertanya). `PermissionRequest` sengaja tidak dipakai: hook itu muncul juga
 * karena aturan ask, dan inputnya tidak memberi tahu sebabnya, jadi `allow` di sana bisa menimpa aturan ask milik pengguna.
 *
 * Hanya alat yang memang akan menanyakan izin (shell dan alat pengubah berkas), dan hanya di mode izin `default` dan `acceptEdits`.
 * Mode lain (plan, auto, dontAsk, bypassPermissions) punya aturan sendiri: AgentMon tidak menjawab `allow` di sana (PRD §18). Aturan
 * izinkan hanya dipakai untuk TIDAK menahan perintah shell, dan di `auto`/`dontAsk` aturan tolak dijawab `deny` (lihat handlePolicy).
 */
export const POLICY_SHELL_TOOLS: ReadonlySet<string> = new Set(["Bash", "PowerShell"]);
export function policyCandidate(input: HookInput): HoldCandidate | undefined {
  const mode = input.permission_mode;
  if (mode !== undefined && mode !== "default" && mode !== "acceptEdits") return undefined;
  return toolCandidate(input);
}

/** Bentuk kandidat PreToolUse untuk shell (Bash, PowerShell) atau alat pengubah berkas, TANPA memeriksa mode izin. */
export function toolCandidate(input: HookInput): HoldCandidate | undefined {
  if (input.hook_event_name !== "PreToolUse") return undefined;
  const sessionId = text(input.session_id);
  const toolName = text(input.tool_name);
  if (!sessionId || !toolName) return undefined;
  if (!POLICY_SHELL_TOOLS.has(toolName) && !FILE_MUTATING_TOOLS.has(toolName)) return undefined;
  const toolInput = input.tool_input === undefined ? {} : input.tool_input;
  if (!isRecord(toolInput)) return undefined;
  const candidate: HoldCandidate = { point: "PreToolUse", sessionId, toolName, toolInput };
  const cwd = text(input.cwd);
  if (cwd) candidate.cwd = cwd;
  return candidate;
}

// Alasan bawaan bila pengguna menolak tanpa menulis komentar.
export const DEFAULT_DENY_REASON = "Ditolak oleh pengguna lewat AgentMon.";

/**
 * Menerjemahkan hasil persetujuan menjadi jawaban untuk Claude Code.
 *
 *   approved  -> allow   (PreToolUse: melewati prompt, jadi tidak ada prompt kedua)
 *   denied    -> deny    + komentar pengguna sebagai alasan, yang dibaca dan ditanggapi Claude
 *   lainnya   -> undefined (tanpa keputusan: alur izin normal di terminal)
 *
 * "Lainnya" mencakup waktu habis, dibatalkan, dan terima sebagian. Terima sebagian BELUM bisa
 * diterapkan (butuh penyaringan hunk, issue terpisah), jadi kembali ke alur normal daripada
 * menebak. Tidak pernah mengembalikan `ask` (PRD §8, §11) dan tidak pernah `allow` untuk
 * hasil yang bukan persetujuan.
 */
export function toClaudeDecision(point: HoldCandidate["point"], outcome: ApprovalOutcome): HookResponse {
  if (outcome.status === "approved") {
    return point === "PreToolUse"
      ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" } }
      : { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } };
  }
  if (outcome.status === "denied") {
    const reason = outcome.comment?.trim() ? outcome.comment : DEFAULT_DENY_REASON;
    return point === "PreToolUse"
      ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }
      : { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: reason } } };
  }
  return undefined;
}
