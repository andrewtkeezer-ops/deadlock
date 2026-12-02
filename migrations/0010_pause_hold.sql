-- Pause tracking v2: games played while paused are held back and released on Resume (v1 in 0009 dropped them).
-- sync_pauses.ended_at becomes NULL while a pause is on (SQLite can't drop NOT NULL, so the table is rebuilt).
-- A v1 pause still running (planned end in the future) carries over as an open pause.
CREATE TABLE sync_pauses_v2 (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at   INTEGER,            -- NULL while the pause is on
  paused_by  TEXT
);
INSERT INTO sync_pauses_v2(id, account_id, started_at, ended_at, paused_by)
  SELECT id, account_id, started_at, CASE WHEN ended_at > unixepoch() THEN NULL ELSE ended_at END, paused_by FROM sync_pauses;
DROP TABLE sync_pauses;
ALTER TABLE sync_pauses_v2 RENAME TO sync_pauses;
CREATE INDEX IF NOT EXISTS idx_pause_acc ON sync_pauses(account_id, ended_at);

-- Games found during a pause, waiting to be released. `vals` = the player_matches column values (account_id … raw) as JSON.
CREATE TABLE IF NOT EXISTS held_matches (
  account_id  INTEGER NOT NULL,
  match_id    INTEGER NOT NULL,
  start_time  INTEGER NOT NULL,
  source      TEXT NOT NULL,
  vals        TEXT NOT NULL,
  hero_damage INTEGER,
  held_at     INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (account_id, match_id)
);
