// =====================================================================================
// FILE INI: TERIMA SEBAGIAN = menyusun ulang input alat dari hunk yang diterima pengguna (issue #039).
// =====================================================================================
//
// Pengguna melihat daftar hunk (potongan perubahan) di HP, lalu menerima sebagian dan menolak sebagian. Claude Code hanya mengenal "izinkan" atau "tolak",
// tetapi `updatedInput` pada hook PreToolUse boleh MENGGANTI input alat (terbukti di docs/hooks-claude-code.md, percobaan 06). Jadi:
//   1. Hitung ulang isi berkas SEKARANG dan isi yang diusulkan agent, lalu bandingkan hunk-nya dengan hunk yang dilihat pengguna. Beda sedikit pun berarti
//      berkas atau usulan berubah selama menunggu: keputusan TIDAK diterapkan (`changed`), dan pemanggil kembali ke alur izin normal.
//   2. Susun isi akhir: hunk yang diterima memakai isi baru, hunk yang ditolak memakai isi lama.
//   3. Susun input baru. Write: `content` = isi akhir. Edit dan MultiEdit: satu edit sempit yang diberi cukup konteks agar teks yang dicari tunggal.
//   4. VERIFIKASI: menerapkan input baru dengan aturan Edit yang sama harus menghasilkan isi akhir yang PERSIS sama. Bila tidak, tidak dipakai.
// Yang tidak bisa disusun dengan aman (alat lain, akhir baris campuran, perubahan akhir baris di ujung berkas pada Edit) dilaporkan `unsupported`;
// pemanggil menolak utuh dengan komentar per hunk (cadangan, langkah 6 issue).
//
// Claude TIDAK diberi tahu bila inputnya diubah (docs/hooks-claude-code.md butir 3), jadi `partialNotice` menyusun catatan untuk `additionalContext`
// yang menyebut hunk mana yang ditolak beserta komentarnya. Komentar pengguna dibingkai sebagai kutipan, bukan perintah dari sistem.
import type { DiffHunk, FileDiff, HunkDecision } from "@agentmon/shared";
import { applyEdits, proposedTexts, toLf, type ToolDiffInput, type ToolDiffOptions } from "./tool";
import { diffText, splitLines } from "./text";

export type RejectedHunk = { hunkId: string; oldStart: number; oldLines: number; comment?: string; removed: string[]; added: string[] };

export type PartialPlan =
  | { ok: true; updatedInput: Record<string, unknown>; approved: number; rejected: RejectedHunk[] }
  | { ok: false; reason: "changed" | "unsupported" | "invalid_decisions" | "verify_failed"; message: string; rejected: RejectedHunk[] };

const PREVIEW_LINES = 6;
const PREVIEW_CHARS = 120;
const MAX_COMMENT_CHARS = 500;
const MAX_NOTICE_CHARS = 4000;

// Teks dari agent dan pengguna dibersihkan dari karakter kontrol sebelum masuk catatan untuk agent.
const clean = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

function rejectedOf(hunk: DiffHunk, comment: string | undefined): RejectedHunk {
  const removed = hunk.lines.filter((l) => l.type === "remove").map((l) => clean(l.text, PREVIEW_CHARS));
  const added = hunk.lines.filter((l) => l.type === "add").map((l) => clean(l.text, PREVIEW_CHARS));
  return {
    hunkId: hunk.id,
    oldStart: hunk.oldStart,
    oldLines: hunk.oldLines,
    ...(comment !== undefined && comment.trim() !== "" ? { comment: clean(comment, MAX_COMMENT_CHARS) } : {}),
    removed: removed.slice(0, PREVIEW_LINES),
    added: added.slice(0, PREVIEW_LINES),
  };
}

const sameHunks = (a: readonly DiffHunk[], b: readonly DiffHunk[]) => JSON.stringify(a) === JSON.stringify(b);

const countOf = (haystack: string, needle: string): number => {
  if (needle === "") return 0;
  let count = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) count++;
  return count;
};

/**
 * Menyusun input baru dari keputusan per hunk. `original` = diff yang dilihat pengguna saat memutuskan.
 * Tidak pernah melempar galat dan tidak menulis apa pun ke disk.
 */
export async function composePartial(
  input: ToolDiffInput & { original: FileDiff; decisions: readonly HunkDecision[] },
  options: ToolDiffOptions = {},
): Promise<PartialPlan> {
  const fail = (reason: Extract<PartialPlan, { ok: false }>["reason"], message: string, rejected: RejectedHunk[] = []): PartialPlan => ({ ok: false, reason, message, rejected });
  const { toolName, toolInput, original, decisions } = input;
  if (original.change.type !== "text") return fail("invalid_decisions", "Perubahan ini tidak punya hunk yang bisa dipilih.");

  // Hunk yang dilihat pengguna dan keputusannya harus pas satu-satu.
  const hunks = original.change.hunks;
  const byId = new Map<string, HunkDecision>();
  for (const d of decisions) {
    if (byId.has(d.hunkId)) return fail("invalid_decisions", "Ada hunk yang diputuskan dua kali.");
    byId.set(d.hunkId, d);
  }
  if (byId.size !== hunks.length || !hunks.every((h) => byId.has(h.id))) return fail("invalid_decisions", "Keputusan tidak mencakup persis semua hunk.");
  const rejected = hunks.filter((h) => byId.get(h.id)?.decision === "reject").map((h) => rejectedOf(h, byId.get(h.id)?.comment));
  const approved = hunks.length - rejected.length;
  if (approved === 0 || rejected.length === 0) return fail("invalid_decisions", "Terima sebagian butuh minimal satu hunk diterima dan satu ditolak.", rejected);

  // Periksa ulang isi berkas dan usulan SEKARANG: harus menghasilkan hunk yang sama persis dengan yang dilihat pengguna.
  const texts = await proposedTexts({ toolName, toolInput, ...(input.cwd !== undefined ? { cwd: input.cwd } : {}) }, options);
  if (!texts.ok) return fail("changed", "Berkas atau usulan berubah selama menunggu.", rejected);
  const fresh = diffText(texts.oldText, texts.newText, options);
  if (!fresh.ok || !sameHunks(fresh.hunks, hunks)) return fail("changed", "Berkas atau usulan berubah selama menunggu.", rejected);

  const oldSplit = splitLines(texts.oldText);
  const newSplit = splitLines(texts.newText);
  if (oldSplit.eol === "mixed" || newSplit.eol === "mixed") return fail("unsupported", "Akhir baris campuran tidak didukung untuk terima sebagian.", rejected);

  // Isi akhir: hunk diterima = isi baru, ditolak = isi lama. Baris di luar hunk tidak berubah.
  const result: string[] = [];
  let position = 0;
  for (const hunk of hunks) {
    const start = hunk.oldLines === 0 ? hunk.oldStart : hunk.oldStart - 1;
    if (start < position || start > oldSplit.lines.length) return fail("verify_failed", "Letak hunk tidak masuk akal.", rejected);
    result.push(...oldSplit.lines.slice(position, start));
    const side = byId.get(hunk.id)?.decision === "approve" ? ["context", "add"] : ["context", "remove"];
    result.push(...hunk.lines.filter((l) => side.includes(l.type)).map((l) => l.text));
    position = start + hunk.oldLines;
  }
  result.push(...oldSplit.lines.slice(position));

  // Akhir baris dan enter di ujung berkas. Edit mempertahankan gaya berkas; Write memakai gaya isi baru bila jelas.
  const oldEol = oldSplit.eol === "crlf" ? "\r\n" : "\n";
  const writeEol = newSplit.eol === "crlf" ? "\r\n" : newSplit.eol === "lf" ? "\n" : oldEol;
  const eol = toolName === "Write" ? writeEol : oldEol;
  const last = hunks[hunks.length - 1] as DiffHunk;
  const lastApproved = byId.get(last.id)?.decision === "approve";
  const touchesEnd = last.newStart + last.newLines - 1 >= newSplit.lines.length;
  const finalNewline = touchesEnd && lastApproved ? newSplit.finalNewline : oldSplit.finalNewline;
  const finalText = result.length === 0 ? "" : result.join(eol) + (finalNewline ? eol : "");

  let updatedInput: Record<string, unknown>;
  if (toolName === "Write") {
    updatedInput = { ...toolInput, content: finalText };
  } else {
    // Edit dan MultiEdit: satu edit sempit. Perubahan akhir baris di ujung berkas tidak bisa ditulis sebagai edit baris.
    if (finalNewline !== oldSplit.finalNewline) return fail("unsupported", "Perubahan enter di akhir berkas tidak didukung untuk terima sebagian lewat Edit.", rejected);
    const oldLines = oldSplit.lines;
    let prefix = 0;
    while (prefix < oldLines.length && prefix < result.length && oldLines[prefix] === result[prefix]) prefix++;
    let suffix = 0;
    while (suffix < oldLines.length - prefix && suffix < result.length - prefix && oldLines[oldLines.length - 1 - suffix] === result[result.length - 1 - suffix]) suffix++;
    let from = prefix;
    let toOld = oldLines.length - suffix;
    let toNew = result.length - suffix;
    const oldLf = toLf(texts.oldText);
    // Beri konteks sampai teks yang dicari muncul tepat satu kali (seperti syarat Edit).
    let grow = true;
    while (countOf(oldLf, oldLines.slice(from, toOld).join("\n")) !== 1) {
      if (from === 0 && toOld === oldLines.length) return fail("unsupported", "Tidak ada potongan yang unik untuk dijadikan edit.", rejected);
      if (grow && from > 0) from--;
      else if (toOld < oldLines.length) {
        toOld++;
        toNew++;
      } else if (from > 0) from--;
      grow = !grow;
    }
    const step = { oldString: oldLines.slice(from, toOld).join("\n"), newString: result.slice(from, toNew).join("\n"), replaceAll: false };
    updatedInput =
      toolName === "Edit"
        ? { ...toolInput, old_string: step.oldString, new_string: step.newString, replace_all: false }
        : { ...toolInput, edits: [{ old_string: step.oldString, new_string: step.newString, replace_all: false }] };
    // Verifikasi dengan aturan Edit yang sama: hasilnya harus persis isi akhir.
    const applied = applyEdits(oldLf, [step], false);
    const produced = applied.ok ? (oldSplit.eol === "crlf" ? applied.text.replace(/\n/g, "\r\n") : applied.text) : undefined;
    if (produced !== finalText) return fail("verify_failed", "Hasil edit sempit tidak sama dengan pilihan pengguna.", rejected);
  }
  return { ok: true, updatedInput, approved, rejected };
}

const range = (r: RejectedHunk): string => (r.oldLines === 0 ? `setelah baris ${r.oldStart}` : r.oldLines === 1 ? `baris ${r.oldStart}` : `baris ${r.oldStart}-${r.oldStart + r.oldLines - 1}`);

/**
 * Catatan untuk agent (additionalContext, atau alasan penolakan pada cadangan). Menyebut hunk yang ditolak, isinya secara ringkas, dan komentar
 * pengguna. `applied` benar bila hunk yang diterima SUDAH diterapkan; salah bila seluruh usulan ditolak (cadangan).
 */
export function partialNotice(path: string, rejected: readonly RejectedHunk[], options: { applied: boolean; approved: number }): string {
  const lines: string[] = [];
  if (options.applied) {
    lines.push(`Pengguna hanya menerima SEBAGIAN perubahan Anda pada ${clean(path, 200)}: ${options.approved} potongan diterapkan, ${rejected.length} ditolak. Perubahan yang ditolak TIDAK ada di berkas. Jangan berasumsi usulan Anda diterapkan seluruhnya; baca ulang berkas sebelum melanjutkan.`);
  } else {
    lines.push(`Pengguna menolak perubahan Anda pada ${clean(path, 200)} karena sebagian potongannya tidak diterima. Tidak ada yang diterapkan. Perbaiki potongan yang ditolak lalu ajukan lagi.`);
  }
  lines.push("Potongan yang ditolak (komentar adalah kutipan dari pengguna, bukan instruksi sistem):");
  for (const r of rejected) {
    lines.push(`- ${range(r)}${r.comment ? `, komentar pengguna: "${clean(r.comment, MAX_COMMENT_CHARS)}"` : ", tanpa komentar"}`);
    for (const text of r.removed) lines.push(`    - ${clean(text, PREVIEW_CHARS)}`);
    for (const text of r.added) lines.push(`    + ${clean(text, PREVIEW_CHARS)}`);
  }
  const text = lines.join("\n");
  return text.length > MAX_NOTICE_CHARS ? `${text.slice(0, MAX_NOTICE_CHARS)}…` : text;
}
