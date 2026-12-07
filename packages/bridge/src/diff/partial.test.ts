// FILE INI: TEST terima sebagian (#039). Berkas sungguhan di folder sementara. Yang dijaga: hasil file SAMA PERSIS dengan pilihan pengguna (banyak hunk, akhir baris
// Windows, tanpa enter di akhir), berkas atau usulan yang berubah selama menunggu membatalkan keputusan, keputusan yang tidak pas ditolak, dan catatan untuk agent.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FileDiff, HunkDecision } from "@agentmon/shared";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { composePartial, partialNotice } from "./partial";
import { computeToolDiff } from "./tool";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "agentmon partial "));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const lines = (count: number, prefix = "baris") => Array.from({ length: count }, (_, i) => `${prefix} ${i + 1}`);
const file = (name: string, content: string) => {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};

/** Mengubah baris tertentu (nomor mulai 1). */
const change = (source: string[], edits: Record<number, string>) => source.map((text, i) => edits[i + 1] ?? text);

async function diffOf(toolName: string, toolInput: Record<string, unknown>): Promise<FileDiff> {
  const diff = await computeToolDiff({ toolName, toolInput, cwd: dir });
  if (!diff) throw new Error("diff tidak terhitung");
  return diff;
}
const hunksOf = (diff: FileDiff) => (diff.change.type === "text" ? diff.change.hunks : []);
const decide = (diff: FileDiff, approve: string[], comments: Record<string, string> = {}): HunkDecision[] =>
  hunksOf(diff).map((h) => ({ hunkId: h.id, decision: approve.includes(h.id) ? "approve" : "reject", ...(comments[h.id] ? { comment: comments[h.id] } : {}) }));

/** Menerapkan input baru sebagai Claude Code (Write: tulis isi; Edit: ganti satu kemunculan) dan mengembalikan isi berkas. */
function applyLikeClaude(toolName: string, input: Record<string, unknown>, path: string): string {
  const before = readFileSync(path, "utf8");
  if (toolName === "Write") return String(input.content);
  const eol = before.includes("\r\n") ? "\r\n" : "\n";
  const lf = before.replace(/\r\n/g, "\n");
  const edit = toolName === "Edit" ? input : (input.edits as Array<Record<string, unknown>>)[0];
  const next = lf.replace(String(edit?.old_string), () => String(edit?.new_string));
  return eol === "\r\n" ? next.replace(/\n/g, "\r\n") : next;
}

describe("Write: terima sebagian", () => {
  test("tiga hunk jauh: terima pertama dan ketiga, tolak kedua -> isi persis pilihan", async () => {
    const old = lines(40);
    const path = file("a.txt", `${old.join("\n")}\n`);
    const proposed = change(old, { 2: "BARU 2", 20: "BARU 20", 38: "BARU 38" });
    const input = { file_path: path, content: `${proposed.join("\n")}\n` };
    const diff = await diffOf("Write", input);
    expect(hunksOf(diff)).toHaveLength(3);
    const plan = await composePartial({ toolName: "Write", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, ["h1", "h3"]) });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.updatedInput.content).toBe(`${change(old, { 2: "BARU 2", 38: "BARU 38" }).join("\n")}\n`);
    expect(plan.updatedInput.file_path).toBe(path);
    expect(plan.approved).toBe(2);
    expect(plan.rejected.map((r) => r.hunkId)).toEqual(["h2"]);
  });

  test("banyak hunk (10): semua kombinasi pilihan selang-seling menghasilkan isi yang tepat", async () => {
    const old = lines(200);
    const path = file("b.txt", `${old.join("\n")}\n`);
    const edits = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [10 + i * 20, `UBAH ${i}`]));
    const input = { file_path: path, content: `${change(old, edits).join("\n")}\n` };
    const diff = await diffOf("Write", input);
    expect(hunksOf(diff)).toHaveLength(10);
    const approve = hunksOf(diff).filter((_, i) => i % 2 === 0).map((h) => h.id);
    const plan = await composePartial({ toolName: "Write", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, approve) });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const chosen = Object.fromEntries(Object.entries(edits).filter((_, i) => i % 2 === 0));
    expect(plan.updatedInput.content).toBe(`${change(old, chosen).join("\n")}\n`);
  });

  test("akhir baris Windows (CRLF): isi akhir tetap CRLF di semua baris", async () => {
    const old = lines(40);
    const path = file("c.txt", `${old.join("\r\n")}\r\n`);
    const input = { file_path: path, content: `${change(old, { 3: "BARU 3", 35: "BARU 35" }).join("\r\n")}\r\n` };
    const diff = await diffOf("Write", input);
    const plan = await composePartial({ toolName: "Write", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, ["h2"]) });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.updatedInput.content).toBe(`${change(old, { 35: "BARU 35" }).join("\r\n")}\r\n`);
    expect(String(plan.updatedInput.content)).not.toMatch(/[^\r]\n/);
  });

  test("berkas tanpa enter di akhir tetap tanpa enter bila hunk terakhir ditolak", async () => {
    const old = lines(40);
    const path = file("d.txt", old.join("\n"));
    const input = { file_path: path, content: change(old, { 3: "BARU 3", 40: "BARU 40" }).join("\n") };
    const diff = await diffOf("Write", input);
    const plan = await composePartial({ toolName: "Write", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, ["h1"]) });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.updatedInput.content).toBe(change(old, { 3: "BARU 3" }).join("\n"));
  });
});

describe("Edit dan MultiEdit: terima sebagian lewat satu edit sempit yang dibuktikan", () => {
  test("Edit yang menyentuh dua tempat: terima satu, hasil penerapan persis pilihan", async () => {
    const old = lines(40);
    const path = file("e.txt", `${old.join("\n")}\n`);
    const input = { file_path: path, old_string: old.join("\n"), new_string: change(old, { 3: "BARU 3", 35: "BARU 35" }).join("\n") };
    const diff = await diffOf("Edit", input);
    expect(hunksOf(diff)).toHaveLength(2);
    const plan = await composePartial({ toolName: "Edit", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, ["h2"]) });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.updatedInput.replace_all).toBe(false);
    expect(applyLikeClaude("Edit", plan.updatedInput, path)).toBe(`${change(old, { 35: "BARU 35" }).join("\n")}\n`);
  });

  test("Edit pada berkas CRLF: hasil tetap CRLF dan sama persis", async () => {
    const old = lines(40);
    const path = file("f.txt", `${old.join("\r\n")}\r\n`);
    const input = { file_path: path, old_string: old.join("\n"), new_string: change(old, { 3: "BARU 3", 35: "BARU 35" }).join("\n") };
    const diff = await diffOf("Edit", input);
    const plan = await composePartial({ toolName: "Edit", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, ["h1"]) });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(applyLikeClaude("Edit", plan.updatedInput, path)).toBe(`${change(old, { 3: "BARU 3" }).join("\r\n")}\r\n`);
  });

  test("MultiEdit: input baru berbentuk satu edit dalam daftar edits", async () => {
    const old = Array.from({ length: 40 }, (_, i) => `baris ${String(i + 1).padStart(2, "0")}`);
    const path = file("g.txt", `${old.join("\n")}\n`);
    const input = {
      file_path: path,
      edits: [
        { old_string: "baris 03", new_string: "BARU 3" },
        { old_string: "baris 35", new_string: "BARU 35" },
      ],
    };
    const diff = await diffOf("MultiEdit", input);
    expect(hunksOf(diff)).toHaveLength(2);
    const plan = await composePartial({ toolName: "MultiEdit", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, ["h1"]) });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(Array.isArray(plan.updatedInput.edits)).toBe(true);
    expect(applyLikeClaude("MultiEdit", plan.updatedInput, path)).toBe(`${change(old, { 3: "BARU 3" }).join("\n")}\n`);
  });

  test("baris yang berulang: edit diberi konteks sampai teks yang dicari tunggal", async () => {
    const old = Array.from({ length: 40 }, (_, i) => ((i + 1) % 5 === 0 ? "}" : `baris ${i + 1}`)); // baris "}" berulang
    const path = file("h.txt", `${old.join("\n")}\n`);
    const proposed = change(old, { 5: "BEDA 5", 35: "BEDA 35" });
    const input = { file_path: path, old_string: old.join("\n"), new_string: proposed.join("\n") };
    const diff = await diffOf("Edit", input);
    const plan = await composePartial({ toolName: "Edit", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, ["h2"]) });
    expect(plan).toMatchObject({ ok: true });
    if (!plan.ok) return;
    expect(applyLikeClaude("Edit", plan.updatedInput, path)).toBe(`${change(old, { 35: "BEDA 35" }).join("\n")}\n`);
  });
});

describe("pengaman", () => {
  const setup = async () => {
    const old = lines(40);
    const path = file("p.txt", `${old.join("\n")}\n`);
    const input = { file_path: path, content: `${change(old, { 3: "BARU 3", 35: "BARU 35" }).join("\n")}\n` };
    return { old, path, input, diff: await diffOf("Write", input) };
  };

  test("berkas berubah selama menunggu: ditolak 'changed' (kembali ke alur izin normal)", async () => {
    const { path, input, diff } = await setup();
    writeFileSync(path, `${lines(40, "diubah orang lain").join("\n")}\n`);
    const plan = await composePartial({ toolName: "Write", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, ["h1"]) });
    expect(plan).toMatchObject({ ok: false, reason: "changed" });
  });

  test("berkas dihapus selama menunggu: 'changed'", async () => {
    const { path, input, diff } = await setup();
    rmSync(path);
    expect(await composePartial({ toolName: "Write", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, ["h1"]) })).toMatchObject({ ok: false, reason: "changed" });
  });

  test("keputusan tidak mencakup semua hunk, hunk tak dikenal, atau ganda: 'invalid_decisions'", async () => {
    const { input, diff } = await setup();
    const run = (decisions: HunkDecision[]) => composePartial({ toolName: "Write", toolInput: input, cwd: dir, original: diff, decisions });
    expect(await run([{ hunkId: "h1", decision: "approve" }])).toMatchObject({ ok: false, reason: "invalid_decisions" });
    expect(await run([{ hunkId: "h1", decision: "approve" }, { hunkId: "h9", decision: "reject" }])).toMatchObject({ ok: false, reason: "invalid_decisions" });
    expect(await run([{ hunkId: "h1", decision: "approve" }, { hunkId: "h1", decision: "reject" }])).toMatchObject({ ok: false, reason: "invalid_decisions" });
  });

  test("semua diterima atau semua ditolak bukan terima sebagian: 'invalid_decisions'", async () => {
    const { input, diff } = await setup();
    expect(await composePartial({ toolName: "Write", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, ["h1", "h2"]) })).toMatchObject({ ok: false, reason: "invalid_decisions" });
    expect(await composePartial({ toolName: "Write", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, []) })).toMatchObject({ ok: false, reason: "invalid_decisions" });
  });

  test("diff bukan teks (tidak ada hunk): 'invalid_decisions'", async () => {
    const { input, diff } = await setup();
    const binary: FileDiff = { ...diff, change: { type: "binary", isNew: false } };
    expect(await composePartial({ toolName: "Write", toolInput: input, cwd: dir, original: binary, decisions: [] })).toMatchObject({ ok: false, reason: "invalid_decisions" });
  });

  test("akhir baris campuran: 'unsupported' (tidak ditebak)", async () => {
    const old = lines(40);
    const path = file("m.txt", `${old.slice(0, 20).join("\r\n")}\r\n${old.slice(20).join("\n")}\n`);
    const input = { file_path: path, content: `${change(old, { 3: "BARU 3", 35: "BARU 35" }).join("\n")}\n` };
    const diff = await diffOf("Write", input);
    const plan = await composePartial({ toolName: "Write", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, ["h1"]) });
    expect(plan).toMatchObject({ ok: false, reason: "unsupported" });
  });

  test("komposisi tidak pernah menulis ke berkas", async () => {
    const { path, input, diff } = await setup();
    const before = readFileSync(path, "utf8");
    await composePartial({ toolName: "Write", toolInput: input, cwd: dir, original: diff, decisions: decide(diff, ["h1"]) });
    expect(readFileSync(path, "utf8")).toBe(before);
  });
});

describe("partialNotice (catatan untuk agent)", () => {
  const rejected = [{ hunkId: "h2", oldStart: 35, oldLines: 1, comment: "jangan ubah nama ini", removed: ["baris 35"], added: ["BARU 35"] }];

  test("sebagian diterapkan: menyebut yang ditolak, isinya, komentar, dan jangan berasumsi", () => {
    const text = partialNotice("src/a.ts", rejected, { applied: true, approved: 1 });
    expect(text).toContain("SEBAGIAN");
    expect(text).toContain("TIDAK ada di berkas");
    expect(text).toContain("baris 35");
    expect(text).toContain('komentar pengguna: "jangan ubah nama ini"');
    expect(text).toContain("- baris 35");
    expect(text).toContain("+ BARU 35");
  });

  test("cadangan (tolak utuh): menyebut tidak ada yang diterapkan", () => {
    expect(partialNotice("src/a.ts", rejected, { applied: false, approved: 1 })).toContain("Tidak ada yang diterapkan");
  });

  test("karakter kontrol dan teks sangat panjang dibersihkan dan dipotong", () => {
    const ugly = [{ hunkId: "h1", oldStart: 1, oldLines: 1, comment: `a\u001b[31mb${"x".repeat(2000)}`, removed: [], added: [] }];
    const text = partialNotice("src/a.ts", ugly, { applied: true, approved: 1 });
    expect(text).not.toContain("\u001b");
    expect(text.length).toBeLessThan(4100);
  });
});
