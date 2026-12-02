// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import tailwindcss from '@tailwindcss/vite';

// Modo servidor: el blog, la newsletter y /admin leen SQLite en cada petición.
// Las páginas que no cambian (inicio, servicios, legales…) se prerenderizan.
export default defineConfig({
  site: 'https://akorda.es',
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  // Los orígenes se comprueban en src/middleware.ts: los avisos de SNS, la baja en
  // un clic (RFC 8058) y las webs de los socios hacen POST desde otros orígenes.
  security: { checkOrigin: false },
  markdown: {
    shikiConfig: { theme: 'github-dark-dimmed' },
  },
  vite: {
    plugins: [tailwindcss()],
    ssr: { external: ['sharp'] },
  },
});
