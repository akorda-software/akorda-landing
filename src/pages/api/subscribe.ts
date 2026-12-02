import { boundedBody } from '../../lib/server/request-body';
import type { APIRoute } from 'astro';
import { clientIp, rateLimit } from '../../lib/server/auth';
import { requestSubscription } from '../../lib/server/newsletter';
import { isLang, localize, t } from '../../i18n';

export const prerender = false;

export const POST: APIRoute = async ({ request, redirect, clientAddress, url }) => {
  const qs = url.searchParams.get('lang');
  const lang = isLang(qs) ? qs : 'es';
  const tx = t(lang).subscribe;
  const wantsJson = (request.headers.get('accept') ?? '').includes('application/json');
  const reply = (ok: boolean, message: string, status = 200) =>
    wantsJson
      ? Response.json({ ok, message }, { status })
      : redirect(ok ? localize('/newsletter/revisa-tu-correo', lang) : `${localize('/newsletter', lang)}?error=${encodeURIComponent(message)}#suscribirse`, 303);

  const ip = clientIp(request, clientAddress);
  if (!rateLimit(`sub:${ip}`, 5, 60 * 60_000) || !rateLimit('sub:global', 200, 60 * 60_000)) {
    return reply(false, tx.tooMany, 429);
  }

  const body = await boundedBody(request, 16384);
  if (!body) return reply(false, tx.tooLarge, 413);
  const form = request.headers.get('content-type')?.includes('application/json')
    ? await body.json().catch(() => null)
    : Object.fromEntries((await body.formData().catch(() => new FormData())).entries());
  if (!form || typeof form !== 'object') return reply(false, tx.badForm, 400);
  // Bots: honeypot filled or form sent faster than a human can type.
  const renderedAt = Number(form.t ?? 0);
  if (String(form.web ?? '') !== '' || (renderedAt && Date.now() - renderedAt < 1500)) {
    return reply(true, 'ok');
  }

  try {
    const res = await requestSubscription(String(form.email ?? ''), form.name ? String(form.name) : null, String(form.source ?? 'web'), lang);
    if (!res.ok) return reply(false, res.error, 400);
    return reply(true, tx.sent);
  } catch (err) {
    console.error('[subscribe] error', err);
    return reply(false, tx.sendFailed, 500);
  }
};
