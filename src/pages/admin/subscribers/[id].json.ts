import type { APIRoute } from 'astro';
import { tx } from '../../../lib/server/db';

export const prerender = false;

export const GET: APIRoute = ({ params }) => tx((db) => {
  const id = Number(params.id);
  if (!Number.isSafeInteger(id)) return new Response('No encontrado', { status: 404 });
  const subscriber = db.prepare(`SELECT email, name, status, source, created_at, confirm_sent_at,
    confirmed_at, unsubscribed_at, welcome_sent_at, note FROM subscribers WHERE id=?`).get(id);
  if (!subscriber) return new Response('No encontrado', { status: 404 });
  const deliveries = db.prepare(`SELECT c.subject, d.status, d.attempts, d.message_id, d.sent_at
    FROM deliveries d JOIN campaigns c ON c.id=d.campaign_id WHERE d.subscriber_id=? ORDER BY d.id`).all(id);
  const events = db.prepare(`SELECT type, message_id, detail, created_at FROM email_events
    WHERE email=? COLLATE NOCASE ORDER BY id`).all(subscriber.email);
  return Response.json({ subscriber, deliveries, events }, {
    headers: { 'Content-Disposition': `attachment; filename="suscriptor-${id}.json"` },
  });
});
