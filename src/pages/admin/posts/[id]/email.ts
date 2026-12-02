import type { APIRoute } from 'astro';
import { getPost } from '../../../../lib/server/posts';
import { renderIssueEmail } from '../../../../lib/server/email/templates';
import { absoluteUrl } from '../../../../lib/server/config';

export const prerender = false;

/** Exact HTML of the newsletter email, for previewing in the browser. */
export const GET: APIRoute = async ({ params, url }) => {
  const post = getPost(Number(params.id));
  if (!post) return new Response('No encontrado', { status: 404 });
  const mail = await renderIssueEmail(post, {
    subject: url.searchParams.get('subject') || post.title,
    preheader: url.searchParams.get('preheader') ?? post.description,
    unsubscribeUrl: absoluteUrl('/newsletter/baja?t=vista-previa'),
  });
  const size = Buffer.byteLength(mail.html);
  const warning = size >= 100 * 1024 ? '<p>Este correo supera los 100 KiB de HTML. Gmail puede recortar el pie de baja.</p>' : '';
  return new Response(mail.html.replace(/(<body[^>]*>)/, '$1' + warning), { headers: { "Content-Security-Policy": "sandbox; default-src 'none'; img-src https: data:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com", 'Content-Type': 'text/html; charset=utf-8' } });
};
