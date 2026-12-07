// Hemat data (#054): isi dikompres SEBELUM dienkripsi. Format kabel tidak berubah; HP mengenali gzip dari dua byte pertamanya
// (JSON tidak pernah diawali 0x1f). Isi yang menyentuh berkas sensitif tidak dikompres: panjang hasil kompresi bergantung pada isi,
// dan itu satu-satunya yang masih terlihat relay.
import { gzipSync } from "node:zlib";

const MIN_BYTES = 1024;

const touchesSensitive = (payload: unknown): boolean => {
  const sensitive = (payload as { diff?: { sensitive?: unknown } } | null)?.diff?.sensitive;
  return Array.isArray(sensitive) && sensitive.length > 0;
};

export function packPayload(payload: unknown): Uint8Array {
  const raw = Buffer.from(JSON.stringify(payload ?? null), "utf8");
  if (raw.length < MIN_BYTES || touchesSensitive(payload)) return new Uint8Array(raw);
  const packed = gzipSync(raw);
  return new Uint8Array(packed.length < raw.length ? packed : raw);
}
