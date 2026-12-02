// Textos del sitio. akorda solo publica en castellano, pero el motor de la
// newsletter (compartido con las webs de los socios) pide textos por idioma:
// esta capa mantiene esa forma con un único idioma.
import { es, type Dict } from './es';

export const LANGS = ['es'] as const;
export type Lang = (typeof LANGS)[number];
export const DEFAULT_LANG: Lang = 'es';

export const isLang = (v: unknown): v is Lang => v === 'es';

export function t(_lang: Lang = 'es'): Dict {
  return es;
}

export function getLang(_url: URL | string): Lang {
  return 'es';
}

/** Sustituye {clave} por su valor: fmt('Hola, {name}', { name: 'Ana' }). */
export function fmt(str: string, vars: Record<string, string | number>): string {
  return str.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

/** Parte un texto por un hueco {clave}, para meter en medio algo con marcado propio. */
export function around(str: string, key: string): [string, string] {
  const i = str.indexOf(`{${key}}`);
  return i < 0 ? [str, ''] : [str.slice(0, i), str.slice(i + key.length + 2)];
}

/** Con un solo idioma, las rutas no cambian. */
export function localize(path: string, _lang: Lang = 'es'): string {
  return path;
}
