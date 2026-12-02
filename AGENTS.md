# Guía para agentes — akorda.es

Web de akorda (cooperativa de software de Albert y Óscar) y **dueña de la newsletter única**.
Las webs personales (kukapu.dev, oscar.akorda.es) publican sus textos y suscriben lectores a
través de la [API de socios](docs/socios-api.md).

## Qué es

- Astro 7 en modo servidor (`@astrojs/node` standalone), Tailwind 4. Las páginas de
  presentación y legales van prerenderizadas (`export const prerender = true`); blog,
  newsletter, admin y API salen de la base de datos en cada petición.
- SQLite con `node:sqlite` en `DATA_DIR` (`/data` en producción, volumen `akorda-data`).
- Correo con Amazon SES v2 (eu-west-1); rebotes y quejas llegan por SNS a `/api/ses/events`.
- El motor de la newsletter es el mismo que tenía kukapu.dev (`src/lib/server/**`), más la
  tabla `members` y los campos `author_*`, `canonical_url` y `member_ref` en `posts`.
- Despliegue: Dokploy de NiPoGi, `push a master = despliegue automático`. No hagas push sin
  que Albert lo haya pedido.

## Comandos

```sh
bun install
bun run dev            # astro dev (lee .env)
bun run build          # tiene que pasar antes de cada commit
bun run test           # node --test: motor de envío, copias y API de socios
bun run hash-password 'contraseña'
bun run member list    # socios (ver docs/socios-api.md)
```

Sin claves de AWS en local, los correos no salen: se escriben en el log como `[email:dev] …`.
En local (sin `NODE_ENV=production`) los formularios solo aceptan el origen `http://localhost:<puerto>`.

## Reglas

- `git add <rutas>`, nunca `-A`. Sin `reset`, `stash`, `rebase` ni `checkout --`.
  Commits pequeños, en inglés. Interfaz y documentación, en español.
- Lógica de envío (`campaigns.ts`, `newsletter.ts`, `ses.ts`, `api/members/**`): cada texto
  se envía como mucho una vez por suscriptor y solo a direcciones confirmadas.
- Colores: tokens de `src/styles/tokens.css` (los usan la web, el admin y, por
  `email/theme.ts`, los correos). Fuentes y marca: `src/lib/brand.ts`.
- Secretos nunca en el repo. Credenciales de producción: `~/.config/credentials/akorda/`
  (`admin/`, `ses/`, `members/`).
- Nunca envíes correos reales, despliegues ni toques DNS/AWS/Dokploy sin permiso explícito.
