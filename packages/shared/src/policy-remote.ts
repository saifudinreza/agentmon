// =====================================================================================
// FILE INI: perintah HP ke laptop untuk MELIHAT dan MENGUBAH aturan policy (issue #038), dan balasannya.
// =====================================================================================
//
// Tiga perintah:
//   `policy.list`   -> laptop membalas aturan aktif milik pengguna (hanya baca).
//   `policy.add`    -> menambah SATU aturan izinkan yang sempit. HP hanya mengusulkan perintah persisnya; nomor aturan dibuat LAPTOP.
//   `policy.remove` -> mencabut satu aturan milik pengguna menurut nomornya.
// Perintah yang MENGUBAH aturan hanya diterima bila amplopnya sudah lolos pemeriksaan E2E (tanda tangan HP, bukan HP dicabut, belum pernah
// dipakai); tanpa itu ditolak dengan alasan `unsigned`. Laptop tetap menilai ulang usulannya dengan mesin policy sendiri: yang disarankan HP
// tidak pernah dipercaya begitu saja.
import { z } from "zod";
import type { Rule } from "./policy";

export const POLICY_LIST_COMMAND = "policy.list";
export const POLICY_ADD_COMMAND = "policy.add";
export const POLICY_REMOVE_COMMAND = "policy.remove";
export const POLICY_RESULT_REPLY = "policy.result";

/** Alat yang boleh diusulkan dari HP: hanya shell, dengan perintah persis. */
export const SUGGESTABLE_TOOLS = ["Bash", "PowerShell"] as const;
/** Berapa kali perintah yang sama harus disetujui sebelum disarankan menjadi aturan. */
export const SUGGEST_MIN_APPROVALS = 3;

const commandId = z.string().uuid();

export const PolicyListCommandSchema = z.strictObject({ type: z.literal(POLICY_LIST_COMMAND), commandId });
export type PolicyListCommand = z.infer<typeof PolicyListCommandSchema>;

export const PolicyAddCommandSchema = z.strictObject({
  type: z.literal(POLICY_ADD_COMMAND),
  commandId,
  tool: z.enum(SUGGESTABLE_TOOLS),
  /** Perintah persis (satu perintah, tanpa `*`). Laptop menolak yang tidak sempit atau tidak berisiko rendah. */
  command: z.string().min(1).max(200),
});
export type PolicyAddCommand = z.infer<typeof PolicyAddCommandSchema>;

export const PolicyRemoveCommandSchema = z.strictObject({
  type: z.literal(POLICY_REMOVE_COMMAND),
  commandId,
  ruleId: z.string().min(1).max(64),
});
export type PolicyRemoveCommand = z.infer<typeof PolicyRemoveCommandSchema>;

export const POLICY_REFUSAL_REASONS = [
  "unsigned", // perintah pengubah tidak lewat E2E bertanda tangan
  "invalid_command", // bukan satu perintah polos yang sempit (mengandung *, karakter shell, spasi ujung, dan sejenisnya)
  "not_allowed", // mesin policy tidak akan mengizinkannya (risiko tinggi atau sedang, tidak bisa dianalisis)
  "duplicate", // sudah ada aturan izinkan yang sama
  "too_many_rules", // melewati batas jumlah aturan
  "policy_file_invalid", // berkas aturan di laptop rusak: tidak ditimpa
  "not_found", // nomor aturan tidak dikenal
  "write_failed", // gagal menulis berkas
] as const;
export type PolicyRefusalReason = (typeof POLICY_REFUSAL_REASONS)[number];

const base = { type: z.literal(POLICY_RESULT_REPLY), commandId };

export const PolicyRemoteResultSchema = z.discriminatedUnion("outcome", [
  z.object({
    ...base,
    outcome: z.literal("list"),
    /** Aturan milik pengguna (bukan aturan dari repo), apa adanya. */
    rules: z.array(z.custom<Rule>((value) => typeof value === "object" && value !== null)),
    /** Masalah pada berkas aturan (sudah dibersihkan dari karakter kontrol). */
    problems: z.array(z.string().max(300)),
    /** Saran aturan sempit dari persetujuan yang berulang. Selalu perintah persis yang sudah lolos penilaian mesin policy laptop. */
    suggestions: z.array(z.strictObject({ tool: z.enum(SUGGESTABLE_TOOLS), command: z.string().min(1).max(200), count: z.int().positive() })).max(20),
  }),
  z.object({ ...base, outcome: z.literal("added"), ruleId: z.string() }),
  z.object({ ...base, outcome: z.literal("removed"), ruleId: z.string() }),
  z.object({ ...base, outcome: z.literal("refused"), reason: z.enum(POLICY_REFUSAL_REASONS), message: z.string().max(300) }),
]);
export type PolicyRemoteResult = z.infer<typeof PolicyRemoteResultSchema>;
