// =====================================================================================
// FILE INI: perintah CLI kecil untuk "mengendalikan" daemon yang sedang berjalan.
// =====================================================================================
//
//   status                      apa yang sedang terjadi? (dijeda? ada yang menunggu HP?)
//   pause                       jeda: aksi agent tidak ditahan, yang sedang menunggu dilepas
//   resume                      lanjutkan penahanan
//   approve [id] [komentar]     setujui satu permintaan (hanya bila daemon dijalankan dengan AGENTMON_LOCAL_APPROVE=1)
//   deny    [id] [komentar]     tolak, dengan komentar yang dibaca agent
//   register                    daftarkan laptop ini ke relay (sekali; butuh rahasia admin relay)
//   devices                     daftar HP yang terpasang dengan laptop ini
//   revoke <nomor>              cabut sebuah HP (HP hilang): langsung diputus dan tidak bisa tersambung lagi
//   ui                          cetak alamat halaman web lokal (alat pengembangan), lengkap dengan kredensial
//
// ANALOGI: remote control untuk satpam (daemon). Satpam duduk di pos jaga (proses lain);
// remote ini berbicara dengannya lewat loket lokal yang sama, dengan kata sandi (token) yang
// sama. Ia hanya bisa dipakai di laptop ini.
//
// `approve` dan `deny` ada karena belum ada HP yang tersambung (relay dibuat di tahap 2).
// Sampai saat itu, ini jalan untuk menjawab permintaan yang ditahan, dan saluran yang sama
// nanti dipakai halaman web lokal.
//
// Logika ada di sini supaya bisa dites. Pintu masuk dari terminal ada di cli-main.ts.
import { request } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_PORT } from "./daemon";
import { agentmonHome, paths } from "./home";
import type { DaemonStatus } from "./control";
import { countPairedDevices, runListDevices, runPair, runRevokeDevice, type PairOptions } from "./pairing";
import { defaultE2ePairOptions } from "./pairing-e2e";
import { autostartStatus, installAutostart, removeAutostart, reportAutostart, type AutostartOptions, type AutostartStatus } from "./autostart";
import { loadAiSummaryConfig, QUOTA_NOTICE, setAiSummaryEnabled } from "./ai-summary/config";
import { loadSecondOpinionConfig, OPINION_NOTICE, SAFE_MODEL, setSecondOpinion } from "./second-opinion/config";
import { runPolicy } from "./policy/cli";
import { runRegister } from "./register";
import { runTelegram } from "./telegram/cli";
import { toWebSocketUrl } from "./relay-client";
import { isPortOpen, runSetup } from "./setup";
import { defaultStopDaemon, runUninstall, type UninstallOptions } from "./uninstall";
import { findPlaceholder } from "./placeholder";
import { resolveRelayConfig } from "./relay-config";

// Bekal yang bisa diganti di test: lingkungan, tempat menulis keluaran.
export type CliDeps = {
  env: Record<string, string | undefined>;
  out: (text: string) => void;
  err: (text: string) => void;
  // Hanya diisi test, untuk perintah `pair` (jaringan, jam, dan pencetak QR palsu).
  pair?: Partial<Pick<PairOptions, "fetch" | "sleep" | "now" | "pollMs" | "renderQr" | "e2e">>;
  // Hanya diisi test, untuk perintah `register` (nama komputer palsu).
  hostname?: () => string;
  // Hanya diisi test, supaya `status` tidak menyentuh pengaturan autostart sistem yang sebenarnya.
  autostartStatus?: () => Promise<AutostartStatus>;
  // Hanya diisi test, untuk perintah `uninstall` (jaringan, git, penghentian daemon, dan autostart palsu).
  uninstall?: Partial<Pick<UninstallOptions, "fetch" | "git" | "stopDaemon" | "portOpen" | "autostart" | "waitMs" | "now">>;
  // Hanya diisi test: sistem operasi, exec, dan pemeriksa port palsu untuk perintah `autostart`.
  autostart?: Partial<Pick<AutostartOptions, "platform" | "exec" | "portOpen" | "spawnDetached" | "homeDir" | "launch" | "startWaitMs">>;
  // Hanya diisi test, untuk perintah `restart` (pemeriksa port, penghenti daemon, dan batas tunggu palsu).
  restart?: { portOpen?: (port: number) => Promise<boolean>; stopDaemon?: (port: number, token: string) => Promise<boolean>; stopWaitMs?: number; startWaitMs?: number };
};

const waitFor = async (check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> => {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return true;
    if (Date.now() >= end) return false;
    await new Promise<void>((done) => setTimeout(done, Math.min(500, Math.max(10, timeoutMs / 20))));
  }
};

type Reply = { status: number; body: unknown };

// Mengirim satu request ke daemon. Tidak pernah melempar error untuk daemon yang mati;
// hasilnya `undefined` supaya pemanggil bisa menjelaskannya dengan bahasa manusia.
function call(port: number, token: string, method: "GET" | "POST", path: string, json?: unknown): Promise<Reply | undefined> {
  return new Promise((resolve) => {
    const payload = json === undefined ? undefined : JSON.stringify(json);
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        timeout: 5000,
        headers: {
          authorization: `Bearer ${token}`,
          ...(payload !== undefined ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (raw += chunk));
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode ?? 0, body: JSON.parse(raw) as unknown });
          } catch {
            resolve({ status: res.statusCode ?? 0, body: {} });
          }
        });
      },
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(undefined));
    req.end(payload);
  });
}

const USAGE = [
  "Pemakaian: cli <perintah>",
  "  status                    lihat keadaan daemon",
  "  pause                     jeda penahanan aksi",
  "  resume                    lanjutkan penahanan",
  "  restart                   mulai ulang daemon (setelah update: git pull lalu pnpm install)",
  "  approve [id] [komentar]   setujui permintaan (butuh daemon dengan AGENTMON_LOCAL_APPROVE=1)",
  "  deny [id] [komentar]      tolak permintaan, dengan komentar untuk agent",
  "  ui                        cetak alamat halaman web lokal (alat pengembangan)",
  "  register [--name <nama>] [--rotate] [--print-token]",
  "                            daftarkan laptop ini ke relay (butuh AGENTMON_RELAY_URL dan AGENTMON_ADMIN_SECRET)",
  "  devices                   daftar HP yang terpasang (butuh laptop yang sudah terdaftar di relay)",
  "  revoke <nomor>            cabut sebuah HP yang hilang (butuh laptop yang sudah terdaftar di relay)",
  "  setup [--dry-run] [--no-pair] [--relay <alamat>] [--claude-dir <folder>]",
  "                            pasang hook ke Claude Code (aman dijalankan berulang), lalu tampilkan QR pairing",
  "  uninstall [--dry-run] [--purge-data [--purge-policy]] [--purge-checkpoints] [--skip-relay]",
  "                            hapus hook AgentMon, copot autostart, hentikan daemon, cabut dari relay (data lokal ditawarkan)",
  "  autostart install [--hold] | remove | status",
  "                            nyalakan daemon otomatis saat masuk ke laptop (tanpa hak admin) dan nyalakan lagi bila mati",
  "  policy test|preset        uji aturan otomatis tanpa menjalankan perintah (lihat docs/policy.md)",
  "  ai-summary status | on --yes | off",
  "  second-opinion status | on --yes [--model <nama>] | off",
  "                            ringkasan giliran buatan AI (opt-in, memakai kuota agent Anda; bawaan mati)",
  "  telegram setup --yes | status | off",
  "                            approval lewat Telegram untuk risiko rendah dan sedang (opt-in; baca docs/telegram.md)",
  "  pair                      pasangkan HP lewat QR (butuh relay terdaftar dan AGENTMON_APP_URL)",
].join("\n");

/** Menjalankan satu perintah. Mengembalikan kode keluar (0 = berhasil). */
export async function runCli(argv: string[], deps: CliDeps): Promise<number> {
  const [command, ...rest] = argv;
  // Meminta bantuan bukan galat: kode keluar 0, supaya pnpm tidak menambahkan baris merah ERR_PNPM_... yang membuat pemula mengira ada yang rusak.
  if (!command || command === "help" || command === "--help" || command === "-h") {
    deps.out(USAGE);
    return 0;
  }
  if (!["status", "pause", "resume", "restart", "approve", "deny", "ui", "pair", "devices", "revoke", "register", "policy", "setup", "autostart", "uninstall", "ai-summary", "second-opinion", "telegram"].includes(command)) {
    deps.err(`Perintah tidak dikenal: ${command}`);
    deps.err(USAGE);
    return 2;
  }
  const home = deps.env.AGENTMON_HOME ?? agentmonHome();

  // `policy` hanya menguji dan mencetak aturan; tidak menyentuh daemon.
  if (command === "policy") return runPolicy(rest, deps, home);

  // `telegram` hanya mengurus pengaturan; daemon membacanya ulang sendiri.
  if (command === "telegram") return runTelegram(rest, deps, home);

  // `ai-summary` menyalakan atau mematikan ringkasan AI; hanya menulis berkas pengaturan (daemon membacanya ulang tiap kali), tidak butuh daemon.
  if (command === "ai-summary") {
    const [action, ...flags] = rest;
    const unknown = flags.filter((f) => f !== "--yes");
    if (!["status", "on", "off"].includes(action ?? "") || unknown.length > 0 || (flags.length > 0 && action !== "on")) {
      deps.err("Pemakaian: ai-summary status | ai-summary on --yes | ai-summary off");
      return 2;
    }
    if (action === "status") {
      const config = loadAiSummaryConfig(home);
      deps.out(config.enabled ? `Ringkasan AI: MENYALA (model ${config.model}, batas ${config.timeoutSeconds} detik)` : "Ringkasan AI: mati (bawaan)");
      return 0;
    }
    if (action === "off") {
      setAiSummaryEnabled(home, false);
      deps.out("Ringkasan AI dimatikan. Tidak ada panggilan baru ke agent; yang sedang berjalan dihentikan.");
      return 0;
    }
    // `on`: menyalakan hanya setelah penjelasan kuota dibaca dan disetujui lewat --yes.
    if (!flags.includes("--yes")) {
      deps.out(QUOTA_NOTICE);
      deps.err("Belum dinyalakan. Setuju? Jalankan: ai-summary on --yes");
      return 1;
    }
    setAiSummaryEnabled(home, true);
    deps.out(`${QUOTA_NOTICE}\n\nRingkasan AI dinyalakan.`);
    return 0;
  }

  // `second-opinion` (#056): sama seperti `ai-summary`, hanya menulis berkas pengaturan.
  if (command === "second-opinion") {
    const [action, ...flags] = rest;
    const usage = "Pemakaian: second-opinion status | second-opinion on --yes [--model <nama>] | second-opinion off";
    let yes = false;
    let model: string | undefined;
    for (let i = 0; i < flags.length; i++) {
      if (flags[i] === "--yes" && action === "on") yes = true;
      else if (flags[i] === "--model" && action === "on" && SAFE_MODEL.test(flags[i + 1] ?? "")) model = flags[++i];
      else {
        deps.err(usage);
        return 2;
      }
    }
    if (action === "status") {
      const config = loadSecondOpinionConfig(home);
      deps.out(config.enabled ? `Pendapat kedua: MENYALA (model ${config.model}, batas ${config.timeoutSeconds} detik)` : "Pendapat kedua: mati (bawaan)");
      return 0;
    }
    if (action === "off") {
      setSecondOpinion(home, { enabled: false });
      deps.out("Pendapat kedua dimatikan. Tidak ada panggilan baru; yang sedang berjalan dihentikan.");
      return 0;
    }
    if (action !== "on") {
      deps.err(usage);
      return 2;
    }
    if (!yes) {
      deps.out(OPINION_NOTICE);
      deps.err("Belum dinyalakan. Setuju? Jalankan: second-opinion on --yes");
      return 1;
    }
    setSecondOpinion(home, { enabled: true, ...(model ? { model } : {}) });
    deps.out(`${OPINION_NOTICE}\n\nPendapat kedua dinyalakan.`);
    return 0;
  }

  // `autostart` mengatur penyalaan otomatis daemon saat masuk ke laptop; tidak butuh daemon yang sedang berjalan.
  if (command === "autostart") {
    const [action, ...flags] = rest;
    const hold = flags.includes("--hold");
    const unknown = flags.filter((f) => f !== "--hold");
    if (!["install", "remove", "status"].includes(action ?? "") || unknown.length > 0 || (hold && action !== "install")) {
      deps.err("Pemakaian: autostart install [--hold] | autostart remove | autostart status");
      return 2;
    }
    const base = { env: deps.env, out: deps.out, err: deps.err, dataDir: resolve(home), ...deps.autostart };
    if (action === "install") return installAutostart({ ...base, hold });
    if (action === "remove") return removeAutostart(base);
    return reportAutostart(base);
  }

  // `uninstall` mengembalikan komputer ke keadaan sebelum AgentMon; tidak butuh daemon yang sedang berjalan.
  if (command === "uninstall") {
    const flags = new Set(["--dry-run", "--purge-data", "--purge-policy", "--purge-checkpoints", "--skip-relay"]);
    let claudeDir: string | undefined;
    const given = new Set<string>();
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i]!;
      if (arg === "--claude-dir") {
        claudeDir = rest[++i];
        if (!claudeDir || claudeDir.startsWith("--")) {
          deps.err("--claude-dir butuh nama folder (path absolut), bukan opsi lain.");
          return 2;
        }
      } else if (flags.has(arg)) given.add(arg);
      else {
        deps.err(`Argumen tidak dikenal untuk uninstall: ${arg}`);
        deps.err("Pemakaian: uninstall [--dry-run] [--purge-data [--purge-policy]] [--purge-checkpoints] [--skip-relay] [--claude-dir <folder>]");
        return 2;
      }
    }
    if (given.has("--purge-policy") && !given.has("--purge-data")) {
      deps.err("--purge-policy hanya bermakna bersama --purge-data.");
      return 2;
    }
    const portText = deps.env.AGENTMON_PORT;
    const uninstallPort = portText === undefined ? DEFAULT_PORT : Number(portText);
    if (!Number.isInteger(uninstallPort) || uninstallPort < 1 || uninstallPort > 65535) {
      deps.err(`AGENTMON_PORT tidak valid: ${portText}`);
      return 1;
    }
    return runUninstall({
      home,
      env: deps.env,
      out: deps.out,
      err: deps.err,
      port: uninstallPort,
      dryRun: given.has("--dry-run"),
      purgeData: given.has("--purge-data"),
      purgePolicy: given.has("--purge-policy"),
      purgeCheckpoints: given.has("--purge-checkpoints"),
      skipRelay: given.has("--skip-relay"),
      ...(claudeDir ? { claudeDir } : {}),
      ...(deps.uninstall ?? {}),
    });
  }

  // `setup` memasang hook ke pengaturan Claude Code dan menawarkan pairing; tidak butuh daemon yang sedang berjalan.
  if (command === "setup") {
    let claudeDir: string | undefined;
    let dryRun = false;
    let noPair = false;
    let setupRelay: string | undefined;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i]!;
      if (arg === "--dry-run") dryRun = true;
      else if (arg === "--no-pair") noPair = true;
      else if (arg === "--relay") {
        setupRelay = rest[++i];
        if (!setupRelay || setupRelay.startsWith("--")) {
          deps.err("--relay butuh alamat relay, misalnya https://relay.contoh.com/relay");
          return 2;
        }
      }
      else if (arg === "--claude-dir") {
        claudeDir = rest[++i];
        if (!claudeDir || claudeDir.startsWith("--")) {
          deps.err("--claude-dir butuh nama folder (path absolut), bukan opsi lain.");
          return 2;
        }
      } else {
        deps.err(`Argumen tidak dikenal untuk setup: ${arg}`);
        return 2;
      }
    }
    const portText = deps.env.AGENTMON_PORT;
    const setupPort = portText === undefined ? DEFAULT_PORT : Number(portText);
    if (!Number.isInteger(setupPort) || setupPort < 1 || setupPort > 65535) {
      deps.err(`AGENTMON_PORT tidak valid: ${portText}`);
      return 1;
    }
    return runSetup({
      home,
      env: deps.env,
      out: deps.out,
      err: deps.err,
      port: setupPort,
      dryRun,
      noPair,
      ...(setupRelay ? { relayUrl: setupRelay } : {}),
      ...(claudeDir ? { claudeDir } : {}),
      ...(deps.pair ? { pairOverrides: deps.pair } : {}),
    });
  }

  // `register` berbicara dengan relay memakai RAHASIA ADMIN (bukan token laptop, yang justru dibuat oleh perintah ini).
  if (command === "register") {
    let name: string | undefined;
    let relayFlag: string | undefined;
    let rotate = false;
    let printToken = false;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i] as string;
      if (arg === "--rotate") rotate = true;
      else if (arg === "--print-token") printToken = true;
      else if (arg === "--name" || arg === "--relay") {
        const value = rest[++i];
        if (value === undefined || value.startsWith("--")) {
          deps.err(`${arg} butuh nilai.`);
          return 2;
        }
        if (arg === "--name") name = value;
        else relayFlag = value;
      } else {
        // Argumen yang bukan pilihan TIDAK dicetak: bisa saja rahasia admin yang keliru diketik sebagai argumen.
        deps.err(arg.startsWith("--") ? `Pilihan tidak dikenal: ${arg}` : "Argumen tidak dikenal. Rahasia admin diisi lewat AGENTMON_ADMIN_SECRET, bukan sebagai argumen.");
        deps.err(USAGE);
        return 2;
      }
    }
    const relayUrl = relayFlag ?? deps.env.AGENTMON_RELAY_URL;
    const adminSecret = deps.env.AGENTMON_ADMIN_SECRET;
    if (!relayUrl || !adminSecret) {
      deps.err(`Belum diisi: ${[!relayUrl && "alamat relay (AGENTMON_RELAY_URL atau --relay)", !adminSecret && "AGENTMON_ADMIN_SECRET"].filter(Boolean).join(", ")}`);
      deps.err("  AGENTMON_RELAY_URL      alamat relay, misalnya https://relay.contoh.com");
      deps.err("  AGENTMON_ADMIN_SECRET   rahasia admin relay (ADMIN_SECRET di relay). Isi lewat lingkungan, bukan argumen perintah,");
      deps.err("                          supaya tidak tercatat di riwayat shell.");
      return 1;
    }
    return runRegister({
      relayUrl,
      adminSecret,
      home,
      ...(name !== undefined ? { name } : {}),
      rotate,
      printToken,
      allowInsecure: deps.env.AGENTMON_RELAY_INSECURE === "1",
      envOverridesSaved: Boolean(deps.env.AGENTMON_RELAY_URL?.trim() && deps.env.AGENTMON_RELAY_TOKEN?.trim()),
      out: deps.out,
      err: deps.err,
      ...(deps.pair?.fetch ? { fetch: deps.pair.fetch } : {}),
      ...(deps.hostname ? { hostname: deps.hostname } : {}),
    });
  }

  // Pengaturan relay: dari lingkungan, atau dari berkas yang disimpan `register`.
  const relayConfigOrExplain = (): { relayUrl: string; token: string } | undefined => {
    try {
      const config = resolveRelayConfig(deps.env, home);
      if (config) return config;
    } catch (error) {
      deps.err(error instanceof Error ? error.message : String(error));
      return undefined;
    }
    deps.err("Laptop ini belum terhubung ke relay. Daftarkan dulu dengan perintah register, atau isi AGENTMON_RELAY_URL dan AGENTMON_RELAY_TOKEN.");
    return undefined;
  };

  // `pair` berbicara dengan RELAY, bukan dengan daemon lokal, jadi tidak butuh token daemon
  // dan tetap bisa dijalankan walau daemon belum pernah dinyalakan.
  if (command === "pair") {
    const relayConfig = relayConfigOrExplain();
    if (!relayConfig) return 1;
    if (!deps.env.AGENTMON_APP_URL) {
      deps.err("Variabel lingkungan belum diisi: AGENTMON_APP_URL");
      deps.err("  AGENTMON_APP_URL       alamat aplikasi HP (PWA)");
      return 1;
    }
    const placeholder = findPlaceholder(deps.env.AGENTMON_APP_URL);
    if (placeholder) {
      deps.err(`AGENTMON_APP_URL masih berisi tulisan contoh "${placeholder}" dari tutorial: ${deps.env.AGENTMON_APP_URL}`);
      deps.err("Ganti dengan alamat aplikasi HP Anda dari Cloudflare Pages (mirip https://agentmon-abcd.pages.dev), lalu jalankan lagi.");
      return 2;
    }
    return runPair({
      relayUrl: relayConfig.relayUrl,
      machineToken: relayConfig.token,
      appUrl: deps.env.AGENTMON_APP_URL,
      out: deps.out,
      err: deps.err,
      e2e: defaultE2ePairOptions(home),
      ...deps.pair,
    });
  }

  // `devices` dan `revoke` juga berbicara dengan relay (token laptop), bukan dengan daemon lokal.
  if (command === "devices" || command === "revoke") {
    const relayConfig = relayConfigOrExplain();
    if (!relayConfig) return 1;
    const common = {
      relayUrl: relayConfig.relayUrl,
      machineToken: relayConfig.token,
      out: deps.out,
      err: deps.err,
      ...(deps.pair?.fetch ? { fetch: deps.pair.fetch } : {}),
      e2eHome: home,
    };
    if (command === "devices") return runListDevices(common);
    const deviceId = rest[0];
    if (!deviceId) {
      deps.err("Sebutkan nomor HP yang dicabut. Lihat daftarnya dengan: devices");
      return 2;
    }
    return runRevokeDevice({ ...common, deviceId });
  }

  // Port dan token dibaca dengan cara yang sama seperti daemon.
  const portText = deps.env.AGENTMON_PORT;
  const port = portText === undefined ? DEFAULT_PORT : Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    deps.err(`AGENTMON_PORT tidak valid: ${portText}`);
    return 1;
  }
  let token: string;
  try {
    token = readFileSync(paths(home).token, "utf8").trim();
  } catch {
    deps.err(`Daemon belum pernah dijalankan (berkas token tidak ada di ${home}).`);
    return 1;
  }

  // Rincian tambahan `status`: relay, HP terpasang, dan autostart.
  const printStatusDetails = async (status: DaemonStatus, daemonPort: number) => {
    deps.out(`Daemon: berjalan di 127.0.0.1:${daemonPort}`);
    const policy = status.policy;
    if (policy) {
      for (const problem of policy.problems) deps.out(`PERINGATAN aturan otomatis: ${problem}`);
      if (policy.problems.length > 0) deps.out("Aturan otomatis: berkas bermasalah, tidak ada izin yang diputuskan otomatis (semuanya naik ke HP)");
      else if (policy.rules === 0) deps.out("Aturan otomatis: belum ada (semua izin naik ke HP)");
      else deps.out(`Aturan otomatis: ${policy.rules} aturan (${policy.allow} izinkan)`);
    }
    const relay = status.relay;
    if (!relay) deps.out("Relay: tidak dilaporkan (daemon versi lama: jalankan `cli restart`)");
    else if (relay.state === "off") deps.out("Relay: tidak dipakai (daftarkan laptop ini dengan `register`)");
    else if (relay.state === "ready") deps.out(`Relay: tersambung${relay.phoneReachable ? ", ada HP yang online" : ", tetapi tidak ada HP yang online"}`);
    else if (relay.state === "connecting") deps.out("Relay: menyambung...");
    else deps.out("Relay: terputus, mencoba lagi");
    let relayConfig: { relayUrl: string; token: string } | undefined;
    try {
      relayConfig = resolveRelayConfig(deps.env, home);
    } catch {
      relayConfig = undefined;
    }
    // Pemeriksaan relay dan autostart berjalan BERSAMAAN supaya `status` tidak menjumlahkan waktu tunggunya.
    const devicesLine = (async (): Promise<string> => {
      if (!relayConfig) return "Perangkat: tidak diketahui (laptop belum terdaftar ke relay)";
      // Token laptop tidak boleh dikirim sebagai teks biasa ke host lain: aturan yang sama dengan klien relay daemon.
      try {
        toWebSocketUrl(relayConfig.relayUrl, deps.env.AGENTMON_RELAY_INSECURE === "1");
      } catch {
        return "Perangkat: tidak diketahui (alamat relay tidak terenkripsi; pakai https atau izinkan dengan AGENTMON_RELAY_INSECURE=1)";
      }
      const count = await countPairedDevices({ relayUrl: relayConfig.relayUrl, machineToken: relayConfig.token, ...(deps.pair?.fetch ? { fetch: deps.pair.fetch } : {}) });
      return count === undefined ? "Perangkat: tidak diketahui (relay tidak terjangkau)" : `Perangkat: ${count} HP terpasang`;
    })();
    const autoStatus = (deps.autostartStatus ?? (() => autostartStatus({ env: deps.env, out: deps.out, err: deps.err, dataDir: resolve(home) })))();
    deps.out(await devicesLine);
    const auto = await autoStatus;
    deps.out(auto.supported ? (auto.enabled ? `Mulai otomatis: aktif (${auto.mechanism}${auto.detail ? `; ${auto.detail}` : ""})` : "Mulai otomatis: belum dipasang (pasang dengan: autostart install)") : `Mulai otomatis: ${auto.mechanism}`);
  };

  const notRunning = () => {
    deps.err(`Daemon tidak berjalan di 127.0.0.1:${port}. Jalankan dulu dengan: pnpm --filter @agentmon/bridge daemon`);
    deps.err("  Agar daemon menyala sendiri setiap kali Anda masuk ke laptop: pnpm --filter @agentmon/bridge cli autostart install");
    return 1;
  };

  // `restart`: daemon membaca kodenya sekali saat menyala, jadi setelah `git pull` + `pnpm install` daemon lama harus dihentikan.
  // Autostart (Windows, macOS, Linux) menyalakannya lagi sendiri dengan kode yang baru; tanpa autostart, pengguna diberi tahu caranya.
  if (command === "restart") {
    const portOpen = deps.restart?.portOpen ?? isPortOpen;
    const stopDaemon = deps.restart?.stopDaemon ?? defaultStopDaemon;
    const startCommand = "pnpm --filter @agentmon/bridge cli autostart install --hold";
    if (!(await portOpen(port))) {
      deps.err(`Daemon tidak sedang berjalan di 127.0.0.1:${port}, jadi tidak ada yang perlu dimulai ulang.`);
      deps.err(`  Nyalakan (dan buat menyala otomatis tiap masuk laptop) dengan: ${startCommand}`);
      return 1;
    }
    if (!(await stopDaemon(port, token))) {
      deps.err("Daemon yang berjalan tidak mau dihentikan dari sini (mungkin milik instalasi AgentMon lain, atau versi lama tanpa perintah berhenti).");
      deps.err("  Hentikan manual: tutup jendela terminal tempat daemon berjalan, atau mulai ulang laptop. Lalu jalankan:");
      deps.err(`  ${startCommand}`);
      return 1;
    }
    deps.out("Daemon lama diminta berhenti...");
    if (!(await waitFor(async () => !(await portOpen(port)), deps.restart?.stopWaitMs ?? 10_000))) {
      deps.err(`Daemon belum berhenti setelah 10 detik. Periksa ${paths(home).log}, atau mulai ulang laptop.`);
      return 1;
    }
    const auto = await (deps.autostartStatus ?? (() => autostartStatus({ env: deps.env, out: deps.out, err: deps.err, dataDir: resolve(home) })))();
    if (!auto.enabled) {
      deps.out("Daemon sudah berhenti. Autostart belum dipasang, jadi nyalakan lagi dengan:");
      deps.out(`  ${startCommand}`);
      return 0;
    }
    deps.out("Menunggu autostart menyalakannya lagi dengan kode terbaru (biasanya beberapa detik, paling lama sekitar 40 detik)...");
    if (!(await waitFor(() => portOpen(port), deps.restart?.startWaitMs ?? 60_000))) {
      deps.err(`Daemon belum menyala lagi setelah 60 detik. Periksa ${paths(home).log}, lalu jalankan: ${startCommand}`);
      return 1;
    }
    deps.out(`Daemon menyala lagi di 127.0.0.1:${port}. Cek dengan: pnpm --filter @agentmon/bridge cli status`);
    return 0;
  }

  if (command === "ui") {
    // Kredensial ditaruh di FRAGMEN alamat (setelah #): fragmen tidak pernah dikirim ke server dan
    // tidak masuk log. Halaman membacanya lalu langsung menghapusnya dari alamat.
    deps.out(`http://127.0.0.1:${port}/dev#${token}`);
    deps.err("Alamat ini berisi kredensial; jangan dibagikan. Halaman hanya ada bila daemon dijalankan dengan AGENTMON_DEV_UI=1.");
    return 0;
  }

  if (command === "status" || command === "pause" || command === "resume") {
    const method = command === "status" ? "GET" : "POST";
    const reply = await call(port, token, method, `/${command}`);
    if (!reply) return notRunning();
    if (reply.status !== 200) {
      deps.err(`Daemon menolak perintah (${reply.status}).`);
      return 1;
    }
    const status = reply.body as DaemonStatus & { released?: number };
    deps.out(status.message);
    if (command === "status") await printStatusDetails(status, port);
    if (command === "pause" && status.released) deps.out(`${status.released} permintaan yang menunggu dilepas ke terminal.`);
    for (const p of status.pending) {
      const change = p.change ? `  perubahan: ${p.change}` : "";
      const sensitive = p.sensitive ? `  [SENSITIF: ${p.sensitive.join(", ")}]` : "";
      deps.out(`  - ${p.approvalId.slice(0, 8)}  alat=${p.toolName}${change}${sensitive}  kedaluwarsa ${p.expiresAt}`);
    }
    return 0;
  }

  // approve / deny: [id] [komentar...]
  const decision = command === "approve" ? "approve" : "deny";
  const statusReply = await call(port, token, "GET", "/status");
  if (!statusReply) return notRunning();
  const pending = (statusReply.body as DaemonStatus).pending;

  // Id boleh diawali saja (8 karakter pertama cukup), dan boleh dilewati bila hanya ada satu
  // permintaan yang menunggu. Kata pertama dianggap id hanya bila cocok dengan permintaan yang ada.
  const first = rest[0];
  const byPrefix = first === undefined ? [] : pending.filter((p) => p.approvalId.startsWith(first));
  let target: (typeof pending)[number] | undefined;
  let commentWords = rest;
  if (byPrefix.length > 1) {
    deps.err(`Id "${first}" cocok dengan ${byPrefix.length} permintaan. Tulis lebih panjang.`);
    return 1;
  }
  if (byPrefix.length === 1) {
    target = byPrefix[0];
    commentWords = rest.slice(1);
  } else if (pending.length === 1) {
    target = pending[0];
  }
  if (!target) {
    deps.err(pending.length === 0 ? "Tidak ada permintaan yang sedang menunggu." : "Ada beberapa permintaan; sebutkan id-nya (lihat `status`).");
    return 1;
  }

  const comment = commentWords.join(" ").trim();
  const reply = await call(port, token, "POST", "/decision", {
    approvalId: target.approvalId,
    decision,
    ...(comment ? { comment } : {}),
  });
  if (!reply) return notRunning();
  if (reply.status === 200) {
    deps.out(`${decision === "approve" ? "Disetujui" : "Ditolak"}: ${target.toolName}`);
    return 0;
  }
  const body = reply.body as { error?: string; status?: string };
  deps.err(`Gagal (${reply.status}): ${body.error ?? "tidak diketahui"}${body.status ? ` (hasil sebenarnya: ${body.status})` : ""}`);
  return 1;
}
