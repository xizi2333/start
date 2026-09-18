import type { Entry } from "./shared";

export function normalizeNavigationUrl(value: string): { page: string; site: string } | null {
  try {
    const url = new URL(value.trim());
    if (!["http:", "https:"].includes(url.protocol)) return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    const site = host + (url.port ? `:${url.port}` : "");
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_/i.test(key) || /^(gclid|dclid|fbclid|msclkid|mc_cid|mc_eid)$/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    const path = url.pathname.replace(/%[0-9a-f]{2}/gi, (encoded) => {
      const character = String.fromCharCode(parseInt(encoded.slice(1), 16));
      return /^[a-z\d._~-]$/i.test(character) ? character : encoded.toUpperCase();
    }).replace(/\/+$/, "") || "/";
    // Preserve hash-router paths; ordinary document anchors do not identify a new page.
    const hash = /^#(?:\/|!)/.test(url.hash) ? url.hash : "";
    const query = url.searchParams.toString();
    return { site, page: `${site}${path}${query ? `?${query}` : ""}${hash}` };
  } catch { return null; }
}

export function matchingEntries(value: string, entries: Entry[], editingId?: number) {
  const candidate = normalizeNavigationUrl(value);
  if (!candidate) return [];
  return entries.flatMap((entry) => {
    if (entry.id === editingId) return [];
    const existing = normalizeNavigationUrl(entry.url);
    if (!existing || existing.site !== candidate.site) return [];
    return [{ entry, kind: existing.page === candidate.page ? "page" as const : "site" as const }];
  }).sort((a, b) => Number(b.kind === "page") - Number(a.kind === "page"));
}
