import type { APIRoute } from 'astro';
import { absoluteUrl } from '../../../lib/server/config';
import { listMembers, memberFromRequest } from '../../../lib/server/members';
import { listSignedBy, postUrl } from '../../../lib/server/posts';

export const prerender = false;

/*
 * GET /api/members/feed — textos escritos en akorda que firma este socio, ya
 * publicados, para que su web los liste con un enlace a akorda.es. El texto
 * vive aquí: la web del socio no lo copia, solo lo enlaza.
 */
export const GET: APIRoute = ({ request, url }) => {
  const member = memberFromRequest(request);
  if (!member) return Response.json({ ok: false, error: 'Clave no válida.' }, { status: 401 });
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 100);
  const names = new Map(listMembers().map((m) => [m.slug, m.name]));
  const items = listSignedBy(member.slug, limit).map((p) => ({
    slug: p.slug,
    title: p.title,
    description: p.description,
    url: postUrl(p),
    published_at: p.published_at,
    updated_at: p.updated_at,
    reading_minutes: p.reading_minutes,
    category: p.category,
    issue_number: p.issue_number,
    cover_url: p.cover_url ? absoluteUrl(p.cover_url) : null,
    cover_alt: p.cover_alt,
    signed_by: p.author_name,
    // Con quién lo firma, sin contarse a sí mismo («con Óscar»).
    coauthors: p.signers.filter((s) => s !== member.slug).map((s) => names.get(s) ?? s),
  }));
  return Response.json({ ok: true, posts: items }, { headers: { 'Cache-Control': 'no-store' } });
};
