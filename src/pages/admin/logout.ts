import type { APIRoute } from 'astro';
import { destroySession } from '../../lib/server/auth';

export const prerender = false;

export const POST: APIRoute = ({ cookies, redirect }) => {
  destroySession(cookies);
  return redirect('/admin/login', 303);
};
