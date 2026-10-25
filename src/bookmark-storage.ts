import { backup, planMerge, TRANSFER_LIMIT, validateBackup } from "./bookmarks";
import type { NavigationPayload } from "./shared";

export async function navigationRevision(data: NavigationPayload) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(data)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Check the preview snapshot again inside the same transaction as all writes.
// A failing JSON expression aborts the batch before any deletion or insertion.
function jsonChunks(rows: unknown[]): string[] {
  const result: string[] = [];
  let chunk: string[] = [], size = 2;
  const encoder = new TextEncoder();
  for (const row of rows) {
    const json = JSON.stringify(row), bytes = encoder.encode(json).length + 1;
    if (size + bytes > 900_000 && chunk.length) { result.push(`[${chunk.join(",")}]`); chunk = []; size = 2; }
    chunk.push(json); size += bytes;
  }
  if (chunk.length) result.push(`[${chunk.join(",")}]`);
  return result;
}

export function transferGuard(db: D1Database, current: NavigationPayload): D1PreparedStatement[] {
  const tables = [
    { table: "categories", rows: current.categories, columns: { id: "id", name: "name", sort_order: "sortOrder", visibility: "visibility" } },
    { table: "subcategories", rows: current.subcategories, columns: { id: "id", category_id: "categoryId", name: "name", sort_order: "sortOrder" } },
    { table: "entries", rows: current.entries.map((entry) => ({ ...entry, tagsJson: JSON.stringify(entry.tags ?? []) })), columns: { id: "id", category_id: "categoryId", subcategory: "subcategory", title: "title", url: "url", icon: "icon", note: "note", private_note: "privateNote", tags: "tagsJson", visibility: "visibility", sort_order: "sortOrder", reminder_interval_days: "reminderIntervalDays", reminder_mode: "reminderMode", next_reminder_at: "nextReminderAt", last_checked_at: "lastCheckedAt" } },
  ];
  return tables.flatMap(({ table, rows, columns }) => {
    const count = db.prepare(`SELECT CASE WHEN (SELECT COUNT(*) FROM ${table}) = ? THEN 1 ELSE json('navigation changed') END`).bind(rows.length);
    const matches = Object.entries(columns).map(([column, key]) => `t.${column} IS json_extract(j.value,'$.${key}') COLLATE BINARY`).join(" AND ");
    return [count, ...jsonChunks(rows).map((chunk) => db.prepare(`SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (SELECT 1 FROM ${table} t WHERE ${matches})) THEN 1 ELSE json('navigation changed') END`).bind(chunk))];
  });
}

export function transferStatements(db: D1Database, data: NavigationPayload, replace: boolean): D1PreparedStatement[] {
  const now = Date.now();
  const statements = replace ? ["DELETE FROM entries", "DELETE FROM subcategories", "DELETE FROM categories"].map((sql) => db.prepare(sql)) : [];
  const insert = (table: string, columns: string[], keys: string[], rows: unknown[]) => {
    if (!rows.length) return;
    for (const chunk of jsonChunks(rows)) statements.push(db.prepare(`INSERT INTO ${table} (${columns.join(",")},created_at,updated_at) SELECT ${keys.map((key) => `json_extract(value,'$.${key}')`).join(",")},?,? FROM json_each(?)`).bind(now, now, chunk));
  };
  insert("categories", ["id", "name", "sort_order", "visibility"], ["id", "name", "sortOrder", "visibility"], data.categories);
  insert("subcategories", ["id", "category_id", "name", "sort_order"], ["id", "categoryId", "name", "sortOrder"], data.subcategories);
  insert("entries", ["id", "category_id", "subcategory", "title", "url", "icon", "note", "private_note", "visibility", "sort_order", "reminder_interval_days", "reminder_mode", "next_reminder_at", "last_checked_at", "tags"],
    ["id", "categoryId", "subcategory", "title", "url", "icon", "note", "privateNote", "visibility", "sortOrder", "reminderIntervalDays", "reminderMode", "nextReminderAt", "lastCheckedAt", "tagsJson"], data.entries.map((entry) => ({ ...entry, tagsJson: JSON.stringify(entry.tags ?? []) })));
  return statements;
}

export async function receiveTransfer(request: Request, db: D1Database, current: NavigationPayload): Promise<Response> {
  const respond = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
  let payload;
  try {
    // Bound the streamed body as well as the declared Content-Length.
    const reader = request.body?.getReader();
    if (!reader) throw new Error("请选择文件。");
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > TRANSFER_LIMIT) { await reader.cancel(); throw new Error("文件不能超过 5 MB。"); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    payload = JSON.parse(new TextDecoder().decode(bytes));
    const incoming = validateBackup(payload.backup);
    if (!["merge", "replace"].includes(payload.mode) || typeof payload.keepDuplicates !== "boolean") throw new Error("导入选项无效。");
    if (payload.revision !== await navigationRevision(current)) return respond({ error: "导航数据已变化，请重新预览后再确认。" }, 409);
    if (payload.mode === "replace" && payload.confirm !== "覆盖恢复") throw new Error("请先确认覆盖恢复。");
    const data = payload.mode === "replace" ? incoming : planMerge(current, incoming, payload.keepDuplicates).added;
    // Validate the merged total before writing, including aggregate size limits.
    if (payload.mode === "merge") validateBackup(backup({ categories: [...current.categories, ...data.categories], subcategories: [...current.subcategories, ...data.subcategories], entries: [...current.entries, ...data.entries] }));
    const statements = transferStatements(db, data, payload.mode === "replace");
    if (statements.length) {
      const transaction = [...transferGuard(db, current), ...statements];
      if (transaction.length > 45) throw new Error("当前导航数据过大，超过单次安全恢复范围，请缩小合并文件或使用数据库备份工具。");
      await db.batch(transaction);
    }
    return respond({ imported: data.entries.length });
  } catch (caught) {
    return respond({ error: caught instanceof SyntaxError ? "JSON 文件无法解析。" : caught instanceof Error && !/SQL|D1_|constraint/i.test(caught.message) ? caught.message : "写入失败，未完成的写入已回滚，请重新预览后重试。" }, 400);
  }
}
