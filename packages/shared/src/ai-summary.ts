// =====================================================================================
// FILE INI: bentuk RINGKASAN BUATAN AI untuk satu giliran (issue #042). Opt-in, dijalankan di laptop.
// =====================================================================================
//
// PERINGATAN KEAMANAN (berlaku di semua pemakai): isi diff TIDAK DIPERCAYA. Ringkasan ini hanya bahan baca untuk manusia, diberi label "dibuat AI",
// dan TIDAK PERNAH memengaruhi level risiko atau policy. Karena itu bentuknya sengaja TIDAK punya kolom risiko, izin, atau keputusan apa pun.
// Yang menjadi acuan tetap diff-nya.
import { z } from "zod";

export const AI_SUMMARY_MAX_GROUPS = 8;
export const AI_SUMMARY_MAX_ITEMS = 20;

/** Satu berkas dalam sebuah kelompok, dengan nomor hunk-nya bila AI menyebutkannya (id hunk seperti "h1"). */
export const AiSummaryItemSchema = z.object({
  path: z.string().min(1).max(1000),
  hunkIds: z.array(z.string().min(1).max(20)).max(50).optional(),
});

/** Satu kelompok per maksud, mis. "Menambah validasi input". */
export const AiSummaryGroupSchema = z.object({
  title: z.string().min(1).max(80),
  items: z.array(AiSummaryItemSchema).min(1).max(AI_SUMMARY_MAX_ITEMS),
});

export const AiSummarySchema = z.object({
  /** Tiga sampai lima kalimat Bahasa Indonesia. */
  summary: z.string().min(1).max(800),
  groups: z.array(AiSummaryGroupSchema).max(AI_SUMMARY_MAX_GROUPS),
});
export type AiSummary = z.infer<typeof AiSummarySchema>;
