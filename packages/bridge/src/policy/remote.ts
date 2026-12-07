// =====================================================================================
// FILE INI: melihat dan mengubah aturan policy ATAS PERINTAH HP (issue #038). Berjalan di laptop.
// =====================================================================================
//
// Prinsip: HP hanya MENGUSULKAN; laptop memutuskan. Jadi:
//   - Perubahan (`policy.add`, `policy.remove`) hanya diterima bila perintahnya BERTANDA TANGAN (lolos E2E, #033/#034). Pemanggil menyatakannya lewat
//     `signed`; tanpa itu hasilnya `unsigned` dan berkas tidak disentuh. `policy.list` hanya baca, jadi tidak butuh tanda tangan.
//   - Yang bisa ditambah HANYA aturan izinkan untuk SATU perintah shell yang persis (tanpa `*`), dan hanya bila mesin policy sendiri benar-benar
//     akan mengizinkannya (risiko tinggi, sedang yang tidak lolos, atau tidak bisa dianalisis: ditolak). Nomor aturan dibuat laptop.
//   - Berkas aturan yang rusak tidak pernah ditimpa. Penulisan atomik (berkas sementara lalu rename) dan berurutan satu per satu.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  MAX_POLICY_BYTES,
  MAX_RULES,
  POLICY_ADD_COMMAND,
  POLICY_LIST_COMMAND,
  POLICY_REMOVE_COMMAND,
  POLICY_RESULT_REPLY,
  POLICY_VERSION,
  PolicyAddCommandSchema,
  PolicyFileSchema,
  PolicyListCommandSchema,
  PolicyRemoveCommandSchema,
  RuleSchema,
  type PolicyFile,
  type PolicyRefusalReason,
  type PolicyRemoteResult,
  type Rule,
} from "@agentmon/shared";
import { loadPolicy, plainText, userPolicyPath, type PolicyLoad } from "./config";
import { evaluatePolicy } from "./evaluate";

export type PolicyRemote = {
  /** Mengembalikan balasan, atau undefined bila perintahnya bukan perintah policy (atau bentuknya rusak). */
  handle(body: Record<string, unknown>, meta: { signed: boolean }): Promise<Record<string, unknown> | undefined>;
};

export type PolicyRemoteOptions = {
  home: string;
  log?: (message: string) => void;
  /** Hanya untuk tes. */
  evaluate?: typeof evaluatePolicy;
};

const NOTE = "Ditambah dari HP";

export function createPolicyRemote(options: PolicyRemoteOptions): PolicyRemote {
  const path = userPolicyPath(options.home);
  const evaluate = options.evaluate ?? evaluatePolicy;
  const log = options.log ?? (() => undefined);
  let chain: Promise<unknown> = Promise.resolve();

  const refuse = (commandId: string, reason: PolicyRefusalReason, message: string): PolicyRemoteResult => ({ type: POLICY_RESULT_REPLY, commandId, outcome: "refused", reason, message });

  const write = (rules: Rule[]): boolean => {
    const file: PolicyFile = { version: POLICY_VERSION, rules };
    const text = `${JSON.stringify(file, null, 2)}\n`;
    if (!PolicyFileSchema.safeParse(file).success || Buffer.byteLength(text) > MAX_POLICY_BYTES) return false;
    const temp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(temp, text, { mode: 0o600 });
      renameSync(temp, path);
      return true;
    } catch {
      return false;
    } finally {
      if (existsSync(temp)) unlinkSync(temp);
    }
  };

  const list = (commandId: string): PolicyRemoteResult => {
    const loaded = loadPolicy({ userPath: path });
    return { type: POLICY_RESULT_REPLY, commandId, outcome: "list", rules: loaded.rules, problems: loaded.problems.map((p) => plainText(p, 300)) };
  };

  const add = (commandId: string, tool: string, command: string): PolicyRemoteResult => {
    // Satu perintah polos dan sempit: tanpa `*`, tanpa spasi di ujung, dan lolos bentuk aturan yang sah.
    const candidate = { id: "hp-uji", action: "allow", tool, commands: [command], note: NOTE };
    if (command !== command.trim() || command.includes("*") || !RuleSchema.safeParse(candidate).success) {
      return refuse(commandId, "invalid_command", "Perintah harus satu perintah persis, tanpa tanda * dan tanpa karakter shell.");
    }
    const loaded = loadPolicy({ userPath: path });
    if (loaded.userFile === "invalid") return refuse(commandId, "policy_file_invalid", "Berkas aturan di laptop rusak, jadi tidak diubah. Perbaiki di laptop dulu.");
    if (loaded.rules.some((r) => r.action === "allow" && r.tool.toLowerCase() === tool.toLowerCase() && r.commands?.includes(command))) {
      return refuse(commandId, "duplicate", "Aturan izinkan untuk perintah ini sudah ada.");
    }
    if (loaded.rules.length >= MAX_RULES) return refuse(commandId, "too_many_rules", "Jumlah aturan sudah mencapai batas.");
    // Mesin policy sendiri yang menentukan: dengan aturan ini saja, perintah itu harus benar-benar diizinkan.
    const rule = RuleSchema.parse({ ...candidate, id: newId(loaded.rules) });
    const trial: PolicyLoad = { rules: [rule], userFile: "ok", repoFile: "missing", ignoredRepoAllow: 0, problems: [] };
    if (evaluate({ toolName: tool, toolInput: { command } }, trial).action !== "allow") {
      return refuse(commandId, "not_allowed", "Perintah ini tidak aman untuk diizinkan otomatis (risiko tinggi, tidak dikenal, atau tidak bisa dianalisis).");
    }
    if (!write([...loaded.rules, rule])) return refuse(commandId, "write_failed", "Aturan tidak bisa disimpan di laptop.");
    log(`aturan ditambah dari HP: ${rule.id}`);
    return { type: POLICY_RESULT_REPLY, commandId, outcome: "added", ruleId: rule.id };
  };

  const remove = (commandId: string, ruleId: string): PolicyRemoteResult => {
    const loaded = loadPolicy({ userPath: path });
    if (loaded.userFile === "invalid") return refuse(commandId, "policy_file_invalid", "Berkas aturan di laptop rusak, jadi tidak diubah. Perbaiki di laptop dulu.");
    if (!loaded.rules.some((r) => r.id === ruleId)) return refuse(commandId, "not_found", "Aturan itu tidak ada.");
    if (!write(loaded.rules.filter((r) => r.id !== ruleId))) return refuse(commandId, "write_failed", "Perubahan tidak bisa disimpan di laptop.");
    log(`aturan dicabut dari HP: ${plainText(ruleId, 64)}`);
    return { type: POLICY_RESULT_REPLY, commandId, outcome: "removed", ruleId };
  };

  const newId = (existing: readonly Rule[]): string => {
    for (;;) {
      const id = `hp-${randomBytes(4).toString("hex")}`;
      if (!existing.some((r) => r.id === id)) return id;
    }
  };

  // Perubahan dijalankan satu per satu supaya dua perintah berurutan tidak saling menimpa berkas.
  const serial = <T>(task: () => T): Promise<T> => {
    const next = chain.then(task, task);
    chain = next.catch(() => undefined);
    return next;
  };

  return {
    async handle(body, meta) {
      if (body.type === POLICY_LIST_COMMAND) {
        const parsed = PolicyListCommandSchema.safeParse(body);
        return parsed.success ? list(parsed.data.commandId) : undefined;
      }
      if (body.type === POLICY_ADD_COMMAND) {
        const parsed = PolicyAddCommandSchema.safeParse(body);
        if (!parsed.success) return undefined;
        const { commandId, tool, command } = parsed.data;
        if (!meta.signed) return refuse(commandId, "unsigned", "Perubahan aturan harus bertanda tangan. Pasangkan HP dengan enkripsi ujung ke ujung.");
        return serial(() => add(commandId, tool, command));
      }
      if (body.type === POLICY_REMOVE_COMMAND) {
        const parsed = PolicyRemoveCommandSchema.safeParse(body);
        if (!parsed.success) return undefined;
        if (!meta.signed) return refuse(parsed.data.commandId, "unsigned", "Perubahan aturan harus bertanda tangan. Pasangkan HP dengan enkripsi ujung ke ujung.");
        return serial(() => remove(parsed.data.commandId, parsed.data.ruleId));
      }
      return undefined;
    },
  };
}
