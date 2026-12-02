import type { APIRoute } from 'astro';
import { renderIssueEmail } from '../../../lib/server/email/templates';
import { renderMarkdown } from '../../../lib/server/markdown';
import { memberFromRequest, parseIssue } from '../../../lib/server/members';
import { getByMemberRef, type Post } from '../../../lib/server/posts';
import { absoluteUrl } from '../../../lib/server/config';
import { boundedBody } from '../../../lib/server/request-body';

export const prerender = false;

/**
 * Vista previa del correo tal y como lo enviaría akorda, sin guardar nada.
 * Recibe el mismo JSON que POST /api/members/issues y devuelve el HTML.
 */
export const POST: APIRoute = async ({ request }) => {
  const member = memberFromRequest(request);
  if (!member) return Response.json({ ok: false, error: 'Clave no válida.' }, { status: 401 });
  const payload = await boundedBody(request, 2 * 1024 * 1024);
  if (!payload) return Response.json({ ok: false, error: 'El texto pesa demasiado.' }, { status: 413 });
  const b = (await payload.json().catch(() => null)) as Record<string, any> | null;
  if (!b) return Response.json({ ok: false, error: 'JSON no válido.' }, { status: 400 });
  const parsed = parseIssue(member, b);
  if (!parsed.ok) return Response.json({ ok: false, error: parsed.error }, { status: 400 });

  const { input, canonical, at, ref } = parsed;
  const rendered = await renderMarkdown(input.body_md);
  const saved = getByMemberRef(member.slug, ref);
  const post = {
    ...input,
    slug: saved?.slug ?? 'vista-previa',
    description: input.description ?? '',
    cover_url: input.cover_url ?? null,
    cover_alt: input.cover_alt ?? null,
    category: input.category ?? 'desarrollo',
    reading_minutes: rendered.readingMinutes,
    published_at: at,
    issue_number: saved?.issue_number ?? null,
    author_name: member.name,
    signers: [],
    canonical_url: canonical,
  } as unknown as Post;
  const mail = await renderIssueEmail(post, {
    subject: String(b.subject || input.title),
    preheader: String(b.preheader ?? input.description ?? ''),
    unsubscribeUrl: absoluteUrl('/newsletter/baja?t=vista-previa'),
  });
  return new Response(mail.html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
};
