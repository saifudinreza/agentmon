// Status daemon untuk status bar. Dibaca lewat node:http polos: daemon menolak permintaan yang tampak dari peramban
// (fetch bawaan Node menambahkan header sec-fetch-*).
import { request } from "node:http";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type DaemonState = {
  paused: boolean;
  pending: number;
  relay?: { state: string; phoneReachable: boolean };
};

export type BarState = { text: string; tooltip: string; warning: boolean };

export function dataDir(env: Record<string, string | undefined>): string {
  return env.AGENTMON_HOME?.trim() || join(homedir(), ".agentmon");
}

export function readControlToken(env: Record<string, string | undefined>): string | undefined {
  try {
    const token = readFileSync(join(dataDir(env), "token"), "utf8").trim();
    return /^[0-9a-f]{64}$/.test(token) ? token : undefined;
  } catch {
    return undefined;
  }
}

export function parseStatus(body: unknown): DaemonState | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const b = body as Record<string, unknown>;
  if (typeof b.paused !== "boolean" || !Array.isArray(b.pending)) return undefined;
  const r = b.relay as Record<string, unknown> | undefined;
  return {
    paused: b.paused,
    pending: b.pending.length,
    ...(r && typeof r.state === "string" ? { relay: { state: r.state, phoneReachable: r.phoneReachable === true } } : {}),
  };
}

export function fetchStatus(port: number, token: string, timeoutMs = 1500): Promise<DaemonState | undefined> {
  return new Promise((done) => {
    const req = request({ host: "127.0.0.1", port, path: "/status", method: "GET", headers: { authorization: `Bearer ${token}` }, timeout: timeoutMs }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (text += chunk.slice(0, 65536)));
      res.on("end", () => {
        try {
          done(res.statusCode === 200 ? parseStatus(JSON.parse(text)) : undefined);
        } catch {
          done(undefined);
        }
      });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => done(undefined));
    req.end();
  });
}

/** Teks status bar. `state` undefined = daemon tidak menjawab. */
export function barState(state: DaemonState | undefined, hasToken: boolean): BarState {
  if (!hasToken) return { text: "$(circle-slash) AgentMon: belum setup", tooltip: "Belum ada token. Jalankan \"AgentMon: Setup\".", warning: true };
  if (!state) return { text: "$(debug-disconnect) AgentMon: daemon mati", tooltip: "Daemon tidak menjawab di 127.0.0.1. Nyalakan daemon (atau pasang autostart).", warning: true };
  const relay = state.relay;
  const relayText = !relay || relay.state === "off" ? "relay: mati" : relay.state === "ready" ? (relay.phoneReachable ? "relay: HP online" : "relay: siap, HP offline") : `relay: ${relay.state}`;
  const prefix = state.paused ? "$(debug-pause)" : "$(check)";
  const pending = state.pending > 0 ? ` (${state.pending} menunggu)` : "";
  return {
    text: `${prefix} AgentMon${state.paused ? " dijeda" : ""}${pending}`,
    tooltip: `Daemon berjalan; ${relayText}${state.paused ? "; dijeda" : ""}`,
    warning: state.paused || (relay !== undefined && relay.state !== "ready" && relay.state !== "off"),
  };
}
