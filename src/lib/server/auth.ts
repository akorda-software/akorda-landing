import crypto from 'node:crypto';
import type { AstroCookies } from 'astro';
import { config } from './config';

/**
 * Single-admin auth: scrypt password hash in ADMIN_PASSWORD_HASH and an
 * HMAC-signed, httpOnly session cookie. No session table needed.
 */

export const SESSION_COOKIE = 'kk_admin';
const SESSION_DAYS = 30;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const N = 2 ** 15, r = 8, p = 1;
  const hash = crypto.scryptSync(password, salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, N, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || N !== '32768' || r !== '8' || p !== '1' || password.length > 1024 ||
      !/^[\w-]{22}$/.test(salt ?? '') || !/^[\w-]{86}$/.test(hash ?? '')) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = crypto.scryptSync(password, Buffer.from(salt, 'base64url'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024,
  });
  return crypto.timingSafeEqual(expected, actual);
}

function secret() {
  if (!config.admin.sessionSecret || config.admin.sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET no está configurado (mínimo 32 caracteres).');
  }
  return config.admin.sessionSecret;
}

const sign = (payload: string) => crypto.createHmac('sha256', secret()).update(payload).digest('base64url');

export function createSession(cookies: AstroCookies) {
  const exp = Date.now() + SESSION_DAYS * 86400_000;
  const payload = Buffer.from(JSON.stringify({ sub: 'admin', exp })).toString('base64url');
  cookies.set(SESSION_COOKIE, `${payload}.${sign(payload)}`, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: SESSION_DAYS * 86400,
  });
}

export function destroySession(cookies: AstroCookies) {
  cookies.delete(SESSION_COOKIE, { path: '/' });
}

export function isAuthenticated(cookies: AstroCookies): boolean {
  const raw = cookies.get(SESSION_COOKIE)?.value;
  if (!raw || raw.length > 512 || config.admin.sessionSecret.length < 32) return false;
  const [payload, sig] = raw.split('.');
  if (!payload || !/^[\w-]{43}$/.test(sig ?? '') || raw.split('.').length !== 2) return false;
  const expected = sign(payload);
  if (expected.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return false;
  try {
    const { sub, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return sub === 'admin' && typeof exp === 'number' && exp > Date.now();
  } catch {
    return false;
  }
}

/* ---------- tiny in-memory rate limiter (single process) ---------- */
const buckets = new Map<string, { count: number; reset: number }>();

export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const t = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < t) {
    buckets.set(key, { count: 1, reset: t + windowMs });
    if (buckets.size > 5000) for (const [k, v] of buckets) if (v.reset < t) buckets.delete(k);
    return true;
  }
  b.count++;
  return b.count <= max;
}

/**
 * Visitor IP for rate limiting. In production the socket peer is always the
 * proxy (Cloudflare → Caddy → Traefik), so every visitor would share one bucket;
 * Cloudflare puts the real address in CF-Connecting-IP. That header can be forged
 * by anyone who reaches the origin directly, which only lets them dodge the
 * per-IP limits: the global limits still apply.
 */
export function clientIp(request: Request, fallback?: string): string {
  const cf = request.headers.get('cf-connecting-ip')?.trim();
  if (cf && cf.length <= 45 && /^[0-9a-fA-F:.]+$/.test(cf)) return cf;
  return fallback || 'unknown';
}
