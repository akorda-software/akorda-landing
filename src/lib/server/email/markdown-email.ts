import { Marked, type Tokens } from 'marked';
import markedFootnote from 'marked-footnote';
import { createHighlighter, type Highlighter } from 'shiki';
import { absoluteUrl } from '../config';
import { C, F } from './theme';

/**
 * Markdown → email-safe HTML: every element carries inline styles, code is
 * highlighted with inline colours and relative URLs become absolute.
 */

let hlPromise: Promise<Highlighter> | undefined;
export function emailHighlighter() {
  hlPromise ??= createHighlighter({
    themes: ['github-light'],
    langs: ['bash', 'shell', 'ts', 'tsx', 'js', 'json', 'elixir', 'sql', 'yaml', 'html', 'css', 'python', 'diff', 'dockerfile', 'lua', 'go', 'rust'],
  });
  return hlPromise;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Body paragraphs only carry their margin; font, size and colour come from the
 * wrapper (BODY_STYLE). Every byte counts: Gmail clips messages over ~102 KB.
 */
const P = `margin:0 0 22px;`;
export const BODY_STYLE = `font-family:${F.serif};font-size:19px;line-height:1.68;color:${C.ink};`;

/** Apply inline styles to the HTML emitted by marked-footnote so footnotes look native in every inbox. */
function styleFootnotes(html: string): string {
  return html
    .replace(
      /<sup><a ([^>]*data-nota-ref[^>]*)>([^<]+)<\/a><\/sup>/g,
      `<sup style="line-height:0;vertical-align:super;"><a $1 class="accent-link" style="font-family:${F.mono};font-size:12px;font-weight:500;color:${C.accentText};text-decoration:none;padding:0 2px;">[$2]</a></sup>`,
    )
    .replace(
      /<section class="footnotes" data-footnotes>/g,
      `<div class="fn-box rule-heavy" style="margin:36px 0 18px;padding:18px 0 0;border-top:2px solid ${C.ink};">`,
    )
    .replace(/<\/section>/g, '</div>')
    .replace(
      /<h2 id="nota-label" class="sr-only">([^<]+)<\/h2>/g,
      `<p class="faint" style="margin:0 0 12px;font-family:${F.mono};font-size:12px;font-weight:500;letter-spacing:0.02em;color:${C.inkFaint};">$1</p>`,
    )
    .replace(
      /<ol>\s*(<li id="nota-)/g,
      `<ol class="soft" style="margin:0;padding:0 0 0 22px;font-family:${F.serif};font-size:15px;line-height:1.6;color:${C.inkSoft};">$1`,
    )
    .replace(
      /<li id="(nota-\d+)">\s*<p>/g,
      `<li id="$1" style="margin:0 0 10px;padding-left:4px;"><p class="soft" style="margin:0;font-family:${F.serif};font-size:15px;line-height:1.6;color:${C.inkSoft};">`,
    )
    .replace(
      /<a ([^>]*data-nota-backref[^>]*)>([^<]+)<\/a>/g,
      `<a $1 class="accent-link" style="font-family:${F.mono};font-size:13px;color:${C.accentText};text-decoration:none;padding-left:4px;">$2</a>`,
    );
}

export function markdownToEmailHtml(md: string, hl: Highlighter): string {
  const marked = new Marked({ gfm: true });
  marked.use(markedFootnote({ description: 'Notas', prefixId: 'nota-', backRefLabel: 'Volver a la referencia' }));
  marked.use({
    walkTokens(token) {
      if (token.type === 'text' && 'escaped' in token) token.escaped = false;
    },
    renderer: {
      html(token) { return esc(token.text); },
      paragraph(this: any, token: Tokens.Paragraph) {
        const inner = this.parser.parseInline(token.tokens);
        if (/^\s*<img [^>]+>\s*$/.test(inner) || /^\s*<table role="presentation" data-figure/.test(inner)) return inner;
        return `<p class="ink" style="${P}">${inner}</p>\n`;
      },
      heading(this: any, token: Tokens.Heading) {
        const inner = this.parser.parseInline(token.tokens);
        const depth = Math.max(2, token.depth);
        if (depth === 2) {
          return `<h2 class="ink rule" style="margin:38px 0 14px;padding:20px 0 0;border-top:1px solid ${C.line};font-family:${F.sans};font-size:25px;line-height:1.18;font-weight:700;letter-spacing:-0.025em;color:${C.ink};">${inner}</h2>\n`;
        }
        const size = depth === 3 ? 20 : 18;
        return `<h${depth} class="ink" style="margin:28px 0 12px;font-family:${F.sans};font-size:${size}px;line-height:1.24;font-weight:700;letter-spacing:-0.018em;color:${C.ink};">${inner}</h${depth}>\n`;
      },
      link(this: any, token: Tokens.Link) {
        const inner = this.parser.parseInline(token.tokens);
        const href = token.href.startsWith('#') ? token.href : absoluteUrl(token.href);
        if (/akorda\.es/i.test(href)) {
          return `<a href="${esc(href)}" class="akorda-link" style="color:${C.akorda};font-family:${F.sans};font-weight:700;text-decoration:underline;text-underline-offset:3px;">${inner}</a>`;
        }
        return `<a href="${esc(href)}" class="accent-link" style="color:${C.accentText};text-decoration:underline;text-underline-offset:3px;">${inner}</a>`;
      },
      image(token: Tokens.Image) {
        const src = esc(absoluteUrl(token.href));
        const img = `<img src="${src}" alt="${esc(token.text || '')}" style="display:block;width:100%;max-width:100%;height:auto;border:0;border-radius:2px;" />`;
        const caption = token.title
          ? `<tr><td class="faint rule" style="padding:10px 4px 2px;border-top:1px solid ${C.line};font-family:${F.mono};font-size:12px;line-height:1.5;color:${C.inkFaint};">${esc(token.title)}</td></tr>`
          : '';
        return `<table role="presentation" data-figure width="100%" cellpadding="0" cellspacing="0" class="fig-box rule" style="margin:10px 0 28px;border:1px solid ${C.line};border-radius:4px;background:${C.paperRecessed};"><tr><td style="padding:10px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:0 0 ${token.title ? '10px' : '0'};">${img}</td></tr>${caption}</table></td></tr></table>\n`;
      },
      strong(this: any, token: Tokens.Strong) {
        return `<strong class="ink" style="font-weight:700;color:${C.ink};">${this.parser.parseInline(token.tokens)}</strong>`;
      },
      em(this: any, token: Tokens.Em) {
        return `<em style="font-style:italic;">${this.parser.parseInline(token.tokens)}</em>`;
      },
      codespan(token: Tokens.Codespan) {
        return `<code class="inline-code" style="font-family:${F.mono};font-size:14.5px;background:${C.code};border:1px solid ${C.line};color:${C.ink};padding:1px 5px;border-radius:3px;">${esc(token.text)}</code>`;
      },
      code(token: Tokens.Code) {
        const lang = (token.lang || '').split(/\s/)[0].toLowerCase();
        const known = hl.getLoadedLanguages().includes(lang as any);
        let html = hl.codeToHtml(token.text, { lang: known ? lang : 'text', theme: 'github-light' });
        html = html
          .replace(/^<pre[^>]*>/, `<pre class="code-pre" style="margin:0;padding:16px 18px;overflow-x:auto;font-family:${F.mono};font-size:13px;line-height:1.62;background:${C.code};color:${C.ink};white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere;word-break:break-word;">`)
          .replace(/<code>/, '<code style="font-family:inherit;">')
          // Tokens in the theme's default colour need no span of their own.
          .replace(/<span style="color:#24292e">([^<]*)<\/span>/gi, '$1');
        const label = lang
          ? `<tr><td class="code-head faint rule" style="padding:7px 16px;background:${C.codeHead};border-bottom:1px solid ${C.line};font-family:${F.mono};font-size:11px;font-weight:500;letter-spacing:0.02em;color:${C.inkFaint};">${esc(lang)}</td></tr>`
          : '';
        return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="code-wrap rule" style="margin:8px 0 28px;border:1px solid ${C.line};border-radius:4px;background:${C.code};overflow:hidden;">${label}<tr><td>${html}</td></tr></table>\n`;
      },
      blockquote(this: any, token: Tokens.Blockquote) {
        const inner = this.parser
          .parse(token.tokens)
          .replace(/class="ink" style="[^"]*"/g, `class="soft" style="margin:0 0 10px;font-family:${F.serif};font-size:20px;line-height:1.58;font-style:italic;color:${C.inkSoft};"`)
          .replace(/(margin:0 0 10px;)(?![\s\S]*margin:0 0 10px;)/, 'margin:0;');
        return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 26px;"><tr><td class="accent-border" style="border-left:3px solid ${C.accent};padding:4px 0 4px 18px;">${inner}</td></tr></table>\n`;
      },
      list(this: any, token: Tokens.List) {
        const tag = token.ordered ? 'ol' : 'ul';
        const items = token.items
          .map((item) => {
            const inner = this.parser.parse(item.tokens, !!item.loose).replace(/<p[^>]*>/g, '').replace(/<\/p>/g, '<br>').replace(/(<br>\s*)+$/, '');
            return `<li class="ink" style="margin:0 0 10px;padding-left:4px;color:${C.ink};">${inner}</li>`;
          })
          .join('');
        const start = token.ordered && token.start !== 1 ? ` start="${token.start}"` : '';
        return `<${tag}${start} class="ink" style="margin:0 0 24px;padding-left:24px;font-family:${F.serif};font-size:19px;line-height:1.65;color:${C.ink};">${items}</${tag}>\n`;
      },
      hr() {
        return `<p class="accent-ink" style="margin:34px 0;text-align:center;font-family:${F.mono};font-size:15px;letter-spacing:10px;color:${C.accent};">· · ·</p>\n`;
      },
      table(this: any, token: Tokens.Table) {
        const cell = (c: Tokens.TableCell, th: boolean) =>
          `<${th ? 'th' : 'td'} class="${th ? 'ink rule-heavy dt' : 'ink rule dt'}" style="padding:9px 10px 9px 0;overflow-wrap:anywhere;word-break:break-word;-webkit-hyphens:auto;hyphens:auto;text-align:${c.align ?? 'left'};border-bottom:${th ? `2px solid ${C.ink}` : `1px solid ${C.line}`};font-family:${th ? F.sans : F.serif};font-size:${th ? '14px' : '15px'};${th ? 'font-weight:700;' : ''}line-height:1.45;color:${C.ink};vertical-align:top;">${this.parser.parseInline(c.tokens)}</${th ? 'th' : 'td'}>`;
        const head = `<tr>${token.header.map((c) => cell(c, true)).join('')}</tr>`;
        const rows = token.rows.map((r) => `<tr>${r.map((c) => cell(c, false)).join('')}</tr>`).join('');
        return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 28px;border-collapse:collapse;">${head}${rows}</table>\n`;
      },
    },
  });
  const rendered = marked.parse(md, { async: false }) as string;
  return styleFootnotes(rendered);
}

/**
 * Split markdown into top-level blocks (blank-line separated, fenced code kept
 * whole) and footnote definitions, so a long text can be cut at a clean boundary.
 */
export function splitMarkdownBlocks(md: string): { blocks: string[]; notes: string[] } {
  const blocks: string[] = [];
  const notes: string[] = [];
  let cur: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    const b = cur.join('\n').trim();
    if (b) (/^\[\^[^\]]+\]:/.test(b) ? notes : blocks).push(b);
    cur = [];
  };
  for (const line of md.replace(/\r\n/g, '\n').split('\n')) {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (m) fence = fence === null ? m[1][0] : m[1][0] === fence ? null : fence;
    if (fence === null && !m && line.trim() === '') flush();
    else cur.push(line);
  }
  flush();
  return { blocks, notes };
}

/** The first `count` blocks plus the footnote definitions they still reference. */
export function truncateMarkdown(parts: { blocks: string[]; notes: string[] }, count: number): string {
  const kept = parts.blocks.slice(0, count).join('\n\n');
  const used = parts.notes.filter((n) => kept.includes(n.slice(0, n.indexOf(']') + 1)));
  return [kept, ...used].join('\n\n');
}

/** Plain-text version: markdown is already readable; just make links absolute. */
export function markdownToText(md: string): string {
  return md
    .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_m, alt, src) => `[Imagen: ${alt || 'sin descripción'}] ${absoluteUrl(src)}`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_m, text, href) => (href.startsWith('#') ? text : `${text} (${absoluteUrl(href)})`))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
