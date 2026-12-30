-- Immutable editorial snapshots. A single INSERT publishes a complete revision.
-- The latest row is the draft and the latest public row is the live songbook.
CREATE TABLE editions (
  rev INTEGER PRIMARY KEY,
  change_id TEXT NOT NULL UNIQUE,
  published INTEGER NOT NULL CHECK (published IN (0, 1)),
  data TEXT NOT NULL CHECK (json_valid(data)),
  created INTEGER NOT NULL
);
CREATE INDEX live_editions ON editions (published, rev DESC);
INSERT INTO editions VALUES (0, 'empty', 1, '{"videos":[],"lists":[]}', 0);

-- Opaque favorite references contain no singer or browser identity. Keep transient
-- provider metadata separate from references, admin content, and request counts.
CREATE TABLE video_refs (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16))))
);
CREATE TABLE video_data (
  id TEXT PRIMARY KEY REFERENCES video_refs(id),
  checked INTEGER NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data))
);
CREATE INDEX video_expiry ON video_data (checked);
CREATE TABLE search_cache (
  digest TEXT PRIMARY KEY,
  expires INTEGER NOT NULL,
  ids TEXT NOT NULL,
  page TEXT
);
CREATE INDEX search_expiry ON search_cache (expires);

CREATE TABLE playlist_sources (
  id TEXT PRIMARY KEY,
  list_id TEXT NOT NULL,
  paused INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  until_ms INTEGER NOT NULL DEFAULT 0,
  last_ms INTEGER,
  next_ms INTEGER NOT NULL,
  error TEXT,
  snapshot TEXT NOT NULL DEFAULT '[]',
  removed INTEGER NOT NULL DEFAULT 0,
  duplicates INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX due_sources ON playlist_sources (paused, next_ms);
CREATE TABLE playlist_decisions (
  source TEXT NOT NULL REFERENCES playlist_sources(id) ON DELETE CASCADE,
  video TEXT NOT NULL,
  choice TEXT NOT NULL CHECK(choice IN ('accept', 'dismiss')),
  PRIMARY KEY (source, video)
);

CREATE TABLE daily_usage (
  day TEXT PRIMARY KEY,
  searches INTEGER NOT NULL DEFAULT 0,
  videoChecks INTEGER NOT NULL DEFAULT 0,
  playlistChecks INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  cacheHits INTEGER NOT NULL DEFAULT 0,
  catalogReads INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE accepted_requests (
  request_id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  song_id TEXT,
  video_id TEXT
);
CREATE INDEX request_totals ON accepted_requests(day, song_id);
