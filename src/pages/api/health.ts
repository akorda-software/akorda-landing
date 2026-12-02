import type { APIRoute } from 'astro';
import { getDb } from '../../lib/server/db';

export const prerender = false;

export const GET: APIRoute = () => {
  getDb().prepare('SELECT 1').get();
  return Response.json({ ok: true });
};
