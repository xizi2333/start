ALTER TABLE reminder_settings ADD COLUMN recipient_preferences TEXT NOT NULL DEFAULT '{}';

ALTER TABLE vps_stock_notifications ADD COLUMN skipped INTEGER NOT NULL DEFAULT 0 CHECK (skipped IN (0, 1));
