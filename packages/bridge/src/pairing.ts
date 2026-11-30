// =====================================================================================
// FILE INI: perintah `pair` di laptop = "MENCETAK TIKET QR" lalu menunggu HP memindainya.
// =====================================================================================
//
// Urutan kerjanya:
//   1. Catat HP yang sudah terpasang (supaya yang lama tidak dianggap baru).
//   2. Minta kode sekali pakai ke relay (butuh token laptop).
//   3. Tampilkan kode itu sebagai QR di terminal, juga sebagai tulisan alamat untuk jaga-jaga.
//   4. Tunggu: tiap beberapa detik tanya relay "sudah ada HP baru?". Begitu ada, beri tahu
//      namanya dan selesai. Bila kode kedaluwarsa duluan, beri tahu dan keluar.
//
// ANALOGI: seperti mencetak tiket antrean lalu menunggu di loket sampai tiketnya dipanggil.
//
// QR berisi alamat aplikasi HP (PWA) dengan kode di FRAGMEN alamat (lihat @agentmon/shared
// pairing.ts), jadi kode tidak masuk log server mana pun dan tempat rahasia E2E nanti sudah siap.
//
// Semua yang berhubungan dengan dunia luar (jaringan, jam, tidur, pencetak QR) bisa diganti dari
// luar, supaya test berjalan cepat dan tidak butuh relay sungguhan.
import {
  buildPairingUrl,
  PairCodeResponseSchema,
  PairedDevicesResponseSchema,
  sanitizeForTerminal,
  type PairedDevice,
} from "@agentmon/shared";
import { generatePairingSecret, loadSodium } from "@agentmon/shared/crypto";
import { createHash } from "node:crypto";
import { loadE2e, revokeE2eDevice } from "./e2e-store";
import { loadOrCreateMachineId } from "./home";
import { confirmE2eDevice, confirmLegacyDevice, prepareE2eSession, type DeviceIo, type E2ePairOptions, type E2eSession } from "./pairing-e2e";
import { renderQrForTerminal } from "./qr";

export type PairOptions = {
  /** Alamat dasar relay, misalnya https://relay.contoh.com */
  relayUrl: string;
  /** Token laptop untuk relay. */
  machineToken: string;
  /** Alamat aplikasi HP (PWA) yang dibuka QR. */
  appUrl: string;
  out: (text: string) => void;
  err: (text: string) => void;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  pollMs?: number;
  /** Pencetak QR untuk terminal. Bawaannya memakai blok setengah tinggi supaya QR ringkas. */
  renderQr?: (text: string) => Promise<string>;
  /**
   * Pairing terenkripsi ujung-ke-ujung (issue #033). Bila diisi, QR memuat rahasia dan kunci publik laptop, dan HP yang mengirim bahan E2E
   * dikonfirmasi lewat sidik jari di terminal ini. Tanpa ini: pairing lama tanpa enkripsi ujung-ke-ujung.
   */
  e2e?: E2ePairOptions;
};

const REQUEST_TIMEOUT_MS = 10_000;
export const DEFAULT_POLL_MS = 2000;

// Pencetak sendiri (qr.ts): setengah blok, hitam di atas putih, terbaca di terminal gelap maupun terang.
const defaultRenderQr = (text: string): Promise<string> => Promise.resolve(renderQrForTerminal(text));

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Mengembalikan kode keluar: 0 = ada HP baru terpasang, 1 = gagal atau kedaluwarsa. */
export async function runPair(options: PairOptions): Promise<number> {
  const { out, err } = options;
  const http = options.fetch ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => Date.now());
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const render = options.renderQr ?? defaultRenderQr;
  const base = options.relayUrl.replace(/\/+$/, "");
  const auth = { authorization: `Bearer ${options.machineToken}` };

  // Pemeriksaan alamat di awal, supaya salah ketik langsung dijelaskan dengan bahasa manusia.
  try {
    buildPairingUrl(options.appUrl, { code: "x".repeat(32), relayUrl: options.relayUrl });
  } catch (error) {
    err(`Alamat tidak valid: ${error instanceof Error ? error.message : String(error)}. Periksa AGENTMON_RELAY_URL dan AGENTMON_APP_URL.`);
    return 1;
  }

  // Satu fungsi untuk semua panggilan: gagal jaringan dan jawaban aneh dijadikan satu bentuk.
  type Reply = { status: number; body: unknown };
  const call = async (method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<Reply | undefined> => {
    try {
      const res = await http(`${base}${path}`, {
        method,
        headers: body === undefined ? auth : { ...auth, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    } catch {
      return undefined;
    }
  };

  const unreachable = () => {
    err(`Relay tidak terjangkau di ${base}. Periksa alamatnya dan koneksi internet.`);
    return 1;
  };
  const rejected = (status: number) => {
    err(
      status === 401
        ? "Relay menolak token laptop ini (AGENTMON_RELAY_TOKEN salah, atau laptop belum terdaftar di relay)."
        : `Relay menjawab dengan galat ${status}.`,
    );
    return 1;
  };

  // 1. HP yang sudah terpasang sekarang. Juga memeriksa token sejak awal.
  const before = await call("GET", "/pair/devices");
  if (!before) return unreachable();
  if (before.status !== 200) return rejected(before.status);
  const known = new Set<string>();
  const handled = new Set<string>();
  const parsedBefore = PairedDevicesResponseSchema.safeParse(before.body);
  if (!parsedBefore.success) {
    err("Jawaban relay tidak dikenali. Mungkin versi relay tidak cocok.");
    return 1;
  }
  for (const device of parsedBefore.data.devices) known.add(device.id);

  // Kunci enkripsi disiapkan SEBELUM meminta kode: berkas kunci yang rusak tidak boleh menghabiskan jatah kode.
  let session: E2eSession | undefined;
  if (options.e2e) {
    try {
      session = await prepareE2eSession(options.e2e, generatePairingSecret);
    } catch (error) {
      err(`Kunci enkripsi tidak bisa disiapkan: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
  }

  // 2. Minta kode.
  const created = await call("POST", "/pair/code");
  if (!created) return unreachable();
  if (created.status === 429) {
    // Relay memakai 429 untuk dua sebab yang saran perbaikannya berbeda, jadi dibedakan.
    const reason = (created.body as { error?: unknown }).error;
    err(
      reason === "too-many-codes"
        ? "Terlalu banyak kode yang masih berlaku. Tunggu beberapa menit sampai kode lama kedaluwarsa, lalu coba lagi."
        : "Terlalu sering meminta kode. Tunggu sebentar (sekitar setengah menit), lalu coba lagi.",
    );
    return 1;
  }
  if (created.status !== 201) return rejected(created.status);
  const code = PairCodeResponseSchema.safeParse(created.body);
  if (!code.success) {
    err("Jawaban relay tidak dikenali. Mungkin versi relay tidak cocok.");
    return 1;
  }
  const expiresAt = Date.parse(code.data.expiresAt);
  const codeHash = createHash("sha256").update(code.data.code).digest("hex");

  // 3. Tampilkan. Pairing E2E menambahkan rahasia dan kunci publik laptop ke fragmen (tidak pernah dikirim ke server mana pun).
  const url = buildPairingUrl(options.appUrl, { code: code.data.code, relayUrl: options.relayUrl, ...(session ? { secret: session.qr.secret, laptopKey: session.qr.laptopKey, machineId: session.qr.machineId } : {}) });
  out(await render(url));
  out("Pindai QR di atas dengan kamera HP. Bila QR tidak terbaca, buka alamat ini di HP:");
  out(url);
  out(`Berlaku sampai ${new Date(expiresAt).toLocaleTimeString()} dan hanya bisa dipakai sekali. Jangan bagikan ke siapa pun.`);
  out("Menunggu HP...");

  // 4. Menunggu. Gangguan sesaat saat bertanya tidak menghentikan penantian.
  while (now() < expiresAt) {
    await sleep(pollMs);
    const reply = await call("GET", "/pair/devices");
    if (reply?.status !== 200) continue;
    const parsed = PairedDevicesResponseSchema.safeParse(reply.body);
    if (!parsed.success) continue;
    // HP milik KODE INI: relay menyebut hash kode yang dipakai tiap HP. HP dari kode lain (`pair` paralel, kode lama yang masih berlaku) TIDAK
    // disentuh. Relay lama tidak mengirim hash itu: pakai cara lama (HP yang belum ada di daftar awal).
    const relayKnowsCodes = parsed.data.devices.some((device) => device.codeHash !== undefined);
    const mine: PairedDevice[] = parsed.data.devices.filter((device) => !handled.has(device.id) && (relayKnowsCodes ? device.codeHash === codeHash : !known.has(device.id)));
    if (mine.length > 0) {
      let code0 = 0;
      for (const device of mine) {
        handled.add(device.id);
        const io: DeviceIo = {
          post: async (kind, deviceId, body) => (await call("POST", "/pair/e2e/messages", { deviceId, kind, body }))?.status === 201,
          // Hanya pasangan dengan laptop ini; 3 kali coba, dan hasilnya dilaporkan apa adanya.
          unpair: async (deviceId) => {
            for (let attempt = 0; attempt < 3; attempt++) {
              if ((await call("DELETE", `/pair/devices/${encodeURIComponent(deviceId)}?scope=pairing`))?.status === 200) return true;
              await sleep(pollMs);
            }
            return false;
          },
          out,
          err,
        };
        let outcome: "confirmed" | "rejected" | "failed";
        if (session && options.e2e && device.e2e) outcome = await confirmE2eDevice(options.e2e, session, code.data.code, device, io);
        else if (session && options.e2e) outcome = await confirmLegacyDevice(options.e2e, device, io);
        else {
          // Pairing lama (tanpa kunci E2E di laptop ini). Nama datang dari HP (tidak tepercaya): karakter kontrol diganti.
          out(`Perangkat baru terpasang: ${sanitizeForTerminal(device.name)}`);
          outcome = "confirmed";
        }
        if (outcome !== "confirmed") code0 = 1;
      }
      return code0;
    }
  }
  err("Kode kedaluwarsa sebelum ada HP yang memindainya. Jalankan perintah pair lagi untuk membuat kode baru.");
  return 1;
}

// ---- Daftar dan cabut HP dari laptop (untuk kasus HP hilang) ----------------------------

export type DevicesCommandOptions = {
  relayUrl: string;
  machineToken: string;
  /** Folder data laptop: pencabutan juga menandai HP itu dicabut di berkas kunci E2E (tidak lagi dipercaya). */
  e2eHome?: string;
  out: (text: string) => void;
  err: (text: string) => void;
  fetch?: typeof fetch;
};

// Teks dari relay dibersihkan dari karakter kontrol sebelum dicetak: nama perangkat datang dari HP, dan terminal
// tidak boleh dikendalikan oleh nama yang dipilih orang lain.
function printable(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "?");
}

/** Jumlah HP yang terpasang dengan laptop ini, atau undefined bila relay tidak terjangkau atau menolak. Tidak pernah melempar galat. */
export async function countPairedDevices(options: { relayUrl: string; machineToken: string; fetch?: typeof fetch }): Promise<number | undefined> {
  const http = options.fetch ?? fetch;
  try {
    const response = await http(`${options.relayUrl.replace(/\/+$/, "")}/pair/devices`, { headers: { authorization: `Bearer ${options.machineToken}` }, signal: AbortSignal.timeout(4_000) });
    if (!response.ok) return undefined;
    const parsed = PairedDevicesResponseSchema.safeParse(await response.json().catch(() => undefined));
    return parsed.success ? parsed.data.devices.length : undefined;
  } catch {
    return undefined;
  }
}

/** Mencetak HP yang terpasang dengan laptop ini. Mengembalikan kode keluar. */
export async function runListDevices(options: DevicesCommandOptions): Promise<number> {
  const http = options.fetch ?? fetch;
  const base = options.relayUrl.replace(/\/+$/, "");
  let response: Response;
  try {
    response = await http(`${base}/pair/devices`, { headers: { authorization: `Bearer ${options.machineToken}` }, signal: AbortSignal.timeout(10_000) });
  } catch {
    options.err("Relay tidak terjangkau. Periksa AGENTMON_RELAY_URL dan koneksi internet.");
    return 1;
  }
  if (response.status === 401) {
    options.err("Relay menolak token laptop ini (AGENTMON_RELAY_TOKEN).");
    return 1;
  }
  const parsed = PairedDevicesResponseSchema.safeParse(await response.json().catch(() => undefined));
  if (!response.ok || !parsed.success) {
    options.err("Relay menjawab dengan cara yang tidak dikenal.");
    return 1;
  }
  if (parsed.data.devices.length === 0) {
    options.out("Tidak ada HP yang terpasang.");
    return 0;
  }
  options.out("HP yang terpasang (cabut dengan: revoke <nomor>):");
  for (const device of parsed.data.devices) options.out(`  ${printable(device.id)}  ${printable(device.name)}  (sejak ${device.pairedAt})`);
  return 0;
}

/** Mencabut satu HP dari laptop ini: koneksinya langsung diputus, tokennya tidak berlaku lagi, dan kunci data DIPUTAR. */
export async function runRevokeDevice(options: DevicesCommandOptions & { deviceId: string }): Promise<number> {
  // (1) Berkas laptop adalah jalur OTORITATIF: tandai dicabut DAN putar kunci dalam satu langkah, tanpa bergantung pada relay.
  // Relay yang jahat atau tidak terjangkau tidak boleh bisa menyembunyikan pencabutan (docs/security-e2e.md 4.7). HP yang dicabut
  // tidak dibuatkan bungkusan kunci baru, jadi event sesudah ini tidak bisa ia baca.
  let localError: unknown;
  let localRevoked = false;
  let rotation: Array<{ deviceId: string; body: Record<string, unknown> }> = [];
  if (options.e2eHome) {
    try {
      // Tanpa berkas kunci: jangan membuat folder/kunci apa pun hanya untuk mencabut.
      if (loadE2e(options.e2eHome) !== undefined) {
        const s = await loadSodium();
        const machineId = loadOrCreateMachineId(options.e2eHome);
        const result = await revokeE2eDevice(s, options.e2eHome, options.deviceId, machineId);
        if (result.revoked) {
          localRevoked = true;
          rotation = result.rotation?.messages ?? [];
        } else {
          // Sudah dicabut sebelumnya: HP tetap tercatat di berkas laptop, jadi laptop sudah tidak mempercayainya.
          const listed = loadE2e(options.e2eHome);
          localRevoked = listed !== undefined && listed.devices[options.deviceId] !== undefined;
        }
      }
    } catch (error) {
      localError = error;
    }
  }
  if (localError !== undefined) {
    options.err(`Berkas kunci E2E tidak bisa diperbarui, jadi HP BELUM dicabut: ${localError instanceof Error ? localError.message : String(localError)}`);
  }

  const http = options.fetch ?? fetch;
  const base = options.relayUrl.replace(/\/+$/, "");
  const localOk = localRevoked && localError === undefined;

  // (2) Kunci data baru ke HP yang TERSISA lebih dulu (kotak surat relay, bertanda tangan laptop). HP yang dicabut tidak termasuk.
  let keysError: string | undefined;
  if (rotation.length > 0) {
    let failed = 0;
    for (const message of rotation) {
      try {
        const posted = await http(`${base}/pair/e2e/messages`, {
          method: "POST",
          headers: { authorization: `Bearer ${options.machineToken}`, "content-type": "application/json" },
          body: JSON.stringify({ deviceId: message.deviceId, kind: "keys", body: message.body }),
          signal: AbortSignal.timeout(10_000),
        });
        if (posted.status !== 201) failed++;
      } catch {
        failed++;
      }
    }
    if (failed > 0) keysError = `Kunci baru gagal dikirim ke ${failed} HP yang tersisa (relay menolak atau tidak terjangkau).`;
  }

  // (3) Relay: pelengkap, supaya HP yang dicabut berhenti bisa tersambung. Kegagalan di sini tidak membatalkan pencabutan di laptop.
  let relayError: string | undefined;
  let response: Response | undefined;
  try {
    response = await http(`${base}/pair/devices/${encodeURIComponent(options.deviceId)}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${options.machineToken}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    relayError = "Relay tidak terjangkau.";
  }
  if (response) {
    if (response.status === 401) relayError = "Relay menolak token laptop ini (AGENTMON_RELAY_TOKEN).";
    else if (response.status === 404) {
      relayError = localOk
        ? "Relay tidak mengenal HP dengan nomor itu."
        : "Tidak ada HP dengan nomor itu yang terpasang di laptop ini. Lihat daftarnya dengan: devices";
    } else if (!response.ok) relayError = `Relay gagal mencabut (kode ${response.status}).`;
  }
  if (keysError !== undefined) {
    options.err(`${keysError} HP yang tersisa BELUM bisa membaca event baru sampai aplikasi dibuka atau jaringan pulih (kunci baru diambil otomatis).`);
  }
  if (relayError !== undefined) {
    options.err(
      localOk
        ? `${relayError} HP sudah tidak dipercaya laptop (perintah dari HP itu ditolak), tetapi relay mungkin masih meneruskan event ke HP itu sampai kuncinya diputar.`
        : `${relayError} HP BELUM dicabut. Periksa AGENTMON_RELAY_URL dan koneksi internet, lalu coba lagi.`,
    );
  }

  if (localError !== undefined || relayError !== undefined || keysError !== undefined) return 1;
  options.out(localRevoked ? "HP dicabut dan kunci data diputar. Koneksinya diputus dan tidak bisa tersambung lagi." : "HP dicabut dari relay. Koneksinya diputus dan tidak bisa tersambung lagi.");
  return 0;
}
