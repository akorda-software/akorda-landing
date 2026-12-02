import { dailyBackup } from './backups';
import { getDb, now, tx } from './db';
import { getPost, type Post } from './posts';
import { getSubscriber } from './subscribers';
import { isPermanent, isThrottle, sendEmail, sendRate } from './email/ses';
import { renderIssueEmail } from './email/templates';
import { absoluteUrl } from './config';

export type Campaign = {
  id: number;
  post_id: number;
  subject: string;
  preheader: string;
  status: 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed';
  scheduled_at: string;
  started_at: string | null;
  finished_at: string | null;
  total: number;
  sent_count: number;
  failed_count: number;
  created_at: string;
  last_error: string | null;
};

export const unsubscribeUrl = (token: string) => absoluteUrl(`/newsletter/baja?t=${encodeURIComponent(token)}`);
export const oneClickUrl = (token: string) => absoluteUrl(`/api/unsubscribe?t=${encodeURIComponent(token)}`);

export function getCampaign(id: number) {
  return getDb().prepare('SELECT * FROM campaigns WHERE id = ?').get(id) as Campaign | undefined;
}
export function getCampaignForPost(postId: number) {
  return getDb().prepare(`SELECT * FROM campaigns WHERE post_id = ? AND (status <> 'cancelled' OR started_at IS NOT NULL)`).get(postId) as Campaign | undefined;
}
export function listCampaigns(limit = 20) {
  return getDb()
    .prepare(
      `SELECT c.*, p.title AS post_title, p.slug AS post_slug FROM campaigns c JOIN posts p ON p.id = c.post_id
       ORDER BY c.created_at DESC LIMIT ?`,
    )
    .all(limit) as (Campaign & { post_title: string; post_slug: string })[];
}

/**
 * Queue the newsletter for a post. Recipients are frozen when the campaign starts
 * sending (not at creation), so people who confirm before a scheduled send get it too.
 */
export function scheduleCampaign(postId: number, opts: { subject: string; preheader: string; at?: string }) {
  const existing = getCampaignForPost(postId);
  if (existing) throw new Error('Este artículo ya tiene un envío de newsletter.');
  const t = now();
  const res = getDb()
    .prepare(
      `INSERT INTO campaigns (post_id, subject, preheader, status, scheduled_at, created_at) VALUES (?, ?, ?, 'scheduled', ?, ?)`,
    )
    .run(postId, opts.subject, opts.preheader, opts.at ?? t, t);
  kickWorker();
  return getCampaign(Number(res.lastInsertRowid))!;
}

export function cancelCampaign(id: number) {
  getDb().prepare(`UPDATE campaigns SET status = 'cancelled', finished_at = ? WHERE id = ? AND status IN ('scheduled','sending')`).run(now(), id);
}

export function rescheduleCampaign(postId: number, at: string, subject: string, preheader: string) {
  getDb().prepare(`UPDATE campaigns SET scheduled_at = ?, subject=?, preheader=? WHERE post_id = ? AND status = 'scheduled'`).run(at, subject, preheader, postId);
}

function freezeRecipients(c: Campaign) {
  tx((db) => {
    const claimed = db.prepare(`UPDATE campaigns SET status='sending', started_at=? WHERE id=? AND status='scheduled' AND scheduled_at<=?`).run(now(), c.id, now());
    if (!claimed.changes) return;
    const recipients = db.prepare(`INSERT INTO deliveries (campaign_id, subscriber_id, consent_token)
      SELECT ?, id, token FROM subscribers WHERE status='active' AND confirmed_at IS NOT NULL`).run(c.id);
    db.prepare('UPDATE campaigns SET total=? WHERE id=?').run(recipients.changes, c.id);
  });
}

/* ------------------------------ worker ------------------------------ */

type WorkerState = { running: boolean; pending?: boolean; timer?: NodeJS.Timeout; };
const g = globalThis as { __kukapuWorker?: WorkerState };
const state: WorkerState = (g.__kukapuWorker ??= { running: false });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function startWorker() {
  if (state.timer) clearInterval(state.timer);

  state.timer = setInterval(() => void tick(), 30_000);
  state.timer.unref?.();
  setTimeout(() => void tick(), 2_000).unref?.();
}

export function kickWorker() {
  setTimeout(() => void tick(), 50);
}

async function tick() {
  if (state.running) {
    state.pending = true;
    return;
  }
  state.running = true;
  try {
    for (;;) {
      const c = getDb()
        .prepare(
          `SELECT c.* FROM campaigns c JOIN posts p ON p.id=c.post_id
           WHERE p.status='published' AND p.published_at<=? AND
           (c.status='sending' OR (c.status='scheduled' AND c.scheduled_at<=?))
           ORDER BY c.scheduled_at LIMIT 1`,
        )
        .get(now(), now()) as Campaign | undefined;
      if (!c) break;
      const post = getPost(c.post_id);
      if (c.status === 'scheduled') freezeRecipients(c);
      const started = getCampaign(c.id);
      if (started?.status === 'sending' && post) await runCampaign(started, post);
    }
    await dailyBackup();
  } catch (err) {
    console.error('[newsletter] worker error', err);
  } finally {
    state.running = false;
    if (state.pending) {
      state.pending = false;
      kickWorker();
    }
  }
}

async function runCampaign(c: Campaign, post: Post) {
  const rate = await sendRate();
  if (!Number.isFinite(rate) || rate <= 0) throw new Error('Cuota de SES no disponible.');
  const interval = Math.ceil(1000 / rate);
  const placeholder = crypto.randomUUID();
  let base;
  try {
    base = await renderIssueEmail(post, { subject: c.subject, preheader: c.preheader, unsubscribeUrl: placeholder });
  } catch (error) {
    getDb().prepare("UPDATE campaigns SET status='failed', last_error=?, finished_at=? WHERE id=? AND status='sending'")
      .run(String(error).slice(0, 500), now(), c.id);
    return;
  }
  const db = getDb();
  let consecutiveFailures = 0;
  for (;;) {
    const claim = tx(() => {
      const eligible = db.prepare(`SELECT 1 FROM campaigns c JOIN posts p ON p.id=c.post_id
        WHERE c.id=? AND c.created_at=? AND c.started_at=? AND c.status='sending'
        AND p.status='published' AND p.published_at<=?`).get(c.id, c.created_at, c.started_at, now());
      if (!eligible) return;
      const t = Date.now();
      const d = db.prepare(`SELECT id, subscriber_id, consent_token, attempts FROM deliveries
        WHERE campaign_id=? AND status='pending' ORDER BY id LIMIT 1`).get(c.id);
      if (!d) {
        const inflight = db.prepare('SELECT MAX(wait_until) AS until FROM deliveries WHERE campaign_id=?').get(c.id)!;
        if (Number(inflight.until) > t) return { wait: 500 };
        db.prepare(`UPDATE campaigns SET status=CASE WHEN failed_count>0 THEN 'failed' ELSE 'sent' END, finished_at=? WHERE id=?`).run(now(), c.id);
        return;
      }
      const sub = getSubscriber(Number(d.subscriber_id));
      if (!sub || sub.status !== 'active' || !sub.confirmed_at || sub.token !== d.consent_token) {
        db.prepare("UPDATE deliveries SET status='skipped' WHERE id=?").run(d.id);
        return { wait: 0 };
      }
      const clock = db.prepare('SELECT next_ms FROM send_clock WHERE id=1').get()!;
      if (Number(clock.next_ms) > t) return { wait: Math.min(Number(clock.next_ms)-t, 1000) };
      const key = crypto.randomUUID();
      const uncertain = 'Entrega sin confirmar; no se reintentará automáticamente.';
      db.prepare('UPDATE send_clock SET next_ms=? WHERE id=1').run(t + interval);
      db.prepare(`UPDATE deliveries SET status='failed', attempts=attempts+1, dispatch_key=?, wait_until=?, retryable=0, error=? WHERE id=?`)
        .run(key, t + 120000, uncertain, d.id);
      db.prepare('UPDATE campaigns SET failed_count=failed_count+1, last_error=? WHERE id=?').run(uncertain, c.id);
      return { key, sub, attempts: Number(d.attempts) + 1 };
    });
    if (!claim) return;
    if ('wait' in claim) {
      if (claim.wait) await sleep(claim.wait);
      continue;
    }
    const { sub, key, attempts } = claim;
    let messageId: string;
    try {
      messageId = await sendEmail({
        to: sub.email, subject: c.subject,
        html: base.html.replaceAll(placeholder, unsubscribeUrl(sub.token)),
        text: base.text.replaceAll(placeholder, unsubscribeUrl(sub.token)),
        unsubscribeUrl: oneClickUrl(sub.token), tags: { campaign: String(c.id), kind: 'issue' },
      });
    } catch (err) {
      const msg = String(err).slice(0, 500);
      if (!isThrottle(err)) consecutiveFailures++;
      tx(() => {
        const throttle = isThrottle(err);
        const pending = throttle && attempts < 5;
        if (throttle) db.prepare('UPDATE send_clock SET next_ms=MAX(next_ms, ?) WHERE id=1').run(Date.now()+2000*attempts);
        const updated = db.prepare('UPDATE deliveries SET status=?, retryable=?, error=?, wait_until=0 WHERE dispatch_key=?')
          .run(pending ? 'pending' : 'failed', Number(throttle || isPermanent(err)), msg, key);
        if (updated.changes) db.prepare('UPDATE campaigns SET failed_count=failed_count-?, last_error=? WHERE id=?').run(Number(pending), msg, c.id);
        if (consecutiveFailures >= 20) db.prepare("UPDATE campaigns SET status='failed', finished_at=? WHERE id=? AND status='sending'").run(now(), c.id);
      });
      continue;
    }
    consecutiveFailures = 0;
    tx(() => {
      const updated = db.prepare("UPDATE deliveries SET status='sent', message_id=?, sent_at=?, error=NULL, wait_until=0 WHERE dispatch_key=?")
        .run(messageId, now(), key);
      if (updated.changes) db.prepare('UPDATE campaigns SET sent_count=sent_count+1, failed_count=failed_count-1, last_error=CASE WHEN failed_count=1 THEN NULL ELSE last_error END WHERE id=?').run(c.id);
    });
  }
}

export function retryCampaign(id: number) {
  tx((db) => {
    if (getCampaign(id)?.status !== 'failed') return;
    const reset = db.prepare(`UPDATE deliveries SET status='pending', attempts=0, dispatch_key=NULL, retryable=0
      WHERE campaign_id=? AND status='failed' AND retryable=1`).run(id);
    const remaining = db.prepare("SELECT 1 FROM deliveries WHERE campaign_id=? AND status='pending' LIMIT 1").get(id);
    if (remaining) db.prepare(`UPDATE campaigns SET status='sending', failed_count=failed_count-?, finished_at=NULL WHERE id=?`).run(reset.changes, id);
  });
  kickWorker();
}
