import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentMonEvent } from "@agentmon/shared";
import { describe, expect, it } from "vitest";
import { createApprovalEngine } from "../approvals";
import type { TelegramUpdate } from "./api";
import { approvalText, createTelegramBot } from "./bot";
import { runTelegram } from "./cli";
import { loadTelegramConfig, saveTelegramConfig, telegramPath } from "./config";

const TOKEN = "123456:abcdefghijklmnopqrstuvwxyz012345";
const OWNER = { token: TOKEN, userId: 11, chatId: 11 };
const tempHome = () => mkdtempSync(join(tmpdir(), "agentmon-tg-"));

type Body = { text?: string; reply_markup?: { inline_keyboard: { callback_data: string }[][] } };
type Call = { method: string; body: Body };

// Telegram palsu: mencatat panggilan, dan getUpdates mengambil dari antrean yang diisi test.
function fakeTelegram() {
  const calls: Call[] = [];
  const updates: TelegramUpdate[] = [];
  let nextId = 100;
  const failing = new Set<string>();
  const fetcher = (async (url: string, init: RequestInit) => {
    const method = url.slice(url.lastIndexOf("/") + 1);
    const body = JSON.parse(String(init.body)) as Body;
    calls.push({ method, body });
    if (failing.has(method)) return new Response(JSON.stringify({ ok: false }), { status: 403 });
    const result =
      method === "getUpdates" ? updates.splice(0) : method === "sendMessage" ? { message_id: nextId++ } : method === "getMe" ? { username: "uji_bot" } : true;
    return new Response(JSON.stringify({ ok: true, result }));
  }) as typeof fetch;
  return { calls, updates, failing, fetcher, of: (method: string) => calls.filter((c) => c.method === method) };
}

const waitFor = async (check: () => boolean) => {
  for (let i = 0; i < 500 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
};

function setup(config: typeof OWNER | null = OWNER) {
  const home = tempHome();
  if (config) saveTelegramConfig(home, config);
  const telegram = fakeTelegram();
  const approvals = createApprovalEngine();
  const logs: string[] = [];
  const bot = createTelegramBot({
    home,
    decide: (input) => approvals.decide(input),
    logger: { info: (m) => logs.push(m), error: (m) => logs.push(m) },
    fetch: telegram.fetcher,
    sleep: () => new Promise((r) => setTimeout(r, 2)),
  });
  const request = async (level: "low" | "medium" | "high", extra: Record<string, unknown> = {}) => {
    const ticket = approvals.request({ sessionId: "s1", toolName: "Edit", toolInput: {} });
    bot.onEvent({ type: "approval.requested", payload: { approvalId: ticket.approvalId, toolName: "Edit", risk: { level, reasons: [] }, expiresAt: ticket.expiresAt, ...extra } } as unknown as AgentMonEvent);
    await bot.idle();
    return ticket;
  };
  // Menekan tombol pada pesan terakhir. `over` memalsukan pengirim atau obrolan.
  const press = async (verb: "y" | "n", over: { from?: number; chat?: number; type?: string; nonce?: string } = {}) => {
    const sent = telegram.of("sendMessage");
    const data = sent.at(-1)!.body.reply_markup!.inline_keyboard[0]![0]!.callback_data;
    const answers = telegram.of("answerCallbackQuery").length;
    const before = logs.length;
    telegram.updates.push({
      update_id: telegram.calls.length,
      callback_query: { id: "q", data: `${verb}:${over.nonce ?? data.slice(2)}`, from: { id: over.from ?? 11 }, message: { message_id: 99 + sent.length, chat: { id: over.chat ?? 11, type: over.type ?? "private" } } },
    });
    await waitFor(() => telegram.of("answerCallbackQuery").length > answers || logs.length > before);
  };
  return { home, telegram, approvals, bot, logs, request, press };
}

describe("isi pesan", () => {
  it("tidak memuat kode, perintah, jalur, atau alasan risiko", () => {
    const { text } = approvalText({
      toolName: "Bash",
      risk: { level: "medium", reasons: [{ code: "x", message: "menyentuh /rumah/rahasia.env" }] },
      toolInput: { command: "curl http://rahasia", file_path: "/rumah/rahasia.env" },
      summary: "rahasia",
      diff: { path: "/rumah/rahasia.env", change: { type: "text", added: 2, removed: 1, hunks: [{ lines: ["+KUNCI=1"] }] } },
    });
    expect(text).not.toMatch(/rahasia|curl|KUNCI|rumah/);
    expect(text).toContain("+2 -1 baris");
  });

  it("hanya risiko rendah dan sedang yang utuh yang boleh dijawab", () => {
    expect(approvalText({ risk: { level: "low" } }).approvable).toBe(true);
    expect(approvalText({ risk: { level: "medium" } }).approvable).toBe(true);
    expect(approvalText({ risk: { level: "high" } }).approvable).toBe(false);
    expect(approvalText({}).approvable).toBe(false);
    expect(approvalText({ risk: { level: "low" }, truncated: true }).approvable).toBe(false);
    expect(approvalText({ risk: { level: "low" }, toolInput: { command: "ls", dangerouslyDisableSandbox: true } }).approvable).toBe(false);
  });
});

describe("keputusan dari Telegram", () => {
  it("tombol pemilik menyetujui, lalu pesannya diganti dengan hasil tanpa tombol", async () => {
    const t = setup();
    const ticket = await t.request("low");
    t.bot.start();
    await t.press("y");
    expect(await ticket.outcome).toMatchObject({ status: "approved" });
    t.bot.onEvent({ type: "approval.resolved", payload: { approvalId: ticket.approvalId, status: "approved" } } as unknown as AgentMonEvent);
    await t.bot.idle();
    const edit = t.telegram.of("editMessageText")[0]!.body;
    expect(edit.text).toContain("Hasil: Disetujui");
    expect(edit.reply_markup).toBeUndefined();
    await t.bot.stop();
  });

  it("menolak", async () => {
    const t = setup();
    const ticket = await t.request("medium");
    t.bot.start();
    await t.press("n");
    expect(await ticket.outcome).toMatchObject({ status: "denied" });
    await t.bot.stop();
  });

  it.each([
    ["pengirim lain", { from: 99 }],
    ["obrolan lain", { chat: 99 }],
    ["grup", { type: "group" }],
    ["nomor tombol palsu", { nonce: "0".repeat(32) }],
  ])("%s tidak bisa memutuskan", async (_name, over) => {
    const t = setup();
    const ticket = await t.request("low");
    t.bot.start();
    await t.press("y", over);
    expect(t.approvals.get(ticket.approvalId)?.status).toBe("pending");
    await t.bot.stop();
  });

  it("risiko tinggi tidak punya tombol", async () => {
    const t = setup();
    await t.request("high");
    expect(t.telegram.of("sendMessage")[0]!.body.reply_markup).toBeUndefined();
  });

  it("keputusan yang terlambat tidak mengubah hasil", async () => {
    const t = setup();
    const ticket = await t.request("low");
    t.approvals.decide({ approvalId: ticket.approvalId, decision: "deny" });
    t.bot.start();
    await t.press("y");
    expect(t.approvals.get(ticket.approvalId)?.status).toBe("denied");
    expect(t.telegram.of("answerCallbackQuery")[0]!.body.text).toContain("Sudah selesai");
    await t.bot.stop();
  });

  it("tanpa pengaturan: tidak ada yang dikirim dan dianggap tidak terjangkau", async () => {
    const t = setup(null);
    await t.request("low");
    expect(t.telegram.calls).toEqual([]);
    expect(t.bot.reachable()).toBe(false);
  });

  it("terjangkau setelah getUpdates berhasil, tidak lagi setelah dimatikan", async () => {
    const t = setup();
    t.bot.start();
    await waitFor(() => t.bot.reachable());
    await runTelegram(["off"], { env: {}, out: () => undefined, err: () => undefined }, t.home);
    expect(t.bot.reachable()).toBe(false);
    await t.bot.stop();
  });

  it("pesan yang gagal terkirim membuat Telegram dianggap tidak terjangkau", async () => {
    const t = setup();
    t.bot.start();
    await waitFor(() => t.bot.reachable());
    t.telegram.failing.add("sendMessage");
    await t.request("low");
    expect(t.bot.reachable()).toBe(false);
    await t.bot.stop();
  });

  it("kegagalan jaringan tidak mencatat token", async () => {
    const home = tempHome();
    saveTelegramConfig(home, OWNER);
    const logs: string[] = [];
    const bot = createTelegramBot({
      home,
      decide: () => ({ ok: false, reason: "unknown" }),
      logger: { info: (m) => logs.push(m), error: (m) => logs.push(m) },
      fetch: (async (url: string) => {
        throw new Error(`gagal menghubungi ${url}`);
      }) as unknown as typeof fetch,
      sleep: () => new Promise((r) => setTimeout(r, 2)),
    });
    bot.start();
    await waitFor(() => logs.length > 0);
    await bot.stop();
    expect(logs.join()).not.toContain(TOKEN);
    expect(bot.reachable()).toBe(false);
  });
});

describe("perintah telegram", () => {
  const run = async (argv: string[], updates: TelegramUpdate[] = [], env: Record<string, string> = { AGENTMON_TELEGRAM_TOKEN: TOKEN }) => {
    const home = tempHome();
    const telegram = fakeTelegram();
    telegram.updates.push(...updates);
    const lines: string[] = [];
    let clock = 0;
    const code = await runTelegram(argv, { env, out: (l) => lines.push(l), err: (l) => lines.push(l), fetch: telegram.fetcher, code: () => "kode1", now: () => (clock += 100_000) }, home);
    return { home, code, text: lines.join("\n"), telegram };
  };
  const message = (id: number, text: string, from: number, type = "private"): TelegramUpdate => ({ update_id: id, message: { text, from: { id: from }, chat: { id: from, type } } });

  it("tanpa --yes tidak menyentuh jaringan", async () => {
    const r = await run(["setup"]);
    expect(r.code).toBe(1);
    expect(r.telegram.calls).toEqual([]);
  });

  it("hanya pengirim kode di obrolan pribadi yang menjadi pemilik", async () => {
    const r = await run(["setup", "--yes"], [message(1, "/start", 5), message(2, "/start salah", 6), message(3, "/start kode1", 7, "group"), message(4, "/start kode1", 11)]);
    expect(r.code).toBe(0);
    expect(loadTelegramConfig(r.home)).toEqual(OWNER);
    expect(r.text).not.toContain(TOKEN);
  });

  it("waktu habis: tidak ada yang disimpan", async () => {
    const r = await run(["setup", "--yes"]);
    expect(r.code).toBe(1);
    expect(existsSync(telegramPath(r.home))).toBe(false);
  });

  it("berkas rusak dianggap mati", () => {
    const home = tempHome();
    saveTelegramConfig(home, { ...OWNER, token: "../x" });
    expect(readFileSync(telegramPath(home), "utf8")).toContain("../x");
    expect(loadTelegramConfig(home)).toBeUndefined();
  });
});
