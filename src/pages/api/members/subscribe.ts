import type { APIRoute } from 'astro';
import { rateLimit } from '../../../lib/server/auth';
import { memberFromRequest } from '../../../lib/server/members';
import { requestSubscription } from '../../../lib/server/newsletter';
import { boundedBody } from '../../../lib/server/request-body';

export const prerender = false;

/**
 * Alta desde el formulario de la web de un socio. La web del socio ya filtra
 * bots y limita por IP; aquí se limita por socio. El correo de confirmación
 * sale de akorda y la persona confirma en akorda.es.
 */
export const POST: APIRoute = async ({ request }) => {
  const member = memberFromRequest(request);
  if (!member) return Response.json({ ok: false, error: 'Clave no válida.' }, { status: 401 });
  if (!rateLimit(`member-sub:${member.slug}`, 300, 60 * 60_000)) {
    return Response.json({ ok: false, error: 'Demasiadas altas en poco tiempo.' }, { status: 429 });
  }
  const body = await boundedBody(request, 8192);
  if (!body) return Response.json({ ok: false, error: 'Petición demasiado grande.' }, { status: 413 });
  const data = (await body.json().catch(() => null)) as Record<string, unknown> | null;
  if (!data) return Response.json({ ok: false, error: 'JSON no válido.' }, { status: 400 });
  try {
    const source = `${member.slug}:${String(data.source ?? 'web')}`.slice(0, 120);
    const res = await requestSubscription(String(data.email ?? ''), data.name ? String(data.name) : null, source);
    return Response.json(res.ok ? { ok: true } : { ok: false, error: res.error }, { status: res.ok ? 200 : 400 });
  } catch (err) {
    console.error('[members:subscribe]', err);
    return Response.json({ ok: false, error: 'No se ha podido tramitar el alta.' }, { status: 500 });
  }
};
