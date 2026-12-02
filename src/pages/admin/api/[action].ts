import { boundedBody } from '../../../lib/server/request-body';
import type { APIRoute } from 'astro';
import { config } from '../../../lib/server/config';
import { renderMarkdown } from '../../../lib/server/markdown';
import { saveUpload } from '../../../lib/server/media';
import * as posts from '../../../lib/server/posts';
import {
  cancelCampaign,
  getCampaign,
  getCampaignForPost,
  rescheduleCampaign,
  retryCampaign,
  scheduleCampaign,
} from '../../../lib/server/campaigns';
import { sendTestIssue } from '../../../lib/server/newsletter';
import { tx } from '../../../lib/server/db';
import { stats, normalizeEmail } from '../../../lib/server/subscribers';
import { categorySlugs } from '../../../lib/categories';

export const prerender = false;

const json = (data: unknown, status = 200) => Response.json(data, { status });
const fail = (message: string, status = 400) => json({ error: message }, status);
const MEMBER_LOCKED = new Set(['save', 'publish', 'unpublish', 'delete']);

function postInput(body: any): posts.PostInput {
  const title = String(body.title ?? '').trim();
  if (!title) throw new Error('El título es obligatorio.');
  const category = categorySlugs.includes(body.category) ? body.category : 'emprender';
  const tags = String(body.tags ?? '')
    .split(',')
    .map((t: string) => t.trim().replace(/^#/, ''))
    .filter(Boolean)
    .slice(0, 12);
  return {
    title: title.slice(0, 200),
    slug: String(body.slug ?? '').trim() || undefined,
    description: String(body.description ?? '').trim().slice(0, 400),
    body_md: String(body.body_md ?? ''),
    cover_url: String(body.cover_url ?? '').trim() || null,
    cover_alt: String(body.cover_alt ?? '').trim() || null,
    category,
    tags,
  };
}

function parseDate(raw: unknown): string | null {
  if (!raw) return null;
  const d = new Date(String(raw));
  return Number.isNaN(d.valueOf()) ? null : d.toISOString();
}

const handlers: Record<string, (body: any, request: Request) => Promise<Response>> = {
  async preview(body) {
    const out = await renderMarkdown(String(body.markdown ?? ''));
    return json({ html: out.html, words: out.wordCount, minutes: out.readingMinutes });
  },

  async save(body) {
    const input = postInput(body);
    const id = Number(body.id) || 0;
    const key = body.creationKey ?? null;
    if (key !== null && (typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key))) return fail('Clave de creación no válida.');
    let post = id ? await posts.updatePost(id, input) : await posts.createPost(input, key);
    if (Array.isArray(body.signers)) post = posts.setSigners(post.id, body.signers.map(String));
    return json({ ok: true, id: post.id, slug: post.slug, savedAt: post.updated_at, words: post.word_count, minutes: post.reading_minutes });
  },

  /**
   * mode: 'publish'  → visible now, no email
   *       'send'     → visible now + newsletter now
   *       'schedule' → visible at `at`, newsletter at `at` (unless sendEmail=false)
   */
  async publish(body) {
    return tx(() => {
      const id = Number(body.id);
      const post = posts.getPost(id);
      if (!post) return fail('Artículo no encontrado', 404);
      if (!post.title || !post.body_md.trim()) return fail('Al artículo le falta título o texto.');

      const mode = String(body.mode);
      if (!['publish','send','schedule'].includes(mode)) return fail('Modo no válido.');
      const at = mode === 'schedule' ? parseDate(body.at) : new Date().toISOString();
      if (!at || (mode === 'schedule' && at <= new Date().toISOString())) return fail('Fecha de programación no válida.');
      const existing = getCampaignForPost(id);
      if (mode === 'schedule' && existing?.status === 'sending') {
        return fail('No se puede reprogramar mientras se envía la newsletter.');
      }
      const firstPublish = !post.published_at || post.published_at > at;
      // Re-publishing keeps the original date unless it is being (re)scheduled.
      posts.setPublished(id, mode === 'schedule' || firstPublish ? at : post.published_at);

      const wantsEmail = mode === 'send' || (mode === 'schedule' && body.sendEmail !== false);
      if (wantsEmail) {
        if (existing && existing.status !== 'scheduled') {
          return json({ ok: true, warning: 'Publicado. La newsletter de este artículo ya se había enviado, no se repite.' });
        }
        if (existing) rescheduleCampaign(id, at, String(body.subject || post.title).slice(0, 200), String(body.preheader ?? post.description).slice(0, 200));
        else
          scheduleCampaign(id, {
            subject: String(body.subject || post.title).slice(0, 200),
            preheader: String(body.preheader ?? post.description ?? '').slice(0, 200),
            at,
          });
      } else if (existing?.status === 'scheduled') {
        cancelCampaign(existing.id);
      }
      return json({ ok: true, publishedAt: posts.getPost(id)?.published_at, campaign: getCampaignForPost(id) ?? null });
    });
  },

  async unpublish(body) {
    return tx(() => {
      const id = Number(body.id);
      const c = getCampaignForPost(id);
      if (c?.status === 'sending') return fail('No se puede despublicar mientras se envía la newsletter.');
      if (c?.status === 'scheduled') cancelCampaign(c.id);
      posts.setPublished(id, null);
      return json({ ok: true });
    });
  },

  async delete(body) {
    return tx(() => {
      const id = Number(body.id);
      const c = getCampaignForPost(id);
      if (c?.status === 'sending') return fail('No se puede borrar mientras se envía la newsletter.');
      posts.deletePost(id);
      return json({ ok: true });
    });
  },

  async 'send-test'(body) {
    const post = posts.getPost(Number(body.id));
    if (!post) return fail('Artículo no encontrado', 404);
    const to = String(body.to || config.admin.email).trim();
    if (!normalizeEmail(to)) return fail('Indica un destinatario válido.');
    // Test the latest text even if it has not been saved as published yet.
    const preview = { ...post, issue_number: post.issue_number ?? null };
    await sendTestIssue(preview, to, String(body.subject || post.title), String(body.preheader ?? post.description ?? ''));
    return json({ ok: true, to });
  },

  async campaign(body) {
    const id = Number(body.id);
    if (!getCampaign(id)) return fail('Campaña no encontrada.', 404);
    if (!['cancel', 'retry'].includes(body.op)) return fail('Operación no válida.');
    if (body.op === 'cancel') cancelCampaign(id);
    if (body.op === 'retry') retryCampaign(id);
    return json({ ok: true, campaign: getCampaign(id) });
  },

  async status(body) {
    const c = body.postId ? getCampaignForPost(Number(body.postId)) : getCampaign(Number(body.id));
    return json({ campaign: c ?? null, subscribers: stats() });
  },
};

export const POST: APIRoute = async ({ params, request }) => {
  const action = params.action ?? '';

  if (action === 'upload') {
    try {
      const payload = await boundedBody(request, 16 * 1024 * 1024);
      if (!payload) return fail('La imagen pesa demasiado.', 413);
      const form = await payload.formData();
      const file = form.get('file');
      if (!(file instanceof File)) return fail('No llega ningún archivo.');
      return json(await saveUpload(file));
    } catch (err) {
      return fail((err as Error).message);
    }
  }

  const handler = Object.hasOwn(handlers, action) && handlers[action];
  if (!handler) return fail('Acción desconocida', 404);
  try {
    const body = await request.json().catch(() => ({}));
    // Los textos de los socios se escriben y publican desde su web: aquí solo se consultan.
    if (MEMBER_LOCKED.has(action) && body.id && posts.getPost(Number(body.id))?.author_slug) {
      return fail('Este texto lo gestiona su autor desde su web.', 409);
    }
    return await handler(body, request);
  } catch (err) {
    console.error(`[admin:${action}]`, err);
    return fail((err as Error).message || 'Error inesperado', 500);
  }
};
