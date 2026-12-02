/**
 * Identidad de marca compartida por el panel, el blog y los correos.
 *
 * Los colores viven en `src/styles/tokens.css` y se copian para los correos
 * (estilos en línea) en `src/lib/server/email/theme.ts`; lo comprueba
 * `tests/brand.test.mjs`.
 */

export const BRAND = {
  /** Nombre junto al símbolo en el panel y en la cabecera de los correos. */
  wordmark: 'akorda',
  /** Imagen por defecto para compartir (1200×630). */
  ogImage: '/og-image.png',
  /**
   * Logo PNG para la cabecera de los correos (Gmail no pinta SVG). Vacío: se usa
   * el nombre en tipografía. Para activarlo, un PNG apaisado 2× (p. ej. 264×72)
   * en `public/brand/email-logo.png` y sus medidas de pantalla aquí.
   */
  emailLogo: {
    path: '',
    darkPath: '',
    width: 132,
    height: 36,
  },
} as const;

/**
 * Familias tipográficas. La web pública las sirve desde @fontsource; el panel y
 * los correos, desde Google Fonts. Si cambian, cambiar también `--font-*` en
 * `src/styles/tokens.css`.
 */
export const FONTS = {
  display: 'Bricolage Grotesque',
  serif: 'Inter Tight',
  mono: 'JetBrains Mono',
  googleUrl:
    'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400..800&family=Inter+Tight:wght@400..700&family=JetBrains+Mono:wght@400;500&display=swap',
} as const;
