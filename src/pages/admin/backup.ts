import type { APIRoute } from 'astro';
import { openAsBlob } from 'node:fs';
import path from 'node:path';
import { latestBackup } from '../../lib/server/backups';

export const prerender = false;

export const GET: APIRoute = async () => {
  const file = await latestBackup();
  if (!file) return new Response('Todavía no hay copia de seguridad.', { status: 404 });
  const blob = await openAsBlob(file);
  return new Response(blob, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${path.basename(file)}"`,
      'Content-Length': String(blob.size),
    },
  });
};
