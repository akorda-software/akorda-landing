import { FONTS } from '../../brand';

/** Paleta de los correos: la de tokens.css (claro y oscuro), ajustada a los clientes de correo. */
export const C = {
  bg: '#edf1f7',
  paper: '#ffffff',
  paperRecessed: '#f2f5fa',
  ink: '#0c1526',
  inkSoft: '#42536c',
  inkFaint: '#6b778b',
  line: '#d9e0ec',
  lineStrong: '#c2cbdb',
  accent: '#1f4fd8',
  accentText: '#1a44bd',
  accentTint: '#e0e8fa',
  akorda: '#1f4fd8',
  code: '#f2f5fa',
  codeHead: '#e6ebf4',
};

export const D = {
  bg: '#060607',
  paper: '#111115',
  paperRecessed: '#0a0a0d',
  ink: '#f2f6fc',
  inkSoft: '#bdc3d1',
  inkFaint: '#8f95a3',
  line: '#202027',
  lineStrong: '#30303a',
  accent: '#6f9dff',
  accentText: '#8fb3ff',
  akorda: '#6f9dff',
  code: '#0b0b10',
  codeHead: '#08080c',
};

export const FONT_URL = FONTS.googleUrl;

export const F = {
  sans: `'${FONTS.display}','Helvetica Neue',Helvetica,Arial,sans-serif`,
  serif: `'${FONTS.serif}','Helvetica Neue',Helvetica,Arial,sans-serif`,
  mono: `'${FONTS.mono}',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace`,
};
