import crypto from 'node:crypto';
import { getDb, now, tx } from './db';

export type SubscriberStatus = 'pending' | 'active' | 'unsubscribed' | 'bounced' | 'complained';

export type Subscriber = {
  id: number;
  email: string;
  name: string | null;
  status: SubscriberStatus;
  token: string;
  source: string | null;
  created_at: string;
  confirm_sent_at: string | null;
  confirmed_at: string | null;
  unsubscribed_at: string | null;
  welcome_sent_at: string | null;
  note: string | null;
};

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i;

export function normalizeEmail(raw: string): string | null {
  const email = String(raw || '').trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}

export const newToken = () => crypto.randomBytes(24).toString('base64url');

export function getByEmail(email: string) {
  return getDb().prepare('SELECT * FROM subscribers WHERE email = ?').get(email) as Subscriber | undefined;
}
export function getByToken(token: string) {
  if (!token || token.length < 20) return undefined;
  return getDb().prepare('SELECT * FROM subscribers WHERE token = ?').get(token) as Subscriber | undefined;
}
export function getSubscriber(id: number) {
  return getDb().prepare('SELECT * FROM subscribers WHERE id = ?').get(id) as Subscriber | undefined;
}

/**
 * Register a sign-up. Returns the subscriber and whether a confirmation email should go out.
 * Never reveals whether the address was already on the list.
 */
export function upsertPending(email: string, name: string | null, source: string): { sub: Subscriber; sendConfirm: boolean } {
  return tx((db) => {
    const existing = getByEmail(email);
    const t = now();
    if (!existing) {
      db.prepare(
        `INSERT INTO subscribers (email, name, status, token, source, created_at, confirm_sent_at) VALUES (?, ?, 'pending', ?, ?, ?, ?)`,
      ).run(email, name, newToken(), source, t, t);
      return { sub: getByEmail(email)!, sendConfirm: true };
    }
    if (existing.status === 'active' || existing.status === 'bounced' || existing.status === 'complained') {
      return { sub: existing, sendConfirm: false };
    }
    if (existing.status === 'unsubscribed') {
      db.prepare(`UPDATE subscribers SET status = 'pending', token=?, confirmed_at=NULL, welcome_sent_at=NULL, confirm_sent_at=?, name = COALESCE(?, name), source = ? WHERE id = ?`).run(newToken(), t, name, source, existing.id);
      return { sub: getSubscriber(existing.id)!, sendConfirm: true };
    }
    // pending: resend at most every 10 minutes
    const last = existing.confirm_sent_at ? Date.parse(existing.confirm_sent_at) : 0;
    if (name && !existing.name) db.prepare('UPDATE subscribers SET name = ? WHERE id = ?').run(name, existing.id);
    const sendConfirm = Date.now() - last > 10 * 60_000;
    if (sendConfirm) db.prepare('UPDATE subscribers SET confirm_sent_at=? WHERE id=?').run(t, existing.id);
    return { sub: existing, sendConfirm };
  });
}

export function confirm(sub: Subscriber): Subscriber {
  if (sub.status === 'pending') {
    getDb()
      .prepare(`UPDATE subscribers SET status = 'active', confirmed_at = ?, unsubscribed_at = NULL WHERE id = ? AND token=? AND status='pending'`)
      .run(now(), sub.id, sub.token);
  }
  return getSubscriber(sub.id)!;
}

export function claimWelcome(id: number) {
  return getDb().prepare("UPDATE subscribers SET welcome_sent_at=? WHERE id=? AND status='active' AND confirmed_at IS NOT NULL AND welcome_sent_at IS NULL").run(now(), id).changes > 0;
}

export function unsubscribe(sub: Subscriber, reason = 'link') {
  if (sub.status === 'unsubscribed') return;
  getDb()
    .prepare(`UPDATE subscribers SET status = 'unsubscribed', unsubscribed_at = ?, note = ? WHERE id = ? AND token=? AND status IN ('active','pending')`)
    .run(now(), reason, sub.id, sub.token);
}

export function setStatus(id: number, status: 'bounced' | 'complained', note?: string) {
  getDb().prepare('UPDATE subscribers SET status = ?, note = COALESCE(?, note) WHERE id = ?').run(status, note ?? null, id);
}

export function deleteSubscriber(id: number) {
  tx((db) => {
    db.prepare('DELETE FROM email_events WHERE email=(SELECT email FROM subscribers WHERE id=?) COLLATE NOCASE').run(id);
    db.prepare('DELETE FROM subscribers WHERE id=?').run(id);
  });
}

export function stats() {
  const rows = getDb().prepare('SELECT status, COUNT(*) AS n FROM subscribers GROUP BY status').all() as { status: SubscriberStatus; n: number }[];
  const out: Record<SubscriberStatus, number> = { pending: 0, active: 0, unsubscribed: 0, bounced: 0, complained: 0 };
  for (const r of rows) out[r.status] = r.n;
  const last30 = (getDb()
    .prepare(`SELECT COUNT(*) AS n FROM subscribers WHERE status = 'active' AND confirmed_at >= ?`)
    .get(new Date(Date.now() - 30 * 86400_000).toISOString()) as { n: number }).n;
  return { ...out, last30 };
}

export function listSubscribers(opts: { status?: string; q?: string; limit?: number; offset?: number } = {}) {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (opts.status) {
    where.push('status = ?');
    params.push(opts.status);
  }
  if (opts.q) {
    where.push('(email LIKE ? OR name LIKE ?)');
    params.push(`%${opts.q}%`, `%${opts.q}%`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (getDb().prepare(`SELECT COUNT(*) AS n FROM subscribers ${clause}`).get(...params) as { n: number }).n;
  const rows = getDb()
    .prepare(`SELECT * FROM subscribers ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...params, opts.limit ?? 100, opts.offset ?? 0) as Subscriber[];
  return { total, rows };
}

export function activeSubscriberIds(): number[] {
  return (getDb().prepare(`SELECT id FROM subscribers WHERE status = 'active'`).all() as { id: number }[]).map((r) => r.id);
}

/** Import already-consented addresses (e.g. a Substack export). */
export function importActive(emails: string[], source: string) {
  const db = getDb();
  let added = 0;
  let skipped = 0;
  const t = now();
  const insert = db.prepare(
    `INSERT INTO subscribers (email, status, token, source, created_at, confirmed_at, welcome_sent_at)
     VALUES (?, 'active', ?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING`,
  );
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const raw of emails) {
      const email = normalizeEmail(raw);
      if (!email) {
        skipped++;
        continue;
      }
      const r = insert.run(email, newToken(), source, t, t, t);
      if (r.changes) added++;
      else skipped++;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { added, skipped };
}
