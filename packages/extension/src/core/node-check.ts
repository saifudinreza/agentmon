// Memeriksa Node.js: AgentMon butuh Node 22 ke atas (engines di package.json akar).
export const MIN_NODE_MAJOR = 22;

export type NodeCheck = { ok: true; version: string } | { ok: false; message: string };

/** `versionText` adalah keluaran `node --version` (mis. "v22.4.0"); undefined bila Node tidak ditemukan. */
export function checkNode(versionText: string | undefined): NodeCheck {
  const found = versionText === undefined ? undefined : /v?(\d+)\.(\d+)\.(\d+)/.exec(versionText);
  if (!found) {
    return { ok: false, message: `Node.js tidak ditemukan. AgentMon butuh Node.js ${MIN_NODE_MAJOR} atau lebih baru. Unduh dari https://nodejs.org, pasang, lalu mulai ulang editor dan ulangi.` };
  }
  if (Number(found[1]) < MIN_NODE_MAJOR) {
    return { ok: false, message: `Node.js ${found[0]} terlalu lama. AgentMon butuh Node.js ${MIN_NODE_MAJOR} atau lebih baru. Perbarui dari https://nodejs.org, lalu mulai ulang editor dan ulangi.` };
  }
  return { ok: true, version: `${found[1]}.${found[2]}.${found[3]}` };
}
