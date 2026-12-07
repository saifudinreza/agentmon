import { describe, expect, test } from "vitest";
import { RelayApiError, type RelayApi } from "./api";
import { ev, fakeRelay } from "./fake-relay";
import { CACHE_PREFIX, clearOfflineCache, MAX_SESSION_CHARS, MAX_SESSIONS, offlineApi } from "./offline-cache";

const URL_ = "https://relay.contoh.com";

function memory() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

// API tiruan yang bisa "diputus" dengan jenis galat tertentu.
function switchable(events = [ev(1), ev(2)]) {
  const state: { fail?: RelayApiError } = {};
  const answer = <T>(value: T) => (state.fail ? Promise.reject(state.fail) : Promise.resolve(value));
  const api: RelayApi = {
    ...fakeRelay().api,
    machines: () => answer([{ id: "m1", name: "Laptop", online: true }]),
    eventsAfter: async (_m, _s, after, onPage) => {
      const page = await answer(events.filter((e) => e.seq > after));
      onPage?.(page);
      return page;
    },
  };
  return { api, state };
}

describe("riwayat saat offline", () => {
  test("yang pernah dibaca tetap terbaca saat relay tidak terjangkau", async () => {
    const t = switchable();
    const api = offlineApi(t.api, memory(), URL_);
    await api.machines();
    await api.eventsAfter("m1", "s1", -1);
    t.state.fail = new RelayApiError("unreachable");
    expect(await api.machines()).toMatchObject([{ id: "m1", online: false }]);
    const pages: number[] = [];
    expect((await api.eventsAfter("m1", "s1", -1, (p) => pages.push(p.length))).map((e) => e.seq)).toEqual([1, 2]);
    expect(pages).toEqual([2]);
    // Penambalan yang gagal tidak boleh tampak berhasil.
    await expect(api.eventsAfter("m1", "s1", 2)).rejects.toThrow("unreachable");
  });

  test("tanpa salinan, atau galat lain, tetap galat", async () => {
    const t = switchable();
    const api = offlineApi(t.api, memory(), URL_);
    t.state.fail = new RelayApiError("unreachable");
    await expect(api.machines()).rejects.toThrow("unreachable");
    await expect(api.eventsAfter("m1", "s1", -1)).rejects.toThrow("unreachable");
  });

  test("token ditolak (dicabut): salinan dibuang", async () => {
    const t = switchable();
    const storage = memory();
    const api = offlineApi(t.api, storage, URL_);
    await api.machines();
    t.state.fail = new RelayApiError("unauthorized");
    await expect(api.machines()).rejects.toThrow("unauthorized");
    expect(storage.map.size).toBe(0);
  });

  test("ukuran dan jumlah sesi dibatasi; yang terbaru dipertahankan", async () => {
    const big = Array.from({ length: 400 }, (_, i) => ev(i + 1, { payload: { toolName: "x".repeat(2000) } }));
    const storage = memory();
    const api = offlineApi(switchable(big).api, storage, URL_);
    for (let i = 0; i < MAX_SESSIONS + 3; i++) await api.eventsAfter("m1", `s${i}`, -1);
    const saved = [...storage.map.keys()].filter((k) => k.includes("|events:"));
    expect(saved).toHaveLength(MAX_SESSIONS);
    const last = storage.map.get(`${CACHE_PREFIX}${URL_}|events:m1/s${MAX_SESSIONS + 2}`)!;
    expect(last.length).toBeLessThanOrEqual(MAX_SESSION_CHARS);
    expect((JSON.parse(last) as { seq: number }[]).at(-1)?.seq).toBe(400);
  });

  test("membersihkan hanya milik relay itu", async () => {
    const storage = memory();
    storage.setItem("agentmon.pairings", "x");
    await offlineApi(switchable().api, storage, URL_).machines();
    await offlineApi(switchable().api, storage, "https://lain.contoh.com").machines();
    clearOfflineCache(storage, URL_);
    expect([...storage.map.keys()]).toEqual(["agentmon.pairings", `${CACHE_PREFIX}https://lain.contoh.com|machines`]);
  });
});
