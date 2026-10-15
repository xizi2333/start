export function isImageIcon(value: string): boolean {
  return /^https?:\/\//i.test(value) || /^\/icons\/[a-f0-9]{32}$/.test(value);
}
