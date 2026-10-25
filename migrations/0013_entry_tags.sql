-- Administrator-only labels. Public navigation queries must not select this column.
ALTER TABLE entries ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(tags) AND json_type(tags) = 'array');
