export const ICON_PROVIDER_ORIGIN = "https://favicon.vemetric.com";

export function isImageIcon(value: string): boolean {
  return /^https?:\/\//i.test(value) || /^\/icons\/[a-f0-9]{32}$/.test(value);
}

export function providerIconSite(icon:string):string|null {
  try {
    const url=new URL(icon);
    const match=[ICON_PROVIDER_ORIGIN,"https://a.favicon.im"].includes(url.origin) ? url.pathname.match(/^\/([^/]+)$/)
      : url.origin==="https://www.faviconextractor.com" ? url.pathname.match(/^\/favicon\/([^/]+)$/) : null;
    if (!match || url.username || url.password) return null;
    const host=decodeURIComponent(match[1]);
    if (new URL(`https://${host}`).hostname!==host) return null;
    return `https://${host}/`;
  } catch { return null; }
}

export function iconFromLink(url: string): string {
  try {
    const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    return `${ICON_PROVIDER_ORIGIN}/${encodeURIComponent(parsed.hostname)}?size=128&format=png`;
  } catch {
    return "";
  }
}
