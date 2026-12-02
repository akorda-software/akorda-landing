import type { APIRoute } from 'astro';
import { cancelCampaign, getCampaignForPost, rescheduleCampaign, scheduleCampaign } from '../../../lib/server/campaigns';
import { tx } from '../../../lib/server/db';
import { memberFromRequest, parseIssue, REF_RE, type Member } from '../../../lib/server/members';
import * as posts from '../../../lib/server/posts';
import { boundedBody } from '../../../lib/server/request-body';
import { stats } from '../../../lib/server/subscribers';

export const prerender = false;

/*
 * Textos de los socios. Cada socio publica en su web y manda aquí el texto:
 *
 *   POST   /api/members/issues        crea o actualiza; `send: true` lo envía por la newsletter,
 *                                      `send: false` cancela un envío programado y sin `send` no lo toca
 *   GET    /api/members/issues?ref=…  estado del texto y de su envío
 *   DELETE /api/members/issues?ref=…  lo retira del blog de akorda (y cancela un envío programado)
 *
 * `ref` es el identificador del texto en la web del socio (su id). Reenviar el
 * mismo `ref` nunca duplica el texto ni el envío: cada texto sale como mucho
 * una vez a cada suscriptor, igual que los propios.
 */

const json = (data: unknown, status = 200) => Response.json(data, { status });

function authed(request: Request): Member | Response {
  return memberFromRequest(request) ?? json({ ok: false, error: 'Clave no válida.' }, 401);
}


function status(post: posts.Post | undefined) {
  if (!post) return { ok: true, post: null, campaign: null, subscribers: stats().active };
  const c = getCampaignForPost(post.id);
  return {
    ok: true,
    post: { id: post.id, slug: post.slug, status: post.status, published_at: post.published_at, issue_number: post.issue_number, url: posts.postUrl(post) },
    campaign: c
      ? { status: c.status, scheduled_at: c.scheduled_at, started_at: c.started_at, total: c.total, sent: c.sent_count, failed: c.failed_count,
          subject: c.subject, preheader: c.preheader, last_error: c.last_error }
      : null,
    subscribers: stats().active,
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

  const parsed = parseIssue(member, b);
  if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
  const { ref, canonical, at, input } = parsed;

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

      const subject = String(b.subject || input.title).slice(0, 200);
      const preheader = String(b.preheader ?? input.description ?? '').slice(0, 200);
      if (b.send === true) {
        if (existing && existing.status !== 'scheduled') return { warning: 'Este texto ya se envió; no se repite.' };
        if (existing) rescheduleCampaign(post.id, at, subject, preheader);
        else scheduleCampaign(post.id, { subject, preheader, at });
      } else if (b.send === false) {
        if (existing?.status === 'scheduled') cancelCampaign(existing.id);
      } else if (existing?.status === 'scheduled') {
        // Sin `send`: es una edición. El envío programado sigue, alineado con la fecha.
        rescheduleCampaign(post.id, at, subject, preheader);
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
  if (!post) return json(status(undefined));
  return tx(() => {
    const c = getCampaignForPost(post.id);
    if (c?.status === 'sending') return json({ ok: false, error: 'Se está enviando ahora mismo.' }, 409);
    if (c?.status === 'scheduled') cancelCampaign(c.id);
    posts.setPublished(post.id, null);
    return json(status(posts.getPost(post.id)));
  });
};
