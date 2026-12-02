#!/usr/bin/env node
// Socios de akorda: quién puede suscribir gente y enviar textos desde su web.
//
//   node scripts/member.mjs list
//   node scripts/member.mjs add <slug> "<Nombre>" <https://su-web>   # alta o clave nueva
//   node scripts/member.mjs revoke <slug>
//
// Trabaja sobre la base de datos de DATA_DIR (en producción, dentro del
// contenedor: `docker exec <contenedor> node scripts/member.mjs …`). La app
// tiene que haber arrancado al menos una vez para que exista la tabla.
// `add` escribe la clave en claro en la salida estándar UNA sola vez: guárdala
// en la web del socio (AKORDA_MEMBER_KEY) y en ~/.config/credentials/akorda/members/.
// Aquí solo queda su SHA-256 (igual que src/lib/server/members.ts).
import crypto from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = process.env.DATA_DIR ?? './.data';
const db = new DatabaseSync(path.join(dir, 'akorda.db'));
db.exec('PRAGMA busy_timeout = 5000');
const hasTable = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'members'`).get();
if (!hasTable) {
  console.error('No existe la tabla members: arranca la app una vez para aplicar las migraciones.');
  process.exit(1);
}

const [cmd, slug, name, site] = process.argv.slice(2);
const now = () => new Date().toISOString();

if (cmd === 'list') {
  for (const m of db.prepare('SELECT slug, name, site_url, created_at, revoked_at FROM members ORDER BY id').all()) {
    console.log(`${m.slug}\t${m.name}\t${m.site_url}\t${m.revoked_at ? `revocado ${m.revoked_at}` : 'activo'}`);
  }
} else if (cmd === 'add') {
  if (!/^[a-z0-9][a-z0-9-]{1,30}$/.test(slug ?? '') || !name || !site) {
    console.error('Uso: member.mjs add <slug> "<Nombre>" <https://su-web>');
    process.exit(1);
  }
  const u = new URL(site);
  if (!['https:', 'http:'].includes(u.protocol)) throw new Error('La web tiene que ser http(s).');
  const key = `akm_${slug}_${crypto.randomBytes(24).toString('base64url')}`;
  db.prepare(
    `INSERT INTO members (slug, name, site_url, key_hash, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(slug) DO UPDATE SET name = excluded.name, site_url = excluded.site_url,
       key_hash = excluded.key_hash, revoked_at = NULL`,
  ).run(slug, name.trim(), u.origin, crypto.createHash('sha256').update(key).digest('hex'), now());
  process.stdout.write(`${key}\n`);
} else if (cmd === 'revoke') {
  const res = db.prepare('UPDATE members SET revoked_at = ? WHERE slug = ? AND revoked_at IS NULL').run(now(), slug ?? '');
  console.log(res.changes ? `Revocada la clave de ${slug}.` : `No hay ningún socio activo «${slug}».`);
} else {
  console.error('Uso: member.mjs list | add <slug> "<Nombre>" <https://su-web> | revoke <slug>');
  process.exit(1);
}
