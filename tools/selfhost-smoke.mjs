/* global process, fetch, AbortSignal, WebSocket, console, setTimeout */
// Uji asap relay yang dijalankan sendiri (#055): aplikasi, relay lewat HTTPS, daftar laptop, pairing, dan push menyala.
// Pemakaian: ADMIN_SECRET=... node tools/selfhost-smoke.mjs https://domain
// Dengan sertifikat lokal Caddy (domain "localhost"), tambahkan NODE_TLS_REJECT_UNAUTHORIZED=0 untuk uji saja.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const app = process.argv[2]?.replace(/\/+$/, "");
const secret = process.env.ADMIN_SECRET;
assert(app && secret, "butuh alamat aplikasi dan ADMIN_SECRET");
const relay = `${app}/relay`;

const call = async (url, { token, body, method } = {}) => {
  const response = await fetch(url, {
    method: method ?? (body ? "POST" : "GET"),
    headers: { origin: app, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  assert(response.ok, `${url}: ${response.status} ${text.slice(0, 200)}`);
  return text.startsWith("{") ? JSON.parse(text) : text;
};

// Menunggu relay siap (migrasi database dan sertifikat).
for (let i = 0; ; i++) {
  try {
    await call(`${relay}/health`);
    break;
  } catch (error) {
    if (i > 60) throw error;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

assert(/<!doctype html>/i.test(await call(`${app}/pair`)), "PWA tidak tampil di /pair");
const machine = await call(`${relay}/admin/machines`, { token: secret, body: { id: randomUUID(), name: "Uji" } });
const { code } = await call(`${relay}/pair/code`, { token: machine.token, method: "POST" });
const device = await call(`${relay}/pair/redeem`, { body: { code, name: "HP uji" } });
assert(device.deviceToken, "pairing tidak menghasilkan token HP");
const { machines } = await call(`${relay}/api/machines`, { token: device.deviceToken });
assert.equal(machines.length, 1);
const push = await call(`${relay}/api/push/key`, { token: device.deviceToken });
assert(push.publicKey, `push mati: ${JSON.stringify(push)}`);

const socket = new WebSocket(`${relay.replace(/^http/, "ws")}/ws`);
await new Promise((resolve, reject) => {
  socket.onopen = resolve;
  socket.onerror = () => reject(new Error("WebSocket gagal"));
});
socket.close();
console.log("OK: aplikasi, HTTPS, pendaftaran, pairing, kunci push, dan WebSocket berfungsi.");
