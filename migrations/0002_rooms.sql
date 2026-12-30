-- Non-authoritative index. Guest names, sessions, and secrets stay in the lobby.
CREATE TABLE IF NOT EXISTS lobby_index (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  count INTEGER NOT NULL,
  queued INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  stageOnline INTEGER NOT NULL DEFAULT 0,
  closed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS lobby_activity ON lobby_index(closed, updated DESC);
