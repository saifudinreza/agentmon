// Riwayat yang tetap bisa dibaca saat offline (#054, FR-14).
//
// Dipasang pada API relay MENTAH, di bawah gerbang E2E: yang disimpan persis seperti yang dikirim relay, jadi isi laptop E2E
// tersimpan terenkripsi dan tetap diperiksa gerbang saat dibaca. Isi laptop tanpa E2E tersimpan polos di HP.
//
// Salinan HANYA dipakai bila relay tidak bisa dihubungi. Antrean izin sengaja tidak disimpan: keputusan tidak boleh dibuat
// dari daftar basi.
import type { Envelope } from "@agentmon/shared";
import { RelayApiError, type RelayApi } from "./api";

export const CACHE_PREFIX = "agentmon.cache.";
// localStorage kecil dan dipakai juga oleh data pairing, jadi dibatasi ketat.
export const MAX_SESSIONS = 10;
export const MAX_SESSION_CHARS = 150_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const scopeOf = (relayUrl: string) => `${CACHE_PREFIX}${relayUrl.replace(/\/+$/, "")}|`;

export function clearOfflineCache(storage: Store | undefined, relayUrl: string): void {
  if (!storage) return;
  const scope = scopeOf(relayUrl);
  try {
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
    for (const key of keys) if (key?.startsWith(scope)) storage.removeItem(key);
  } catch {
    // penyimpanan tidak tersedia
  }
}

export function offlineApi(api: RelayApi, storage: Store, relayUrl: string): RelayApi {
  const scope = scopeOf(relayUrl);
  const read = <T>(name: string): T | undefined => {
    try {
      const raw = storage.getItem(scope + name);
      return raw === null ? undefined : (JSON.parse(raw) as T);
    } catch {
      return undefined;
    }
  };
  const write = (name: string, value: unknown) => {
    try {
      storage.setItem(scope + name, JSON.stringify(value));
    } catch {
      storage.removeItem(scope + name); // penuh: lebih baik tanpa salinan daripada salinan setengah basi
    }
  };
  const unavailable = (error: unknown) => error instanceof RelayApiError && (error.kind === "unreachable" || error.kind === "server");

  // Token ditolak berarti perangkat dicabut: salinannya ikut dibuang.
  const guard = (error: unknown) => {
    if (error instanceof RelayApiError && error.kind === "unauthorized") clearOfflineCache(storage, relayUrl);
  };
  const cached = async <T>(name: string, load: () => Promise<T>, stale: (saved: T) => T = (saved) => saved): Promise<T> => {
    try {
      const value = await load();
      write(name, value);
      return value;
    } catch (error) {
      guard(error);
      const saved = unavailable(error) ? read<T>(name) : undefined;
      if (saved === undefined) throw error;
      return stale(saved);
    }
  };

  // Daftar sesi yang event-nya disimpan, yang terbaru di belakang; kelebihannya dibuang.
  const keep = (name: string, events: Envelope[]) => {
    const names = [...(read<string[]>("sessions-saved") ?? []).filter((n) => n !== name), name];
    for (const old of names.splice(0, Math.max(0, names.length - MAX_SESSIONS))) storage.removeItem(scope + old);
    // Yang paling lama dibuang sampai muat.
    let kept = events;
    while (kept.length > 0 && JSON.stringify(kept).length > MAX_SESSION_CHARS) kept = kept.slice(Math.max(1, Math.floor(kept.length / 10)));
    write(name, kept);
    write("sessions-saved", names);
  };

  return {
    ...api,
    // Dari salinan, tidak ada laptop yang bisa disebut online.
    machines: () => cached("machines", () => api.machines(), (saved) => saved.map((m) => ({ ...m, online: false }))),
    sessions: (machineId) => cached(`sessions:${machineId}`, () => api.sessions(machineId)),
    async eventsAfter(machineId, sessionId, afterSeq, onPage) {
      const name = `events:${machineId}/${sessionId}`;
      let received = false;
      try {
        const events = await api.eventsAfter(machineId, sessionId, afterSeq, (page) => {
          received = true;
          onPage?.(page);
        });
        if (events.length > 0) {
          const byId = new Map([...(afterSeq < 0 ? [] : (read<Envelope[]>(name) ?? [])), ...events].map((e) => [e.id, e]));
          keep(name, [...byId.values()].sort((a, b) => a.seq - b.seq));
        }
        return events;
      } catch (error) {
        guard(error);
        // Hanya untuk pemuatan pertama. Penambalan atau pemuatan yang gagal di tengah jalan tetap galat: layar harus tahu belum lengkap.
        const saved = afterSeq < 0 && !received && unavailable(error) ? read<Envelope[]>(name) : undefined;
        if (saved === undefined) throw error;
        if (saved.length > 0) onPage?.(saved);
        return saved;
      }
    },
  };
}
