import { boundedBody } from '../../lib/server/request-body';
import type { APIRoute } from 'astro';
import { getByToken, unsubscribe } from '../../lib/server/subscribers';

export const prerender = false;

/** RFC 8058 one-click unsubscribe (Gmail / Apple Mail "Unsubscribe" button). */
export const POST: APIRoute = async ({ url, request }) => {
  const payload = await boundedBody(request, 8192);
  if (!payload) return new Response('too large', { status: 413 });
  const form = await payload.formData().catch(() => null);
  if (form?.get('List-Unsubscribe') !== 'One-Click') return new Response('Petición no válida', { status: 400 });
  const sub = getByToken(url.searchParams.get('t') ?? '');
  if (sub) unsubscribe(sub, 'one-click');
  return new Response('Baja confirmada', { status: 200 });
};

export const GET: APIRoute = ({ url, redirect }) => redirect(`/newsletter/baja?t=${encodeURIComponent(url.searchParams.get('t') ?? '')}`, 302);
