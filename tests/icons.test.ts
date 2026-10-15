import { describe, expect, it } from "vitest";
import { assignFallbackIcons, emojiPool } from "../src/icons";
import { isImageIcon } from "../src/icon-url";

describe("Emoji fallbacks", () => {
  it("has a broad unique pool and avoids existing explicit icons", () => {
    expect(emojiPool.length).toBeGreaterThan(400);
    const entries = [{ id: 1, icon: emojiPool[2] }, ...Array.from({ length: 200 }, (_, i) => ({ id: i + 2, icon: i % 2 ? "https://example.com/icon.png" : "" }))];
    const icons = assignFallbackIcons(entries);
    expect(new Set(icons.values()).size).toBe(200);
    expect([...icons.values()]).not.toContain(emojiPool[2]);
    expect(assignFallbackIcons([...entries].reverse())).toEqual(icons);
  });
  it("still assigns glyphs after the finite pool is exhausted", () => {
    const entries = Array.from({ length: emojiPool.length + 2 }, (_, id) => ({ id, icon: "" }));
    expect(assignFallbackIcons(entries).size).toBe(entries.length);
  });
  it("recognizes managed icon URLs for image rendering and failure glyphs", () => {
    const managed="/icons/0123456789abcdef0123456789abcdef";
    for(const icon of [managed,"https://example.com/icon.png","http://example.com/icon.ico"])expect(isImageIcon(icon)).toBe(true);
    for(const icon of ["🌐","/icons/invalid","//evil.example/icon","javascript:alert(1)"])expect(isImageIcon(icon)).toBe(false);
    expect(assignFallbackIcons([{id:1,icon:managed},{id:2,icon:"🌐"}]).has(1)).toBe(true);
    expect(assignFallbackIcons([{id:1,icon:managed},{id:2,icon:"🌐"}]).has(2)).toBe(false);
  });
});
