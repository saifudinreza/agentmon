// FILE INI: TEST petugas segel di laptop (issue #033 bagian D). HP disimulasikan dengan pustaka kripto yang sama seperti PWA.
// Yang dijaga: event tersegel dan terverifikasi di HP, gagal menyegel = melempar (bukan polos), perintah polos ditolak saat E2E aktif,
// perintah palsu / HP dicabut / HP asing / diputar ulang (tahan restart) / izin tak dikenal / kedaluwarsa / H beda / terpotong ditolak,
// balasan tersegel dan bertanda tangan laptop, dan berkas kunci rusak = gagal tertutup.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { Envelope } from "@agentmon/shared";
import {
  approvalHash,
  fromB64,
  generateKxKeyPair,
  generateSignKeyPair,
  loadSodium,
  openEvent,
  openSigned,
  phoneSessionKeys,
  sealSigned,
  toB64,
  utf8,
  type Sodium,
} from "@agentmon/shared/crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createDaemonE2e } from "./e2e-daemon";
import { E2E_FILE, loadOrCreateE2e, markDeviceRevoked, saveE2e, trustDevice } from "./e2e-store";
import type { Logger } from "./logger";

let s: Sodium;
let root: string;
let counter = 0;
beforeAll(async () => {
  s = await loadSodium();
  root = mkdtempSync(join(tmpdir(), "agentmon daemon e2e "));
}, 30_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const MACHINE = "m1";
const DEVICE = "hp-1";
const silent: Logger = { info: () => undefined, error: () => undefined };

function setup(options: { trust?: boolean; now?: () => number } = {}) {
  const home = join(root, `kasus ${++counter}`);
  const state = loadOrCreateE2e(s, home);
  const phone = { sign: generateSignKeyPair(s), kx: generateKxKeyPair(s) };
  if (options.trust !== false) {
    saveE2e(home, trustDevice(state, DEVICE, { name: "HP", kx: toB64(s, phone.kx.publicKey), sign: toB64(s, phone.sign.publicKey) }, new Date()));
  }
  const daemon = createDaemonE2e({ s, home, machineId: MACHINE, logger: silent, ...(options.now ? { now: options.now } : {}) });
  const laptopSign = fromB64(s, state.sign.publicKey);
  const keys = phoneSessionKeys(s, phone.kx, fromB64(s, state.kx.publicKey));
  const dataKey = fromB64(s, state.dataKeys["1"]!);
  return { home, daemon, phone, laptopSign, keys, dataKey, state };
}

let n = 0;
const approvalEvent = (payload: Record<string, unknown>, extra: Partial<Envelope> = {}): Envelope => ({
  v: 1,
  id: `evt-${++n}`,
  machineId: MACHINE,
  sessionId: "sesi-1",
  seq: n,
  ts: "2026-11-24T10:00:00.000Z",
  agent: "claude-code",
  type: "approval.requested",
  payload,
  ...extra,
});

const FUTURE = new Date(Date.now() + 3_600_000).toISOString();

/** Perintah dari HP: disegel dengan kunci pasangan HP dan ditandatangani kunci HP. */
function phoneSeals(ctx: ReturnType<typeof setup>, body: Record<string, unknown>, deviceId = DEVICE) {
  return sealSigned(s, ctx.keys.tx, ctx.phone.sign.privateKey, { direction: "command", machineId: MACHINE, deviceId }, utf8(JSON.stringify(body))) as unknown as Record<string, unknown>;
}

describe("seal (event keluar)", () => {
  test("event disegel dan hanya HP yang tahu kunci bisa membukanya; amplop izin membawa approvalId dan expiresAt", () => {
    const ctx = setup();
    const event = approvalEvent({ approvalId: "a1", expiresAt: FUTURE, tool: "Bash", command: "rm -rf /" });
    const sealed = ctx.daemon.seal(event);
    const text = JSON.stringify(sealed);
    expect(text).not.toContain("rm -rf");
    expect(sealed).toMatchObject({ approvalId: "a1", expiresAt: FUTURE, type: "approval.requested" });
    const { approvalId, expiresAt, ...base } = sealed as unknown as Record<string, unknown>;
    const envelope = { v: 1, id: event.id, machineId: MACHINE, sessionId: "sesi-1", seq: event.seq, ts: event.ts, agent: "claude-code", type: "approval.requested", approvalId: approvalId as string, expiresAt: expiresAt as string };
    const opened = openEvent(s, { payload: base.payload, envelope, expectedMachineId: MACHINE, dataKeys: (kid) => (kid === 1 ? ctx.dataKey : undefined), signPublicKey: ctx.laptopSign });
    expect(JSON.parse(new TextDecoder().decode(opened.plaintext))).toMatchObject({ tool: "Bash", command: "rm -rf /" });
  });

  test("isi besar dikompres sebelum disegel; yang menyentuh berkas sensitif tidak (#054)", () => {
    const ctx = setup();
    const open = (payload: Record<string, unknown>) => {
      const sealed = ctx.daemon.seal(approvalEvent(payload, { type: "tool.requested" }));
      const { payload: box, ...envelope } = sealed as unknown as Record<string, unknown>;
      const opened = openEvent(s, { payload: box, envelope: envelope as never, expectedMachineId: MACHINE, dataKeys: () => ctx.dataKey, signPublicKey: ctx.laptopSign });
      return { size: JSON.stringify(box).length, plaintext: opened.plaintext };
    };
    const content = "const baris = 1;\n".repeat(500);
    const packed = open({ content });
    expect(packed.size).toBeLessThan(content.length / 4);
    expect(JSON.parse(gunzipSync(packed.plaintext).toString("utf8"))).toEqual({ content });
    const sensitive = open({ content, diff: { sensitive: [{ code: "env" }] } });
    expect(sensitive.size).toBeGreaterThan(content.length);
  });

  test("event biasa tidak membawa approvalId dan expiresAt", () => {
    const ctx = setup();
    const sealed = ctx.daemon.seal(approvalEvent({ x: 1 }, { type: "tool.requested" })) as unknown as Record<string, unknown>;
    expect(sealed.approvalId).toBeUndefined();
    expect(sealed.expiresAt).toBeUndefined();
  });

  test("izin tanpa approvalId atau expiresAt tidak bisa disegel (dibuang, tidak polos)", () => {
    const ctx = setup();
    expect(() => ctx.daemon.seal(approvalEvent({ approvalId: "a1" }))).toThrow();
    expect(() => ctx.daemon.seal(approvalEvent({ expiresAt: FUTURE }))).toThrow();
  });

  test("tanpa HP terpercaya: tidak aktif dan seal melempar", () => {
    const ctx = setup({ trust: false });
    expect(ctx.daemon.active()).toBe(false);
    expect(() => ctx.daemon.seal(approvalEvent({}, { type: "tool.requested" }))).toThrow();
  });

  test("HP terakhir dicabut: E2E TIDAK kembali ke mode polos (gagal tertutup)", async () => {
    const ctx = setup();
    expect(ctx.daemon.active()).toBe(true);
    await markDeviceRevoked(ctx.home, DEVICE);
    expect(ctx.daemon.active()).toBe(true); // pernah dipasangkan: tetap "aktif"
    expect(() => ctx.daemon.seal(approvalEvent({}, { type: "tool.requested" }))).toThrow(); // tidak ada HP terpercaya: event dibuang, bukan polos
    expect(ctx.daemon.openCommand(DEVICE, { type: "approval.decision" })).toEqual({ ok: false });
  });

  test("berkas kunci rusak pada laptop yang sudah aktif: tetap dianggap aktif (gagal tertutup), seal melempar, perintah ditolak", () => {
    const ctx = setup();
    expect(ctx.daemon.active()).toBe(true);
    writeFileSync(join(ctx.home, E2E_FILE), "{rusak");
    expect(ctx.daemon.active()).toBe(true);
    expect(() => ctx.daemon.seal(approvalEvent({}, { type: "tool.requested" }))).toThrow();
    expect(ctx.daemon.openCommand(DEVICE, { type: "approval.decision" })).toEqual({ ok: false });
  });

  test("berkas kunci rusak saat daemon BARU dimulai (sesudah restart): tetap gagal tertutup", () => {
    const ctx = setup();
    expect(ctx.daemon.active()).toBe(true);
    writeFileSync(join(ctx.home, E2E_FILE), "{rusak");
    const restarted = createDaemonE2e({ s, home: ctx.home, machineId: MACHINE, logger: silent });
    expect(restarted.active()).toBe(true);
    expect(() => restarted.seal(approvalEvent({}, { type: "tool.requested" }))).toThrow();
    expect(restarted.openCommand(DEVICE, { type: "approval.decision" })).toEqual({ ok: false });
  });
});

describe("openCommand (perintah masuk)", () => {
  function withApproval(options: { truncated?: boolean; now?: () => number } = {}) {
    const ctx = setup(options.now ? { now: options.now } : {});
    const payload = { approvalId: "a1", expiresAt: FUTURE, tool: "Bash", command: "ls", ...(options.truncated ? { truncated: true } : {}) };
    const event = approvalEvent(payload);
    ctx.daemon.seal(event);
    const h = toB64(s, approvalHash(s, utf8(JSON.stringify(payload))));
    const decision = (extra: Record<string, unknown> = {}) => ({ type: "approval.decision", commandId: `c-${++n}`, approvalId: "a1", decision: "allow", sessionId: "sesi-1", eventId: event.id, h, ...extra });
    return { ctx, event, h, decision };
  }

  test("tanpa E2E aktif: perintah polos diteruskan apa adanya", () => {
    const ctx = setup({ trust: false });
    const body = { type: "approval.decision", approvalId: "a1" };
    expect(ctx.daemon.openCommand(DEVICE, body)).toEqual({ ok: true, command: body });
  });

  test("E2E aktif: perintah polos ditolak", () => {
    const { ctx } = withApproval();
    expect(ctx.daemon.openCommand(DEVICE, { type: "approval.decision", approvalId: "a1", decision: "allow" })).toEqual({ ok: false });
  });

  test("keputusan sah diterima dan kolom bukti (sessionId, eventId, h) dibuang", () => {
    const { ctx, decision } = withApproval();
    const body = decision();
    const verdict = ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, body));
    expect(verdict).toEqual({ ok: true, command: { type: "approval.decision", commandId: body.commandId, approvalId: "a1", decision: "allow" } });
  });

  test("perintah yang sama diputar ulang ditolak, juga sesudah daemon dimulai ulang", () => {
    const { ctx, decision } = withApproval();
    const sealed = phoneSeals(ctx, decision());
    expect(ctx.daemon.openCommand(DEVICE, sealed).ok).toBe(true);
    expect(ctx.daemon.openCommand(DEVICE, sealed).ok).toBe(false);
    const restarted = createDaemonE2e({ s, home: ctx.home, machineId: MACHINE, logger: silent });
    expect(restarted.openCommand(DEVICE, sealed).ok).toBe(false);
  });

  test("tanda tangan dari kunci lain (relay atau HP asing) ditolak", () => {
    const { ctx, decision } = withApproval();
    const stranger = generateSignKeyPair(s);
    const forged = sealSigned(s, ctx.keys.tx, stranger.privateKey, { direction: "command", machineId: MACHINE, deviceId: DEVICE }, utf8(JSON.stringify(decision())));
    expect(ctx.daemon.openCommand(DEVICE, forged as unknown as Record<string, unknown>).ok).toBe(false);
  });

  test("amplop yang diubah satu karakter ditolak", () => {
    const { ctx, decision } = withApproval();
    const sealed = phoneSeals(ctx, decision()) as { n: string; c: string; s: string };
    const flipped = { ...sealed, c: `${sealed.c.slice(0, -2)}${sealed.c.endsWith("AA") ? "BB" : "AA"}` };
    expect(ctx.daemon.openCommand(DEVICE, flipped).ok).toBe(false);
  });

  test("amplop untuk nomor HP lain ditolak (terikat ke HP pengirim)", () => {
    const { ctx, decision } = withApproval();
    expect(ctx.daemon.openCommand("hp-lain", phoneSeals(ctx, decision())).ok).toBe(false);
  });

  test("HP yang dicabut tidak bisa memberi perintah, walau itu satu-satunya HP", async () => {
    const { ctx, decision } = withApproval();
    const sealed = phoneSeals(ctx, decision());
    await markDeviceRevoked(ctx.home, DEVICE);
    expect(ctx.daemon.openCommand(DEVICE, sealed)).toEqual({ ok: false }); // bukan lagi jalur polos
  });

  test("HP dicabut tetapi HP lain masih terpercaya: perintah HP yang dicabut ditolak", async () => {
    const ctx = setup();
    const other = { sign: generateSignKeyPair(s), kx: generateKxKeyPair(s) };
    const state = loadOrCreateE2e(s, ctx.home);
    saveE2e(ctx.home, trustDevice(state, "hp-2", { name: "HP 2", kx: toB64(s, other.kx.publicKey), sign: toB64(s, other.sign.publicKey) }, new Date()));
    await markDeviceRevoked(ctx.home, DEVICE);
    expect(ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, { type: "x", commandId: "c-revoked" })).ok).toBe(false);
  });

  test("perintah tanpa nomor perintah ditolak", () => {
    const { ctx } = withApproval();
    expect(ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, { type: "rollback" })).ok).toBe(false);
  });

  test("perintah lain yang sah (bukan keputusan) diteruskan dengan isinya", () => {
    const { ctx } = withApproval();
    const body = { type: "rollback", commandId: `c-${++n}`, sessionId: "sesi-1" };
    expect(ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, body))).toEqual({ ok: true, command: body });
  });

  test("izin yang tidak dikenal laptop ditolak dan dijawab 'unknown'", () => {
    const { ctx, decision } = withApproval();
    const body = decision({ approvalId: "tidak-ada" });
    expect(ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, body))).toEqual({ ok: false, reply: { type: "approval.result", commandId: body.commandId, approvalId: "tidak-ada", outcome: "unknown" } });
  });

  test("izin kedaluwarsa menurut JAM LAPTOP ditolak", () => {
    let clock = Date.now();
    const { ctx, decision } = withApproval({ now: () => clock });
    clock += 2 * 3_600_000;
    const verdict = ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, decision()));
    expect(verdict.ok).toBe(false);
  });

  test.each([
    ["H berbeda (HP melihat isi lain)", { h: "A".repeat(43) }],
    ["H rusak", { h: "***" }],
    ["sesi berbeda", { sessionId: "sesi-lain" }],
    ["nomor event berbeda", { eventId: "evt-lain" }],
  ])("%s ditolak dan dijawab 'invalid'", (_name, extra) => {
    const { ctx, decision } = withApproval();
    const body = decision(extra);
    expect(ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, body))).toEqual({ ok: false, reply: { type: "approval.result", commandId: body.commandId, approvalId: "a1", outcome: "invalid" } });
  });

  test("izin terpotong: 'allow' ditolak tetapi 'deny' diterima", () => {
    const { ctx, decision } = withApproval({ truncated: true });
    expect(ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, decision())).ok).toBe(false);
    expect(ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, decision({ decision: "deny" }))).ok).toBe(true);
  });

  // --- #034: keputusan terikat ke SATU permintaan dan isi aksinya ---
  test("keputusan untuk permintaan lain: bukti (event dan H) milik izin a2 tidak berlaku untuk a1, dan sebaliknya", () => {
    const ctx = setup();
    const p1 = { approvalId: "a1", expiresAt: FUTURE, tool: "Bash", command: "ls" };
    const p2 = { approvalId: "a2", expiresAt: FUTURE, tool: "Bash", command: "rm -rf x" };
    const e1 = approvalEvent(p1);
    const e2 = approvalEvent(p2);
    ctx.daemon.seal(e1);
    ctx.daemon.seal(e2);
    const h1 = toB64(s, approvalHash(s, utf8(JSON.stringify(p1))));
    const h2 = toB64(s, approvalHash(s, utf8(JSON.stringify(p2))));
    const base = { type: "approval.decision", sessionId: "sesi-1", decision: "allow" };
    // HP menyetujui a2, tetapi memakai bukti a1 (HP melihat "ls", yang disetujui malah "rm -rf x").
    expect(ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, { ...base, commandId: "x1", approvalId: "a2", eventId: e1.id, h: h1 })).ok).toBe(false);
    expect(ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, { ...base, commandId: "x2", approvalId: "a2", eventId: e2.id, h: h1 })).ok).toBe(false);
    expect(ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, { ...base, commandId: "x3", approvalId: "a1", eventId: e1.id, h: h2 })).ok).toBe(false);
    // Pasangan yang benar tetap diterima.
    expect(ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, { ...base, commandId: "x4", approvalId: "a2", eventId: e2.id, h: h2 })).ok).toBe(true);
  });

  test("masa berlaku hanya menurut JAM LAPTOP: jam HP yang melenceng atau kolom waktu buatan HP tidak mengubah apa pun", () => {
    let clock = Date.now();
    const { ctx, decision } = withApproval({ now: () => clock });
    // Sebelum kedaluwarsa: HP yang jamnya jauh di depan atau di belakang tetap diterima (jam HP tidak dipakai).
    expect(ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, decision({ ts: "1999-01-01T00:00:00.000Z" }))).ok).toBe(true);
    // Sesudah kedaluwarsa: HP tidak bisa "memperpanjang" lewat kolom buatannya sendiri.
    clock += 2 * 3_600_000;
    const far = new Date(clock + 10 * 3_600_000).toISOString();
    expect(ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, decision({ expiresAt: far, ts: new Date(clock).toISOString() }))).ok).toBe(false);
  });

  test("keputusan ditolak tidak pernah menghasilkan persetujuan: tidak ada `command` pada hasil penolakan (tanda tangan palsu, H berbeda, perintah polos, kedaluwarsa)", () => {
    let clock = Date.now();
    const { ctx, decision } = withApproval({ now: () => clock });
    const stranger = generateSignKeyPair(s);
    const forged = sealSigned(s, ctx.keys.tx, stranger.privateKey, { direction: "command", machineId: MACHINE, deviceId: DEVICE }, utf8(JSON.stringify(decision()))) as unknown as Record<string, unknown>;
    for (const body of [forged, phoneSeals(ctx, decision({ h: "A".repeat(43) })), { type: "approval.decision", approvalId: "a1", decision: "allow" }]) {
      const verdict = ctx.daemon.openCommand(DEVICE, body);
      expect(verdict.ok).toBe(false);
      expect(verdict).not.toHaveProperty("command");
    }
    clock += 2 * 3_600_000; // izin kedaluwarsa menurut jam laptop
    const expired = ctx.daemon.openCommand(DEVICE, phoneSeals(ctx, decision()));
    expect(expired.ok).toBe(false);
    expect(expired).not.toHaveProperty("command");
  });

  // --- Perintah rollback (#023) memakai pagar tanda tangan dan anti-replay yang sama ---
  test.each([["rollback.preview"], ["rollback.apply"]])("%s: sah diterima, tetapi diputar ulang, bertanda tangan palsu, atau dari HP dicabut ditolak", async (type) => {
    const { ctx } = withApproval();
    const body = { type, commandId: `c-${++n}`, sessionId: "sesi-1", checkpointId: "cp1" };
    const sealed = phoneSeals(ctx, body);
    expect(ctx.daemon.openCommand(DEVICE, sealed)).toEqual({ ok: true, command: body });
    expect(ctx.daemon.openCommand(DEVICE, sealed).ok).toBe(false); // diputar ulang

    const stranger = generateSignKeyPair(s);
    const forged = sealSigned(s, ctx.keys.tx, stranger.privateKey, { direction: "command", machineId: MACHINE, deviceId: DEVICE }, utf8(JSON.stringify({ ...body, commandId: `c-${++n}` })));
    expect(ctx.daemon.openCommand(DEVICE, forged as unknown as Record<string, unknown>).ok).toBe(false);

    const fresh = phoneSeals(ctx, { ...body, commandId: `c-${++n}` });
    await markDeviceRevoked(ctx.home, DEVICE);
    expect(ctx.daemon.openCommand(DEVICE, fresh)).toEqual({ ok: false });
  });
});

describe("sealReply (balasan ke HP)", () => {
  test("disegel dan bertanda tangan laptop; HP membukanya dengan kunci laptop yang dikenalnya", () => {
    const ctx = setup();
    const box = ctx.daemon.sealReply(DEVICE, { type: "approval.result", outcome: "applied" });
    expect(box).toBeDefined();
    const opened = openSigned(s, ctx.keys.rx, ctx.laptopSign, { direction: "reply", machineId: MACHINE, deviceId: DEVICE }, box);
    expect(JSON.parse(new TextDecoder().decode(opened))).toEqual({ type: "approval.result", outcome: "applied" });
    expect(JSON.stringify(box)).not.toContain("applied");
  });

  test("HP tidak dikenal atau dicabut tidak dibalas", async () => {
    const ctx = setup();
    expect(ctx.daemon.sealReply("asing", { a: 1 })).toBeUndefined();
    await markDeviceRevoked(ctx.home, DEVICE);
    expect(ctx.daemon.sealReply(DEVICE, { a: 1 })).toBeUndefined();
  });

  test("balasan untuk HP A tidak bisa dibuka sebagai balasan untuk HP B", () => {
    const ctx = setup();
    const box = ctx.daemon.sealReply(DEVICE, { a: 1 });
    expect(() => openSigned(s, ctx.keys.rx, ctx.laptopSign, { direction: "reply", machineId: MACHINE, deviceId: "hp-b" }, box)).toThrow();
  });
});
