// =====================================================================================
// FILE INI: konfigurasi hook Codex (issue #050): menggabungkan, membuang, dan memeriksa versi.
// =====================================================================================
//
// STATUS: BELUM TERBUKTI dengan Codex nyata (lihat docs/hooks-codex.md). Bentuk `hooks.json` ditulis dari dokumentasi resmi.
// Berbeda dari Claude Code, Codex hanya mengenal hook `command`, jadi hook kita memanggil sebuah program kecil yang BELUM ada
// (program hook command + rute daemon Codex). Karena itu fungsi di sini belum dipasang ke perintah `setup`: yang sudah dipakai
// perintah `uninstall` hanyalah PEMBUANGAN, yang aman walau tidak ada yang terpasang.
//
// Prinsip yang sama dengan setup Claude Code: hook milik pengguna (mis. notifikasi) tidak pernah hilang, penulisan atomik dengan
// cadangan, idempoten. Hook kita dikenali dari PENANDA di dalam string command, bukan kolom tambahan.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { detectFormat, serialize, SettingsWriteError, stampOf, writeSettings } from "./setup";

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** Penanda yang selalu ada di command hook AgentMon untuk Codex. */
export const CODEX_HOOK_MARKER = "agentmon-codex-hook";

/** Event yang dipetakan adapter Codex (#049). */
export const CODEX_HOOK_EVENTS = ["PreToolUse", "PermissionRequest", "PostToolUse", "Stop"] as const;

/** Dokumentasi Codex tidak menyebut versi minimum yang mendukung hook (dibaca 7 Desember 2026). Isi bila sudah diketahui. */
export const MIN_CODEX_VERSION: string | undefined = undefined;

const DECISION_TIMEOUT = 600;
const OBSERVE_TIMEOUT = 10;

export type CodexHook = { type: "command"; command: string; timeout: number; statusMessage?: string };
export type CodexHookGroup = { matcher?: string; hooks: CodexHook[] };

/** Command wajib memuat penanda supaya dikenali saat setup ulang dan uninstall. */
export function buildCodexHooks(command: string): Record<(typeof CODEX_HOOK_EVENTS)[number], CodexHookGroup[]> {
  if (!command.includes(CODEX_HOOK_MARKER)) throw new Error(`Command hook Codex harus memuat penanda "${CODEX_HOOK_MARKER}"`);
  const entry = (event: (typeof CODEX_HOOK_EVENTS)[number]): CodexHookGroup[] => [
    { hooks: [{ type: "command", command, timeout: event === "PreToolUse" || event === "PermissionRequest" ? DECISION_TIMEOUT : OBSERVE_TIMEOUT }] },
  ];
  return Object.fromEntries(CODEX_HOOK_EVENTS.map((event) => [event, entry(event)])) as ReturnType<typeof buildCodexHooks>;
}

export function isAgentmonCodexHook(hook: unknown): boolean {
  return isObject(hook) && hook.type === "command" && typeof hook.command === "string" && hook.command.includes(CODEX_HOOK_MARKER);
}

export type CodexMerge = { ok: true; file: Json; changed: boolean; replaced: number } | { ok: false; reason: string };

function parseHooks(existing: unknown): { root: Json; hooks: Json } | { error: string } {
  if (existing === undefined) return { root: {}, hooks: {} };
  if (!isObject(existing)) return { error: "isi hooks.json bukan objek JSON" };
  if (existing.hooks === undefined) return { root: existing, hooks: {} };
  if (!isObject(existing.hooks)) return { error: 'kolom "hooks" di hooks.json bukan objek' };
  return { root: existing, hooks: existing.hooks };
}

/** Membuang hook kita dari semua event; yang bukan milik kita (termasuk bentuk tak dikenal) dibiarkan. */
function strip(hooks: Json): { hooks: Json; removed: Record<string, number> } | { error: string } {
  const out: Json = {};
  const removed: Record<string, number> = {};
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) return { error: `hooks.${event} bukan daftar` };
    const kept: unknown[] = [];
    for (const group of groups) {
      if (!isObject(group) || !Array.isArray(group.hooks)) {
        kept.push(group);
        continue;
      }
      const remaining = group.hooks.filter((h) => !isAgentmonCodexHook(h));
      const dropped = group.hooks.length - remaining.length;
      if (dropped > 0) removed[event] = (removed[event] ?? 0) + dropped;
      if (dropped === 0) kept.push(group);
      else if (remaining.length > 0) kept.push({ ...group, hooks: remaining });
    }
    if (kept.length > 0) out[event] = kept;
  }
  return { hooks: out, removed };
}

/** Menggabungkan hook AgentMon ke isi hooks.json yang ada. Idempoten; konfigurasi pengguna tetap utuh. */
export function mergeCodexHooks(existing: unknown, command: string): CodexMerge {
  const parsed = parseHooks(existing);
  if ("error" in parsed) return { ok: false, reason: parsed.error };
  const stripped = strip(parsed.hooks);
  if ("error" in stripped) return { ok: false, reason: stripped.error };
  const ours = buildCodexHooks(command);
  const replaced = Object.values(stripped.removed).reduce((n, c) => n + c, 0);
  const merged: Json = { ...stripped.hooks };
  for (const event of CODEX_HOOK_EVENTS) merged[event] = [...(Array.isArray(merged[event]) ? (merged[event] as unknown[]) : []), ...ours[event]];
  const file: Json = { ...parsed.root, hooks: merged };
  return { ok: true, file, changed: JSON.stringify(file) !== JSON.stringify(existing ?? {}), replaced };
}

/** Kebalikannya: hanya membuang hook AgentMon. */
export function removeCodexHooks(existing: unknown): CodexMerge {
  const parsed = parseHooks(existing);
  if ("error" in parsed) return { ok: false, reason: parsed.error };
  const stripped = strip(parsed.hooks);
  if ("error" in stripped) return { ok: false, reason: stripped.error };
  const file: Json = { ...parsed.root };
  if (Object.keys(stripped.hooks).length > 0) file.hooks = stripped.hooks;
  else delete file.hooks;
  const replaced = Object.values(stripped.removed).reduce((n, c) => n + c, 0);
  return { ok: true, file, changed: JSON.stringify(file) !== JSON.stringify(existing ?? {}), replaced };
}

// ---- Folder dan versi ------------------------------------------------------------------------------------------------------

/** `$CODEX_HOME` atau `~/.codex`. Wajib absolut (path relatif bisa jatuh ke dalam repo proyek). */
export function resolveCodexDir(env: Record<string, string | undefined>, override?: string): { ok: true; dir: string } | { ok: false; message: string } {
  const requested = override ?? (env.CODEX_HOME?.trim() || join(homedir(), ".codex"));
  if (!isAbsolute(requested)) return { ok: false, message: `Folder Codex harus berupa path absolut (diterima: ${requested}).` };
  return { ok: true, dir: resolve(requested) };
}

/** Mengambil "0.12.3" dari keluaran `codex --version` (mis. "codex-cli 0.12.3"). */
export function parseCodexVersion(text: string): [number, number, number] | undefined {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(text);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

export type VersionCheck = { status: "ok" | "too-old" | "unknown"; message: string };

export function checkCodexVersion(versionText: string | undefined, minimum: string | undefined = MIN_CODEX_VERSION): VersionCheck {
  const found = versionText === undefined ? undefined : parseCodexVersion(versionText);
  if (!found) return { status: "unknown", message: "Versi Codex tidak terbaca. Hook Codex dilewati; setup Claude Code tidak terpengaruh." };
  if (minimum === undefined) return { status: "unknown", message: `Codex ${found.join(".")} terdeteksi, tetapi versi minimum yang mendukung hook belum diketahui (dokumentasi tidak menyebutnya). Pastikan hook aktif lewat /hooks.` };
  const need = parseCodexVersion(minimum)!;
  const older = found[0] !== need[0] ? found[0] < need[0] : found[1] !== need[1] ? found[1] < need[1] : found[2] < need[2];
  return older
    ? { status: "too-old", message: `Codex ${found.join(".")} terlalu lama untuk hook (butuh ${minimum} atau lebih baru). Perbarui Codex; setup Claude Code tetap berjalan.` }
    : { status: "ok", message: `Codex ${found.join(".")} didukung.` };
}

/** Langkah yang harus dilakukan pengguna sesudah hook ditulis: Codex melewati hook yang belum dipercaya, diam-diam. */
export const CODEX_TRUST_GUIDE = [
  "Codex melewati diam-diam hook yang belum dipercaya, jadi satu langkah lagi:",
  "  1. Buka Codex, lalu ketik /hooks.",
  "  2. Tinjau hook AgentMon (command berisi 'agentmon-codex-hook'), lalu pilih trust.",
  "  3. Bila hook berubah (mis. setelah update AgentMon), ulangi langkah ini: trust terikat ke hash hook.",
];

// ---- Berkas ------------------------------------------------------------------------------------------------------------------

export type CodexFileResult = { status: "ok" | "nothing" | "failed"; note: string };

/** Hooks.json di folder Codex diperbarui. `mode` "remove" membuang hook kita; "install" menggabungkannya. */
export function applyCodexHooks(options: { dir: string; mode: "install" | "remove"; command?: string; dryRun?: boolean; now?: () => Date }): CodexFileResult {
  const file = join(options.dir, "hooks.json");
  let text = "";
  let existing: unknown;
  if (existsSync(file)) {
    try {
      text = readFileSync(file, "utf8");
      const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
      existing = body.trim() === "" ? undefined : JSON.parse(body);
    } catch {
      return { status: "failed", note: `hooks.json Codex tidak terbaca atau bukan JSON yang sah (${file}); tidak diubah` };
    }
  } else if (options.mode === "remove") return { status: "nothing", note: "tidak ada hooks.json Codex, jadi tidak ada hook AgentMon" };

  const result = options.mode === "install" ? mergeCodexHooks(existing, options.command ?? "") : removeCodexHooks(existing);
  if (!result.ok) return { status: "failed", note: `hooks.json Codex tidak dikenali (${result.reason}); tidak diubah` };
  if (options.mode === "remove" && result.replaced === 0) return { status: "nothing", note: "tidak ada hook AgentMon di hooks.json Codex" };
  if (!result.changed) return { status: "nothing", note: "hook AgentMon di Codex sudah mutakhir" };
  if (options.dryRun) return { status: "ok", note: `AKAN ${options.mode === "install" ? "memasang" : "membuang"} hook AgentMon di ${file}` };
  try {
    const stamp = stampOf((options.now ?? (() => new Date()))());
    const outcome = writeSettings(file, serialize(result.file, existing === undefined ? { indent: 2, eol: "\n", bom: false, finalNewline: true } : detectFormat(text)), stamp, existsSync(file) ? text : undefined);
    return { status: "ok", note: `${options.mode === "install" ? "hook AgentMon dipasang" : `${result.replaced} hook AgentMon dibuang`} di ${outcome.target}; hook Anda yang lain tidak disentuh${outcome.backup ? ` (cadangan: ${outcome.backup})` : ""}` };
  } catch (error) {
    return { status: "failed", note: error instanceof SettingsWriteError ? error.message : `gagal menulis hooks.json Codex: ${error instanceof Error ? error.message.replace(/[0-9a-f]{64}/gi, "***") : "galat"}` };
  }
}
