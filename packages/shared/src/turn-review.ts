// =====================================================================================
// FILE INI: bentuk perintah dan balasan REVIEW PER GILIRAN antara HP dan laptop (#041).
// =====================================================================================
//
// Setelah agent selesai satu giliran (hook `Stop`) dan ada berkas yang berubah, laptop mengirim `turn.review_requested`
// (rekap). HP bisa:
//   - meminta diff gabungan satu berkas (`turn.diff`): keadaan saat checkpoint awal giliran dibanding keadaan sekarang;
//   - mengirim umpan balik (`turn.feedback`): kalimat yang dibaca agent supaya ia melanjutkan memperbaiki.
// Umpan balik hanya bisa diterima selama laptop MASIH menunggu (jendela singkat); sesudah itu dijawab `expired`.
import { z } from "zod";
import { FileDiffSchema } from "./diff";

export const TURN_FEEDBACK_COMMAND = "turn.feedback";
export const TURN_FEEDBACK_REPLY = "turn.feedback.result";
export const TURN_DIFF_COMMAND = "turn.diff";
export const TURN_DIFF_REPLY = "turn.diff.result";

/** Panjang umpan balik yang diterima (karakter). Lebih panjang dari ini ditolak, bukan dipotong diam-diam. */
export const MAX_TURN_FEEDBACK = 2000;

const commandId = z.string().uuid();
const turnId = z.string().min(1).max(200);

export const TurnFeedbackCommandSchema = z.object({ type: z.literal(TURN_FEEDBACK_COMMAND), commandId, turnId, text: z.string().trim().min(1).max(MAX_TURN_FEEDBACK) });
export type TurnFeedbackCommand = z.infer<typeof TurnFeedbackCommandSchema>;

export const TurnDiffCommandSchema = z.object({ type: z.literal(TURN_DIFF_COMMAND), commandId, turnId, path: z.string().min(1).max(1000) });
export type TurnDiffCommand = z.infer<typeof TurnDiffCommandSchema>;

export const TurnFeedbackResultSchema = z.object({
  type: z.literal(TURN_FEEDBACK_REPLY),
  commandId,
  turnId,
  /** queued = agent akan melanjutkan; expired = laptop sudah tidak menunggu; unknown = giliran tidak dikenal; invalid = isi tidak sah. */
  outcome: z.enum(["queued", "expired", "unknown", "invalid"]),
});
export type TurnFeedbackResult = z.infer<typeof TurnFeedbackResultSchema>;

export const TurnDiffResultSchema = z.discriminatedUnion("outcome", [
  z.object({ type: z.literal(TURN_DIFF_REPLY), commandId, turnId, outcome: z.literal("ok"), diff: FileDiffSchema }),
  z.object({
    type: z.literal(TURN_DIFF_REPLY),
    commandId,
    turnId,
    outcome: z.literal("unavailable"),
    // no_checkpoint: tidak ada titik awal; not_in_turn: berkas bukan bagian giliran ini; unsafe_path; failed
    reason: z.enum(["unknown_turn", "no_checkpoint", "not_in_turn", "unsafe_path", "failed"]),
    message: z.string().max(300),
  }),
]);
export type TurnDiffResult = z.infer<typeof TurnDiffResultSchema>;
