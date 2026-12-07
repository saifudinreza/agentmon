// =====================================================================================
// FILE INI: memeriksa KELUARAN agent untuk ringkasan (issue #042). Keluaran agent = masukan yang tidak dipercaya.
// =====================================================================================
//
// Aturan: hanya `summary` dan `groups` yang diambil; kolom lain (mis. "risk" atau "approve" yang diselipkan instruksi tersembunyi) DIBUANG.
// Berkas dan hunk yang tidak ada di data asli dibuang. Teks dibersihkan dari karakter kontrol. Tidak ada yang bisa lolos menjadi risiko atau keputusan,
// karena bentuk hasilnya (AiSummary) memang tidak punya tempat untuk itu.
import { AI_SUMMARY_MAX_GROUPS, AI_SUMMARY_MAX_ITEMS, AiSummarySchema, type AiSummary } from "@agentmon/shared";
import { stripUnsafe } from "./prompt";

const oneLine = (text: unknown, max: number): string => (typeof text === "string" ? stripUnsafe(text).replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Mengambil objek JSON dari jawaban agent (boleh dibungkus pagar kode atau diawali kalimat). undefined bila tidak ada. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  for (const candidate of [trimmed, trimmed.slice(trimmed.indexOf("{"), trimmed.lastIndexOf("}") + 1)]) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      // coba kandidat berikutnya
    }
  }
  return undefined;
}

/** Hasil yang sudah bersih dan terjamin bentuknya, atau undefined bila tidak layak (pemanggil kembali ke ringkasan biasa). */
export function validateAiSummary(answer: string, known: Map<string, Set<string>>): AiSummary | undefined {
  const raw = extractJson(answer) as { summary?: unknown; groups?: unknown } | undefined;
  if (!raw) return undefined;
  const summary = oneLine(raw.summary, 800);
  if (summary === "") return undefined;

  const groups: AiSummary["groups"] = [];
  for (const rawGroup of Array.isArray(raw.groups) ? raw.groups : []) {
    if (groups.length >= AI_SUMMARY_MAX_GROUPS || rawGroup === null || typeof rawGroup !== "object") continue;
    const title = oneLine((rawGroup as { title?: unknown }).title, 80);
    const items: AiSummary["groups"][number]["items"] = [];
    for (const rawItem of Array.isArray((rawGroup as { items?: unknown }).items) ? ((rawGroup as { items: unknown[] }).items) : []) {
      if (items.length >= AI_SUMMARY_MAX_ITEMS || rawItem === null || typeof rawItem !== "object") continue;
      const path = (rawItem as { path?: unknown }).path;
      const ids = typeof path === "string" ? known.get(path) : undefined;
      if (typeof path !== "string" || !ids) continue; // berkas yang tidak ada di data asli dibuang
      const hunkIds = Array.isArray((rawItem as { hunkIds?: unknown }).hunkIds)
        ? [...new Set(((rawItem as { hunkIds: unknown[] }).hunkIds).filter((id): id is string => typeof id === "string" && ids.has(id)))]
        : [];
      items.push({ path, ...(hunkIds.length > 0 ? { hunkIds } : {}) });
    }
    if (title !== "" && items.length > 0) groups.push({ title, items });
  }
  const parsed = AiSummarySchema.safeParse({ summary, groups });
  return parsed.success ? parsed.data : undefined;
}
