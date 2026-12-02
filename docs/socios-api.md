# API de socios

La newsletter es una sola, la de akorda. Albert (kukapu.dev) y Óscar (oscar.akorda.es)
escriben y publican en su propia web; su web habla con akorda.es por esta API para
suscribir lectores y para enviar sus textos. akorda guarda la lista, envía los correos y
muestra en `/blog` un índice que enlaza a los originales.

## Claves

Cada socio tiene una clave `akm_<slug>_<aleatorio>`. akorda solo guarda su SHA-256.
Se gestiona con `scripts/member.mjs` sobre la base de datos de producción:

```sh
# dentro del contenedor de akorda.es en el Dokploy de NiPoGi
node scripts/member.mjs list
node scripts/member.mjs add oscar "Óscar" https://oscar.akorda.es   # alta o clave nueva
node scripts/member.mjs revoke oscar
```

`add` imprime la clave **una vez**. Va a:

- la variable `AKORDA_MEMBER_KEY` de la app del socio en Dokploy;
- `~/.config/credentials/akorda/members/<slug>.env` (0600), fuera de Git.

Volver a hacer `add` con el mismo slug cambia la clave y anula la anterior. La web
registrada (`site_url`) es la única desde la que ese socio puede firmar textos.

Todas las llamadas llevan `Authorization: Bearer <clave>` y JSON.

## Suscribir

`POST /api/members/subscribe`

```json
{ "email": "lectora@example.org", "source": "/blog/un-texto" }
```

Da de alta en la lista de akorda con doble confirmación: el correo de confirmación sale de
akorda y la persona confirma en `akorda.es/newsletter/confirmar`. El origen queda como
`<slug>:<source>`. Respuesta: `{ ok: true }` o `{ ok: false, error }` (400/401/413/429).
La web del socio es quien filtra bots (honeypot, tiempo mínimo) y limita por IP; akorda
limita a 300 altas por hora y socio.

## Textos

`POST /api/members/issues` crea o actualiza; es idempotente por `ref`.

```json
{
  "ref": "17",                      // id estable del texto en la web del socio
  "url": "https://oscar.akorda.es/blog/mi-texto",   // original: tiene que ser de su web
  "title": "…", "description": "…", "body_md": "…",
  "cover_url": "/media/portada.webp", "cover_alt": "…",
  "category": "desarrollo", "tags": ["elixir"],
  "published_at": "2026-12-03T08:00:00Z",   // futuro = programado
  "send": true,                     // enviarlo por la newsletter (en published_at)
  "subject": "…", "preheader": "…"  // opcionales
}
```

- Los enlaces e imágenes relativos del Markdown (`/media/…`) se reescriben contra la web
  del socio.
- `send: true` programa el envío para `published_at`. Si ya había uno programado, se
  reprograma; si ya salió, **no se repite** (respuesta con `warning`).
- `send: false` cancela un envío que aún no ha empezado.
- Sin `send` es una edición: no crea ni cancela envíos; si había uno programado, lo mueve
  a la nueva `published_at`.
- Mientras un envío está en marcha, el texto queda congelado: `409`.

`POST /api/members/preview` recibe el mismo JSON y devuelve el HTML del correo tal y como
lo enviaría akorda, sin guardar nada.

`GET /api/members/issues?ref=17` devuelve el estado del texto y de su envío.

`DELETE /api/members/issues?ref=17` lo retira del blog de akorda y cancela un envío
programado (`409` si se está enviando).

Respuesta común:

```json
{ "ok": true,
  "post": { "id": 3, "slug": "…", "status": "published", "published_at": "…", "issue_number": 3, "url": "https://…" },
  "campaign": { "status": "scheduled", "scheduled_at": "…", "started_at": null, "total": 0, "sent": 0, "failed": 0,
                "subject": "…", "preheader": "…", "last_error": null },
  "subscribers": 42 }   // suscriptores confirmados de la lista de akorda
```

## Textos escritos en akorda

Desde el editor de akorda (Ajustes → Firma) se elige quién firma cada texto: uno, otro o
varios socios. Un texto nuevo sale marcado con todos; sin nadie marcado, firma akorda.

Estos textos viven en `akorda.es/blog/<slug>`: allí se leen enteros y desde allí sale el
correo. Las webs de los socios no los copian: los listan enlazando a akorda.

`GET /api/members/feed?limit=50` devuelve los que firma el socio de la clave, ya
publicados (los programados no salen hasta su fecha), del más nuevo al más antiguo:

```json
{ "ok": true,
  "posts": [
    { "slug": "…", "title": "…", "description": "…",
      "url": "https://akorda.es/blog/…",
      "published_at": "…", "updated_at": "…", "reading_minutes": 6,
      "category": "emprender", "issue_number": 12,
      "cover_url": "https://akorda.es/media/…", "cover_alt": "…",
      "signed_by": "Albert y Óscar",   // tal y como firma el texto
      "coauthors": ["Óscar"] }          // con quién lo firma, sin contar al socio de la clave
  ] }
```

Los textos que escribe cada socio en su web no salen aquí: ya los tiene.

## Garantías que no se tocan

- Cada texto sale como mucho una vez a cada suscriptor, y solo a direcciones confirmadas.
  Las campañas de los socios usan la misma maquinaria que las propias (`campaigns.ts`).
- El admin de akorda ve los textos de los socios en solo lectura: se editan en su web.
  Sí puede cancelar un envío desde el escritorio en una emergencia, y mandarse una prueba.
