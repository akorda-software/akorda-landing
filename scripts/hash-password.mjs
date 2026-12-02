#!/usr/bin/env node
// Usage: node scripts/hash-password.mjs 'mi-contraseña'  → value for ADMIN_PASSWORD_HASH
import crypto from 'node:crypto';

const password = process.argv[2];
if (!password) {
  console.error('Uso: node scripts/hash-password.mjs <contraseña>');
  process.exit(1);
}
const salt = crypto.randomBytes(16);
const N = 2 ** 15, r = 8, p = 1;
const hash = crypto.scryptSync(password, salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 });
console.log(`scrypt$${N}$${r}$${p}$${salt.toString('base64url')}$${hash.toString('base64url')}`);
