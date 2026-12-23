// Cloudflare Pages Function: statistik pengunjung untuk situs AgentMon.
//   GET  /api/stats                  -> angka saat ini
//   POST /api/stats {id, type}       -> catat lalu kembalikan angka saat ini
//        type: "beat"  = pengunjung masih di halaman (dikirim tiap 15 detik)
//              "leave" = tab ditutup / disembunyikan
//              "install" | "download" | "github" = menyalin perintah pasang / mengunduh / membuka repo
//              "demo_start" | "demo_done" = menjawab izin pertama / menyelesaikan demo interaktif
//              "video" = memutar video
// Penyimpanan: D1 (binding "DB"), skema di ../../schema.sql.
// Privasi: hanya UUID acak dari browser; IP dan user agent TIDAK disimpan.

const ONLINE_WINDOW_S = 45; // dianggap online bila detak terakhir dalam 45 detik
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ACTIONS = new Set(["install", "download", "github", "demo_start", "demo_done", "video"]);
// Jumlah pengunjung unik per aksi, hanya untuk dibaca pemilik lewat GET /api/stats; situs tidak menampilkannya.
const FUNNEL = { demo_start: "demoStarted", demo_done: "demoDone", video: "videoPlays", github: "githubClicks" };

// Tabel dibuat sendiri sekali per isolate (aman diulang), jadi deploy tidak wajib menjalankan schema.sql.
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS visitors (id TEXT PRIMARY KEY, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS visitors_last_seen ON visitors (last_seen)",
  "CREATE TABLE IF NOT EXISTS daily (day TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (day, id))",
  "CREATE TABLE IF NOT EXISTS actions (id TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (id, kind))",
];
let ready = null;
function ensureSchema(db) {
  ready ??= db.batch(SCHEMA.map((s) => db.prepare(s))).catch((e) => { ready = null; throw e; });
  return ready;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function today(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10); // hari UTC
}

async function readStats(db, now, day) {
  const [online, total, daily, users, funnel] = await db.batch([
    db.prepare("SELECT COUNT(*) AS n FROM visitors WHERE last_seen >= ?1").bind(now - ONLINE_WINDOW_S),
    db.prepare("SELECT COUNT(*) AS n FROM visitors"),
    db.prepare("SELECT COUNT(*) AS n FROM daily WHERE day = ?1").bind(day),
    db.prepare("SELECT COUNT(DISTINCT id) AS n FROM actions WHERE kind IN ('install', 'download')"),
    db.prepare("SELECT kind, COUNT(*) AS n FROM actions WHERE kind IN ('demo_start', 'demo_done', 'video', 'github') GROUP BY kind"),
  ]);
  const n = (r) => Number(r.results?.[0]?.n ?? 0);
  const stats = { online: n(online), total: n(total), today: n(daily), users: n(users) };
  for (const key of Object.values(FUNNEL)) stats[key] = 0;
  for (const row of funnel.results ?? []) stats[FUNNEL[row.kind]] = Number(row.n);
  return stats;
}

export async function onRequestGet({ env }) {
  await ensureSchema(env.DB);
  const nowMs = Date.now();
  return json(await readStats(env.DB, Math.floor(nowMs / 1000), today(nowMs)));
}

export async function onRequestPost({ request, env }) {
  // Batasi ukuran badan sebelum di-parse.
  const raw = await request.text();
  if (raw.length > 512) return json({ error: "too_large" }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: "bad_json" }, 400); }

  const id = typeof body?.id === "string" ? body.id.toLowerCase() : "";
  const type = body?.type;
  if (!UUID_RE.test(id)) return json({ error: "bad_id" }, 400);

  const db = env.DB;
  await ensureSchema(db);
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const day = today(nowMs);

  if (type === "beat") {
    await db.batch([
      db.prepare(
        "INSERT INTO visitors (id, first_seen, last_seen) VALUES (?1, ?2, ?2) ON CONFLICT(id) DO UPDATE SET last_seen = ?2",
      ).bind(id, now),
      db.prepare("INSERT OR IGNORE INTO daily (day, id) VALUES (?1, ?2)").bind(day, id),
    ]);
  } else if (type === "leave") {
    await db.prepare("UPDATE visitors SET last_seen = ?2 WHERE id = ?1").bind(id, now - ONLINE_WINDOW_S - 1).run();
  } else if (ACTIONS.has(type)) {
    // Satu pengunjung dihitung sekali per jenis aksi, berapa kali pun ia menekan tombol.
    await db.prepare("INSERT OR IGNORE INTO actions (id, kind, at) VALUES (?1, ?2, ?3)").bind(id, type, now).run();
  } else {
    return json({ error: "bad_type" }, 400);
  }

  return json(await readStats(db, now, day));
}
