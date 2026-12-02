// Sin imports de Astro: lo usa también content.config.ts.
import { t, type Lang } from '../i18n';
export const categories = [
  { slug: 'emprender', label: 'Emprender' },
  { slug: 'desarrollo', label: 'Desarrollo' },
  { slug: 'ia', label: 'IA' },
  { slug: 'automatizacion', label: 'Automatización' },
  { slug: 'productividad', label: 'Productividad' },
  { slug: 'casos-de-uso', label: 'Casos de uso' },
] as const;

export type CategorySlug = (typeof categories)[number]['slug'];

export const categorySlugs = categories.map((c) => c.slug) as [CategorySlug, ...CategorySlug[]];

export const categoryLabel = (slug: string, lang: Lang = 'es') =>
  (t(lang).categories as Record<string, string>)[slug] ?? categories.find((c) => c.slug === slug)?.label ?? slug;

/** La categoría dentro de una frase: en minúscula, salvo siglas («IA», «AI»). */
export const categoryInline = (label: string) => (label === label.toUpperCase() ? label : label.toLowerCase());
