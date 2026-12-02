import { BRAND } from './brand';
import { fmt, t, type Lang } from '../i18n';

export { categories, categorySlugs, categoryLabel, type CategorySlug } from './categories';

export const SITE = {
  name: BRAND.wordmark,
  url: 'https://akorda.es',
  author: 'akorda',
  email: 'hola@akorda.es',
  newsletterPitch: t('es').subscribe.pitch,
};

export function formatDate(date: string | Date, style: 'long' | 'short' = 'long', lang: Lang = 'es') {
  return new Date(date).toLocaleDateString(t(lang).meta.dateLocale, {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: style === 'long' ? 'long' : 'short',
    day: 'numeric',
  });
}

/** Nº de entrega con tres cifras: 7 → "N.º 007". */
export const issueLabel = (n: number | null | undefined, lang: Lang = 'es') =>
  n ? fmt(t(lang).posts.issue, { n: String(n).padStart(3, '0') }) : '';

/** Etiqueta honesta de longitud: nota / ensayo / tocho. */
export function lengthLabel(minutes: number, lang: Lang = 'es') {
  const level = minutes <= 5 ? 1 : minutes <= 10 ? 2 : minutes <= 18 ? 3 : minutes <= 28 ? 4 : 5;
  return { label: t(lang).posts.lengths[level - 1], level };
}
