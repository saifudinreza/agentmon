// Titik masuk untuk menjalankan daemon dari terminal: `pnpm --filter @agentmon/bridge daemon`.
// Perintah `agentmon` yang rapi (setup, status, dan seterusnya) dibuat di issue berikutnya.
import { createClaudeCodeHandler } from "./adapters/claude-code-handler";
import { createCheckpointService, type CheckpointService } from "./checkpoint";
import { createRollbackService } from "./rollback";
import { createAiSummaryService } from "./ai-summary/service";
import { createSecondOpinionService } from "./second-opinion/service";
import { createTurnReviews, DEFAULT_REVIEW_WINDOW_MS } from "./turn-review";
import { createSessionActivity } from "./session-activity";
import { DaemonAlreadyRunningError, DEFAULT_PORT, startDaemon, type RunningDaemon } from "./daemon";
import { join } from "node:path";
import type { EventType } from "@agentmon/shared";
import { agentmonHome, loadOrCreateMachineId, paths } from "./home";
import { createLogger } from "./logger";
import { loadSodium } from "@agentmon/shared/crypto";
import { createDaemonE2e } from "./e2e-daemon";
import { createRelayClient, type RelayClient } from "./relay-client";
import { resolveRelayConfig, type ResolvedRelayConfig } from "./relay-config";
import { createPolicyRemote } from "./policy/remote";
import { createPolicyRuntime } from "./policy/runtime";
import { createFileSessionFlags } from "./policy/session-flags";
import { createTelegramBot, telegramCanApprove } from "./telegram/bot";
import { createTimeline } from "./timeline";

function portFromEnv(): number {
  const raw = process.env.AGENTMON_PORT;
  if (raw === undefined) return DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`AGENTMON_PORT tidak valid: ${raw}`);
  }
  return port;
}

async function main() {
  try {
    const holdEnabled = process.env.AGENTMON_HOLD === "1";
    // Halaman web lokal: ALAT PENGEMBANGAN, bawaan mati. Tidak pernah menyala di lingkungan produksi
    // walau diminta, supaya satu variabel yang salah tidak membuka halaman ini di mana-mana.
    const devUiRequested = process.env.AGENTMON_DEV_UI === "1";
    const devUi = devUiRequested && process.env.NODE_ENV !== "production";
    const timeline = createTimeline();
    // Menyetujui izin dari laptop (perintah `approve`, halaman /dev). Bawaan MATI: agent bisa membaca token kendali (issue #82).
    const localApprove = process.env.AGENTMON_LOCAL_APPROVE === "1";
    // Alamat dan token relay: dari lingkungan, atau dari berkas yang disimpan perintah `register`. Berkas yang rusak hanya
    // mematikan relay (dengan penjelasan); daemon tetap jalan, karena relay tidak boleh menjadi alasan agent berhenti bekerja.
    let relayConfig: ResolvedRelayConfig | undefined;
    try {
      relayConfig = resolveRelayConfig(process.env, agentmonHome());
    } catch (error) {
      console.error(`Relay TIDAK dipakai: ${error instanceof Error ? error.message : String(error)}`);
    }
    // Klien relay (menyambung ke relay agar HP bisa melihat dan menjawab) dibuat SETELAH daemon
    // menyala, karena butuh approval engine-nya. Sampai itu siap, event hanya tidak diteruskan.
    let relay: RelayClient | undefined;
    let relayFailed = false;
    // Checkpoint dan rollback. Aktivitas sesi dipakai rollback untuk menolak saat agent masih berjalan.
    const activity = createSessionActivity();
    let checkpoints: CheckpointService | undefined;
    if (process.env.AGENTMON_CHECKPOINT !== "0") {
      const logger = createLogger(paths(agentmonHome()).log);
      checkpoints = createCheckpointService({ registryFile: join(agentmonHome(), "checkpoints.json"), log: (message) => logger.info(message) });
    }
    // Review per giliran (#041): umpan balik dari HP setelah agent selesai, dan diff gabungan dari checkpoint. AGENTMON_TURN_REVIEW_SECONDS=0 mematikan penantian
    // (rekap tetap dikirim); paling lama 40 detik karena hook Stop dibatasi 45 detik oleh konfigurasi.
    const turnReviewSeconds = Math.min(40, Math.max(0, Number.isFinite(Number(process.env.AGENTMON_TURN_REVIEW_SECONDS ?? "")) && process.env.AGENTMON_TURN_REVIEW_SECONDS ? Number(process.env.AGENTMON_TURN_REVIEW_SECONDS) : DEFAULT_REVIEW_WINDOW_MS / 1000));
    const turnReviews = createTurnReviews({ ...(checkpoints ? { checkpoints } : {}), log: (message) => createLogger(paths(agentmonHome()).log).info(message) });
    const ref: { daemon?: RunningDaemon } = {};
    // Approval lewat Telegram (#053): opt-in (perintah `telegram setup --yes`), bawaan MATI.
    const telegram = createTelegramBot({
      home: agentmonHome(),
      decide: (input) => ref.daemon?.approvals.decide(input) ?? { ok: false, reason: "unknown" },
      logger: createLogger(paths(agentmonHome()).log),
    });
    let emitOwnEvent: ((type: EventType, payload: Record<string, unknown>, sessionId: string) => void) | undefined;
    // Ringkasan giliran buatan AI (#042): opt-in (perintah `ai-summary on --yes`), bawaan MATI. Berjalan di latar belakang; hasilnya hanya bahan baca di HP.
    const aiSummary = createAiSummaryService({
      home: agentmonHome(),
      getDiffs: (turnId) => turnReviews.diffsOf(turnId),
      emit: (turnId, sessionId, summary) => emitOwnEvent?.("turn.ai_summary", { turnId, generatedBy: "ai", ...summary }, sessionId),
      log: (message) => createLogger(paths(agentmonHome()).log).info(message),
    });
    // Pendapat kedua atas usulan perubahan berkas (#056): opt-in (`second-opinion on --yes`), bawaan MATI. Tidak pernah ditunggu keputusan.
    const secondOpinion = createSecondOpinionService({
      home: agentmonHome(),
      emit: (sessionId, payload) => emitOwnEvent?.("approval.opinion", payload, sessionId),
      log: (message) => createLogger(paths(agentmonHome()).log).info(message),
    });
    const rollback = checkpoints
      ? createRollbackService({
          checkpoints,
          // Berjalan = ada aktivitas terbaru, ATAU masih ada izin yang menunggu keputusan di sesi itu (sesi yang
          // menunggu lama tidak boleh dianggap diam).
          isSessionRunning: (sessionId) => activity.isRunning(sessionId) || (ref.daemon?.approvals.listPending().some((p) => p.sessionId === sessionId) ?? false),
          log: (message) => createLogger(paths(agentmonHome()).log).info(message),
          onRestored: ({ checkpointId, safetyCheckpointId, sessionId }) => {
            if (sessionId) emitOwnEvent?.("checkpoint.restored", { checkpointId, ...(safetyCheckpointId ? { safetyCheckpointId } : {}) }, sessionId);
          },
        })
      : undefined;
    // Aturan otomatis (policy) milik pengguna: ~/.agentmon/policy.json. Tanpa berkas itu tidak ada aksi yang diputuskan otomatis.
    const policyLogger = createLogger(paths(agentmonHome()).log);
    const policy = createPolicyRuntime({ home: agentmonHome(), logger: policyLogger });
    // Melihat dan mengubah aturan dari HP (#038); perubahan hanya bila perintahnya bertanda tangan.
    const policyRemote = createPolicyRemote({ home: agentmonHome(), history: () => ref.daemon?.approvals.listResolved() ?? [], log: (message) => policyLogger.info(message) });
    // "Sesi ini sudah mengubah proyek": disimpan di disk supaya tahan restart daemon dan sesi yang dilanjutkan; rusak = semua sesi dianggap sudah mengubah.
    const sessionFlags = createFileSessionFlags({ file: join(agentmonHome(), "session-flags.json"), logger: policyLogger });
    // Diisi sesudah daemon dan relay siap: `POST /stop` (perintah uninstall) memakai penghentian rapi yang sama dengan Ctrl+C.
    // eslint-disable-next-line prefer-const -- dipakai oleh penutup di atas sebelum nilainya ada
    let requestShutdown: (() => void) | undefined;
    const daemon = await startDaemon({
      port: portFromEnv(),
      policyStatus: () => policy.status(),
      onStop: () => requestShutdown?.(),
      devUi,
      localApprove,
      timeline,
      // Menahan aksi sampai ada keputusan. Bawaan MATI, karena belum ada HP yang bisa menjawab
      // (relay dibuat di tahap 2): bila menyala, setiap aksi tertahan 9 menit sebelum prompt
      // terminal muncul. Nyalakan dengan AGENTMON_HOLD=1, dan jawab dari HP
      // (menyetujui lewat perintah `approve` butuh AGENTMON_LOCAL_APPROVE=1). Perintah `pause` melepas semuanya.
      holdEnabled,
      // Dengan relay terpasang, aksi hanya ditahan bila ada HP yang bisa menjawab; tanpa relay, hanya bila menyetujui dari laptop dinyalakan atau Telegram siap.
      canAnswer: () => (relayConfig ? (relay?.canReachPhone() ?? false) || telegram.reachable() : localApprove || telegram.reachable()),
      // Dilaporkan oleh perintah `status`: tersambung atau tidaknya relay dan ada HP online atau tidak.
      relayStatus: () => ({
        configured: Boolean(relayConfig) && !relayFailed,
        state: !relayConfig || relayFailed ? "off" : relay ? relay.stats().state : "connecting",
        phoneReachable: relay?.canReachPhone() ?? false,
      }),
      onHook: createClaudeCodeHandler({
        policy,
        sessionFlags,
        turnReviews,
        // Umpan balik giliran hanya bisa dikirim dari aplikasi HP, bukan Telegram.
        canGiveFeedback: () => (relayConfig ? (relay?.canReachPhone() ?? false) : true),
        // Ditahan hanya bila ada yang bisa MENYETUJUI isi ini: HP, laptop (AGENTMON_LOCAL_APPROVE=1), atau Telegram untuk risiko rendah/sedang (#82).
        canApprove: (payload) => (relay?.canReachPhone() ?? false) || localApprove || (telegram.reachable() && telegramCanApprove(payload)),
        isInternalSession: (sessionId) => aiSummary.isInternal(sessionId) || secondOpinion.isInternal(sessionId),
        onApprovalDiff: (approval) => secondOpinion.request(approval),
        onTurnRecap: (turn) => void aiSummary.request(turn),
        turnReviewWindowMs: Math.round(turnReviewSeconds * 1000),
        // Checkpoint git sebelum alat pengubah berkas. Matikan dengan AGENTMON_CHECKPOINT=0.
        ...(checkpoints ? { checkpoint: (cwd: string, sessionId: string) => (checkpoints as CheckpointService).create(cwd, { sessionId }) } : {}),
        // Perintah baru dari pengguna ke agent berarti agent mulai bekerja walau belum ada event alat.
        onHookInput: (input) => {
          if (input.hook_event_name === "UserPromptSubmit" && typeof input.session_id === "string") activity.touch(input.session_id);
        },
        registerEmitter: (emit) => {
          emitOwnEvent = emit;
        },
        // Event dicatat di timeline (ringkasan tanpa isi), di log (jenis dan urutannya), dan dititipkan
        // ke klien relay. Menitipkan selalu seketika dan tidak pernah gagal ke pemanggilnya.
        emit: (event, { logger }) => {
          timeline.record(event);
          activity.record(event);
          logger.info(`event ${event.type} seq=${event.seq}`);
          relay?.send(event);
          telegram.onEvent(event);
        },
      }),
    });

    ref.daemon = daemon;
    telegram.start();

    // Terhubung ke relay bila laptop sudah terdaftar (perintah `register`) atau alamat dan token diisi lewat lingkungan.
    const relayUrl = relayConfig?.relayUrl;
    const relayToken = relayConfig?.token;
    if (relayUrl && relayToken) {
      try {
        // Enkripsi ujung-ke-ujung (#033): petugas segel selalu dibuat; ia baru aktif begitu ada HP terpercaya di e2e.json (dibaca ulang saat berubah).
        const machineId = loadOrCreateMachineId(daemon.home);
        const e2e = createDaemonE2e({ s: await loadSodium(), home: daemon.home, machineId, logger: createLogger(paths(daemon.home).log) });
        relay = createRelayClient({
          url: relayUrl,
          token: relayToken,
          machineId,
          e2e,
          // Keputusan dari HP diserahkan ke approval engine yang sama dengan perintah `approve` dan `deny`.
          decide: (input) => daemon.approvals.decide(input),
          // Perintah lain dari HP: aturan policy (#038) dan rollback; tanpa checkpoint, perintah rollback diabaikan.
          onCommand: async (body: Record<string, unknown>, _deviceId: string, meta: { signed: boolean }) => (await policyRemote.handle(body, meta)) ?? (await turnReviews.handle(body)) ?? (rollback ? await rollback.handle(body) : undefined),
          logger: createLogger(paths(daemon.home).log),
          // Sambungan tanpa enkripsi ke host selain komputer ini ditolak kecuali dinyalakan dengan sadar.
          allowInsecure: process.env.AGENTMON_RELAY_INSECURE === "1",
        });
        console.log(`Relay: menyambung ke ${relayUrl} (nomor laptop ini: ${loadOrCreateMachineId(daemon.home)}; pengaturan dari ${relayConfig?.source === "file" ? "berkas" : "lingkungan"})`);
      } catch (error) {
        // Alamat relay yang salah hanya mematikan relay. Daemon tetap jalan, karena relay tidak
        // boleh menjadi alasan agent berhenti bekerja.
        relayFailed = true;
        console.error(`Relay TIDAK dipakai: ${error instanceof Error ? error.message : String(error)}`);
      }
    } else {
      console.log("Relay: tidak dipakai (daftarkan laptop ini dengan perintah register, atau isi AGENTMON_RELAY_URL dan AGENTMON_RELAY_TOKEN)");
    }
    const policyState = policy.status();
    for (const problem of policyState.problems) console.error(`PERINGATAN aturan otomatis: ${problem}`);
    console.log(
      policyState.rules === 0
        ? "Aturan otomatis: belum ada (semua izin naik ke HP). Lihat docs/policy.md."
        : `Aturan otomatis: ${policyState.rules} aturan (${policyState.allow} izinkan). Hanya berlaku bila penahanan aksi menyala.`,
    );
    console.log(`AgentMon daemon berjalan di http://127.0.0.1:${daemon.port}`);
    console.log(`Data dan log: ${daemon.home}`);
    console.log(
      holdEnabled
        ? localApprove
          ? "Menahan aksi: AKTIF. PERINGATAN: menyetujui dari laptop MENYALA (AGENTMON_LOCAL_APPROVE=1), jadi agent yang membaca token bisa menyetujui permintaannya sendiri."
          : relayConfig
            ? "Menahan aksi: AKTIF (setujui dari HP; di laptop hanya `deny`, atau `pause` untuk menjawab di terminal)"
            : "Menahan aksi: AKTIF, tetapi relay belum dipasang: hanya Telegram (risiko rendah/sedang) yang bisa menyetujui. Tanpa itu, aksi tidak ditahan dan dijawab di terminal."
        : "Menahan aksi: mati (nyalakan dengan AGENTMON_HOLD=1)",
    );
    if (devUiRequested && !devUi) {
      console.log("Halaman web lokal: TIDAK diaktifkan karena NODE_ENV=production (alat pengembangan).");
    } else if (devUi) {
      console.log("Halaman web lokal (alat pengembangan): AKTIF. Ambil alamat lengkapnya dengan: pnpm --filter @agentmon/bridge cli ui");
      if (!holdEnabled) {
        console.log("Peringatan: penahanan aksi mati, jadi halaman tidak akan menampilkan izin. Nyalakan dengan AGENTMON_HOLD=1.");
      }
    }

    let stopping = false;
    const shutdown = () => {
      if (stopping) return; // /stop lalu Ctrl+C (atau dua kali /stop) tidak menjalankannya dua kali
      stopping = true;
      aiSummary.stop(); // agent ringkasan yang sedang berjalan ikut dihentikan
      secondOpinion.stop();
      // Yang sedang ditahan dilepas LEBIH DULU (dijawab `ask`): kalau proses mati paksa saat menunggu relay, koneksi hook putus dan aksinya jalan.
      daemon.approvals.close();
      // Memberi relay kesempatan singkat (2 detik) menerima sisa antrean sebelum berhenti.
      void (relay ? relay.flush(2000) : Promise.resolve())
        .then(() => relay?.close())
        .then(() => telegram.stop())
        .then(() => daemon.stop())
        .then(() => process.exit(0));
    };
    requestShutdown = shutdown;
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    process.once("SIGHUP", shutdown); // di Windows: jendela konsol daemon ditutup
  } catch (error) {
    if (error instanceof DaemonAlreadyRunningError) {
      // Bukan kesalahan: menjalankan daemon dua kali tidak merusak yang pertama.
      console.log(error.message);
      process.exit(0);
    }
    console.error(`Gagal menjalankan daemon: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

void main();
