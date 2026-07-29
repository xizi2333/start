ALTER TABLE entries ADD COLUMN reminder_mode TEXT NOT NULL DEFAULT 'elapsed' CHECK (reminder_mode IN ('calendar', 'elapsed'));
