export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 24;
export const matchesEntryTag = (tags: string[] | undefined, selected: string) => !selected
  || !!tags?.some((tag) => tag.toLocaleLowerCase() === selected.toLocaleLowerCase());

export function normalizeTags(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const tags: string[] = [], seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") return null;
    const tag = item.trim().replace(/\s+/g, " ");
    if (!tag) continue;
    if (tag.length > MAX_TAG_LENGTH || /[,，;；\u0000-\u001f\u007f]/.test(tag)) return null;
    const key = tag.toLocaleLowerCase();
    if (!seen.has(key)) { seen.add(key); tags.push(tag); }
  }
  return tags.length <= MAX_TAGS ? tags : null;
}

export function parseTagInput(value: string): string[] | null {
  return normalizeTags(value.split(/[,，;；\n]+/));
}

export function storedTags(value: unknown): string[] {
  try { return typeof value === "string" ? normalizeTags(JSON.parse(value)) ?? [] : []; }
  catch { return []; }
}
