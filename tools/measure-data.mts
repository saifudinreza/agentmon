// Mengukur data yang dikirim laptop untuk satu sesi contoh (#054), dengan dan tanpa kompresi.
// Jalankan: pnpm --filter @agentmon/bridge exec tsx ../../tools/measure-data.mts
// Isi sesi: 8 edit dan 4 tulis berkas sumber repo ini, masing-masing dengan event tool.requested dan approval.requested.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { computeToolDiff } from "../packages/bridge/src/diff/index";
import { packPayload } from "../packages/bridge/src/pack";

const cwd = resolve(import.meta.dirname, "..");
const files = ["approvals.ts", "daemon.ts", "control.ts", "timeline.ts", "relay-config.ts", "home.ts", "qr.ts", "logger.ts"].map((f) => `packages/bridge/src/${f}`);

// Yang dikirim lewat relay = isi disegel (dipadatkan ke kelipatan 256 byte, +16 byte tag) lalu base64.
const wire = (bytes: number) => Math.ceil(((Math.floor(bytes / 256) + 1) * 256 + 16) / 3) * 4;

const payloads: unknown[] = [];
for (const [i, file] of [...files, ...files.slice(0, 4)].entries()) {
  const text = readFileSync(resolve(cwd, file), "utf8").replaceAll("\r\n", "\n");
  const line = text.split("\n").find((l) => l.startsWith("import ")) ?? text.split("\n")[0]!;
  const toolName = i < files.length ? "Edit" : "Write";
  const toolInput = toolName === "Edit" ? { file_path: resolve(cwd, file), old_string: line, new_string: `${line} // diubah` } : { file_path: resolve(cwd, file), content: `${text}\n// tambahan\n` };
  const diff = await computeToolDiff({ toolName, toolInput, cwd });
  payloads.push({ toolName, toolInput }, { approvalId: `a${i}`, toolName, toolInput, diff, expiresAt: "2026-12-07T00:00:00.000Z" });
}

const before = payloads.reduce<number>((sum, p) => sum + wire(Buffer.byteLength(JSON.stringify(p))), 0);
const after = payloads.reduce<number>((sum, p) => sum + wire(packPayload(p).length), 0);
console.log(`${payloads.length} event: ${(before / 1024).toFixed(1)} KiB -> ${(after / 1024).toFixed(1)} KiB (turun ${(100 - (after * 100) / before).toFixed(0)}%)`);
