CREATE TABLE IF NOT EXISTS subcategories (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (category_id, name)
);

CREATE INDEX IF NOT EXISTS subcategories_category_order_idx ON subcategories(category_id, sort_order);

INSERT OR IGNORE INTO subcategories (category_id, name, sort_order, created_at, updated_at)
SELECT category_id, TRIM(subcategory), MIN(sort_order), 0, 0
FROM entries
WHERE subcategory IS NOT NULL AND TRIM(subcategory) <> ''
GROUP BY category_id, TRIM(subcategory);
