import { absoluteUrl, config } from '../config';
import { postUrl, type Post } from '../posts';
import { BRAND } from '../../brand';
import { categoryLabel, formatDate, issueLabel, lengthLabel, SITE } from '../../site';
import { C, D, F, FONT_URL } from './theme';
import { fmt, localize, t, type Lang } from '../../../i18n';
import { BODY_STYLE, emailHighlighter, markdownToEmailHtml, markdownToText, splitMarkdownBlocks, truncateMarkdown } from './markdown-email';

/** Gmail clips HTML bodies over ~102 KB (hiding the rest and the unsubscribe footer); stay well under. */
export const EMAIL_HTML_BUDGET = 92_000;

export const UNSUB_PLACEHOLDER = '%%KUKAPU_UNSUBSCRIBE_URL%%';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export type RenderedEmail = { subject: string; html: string; text: string };

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

function wordmark(size = 22) {
  // When BRAND.emailLogo.path is set (e.g. '/brand/email-logo.png'), render the
  // hosted PNG logo instead of the typographic fallback (email clients strip SVG).
  if (BRAND.emailLogo.path) {
    const src = esc(absoluteUrl(BRAND.emailLogo.path));
    const alt = esc(BRAND.wordmark);
    const { width, height, darkPath } = BRAND.emailLogo;
    const lightImg = `<img src="${src}" alt="${alt}" width="${width}" height="${height}"${darkPath ? ' class="logo-light"' : ''} style="display:block;width:${width}px;height:${height}px;border:0;font-family:${F.sans};font-size:${size}px;font-weight:800;color:${C.ink};" />`;
    if (!darkPath) return lightImg;
    const darkSrc = esc(absoluteUrl(darkPath));
    const darkImg = `<!--[if !mso]><!--><img src="${darkSrc}" alt="${alt}" width="${width}" height="${height}" class="logo-dark" style="display:none;width:${width}px;height:${height}px;border:0;font-family:${F.sans};font-size:${size}px;font-weight:800;color:${D.ink};" /><!--<![endif]-->`;
    return `${lightImg}${darkImg}`;
  }
  const dot = Math.round(size * 0.34);
  return `<span style="font-family:${F.sans};font-size:${size}px;font-weight:800;letter-spacing:-0.04em;color:${C.ink};line-height:1;" class="ink">${esc(BRAND.wordmark)}</span><span class="accent-bg" style="display:inline-block;width:${dot}px;height:${dot}px;margin-left:3px;background:${C.accent};border-radius:2px;vertical-align:baseline;"></span>`;
}

function lengthGaugeHtml(minutes: number, lang: Lang = 'es') {
  const { label, level } = lengthLabel(minutes, lang);
  const bars = [1, 2, 3, 4, 5]
    .map((i) => `<span style="display:inline-block;width:5px;height:8px;margin-right:2px;border-radius:1px;background:${i <= level ? C.accent : C.lineStrong};vertical-align:middle;" class="${i <= level ? 'accent-bg' : 'bar-off'}"></span>`)
    .join('');
  return `${bars}<span style="margin-left:5px;vertical-align:middle;">${esc(label)} · ${esc(fmt(t(lang).posts.minutes, { n: minutes }))}</span>`;
}

function layout(opts: { title: string; preheader: string; masthead: string; body: string; footer: string; lang?: Lang }) {
  return `<!doctype html>
<html lang="${opts.lang ?? 'es'}" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(opts.title)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<link href="${FONT_URL}" rel="stylesheet">
<style>
  body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
  table,td{mso-table-lspace:0pt;mso-table-rspace:0pt;}
  img{-ms-interpolation-mode:bicubic;}
  a{color:${C.accentText};}
  pre{white-space:pre-wrap!important;word-wrap:break-word;overflow-wrap:anywhere;}
  @media (max-width:620px){
    .container{width:100%!important;border-radius:0!important;border-left:0!important;border-right:0!important;}
    .outer-pad{padding:0!important;}
    .px{padding-left:20px!important;padding-right:20px!important;}
    .h1{font-size:29px!important;line-height:1.08!important;}
    .stack-cell{display:block!important;width:100%!important;text-align:left!important;padding-top:6px!important;}
    .dt{font-size:13px!important;padding-right:6px!important;}
  }
  @media (prefers-color-scheme:dark){
    .bg{background:${D.bg}!important;}
    .paper{background:${D.paper}!important;border-color:${D.line}!important;}
    .paper-box,.fig-box{background:${D.paperRecessed}!important;border-color:${D.line}!important;}
    .ink,.ink p,.ink li,.ink h2,.ink h3,.ink strong,.ink td,.ink th{color:${D.ink}!important;}
    .soft,.soft p,.soft li{color:${D.inkSoft}!important;}
    .faint{color:${D.inkFaint}!important;}
    .rule{border-color:${D.line}!important;}
    .rule-bg{background:${D.line}!important;}
    .rule-heavy{border-color:${D.ink}!important;}
    .accent-link{color:${D.accentText}!important;}
    .accent-bg{background:${D.accent}!important;}
    .accent-border{border-left-color:${D.accent}!important;}
    .accent-ink{color:${D.accent}!important;}
    .akorda-link{color:${D.akorda}!important;}
    .badge{background:${D.paperRecessed}!important;border-color:${D.line}!important;color:${D.inkSoft}!important;}
    .bar-off{background:${D.lineStrong}!important;}
    .inline-code{background:${D.code}!important;border-color:${D.line}!important;color:${D.ink}!important;}
    .code-wrap{background:${D.code}!important;border-color:${D.line}!important;}
    .code-head{background:${D.codeHead}!important;border-color:${D.line}!important;color:${D.inkFaint}!important;}
    .code-pre{background:${D.code}!important;color:${D.ink}!important;}
    .code-pre span{color:${D.ink}!important;}
    .btn-td{background:${D.ink}!important;}
    .btn-link{color:${D.paper}!important;}${BRAND.emailLogo.darkPath ? '\n    .logo-light{display:none!important;}\n    .logo-dark{display:block!important;}' : ''}
  }
  [data-ogsc] .bg{background:${D.bg}!important;}
  [data-ogsc] .paper{background:${D.paper}!important;border-color:${D.line}!important;}
  [data-ogsc] .ink{color:${D.ink}!important;}
  [data-ogsc] .soft{color:${D.inkSoft}!important;}
  [data-ogsc] .faint{color:${D.inkFaint}!important;}
  [data-ogsc] .accent-link{color:${D.accentText}!important;}
  [data-ogsc] .accent-bg{background:${D.accent}!important;}
  [data-ogsc] .accent-border{border-left-color:${D.accent}!important;}
  [data-ogsc] .accent-ink{color:${D.accent}!important;}
  [data-ogsc] .akorda-link{color:${D.akorda}!important;}
</style>
</head>
<body class="bg" style="margin:0;padding:0;background:${C.bg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${esc(opts.preheader)}${'&#847;&zwnj;&nbsp;'.repeat(60)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg" style="background:${C.bg};">
<tr><td align="center" class="outer-pad" style="padding:28px 12px 44px;">
  <!--[if mso]><table role="presentation" width="620" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
  <table role="presentation" width="620" cellpadding="0" cellspacing="0" border="0" class="container paper" style="width:100%;max-width:620px;background:${C.paper};border:1px solid ${C.line};border-radius:4px;">
    <tr><td class="px" style="padding:28px 44px 0;">${opts.masthead}</td></tr>
    <tr><td class="px ink" style="padding:0 44px 10px;">${opts.body}</td></tr>
    <tr><td class="px" style="padding:0 44px 36px;">${opts.footer}</td></tr>
  </table>
  <!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

function masthead(right: string) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
  <tr>
    <td style="padding:0 0 14px;border-bottom:2px solid ${C.ink};" class="rule-heavy">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr>
          <td style="vertical-align:bottom;"><a href="${absoluteUrl('/')}" style="text-decoration:none;">${wordmark()}</a></td>
          <td align="right" class="faint stack-cell" style="vertical-align:bottom;font-family:${F.mono};font-size:12px;color:${C.inkFaint};">${right}</td>
        </tr>
      </table>
    </td>
  </tr>
  <tr><td style="height:4px;font-size:1px;line-height:1px;border-bottom:1px solid ${C.line};" class="rule">&nbsp;</td></tr>
</table>`;
}

function button(href: string, label: string) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0 28px;"><tr>
  <td class="btn-td" style="background:${C.ink};border-radius:4px;">
    <a href="${esc(href)}" class="btn-link" style="display:inline-block;padding:14px 24px;font-family:${F.sans};font-size:16px;font-weight:700;letter-spacing:-0.01em;color:${C.paper};text-decoration:none;">${label}</a>
  </td></tr></table>`;
}

function continueOnWeb(url: string) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="paper-box rule accent-border" style="margin:30px 0 0;border:1px solid ${C.line};border-left:3px solid ${C.accent};border-radius:4px;background:${C.paperRecessed};"><tr>
  <td style="padding:20px 22px 4px;">
    <p class="ink" style="margin:0 0 6px;font-family:${F.sans};font-size:18px;font-weight:700;letter-spacing:-0.01em;color:${C.ink};">El texto sigue en la web</p>
    <p class="soft" style="margin:0 0 4px;font-family:${F.serif};font-size:17px;line-height:1.55;color:${C.inkSoft};">Es largo y no cabe entero en un correo sin que tu buzón lo recorte.</p>
    ${button(url, 'Seguir leyendo →')}
  </td></tr></table>`;
}

function endMark() {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0 0;">
  <tr>
    <td width="22" style="vertical-align:middle;"><span class="accent-bg" style="display:inline-block;width:11px;height:11px;background:${C.accent};border-radius:2px;"></span></td>
    <td style="vertical-align:middle;"><div class="rule-bg" style="height:1px;line-height:1px;font-size:1px;background:${C.line};">&nbsp;</div></td>
  </tr>
</table>`;
}

function standardFooter(opts: { unsubscribeUrl?: string; reason: string; lang?: Lang }) {
  const lang = opts.lang ?? 'es';
  const tx = t(lang).email;
  const links = [
    `<a href="${absoluteUrl(localize('/blog', lang))}" class="soft" style="color:${C.inkSoft};text-decoration:none;">${esc(tx.archive)}</a>`,
    `<a href="${absoluteUrl('/newsletter')}" class="soft" style="color:${C.inkSoft};text-decoration:none;">newsletter</a>`,
    `<a href="${absoluteUrl('/rss.xml')}" class="soft" style="color:${C.inkSoft};text-decoration:none;">RSS</a>`,
  ].join(' &nbsp;·&nbsp; ');
  const unsub = opts.unsubscribeUrl
    ? `<br><a href="${opts.unsubscribeUrl}" class="soft" style="color:${C.inkSoft};text-decoration:underline;">${esc(tx.unsubscribeLink)}</a> ${esc(tx.unsubscribeRest)}`
    : '';
  const address = config.newsletter.postalAddress ? `<br>${esc(config.newsletter.postalAddress)}` : '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${C.line};" class="rule">
  <tr><td class="soft" style="padding:20px 0 0;font-family:${F.sans};font-size:13px;line-height:1.7;color:${C.inkSoft};">
    ${links}
    <p class="faint" style="margin:12px 0 0;font-family:${F.sans};font-size:12px;line-height:1.7;color:${C.inkFaint};">${opts.reason}${unsub}${address}</p>
  </td></tr>
</table>`;
}

/* ------------------------------------------------------------------ */
/* Newsletter issue                                                    */
/* ------------------------------------------------------------------ */

export async function renderIssueEmail(post: Post, opts: { subject: string; preheader: string; unsubscribeUrl?: string }): Promise<RenderedEmail> {
  const hl = await emailHighlighter();
  const url = postUrl(post);
  // Firma quien lo escribe: el socio en su web o quienes se marquen en akorda. Sin nadie, akorda.
  const author = post.author_name || 'akorda';
  const byline = post.author_name ? `${(post.signers?.length ?? 0) > 1 ? 'Escriben' : 'Escribe'} ${post.author_name}` : '';
  const unsub = opts.unsubscribeUrl ?? UNSUB_PLACEHOLDER;
  const date = formatDate(post.published_at ?? new Date(), 'long');
  const issue = issueLabel(post.issue_number);

  const meta = [issue, date].filter(Boolean).join(' · ');

  const cover = post.cover_url
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fig-box rule" style="margin:0 0 28px;border:1px solid ${C.line};border-radius:4px;background:${C.paperRecessed};"><tr><td style="padding:8px;"><img src="${esc(absoluteUrl(post.cover_url))}" alt="${esc(post.cover_alt ?? '')}" style="display:block;width:100%;height:auto;border:0;border-radius:2px;" /></td></tr></table>`
    : '';

  const build = (bodyHtml: string, cut: boolean) => `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 0;">
    <tr>
      <td class="faint" style="font-family:${F.mono};font-size:12px;line-height:1.5;color:${C.inkFaint};">
        <span class="badge" style="display:inline-block;padding:2px 7px;margin-right:8px;border:1px solid ${C.line};border-radius:2px;background:${C.paperRecessed};color:${C.inkSoft};font-size:11px;vertical-align:middle;">${esc(categoryLabel(post.category))}</span>
        ${lengthGaugeHtml(post.reading_minutes)}
      </td>
      <td align="right" class="stack-cell" style="font-family:${F.sans};font-size:13px;font-weight:600;white-space:nowrap;">
        <a href="${url}" class="accent-link" style="color:${C.accentText};text-decoration:none;">${post.canonical_url ? `Leer en ${esc(new URL(url).host)} ↗` : 'Leer en la web ↗'}</a>
      </td>
    </tr>
  </table>
  ${byline ? `<p class="accent-ink" style="margin:20px 0 0;font-family:${F.mono};font-size:12px;letter-spacing:0.04em;text-transform:uppercase;color:${C.accent};">${esc(byline)}</p>` : ''}
  <h1 class="h1 ink" style="margin:${byline ? 8 : 18}px 0 0;font-family:${F.sans};font-size:36px;line-height:1.06;font-weight:800;letter-spacing:-0.032em;color:${C.ink};">${esc(post.title)}</h1>
  ${post.description ? `<p class="soft" style="margin:16px 0 0;font-family:${F.serif};font-size:20px;line-height:1.48;font-style:italic;color:${C.inkSoft};">${esc(post.description)}</p>` : ''}
  <div class="rule-bg" style="height:1px;line-height:1px;font-size:1px;background:${C.line};margin:26px 0 28px;">&nbsp;</div>
  ${cover}
  <div class="ink" style="${BODY_STYLE}">${bodyHtml}</div>
  ${cut ? continueOnWeb(url) : endMark()}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 28px;border-top:2px solid ${C.ink};" class="rule-heavy"><tr>
    <td style="padding:20px 0 0;font-family:${F.serif};font-size:17px;line-height:1.62;color:${C.inkSoft};" class="soft">
      Gracias por leer hasta aquí. Si algo de esto te ha servido, o crees que nos equivocamos, <strong style="color:${C.ink};" class="ink">responde a este correo</strong>: lo leemos nosotros, no un buzón de «no-reply».
      <br><br>
      Y si conoces a alguien a quien le pueda servir, reenvíaselo, o pásale <a href="${absoluteUrl('/newsletter')}" class="accent-link" style="color:${C.accentText};text-decoration:underline;">el enlace para suscribirse</a>.
      <br><br><span class="ink" style="color:${C.ink};font-weight:600;">— ${esc(author)}</span>
    </td>
  </tr></table>`;

  const page = (body: string) =>
    layout({
      title: opts.subject,
      preheader: opts.preheader || post.description,
      masthead: masthead(esc(meta)),
      body,
      footer: standardFooter({ unsubscribeUrl: unsub, reason: 'Te llega porque te suscribiste a la newsletter de akorda.' }),
    });
  // Measure with a real-length unsubscribe link, since the placeholder is swapped per recipient.
  const sampleUnsub = absoluteUrl(`/newsletter/baja?t=${'x'.repeat(48)}`);
  const fits = (h: string) => Buffer.byteLength(h.replaceAll(UNSUB_PLACEHOLDER, sampleUnsub), 'utf8') <= EMAIL_HTML_BUDGET;

  let html = page(build(markdownToEmailHtml(post.body_md, hl), false));
  if (!fits(html)) {
    // Too long for one email: send as many whole blocks as fit, then a link to the rest.
    // With zero blocks it is just the header and "Seguir leyendo", so it always fits.
    const parts = splitMarkdownBlocks(post.body_md);
    let lo = 1, hi = parts.blocks.length - 1, best = page(build('', true));
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const candidate = page(build(markdownToEmailHtml(truncateMarkdown(parts, mid), hl), true));
      if (fits(candidate)) { best = candidate; lo = mid + 1; } else hi = mid - 1;
    }
    html = best;
  }

  const text = [
    `${issue ? `${issue} · ` : ''}${date}`,
    '',
    post.title.toUpperCase(),
    byline,
    post.description ? `\n${post.description}` : '',
    '',
    `Leer en la web: ${url}`,
    '',
    '────────────────────────',
    '',
    markdownToText(post.body_md),
    '',
    '────────────────────────',
    'Si algo de esto te ha servido, o crees que nos equivocamos, responde a este correo: lo leemos nosotros.',
    `— ${author}`,
    '',
    `Darme de baja: ${unsub}`,
  ].join('\n');

  return { subject: opts.subject, html, text };
}

/* ------------------------------------------------------------------ */
/* Double opt-in                                                       */
/* ------------------------------------------------------------------ */

/** Da a los textos del diccionario los estilos en línea que necesita el correo. */
function emailMarkup(html: string) {
  return html
    .replaceAll('<strong>', `<strong class="ink" style="color:${C.ink};">`)
    .replaceAll(
      '<a class="akorda" href="https://akorda.es" target="_blank" rel="noopener">',
      `<a href="https://akorda.es" class="akorda-link" style="color:${C.akorda};font-family:${F.sans};font-weight:700;text-decoration:underline;">`,
    );
}

export function renderConfirmEmail(confirmUrl: string, lang: Lang = 'es'): RenderedEmail {
  const tx = t(lang).email;
  const subject = tx.confirmSubject;
  const body = `
  <p class="faint" style="margin:28px 0 0;font-family:${F.mono};font-size:12px;color:${C.inkFaint};">${esc(tx.confirmKicker)}</p>
  <h1 class="h1 ink" style="margin:10px 0 0;font-family:${F.sans};font-size:34px;line-height:1.08;font-weight:800;letter-spacing:-0.03em;color:${C.ink};">${esc(tx.confirmTitle)}</h1>
  <p class="ink" style="margin:18px 0 26px;font-family:${F.serif};font-size:19px;line-height:1.62;color:${C.ink};">
    ${emailMarkup(tx.confirmBodyHtml)}
  </p>
  ${button(confirmUrl, tx.confirmButton)}
  <p class="soft" style="margin:0 0 28px;font-family:${F.serif};font-size:16px;line-height:1.6;color:${C.inkSoft};">
    ${esc(tx.confirmIgnore)}
  </p>`;
  const html = layout({
    title: subject,
    preheader: tx.confirmPreheader,
    masthead: masthead(esc(tx.masthead)),
    body,
    footer: standardFooter({ reason: esc(tx.confirmReason), lang }),
    lang,
  });
  const text = `${tx.confirmTitle}.

${tx.confirmTextIntro}

${confirmUrl}

${tx.confirmIgnore}`;
  return { subject, html, text };
}

/* ------------------------------------------------------------------ */
/* Welcome                                                             */
/* ------------------------------------------------------------------ */

export function renderWelcomeEmail(opts: {
  unsubscribeUrl: string;
  latest: Pick<Post, 'title' | 'slug' | 'description' | 'reading_minutes' | 'canonical_url' | 'author_name'>[];
  lang?: Lang;
}): RenderedEmail {
  const lang = opts.lang ?? 'es';
  const tx = t(lang).email;
  const subject = tx.welcomeSubject;
  // Los textos se publican en castellano: título y entradilla se marcan como tales.
  const postLang = lang === 'es' ? '' : ' lang="es"';
  const latest = opts.latest.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:30px 0 28px;border-top:2px solid ${C.ink};" class="rule-heavy">
       <tr><td class="faint" style="padding:14px 0 6px;font-family:${F.mono};font-size:12px;color:${C.inkFaint};">${esc(tx.welcomeLatest)}</td></tr>
       ${opts.latest
         .map(
           (p) => `<tr><td style="padding:14px 0;border-bottom:1px solid ${C.line};" class="rule">
             <a href="${esc(postUrl(p))}"${postLang} style="font-family:${F.sans};font-size:18px;font-weight:700;letter-spacing:-0.015em;line-height:1.25;color:${C.ink};text-decoration:none;" class="ink">${esc(p.title)}</a>
             ${p.description ? `<p class="soft"${postLang} style="margin:6px 0 0;font-family:${F.serif};font-size:15px;line-height:1.5;color:${C.inkSoft};">${esc(p.description)}</p>` : ''}
             <div class="faint" style="margin-top:8px;font-family:${F.mono};font-size:12px;color:${C.inkFaint};">${p.author_name ? `${esc(p.author_name)} · ` : ''}${lengthGaugeHtml(p.reading_minutes, lang)}</div>
           </td></tr>`,
         )
         .join('')}
       ${tx.welcomeLatestNote ? `<tr><td class="faint" style="padding:12px 0 0;font-family:${F.serif};font-size:14px;line-height:1.5;color:${C.inkFaint};">${esc(tx.welcomeLatestNote)}</td></tr>` : ''}
       </table>`
    : '';
  const body = `
  <p class="faint" style="margin:28px 0 0;font-family:${F.mono};font-size:12px;color:${C.inkFaint};">${esc(tx.welcomeKicker)}</p>
  <h1 class="h1 ink" style="margin:10px 0 0;font-family:${F.sans};font-size:34px;line-height:1.08;font-weight:800;letter-spacing:-0.03em;color:${C.ink};">${esc(tx.welcomeTitle)}</h1>
  <div class="ink" style="margin:18px 0 0;font-family:${F.serif};font-size:19px;line-height:1.64;color:${C.ink};">
    ${tx.welcomeBodyHtml.map((p) => `<p style="margin:0 0 18px;">${emailMarkup(p)}</p>`).join('\n    ')}
    <p style="margin:0 0 8px;">${esc(tx.signature)}</p>
  </div>
  ${latest}`;
  const html = layout({
    title: subject,
    preheader: tx.welcomePreheader,
    masthead: masthead(esc(tx.masthead)),
    body,
    footer: standardFooter({ unsubscribeUrl: opts.unsubscribeUrl, reason: esc(tx.welcomeReason), lang }),
    lang,
  });
  const text = `${tx.welcomeTitle}.

${tx.welcomeText.join('\n\n')}

${tx.signature}
${opts.latest.map((p) => `\n· ${p.title}\n  ${postUrl(p)}`).join('')}${tx.welcomeLatestNote ? `\n\n${tx.welcomeLatestNote}` : ''}

${fmt(tx.unsubscribeText, { url: opts.unsubscribeUrl })}`;
  return { subject, html, text };
}
