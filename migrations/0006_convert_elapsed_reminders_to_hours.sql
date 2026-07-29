UPDATE entries
SET reminder_interval_days = reminder_interval_days * 24
WHERE reminder_mode = 'elapsed'
  AND reminder_interval_days IS NOT NULL;
