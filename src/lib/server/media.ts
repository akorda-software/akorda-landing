import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { mediaDir } from './config';

const MAX_BYTES = 15 * 1024 * 1024;
const MAX_WIDTH = 1800;
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif']);

export const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

/**
 * Store an uploaded image. Everything except GIFs is resized to ≤1800px and
 * re-encoded as JPEG (photos) or PNG (with transparency) so it also works in email clients.
 */
export async function saveUpload(file: File): Promise<{ url: string; width?: number; height?: number }> {
  if (!ALLOWED.has(file.type)) throw new Error(`Formato no admitido (${file.type || 'desconocido'}).`);
  if (file.size > MAX_BYTES) throw new Error('La imagen pesa más de 15 MB.');

  const input = Buffer.from(await file.arrayBuffer());
  const base = (path.parse(file.name).name || 'imagen')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'imagen';
  const id = crypto.randomBytes(4).toString('hex');
  const month = new Date().toISOString().slice(0, 7);
  const dir = path.join(mediaDir(), month);
  await fs.mkdir(dir, { recursive: true });

  const img = sharp(input, { limitInputPixels: 40_000_000 }).rotate();
  const meta = await img.metadata();
  if (!['jpeg', 'png', 'webp', 'gif', 'heif'].includes(meta.format ?? '')) throw new Error('Formato de imagen no admitido.');
  if (meta.format === 'gif') {
    const name = `${base}-${id}.gif`;
    await sharp(input, { animated: true, limitInputPixels: 40_000_000 }).gif().toFile(path.join(dir, name));
    return { url: `/media/${month}/${name}` };
  }
  const resized = img.resize({ width: MAX_WIDTH, height: MAX_WIDTH, fit: 'inside', withoutEnlargement: true });
  const transparent = meta.hasAlpha && file.type !== 'image/jpeg';
  const name = `${base}-${id}.${transparent ? 'png' : 'jpg'}`;
  const out = transparent
    ? await resized.png({ compressionLevel: 9, palette: true }).toBuffer({ resolveWithObject: true })
    : await resized.flatten({ background: '#ffffff' }).jpeg({ quality: 82, mozjpeg: true }).toBuffer({ resolveWithObject: true });
  await fs.writeFile(path.join(dir, name), out.data);
  return { url: `/media/${month}/${name}`, width: out.info.width, height: out.info.height };
}

/** Resolve /media/<path> safely inside the media dir. */
export async function resolveMedia(rel: string): Promise<string | null> {
  const root = await fs.realpath(mediaDir()).catch(() => null);
  if (!root || !/^\d{4}-\d{2}\/[a-z0-9-]+\.(jpg|png|gif|webp)$/.test(rel)) return null;
  const full = await fs.realpath(path.join(root, rel)).catch(() => null);
  if (!full) return null;
  if (!full.startsWith(root + path.sep)) return null;
  return full;
}
