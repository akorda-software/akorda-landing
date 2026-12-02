import { defineMiddleware } from 'astro:middleware';
import { isAuthenticated } from './lib/server/auth';
import { config } from './lib/server/config';
import { startWorker } from './lib/server/campaigns';

let booted = false;

// Formularios públicos que cambian algo: solo se aceptan desde el propio sitio.
const GUARDED_FORMS = new Set([
  '/api/subscribe',
  '/newsletter/baja',
  '/newsletter/confirmar',
]);

function sameOrigin(request: Request, url: URL): boolean {
  const allowed = config.isProd ? new URL(config.siteUrl).origin : url.origin;
  const origin = request.headers.get('origin');
  if (!origin) {
    // Browsers always send Origin on cross-site POSTs; fall back to Referer.
    const referer = request.headers.get('referer');
    if (!referer) return false;
    try {
      return new URL(referer).origin === allowed;
    } catch {
      return false;
    }
  }
  return origin === allowed;
}

export const onRequest = defineMiddleware(async (ctx, next) => {
  if (ctx.isPrerendered) return next();

  if (!booted) {
    booted = true;
    startWorker();
  }

  const pathname = ctx.routePattern.replace(/\/+$/, '');
  const isAdmin = pathname === '/admin' || pathname.startsWith('/admin/');
  const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(ctx.request.method);

  if (isAdmin) {
    const isLogin = pathname === '/admin/login';
    if (unsafe && !sameOrigin(ctx.request, ctx.url)) {
      return new Response('Origen no permitido', { status: 403 });
    }
    if (!isLogin && !isAuthenticated(ctx.cookies)) {
      if (pathname.startsWith('/admin/api/')) return Response.json({ error: 'No autenticado' }, { status: 401 });
      return ctx.redirect(`/admin/login?next=${encodeURIComponent(ctx.url.pathname + ctx.url.search)}`);
    }
    const res = await next();
    res.headers.set('X-Frame-Options', 'DENY');
    res.headers.set('Cache-Control', 'no-store');
    res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return res;
  }

  if (unsafe && GUARDED_FORMS.has(pathname) && !sameOrigin(ctx.request, ctx.url)) {
    return new Response('Origen no permitido', { status: 403 });
  }

  const res = await next();
  res.headers.set('X-Content-Type-Options', 'nosniff');
  // Origin-only referrers hide tokens while preserving Origin on browser form POSTs.
  res.headers.set('Referrer-Policy', ctx.url.searchParams.has('t') ? 'strict-origin' : 'strict-origin-when-cross-origin');
  if (ctx.url.searchParams.has('t')) res.headers.set('Cache-Control', 'no-store');
  return res;
});
