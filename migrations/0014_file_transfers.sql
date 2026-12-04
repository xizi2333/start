CREATE TABLE transfer_files (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL CHECK (size >= 0 AND size <= 5368709120),
  permanent INTEGER NOT NULL CHECK (permanent IN (0, 1)),
  state TEXT NOT NULL CHECK (state IN ('uploading', 'ready', 'deleting')),
  upload_id TEXT,
  share_token TEXT,
  share_expires_at INTEGER,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  operation_until INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX transfer_files_list ON transfer_files(created_at DESC, id DESC);
CREATE INDEX transfer_files_cleanup ON transfer_files(state, expires_at, updated_at);
CREATE INDEX transfer_files_folder ON transfer_files(folder);

CREATE TABLE transfer_parts (
  file_id TEXT NOT NULL REFERENCES transfer_files(id) ON DELETE CASCADE,
  part_number INTEGER NOT NULL CHECK (part_number BETWEEN 1 AND 320),
  size INTEGER NOT NULL CHECK (size BETWEEN 0 AND 16777216),
  sha256 TEXT NOT NULL,
  etag TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (file_id, part_number)
);
