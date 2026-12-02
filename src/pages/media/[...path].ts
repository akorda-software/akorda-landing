import fs from 'node:fs/promises';
import path from 'node:path';
import type { APIRoute } from 'astro';
import { MIME, resolveMedia } from '../../lib/server/media';

export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
  const file = await resolveMedia(params.path ?? '');
  const type = file ? MIME[path.extname(file).toLowerCase()] : undefined;
  if (!file || !type) return new Response('Not found', { status: 404 });
  try {
    const data = await fs.readFile(file);
    return new Response(data, {
      headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable' },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
};
