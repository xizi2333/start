-- Managed icons remain separate from ordinary private/shared uploads.
ALTER TABLE image_library ADD COLUMN source_host TEXT;
CREATE UNIQUE INDEX idx_managed_icon_hash ON image_library(sha256)
  WHERE source_host IS NOT NULL AND state IN ('uploading', 'ready');
CREATE TABLE site_icon_cache (
  hostname TEXT PRIMARY KEY,
  image_id TEXT NOT NULL REFERENCES image_library(id) ON DELETE CASCADE,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_site_icon_image ON site_icon_cache(image_id);
