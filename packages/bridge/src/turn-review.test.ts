// FILE INI: TEST review per giliran (#041): jendela umpan balik, pencegah loop, pembersihan teks, dan diff gabungan dari checkpoint sungguhan.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createCheckpointService } from "./checkpoint";
import { cleanFeedback, createTurnReviews } from "./turn-review";

vi.setConfig({ testTimeout: 60_000 });
const COMMAND_ID = "11111111-1111-4111-8111-111111111111";

describe("jendela umpan balik", () => {
  test("umpan balik yang datang saat jendela terbuka dikembalikan oleh wait", async () => {
    const reviews = createTurnReviews();
    const turn = reviews.open({ sessionId: "s1", cwd: "/p", files: ["/p/a.ts"] });
    const waiting = reviews.wait(turn.turnId, 5000);
    expect(reviews.feedback(turn.turnId, "  perbaiki nama fungsi  ")).toBe("queued");
    expect(await waiting).toBe("perbaiki nama fungsi");
  });

  test("hanya SATU umpan balik per jendela; yang kedua dan yang terlambat dijawab expired", async () => {
    const reviews = createTurnReviews();
    const turn = reviews.open({ sessionId: "s1", cwd: "/p", files: ["/p/a.ts"] });
    const waiting = reviews.wait(turn.turnId, 5000);
    expect(reviews.feedback(turn.turnId, "satu")).toBe("queued");
    expect(reviews.feedback(turn.turnId, "dua")).toBe("expired");
    expect(await waiting).toBe("satu");
  });

  test("jendela habis: undefined, dan umpan balik sesudahnya expired", async () => {
    const reviews = createTurnReviews();
    const turn = reviews.open({ sessionId: "s1", cwd: "/p", files: ["/p/a.ts"] });
    expect(await reviews.wait(turn.turnId, 20)).toBeUndefined();
    expect(reviews.feedback(turn.turnId, "terlambat")).toBe("expired");
  });

  test("giliran tidak dikenal dan umpan balik kosong", () => {
    const reviews = createTurnReviews();
    expect(reviews.feedback("tidak-ada", "x")).toBe("unknown");
    const turn = reviews.open({ sessionId: "s1", cwd: "/p", files: ["/p/a.ts"] });
    expect(reviews.feedback(turn.turnId, " ​‮ ")).toBe("invalid");
  });

  test("release menutup jendela sesi itu saja", async () => {
    const reviews = createTurnReviews();
    const a = reviews.open({ sessionId: "s1", cwd: "/p", files: ["/p/a.ts"] });
    const b = reviews.open({ sessionId: "s2", cwd: "/p", files: ["/p/b.ts"] });
    const waitA = reviews.wait(a.turnId, 5000);
    const waitB = reviews.wait(b.turnId, 5000);
    reviews.release("s1");
    expect(await waitA).toBeUndefined();
    expect(reviews.feedback(b.turnId, "tetap")).toBe("queued");
    expect(await waitB).toBe("tetap");
  });

  test("pencegah loop: sesi yang baru dilanjutkan tidak boleh dibuka jendela lagi sampai resetSession", async () => {
    const reviews = createTurnReviews();
    const turn = reviews.open({ sessionId: "s1", cwd: "/p", files: ["/p/a.ts"] });
    const waiting = reviews.wait(turn.turnId, 5000);
    reviews.feedback(turn.turnId, "lanjut");
    await waiting;
    expect(reviews.canOpenWindow("s1")).toBe(false);
    expect(reviews.canOpenWindow("s2")).toBe(true);
    reviews.resetSession("s1");
    expect(reviews.canOpenWindow("s1")).toBe(true);
  });

  test("ingatan giliran dibatasi: giliran paling lama dilupakan", () => {
    const reviews = createTurnReviews();
    const first = reviews.open({ sessionId: "s", cwd: "/p", files: ["/p/a.ts"] });
    for (let i = 0; i < 150; i++) reviews.open({ sessionId: "s", cwd: "/p", files: ["/p/a.ts"] });
    expect(reviews.get(first.turnId)).toBeUndefined();
    expect(reviews.feedback(first.turnId, "x")).toBe("unknown");
  });
});

describe("pembersihan umpan balik (dibaca agent dan masuk log)", () => {
  test("membuang karakter kontrol dan pembalik arah tulisan, mempertahankan baris baru, dan memotong panjang", () => {
    expect(cleanFeedback("a\u0000b‮c​d\r\ne\u0007")).toBe("abcd\ne");
    expect(cleanFeedback("x".repeat(5000))).toHaveLength(2000);
  });
});

describe("perintah dari HP", () => {
  test("turn.feedback: balasan memuat hasil; isi umpan balik tidak dikembalikan", async () => {
    const reviews = createTurnReviews();
    const turn = reviews.open({ sessionId: "s1", cwd: "/p", files: ["/p/a.ts"] });
    const waiting = reviews.wait(turn.turnId, 5000);
    const reply = await reviews.handle({ type: "turn.feedback", commandId: COMMAND_ID, turnId: turn.turnId, text: "rahasia kecil" });
    expect(reply).toEqual({ type: "turn.feedback.result", commandId: COMMAND_ID, turnId: turn.turnId, outcome: "queued" });
    expect(await waiting).toBe("rahasia kecil");
  });

  test("isi tidak sah (terlalu panjang, bukan teks): invalid; perintah lain diabaikan (undefined)", async () => {
    const reviews = createTurnReviews();
    expect(await reviews.handle({ type: "turn.feedback", commandId: COMMAND_ID, turnId: "t", text: "x".repeat(2001) })).toMatchObject({ outcome: "invalid" });
    expect(await reviews.handle({ type: "turn.feedback", commandId: COMMAND_ID, turnId: "t", text: 5 })).toMatchObject({ outcome: "invalid" });
    expect(await reviews.handle({ type: "turn.feedback", turnId: "t", text: "x" })).toBeUndefined(); // tanpa nomor perintah tidak ada yang bisa dibalas
    expect(await reviews.handle({ type: "rollback.preview" })).toBeUndefined();
  });
});

describe("diff gabungan dari checkpoint", () => {
  let dir: string;
  const originalCeiling = process.env.GIT_CEILING_DIRECTORIES;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "agentmon-turntest-"));
    process.env.GIT_CEILING_DIRECTORIES = tmpdir();
  });
  afterEach(() => {
    if (originalCeiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = originalCeiling;
    rmSync(dir, { recursive: true, force: true });
  });
  const git = (args: string[]) => {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  };
  const write = (name: string, content: string | Buffer) => {
    const full = join(dir, name);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content);
    return full;
  };
  async function setup() {
    git(["init", "-q", "-b", "main"]);
    git(["config", "user.name", "Penguji"]);
    git(["config", "user.email", "p@contoh.com"]);
    git(["config", "core.autocrlf", "false"]);
    const lines = Array.from({ length: 30 }, (_, i) => `baris ${i + 1}`);
    write("a.txt", `${lines.join("\n")}\n`);
    write("bin.dat", Buffer.from([1, 2, 0, 3]));
    git(["add", "."]);
    git(["commit", "-q", "-m", "awal"]);
    const checkpoints = createCheckpointService({});
    const cp = await checkpoints.create(dir, { sessionId: "s1" });
    if (!cp.ok) throw new Error(cp.message);
    const reviews = createTurnReviews({ checkpoints });
    return { reviews, checkpoints, cp, lines };
  }
  const diffOf = (reviews: ReturnType<typeof createTurnReviews>, turnId: string, path: string) => reviews.handle({ type: "turn.diff", commandId: COMMAND_ID, turnId, path });

  test("gabungan SEMUA perubahan sejak titik awal giliran, meski dilakukan lewat beberapa aksi", async () => {
    const { reviews, cp, lines } = await setup();
    const path = write("a.txt", `${lines.map((l, i) => (i === 2 ? "BARU 3" : i === 25 ? "BARU 26" : l)).join("\n")}\n`);
    const turn = reviews.open({ sessionId: "s1", cwd: dir, files: [path], checkpointId: cp.id });
    const reply = (await diffOf(reviews, turn.turnId, path)) as { outcome: string; diff: { change: { type: string; hunks: unknown[]; added: number; removed: number } } };
    expect(reply.outcome).toBe("ok");
    expect(reply.diff.change).toMatchObject({ type: "text", added: 2, removed: 2 });
    expect(reply.diff.change.hunks).toHaveLength(2);
  });

  test("berkas baru (belum ada saat checkpoint) dilaporkan sebagai berkas baru", async () => {
    const { reviews, cp } = await setup();
    const path = write("baru.ts", "const a = 1;\n");
    const turn = reviews.open({ sessionId: "s1", cwd: dir, files: [path], checkpointId: cp.id });
    const reply = (await diffOf(reviews, turn.turnId, path)) as { diff: { change: Record<string, unknown> } };
    expect(reply.diff.change).toMatchObject({ type: "text", isNew: true, added: 1, removed: 0 });
  });

  test("berkas yang dihapus sepanjang giliran: semua barisnya dihitung terhapus", async () => {
    const { reviews, cp } = await setup();
    const path = join(dir, "a.txt");
    rmSync(path);
    const turn = reviews.open({ sessionId: "s1", cwd: dir, files: [path], checkpointId: cp.id });
    const reply = (await diffOf(reviews, turn.turnId, path)) as { diff: { change: Record<string, unknown> } };
    expect(reply.diff.change).toMatchObject({ type: "text", isNew: false, added: 0, removed: 30 });
  });

  test("tidak berubah dibanding titik awal: unchanged; berkas biner: tanpa isi", async () => {
    const { reviews, cp } = await setup();
    const same = join(dir, "a.txt");
    const bin = write("bin.dat", Buffer.from([9, 0, 9]));
    const turn = reviews.open({ sessionId: "s1", cwd: dir, files: [same, bin], checkpointId: cp.id });
    expect(((await diffOf(reviews, turn.turnId, same)) as { diff: { change: { type: string } } }).diff.change.type).toBe("unchanged");
    expect(((await diffOf(reviews, turn.turnId, bin)) as { diff: { change: { type: string } } }).diff.change.type).toBe("binary");
  });

  test("hanya berkas yang tercatat di giliran itu: berkas lain atau di luar repo ditolak", async () => {
    const { reviews, cp } = await setup();
    const inTurn = join(dir, "a.txt");
    const turn = reviews.open({ sessionId: "s1", cwd: dir, files: [inTurn], checkpointId: cp.id });
    expect(await diffOf(reviews, turn.turnId, join(dir, "bin.dat"))).toMatchObject({ outcome: "unavailable", reason: "not_in_turn" });
    const outside = join(tmpdir(), "di-luar.txt");
    const turn2 = reviews.open({ sessionId: "s1", cwd: dir, files: [outside], checkpointId: cp.id });
    expect(await diffOf(reviews, turn2.turnId, outside)).toMatchObject({ outcome: "unavailable", reason: "unsafe_path" });
  });

  test("tanpa checkpoint atau giliran tidak dikenal: dijelaskan, tidak melempar", async () => {
    const { reviews } = await setup();
    const turn = reviews.open({ sessionId: "s1", cwd: dir, files: [join(dir, "a.txt")] });
    expect(await diffOf(reviews, turn.turnId, join(dir, "a.txt"))).toMatchObject({ outcome: "unavailable", reason: "no_checkpoint" });
    expect(await diffOf(reviews, "tidak-ada", join(dir, "a.txt"))).toMatchObject({ outcome: "unavailable", reason: "unknown_turn" });
  });
});
