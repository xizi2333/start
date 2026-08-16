export interface AuthConfig {
  DB: D1Database;
  ADMIN_PASSWORD: string;
  SESSION_TOKEN_PEPPER: string;
}

type SessionRow = { expires_at: number };

const SESSION_COOKIE = "nav_admin_session";
const SESSION_DURATION_SECONDS = 7 * 24 * 60 * 60;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LIMIT = 5;
const encoder = new TextEncoder();

function base64Url(buffer: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function cookies(request: Request): Record<string, string> {
  return Object.fromEntries((request.headers.get("cookie") ?? "").split(";").flatMap((part) => {
    const index = part.indexOf("=");
    return index > 0 ? [[part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1))]] : [];
  }));
}

export function constantTimeEqual(first: string, second: string): boolean {
  const a = encoder.encode(first); const b = encoder.encode(second);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  return difference === 0;
}

export function isSessionActive(expiresAt: number, now = Date.now()): boolean {
  return expiresAt > now;
}

async function secretHash(value: string, pepper: string): Promise<string> {
  const data = encoder.encode(`${pepper}:${value}`).buffer as ArrayBuffer;
  return base64Url(await crypto.subtle.digest("SHA-256", data));
}

function newToken(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)).buffer as ArrayBuffer);
}

function sessionCookie(token: string, maxAge = SESSION_DURATION_SECONDS, secure = true): string {
  const secureAttribute = secure ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly${secureAttribute}; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

export async function validAdminPassword(password: string, config: AuthConfig): Promise<boolean> {
  return constantTimeEqual(password, config.ADMIN_PASSWORD);
}

export async function loginRateLimited(request: Request, config: AuthConfig): Promise<boolean> {
  const key = await secretHash(request.headers.get("cf-connecting-ip") ?? "unknown", config.SESSION_TOKEN_PEPPER);
  const since = Date.now() - LOGIN_WINDOW_MS;
  await config.DB.prepare("DELETE FROM login_attempts WHERE attempted_at < ?").bind(since).run();
  const row = await config.DB.prepare("SELECT COUNT(*) AS count FROM login_attempts WHERE key_hash = ? AND attempted_at >= ?").bind(key, since).first<{ count: number }>();
  return Number(row?.count ?? 0) >= LOGIN_LIMIT;
}

export async function recordFailedLogin(request: Request, config: AuthConfig): Promise<void> {
  const key = await secretHash(request.headers.get("cf-connecting-ip") ?? "unknown", config.SESSION_TOKEN_PEPPER);
  await config.DB.prepare("INSERT INTO login_attempts (key_hash, attempted_at) VALUES (?, ?)").bind(key, Date.now()).run();
}

export async function clearLoginAttempts(request: Request, config: AuthConfig): Promise<void> {
  const key = await secretHash(request.headers.get("cf-connecting-ip") ?? "unknown", config.SESSION_TOKEN_PEPPER);
  await config.DB.prepare("DELETE FROM login_attempts WHERE key_hash = ?").bind(key).run();
}

export async function createSession(config: AuthConfig, secure = true): Promise<{ token: string; cookie: string }> {
  const token = newToken(); const now = Date.now(); const expiresAt = now + SESSION_DURATION_SECONDS * 1000;
  await config.DB.prepare("INSERT INTO admin_sessions (id, token_hash, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), await secretHash(token, config.SESSION_TOKEN_PEPPER), now, expiresAt, now).run();
  return { token, cookie: sessionCookie(token, SESSION_DURATION_SECONDS, secure) };
}

export async function hasActiveSession(request: Request, config: AuthConfig): Promise<boolean> {
  const token = cookies(request)[SESSION_COOKIE];
  if (!token) return false;
  const row = await config.DB.prepare("SELECT expires_at FROM admin_sessions WHERE token_hash = ?")
    .bind(await secretHash(token, config.SESSION_TOKEN_PEPPER)).first<SessionRow>();
  return Boolean(row && isSessionActive(Number(row.expires_at)));
}

export async function revokeSession(request: Request, config: AuthConfig): Promise<string> {
  const token = cookies(request)[SESSION_COOKIE];
  if (token) await config.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(await secretHash(token, config.SESSION_TOKEN_PEPPER)).run();
  return sessionCookie("", 0, new URL(request.url).protocol === "https:");
}
