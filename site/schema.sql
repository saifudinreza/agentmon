-- Skema D1 untuk statistik situs AgentMon. Aman dijalankan ulang.
CREATE TABLE IF NOT EXISTS visitors (
  id TEXT PRIMARY KEY,          -- UUID acak dari browser
  first_seen INTEGER NOT NULL,  -- detik Unix
  last_seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS visitors_last_seen ON visitors (last_seen);

CREATE TABLE IF NOT EXISTS daily (
  day TEXT NOT NULL,            -- YYYY-MM-DD (UTC)
  id TEXT NOT NULL,
  PRIMARY KEY (day, id)
);

CREATE TABLE IF NOT EXISTS actions (
  id TEXT NOT NULL,
  kind TEXT NOT NULL,           -- install | download | github | demo_start | demo_done | video
  at INTEGER NOT NULL,
  PRIMARY KEY (id, kind)
);
