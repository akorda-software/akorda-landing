# akorda.es

Web de [akorda](https://akorda.es), cooperativa de software de Valencia, y su newsletter.

- Páginas de presentación: `src/pages/*.astro` (prerenderizadas).
- Blog `/blog`: índice de los textos de los socios (enlazan al original) y de los propios.
- Newsletter `/newsletter`: una sola lista con doble confirmación; se escribe desde
  `/admin` o desde las webs de los socios por la [API de socios](docs/socios-api.md).
  Los textos de los socios se editan en su web; en `/admin` se pueden revisar, mandarse una
  prueba (`ADMIN_EMAIL` por defecto) y cancelar o detener su envío.
- Los textos escritos en `/admin` llevan firma (Ajustes → Firma: uno, otro o los dos). Viven
  en akorda.es y aparecen también en el blog de quien firma, que los lee de
  `GET /api/members/feed`.
- Suscriptores en `/admin/subscribers`: paginados en el servidor (20 por página; 50 o 100 a
  elegir), con filtro por estado y búsqueda. Nunca se carga la lista entera; para eso está
  «Exportar CSV».

```sh
cp .env.example .env
bun install
bun run dev
```

Más detalle para trabajar en el repo: [AGENTS.md](AGENTS.md).
