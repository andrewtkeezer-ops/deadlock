-- "Pause tracking": while a player is paused, games they play are never stored (not by the match-history sync,
-- the squad feed, or the uploader's notify). Windows are kept after they end because deadlock-api can surface a
-- paused game days later; the sync checks every new game against them.
CREATE TABLE IF NOT EXISTS sync_pauses (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at   INTEGER NOT NULL,   -- planned end (auto-resume) until someone presses Resume, then the actual end
  paused_by  TEXT
);
CREATE INDEX IF NOT EXISTS idx_pause_acc ON sync_pauses(account_id, ended_at);
