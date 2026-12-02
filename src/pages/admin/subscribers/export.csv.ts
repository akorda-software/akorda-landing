import type { APIRoute } from 'astro';
import { getDb } from '../../../lib/server/db';

export const prerender = false;

export const GET: APIRoute = () => {
  const rows = getDb()
    .prepare('SELECT email, name, status, source, created_at, confirmed_at, unsubscribed_at FROM subscribers ORDER BY created_at')
    .all() as Record<string, string | null>[];
  const cols = ['email', 'name', 'status', 'source', 'created_at', 'confirmed_at', 'unsubscribed_at'];
  const cell = (v: string | null) => {
    const s = /^\s*[=+@-]|^[\t\r\n]/.test(v ?? '') ? "'" + v : v ?? '';
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
  const date = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="akorda-suscriptores-${date}.csv"`,
    },
  });
};
