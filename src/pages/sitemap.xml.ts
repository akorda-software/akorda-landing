import type { APIContext } from 'astro';
import { listPublished } from '../lib/server/posts';

export const prerender = false;

const PAGES: [string, string, string][] = [
  ['/', 'monthly', '1.0'],
  ['/servicios/', 'monthly', '0.9'],
  ['/proyectos/', 'monthly', '0.8'],
  ['/nosotros/', 'monthly', '0.8'],
  ['/contacto/', 'monthly', '0.9'],
  ['/blog/', 'weekly', '0.8'],
  ['/newsletter/', 'monthly', '0.7'],
  ['/aviso-legal/', 'yearly', '0.3'],
  ['/privacidad/', 'yearly', '0.3'],
  ['/cookies/', 'yearly', '0.3'],
];

export function GET({ site }: APIContext) {
  const base = site ?? new URL('https://akorda.es');
  // Los textos de los socios tienen su URL canónica en la web de cada uno: no van aquí.
  const own = listPublished().filter((p) => !p.canonical_url);
  const urls = [
    ...PAGES.map(([p, freq, prio]) => `  <url><loc>${new URL(p, base).href}</loc><changefreq>${freq}</changefreq><priority>${prio}</priority></url>`),
    ...own.map((p) => `  <url><loc>${new URL(`/blog/${p.slug}/`, base).href}</loc><lastmod>${(p.updated_at ?? p.published_at)!.slice(0, 10)}</lastmod></url>`),
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
