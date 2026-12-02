import type { APIRoute } from 'astro';
import { categorySlugs } from '../../../lib/categories';
import { cancelCampaign, getCampaignForPost, rescheduleCampaign, scheduleCampaign } from '../../../lib/server/campaigns';
import { tx } from '../../../lib/server/db';
import { absolutize, belongsTo, memberFromRequest, type Member } from '../../../lib/server/members';
import * as posts from '../../../lib/server/posts';
import { boundedBody } from '../../../lib/server/request-body';

export const prerender = false;

/*
 * Textos de los socios. Cada socio publica en su web y manda aquí el texto:
 *
 *   POST   /api/members/issues        crea o actualiza; `send: true` lo envía por la newsletter
 *   GET    /api/members/issues?ref=…  estado del texto y de su envío
 *   DELETE /api/members/issues?ref=…  lo retira del blog de akorda (y cancela un envío programado)
 *
 * `ref` es el identificador del texto en la web del socio (su id). Reenviar el
 * mismo `ref` nunca duplica el texto ni el envío: cada texto sale como mucho
 * una vez a cada suscriptor, igual que los propios.
 */

const json = (data: unknown, status = 200) => Response.json(data, { status });
const REF_RE = /^[A-Za-z0-9_.:-]{1,80}$/;

function authed(request: Request): Member | Response {
  return memberFromRequest(request) ?? json({ ok: false, error: 'Clave no válida.' }, 401);
}

function parseDate(raw: unknown): string | null {
  if (!raw) return new Date().toISOString();
  const d = new Date(String(raw));
  return Number.isNaN(d.valueOf()) ? null : d.toISOString();
}

function status(post: posts.Post | undefined) {
  if (!post) return { ok: true, post: null, campaign: null };
  const c = getCampaignForPost(post.id);
  return {
    ok: true,
    post: { id: post.id, slug: post.slug, status: post.status, published_at: post.published_at, issue_number: post.issue_number, url: posts.postUrl(post) },
    campaign: c ? { status: c.status, scheduled_at: c.scheduled_at, total: c.total, sent: c.sent_count, failed: c.failed_count } : null,
  };
}

export const GET: APIRoute = ({ request, url }) => {
  const member = authed(request);
  if (member instanceof Response) return member;
  const ref = url.searchParams.get('ref') ?? '';
  if (!REF_RE.test(ref)) return json({ ok: false, error: 'Referencia no válida.' }, 400);
  return json(status(posts.getByMemberRef(member.slug, ref)));
};

export const POST: APIRoute = async ({ request }) => {
  const member = authed(request);
  if (member instanceof Response) return member;
  const payload = await boundedBody(request, 2 * 1024 * 1024);
  if (!payload) return json({ ok: false, error: 'El texto pesa demasiado.' }, 413);
  const b = (await payload.json().catch(() => null)) as Record<string, any> | null;
  if (!b) return json({ ok: false, error: 'JSON no válido.' }, 400);

  const ref = String(b.ref ?? '');
  const title = String(b.title ?? '').trim();
  const bodyMd = String(b.body_md ?? '');
  const canonical = String(b.url ?? '');
  if (!REF_RE.test(ref)) return json({ ok: false, error: 'Referencia no válida.' }, 400);
  if (!title || !bodyMd.trim()) return json({ ok: false, error: 'Al texto le falta título o cuerpo.' }, 400);
  if (!belongsTo(member, canonical)) return json({ ok: false, error: `La URL tiene que ser de ${member.site_url}.` }, 400);
  const at = parseDate(b.published_at);
  if (!at) return json({ ok: false, error: 'Fecha de publicación no válida.' }, 400);

  const cover = String(b.cover_url ?? '').trim();
  const input: posts.PostInput = {
    title: title.slice(0, 200),
    slug: String(b.slug ?? '').trim() || undefined,
    description: String(b.description ?? '').trim().slice(0, 400),
    body_md: absolutize(bodyMd, member.site_url),
    cover_url: cover ? new URL(cover, member.site_url).href : null,
    cover_alt: String(b.cover_alt ?? '').trim() || null,
    category: categorySlugs.includes(b.category) ? b.category : 'desarrollo',
    tags: Array.isArray(b.tags) ? b.tags.map(String).slice(0, 12) : [],
  };

  // Un envío en marcha congela el texto: lo que ya ha salido no se cambia a medias.
  const before = posts.getByMemberRef(member.slug, ref);
  if (before && getCampaignForPost(before.id)?.status === 'sending') {
    return json({ ok: false, error: 'Se está enviando ahora mismo; prueba en unos minutos.' }, 409);
  }

  try {
    const post = await posts.upsertMemberPost(member, ref, canonical, input);
    const out = tx(() => {
      const existing = getCampaignForPost(post.id);
      if (existing?.status === 'sending') return { warning: 'Se está enviando ahora mismo.' };
      const firstPublish = !post.published_at || post.published_at > at;
      posts.setPublished(post.id, firstPublish || existing?.status === 'scheduled' ? at : post.published_at);

      const subject = String(b.subject || title).slice(0, 200);
      const preheader = String(b.preheader ?? input.description ?? '').slice(0, 200);
      if (b.send === true) {
        if (existing && existing.status !== 'scheduled') return { warning: 'Este texto ya se envió; no se repite.' };
        if (existing) rescheduleCampaign(post.id, at, subject, preheader);
        else scheduleCampaign(post.id, { subject, preheader, at });
      } else if (existing?.status === 'scheduled') {
        cancelCampaign(existing.id);
      }
      return {};
    });
    return json({ ...status(posts.getPost(post.id)), ...out });
  } catch (err) {
    console.error('[members:issues]', err);
    return json({ ok: false, error: (err as Error).message || 'Error inesperado.' }, 500);
  }
};

export const DELETE: APIRoute = ({ request, url }) => {
  const member = authed(request);
  if (member instanceof Response) return member;
  const ref = url.searchParams.get('ref') ?? '';
  if (!REF_RE.test(ref)) return json({ ok: false, error: 'Referencia no válida.' }, 400);
  const post = posts.getByMemberRef(member.slug, ref);
  if (!post) return json({ ok: true, post: null, campaign: null });
  return tx(() => {
    const c = getCampaignForPost(post.id);
    if (c?.status === 'sending') return json({ ok: false, error: 'Se está enviando ahora mismo.' }, 409);
    if (c?.status === 'scheduled') cancelCampaign(c.id);
    posts.setPublished(post.id, null);
    return json(status(posts.getPost(post.id)));
  });
};
