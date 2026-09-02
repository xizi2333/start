CREATE TABLE IF NOT EXISTS textdisk_files (
  path TEXT PRIMARY KEY,
  is_folder INTEGER NOT NULL CHECK (is_folder IN (0, 1)),
  content TEXT,
  token TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
