import crypto from 'node:crypto';
import { categorySlugs } from '../categories';
import { getDb, now } from './db';
import type { PostInput } from './posts';

/**
 * Socios de akorda: cada uno publica en su web y desde allí pide a akorda que
 * suscriba a alguien o que envíe un texto. Se identifican con una clave propia
 * (Authorization: Bearer akm_…); aquí solo se guarda su SHA-256.
 */

export type Member = {
  id: number;
  slug: string;
  name: string;
  site_url: string;
  created_at: string;
  revoked_at: string | null;
};

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;

export const hashKey = (key: string) => crypto.createHash('sha256').update(key).digest('hex');

export function listMembers(): Member[] {
  return getDb().prepare('SELECT id, slug, name, site_url, created_at, revoked_at FROM members ORDER BY id').all() as Member[];
}

export function getMember(slug: string): Member | undefined {
  return getDb().prepare('SELECT id, slug, name, site_url, created_at, revoked_at FROM members WHERE slug = ?').get(slug) as
    | Member
    | undefined;
}

function siteOrigin(raw: string): string {
  const u = new URL(raw);
  if (!['https:', 'http:'].includes(u.protocol)) throw new Error('La web del socio tiene que ser http(s).');
  return u.origin;
}

/** Da de alta a un socio (o le cambia la clave). Devuelve la clave en claro: solo se ve una vez. */
export function issueKey(slug: string, name: string, siteUrl: string): string {
  if (!SLUG_RE.test(slug)) throw new Error('Identificador no válido (minúsculas, números y guiones).');
  const key = `akm_${slug}_${crypto.randomBytes(24).toString('base64url')}`;
  const origin = siteOrigin(siteUrl);
  getDb()
    .prepare(
      `INSERT INTO members (slug, name, site_url, key_hash, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET name = excluded.name, site_url = excluded.site_url,
         key_hash = excluded.key_hash, revoked_at = NULL`,
    )
    .run(slug, name.trim(), origin, hashKey(key), now());
  return key;
}

export function revokeMember(slug: string) {
  getDb().prepare('UPDATE members SET revoked_at = ? WHERE slug = ? AND revoked_at IS NULL').run(now(), slug);
}

/** Socio activo dueño de la clave que trae la petición, o undefined. */
export function memberFromRequest(request: Request): Member | undefined {
  const m = /^Bearer\s+(akm_[A-Za-z0-9_-]{20,120})$/.exec(request.headers.get('authorization') ?? '');
  if (!m) return undefined;
  const row = getDb()
    .prepare('SELECT id, slug, name, site_url, created_at, revoked_at FROM members WHERE key_hash = ?')
    .get(hashKey(m[1])) as Member | undefined;
  return row && !row.revoked_at ? row : undefined;
}

/** ¿Es esta URL de la web del socio? Un socio solo firma textos de su propia web. */
export function belongsTo(member: Member, url: string): boolean {
  try {
    return new URL(url).origin === member.site_url;
  } catch {
    return false;
  }
}

/**
 * Los textos llegan en Markdown escrito para la web del socio: los enlaces e
 * imágenes relativos (`/media/…`, `/blog/…`) apuntan a su web, no a akorda.
 */
export function absolutize(md: string, base: string): string {
  const abs = (path: string) => new URL(path, base).href;
  return md
    .replace(/(\]\()(\/(?!\/)[^)\s]*)/g, (_, open, path) => open + abs(path))
    .replace(/(^\[[^\]]+\]:\s*)(\/(?!\/)\S*)/gm, (_, open, path) => open + abs(path))
    .replace(/((?:src|href)=["'])(\/(?!\/)[^"']*)/g, (_, open, path) => open + abs(path));
}

export const REF_RE = /^[A-Za-z0-9_.:-]{1,80}$/;

type Parsed = { ok: true; ref: string; canonical: string; at: string; input: PostInput } | { ok: false; error: string };

/** Valida y normaliza un texto que llega de la web de un socio (lo comparten `issues` y `preview`). */
export function parseIssue(member: Member, b: Record<string, any>): Parsed {
  const ref = String(b.ref ?? '');
  const title = String(b.title ?? '').trim();
  const bodyMd = String(b.body_md ?? '');
  const canonical = String(b.url ?? '');
  if (!REF_RE.test(ref)) return { ok: false, error: 'Referencia no válida.' };
  if (!title || !bodyMd.trim()) return { ok: false, error: 'Al texto le falta título o cuerpo.' };
  if (!belongsTo(member, canonical)) return { ok: false, error: `La URL tiene que ser de ${member.site_url}.` };
  const d = b.published_at ? new Date(String(b.published_at)) : new Date();
  if (Number.isNaN(d.valueOf())) return { ok: false, error: 'Fecha de publicación no válida.' };
  const cover = String(b.cover_url ?? '').trim();
  return {
    ok: true,
    ref,
    canonical,
    at: d.toISOString(),
    input: {
      title: title.slice(0, 200),
      slug: String(b.slug ?? '').trim() || undefined,
      description: String(b.description ?? '').trim().slice(0, 400),
      body_md: absolutize(bodyMd, member.site_url),
      cover_url: cover ? new URL(cover, member.site_url).href : null,
      cover_alt: String(b.cover_alt ?? '').trim() || null,
      category: (categorySlugs as readonly string[]).includes(b.category) ? b.category : 'desarrollo',
      tags: Array.isArray(b.tags) ? b.tags.map(String).slice(0, 12) : [],
    },
  };
}
