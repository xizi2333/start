export function isImageIcon(value: string): boolean {
  return /^https?:\/\//i.test(value) || /^\/icons\/[a-f0-9]{32}$/.test(value);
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
