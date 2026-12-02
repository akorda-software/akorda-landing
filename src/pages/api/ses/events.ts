import { boundedBody } from '../../../lib/server/request-body';
import type { APIRoute } from 'astro';
import { handleSns } from '../../../lib/server/sns';

export const prerender = false;

/** SNS endpoint for SES bounce and complaint events. */
export const POST: APIRoute = async ({ request }) => {
  let body: any;
  try {
    const payload = await boundedBody(request, 512 * 1024);
    if (!payload) return new Response('too large', { status: 413 });
    body = await payload.json();
  } catch {
    return new Response('bad request', { status: 400 });
  }
  try {
    const res = await handleSns(body);
    return new Response(res.body, { status: res.status });
  } catch (err) {
    console.error('[ses-events] error', err);
    return new Response('error', { status: 500 });
  }
};
