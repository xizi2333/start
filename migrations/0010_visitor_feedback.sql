CREATE TABLE IF NOT EXISTS visitor_feedback (
  id INTEGER PRIMARY KEY,
  message TEXT NOT NULL,
  site_title TEXT,
  site_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'ignored', 'read')),
  entry_id INTEGER REFERENCES entries(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER
);
CREATE INDEX IF NOT EXISTS visitor_feedback_status_time_idx ON visitor_feedback(status, created_at, id);
ALTER TABLE entries ADD COLUMN feedback_id INTEGER REFERENCES visitor_feedback(id);
CREATE UNIQUE INDEX entries_feedback_id_idx ON entries(feedback_id);

CREATE TABLE IF NOT EXISTS feedback_rate_limits (
  key_hash TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (key_hash, window_start)
);
CREATE INDEX IF NOT EXISTS feedback_rate_limits_window_idx ON feedback_rate_limits(window_start);
