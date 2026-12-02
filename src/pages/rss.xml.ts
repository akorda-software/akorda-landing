import type { APIContext } from 'astro';
import { listPublishedFull, postUrl } from '../lib/server/posts';

export const prerender = false;

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** URLs absolutas para que el texto completo funcione en los lectores de feeds. */
const absolutize = (html: string, base: URL) => html.replace(/(src|href)="\/(?!\/)/g, `$1="${base.origin}/`);

export async function GET({ site }: APIContext) {
  const base = site ?? new URL('https://akorda.es');
  const items = listPublishedFull(30)
    .map((post) => {
      const url = postUrl(post);
      return `    <item>
      <title>${escape(post.title)}</title>
      <link>${escape(url)}</link>
      <guid isPermaLink="true">${escape(url)}</guid>
      <dc:creator>${escape(post.author_name ?? 'akorda')}</dc:creator>
      <pubDate>${new Date(post.published_at!).toUTCString()}</pubDate>
      <category>${escape(post.category)}</category>
      <description>${escape(post.description || post.title)}</description>
      <content:encoded><![CDATA[${absolutize(post.body_html, base).replaceAll(']]>', ']]]]><![CDATA[>')}]]></content:encoded>
    </item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Blog de akorda</title>
    <link>${new URL('/blog', base).href}</link>
    <atom:link href="${new URL('/rss.xml', base).href}" rel="self" type="application/rss+xml" />
    <description>Lo que aprendemos construyendo software útil y montando una cooperativa. Escriben Albert y Óscar.</description>
    <language>es-es</language>
${items}
  </channel>
</rss>
`;
  return new Response(xml, {
    headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
  });
}
