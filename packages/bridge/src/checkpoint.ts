// =====================================================================================
// FILE INI: checkpoint = "FOTO KEADAAN PROYEK" sebelum agent mengubah berkas.
// =====================================================================================
//
// Bagaimana foto diambil TANPA mengganggu repo pengguna:
//   1. Index git milik pengguna DISALIN ke berkas sementara, lalu `git add -A` dijalankan terhadap salinan itu
//      (lewat GIT_INDEX_FILE). Index asli, cabang, stash, dan riwayat tidak disentuh. Karena salinan membawa
//      catatan "stat" berkas, repo besar tidak perlu dibaca ulang seluruhnya.
//   2. `git write-tree` mengubah salinan itu jadi pohon berkas, `git commit-tree` membungkusnya jadi commit
//      (induknya HEAD bila ada), dan `git update-ref` menyimpannya di `refs/agentmon/checkpoints/<id>`.
//      Nama itu di luar cabang, tag, dan stash, sehingga `git status`, `git branch`, `git stash list`, dan
//      `git log` (HEAD) pengguna sama persis. (`git log --all` akan menampilkan commit checkpoint.)
//   3. Hanya checkpoint terbaru yang disimpan (bawaan 50); yang lebih lama dihapus, dan HANYA dari namespace itu.
//
// Yang ditangkap: berkas yang dilacak ditambah berkas baru yang belum dilacak. Berkas yang di-ignore
// (.gitignore, misalnya .env) TIDAK ditangkap, jadi tidak ikut dipulihkan oleh rollback (PRD §9).
//
// Prinsip: membuat checkpoint TIDAK PERNAH boleh menghalangi agent. Semua galat (bukan repo git, git tidak
// terpasang, repo rusak, kehabisan waktu) menjadi hasil `ok: false` dengan pesan yang jelas, bukan lemparan.
//
// Daftar checkpoint (nomor -> repo dan sesi) disimpan di memori dan, bila diberi `registryFile`, di berkas JSON,
// supaya rollback masih tahu repo mana yang dimaksud setelah daemon dimulai ulang.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const CHECKPOINT_NAMESPACE = "refs/agentmon/checkpoints/";
export const DEFAULT_KEEP = 50;
// Batas SELURUH pembuatan satu checkpoint. Checkpoint berjalan di jalur hook PreToolUse (agent menunggu), jadi
// dibuat ketat: lebih baik tidak ada checkpoint daripada agent tertahan lama.
export const DEFAULT_TIMEOUT_MS = 5_000;
// Berapa catatan checkpoint yang diingat di daftar (lebih banyak dari `keep` supaya tidak terpotong lebih dulu).
const MAX_REGISTRY = 500;

export type CheckpointResult =
  | { ok: true; id: string; ref: string; commit: string; root: string; durationMs: number }
  | { ok: false; reason: "not_git" | "git_missing" | "too_broad" | "timeout" | "failed"; message: string };

export type CheckpointOptions = {
  /** Berapa checkpoint terbaru yang disimpan. */
  keep?: number;
  /** Batas waktu SELURUH pembuatan satu checkpoint. */
  timeoutMs?: number;
  now?: () => Date;
  /** Folder home pengguna. Repo yang akarnya folder ini terlalu luas untuk dipotret. Bawaan: os.homedir(). */
  homeDir?: string;
  /** Berkas JSON tempat daftar checkpoint disimpan agar bertahan setelah daemon dimulai ulang. */
  registryFile?: string;
  /** Pencatat pesan ke log daemon (tanpa isi berkas). */
  log?: (message: string) => void;
};

export type GitOutcome = { ok: true; stdout: string } | { ok: false; code: string | number | undefined; stderr: string; timedOut: boolean };
/** Menjalankan satu perintah git dalam anggaran waktu bersama; tidak pernah melempar. */
export type GitRun = (args: string[], at: string, env?: Record<string, string>, input?: string) => Promise<GitOutcome>;

// Identitas untuk commit checkpoint, supaya tidak bergantung pada user.name/user.email pengguna.
const IDENTITY = { GIT_AUTHOR_NAME: "AgentMon", GIT_AUTHOR_EMAIL: "agentmon@localhost", GIT_COMMITTER_NAME: "AgentMon", GIT_COMMITTER_EMAIL: "agentmon@localhost" };

// Variabel GIT_* yang diwarisi dari lingkungan daemon dibuang (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE,
// GIT_OBJECT_DIRECTORY, dan sejenisnya): bila terbawa, checkpoint bisa ditulis ke repo yang salah. Yang dibiarkan
// hanya GIT_CEILING_DIRECTORIES (batas pencarian repo, dipakai tes).
function cleanEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.toUpperCase().startsWith("GIT_") && key.toUpperCase() !== "GIT_CEILING_DIRECTORIES") continue;
    env[key] = value;
  }
  return { ...env, ...extra, GIT_TERMINAL_PROMPT: "0" };
}

// Opsi -c yang dipasang pada SETIAP perintah git: tanpa hook milik pengguna (mis. reference-transaction lewat
// core.hooksPath) dan tanpa fsmonitor, supaya checkpoint tidak menjalankan kode dari konfigurasi repo.
function safeConfig(noHooksDir: string): string[] {
  return ["-c", `core.hooksPath=${noHooksDir}`, "-c", "core.fsmonitor=false"];
}

function git(args: string[], cwd: string, env: Record<string, string>, timeoutMs: number, input?: string): Promise<GitOutcome> {
  return new Promise((resolve) => {
    const child = execFile("git", args, { cwd, env: cleanEnv(env), timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (!error) return resolve({ ok: true, stdout: String(stdout) });
      const e = error as NodeJS.ErrnoException & { killed?: boolean };
      resolve({ ok: false, code: e.code, stderr: String(stderr), timedOut: e.killed === true });
    });
    if (input !== undefined) child.stdin?.end(input);
  });
}

/**
 * Menjalankan `fn` dengan pemanggil git yang aman (tanpa hook pengguna, tanpa GIT_* warisan) dan satu anggaran waktu
 * bersama. Folder sementara dibuat untuk salinan index dan dihapus sesudahnya. Dipakai checkpoint dan rollback.
 */
export async function withGit<T>(timeoutMs: number, fn: (run: GitRun, tmpDir: string) => Promise<T>): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  const tmpDir = mkdtempSync(join(tmpdir(), "agentmon-cp-"));
  try {
    // Folder hook yang sengaja tidak ada: git tidak menemukan hook apa pun.
    const config = safeConfig(join(tmpDir, "tanpa-hook"));
    const run: GitRun = (args, at, env = {}, input) => {
      // Anggaran habis: jangan memulai langkah berikutnya sama sekali.
      if (Date.now() >= deadline) return Promise.resolve({ ok: false, code: undefined, stderr: "", timedOut: true });
      return git([...config, ...args], at, env, Math.max(1, deadline - Date.now()), input);
    };
    return await fn(run, tmpDir);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

/** Satu baris pesan galat git yang aman dicatat: tanpa isi berkas, dibatasi panjangnya. */
export function describeFailure(step: string, outcome: Extract<GitOutcome, { ok: false }>): string {
  if (outcome.timedOut) return `${step} melewati batas waktu`;
  const detail = outcome.stderr.trim().split("\n")[0]?.slice(0, 200) ?? "";
  return `${step} gagal${detail ? `: ${detail}` : ""}`;
}

/**
 * Memotret keadaan berkas SEKARANG menjadi sebuah pohon git (hanya objeknya; tanpa commit dan tanpa ref), memakai
 * salinan index. Index asli tidak disentuh. Dipakai untuk checkpoint dan untuk membandingkan keadaan sekarang saat rollback.
 */
export async function snapshotTree(run: GitRun, root: string, tmpDir: string): Promise<{ ok: true; tree: string } | { ok: false; message: string; timedOut: boolean }> {
  const indexCopy = join(tmpDir, "index");
  // --git-path memberi lokasi index yang benar juga untuk worktree; bisa relatif terhadap root.
  const indexPath = await run(["rev-parse", "--git-path", "index"], root);
  const realIndex = indexPath.ok ? resolve(root, indexPath.stdout.trim()) : undefined;
  if (realIndex && existsSync(realIndex) && !existsSync(indexCopy)) copyFileSync(realIndex, indexCopy);
  const env = { GIT_INDEX_FILE: indexCopy };
  const added = await run(["add", "-A"], root, env);
  if (!added.ok) return { ok: false, message: describeFailure("git add", added), timedOut: added.timedOut };
  const tree = await run(["write-tree"], root, env);
  if (!tree.ok) return { ok: false, message: describeFailure("git write-tree", tree), timedOut: tree.timedOut };
  return { ok: true, tree: tree.stdout.trim() };
}

// Bandingkan setelah symlink dan nama pendek diselesaikan (macOS: /var -> /private/var; Windows: nama 8.3 seperti
// RUNNER~1), karena git melaporkan jalur aslinya sedangkan folder home bisa ditulis dengan jalur lain.
function canonical(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}
const sameDir = (a: string, b: string) => canonical(a).toLowerCase() === canonical(b).toLowerCase();

// Nomor checkpoint: waktu sampai milidetik + penghitung (untuk yang lahir di milidetik yang sama) + acak (untuk
// beberapa daemon di satu repo). Diurutkan leksikal = diurutkan menurut waktu.
let counter = 0;
function nextId(date: Date): string {
  const stamp = date.toISOString().replace(/[-:.]/g, "");
  counter = (counter + 1) % 10_000;
  return `${stamp}-${String(counter).padStart(4, "0")}-${randomBytes(2).toString("hex")}`;
}

export type CheckpointEntry = { root: string; sessionId?: string };

export function createCheckpointService(options: CheckpointOptions = {}) {
  const keep = Math.max(1, options.keep ?? DEFAULT_KEEP);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => undefined);
  // Alasan penonaktifan dicatat SEKALI per folder, supaya log tidak penuh di tiap aksi.
  const disabledNoted = new Set<string>();
  const noteDisabled = (cwd: string, message: string) => {
    if (disabledNoted.has(cwd)) return;
    disabledNoted.add(cwd);
    log(`checkpoint dinonaktifkan untuk folder ini: ${message}`);
  };

  // ---- Daftar checkpoint: nomor -> repo dan sesi ----
  const registry = new Map<string, CheckpointEntry>();
  if (options.registryFile) {
    try {
      const raw = JSON.parse(readFileSync(options.registryFile, "utf8")) as Record<string, unknown>;
      for (const [id, entry] of Object.entries(raw)) {
        const e = entry as { root?: unknown; sessionId?: unknown };
        if (typeof e?.root === "string") registry.set(id, { root: e.root, ...(typeof e.sessionId === "string" ? { sessionId: e.sessionId } : {}) });
      }
    } catch {
      // belum ada atau rusak: mulai dari kosong
    }
  }
  const saveRegistry = () => {
    if (!options.registryFile) return;
    try {
      const tmp = `${options.registryFile}.tmp`;
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(registry)));
      renameSync(tmp, options.registryFile);
    } catch (error) {
      log(`daftar checkpoint gagal disimpan: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const remember = (id: string, entry: CheckpointEntry) => {
    registry.set(id, entry);
    // Map mengingat urutan masuk: yang pertama adalah yang paling lama.
    while (registry.size > MAX_REGISTRY) registry.delete(registry.keys().next().value as string);
    saveRegistry();
  };

  /**
   * Membuat satu checkpoint untuk repo yang memuat `cwd`. Tidak pernah melempar.
   * `sessionId` dicatat supaya rollback tahu sesi mana yang punya checkpoint ini; `timeoutMs` menggantikan batas bawaan.
   */
  async function create(cwd: string, extra: { sessionId?: string; timeoutMs?: number } = {}): Promise<CheckpointResult> {
    const started = Date.now();
    try {
      return await withGit(extra.timeoutMs ?? timeoutMs, async (run, tmpDir) => {
        const top = await run(["rev-parse", "--show-toplevel"], cwd);
        if (!top.ok) {
          if (top.code === "ENOENT") {
            noteDisabled(cwd, "git tidak terpasang");
            return { ok: false, reason: "git_missing", message: "git tidak terpasang, jadi checkpoint tidak dibuat" } as const;
          }
          if (top.timedOut) return { ok: false, reason: "timeout", message: "git terlalu lama menjawab" } as const;
          if (/not a git repository/i.test(top.stderr)) {
            noteDisabled(cwd, "folder ini bukan repo git");
            return { ok: false, reason: "not_git", message: "folder ini bukan repo git, jadi checkpoint tidak dibuat" } as const;
          }
          // Alasan lain (mis. kepemilikan folder dianggap tidak aman oleh git): jangan salah menyebutnya "bukan repo".
          return failure("git rev-parse", top);
        }
        const root = top.stdout.trim();
        // Repo yang akarnya folder home (mis. dotfiles) memuat seluruh isi home: memotretnya lambat dan menggembungkan .git.
        if (sameDir(root, options.homeDir ?? homedir())) {
          noteDisabled(cwd, "repo git berakar di folder home, terlalu luas untuk dipotret");
          return { ok: false, reason: "too_broad", message: "repo git ini berakar di folder home (terlalu luas), jadi checkpoint tidak dibuat" } as const;
        }

        const snap = await snapshotTree(run, root, tmpDir);
        if (!snap.ok) return { ok: false, reason: snap.timedOut ? "timeout" : "failed", message: snap.message } as const;

        const head = await run(["rev-parse", "--verify", "--quiet", "HEAD"], root);
        const id = nextId(now());
        const commitArgs = ["-c", "commit.gpgsign=false", "commit-tree", snap.tree, ...(head.ok ? ["-p", head.stdout.trim()] : []), "-m", `agentmon checkpoint ${id}`];
        const commit = await run(commitArgs, root, { ...IDENTITY });
        if (!commit.ok) return failure("git commit-tree", commit);

        const ref = `${CHECKPOINT_NAMESPACE}${id}`;
        const stored = await run(["update-ref", ref, commit.stdout.trim()], root);
        if (!stored.ok) return failure("git update-ref", stored);

        remember(id, { root, ...(extra.sessionId ? { sessionId: extra.sessionId } : {}) });
        await prune(root, run);
        return { ok: true, id, ref, commit: commit.stdout.trim(), root, durationMs: Date.now() - started } as const;
      });
    } catch (error) {
      return { ok: false, reason: "failed", message: error instanceof Error ? error.message : String(error) };
    }
  }

  function failure(step: string, outcome: Extract<GitOutcome, { ok: false }>): CheckpointResult {
    return { ok: false, reason: outcome.timedOut ? "timeout" : "failed", message: describeFailure(step, outcome) };
  }

  // Menghapus checkpoint lama. Hanya menyentuh ref di bawah refs/agentmon/checkpoints/.
  // Urutan: tanggal commit (yang terlama dulu), lalu nama ref sebagai pemutus seri; nama ref memuat milidetik dan
  // penghitung, jadi tetap menurun benar walau jam sistem mundur sedikit. Semua penghapusan dalam SATU perintah
  // (update-ref --stdin), sehingga memakan anggaran waktu yang sama dengan langkah lain.
  async function prune(root: string, run: GitRun): Promise<void> {
    const listed = await run(["for-each-ref", "--sort=refname", "--sort=committerdate", "--format=%(refname)", CHECKPOINT_NAMESPACE], root);
    if (!listed.ok) return;
    const refs = listed.stdout.split("\n").filter((r) => r.startsWith(CHECKPOINT_NAMESPACE));
    const old = refs.slice(0, Math.max(0, refs.length - keep));
    if (old.length === 0) return;
    await run(["update-ref", "--stdin"], root, {}, `start\n${old.map((ref) => `delete ${ref}\n`).join("")}prepare\ncommit\n`);
  }

  /** Repo dan sesi pemilik sebuah checkpoint, atau undefined bila nomor itu tidak dikenal. */
  function lookup(id: string): CheckpointEntry | undefined {
    return registry.get(id);
  }

  /**
   * Isi satu berkas pada saat checkpoint (untuk diff gabungan per giliran, #041). `relPath` relatif terhadap akar repo dengan
   * pemisah "/". Tidak pernah melempar.
   *   missing = berkas belum ada saat checkpoint (jadi berkas baru); unknown = checkpoint tidak dikenal laptop.
   */
  async function readFileAt(id: string, relPath: string, maxBytes = 1024 * 1024): Promise<ReadAtResult> {
    const entry = registry.get(id);
    if (!entry) return { kind: "unknown" };
    try {
      return await withGit(timeoutMs, async (run) => {
        const spec = `${CHECKPOINT_NAMESPACE}${id}:${relPath}`;
        const type = await run(["cat-file", "-t", spec], entry.root);
        if (!type.ok) return type.timedOut ? ({ kind: "failed" } as const) : ({ kind: "missing" } as const);
        if (type.stdout.trim() !== "blob") return { kind: "missing" } as const;
        const size = await run(["cat-file", "-s", spec], entry.root);
        if (!size.ok) return { kind: "failed" } as const;
        if (Number(size.stdout.trim()) > maxBytes) return { kind: "too_large" } as const;
        const body = await run(["cat-file", "blob", spec], entry.root);
        if (!body.ok) return { kind: "failed" } as const;
        // Git mengeluarkan byte apa adanya; teks yang bukan UTF-8 sah (atau memuat NUL) dianggap biner.
        if (body.stdout.includes(" ") || body.stdout.includes("�")) return { kind: "binary" } as const;
        return { kind: "text", text: body.stdout } as const;
      });
    } catch {
      return { kind: "failed" };
    }
  }

  return { create, lookup, readFileAt };
}

export type ReadAtResult = { kind: "text"; text: string } | { kind: "missing" } | { kind: "binary" } | { kind: "too_large" } | { kind: "unknown" } | { kind: "failed" };

export type CheckpointService = ReturnType<typeof createCheckpointService>;
