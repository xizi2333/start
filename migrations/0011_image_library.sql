CREATE TABLE IF NOT EXISTS image_library (
  id TEXT PRIMARY KEY,
  object_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL,
  size INTEGER NOT NULL CHECK(size > 0),
  sha256 TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('uploading','ready','deleting','failed')),
  share_token TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS image_library_created_idx ON image_library(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS image_library_hash_idx ON image_library(sha256, state);
CREATE INDEX IF NOT EXISTS image_library_folder_idx ON image_library(folder, created_at DESC);
