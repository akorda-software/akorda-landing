import { Marked, type Tokens } from 'marked';
import markedFootnote from 'marked-footnote';
import GithubSlugger from 'github-slugger';
import { createHighlighter, type Highlighter } from 'shiki';

/**
 * Markdown → HTML for the website. Articles are rendered once on save and the
 * HTML is stored next to the source, so public pages never pay this cost.
 */

const LANGS = [
  'bash', 'shell', 'ts', 'tsx', 'js', 'jsx', 'json', 'elixir', 'sql', 'yaml',
  'html', 'css', 'python', 'diff', 'dockerfile', 'toml', 'markdown', 'lua', 'go', 'rust',
] as const;

let highlighterPromise: Promise<Highlighter> | undefined;
function highlighter() {
  highlighterPromise ??= createHighlighter({
    themes: ['github-light', 'github-dark-dimmed'],
    langs: [...LANGS],
  });
  return highlighterPromise;
}

export type TocItem = { depth: 2 | 3; text: string; id: string };

export type RenderedMarkdown = {
  html: string;
  toc: TocItem[];
  wordCount: number;
  readingMinutes: number;
};

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function plainText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function countWords(md: string): number {
  const text = plainText(md);
  return text ? text.split(' ').length : 0;
}

export async function renderMarkdown(md: string): Promise<RenderedMarkdown> {
  const hl = await highlighter();
  const slugger = new GithubSlugger();
  const toc: TocItem[] = [];

  const marked = new Marked({ gfm: true });
  marked.use(markedFootnote({ description: 'Notas', prefixId: 'nota-', backRefLabel: 'Volver a la referencia' }));
  marked.use({
    walkTokens(token) {
      if (token.type === 'text' && 'escaped' in token) token.escaped = false;
    },
    renderer: {
      html(token) { return escapeHtml(token.text); },
      heading(this: any, token: Tokens.Heading) {
        const inner = this.parser.parseInline(token.tokens);
        const text = inner.replace(/<[^>]+>/g, '');
        const id = slugger.slug(text);
        if (token.depth === 2 || token.depth === 3) toc.push({ depth: token.depth, text, id });
        if (token.depth === 1) return `<h2 id="${id}">${inner}</h2>\n`;
        return `<h${token.depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${inner}</h${token.depth}>\n`;
      },
      code(token: Tokens.Code) {
        const lang = (token.lang || '').split(/\s/)[0].toLowerCase();
        const known = hl.getLoadedLanguages().includes(lang as any);
        const out = hl.codeToHtml(token.text, {
          lang: known ? lang : 'text',
          themes: { light: 'github-light', dark: 'github-dark-dimmed' },
          defaultColor: false,
        });
        const label = lang && known ? `<span class="code-lang">${escapeHtml(lang)}</span>` : '';
        return `<div class="code-block">${label}${out}</div>\n`;
      },
      image(token: Tokens.Image) {
        const alt = escapeHtml(token.text || '');
        const img = `<img src="${escapeHtml(token.href)}" alt="${alt}" loading="lazy" decoding="async" />`;
        if (token.title) {
          return `<figure>${img}<figcaption>${escapeHtml(token.title)}</figcaption></figure>`;
        }
        return img;
      },
      link(this: any, token: Tokens.Link) {
        const inner = this.parser.parseInline(token.tokens);
        const target = URL.parse(token.href, 'https://akorda.es');
        if (!target || !['https:', 'http:', 'mailto:'].includes(target.protocol)) return inner;
        const external = /^https?:\/\//.test(token.href) && !token.href.includes('akorda.es');
        const attrs = external ? ' target="_blank" rel="noopener"' : '';
        const title = token.title ? ` title="${escapeHtml(token.title)}"` : '';
        return `<a href="${escapeHtml(token.href)}"${title}${attrs}>${inner}</a>`;
      },
      table(this: any, token: Tokens.Table) {
        const head = token.header.map((c) => `<th${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</th>`).join('');
        const rows = token.rows
          .map((r) => `<tr>${r.map((c) => `<td${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</td>`).join('')}</tr>`)
          .join('');
        return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>\n`;
      },
    },
  });

  // Paragraphs that only hold an image render as a bare <figure>/<img>, not inside <p>.
  let html = await marked.parse(md);
  html = html.replace(/<p>\s*(<figure>[\s\S]*?<\/figure>)\s*<\/p>/g, '$1');

  const wordCount = countWords(md);
  return { html, toc, wordCount, readingMinutes: Math.max(1, Math.round(wordCount / 230)) };
}
