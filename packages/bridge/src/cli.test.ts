import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { runCli } from "./cli";
import { startDaemon, type RunningDaemon } from "./daemon";

let home: string;
let daemon: RunningDaemon | undefined;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "agentmon-cli-"));
});
afterEach(async () => {
  await daemon?.stop();
  daemon = undefined;
  rmSync(home, { recursive: true, force: true });
});

const NEW = { sessionId: "s1", toolName: "Write", toolInput: { file_path: "a.txt" } };

async function startDaemonForCli(localApprove = true) {
  daemon = await startDaemon({ home, port: 0, holdEnabled: true, localApprove });
  return daemon;
}

// Menjalankan CLI terhadap daemon yang sedang berjalan, lalu mengumpulkan keluarannya.
async function cli(argv: string[], port: number | string) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    env: { AGENTMON_HOME: home, AGENTMON_PORT: String(port) },
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    // Jangan menyentuh pengaturan autostart sistem yang sebenarnya (PowerShell, registri, launchctl).
    autostartStatus: async () => ({ supported: true, enabled: false, mechanism: "uji" }),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("status, pause, resume", () => {
  test("status menjelaskan keadaan dan menyebut izin yang menunggu", async () => {
    const d = await startDaemonForCli();
    expect((await cli(["status"], d.port)).out).toContain("Aktif. Tidak ada permintaan");

    const ticket = d.approvals.request(NEW);
    const waiting = await cli(["status"], d.port);
    expect(waiting.code).toBe(0);
    expect(waiting.out).toContain("menunggu keputusan dari HP untuk 1 permintaan");
    expect(waiting.out).toContain(ticket.approvalId.slice(0, 8));
    expect(waiting.out).toContain("alat=Write");
    d.approvals.cancelAll();
  });

  test("pause menjeda dan melepas izin yang menunggu; resume melanjutkan", async () => {
    const d = await startDaemonForCli();
    const ticket = d.approvals.request(NEW);

    const paused = await cli(["pause"], d.port);
    expect(paused.code).toBe(0);
    expect(paused.out).toContain("Dijeda");
    expect(paused.out).toContain("1 permintaan yang menunggu dilepas");
    expect(await ticket.outcome).toEqual({ status: "cancelled" });
    expect(d.control.isPaused()).toBe(true);

    const resumed = await cli(["resume"], d.port);
    expect(resumed.code).toBe(0);
    expect(resumed.out).toContain("Aktif");
    expect(d.control.isPaused()).toBe(false);
  });
});

describe("approve dan deny", () => {
  test("tanpa id: dipakai untuk satu-satunya izin yang menunggu", async () => {
    const d = await startDaemonForCli();
    const ticket = d.approvals.request(NEW);
    const result = await cli(["approve"], d.port);
    expect(result).toMatchObject({ code: 0 });
    expect(result.out).toContain("Disetujui: Write");
    expect(await ticket.outcome).toEqual({ status: "approved" });
  });

  test("bawaan: approve gagal dengan penjelasan dan izin tetap menunggu (issue #82)", async () => {
    const d = await startDaemonForCli(false);
    const ticket = d.approvals.request(NEW);
    const result = await cli(["approve"], d.port);
    expect(result.code).toBe(1);
    expect(result.err).toContain("setujui dari HP");
    expect(d.approvals.get(ticket.approvalId)?.status).toBe("pending");
    d.approvals.cancelAll();
  });

  test("deny dengan awalan id dan komentar yang terdiri dari beberapa kata", async () => {
    const d = await startDaemonForCli();
    const first = d.approvals.request(NEW);
    const second = d.approvals.request({ ...NEW, toolName: "Edit" });

    const result = await cli(["deny", second.approvalId.slice(0, 12), "jangan", "ubah", "berkas", "ini"], d.port);
    expect(result.code).toBe(0);
    expect(result.out).toContain("Ditolak: Edit");
    expect(await second.outcome).toEqual({ status: "denied", comment: "jangan ubah berkas ini" });
    expect(d.approvals.get(first.approvalId)?.status).toBe("pending"); // yang lain tidak tersentuh
    d.approvals.cancelAll();
  });

  test("beberapa izin menunggu dan id tidak disebut: diminta menyebut id", async () => {
    const d = await startDaemonForCli();
    d.approvals.request(NEW);
    d.approvals.request(NEW);
    const result = await cli(["approve"], d.port);
    expect(result.code).toBe(1);
    expect(result.err).toContain("sebutkan id");
    expect(d.approvals.listPending()).toHaveLength(2); // tidak ada yang disetujui diam-diam
    d.approvals.cancelAll();
  });

  test("tidak ada izin yang menunggu", async () => {
    const d = await startDaemonForCli();
    const result = await cli(["approve"], d.port);
    expect(result).toMatchObject({ code: 1 });
    expect(result.err).toContain("Tidak ada permintaan yang sedang menunggu");
  });

  test("id yang cocok dengan beberapa izin ditolak sebagai ambigu", async () => {
    const d = await startDaemonForCli();
    d.approvals.request(NEW);
    d.approvals.request(NEW);
    const result = await cli(["approve", ""], d.port); // awalan kosong cocok dengan semuanya
    expect(result.code).toBe(1);
    expect(d.approvals.listPending()).toHaveLength(2);
    d.approvals.cancelAll();
  });
});

describe("daemon tidak berjalan atau perintah salah", () => {
  test("daemon mati -> pesan yang menjelaskan cara menjalankannya", async () => {
    const d = await startDaemonForCli();
    const port = d.port;
    await d.stop();
    daemon = undefined;
    // Token masih ada di folder data, tetapi tidak ada yang mendengarkan di port itu.
    const result = await cli(["status"], port);
    expect(result.code).toBe(1);
    expect(result.err).toContain("Daemon tidak berjalan");
    expect(result.err).toContain("pnpm --filter @agentmon/bridge daemon");
  });

  test("daemon belum pernah dijalankan -> berkas token tidak ada", async () => {
    const result = await cli(["status"], 47999);
    expect(result.code).toBe(1);
    expect(result.err).toContain("belum pernah dijalankan");
  });

  test("perintah asing menampilkan cara pakai dengan kode 2; tanpa perintah atau help: cara pakai ke stdout dengan kode 0", async () => {
    const unknown = await cli(["terbang"], 1);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain("Perintah tidak dikenal: terbang");
    expect(unknown.err).toContain("Pemakaian");
    for (const argv of [[], ["help"], ["--help"], ["-h"]]) {
      const help = await cli(argv, 1);
      expect(help.code).toBe(0); // kode bukan 0 membuat pnpm mencetak ERR_PNPM_... merah
      expect(help.out).toContain("Pemakaian");
      expect(help.out).toContain("restart");
      expect(help.err).toBe("");
    }
  });

  test("pair menolak AGENTMON_APP_URL yang masih berisi tulisan contoh dari tutorial", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(["pair"], {
      env: { AGENTMON_HOME: home, AGENTMON_APP_URL: "https://ALAMAT-APLIKASI-ANDA.pages.dev", AGENTMON_RELAY_URL: "https://relay.contoh.com", AGENTMON_RELAY_TOKEN: "t".repeat(40) },
      out: (t) => out.push(t),
      err: (t) => err.push(t),
      pair: { fetch: async () => { throw new Error("relay tidak boleh dihubungi"); } },
    });
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("ALAMAT-APLIKASI-ANDA");
    expect(err.join("\n")).toContain("Cloudflare Pages");
  });

  test("AGENTMON_PORT yang tidak valid dilaporkan", async () => {
    const result = await cli(["status"], "bukan-angka");
    expect(result.code).toBe(1);
    expect(result.err).toContain("AGENTMON_PORT tidak valid");
  });
});

describe("status melaporkan aturan otomatis (policy)", () => {
  const statusWith = async (policy: { rules: number; allow: number; problems: string[] } | undefined) => {
    daemon = await startDaemon({ home, port: 0, holdEnabled: true, ...(policy ? { policyStatus: () => policy } : {}) });
    return cli(["status"], daemon.port);
  };
  test("belum ada aturan: dijelaskan bahwa semua izin naik ke HP", async () => {
    expect((await statusWith({ rules: 0, allow: 0, problems: [] })).out).toContain("Aturan otomatis: belum ada (semua izin naik ke HP)");
  });
  test("ada aturan: jumlahnya, tanpa isi aturan", async () => {
    expect((await statusWith({ rules: 5, allow: 3, problems: [] })).out).toContain("Aturan otomatis: 5 aturan (3 izinkan)");
  });
  test("berkas bermasalah: peringatan jelas dan dinyatakan tidak ada yang diputuskan otomatis", async () => {
    const out = (await statusWith({ rules: 0, allow: 0, problems: ["Aturan Anda (policy.json): bukan JSON yang sah, semua aturannya diabaikan."] })).out;
    expect(out).toContain("PERINGATAN aturan otomatis: Aturan Anda (policy.json): bukan JSON yang sah");
    expect(out).toContain("berkas bermasalah, tidak ada izin yang diputuskan otomatis");
  });
  test("daemon lama tanpa laporan policy: baris policy tidak dicetak (tidak mengarang)", async () => {
    expect((await statusWith(undefined)).out).not.toContain("Aturan otomatis");
  });
});

describe("status menampilkan ringkasan perubahan", () => {
  test("perubahan dan tanda sensitif tampil, isi berkas tidak", async () => {
    const d = await startDaemonForCli();
    d.approvals.request({
      ...NEW,
      diff: {
        path: ".env",
        toolName: "Write",
        sensitive: [{ code: "env_file", message: "Berkas .env" }],
        change: {
          type: "text",
          isNew: false,
          hunks: [{ id: "h1", oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, lines: [{ type: "add", text: "RAHASIA-123", newLine: 1 }] }],
          added: 1,
          removed: 0,
          format: { oldEol: "lf", newEol: "lf", oldFinalNewline: true, newFinalNewline: true },
        },
      },
    });
    const result = await cli(["status"], d.port);
    expect(result.out).toContain("perubahan: +1 -0 (1 hunk)");
    expect(result.out).toContain("[SENSITIF: env_file]");
    expect(result.out).not.toContain("RAHASIA-123");
    d.approvals.cancelAll();
  });
});

describe("ui", () => {
  test("mencetak alamat halaman web lokal dengan kredensial di fragmen (setelah #), bukan di query", async () => {
    const d = await startDaemonForCli();
    const result = await cli(["ui"], d.port);
    expect(result.code).toBe(0);
    expect(result.out).toBe(`http://127.0.0.1:${d.port}/dev#${d.token}`);
    expect(result.out).not.toContain("?"); // token di query string akan masuk log dan riwayat
    expect(result.err).toContain("jangan dibagikan");
    expect(result.err).toContain("AGENTMON_DEV_UI=1");
    expect(result.err).not.toContain(d.token); // peringatan tidak ikut mencetak kredensial
  });

  test("tidak memerlukan daemon yang sedang berjalan (hanya membaca berkas token)", async () => {
    const d = await startDaemonForCli();
    const port = d.port;
    await d.stop();
    daemon = undefined;
    expect((await cli(["ui"], port)).code).toBe(0);
  });

  test("tanpa berkas token (daemon belum pernah dijalankan) dilaporkan", async () => {
    expect(await cli(["ui"], 47999)).toMatchObject({ code: 1 });
  });
});

describe("restart (setelah update)", () => {
  // Daemon palsu: port "terbuka" sampai diminta berhenti, lalu (bila autostart aktif) terbuka lagi pada pemeriksaan berikutnya.
  async function restart(options: { running?: boolean; stopAccepted?: boolean; autostart?: boolean; comesBack?: boolean }) {
    writeFileSync(join(home, "token"), "token-daemon-uji");
    let open = options.running ?? true;
    let stopped = false;
    const stops: Array<{ port: number; token: string }> = [];
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(["restart"], {
      env: { AGENTMON_HOME: home, AGENTMON_PORT: "47998" },
      out: (t) => out.push(t),
      err: (t) => err.push(t),
      autostartStatus: async () => ({ supported: true, enabled: options.autostart ?? true, mechanism: "uji" }),
      restart: {
        portOpen: async () => {
          if (stopped && options.comesBack !== false && (options.autostart ?? true)) {
            stopped = false;
            open = true;
            return false; // pemeriksaan "sudah berhenti?" melihat port tertutup sekali, lalu autostart menyalakannya lagi
          }
          return open;
        },
        stopDaemon: async (port, token) => {
          stops.push({ port, token });
          if (options.stopAccepted === false) return false;
          open = false;
          stopped = true;
          return true;
        },
        stopWaitMs: 200,
        startWaitMs: 200,
      },
    });
    return { code, out: out.join("\n"), err: err.join("\n"), stops };
  }

  test("menghentikan daemon dengan token-nya lalu menunggu autostart menyalakannya lagi", async () => {
    const r = await restart({});
    expect(r.code).toBe(0);
    expect(r.stops).toEqual([{ port: 47998, token: "token-daemon-uji" }]);
    expect(r.out).toContain("Daemon menyala lagi");
  });

  test("tanpa autostart: daemon dihentikan dan pengguna diberi perintah untuk menyalakannya", async () => {
    const r = await restart({ autostart: false });
    expect(r.code).toBe(0);
    expect(r.out).toContain("autostart install --hold");
  });

  test("autostart tidak menyalakannya lagi dalam batas waktu: gagal dengan petunjuk", async () => {
    const r = await restart({ comesBack: false });
    expect(r.code).toBe(1);
    expect(r.err).toContain("belum menyala lagi");
  });

  test("daemon tidak berjalan: tidak ada yang dihentikan", async () => {
    const r = await restart({ running: false });
    expect(r.code).toBe(1);
    expect(r.stops).toEqual([]);
    expect(r.err).toContain("tidak sedang berjalan");
  });

  test("daemon menolak berhenti (instalasi lain atau versi lama): dijelaskan, bukan diam", async () => {
    const r = await restart({ stopAccepted: false });
    expect(r.code).toBe(1);
    expect(r.err).toContain("instalasi AgentMon lain");
  });
});
