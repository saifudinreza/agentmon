// =====================================================================================
// FILE INI: mengambil rotasi kunci data dari relay = "MEMBUKA SURAT KUNCI BARU" (docs/security-e2e.md 4.7).
// =====================================================================================
//
// Setelah satu HP dicabut, laptop memutar kunci data (`kid + 1`) dan menitipkan bungkusan kunci baru untuk tiap HP yang TERSISA
// di kotak surat relay (`kind: "keys"`). HP yang tersisa mengambilnya di sini saat aplikasi dibuka: tanda tangan laptop
// diverifikasi lebih dulu (dengan kunci dari pairing, bukan dari relay), baru bungkusan dibuka dengan kunci pasangan HP itu.
// HP yang dicabut tidak menerima bungkusan apa pun, jadi event `kid` baru tetap tidak bisa ia baca.
import { E2eKeysBodySchema } from "@agentmon/shared";
import { fromB64, unwrapDataKey, verifyKeysRotation, type Sodium } from "@agentmon/shared/crypto";
import { createRelayApi, type RelayApi } from "../relay/api";
import type { StoredPairing } from "../pairing/storage";
import type { Keyring } from "./keyring";

export type RotationApi = Pick<RelayApi, "e2eMessages">;
export type RotationApiFactory = (relayUrl: string, token: string) => RotationApi;

const defaultApi: RotationApiFactory = (relayUrl, token) => createRelayApi({ relayUrl, token });

/**
 * Menerapkan semua pesan `keys` yang sah untuk laptop-laptop di satu relay. Mengembalikan berapa kunci baru yang benar-benar
 * ditambahkan. Pesan yang tanda tangannya salah, ditujukan ke HP lain, atau bungkusannya rusak DILEWATI (tidak pernah menimpa
 * kunci yang ada). Kegagalan jaringan membuat seluruh relay ini dilewati; kunci lama tetap dipakai dan dicoba lagi nanti.
 */
export async function syncRotationKeys(s: Sodium, keyring: Keyring, pairing: StoredPairing, makeApi: RotationApiFactory = defaultApi): Promise<number> {
  let applied = 0;
  const api = makeApi(pairing.relayUrl, pairing.deviceToken);
  for (const paired of pairing.machines) {
    const machine = keyring.machine(paired.id);
    if (!machine) continue; // laptop ini tidak E2E di HP, atau brankasnya tidak punya kuncinya
    let messages;
    try {
      messages = await api.e2eMessages(paired.id, 0);
    } catch {
      continue; // relay tidak terjangkau, atau token HP ini sudah dicabut
    }
    for (const message of messages) {
      if (message.kind !== "keys") continue;
      const parsed = E2eKeysBodySchema.safeParse(message.body);
      if (!parsed.success) continue;
      const rotation = { machineId: machine.machineId, deviceId: machine.deviceId, kid: parsed.data.kid, wrapped: parsed.data.wrapped };
      try {
        // Tanda tangan laptop dulu, baru dekripsi: relay (atau HP lain) tidak bisa menyisipkan kunci data miliknya sendiri.
        if (!verifyKeysRotation(s, fromB64(s, parsed.data.sig), rotation, machine.laptopSignPublicKey)) continue;
        const dataKey = unwrapDataKey(s, machine.rx, parsed.data.wrapped, rotation);
        if (await keyring.addDataKey(machine.machineId, parsed.data.kid, dataKey)) applied += 1;
      } catch {
        // Bungkusan rusak, kid lebih rendah, atau kunci tidak cocok: kunci lama dipertahankan.
      }
    }
  }
  return applied;
}
