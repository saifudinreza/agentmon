// FILE INI: TEST logika inti extension (#051), tanpa VS Code.
import { createServer } from "node:http";
import { describe, expect, test } from "vitest";
import { buildCommandLine, parseCliSetting } from "./cli-command";
import { checkNode } from "./node-check";
import { extractPairingUrl } from "./pair-output";
import { pairingHtml } from "./qr-html";
import { barState, fetchStatus, parseStatus } from "./status";

describe("Node.js", () => {
  test("versi cukup diterima", () => {
    expect(checkNode("v22.4.0\n")).toEqual({ ok: true, version: "22.4.0" });
    expect(checkNode("v24.0.1")).toMatchObject({ ok: true });
  });
  test("belum terpasang atau terlalu lama mendapat panduan yang jelas", () => {
    const missing = checkNode(undefined);
    expect(missing.ok).toBe(false);
    expect(!missing.ok && missing.message).toMatch(/nodejs\.org/);
    const old = checkNode("v18.19.0");
    expect(!old.ok && old.message).toMatch(/terlalu lama.*22/);
  });
});

describe("perintah CLI", () => {
  test("menyusun perintah dari pengaturan", () => {
    expect(buildCommandLine("npx -y @agentmon/bridge", "setup", ["--no-pair"])).toEqual({ ok: true, line: "npx -y @agentmon/bridge setup --no-pair" });
    expect(buildCommandLine("pnpm --dir D:/Dev/AgentMon/packages/bridge cli", "pair")).toMatchObject({ ok: true });
  });
  test("karakter berbahaya ditolak (dijalankan lewat shell)", () => {
    for (const bad of ["npx x; calc", "npx x && calc", "npx `calc`", "npx $(calc)", 'npx "x"', "npx x | y", "npx x > y", ""]) {
      expect(parseCliSetting(bad).ok).toBe(false);
    }
    expect(buildCommandLine("npx x", "setup", ["--a;b"]).ok).toBe(false);
  });
});

describe("alamat pairing", () => {
  test("diambil dari baris alamat, bukan dari QR berwarna", () => {
    const out = "\u001b[47m\u001b[30m ▀▄ \u001b[0m\nPindai QR di atas. Bila QR tidak terbaca, buka alamat ini di HP:\nhttps://app.example.com/#/pair?code=abc\nBerlaku sampai 10:00.\nMenunggu HP...\n";
    expect(extractPairingUrl(out)).toBe("https://app.example.com/#/pair?code=abc");
    expect(extractPairingUrl("tidak ada\n")).toBeUndefined();
  });
  test("halaman QR memuat SVG dan menolak alamat non-http", async () => {
    const html = await pairingHtml("https://app.example.com/#/pair?code=a&b=<x>");
    expect(html).toContain("<svg");
    expect(html).toContain("Content-Security-Policy");
    expect(html).not.toContain("<x>");
    expect(html).toContain("&#60;x&#62;");
    await expect(pairingHtml("javascript:alert(1)")).rejects.toThrow();
  });
});

describe("status bar", () => {
  test("membaca jawaban /status dan menolak bentuk aneh", () => {
    expect(parseStatus({ paused: false, pending: [{}, {}], relay: { state: "ready", phoneReachable: true } })).toEqual({ paused: false, pending: 2, relay: { state: "ready", phoneReachable: true } });
    expect(parseStatus({ paused: "ya" })).toBeUndefined();
    expect(parseStatus(null)).toBeUndefined();
  });
  test("teks untuk tiap keadaan", () => {
    expect(barState(undefined, false).text).toMatch(/belum setup/);
    expect(barState(undefined, true)).toMatchObject({ warning: true });
    expect(barState({ paused: false, pending: 0, relay: { state: "ready", phoneReachable: true } }, true)).toMatchObject({ warning: false, tooltip: expect.stringContaining("HP online") });
    expect(barState({ paused: false, pending: 2 }, true).text).toMatch(/2 menunggu/);
    expect(barState({ paused: true, pending: 0 }, true)).toMatchObject({ warning: true, text: expect.stringContaining("dijeda") });
    expect(barState({ paused: false, pending: 0, relay: { state: "disconnected", phoneReachable: false } }, true).warning).toBe(true);
  });
  test("fetchStatus memakai token dan mengembalikan undefined bila daemon mati", async () => {
    let seen: string | undefined;
    const server = createServer((req, res) => {
      seen = req.headers.authorization;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ paused: false, pending: [] }));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const port = (server.address() as { port: number }).port;
    expect(await fetchStatus(port, "t".repeat(64))).toEqual({ paused: false, pending: 0 });
    expect(seen).toBe(`Bearer ${"t".repeat(64)}`);
    await new Promise((done) => server.close(done));
    expect(await fetchStatus(port, "t".repeat(64), 300)).toBeUndefined();
  });
});
