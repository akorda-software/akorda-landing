import crypto from 'node:crypto';
import { config } from './config';
import { getDb, now, tx } from './db';
import { getByEmail, setStatus } from './subscribers';

/**
 * Amazon SNS → SES bounce/complaint events.
 * Messages are verified against the AWS signing certificate before use.
 */

type SnsMessage = {
  Type: 'SubscriptionConfirmation' | 'Notification' | 'UnsubscribeConfirmation';
  MessageId: string;
  TopicArn: string;
  Subject?: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: '1' | '2';
  Signature: string;
  SigningCertURL: string;
  SubscribeURL?: string;
  Token?: string;
};

const certCache = new Map<string, { pem: string; expires: number }>();

function isAwsUrl(raw: string, certificate = false) {
  try {
    const u = new URL(raw);
    if (u.origin !== `https://sns.${config.ses.region}.amazonaws.com` || u.username || u.password || u.hash) return false;
    return certificate ? !u.search && /^\/SimpleNotificationService-[a-f0-9]+\.pem$/.test(u.pathname)
      : u.pathname === '/' && u.searchParams.get('Action') === 'ConfirmSubscription' && u.searchParams.get('TopicArn') === config.ses.eventsTopicArn;
  } catch {
    return false;
  }
}

function stringToSign(m: SnsMessage): string {
  const keys =
    m.Type === 'Notification'
      ? ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type']
      : ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];
  return keys
    .filter((k) => (m as Record<string, unknown>)[k] !== undefined)
    .map((k) => `${k}\n${(m as Record<string, unknown>)[k]}\n`)
    .join('');
}

export async function verifySns(m: SnsMessage): Promise<boolean> {
  if (!config.ses.eventsTopicArn || m?.TopicArn !== config.ses.eventsTopicArn) return false;
  if (!['1', '2'].includes(m.SignatureVersion) || !['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation'].includes(m.Type)) return false;
  if (![m.MessageId, m.Message, m.Timestamp, m.Signature].every(v => typeof v === 'string' && v.length > 0)) return false;
  if (m.Subject !== undefined && typeof m.Subject !== 'string') return false;
  if (m.Type !== 'Notification' && (!m.Token || !m.SubscribeURL || !isAwsUrl(m.SubscribeURL))) return false;
  if (!isAwsUrl(m.SigningCertURL, true)) return false;
  let cached = certCache.get(m.SigningCertURL);
  if (!cached || cached.expires <= Date.now()) {
    const res = await fetch(m.SigningCertURL, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!res.ok) return false;
    const pem = await res.text();
    const cert = new crypto.X509Certificate(pem);
    const expires = Date.parse(cert.validTo);
    if (Date.parse(cert.validFrom) > Date.now() || expires <= Date.now()) return false;
    cached = { pem, expires: Math.min(expires, Date.now()+86400000) };
    if (certCache.size >= 8) certCache.clear();
    certCache.set(m.SigningCertURL, cached);
  }
  const verifier = crypto.createVerify(m.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1');
  verifier.update(stringToSign(m), 'utf8');
  return verifier.verify(cached.pem, m.Signature, 'base64');
}

function logEvent(type: string, email: string | null, messageId: string | null, detail: string) {
  getDb()
    .prepare('INSERT INTO email_events (type, email, message_id, detail, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(type, email, messageId, detail, null, now());
}

export async function handleSns(m: SnsMessage): Promise<{ status: number; body: string }> {
  if (!(await verifySns(m))) return { status: 403, body: 'invalid signature' };

  if (m.Type === 'SubscriptionConfirmation' && m.SubscribeURL && isAwsUrl(m.SubscribeURL)) {
    const response = await fetch(m.SubscribeURL, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('SNS confirmation failed');
    logEvent('sns-subscribed', null, null, m.TopicArn);
    return { status: 200, body: 'subscribed' };
  }
  if (m.Type !== 'Notification') return { status: 200, body: 'ignored' };

  let event: any;
  try {
    event = JSON.parse(m.Message);
  } catch {
    return { status: 400, body: 'bad message' };
  }
  const type: string = event.eventType ?? event.notificationType ?? 'unknown';
  const messageId: string | null = event.mail?.messageId ?? null;

  tx((db) => {
    if (!db.prepare('INSERT OR IGNORE INTO sns_receipts VALUES (?)').run(m.MessageId).changes) return;
    if (type === 'Bounce') {
      const permanent = event.bounce?.bounceType === 'Permanent';
      for (const r of event.bounce?.bouncedRecipients ?? []) {
        const email = String(r.emailAddress || '').toLowerCase();
        logEvent('bounce', email, messageId, `${event.bounce?.bounceType}/${event.bounce?.bounceSubType} ${r.diagnosticCode ?? ''}`.trim());
        const sub = getByEmail(email);
        if (sub && permanent) setStatus(sub.id, 'bounced', `Rebote permanente ${now()}`);
      }
    } else if (type === 'Complaint') {
      for (const r of event.complaint?.complainedRecipients ?? []) {
        const email = String(r.emailAddress || '').toLowerCase();
        logEvent('complaint', email, messageId, event.complaint?.complaintFeedbackType ?? '');
        const sub = getByEmail(email);
        if (sub) setStatus(sub.id, 'complained', `Marcado como spam ${now()}`);
      }
    } else {
      logEvent(type.toLowerCase(), event.mail?.destination?.[0] ?? null, messageId, '');
    }
  });
  return { status: 200, body: 'ok' };
}

export function recentEvents(limit = 30) {
  return getDb().prepare('SELECT id, type, email, detail, created_at FROM email_events ORDER BY id DESC LIMIT ?').all(limit) as {
    id: number; type: string; email: string | null; detail: string; created_at: string;
  }[];
}
