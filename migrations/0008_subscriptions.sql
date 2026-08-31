CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  expires_on TEXT NOT NULL,
  remind_before_days INTEGER NOT NULL DEFAULT 7 CHECK (remind_before_days >= 0 AND remind_before_days <= 3660),
  url TEXT,
  note TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  last_notified_expiry_on TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS subscriptions_active_expiry_idx ON subscriptions(is_active, expires_on);
