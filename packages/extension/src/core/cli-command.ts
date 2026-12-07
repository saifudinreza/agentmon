// Menyusun perintah CLI dari pengaturan `agentmon.cliCommand`. Dijalankan lewat shell (npx di Windows adalah .cmd), jadi tiap
// kata dibatasi ke karakter aman: tidak ada spasi ganda yang menyelinap, tanda kutip, `;`, `&`, `|`, `$`, atau `>`.
const SAFE_WORD = /^[A-Za-z0-9@._/:=\\-]+$/;

export type CliSetting = { ok: true; words: string[] } | { ok: false; message: string };

export function parseCliSetting(setting: string): CliSetting {
  const words = setting.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { ok: false, message: "Pengaturan agentmon.cliCommand kosong." };
  const bad = words.find((w) => !SAFE_WORD.test(w));
  if (bad !== undefined) return { ok: false, message: `Pengaturan agentmon.cliCommand memuat karakter yang tidak diizinkan: ${JSON.stringify(bad)}.` };
  return { ok: true, words };
}

/** Perintah lengkap untuk sub-perintah AgentMon, mis. `npx -y @agentmon/bridge setup --no-pair`. */
export function buildCommandLine(setting: string, sub: "setup" | "pair", extra: readonly string[] = []): { ok: true; line: string } | { ok: false; message: string } {
  const parsed = parseCliSetting(setting);
  if (!parsed.ok) return parsed;
  const bad = extra.find((w) => !SAFE_WORD.test(w));
  if (bad !== undefined) return { ok: false, message: `Argumen tidak diizinkan: ${JSON.stringify(bad)}.` };
  return { ok: true, line: [...parsed.words, sub, ...extra].join(" ") };
}
