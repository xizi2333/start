import { describe, expect, it } from "vitest";
import { assignFallbackIcons, emojiPool } from "../src/icons";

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
});
