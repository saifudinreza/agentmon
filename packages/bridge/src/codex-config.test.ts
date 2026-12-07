// FILE INI: TEST konfigurasi hook Codex (#050). Bentuk hooks.json dari dokumentasi resmi Codex (BELUM diuji dengan Codex nyata).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { applyCodexHooks, buildCodexHooks, checkCodexVersion, CODEX_HOOK_EVENTS, isAgentmonCodexHook, mergeCodexHooks, parseCodexVersion, removeCodexHooks, resolveCodexDir } from "./codex-config";
import { runUninstall } from "./uninstall";

const COMMAND = 'node "C:/agentmon/agentmon-codex-hook.js"';
const userNotify = { type: "command", command: "python3 ~/.codex/hooks/notify.py", timeout: 30, statusMessage: "Notifikasi" };
const userFile = { description: "milik saya", hooks: { Stop: [{ hooks: [userNotify] }], PreToolUse: [{ matcher: "Bash", hooks: [userNotify] }] } };

const scratch = mkdtempSync(join(tmpdir(), "agentmon codex "));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
const dirOf = () => {
  const dir = join(scratch, `kasus ${++counter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

describe("penggabungan", () => {
  test("hooks.json kosong: semua event terpasang dan dikenali", () => {
    const result = mergeCodexHooks(undefined, COMMAND);
    if (!result.ok) throw new Error("harus berhasil");
    const hooks = result.file.hooks as Record<string, { hooks: unknown[] }[]>;
    expect(Object.keys(hooks).sort()).toEqual([...CODEX_HOOK_EVENTS].sort());
    expect(hooks.PreToolUse![0]!.hooks.every(isAgentmonCodexHook)).toBe(true);
  });

  test("hook notifikasi milik pengguna tidak hilang dan tetap di tempatnya", () => {
    const result = mergeCodexHooks(userFile, COMMAND);
    if (!result.ok) throw new Error("harus berhasil");
    const hooks = result.file.hooks as Record<string, unknown[]>;
    expect(result.file.description).toBe("milik saya");
    expect(hooks.Stop![0]).toEqual(userFile.hooks.Stop[0]);
    expect(hooks.PreToolUse![0]).toEqual(userFile.hooks.PreToolUse[0]);
    expect(hooks.Stop).toHaveLength(2);
  });

  test("idempoten: dijalankan dua kali tidak menggandakan dan tidak mengubah", () => {
    const first = mergeCodexHooks(userFile, COMMAND);
    if (!first.ok) throw new Error("harus berhasil");
    const second = mergeCodexHooks(first.file, COMMAND);
    if (!second.ok) throw new Error("harus berhasil");
    expect(second.changed).toBe(false);
    expect(second.file).toEqual(first.file);
    expect(second.replaced).toBe(CODEX_HOOK_EVENTS.length);
  });

  test("command tanpa penanda ditolak, bentuk aneh tidak dirusak", () => {
    expect(() => buildCodexHooks("node hook.js")).toThrow(/penanda/);
    expect(mergeCodexHooks({ hooks: { Stop: "salah" } }, COMMAND)).toMatchObject({ ok: false });
    expect(mergeCodexHooks([], COMMAND)).toMatchObject({ ok: false });
  });

  test("hook pengguna yang mirip tidak ikut dibuang", () => {
    expect(isAgentmonCodexHook({ type: "command", command: "python3 hook.py" })).toBe(false);
    expect(isAgentmonCodexHook({ type: "mcp_tool", command: COMMAND })).toBe(false);
  });
});

describe("pembuangan", () => {
  test("setelah dipasang lalu dibuang, isi pengguna kembali seperti semula", () => {
    const merged = mergeCodexHooks(userFile, COMMAND);
    if (!merged.ok) throw new Error("harus berhasil");
    const removed = removeCodexHooks(merged.file);
    if (!removed.ok) throw new Error("harus berhasil");
    expect(removed.file).toEqual(userFile);
  });

  test("hooks.json yang hanya berisi hook kita menjadi tanpa kolom hooks", () => {
    const merged = mergeCodexHooks(undefined, COMMAND);
    if (!merged.ok) throw new Error("harus berhasil");
    const removed = removeCodexHooks(merged.file);
    expect(removed).toMatchObject({ ok: true, file: {} });
  });
});

describe("berkas", () => {
  test("pasang menulis cadangan dan mempertahankan hook pengguna; buang memulihkan", () => {
    const dir = dirOf();
    writeFileSync(join(dir, "hooks.json"), JSON.stringify(userFile, null, 2));
    const installed = applyCodexHooks({ dir, mode: "install", command: COMMAND, now: () => new Date(2026, 11, 7, 10, 0, 0) });
    expect(installed.status).toBe("ok");
    expect(installed.note).toMatch(/cadangan/);
    expect(readdirSync(dir).some((n) => n.startsWith("hooks.json.agentmon-backup-"))).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "hooks.json"), "utf8")).hooks.Stop).toHaveLength(2);
    expect(applyCodexHooks({ dir, mode: "install", command: COMMAND }).status).toBe("nothing");
    const removed = applyCodexHooks({ dir, mode: "remove" });
    expect(removed.status).toBe("ok");
    expect(JSON.parse(readFileSync(join(dir, "hooks.json"), "utf8"))).toEqual(userFile);
  });

  test("dry-run tidak menulis; JSON rusak tidak disentuh; buang tanpa berkas = nothing", () => {
    const dir = dirOf();
    expect(applyCodexHooks({ dir, mode: "remove" }).status).toBe("nothing");
    expect(applyCodexHooks({ dir, mode: "install", command: COMMAND, dryRun: true }).status).toBe("ok");
    expect(existsSync(join(dir, "hooks.json"))).toBe(false);
    writeFileSync(join(dir, "hooks.json"), "{rusak");
    expect(applyCodexHooks({ dir, mode: "install", command: COMMAND }).status).toBe("failed");
    expect(readFileSync(join(dir, "hooks.json"), "utf8")).toBe("{rusak");
  });

  test("folder Codex: CODEX_HOME, override, dan path relatif ditolak", () => {
    expect(resolveCodexDir({ CODEX_HOME: join(scratch, "x") })).toEqual({ ok: true, dir: join(scratch, "x") });
    expect(resolveCodexDir({ CODEX_HOME: "relatif" }).ok).toBe(false);
    expect(resolveCodexDir({}, join(scratch, "y"))).toMatchObject({ ok: true });
  });
});

describe("versi", () => {
  test("membaca versi dari keluaran codex --version", () => {
    expect(parseCodexVersion("codex-cli 0.12.3")).toEqual([0, 12, 3]);
    expect(parseCodexVersion("tidak ada")).toBeUndefined();
  });

  test("versi lama mendapat pesan jelas; minimum tak diketahui dinyatakan jujur", () => {
    expect(checkCodexVersion("codex-cli 0.9.0", "0.10.0")).toMatchObject({ status: "too-old" });
    expect(checkCodexVersion("codex-cli 0.9.0", "0.10.0").message).toMatch(/Claude Code tetap berjalan/);
    expect(checkCodexVersion("codex-cli 0.10.0", "0.10.0").status).toBe("ok");
    expect(checkCodexVersion("codex-cli 1.0.0", "0.10.0").status).toBe("ok");
    expect(checkCodexVersion("codex-cli 0.12.3", undefined)).toMatchObject({ status: "unknown" });
    expect(checkCodexVersion(undefined, "0.10.0").status).toBe("unknown");
  });
});

describe("uninstall", () => {
  test("uninstall memulihkan hooks.json Codex dan menyentuh hanya hook AgentMon", async () => {
    const root = dirOf();
    const home = join(root, "data");
    const codexDir = join(root, "codex");
    const claudeDir = join(root, "claude");
    mkdirSync(home, { recursive: true });
    mkdirSync(codexDir, { recursive: true });
    const merged = mergeCodexHooks(userFile, COMMAND);
    if (!merged.ok) throw new Error("harus berhasil");
    writeFileSync(join(codexDir, "hooks.json"), JSON.stringify(merged.file, null, 2));
    const lines: string[] = [];
    const code = await runUninstall({
      home,
      env: {},
      out: (t) => lines.push(t),
      err: (t) => lines.push(t),
      claudeDir,
      codexDir,
      skipRelay: true,
      portOpen: async () => false,
      autostart: { platform: "linux", exec: async () => ({ code: 0, stdout: "", stderr: "" }), homeDir: root },
    });
    expect(code).toBe(0);
    expect(lines.join("\n")).toMatch(/Hook Codex: 4 hook AgentMon dibuang/);
    expect(JSON.parse(readFileSync(join(codexDir, "hooks.json"), "utf8"))).toEqual(userFile);
  });
});
