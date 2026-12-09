CREATE TABLE vps_stock_watches (
  product_id TEXT PRIMARY KEY,
  product TEXT NOT NULL,
  active_since INTEGER,
  price_alert INTEGER NOT NULL DEFAULT 0 CHECK (price_alert IN (0, 1)),
  price_baselined INTEGER NOT NULL DEFAULT 0 CHECK (price_baselined IN (0, 1)),
  price_due_at INTEGER,
  price_error TEXT,
  stock_status TEXT NOT NULL,
  stock_seq INTEGER NOT NULL DEFAULT 0,
  stock_checked_at INTEGER
);

CREATE INDEX vps_stock_due_prices ON vps_stock_watches (price_due_at, product_id)
  WHERE active_since IS NOT NULL AND price_due_at IS NOT NULL;

CREATE TABLE vps_stock_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  cursor INTEGER,
  checked_at INTEGER,
  event_error TEXT,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0
);

INSERT INTO vps_stock_state (id) VALUES (1);

CREATE TABLE vps_stock_email_batches (
  id TEXT PRIMARY KEY,
  message TEXT NOT NULL,
  first_attempt_at INTEGER NOT NULL,
  next_attempt_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  sent_at INTEGER,
  provider_id TEXT,
  error TEXT
);

CREATE INDEX vps_stock_email_due ON vps_stock_email_batches (next_attempt_at) WHERE status = 'pending';

CREATE TABLE vps_stock_notifications (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('restock', 'price')),
  occurred_at INTEGER NOT NULL,
  details TEXT NOT NULL,
  batch_id TEXT REFERENCES vps_stock_email_batches (id)
);

CREATE INDEX vps_stock_notifications_watch ON vps_stock_notifications (product_id, occurred_at DESC);
CREATE INDEX vps_stock_notifications_pending ON vps_stock_notifications (occurred_at) WHERE batch_id IS NULL;
CREATE INDEX vps_stock_notifications_batch ON vps_stock_notifications (batch_id) WHERE batch_id IS NOT NULL;
