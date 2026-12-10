// UJI UJUNG-KE-UJUNG pendaftaran laptop (issue #47): relay asli (PGlite) + CLI laptop asli + daemon asli + pairing HP.
//
// Berjalan MANUAL (tidak di CI: menjalankan beberapa proses dan butuh beberapa detik):
//   pnpm e2e:register
// Semua proses anak dihentikan di akhir, dan folder data sementara dihapus. Keluar dengan kode 0 hanya bila semuanya lulus.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fileURLToPath } from "node:url";
const ROOT = fileURLToPath(new URL("../packages", import.meta.url)).replaceAll("\\", "/");
const { createTestDatabase } = await import(new URL("server/src/db/testing.ts", new URL("../packages/", import.meta.url)).href);
const { createDbDirectory } = await import(new URL("server/src/db/directory.ts", new URL("../packages/", import.meta.url)).href);
const { createMachineRegistry } = await import(new URL("server/src/db/machines.ts", new URL("../packages/", import.meta.url)).href);
const { createPairingService } = await import(new URL("server/src/db/pairing.ts", new URL("../packages/", import.meta.url)).href);
const { createStore } = await import(new URL("server/src/db/index.ts", new URL("../packages/", import.meta.url)).href);
const { startRelayServer } = await import(new URL("server/src/node.ts", new URL("../packages/", import.meta.url)).href);

const SECRET = "e2e-rahasia-admin-yang-panjang-0123456789abcdef";
const TSX = `${ROOT}/bridge/node_modules/tsx/dist/cli.mjs`;
const results: Array<[string, boolean, string]> = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push([name, ok, detail]);
  console.log(`${ok ? "LULUS" : "GAGAL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

const handle = await createTestDatabase();
const directory = createDbDirectory(handle.db);
const pairingService = createPairingService(handle.db);
const relay = await startRelayServer({
  directory,
  port: 0,
  host: "127.0.0.1",
  pairing: { pairing: pairingService, directory },
  // API untuk HP (seperti relay produksi): pairing E2E membaca kotak suratnya lewat /api/e2e/messages.
  deviceApi: { directory, store: createStore(handle.db), devices: pairingService },
  admin: { secret: SECRET, registry: createMachineRegistry(handle.db) },
});
const relayUrl = `http://127.0.0.1:${relay.port}`;
const home = mkdtempSync(join(tmpdir(), "agentmon-e2e-"));
const children: ChildProcess[] = [];

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

function cli(script: string, args: string[], env: Record<string, string>): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [TSX, `${ROOT}/bridge/src/${script}`, ...args], { cwd: `${ROOT}/bridge`, env: { ...process.env, AGENTMON_HOME: home, AGENTMON_CHECKPOINT: "0", ...env } });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => resolve({ code: code ?? -1, out, err }));
  });
}
const waitFor = async (fn: () => boolean | Promise<boolean>, ms = 25000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
};

try {
  // 1. Rahasia salah ditolak.
  const bad = await cli("cli-main.ts", ["register"], { AGENTMON_RELAY_URL: relayUrl, AGENTMON_ADMIN_SECRET: "rahasia-yang-salah-sekali-0123456789abcdef" });
  check("rahasia admin salah ditolak (kode 1), tidak ada laptop terdaftar, tidak ada berkas pengaturan", bad.code === 1 && !existsSync(join(home, "relay.json")), bad.err.trim().split("\n")[0] ?? "");

  // 2. Daftar dengan rahasia benar.
  const reg = await cli("cli-main.ts", ["register", "--name", "Laptop E2E"], { AGENTMON_RELAY_URL: relayUrl, AGENTMON_ADMIN_SECRET: SECRET });
  const saved = existsSync(join(home, "relay.json")) ? (JSON.parse(readFileSync(join(home, "relay.json"), "utf8")) as { relayUrl: string; token: string }) : undefined;
  check("register berhasil (kode 0) dan menyimpan relay.json", reg.code === 0 && saved?.relayUrl === relayUrl, reg.out.trim().split("\n")[0] ?? reg.err);
  check("token TIDAK tercetak di layar, rahasia admin juga tidak", !!saved && !reg.out.includes(saved.token) && !reg.err.includes(saved.token) && !reg.out.includes(SECRET) && !reg.err.includes(SECRET));
  const machineId = readFileSync(join(home, "machine-id"), "utf8").trim();
  check("token yang tersimpan dikenali relay untuk nomor laptop ini", !!saved && (await directory.authenticate("machine", saved.token)) === machineId);

  // 3. Daftar dua kali tanpa --rotate ditolak.
  const again = await cli("cli-main.ts", ["register"], { AGENTMON_RELAY_URL: relayUrl, AGENTMON_ADMIN_SECRET: SECRET });
  check("mendaftar lagi tanpa --rotate ditolak", again.code === 1 && again.err.includes("--rotate"));

  // 4. Daemon asli tersambung memakai pengaturan tersimpan (tanpa variabel AGENTMON_RELAY_*).
  const daemonPort = await freePort();
  const daemon = spawn(process.execPath, [TSX, `${ROOT}/bridge/src/main.ts`], {
    cwd: `${ROOT}/bridge`,
    env: { ...process.env, AGENTMON_HOME: home, AGENTMON_PORT: String(daemonPort), AGENTMON_CHECKPOINT: "0", AGENTMON_RELAY_URL: "", AGENTMON_RELAY_TOKEN: "" },
  });
  children.push(daemon);
  let daemonOut = "";
  daemon.stdout.on("data", (d) => (daemonOut += d));
  daemon.stderr.on("data", (d) => (daemonOut += d));
  const online = await waitFor(() => relay.hub.isMachineOnline(machineId));
  check("daemon asli tersambung ke relay memakai pengaturan dari berkas", online, daemonOut.split("\n").find((l) => l.includes("Relay:")) ?? "");

  // 5. Pairing TERENKRIPSI: laptop menjalankan `pair` (kode yang sama dengan CLI, token dari berkas) dan "HP" memakai kode pairing
  //    aplikasi HP sungguhan (pairE2e: kunci publik + bukti rahasia QR, verifikasi tantangan, buka kunci data). `pair` versi sekarang
  //    menolak HP tanpa kunci enkripsi, jadi menukar kode polos seperti dulu sudah tidak mewakili pengguna.
  //    Dijalankan di proses ini karena pertanyaan sidik jari di laptop butuh terminal; jawabannya "ya" lewat opsi `confirm` (khusus uji).
  const { runPair } = await import(new URL("bridge/src/pairing.ts", new URL("../packages/", import.meta.url)).href);
  const { loadOrCreateMachineId } = await import(new URL("bridge/src/home.ts", new URL("../packages/", import.meta.url)).href);
  const { parsePairingUrl } = await import(new URL("shared/src/pairing.ts", new URL("../packages/", import.meta.url)).href);
  const { loadSodium } = await import(new URL("shared/src/crypto/index.ts", new URL("../packages/", import.meta.url)).href);
  const { pairE2e } = await import(new URL("web/src/e2e/pair.ts", new URL("../packages/", import.meta.url)).href);
  const { openKeyring, memoryBackend } = await import(new URL("web/src/e2e/keyring.ts", new URL("../packages/", import.meta.url)).href);

  const memoryStorage = (): Storage => {
    const items = new Map<string, string>();
    return {
      get length() {
        return items.size;
      },
      clear: () => items.clear(),
      getItem: (k: string) => items.get(k) ?? null,
      key: (i: number) => [...items.keys()][i] ?? null,
      removeItem: (k: string) => void items.delete(k),
      setItem: (k: string, v: string) => void items.set(k, String(v)),
    };
  };
  let pairOut = "";
  let fingerprintAsked = "";
  const laptop = runPair({
    relayUrl: saved!.relayUrl,
    machineToken: saved!.token,
    appUrl: "https://app.contoh.com",
    out: (t: string) => (pairOut += `${t}\n`),
    err: (t: string) => (pairOut += `${t}\n`),
    renderQr: async () => "",
    pollMs: 300,
    e2e: { home, machineId: loadOrCreateMachineId(home), machineName: "Laptop E2E", confirm: async (q: string) => ((fingerprintAsked = q), true) },
  }) as Promise<number>;
  const gotUrl = await waitFor(() => /#c=/.test(pairOut));
  const link = parsePairingUrl(/https:\/\/app\.contoh\.com\/\S+/.exec(pairOut)?.[0] ?? "");
  check("pair menampilkan tautan pairing terenkripsi dari relay (memakai token dari berkas)", gotUrl && !!link?.secret && !!link?.laptopKey && link?.machineId === machineId);
  if (link) {
    const s = await loadSodium();
    const keyring = await openKeyring(s, memoryBackend(), (fn: () => Promise<unknown>) => fn());
    const storage = memoryStorage();
    let fingerprint = "";
    const phone = await pairE2e(link, "iPhone E2E", { s, keyring, storage, pollMs: 200, waitMs: 20_000 }, (phase: { step: string; fingerprint?: string }) => {
      if (phase.step === "confirm") fingerprint = phase.fingerprint ?? "";
    });
    check("HP menukar kode dengan kunci enkripsi dan menerima kunci data dari laptop yang baru didaftarkan", phone.status === "success" && phone.machine?.id === machineId && phone.machine?.name === "Laptop E2E" && !!keyring.machine(machineId), phone.status);
    check("laptop meminta konfirmasi dengan sidik jari yang sama dengan yang tampil di HP", fingerprint.length > 0 && pairOut.replace(/(\d) (?=\d)/g, "$1").includes(fingerprint) && fingerprintAsked.includes("iPhone E2E"), fingerprint);
    const code = await Promise.race([laptop, new Promise<number>((r) => setTimeout(() => r(-99), 15000))]);
    check("pair mendeteksi HP baru dan selesai (kode 0)", code === 0, `kode ${code}`);
  }

  // 6. devices asli (token dari berkas) melihat HP itu.
  const devices = await cli("cli-main.ts", ["devices"], { AGENTMON_RELAY_URL: "", AGENTMON_RELAY_TOKEN: "" });
  check("devices menampilkan HP yang terpasang", devices.code === 0 && devices.out.includes("iPhone E2E"), devices.out.trim().split("\n").at(-1) ?? "");

  // 7. --rotate: token baru tersimpan dan sambungan daemon lama diputus relay.
  const before = saved!.token;
  const rot = await cli("cli-main.ts", ["register", "--rotate"], { AGENTMON_RELAY_URL: relayUrl, AGENTMON_ADMIN_SECRET: SECRET });
  const after = (JSON.parse(readFileSync(join(home, "relay.json"), "utf8")) as { token: string }).token;
  check("--rotate menghasilkan token baru dan menyimpannya", rot.code === 0 && after !== before);
  check("token lama tidak berlaku lagi, token baru berlaku", (await directory.authenticate("machine", before)) === undefined && (await directory.authenticate("machine", after)) === machineId);
  const dropped = await waitFor(() => !relay.hub.isMachineOnline(machineId), 8000);
  check("daemon lama (token lama) diputus relay seketika", dropped);
} catch (error) {
  check("tidak ada galat tak terduga", false, error instanceof Error ? error.message : String(error));
} finally {
  for (const child of children) child.kill();
  await new Promise((r) => setTimeout(r, 500));
  await relay.stop();
  await handle.close();
  rmSync(home, { recursive: true, force: true });
  const failed = results.filter(([, ok]) => !ok).length;
  console.log(`\nHASIL: ${results.length - failed} lulus, ${failed} gagal`);
  process.exitCode = failed === 0 ? 0 : 1;
}
