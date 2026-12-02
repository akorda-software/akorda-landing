#!/usr/bin/env node
// Change the production /admin password without ever printing it.
//
//   1. Put the new password in ~/.config/credentials/akorda/admin/admin.env as
//      ADMIN_PASSWORD=...   (one line, no quotes)
//   2. ai run -- node scripts/admin-password.mjs
//
// It hashes the password (same format as src/lib/server/auth.ts), writes the hash
// back to that file, uploads it to Dokploy byte for byte (no shell expansion of
// the `$` in the hash), checks it was stored intact and triggers a redeploy.
// Needs DOKPLOY_NIPOGI_URL and DOKPLOY_NIPOGI_API_KEY in the environment.
import fs from 'node:fs';
import crypto from 'node:crypto';

const FILE = process.env.ADMIN_CREDENTIALS_FILE ?? `${process.env.HOME}/.config/credentials/akorda/admin/admin.env`;
const APP_ID = process.env.DOKPLOY_APP_ID ?? '__SET_DOKPLOY_APP_ID__'; // akorda-web on NiPoGi (set DOKPLOY_APP_ID)
const base = process.env.DOKPLOY_NIPOGI_URL;
const key = process.env.DOKPLOY_NIPOGI_API_KEY;
if (!base || !key) {
  console.error('Faltan DOKPLOY_NIPOGI_URL / DOKPLOY_NIPOGI_API_KEY (lánzalo con `ai run -- …`).');
  process.exit(1);
}

const text = fs.readFileSync(FILE, 'utf8');
const line = text.split('\n').find((l) => l.startsWith('ADMIN_PASSWORD='));
const password = line?.slice('ADMIN_PASSWORD='.length) ?? '';
if (!password) {
  console.error(`No hay ADMIN_PASSWORD en ${FILE}.`);
  process.exit(1);
}

const salt = crypto.randomBytes(16);
const N = 2 ** 15, r = 8, p = 1;
const derived = crypto.scryptSync(password, salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 });
const hash = `scrypt$${N}$${r}$${p}$${salt.toString('base64url')}$${derived.toString('base64url')}`;

const lines = text.split('\n');
const i = lines.findIndex((l) => l.startsWith('ADMIN_PASSWORD_HASH='));
if (i >= 0) lines[i] = `ADMIN_PASSWORD_HASH='${hash}'`;
else lines.push(`ADMIN_PASSWORD_HASH='${hash}'`);
fs.writeFileSync(FILE, lines.join('\n'), { mode: 0o600 });

const headers = { 'x-api-key': key, 'Content-Type': 'application/json' };
const api = (path, body) =>
  fetch(`${base.replace(/\/$/, '')}/api/${path}`, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });

const app = await (await api(`application.one?applicationId=${APP_ID}`)).json();
const env = app.env
  .split('\n')
  .filter((l) => !l.startsWith('ADMIN_PASSWORD_HASH='))
  .concat(`ADMIN_PASSWORD_HASH=${hash}`)
  .join('\n');
const saved = await api('application.saveEnvironment', {
  applicationId: APP_ID,
  env,
  buildArgs: app.buildArgs ?? '',
  buildSecrets: app.buildSecrets ?? '',
  createEnvFile: app.createEnvFile ?? true,
});
if (!saved.ok) {
  console.error('Dokploy rechazó las variables:', saved.status);
  process.exit(1);
}
const after = await (await api(`application.one?applicationId=${APP_ID}`)).json();
if (!after.env.split('\n').includes(`ADMIN_PASSWORD_HASH=${hash}`)) {
  console.error('El hash no se guardó intacto en Dokploy. No se redespliega.');
  process.exit(1);
}
await api('application.redeploy', { applicationId: APP_ID });
console.log('Hash actualizado en el archivo de credenciales y en Dokploy. Redespliegue lanzado (1-2 min).');
