export function isImageIcon(value: string): boolean {
  return /^https?:\/\//i.test(value) || /^\/icons\/[a-f0-9]{32}$/.test(value);
}

export function providerIconSite(icon:string):string|null {
  try {
    const url=new URL(icon),match=url.pathname.match(/^\/favicon\/([^/]+)$/);
    if (url.origin!=="https://www.faviconextractor.com" || !match) return null;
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
    return `https://www.faviconextractor.com/favicon/${encodeURIComponent(parsed.hostname)}?larger=true`;
  } catch {
    return "";
  }
}
